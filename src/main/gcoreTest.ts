import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { GcoreNodeTestResult, SubTestResult } from '../shared/types';

const HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SECURE_PATH_RE = /^[A-Za-z0-9_-]{4,128}$/;
const MAX_SUB_BODY_BYTES = 512 * 1024;

function parseIpv4Parts(ip: string): [number, number, number, number] | null {
  if (net.isIP(ip) !== 4) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const ipWithoutZone = ip.includes('%') ? ip.slice(0, ip.indexOf('%')) : ip;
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

  // IPv6 checks (including IPv4-mapped ::ffff:a.b.c.d and hex form ::ffff:7f00:1)
  if (ipWithoutZone === '::' || ipWithoutZone === '::1') return true;
  if (ipWithoutZone.startsWith('::ffff:')) {
    const mapped = ipWithoutZone.slice('::ffff:'.length);
    if (net.isIP(mapped) === 4) {
      return isPrivateOrReservedIp(mapped);
    }
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIp(v4);
    }
    return true;
  }

  // Expand first 16-bit hextet to detect fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast), 100::/64 (discard)
  const firstGroup = ipWithoutZone.split(':')[0];
  if (!firstGroup) {
    // Starts with :: (e.g. ::1 handled above, ::ffff: handled above, ::a.b.c.d IPv4-compatible)
    const rest = ipWithoutZone.slice(2);
    if (net.isIP(rest) === 4) return isPrivateOrReservedIp(rest);
    return true;
  }
  const firstVal = parseInt(firstGroup, 16);
  if (!Number.isFinite(firstVal)) return true;
  if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstVal & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (firstVal === 0x0100) return true; // 100::/64 discard prefix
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
    const finish = (res: GcoreNodeTestResult) => {
      if (!settled) {
        settled = true;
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

    socket.on('error', (err) => {
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: err.message });
    });

    socket.on('timeout', () => {
      socket.destroy();
      finish({ ip: cleanIp, name, ok: false, latencyMs: null, error: 'Таймаут' });
    });
  });
}

export async function probeGcoreNodes(
  nodes: Array<[string, string]>,
  sniHost: string
): Promise<GcoreNodeTestResult[]> {
  return Promise.all(nodes.map(([ip, name]) => probeGcoreIp(ip, name, sniHost)));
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
    const settleResolve = (val: { status: number; body: string }) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const req = https.request(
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
          req.destroy();
          settleReject(new Error(`Перенаправление (HTTP ${status}) запрещено при проверке подписки`));
          return;
        }
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_SUB_BODY_BYTES) {
            res.destroy();
            req.destroy();
            settleReject(new Error('Ответ сервера подписки превышает допустимый размер'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', settleReject);
        res.on('end', () => {
          settleResolve({
            status,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Таймаут проверки подписки'));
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
    const records = await dns.promises.lookup(host, { all: true, verbatim: true });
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

    const chosen = records[0];
    const family: 4 | 6 = chosen.family === 6 ? 6 : 4;
    const { status, body } = await fetchPinnedHttps(
      chosen.address,
      family,
      host,
      `/${encodeURIComponent(securePath)}/gcore`,
      8000
    );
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
      const decoded = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8');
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
