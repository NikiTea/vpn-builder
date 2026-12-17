import tls from 'node:tls';
import type { GcoreNodeTestResult, SubTestResult } from '../shared/types';

export function probeGcoreIp(
  ip: string,
  name: string,
  sniHost: string,
  timeoutMs = 5000
): Promise<GcoreNodeTestResult> {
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
        host: ip.trim(),
        port: 443,
        servername: sniHost.trim(),
        rejectUnauthorized: true,
        timeout: timeoutMs,
      },
      () => {
        const latencyMs = Date.now() - start;
        socket.end();
        finish({ ip, name, ok: true, latencyMs });
      }
    );

    socket.on('error', (err) => {
      finish({ ip, name, ok: false, latencyMs: null, error: err.message });
    });

    socket.on('timeout', () => {
      socket.destroy();
      finish({ ip, name, ok: false, latencyMs: null, error: 'Таймаут' });
    });
  });
}

export async function probeGcoreNodes(
  nodes: Array<[string, string]>,
  sniHost: string
): Promise<GcoreNodeTestResult[]> {
  return Promise.all(nodes.map(([ip, name]) => probeGcoreIp(ip, name, sniHost)));
}

export async function testDirectSubscription(
  gcoreDomain: string,
  securePath: string
): Promise<SubTestResult> {
  const url = `https://${gcoreDomain.replace(/^https?:\/\//, '').trim()}/${securePath}/gcore`;
  const start = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const body = await res.text();
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { ok: false, status: res.status, latencyMs, error: `HTTP ${res.status}` };
    }
    const trimmed = body.trim();
    if (!trimmed) {
      return {
        ok: false,
        status: res.status,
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
        status: res.status,
        latencyMs,
        lineCount: 0,
        error: 'Ответ не содержит валидную подписку (возможно, страница заглушки или WAAP)',
      };
    }

    return { ok: true, status: res.status, latencyMs, lineCount: validLines.length };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally { clearTimeout(timer); }
}
