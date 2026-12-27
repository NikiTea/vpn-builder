import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import type { GcoreNodeTestResult, SubTestResult } from '../shared/types';

const HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SECURE_PATH_RE = /^[A-Za-z0-9_-]{4,128}$/;
const MAX_SUB_BODY_BYTES = 512 * 1024;

export async function diagnoseConnectionPath(state: import('../shared/types').BuilderState): Promise<import('../shared/types').DiagnosticStep[]> {
  const steps: import('../shared/types').DiagnosticStep[] = [];
  const host = normalizeAndValidatePublicHostname(state.gcoreDomain ?? '');
  const labels = ['DNS', 'Сертификат Gcore', 'Подписка BPB', 'WebSocket'];
  if (!host) return labels.map(label => ({ label, status: 'skip', detail: 'Укажите публичный домен Gcore.' }));
  let records: Awaited<ReturnType<typeof dns.promises.resolve4>>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    records = await Promise.race([
      dns.promises.resolve4(host),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error()), 5000); }),
    ]);
    if (!records.length || records.some(isPrivateOrReservedIp)) throw new Error();
    steps.push({ label: labels[0], status: 'ok', detail: 'Получены публичные IPv4-адреса.' });
  } catch {
    return labels.map((label, index) => ({ label, status: index === 0 ? 'fail' : 'skip',
      detail: index === 0 ? 'Проверьте домен Gcore и системный DNS.' : 'Сначала восстановите DNS.' }));
  } finally { clearTimeout(timer); }
  const ip = state.nodes.find(([address]) => net.isIP(address) === 4 && !isPrivateOrReservedIp(address))?.[0] ?? records[0];
  const certificate = await probeGcoreIp(ip, '', host);
  steps.push({ label: labels[1], status: certificate.ok ? 'ok' : 'fail',
    detail: certificate.ok ? 'Сертификат и имя сервера подтверждены.' : 'TLS не установлено. Проверьте сертификат, IP и доступность CDN. Причину DPI этот тест не определяет.' });
  const subscription = await testDirectSubscription(host, state.securePath);
  steps.push({ label: labels[2], status: subscription.ok ? 'ok' : 'fail',
    detail: subscription.ok ? 'Подписка доступна и содержит узлы.' : 'Проверьте путь подписки, публикацию BPB и настройки WAAP.' });
  if (!certificate.ok) {
    steps.push({ label: labels[3], status: 'skip', detail: 'Сначала восстановите TLS-соединение.' });
    return steps;
  }
  const websocket = await new Promise<boolean>(resolve => {
    const key = crypto.randomBytes(16).toString('base64');
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    let response = '';
    let settled = false;
    const socket = tls.connect({ host: ip, port: 443, servername: host, rejectUnauthorized: true,
      checkServerIdentity: (_hostname, cert) => tls.checkServerIdentity(host, cert) }, () => {
      socket.write('GET /vl/gcore HTTP/1.1\r\nHost: ' + host + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.destroy();
      resolve(ok);
    };
    const deadline = setTimeout(() => finish(false), 5000);
    socket.on('error', () => finish(false));
    socket.on('close', () => finish(false));
    socket.on('data', chunk => {
      response += chunk.toString('latin1');
      if (response.length > 16_384) return finish(false);
      if (!response.includes('\r\n\r\n')) return;
      finish(/^HTTP\/1\.[01] 101\b/.test(response) &&
        response.split('\r\n').some(line => /^sec-websocket-accept:/i.test(line) && line.slice(line.indexOf(':') + 1).trim() === accept));
    });
  });
  steps.push({ label: labels[3], status: websocket ? 'ok' : 'fail',
    detail: websocket ? 'Сервер подтвердил переключение протокола.' : 'WebSocket не подтверждён. Проверьте WebSockets в Gcore, путь /vl/gcore и WAAP.' });
  return steps;
}

function parseIpv4Parts(ip: string): [number, number, number, number] | null {
  if (net.isIP(ip) !== 4) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

function parseIpv6Words(ip: string): number[] | null {
  if (!ip || net.isIP(ip) !== 6) return null;
  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Parts(tok);
        if (!v4) return null;
        words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };

  if (halves.length === 1) {
    const words = parseSegment(halves[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSegment(halves[0]);
  const right = parseSegment(halves[1]);
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function wordsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  if (typeof rawIp !== 'string') return true;
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const ipWithoutZone = ip.includes(':') && ip.includes('%') ? ip.slice(0, ip.indexOf('%')) : ip;
  const ver = net.isIP(ipWithoutZone);
  if (ver === 0) return true;

  if (ver === 4) {
    const p = parseIpv4Parts(ipWithoutZone);
    if (!p) return true;
    const [a, b] = p;
    if (a === 0) return true; // 0.0.0.0/8 (unspecified/this network)
    if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true; // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
    if (a >= 224) return true; // multicast (224.0.0.0/4) & reserved (240.0.0.0/4)
    return false;
  }

  // Canonical IPv6 checks on all eight 16-bit words (blocks expanded/non-canonical SSRF bypasses)
  const w = parseIpv6Words(ipWithoutZone);
  if (!w) return true;

  const firstFiveZero = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0;
  // ::/128 (unspecified), ::1/128 (loopback), ::/96 (IPv4-compatible)
  if (firstFiveZero && w[5] === 0) {
    if (w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true;
    return isPrivateOrReservedIp(wordsToIpv4(w[6], w[7]));
  }
  // ::ffff:0:0/96 (IPv4-mapped)
  if (firstFiveZero && w[5] === 0xffff) {
    return isPrivateOrReservedIp(wordsToIpv4(w[6], w[7]));
  }
  // ::ffff:0:0:0/96 (IPv4-translated, RFC 2765)
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0xffff && w[5] === 0) {
    return isPrivateOrReservedIp(wordsToIpv4(w[6], w[7]));
  }
  // 64:ff9b::/96 (NAT64 well-known prefix, RFC 6052)
  if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
    return true;
  }
  // 64:ff9b:1::/48 (NAT64 local-use prefix, RFC 8215)
  if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0x0001) return true;
  // 100::/64 (discard prefix, RFC 6666)
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true;
  // 2001:db8::/32 (documentation prefix, RFC 3849)
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true;
  // 2002::/16 (6to4 embedding IPv4 in words 1..2)
  if (w[0] === 0x2002) {
    return isPrivateOrReservedIp(wordsToIpv4(w[1], w[2]));
  }
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((w[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

export function normalizeAndValidatePublicHostname(rawDomain: string): string | null {
  if (typeof rawDomain !== 'string') return null;
  let cleaned = rawDomain.trim().toLowerCase();
  if (!cleaned) return null;
  if (/^https:\/\//i.test(cleaned)) {
    cleaned = cleaned.slice('https://'.length);
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned)) {
    return null; // Reject http://, file://, etc.
  }
  // Reject paths, queries, fragments, credentials, ports, whitespace, control chars
  if (/[/?#@:\s\r\n\0]/.test(cleaned)) return null;
  if (cleaned.endsWith('.')) cleaned = cleaned.slice(0, -1);
  if (cleaned.length > 253 || !HOSTNAME_RE.test(cleaned)) return null;
  if (net.isIP(cleaned) !== 0) return null;
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.localhost') ||
    cleaned.endsWith('.local') ||
    cleaned.endsWith('.internal') ||
    cleaned.endsWith('.lan')
  ) {
    return null;
  }
  return cleaned;
}

export function isValidSecurePath(securePath: string): boolean {
  return typeof securePath === 'string' && SECURE_PATH_RE.test(securePath);
}

export function probeGcoreIp(
  ip: string,
  name: string,
  sniHost: string,
  timeoutMs = 5000
): Promise<GcoreNodeTestResult> {
  const cleanIp = typeof ip === 'string' ? ip.trim() : '';
  const cleanSni = normalizeAndValidatePublicHostname(sniHost);
  if (net.isIP(cleanIp) === 0 || isPrivateOrReservedIp(cleanIp)) {
    return Promise.resolve({
      ip: cleanIp,
      name,
      ok: false,
      latencyMs: null,
      error: 'Недопустимый или локальный IP-адрес',
    });
  }
  if (!cleanSni) {
    return Promise.resolve({
      ip: cleanIp,
      name,
      ok: false,
      latencyMs: null,
      error: 'Недопустимый SNI-домен',
    });
  }

  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (res: GcoreNodeTestResult) => {
      if (!settled) {
        settled = true;
        if (deadlineTimer) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        resolve(res);
      }
    };

    const socket = tls.connect(
      {
        host: cleanIp,
        port: 443,
        servername: cleanSni,
        rejectUnauthorized: true,
        checkServerIdentity: (_host, cert) => tls.checkServerIdentity(cleanSni, cert),
        timeout: timeoutMs,
      },
      () => {
        const latencyMs = Date.now() - start;
        socket.end();
        finish({ ip: cleanIp, name, ok: true, latencyMs });
      }
    );

    deadlineTimer = setTimeout(() => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Таймаут' });
    }, timeoutMs);

    socket.on('error', (err) => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: err.message });
    });

    socket.on('close', () => {
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Соединение закрыто' });
    });

    socket.on('timeout', () => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Таймаут' });
    });
  });
}

function isValidHttpRequestPath(rawPath: string): boolean {
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > 2048) {
    return false;
  }
  return !/[\r\n\0\s\x00-\x1f\x7f]/.test(rawPath);
}

export function probeGcoreIpReal(
  ip: string,
  name: string,
  sniHost: string,
  requestPath = '/',
  timeoutMs = 5000
): Promise<GcoreNodeTestResult> {
  const cleanIp = typeof ip === 'string' ? ip.trim() : '';
  const cleanSni = normalizeAndValidatePublicHostname(sniHost);
  if (net.isIP(cleanIp) === 0 || isPrivateOrReservedIp(cleanIp)) {
    return Promise.resolve({
      ip: cleanIp,
      name,
      ok: false,
      latencyMs: null,
      error: 'Недопустимый или локальный IP-адрес',
    });
  }
  if (!cleanSni) {
    return Promise.resolve({
      ip: cleanIp,
      name,
      ok: false,
      latencyMs: null,
      error: 'Недопустимый SNI-домен',
    });
  }
  if (!isValidHttpRequestPath(requestPath)) {
    return Promise.resolve({
      ip: cleanIp,
      name,
      ok: false,
      latencyMs: null,
      error: 'Недопустимый путь HTTP-запроса',
    });
  }

  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    let buf = '';
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (res: GcoreNodeTestResult) => {
      if (!settled) {
        settled = true;
        if (deadlineTimer) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        resolve(res);
      }
    };

    const socket = tls.connect(
      {
        host: cleanIp,
        port: 443,
        servername: cleanSni,
        rejectUnauthorized: true,
        checkServerIdentity: (_host, cert) => tls.checkServerIdentity(cleanSni, cert),
        timeout: timeoutMs,
      },
      () => {
        const safePath = requestPath.startsWith('/') ? requestPath : `/${requestPath}`;
        socket.write(
          `GET ${safePath} HTTP/1.1\r\nHost: ${cleanSni}\r\nUser-Agent: VPN-Builder-Scanner\r\nConnection: close\r\n\r\n`
        );
      }
    );

    deadlineTimer = setTimeout(() => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Таймаут' });
    }, timeoutMs);

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buf += chunk.toString('latin1');
      const nl = buf.indexOf('\r\n');
      if (nl !== -1 || buf.length > 256) {
        const statusLine = nl !== -1 ? buf.slice(0, nl) : buf;
        const m = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
        const httpStatus = m ? Number(m[1]) : 0;
        const latencyMs = Date.now() - start;
        socket.destroy();
        if (!httpStatus) {
          finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Некорректный HTTP-ответ' });
          return;
        }
        if (httpStatus === 403 || httpStatus === 502 || httpStatus === 503 || httpStatus >= 520) {
          finish({
            ip: cleanIp,
            name,
            ok: false,
            latencyMs: null,
            httpStatus,
            error: httpStatus === 503 ? 'HTTP 503 (Vhost/WAAP)' : `HTTP ${httpStatus}`,
          });
          return;
        }
        finish({ ip: cleanIp, name, ok: true, latencyMs, httpStatus });
      }
    });

    socket.on('error', (err) => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: err.message });
    });

    socket.on('close', () => {
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Соединение закрыто' });
    });

    socket.on('timeout', () => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Таймаут' });
    });
  });
}

const PROBE_CONCURRENCY = 8;

export async function probeGcoreNodes(
  nodes: Array<[string, string]>,
  sniHost: string
): Promise<GcoreNodeTestResult[]> {
  if (nodes.length === 0) return [];
  const results = new Array<GcoreNodeTestResult>(nodes.length);
  let nextIdx = 0;
  const workerCount = Math.min(PROBE_CONCURRENCY, nodes.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < nodes.length) {
        const idx = nextIdx++;
        const [ip, name] = nodes[idx];
        results[idx] = await probeGcoreIp(ip, name, sniHost);
      }
    })
  );
  return results;
}

class NonRetryableSubError extends Error {}

function isRetryableSubError(err: unknown): boolean {
  if (err instanceof NonRetryableSubError) return false;
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (
    typeof code === 'string' &&
    /^(?:CERT_|ERR_TLS_CERT_|UNABLE_TO_VERIFY_|SELF_SIGNED_|DEPTH_ZERO_SELF_SIGNED_|ERR_SSL_)/.test(code)
  ) {
    return false;
  }
  return true;
}

function fetchPinnedHttps(
  resolvedIp: string,
  family: 4 | 6,
  host: string,
  requestPath: string,
  timeoutMs: number
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let req: ReturnType<typeof https.request> | null = null;
    let totalTimer: NodeJS.Timeout | null = null;
    const clearTotalTimer = () => {
      if (totalTimer) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
    };
    const settleResolve = (val: { status: number; body: string }) => {
      if (settled) return;
      settled = true;
      clearTotalTimer();
      resolve(val);
    };
    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTotalTimer();
      if (req && !req.destroyed) req.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    try {
      req = https.request(
        {
          host: resolvedIp,
          family,
          port: 443,
          path: requestPath,
          method: 'GET',
          servername: host,
          rejectUnauthorized: true,
          checkServerIdentity: (_h, cert) => tls.checkServerIdentity(host, cert),
          agent: false,
          headers: {
            Host: host,
            'Cache-Control': 'no-store',
            Connection: 'close',
          },
        },
        (res) => {
          const status = res.statusCode || 0;
          if (status >= 300 && status < 400) {
            res.resume();
            req?.destroy();
            settleReject(
              new NonRetryableSubError(`Перенаправление (HTTP ${status}) запрещено при проверке подписки`)
            );
            return;
          }
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          res.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > MAX_SUB_BODY_BYTES) {
              res.destroy();
              req?.destroy();
              settleReject(
                new NonRetryableSubError('Ответ сервера подписки превышает допустимый размер')
              );
              return;
            }
            chunks.push(chunk);
          });
          res.on('error', settleReject);
          res.on('close', () => {
            if (!settled && !res.complete) {
              settleReject(new Error('Соединение прервано до получения ответа'));
            }
          });
          res.on('end', () => {
            settleResolve({
              status,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
        }
      );
    } catch (err) {
      settleReject(err);
      return;
    }

    totalTimer = setTimeout(() => {
      if (req && !req.destroyed) {
        req.destroy(new Error('Таймаут проверки подписки'));
      } else {
        settleReject(new Error('Таймаут проверки подписки'));
      }
    }, timeoutMs);

    req.setTimeout(timeoutMs, () => {
      req?.destroy(new Error('Таймаут проверки подписки'));
    });
    req.on('error', settleReject);
    req.end();
  });
}

export async function testDirectSubscription(
  gcoreDomain: string,
  securePath: string
): Promise<SubTestResult> {
  const host = normalizeAndValidatePublicHostname(gcoreDomain);
  if (!host) {
    return { ok: false, error: 'Недопустимый домен Gcore (допускается только публичное доменное имя)' };
  }
  if (!isValidSecurePath(securePath)) {
    return { ok: false, error: 'Недопустимый формат securePath' };
  }

  const start = Date.now();
  try {
    let dnsTimer: ReturnType<typeof setTimeout> | null = null;
    const records = await Promise.race([
      dns.promises.lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        dnsTimer = setTimeout(() => reject(new Error('Таймаут DNS-запроса для домена Gcore')), 5000);
      }),
    ]).finally(() => {
      if (dnsTimer) {
        clearTimeout(dnsTimer);
        dnsTimer = null;
      }
    });
    if (!records.length) {
      return { ok: false, error: 'DNS не вернул адресов для домена Gcore' };
    }
    // Anti-DNS-rebinding: reject if ANY resolved A/AAAA record points to private/loopback/reserved IP
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          error: 'Заблокировано: домен разрешается в локальный или зарезервированный IP-адрес',
        };
      }
    }

    // Deduplicate verified records and prefer IPv4 first so dual-stack domains work on IPv4-only networks
    const seen = new Set<string>();
    const verified = records
      .map((rec) => ({
        address: rec.address.trim(),
        family: (rec.family === 6 || net.isIP(rec.address.trim()) === 6 ? 6 : 4) as 4 | 6,
      }))
      .filter((rec) => {
        const key = rec.address.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    const ordered = [
      ...verified.filter((rec) => rec.family === 4),
      ...verified.filter((rec) => rec.family === 6),
    ];

    const requestPath = `/${encodeURIComponent(securePath)}/gcore`;
    const totalDeadline = start + 12_000;
    let fetched: { status: number; body: string } | null = null;
    let lastErr: unknown;
    for (let i = 0; i < ordered.length; i++) {
      const remainingMs = totalDeadline - Date.now();
      if (i > 0 && remainingMs <= 0) break;
      const attemptTimeoutMs = i === 0 ? 8000 : Math.min(8000, Math.max(1000, remainingMs));
      const candidate = ordered[i];
      try {
        fetched = await fetchPinnedHttps(
          candidate.address,
          candidate.family,
          host,
          requestPath,
          attemptTimeoutMs
        );
        break;
      } catch (err) {
        lastErr = err;
        if (!isRetryableSubError(err)) {
          throw err;
        }
      }
    }
    if (!fetched) {
      throw lastErr instanceof Error ? lastErr : new Error('Не удалось подключиться к домену Gcore');
    }

    const { status, body } = fetched;
    const latencyMs = Date.now() - start;
    if (status < 200 || status >= 300) {
      return { ok: false, status, latencyMs, error: `HTTP ${status}` };
    }
    const trimmed = body.trim();
    if (!trimmed) {
      return {
        ok: false,
        status,
        latencyMs,
        lineCount: 0,
        error: 'Пустой ответ от сервера подписки',
      };
    }

    const vpnUriRe = /^(vless|warp|trojan|vmess|ss|hy2|hysteria2|tuic):\/\//i;
    const extractValidLines = (text: string) =>
      text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => vpnUriRe.test(l));

    let validLines = extractValidLines(trimmed);
    if (validLines.length === 0 && /^[A-Za-z0-9+/=\s_-]+$/.test(trimmed)) {
      const normalizedB64 = trimmed
        .replace(/\s+/g, '')
        .replace(/-/g, '+')
        .replace(/_/g, '/');
      const padLen = (4 - (normalizedB64.length % 4)) % 4;
      const decoded = Buffer.from(normalizedB64 + '='.repeat(padLen), 'base64').toString('utf8');
      validLines = extractValidLines(decoded);
    }

    if (validLines.length === 0) {
      return {
        ok: false,
        status,
        latencyMs,
        lineCount: 0,
        error: 'Ответ не содержит валидную подписку (возможно, страница заглушки или WAAP)',
      };
    }

    return { ok: true, status, latencyMs, lineCount: validLines.length };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
