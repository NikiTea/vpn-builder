import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type {
  BuilderState,
  CleanIpScanResult,
  GcoreNodeTestResult,
  LeakCheckItem,
  LeakTestReport,
  PublicIpInfo,
  SpeedTestDirection,
  SpeedTestOptions,
  SpeedTestResult,
  SpeedTestSizeMb,
  TrafficStats,
  TransferCheckResult,
} from '../shared/types';
import { isPrivateOrReservedIp, probeGcoreIp, probeGcoreIpReal } from './gcoreTest';

export const DEFAULT_CLEAN_IP_CANDIDATES: Array<[string, string]> = [
  ['92.223.84.84', '🇳🇱 Нидерланды (Амстердам)'],
  ['93.123.17.183', '🇳🇱 Нидерланды 2 (Амстердам)'],
  ['92.223.40.17', '🇩🇪 Германия (Франкфурт)'],
  ['92.223.124.32', '🇩🇪 Германия 2 (Франкфурт)'],
  ['217.195.193.13', '🇩🇪 Германия (Мюнхен)'],
  ['85.234.77.12', '🇬🇧 Великобритания (Манчестер)'],
  ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
  ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
  ['82.158.113.5', '🇫🇷 Франция (Марсель)'],
  ['109.61.122.6', '🇮🇹 Италия (Рим)'],
  ['92.223.118.11', '🇺🇸 США (Вирджиния)'],
  ['85.234.75.17', '🇺🇸 США (Чикаго)'],
  ['92.223.107.152', '🇺🇸 США (Майами)'],
  ['185.101.136.25', '🇺🇸 США (Даллас)'],
  ['92.38.159.11', '🇺🇸 США (Атланта)'],
  ['202.78.171.11', '🇺🇸 США (Лос-Анджелес)'],
  ['92.223.116.244', '🇸🇬 Сингапур'],
  ['31.184.207.9', '🇯🇵 Япония (Осака)'],
  ['95.85.92.7', '🇧🇷 Бразилия (Рио)'],
  ['212.47.156.36', '🇦🇿 Азербайджан (Баку)'],
  ['130.193.165.50', '🇮🇶 Ирак (Эрбиль)'],
];

export const VALID_SPEED_SIZES: ReadonlySet<number> = new Set([1, 5, 10, 25]);
export const VALID_SPEED_DIRECTIONS: ReadonlySet<string> = new Set(['download', 'upload', 'both']);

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

export function rankCleanIpResults(results: GcoreNodeTestResult[]): GcoreNodeTestResult[] {
  return [...results].sort((a, b) => {
    if (a.ok && !b.ok) return -1;
    if (!a.ok && b.ok) return 1;
    if (a.ok && b.ok) {
      return (a.latencyMs ?? Number.MAX_SAFE_INTEGER) - (b.latencyMs ?? Number.MAX_SAFE_INTEGER);
    }
    return a.ip.localeCompare(b.ip);
  });
}

export function collectScanCandidates(
  customIps: string[] = [],
  maxCount = 30
): { candidates: Array<[string, string]>; skippedPrivate: number } {
  const cap = Math.max(1, Math.min(30, Math.floor(maxCount)));
  const seen = new Set<string>();
  const candidates: Array<[string, string]> = [];
  let skippedPrivate = 0;

  const tryAdd = (rawIp: string, label: string) => {
    if (candidates.length >= cap) return;
    const ip = rawIp.trim();
    if (!ip || net.isIP(ip) !== 4) {
      if (ip && net.isIP(ip) !== 0 && isPrivateOrReservedIp(ip)) skippedPrivate++;
      return;
    }
    if (isPrivateOrReservedIp(ip)) {
      skippedPrivate++;
      return;
    }
    if (seen.has(ip)) return;
    seen.add(ip);
    candidates.push([ip, label]);
  };

  for (let i = 0; i < customIps.length; i++) {
    const raw = customIps[i];
    if (typeof raw === 'string') {
      tryAdd(raw, `Custom ${i + 1}`);
    }
  }
  for (const [ip, label] of DEFAULT_CLEAN_IP_CANDIDATES) {
    tryAdd(ip, label);
  }
  return { candidates, skippedPrivate };
}

interface HttpRawOptions {
  url: string;
  proxyAuthorization?: string;
  method?: 'GET' | 'POST';
  proxyPort?: number | null;
  timeoutMs?: number;
  maxBodyBytes?: number;
  uploadBytes?: number;
  signal?: AbortSignal;
}

interface HttpRawResult {
  status: number;
  body: string;
  bytesRead: number;
  bytesSent: number;
  elapsedMs: number;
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
  port: number, tag: string, password: string, url: string, signal: AbortSignal
): Promise<number | null> {
  const result = await requestHttps({
    url, proxyPort: port, signal, timeoutMs: 1700, maxBodyBytes: 1024,
    proxyAuthorization: 'Basic ' + Buffer.from(tag + ':' + password).toString('base64'),
  });
  return result.status === 204 ? result.elapsedMs : null;
}

const NODE_PAYLOAD_CHECK_BYTES = 32 * 1024; // 32 KB: catches 16 KB ISP DPI stalls

export async function probeVpnNodePayload(
  port: number, tag: string, password: string, signal: AbortSignal
): Promise<boolean> {
  try {
    const result = await requestHttps({
      url: `https://speed.cloudflare.com/__down?bytes=${NODE_PAYLOAD_CHECK_BYTES}`,
      proxyPort: port,
      signal,
      timeoutMs: 3500,
      maxBodyBytes: 0,
      proxyAuthorization: 'Basic ' + Buffer.from(tag + ':' + password).toString('base64'),
    });
    return result.status >= 200 && result.status < 300 && result.bytesRead >= NODE_PAYLOAD_CHECK_BYTES;
  } catch {
    return false;
  }
}

export async function runLeakTest(options: {
  proxyPort: number | null;
  state: BuilderState;
  timeoutMs?: number;
  tunActive?: boolean;
}): Promise<LeakTestReport> {
  const checkedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 8000;
  const tunActive = Boolean(options.tunActive || options.state.connectionMode === 'tun');
  const items: LeakCheckItem[] = [];

  if (!options.proxyPort) {
    return {
      ok: false,
      checkedAt,
      items: [
        {
          id: 'proxy-ip',
          label: 'Внешний IPv4 через туннель',
          status: 'fail',
          detail: 'Запустите личный VPN перед проверкой утечек.',
        },
      ],
      error: 'Сначала запустите VPN.',
    };
  }

  const [directV4Res, proxyV4Res, directV6Res, dnsRes] = await Promise.allSettled([
    requestHttps({ url: 'https://1.1.1.1/cdn-cgi/trace', proxyPort: null, timeoutMs, maxBodyBytes: 64 * 1024 }),
    requestHttps({ url: 'https://1.1.1.1/cdn-cgi/trace', proxyPort: options.proxyPort, timeoutMs, maxBodyBytes: 64 * 1024 }),
    requestHttps({ url: 'https://[2606:4700:4700::1111]/cdn-cgi/trace', proxyPort: null, timeoutMs: 4000, maxBodyBytes: 64 * 1024 }),
    requestHttps({ url: 'https://cloudflare-dns.com/cdn-cgi/trace', proxyPort: options.proxyPort, timeoutMs, maxBodyBytes: 64 * 1024 }),
  ]);

  const directIp = directV4Res.status === 'fulfilled' ? parseTraceResponse(directV4Res.value.body).ip : undefined;
  const proxyTrace = proxyV4Res.status === 'fulfilled' ? parseTraceResponse(proxyV4Res.value.body) : {};
  const proxyIp = proxyTrace.ip;

  if (!proxyIp) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'fail',
      detail: 'Не удалось определить внешний IPv4 через локальный прокси.',
    });
  } else if (tunActive) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'ok',
      detail: `TUN активен · выходной IP: ${proxyIp}${proxyTrace.loc ? ` (${proxyTrace.loc})` : ''} (системный трафик идёт через туннель).`,
    });
  } else if (!directIp) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'ok',
      detail: `VPN IP: ${proxyIp}${proxyTrace.loc ? ` (${proxyTrace.loc})` : ''}. Прямой IPv4 недоступен.`,
    });
  } else if (directIp === proxyIp) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'fail',
      detail: `Внимание: IP через прокси (${proxyIp}) совпадает с прямым IP (${directIp}).`,
    });
  } else {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'ok',
      detail: `Скрыт: ${proxyIp}${proxyTrace.loc ? ` (${proxyTrace.loc})` : ''} вместо ${directIp}`,
    });
  }

  let ipv6Direct = false;
  if (directV6Res.status === 'fulfilled') {
    const v6 = parseTraceResponse(directV6Res.value.body);
    if (v6.ip) {
      if (tunActive) {
        items.push({
          id: 'ipv6-leak',
          label: 'Утечка IPv6',
          status: 'ok',
          detail: `IPv6 маршрутизируется через TUN (${v6.ip}) — утечка IPv6 в обход туннеля не обнаружена.`,
        });
      } else {
        ipv6Direct = true;
        items.push({
          id: 'ipv6-leak',
          label: 'Утечка IPv6',
          status: 'warn',
          detail: `IPv6 отвечает напрямую (${v6.ip}). Приложения с IPv6 могут обходить системный прокси — используйте TUN или отключите IPv6.`,
        });
      }
    }
  }
  if (!ipv6Direct && !items.some((i) => i.id === 'ipv6-leak')) {
    items.push({
      id: 'ipv6-leak',
      label: 'Утечка IPv6',
      status: 'ok',
      detail: 'Прямой IPv6 недоступен — утечка IPv6 не обнаружена.',
    });
  }

  const dnsName =
    options.state.dnsUpstream === 'quad9'
      ? 'Quad9 DoH (9.9.9.9)'
      : options.state.dnsUpstream === 'adguard'
        ? 'AdGuard DoH (94.140.14.14)'
        : 'Cloudflare DoH (1.1.1.1)';
  if (dnsRes.status === 'fulfilled' && dnsRes.value.status >= 200 && dnsRes.value.status < 300) {
    const dTrace = parseTraceResponse(dnsRes.value.body);
    if (directIp && dTrace.ip && dTrace.ip === directIp) {
      items.push({
        id: 'dns-tunnel',
        label: 'DNS через туннель',
        status: 'fail',
        detail: `Выбран ${dnsName}, но запрос к тестовому домену ушёл с прямым IP (${dTrace.ip}).`,
      });
    } else {
      items.push({
        id: 'dns-tunnel',
        label: 'DNS через туннель',
        status: 'warn',
        detail: `Выбран ${dnsName}. Тестовый домен через туннель доступен${dTrace.colo ? ` (узел ${dTrace.colo})` : ''}, но фактический DNS-резолвер этим тестом не определяется.`,
      });
    }
  } else {
    items.push({
      id: 'dns-tunnel',
      label: 'DNS через туннель',
      status: 'warn',
      detail: `${dnsName} · не удалось проверить домен через туннель.`,
    });
  }

  const strictTls = options.state.strictTls13 !== false;
  const utls = options.state.utlsFingerprint || 'chrome';
  items.push({
    id: 'tls-status',
    label: 'TLS и uTLS',
    status: strictTls ? 'ok' : 'warn',
    detail: strictTls
      ? `Строгий TLS 1.3 включён · uTLS: ${utls}`
      : `TLS 1.3 не принудителен (допускается 1.2) · uTLS: ${utls}`,
  });

  return {
    ok: items.every((i) => i.status !== 'fail'),
    checkedAt,
    directIp,
    proxyIp,
    ipv6Direct,
    items,
  };
}

export async function runSpeedTest(
  proxyPort: number,
  options: SpeedTestOptions,
  signal?: AbortSignal
): Promise<SpeedTestResult> {
  const sizeMb = (VALID_SPEED_SIZES.has(options.sizeMb) ? options.sizeMb : 5) as SpeedTestSizeMb;
  const direction = (VALID_SPEED_DIRECTIONS.has(options.direction) ? options.direction : 'both') as SpeedTestDirection;
  const totalBytes = sizeMb * 1024 * 1024;

  const isAbort = (err: unknown) =>
    err instanceof Error && (err.name === 'AbortError' || signal?.aborted);

  try {
    // 1. Ping: median of 5 requests through proxy
    const pings: number[] = [];
    for (let i = 0; i < 5; i++) {
      if (signal?.aborted) {
        return { ok: false, canceled: true, sizeMb, direction };
      }
      try {
        const res = await requestHttps({
          url: 'https://www.gstatic.com/generate_204',
          proxyPort,
          timeoutMs: 6000,
          maxBodyBytes: 4096,
          signal,
        });
        if (res.status >= 200 && res.status < 400) {
          pings.push(res.elapsedMs);
        }
      } catch (err) {
        if (isAbort(err)) return { ok: false, canceled: true, sizeMb, direction };
      }
    }
    const pingMs = calculateMedian(pings);

    let downloadMbps: number | undefined;
    let bytesDownloaded: number | undefined;
    let uploadMbps: number | undefined;
    let bytesUploaded: number | undefined;

    if (direction === 'download' || direction === 'both') {
      if (signal?.aborted) return { ok: false, canceled: true, sizeMb, direction, pingMs };
      const res = await requestHttps({
        url: `https://speed.cloudflare.com/__down?bytes=${totalBytes}`,
        method: 'GET',
        proxyPort,
        timeoutMs: 45_000,
        maxBodyBytes: 0, // count bytes without buffering
        signal,
      });
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, sizeMb, direction, pingMs, error: `Ошибка download: HTTP ${res.status}` };
      }
      bytesDownloaded = res.bytesRead;
      downloadMbps = calculateMbps(res.bytesRead, res.elapsedMs);
    }

    if (direction === 'upload' || direction === 'both') {
      if (signal?.aborted) {
        return { ok: false, canceled: true, sizeMb, direction, pingMs, downloadMbps, bytesDownloaded };
      }
      const res = await requestHttps({
        url: 'https://speed.cloudflare.com/__up',
        method: 'POST',
        proxyPort,
        timeoutMs: 45_000,
        maxBodyBytes: 64 * 1024,
        uploadBytes: totalBytes,
        signal,
      });
      if (res.status < 200 || res.status >= 300) {
        return {
          ok: false,
          sizeMb,
          direction,
          pingMs,
          downloadMbps,
          bytesDownloaded,
          error: `Ошибка upload: HTTP ${res.status}`,
        };
      }
      bytesUploaded = totalBytes;
      uploadMbps = calculateMbps(totalBytes, res.elapsedMs);
    }

    return {
      ok: true,
      sizeMb,
      direction,
      pingMs,
      downloadMbps,
      uploadMbps,
      bytesDownloaded,
      bytesUploaded,
    };
  } catch (err) {
    if (isAbort(err)) {
      return { ok: false, canceled: true, sizeMb, direction };
    }
    return {
      ok: false,
      sizeMb,
      direction,
      error: err instanceof Error ? err.message : 'Ошибка теста скорости.',
    };
  }
}

const VERIFY_TRANSFER_BYTES = 1024 * 1024; // 1 MB round-trip verification

export async function verifyTunnelTransfer(
  proxyPort: number,
  signal?: AbortSignal
): Promise<TransferCheckResult> {
  const isAbort = (err: unknown) =>
    err instanceof Error && (err.name === 'AbortError' || signal?.aborted);

  let latencyMs: number | undefined;
  let bytesDownloaded = 0;
  let bytesUploaded = 0;
  let downloadMs: number | undefined;
  let uploadMs: number | undefined;

  try {
    const pingRes = await requestHttps({
      url: 'https://www.gstatic.com/generate_204',
      method: 'GET',
      proxyPort,
      timeoutMs: 6000,
      maxBodyBytes: 4096,
      signal,
    });
    if (pingRes.status < 200 || pingRes.status >= 400) {
      return {
        ok: false,
        failedStage: 'ping',
        error: `Пинг через VPN вернул HTTP ${pingRes.status}.`,
      };
    }
    latencyMs = pingRes.elapsedMs;
  } catch (err) {
    if (isAbort(err)) return { ok: false, canceled: true };
    return {
      ok: false,
      failedStage: 'ping',
      error: err instanceof Error ? err.message : 'Не удалось получить ответ через VPN.',
    };
  }

  try {
    const downRes = await requestHttps({
      url: `https://speed.cloudflare.com/__down?bytes=${VERIFY_TRANSFER_BYTES}`,
      method: 'GET',
      proxyPort,
      timeoutMs: 15_000,
      maxBodyBytes: 0,
      signal,
    });
    bytesDownloaded = downRes.bytesRead;
    downloadMs = downRes.elapsedMs;
    if (downRes.status < 200 || downRes.status >= 300 || downRes.bytesRead < VERIFY_TRANSFER_BYTES) {
      return {
        ok: false,
        latencyMs,
        downloadMs,
        bytesDownloaded,
        failedStage: 'download',
        error:
          downRes.status < 200 || downRes.status >= 300
            ? `Ошибка скачивания 1 МБ: HTTP ${downRes.status}`
            : `Скачивание 1 МБ оборвалось (${Math.round(downRes.bytesRead / 1024)} КБ из 1024 КБ).`,
      };
    }
  } catch (err) {
    if (isAbort(err)) return { ok: false, canceled: true, latencyMs };
    return {
      ok: false,
      latencyMs,
      bytesDownloaded,
      failedStage: 'download',
      error: `Ошибка скачивания 1 МБ: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    const upRes = await requestHttps({
      url: 'https://speed.cloudflare.com/__up',
      method: 'POST',
      proxyPort,
      timeoutMs: 20_000,
      maxBodyBytes: 64 * 1024,
      uploadBytes: VERIFY_TRANSFER_BYTES,
      signal,
    });
    bytesUploaded = VERIFY_TRANSFER_BYTES;
    uploadMs = upRes.elapsedMs;
    if (upRes.status < 200 || upRes.status >= 300) {
      return {
        ok: false,
        latencyMs,
        downloadMs,
        uploadMs,
        bytesDownloaded,
        bytesUploaded: 0,
        failedStage: 'upload',
        error: `Ошибка отправки 1 МБ: HTTP ${upRes.status}`,
      };
    }
  } catch (err) {
    if (isAbort(err)) return { ok: false, canceled: true, latencyMs, downloadMs, bytesDownloaded };
    return {
      ok: false,
      latencyMs,
      downloadMs,
      bytesDownloaded,
      bytesUploaded: 0,
      failedStage: 'upload',
      error: `Ошибка отправки 1 МБ: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return {
    ok: true,
    latencyMs,
    downloadMs,
    uploadMs,
    bytesDownloaded,
    bytesUploaded,
  };
}

export async function checkPublicIp(
  proxyPort: number | null,
  timeoutMs = 7000
): Promise<PublicIpInfo> {
  const viaProxy = typeof proxyPort === 'number' && proxyPort > 0;
  const start = Date.now();
  // Prefer ipinfo.io (not behind Cloudflare) so Cloudflare Workers/BPB show the real exit node location
  try {
    const res = await requestHttps({
      url: 'https://ipinfo.io/json',
      proxyPort: viaProxy ? proxyPort : null,
      timeoutMs,
      maxBodyBytes: 64 * 1024,
    });
    if (res.status >= 200 && res.status < 300) {
      const parsed = JSON.parse(res.body) as {
        ip?: string;
        country?: string;
        city?: string;
        org?: string;
      };
      if (typeof parsed.ip === 'string' && parsed.ip) {
        return {
          ok: true,
          ip: parsed.ip,
          country: typeof parsed.country === 'string' && parsed.country ? parsed.country.toUpperCase() : undefined,
          countryCode: typeof parsed.country === 'string' ? parsed.country.toUpperCase() : undefined,
          isp: typeof parsed.org === 'string' ? parsed.org : undefined,
          viaProxy,
          latencyMs: Date.now() - start,
        };
      }
    }
  } catch {
    // Fallback to ipwho.is below
  }

  try {
    const res = await requestHttps({
      url: 'https://ipwho.is/',
      proxyPort: viaProxy ? proxyPort : null,
      timeoutMs,
      maxBodyBytes: 64 * 1024,
    });
    if (res.status >= 200 && res.status < 300) {
      const parsed = JSON.parse(res.body) as {
        success?: boolean;
        ip?: string;
        country?: string;
        country_code?: string;
        connection?: { isp?: string; org?: string };
      };
      if (parsed.success !== false && typeof parsed.ip === 'string' && parsed.ip) {
        return {
          ok: true,
          ip: parsed.ip,
          country: typeof parsed.country === 'string' ? parsed.country : undefined,
          countryCode: typeof parsed.country_code === 'string' ? parsed.country_code.toUpperCase() : undefined,
          isp: parsed.connection?.isp || parsed.connection?.org || undefined,
          viaProxy,
          latencyMs: Date.now() - start,
        };
      }
    }
  } catch {
    // Fallback to 1.1.1.1/cdn-cgi/trace below
  }

  try {
    const traceRes = await requestHttps({
      url: 'https://1.1.1.1/cdn-cgi/trace',
      proxyPort: viaProxy ? proxyPort : null,
      timeoutMs,
      maxBodyBytes: 32 * 1024,
    });
    const trace = parseTraceResponse(traceRes.body);
    if (trace.ip) {
      return {
        ok: true,
        ip: trace.ip,
        countryCode: trace.loc ? trace.loc.toUpperCase() : undefined,
        isp: trace.colo ? `Cloudflare (${trace.colo})` : undefined,
        viaProxy,
        latencyMs: Date.now() - start,
      };
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const isTlsCertErr =
      /UNABLE_TO_VERIFY_LEAF_SIGNATURE|unable to verify the first certificate|--use-system-ca|CERT_|SELF_SIGNED_CERT/i.test(
        rawMsg
      );
    return {
      ok: false,
      viaProxy,
      error: isTlsCertErr
        ? 'Ошибка проверки TLS-сертификата при запросе внешнего IP (попробуйте повторить или сменить узел).'
        : rawMsg || 'Не удалось определить внешний IP.',
    };
  }
  return { ok: false, viaProxy, error: 'Не удалось определить внешний IP.' };
}

export async function scanCleanIps(
  sniHost: string,
  customIps: string[] = [],
  maxCount = 30,
  timeoutMs = 3000,
  opts?: { realHttpCheck?: boolean; requestPath?: string }
): Promise<CleanIpScanResult> {
  const { candidates, skippedPrivate } = collectScanCandidates(customIps, maxCount);
  if (candidates.length === 0) {
    return {
      ok: false,
      results: [],
      skippedPrivate,
      error: 'Нет допустимых публичных IPv4-кандидатов для сканирования.',
    };
  }
  const concurrency = 8;
  const results: GcoreNodeTestResult[] = new Array(candidates.length);
  let nextIdx = 0;
  const useReal = Boolean(opts?.realHttpCheck);
  const reqPath = opts?.requestPath || '/';

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= candidates.length) break;
      const [ip, label] = candidates[idx];
      results[idx] = useReal
        ? await probeGcoreIpReal(ip, label, sniHost, reqPath, timeoutMs)
        : await probeGcoreIp(ip, label, sniHost, timeoutMs);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker())
  );

  return {
    ok: true,
    results: rankCleanIpResults(results),
    skippedPrivate,
  };
}

export async function inspectConnections(port: number, secret: string, closeId?: string) {
  if (closeId !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(closeId)) {
    throw new Error('Invalid connection');
  }
  const response = await fetch('http://127.0.0.1:' + port + '/connections' + (closeId ? '/' + closeId : ''), {
    method: closeId ? 'DELETE' : 'GET',
    headers: { Authorization: 'Bearer ' + secret },
    redirect: 'error',
    signal: AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new Error('Connection API unavailable');
  if (closeId) return [];
  const { connections } = await response.json() as { connections: unknown };
  if (connections === null) return [];
  if (!Array.isArray(connections)) throw new Error('Invalid response');
  const text = (value: unknown) => typeof value === 'string' ? value.slice(0, 512) : '';
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
  return connections.filter(entry => !String(entry.metadata?.type ?? '').includes('health-in')).map(entry => {
    const meta = entry.metadata ?? {};
    const path = text(meta.processPath || meta.process);
    const ip = text(meta.destinationIP);
    const portText = String(meta.destinationPort || '');
    return {
      id: text(entry.id),
      application: path.split(/[\\/]/).pop() || '',
      host: text(meta.host),
      destination: (ip.includes(':') ? '[' + ip + ']' : ip) + (portText ? ':' + portText : ''),
      network: text(meta.network),
      chain: Array.isArray(entry.chains) ? entry.chains.map(text).filter(Boolean) : [],
      rule: text(entry.rule),
      upload: count(entry.upload),
      download: count(entry.download),
    };
  });
}

export class TrafficMonitor {
  private req: http.ClientRequest | null = null;
  private res: http.IncomingMessage | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private generation = 0;
  private totalUp = 0;
  private totalDown = 0;
  private lastStats: TrafficStats = { upBps: 0, downBps: 0, totalUp: 0, totalDown: 0, active: false };

  constructor(private readonly onStats: (stats: TrafficStats) => void) {}

  getStats(): TrafficStats {
    return { ...this.lastStats };
  }

  start(port: number, secret: string): void {
    this.stop();
    this.active = true;
    const gen = ++this.generation;
    this.totalUp = 0;
    this.totalDown = 0;
    this.lastStats = { upBps: 0, downBps: 0, totalUp: 0, totalDown: 0, active: true };
    this.onStats(this.getStats());
    this.connect(port, secret, gen);
  }

  private resetInactivityTimer(port: number, secret: string, gen: number): void {
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (!this.active || gen !== this.generation) return;
    this.inactivityTimer = setTimeout(() => {
      this.inactivityTimer = null;
      if (!this.active || gen !== this.generation) return;
      if (this.res && !this.res.destroyed) {
        try { this.res.destroy(); } catch { /* ignore */ }
      }
      if (this.req && !this.req.destroyed) {
        try { this.req.destroy(); } catch { /* ignore */ }
      }
      this.res = null;
      this.req = null;
      this.scheduleRetry(port, secret, gen);
    }, 15_000);
  }

  private connect(port: number, secret: string, gen: number): void {
    if (!this.active || gen !== this.generation) return;
    let buffer = '';
    try {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/traffic',
          method: 'GET',
          headers: { Authorization: `Bearer ${secret}` },
          agent: false,
        },
        (res) => {
          if (!this.active || gen !== this.generation) {
            res.destroy();
            return;
          }
          this.res = res;
          if (res.statusCode !== 200) {
            res.resume();
            this.scheduleRetry(port, secret, gen);
            return;
          }
          this.resetInactivityTimer(port, secret, gen);
          res.on('data', (chunk: Buffer) => {
            if (!this.active || gen !== this.generation) return;
            this.resetInactivityTimer(port, secret, gen);
            buffer += chunk.toString('utf8');
            if (buffer.length > 64 * 1024) buffer = '';
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              try {
                const parsed = JSON.parse(trimmed) as { up?: unknown; down?: unknown };
                const up = typeof parsed.up === 'number' && Number.isFinite(parsed.up) && parsed.up >= 0 ? parsed.up : 0;
                const down = typeof parsed.down === 'number' && Number.isFinite(parsed.down) && parsed.down >= 0 ? parsed.down : 0;
                this.totalUp += up;
                this.totalDown += down;
                this.lastStats = {
                  upBps: up,
                  downBps: down,
                  totalUp: this.totalUp,
                  totalDown: this.totalDown,
                  active: true,
                };
                this.onStats(this.getStats());
              } catch {
                // ignore malformed chunk
              }
            }
          });
          res.on('end', () => this.scheduleRetry(port, secret, gen));
          res.on('error', () => this.scheduleRetry(port, secret, gen));
        }
      );
      req.setTimeout(10_000, () => {
        if (gen !== this.generation) return;
        req.destroy();
        this.scheduleRetry(port, secret, gen);
      });
      req.on('error', () => this.scheduleRetry(port, secret, gen));
      req.end();
      this.req = req;
    } catch {
      this.scheduleRetry(port, secret, gen);
    }
  }

  private scheduleRetry(port: number, secret: string, gen: number): void {
    if (!this.active || gen !== this.generation || this.reconnectTimer) return;
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(port, secret, gen);
    }, 2000);
  }

  stop(): void {
    this.active = false;
    this.generation += 1;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (this.res) {
      try {
        this.res.destroy();
      } catch {
        // ignore
      }
      this.res = null;
    }
    if (this.req) {
      try {
        this.req.destroy();
      } catch {
        // ignore
      }
      this.req = null;
    }
    this.lastStats = {
      upBps: 0,
      downBps: 0,
      totalUp: this.totalUp,
      totalDown: this.totalDown,
      active: false,
    };
    this.onStats(this.getStats());
  }
}
