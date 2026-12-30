import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export interface HttpRawOptions {
  url: string;
  proxyAuthorization?: string;
  method?: 'GET' | 'POST';
  proxyPort?: number | null;
  timeoutMs?: number;
  maxBodyBytes?: number;
  uploadBytes?: number;
  signal?: AbortSignal;
}

export interface HttpRawResult {
  status: number;
  body: string;
  bytesRead: number;
  bytesSent: number;
  elapsedMs: number;
}

export function parseTraceResponse(text: string): { ip?: string; loc?: string; colo?: string; tls?: string } {
  if (typeof text !== 'string' || !text.trim()) return {};
  const result: { ip?: string; loc?: string; colo?: string; tls?: string } = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const eq = rawLine.indexOf('=');
    if (eq <= 0) continue;
    const key = rawLine.slice(0, eq).trim().toLowerCase();
    const val = rawLine.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'ip') result.ip = val;
    else if (key === 'loc') result.loc = val;
    else if (key === 'colo') result.colo = val;
    else if (key === 'tls') result.tls = val;
  }
  return result;
}

export function calculateMbps(bytes: number, elapsedMs: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0 || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return 0;
  }
  return Math.round(((bytes * 8) / (elapsedMs / 1000) / 1_000_000) * 100) / 100;
}

export function calculateMedian(values: number[]): number | undefined {
  const valid = values.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (valid.length === 0) return undefined;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return Math.round(valid[mid]);
  return Math.round((valid[mid - 1] + valid[mid]) / 2);
}

function formatConnectTarget(parsed: URL): { hostHeader: string; connectPath: string; hostname: string; port: number } {
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  const rawHost = parsed.hostname;
  const bareHost = rawHost.replace(/^\[|\]$/g, '');
  const isV6 = net.isIP(bareHost) === 6;
  const bracketed = isV6 ? `[${bareHost}]` : bareHost;
  return {
    hostHeader: bracketed,
    connectPath: `${bracketed}:${port}`,
    hostname: bareHost,
    port,
  };
}

export function requestHttps(options: HttpRawOptions): Promise<HttpRawResult> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBodyBytes = options.maxBodyBytes ?? 256 * 1024;
  const parsed = new URL(options.url);
  const { hostHeader, connectPath, hostname, port } = formatConnectTarget(parsed);
  const start = Date.now();
  const uploadBytes = method === 'POST' ? Math.max(0, options.uploadBytes ?? 0) : 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    let req: http.ClientRequest | null = null;
    let connectReq: http.ClientRequest | null = null;
    let rawSocket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (req && !req.destroyed) req.destroy();
      if (connectReq && !connectReq.destroyed) connectReq.destroy();
      if (tlsSocket && !tlsSocket.destroyed) tlsSocket.destroy();
      if (rawSocket && !rawSocket.destroyed) rawSocket.destroy();
    };

    const finish = (err: Error | null, res?: HttpRawResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(res!);
    };

    const onAbort = () => {
      const err = new Error('Операция отменена.');
      err.name = 'AbortError';
      finish(err);
    };

    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });

    timer = setTimeout(() => finish(new Error('Таймаут сетевого запроса.')), timeoutMs);

    const writeUploadStream = (targetReq: http.ClientRequest): Promise<number> => {
      if (uploadBytes === 0) {
        targetReq.end();
        return Promise.resolve(0);
      }
      return new Promise((resSent) => {
        const chunkSize = 64 * 1024;
        const chunk = Buffer.alloc(chunkSize, 0x58);
        let sent = 0;
        const pump = () => {
          while (sent < uploadBytes && !settled && !targetReq.destroyed) {
            const remaining = uploadBytes - sent;
            const toWrite = remaining >= chunkSize ? chunk : chunk.subarray(0, remaining);
            sent += toWrite.length;
            const ok = targetReq.write(toWrite);
            if (!ok) {
              targetReq.once('drain', pump);
              return;
            }
          }
          if (!targetReq.destroyed && !settled) targetReq.end();
          resSent(sent);
        };
        pump();
      });
    };

    const sendOverRequest = (createConnection?: () => net.Socket) => {
      const reqHeaders: Record<string, string | number> = {
        Host: hostHeader,
        Connection: 'close',
        'Cache-Control': 'no-store',
      };
      if (uploadBytes > 0) {
        reqHeaders['Content-Type'] = 'application/octet-stream';
        reqHeaders['Content-Length'] = uploadBytes;
      }

      const sendStart = Date.now();
      let sentBytes = 0;
      const isDirectIp = net.isIP(hostname) !== 0;

      req = https.request(
        {
          hostname,
          port,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers: reqHeaders,
          ...(isDirectIp ? {} : { servername: hostname }),
          rejectUnauthorized: true,
          ...(createConnection ? { createConnection } : { agent: false }),
        },
        (res) => {
          let bytesRead = 0;
          const keepBody = maxBodyBytes > 0 && uploadBytes === 0 && maxBodyBytes <= 512 * 1024;
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => {
            bytesRead += chunk.length;
            if (maxBodyBytes > 0 && bytesRead > maxBodyBytes) {
              res.destroy();
              finish(new Error('Ответ превышает лимит размера.'));
              return;
            }
            if (keepBody) {
              chunks.push(chunk);
            }
          });
          res.on('error', (err) => finish(err));
          res.on('close', () => {
            if (!settled && !res.complete) {
              finish(new Error('Соединение прервано до завершения ответа.'));
            }
          });
          res.on('end', () => {
            finish(null, {
              status: res.statusCode ?? 0,
              body: keepBody ? Buffer.concat(chunks).toString('utf8') : '',
              bytesRead,
              bytesSent: sentBytes,
              elapsedMs: Math.max(1, Date.now() - (uploadBytes > 0 ? sendStart : start)),
            });
          });
        }
      );
      req.on('error', (err) => finish(err));
      void writeUploadStream(req).then((n) => {
        sentBytes = n;
      });
    };

    if (typeof options.proxyPort === 'number' && options.proxyPort > 0) {
      connectReq = http.request({
        host: '127.0.0.1',
        port: options.proxyPort,
        method: 'CONNECT',
        path: connectPath,
        agent: false,
        headers: options.proxyAuthorization ? { 'Proxy-Authorization': options.proxyAuthorization } : undefined,
      });
      connectReq.on('error', (err) => finish(err));
      connectReq.on('connect', (res, socket) => {
        rawSocket = socket;
        socket.on('error', (err) => finish(err));
        res.on('error', (err) => finish(err));
        if (settled) {
          socket.destroy();
          return;
        }
        if (res.statusCode !== 200) {
          socket.destroy();
          finish(new Error(`Прокси отклонил CONNECT (HTTP ${res.statusCode ?? 0})`));
          return;
        }
        try {
          tlsSocket = tls.connect({
            socket,
            ...(net.isIP(hostname) === 0 ? { servername: hostname } : {}),
            rejectUnauthorized: true,
          });
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        tlsSocket.on('error', (err) => finish(err));
        sendOverRequest(() => tlsSocket!);
      });
      connectReq.end();
    } else {
      sendOverRequest();
    }
  });
}

export async function probeVpnNode(
  port: number,
  tag: string,
  password: string,
  url: string,
  signal: AbortSignal
): Promise<number | null> {
  const result = await requestHttps({
    url,
    proxyPort: port,
    signal,
    timeoutMs: 3000,
    maxBodyBytes: 1024,
    proxyAuthorization: 'Basic ' + Buffer.from(tag + ':' + password).toString('base64'),
  });
  return result.status === 204 ? result.elapsedMs : null;
}

const NODE_PAYLOAD_CHECK_BYTES = 32 * 1024; // 32 KB: catches 16 KB ISP DPI stalls
const NODE_PAYLOAD_CHECK_URLS = [
  // Primary: non-Cloudflare CDN (~87 KB) so Cloudflare Workers never hit CF-to-CF connect restrictions
  'https://ajax.googleapis.com/ajax/libs/jquery/3.7.1/jquery.min.js',
  `https://speed.cloudflare.com/__down?bytes=${NODE_PAYLOAD_CHECK_BYTES}`,
];

export async function probeVpnNodePayload(
  port: number,
  tag: string,
  password: string,
  signal: AbortSignal
): Promise<boolean> {
  const auth = 'Basic ' + Buffer.from(tag + ':' + password).toString('base64');
  for (const url of NODE_PAYLOAD_CHECK_URLS) {
    if (signal.aborted) return false;
    try {
      const result = await requestHttps({
        url,
        proxyPort: port,
        signal,
        timeoutMs: 3500,
        maxBodyBytes: 0,
        proxyAuthorization: auth,
      });
      if (result.status >= 200 && result.status < 300 && result.bytesRead >= NODE_PAYLOAD_CHECK_BYTES) {
        return true;
      }
    } catch {
      // Try next payload endpoint
    }
  }
  return false;
}
