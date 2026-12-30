import { session } from 'electron';
import type { PublicIpInfo } from '../../shared/types';
import { probeGcoreNodes } from '../gcoreTest';
import { checkPublicIp, runLeakTest, runSpeedTest, scanCleanIps } from '../netTests';
import { clearNodeBlacklist, getNodeReputationMap, recordNodeProbeResults } from '../nodeReputation';
import { checkWebRtcLeakWithRust, probeNodesWithRust } from '../rustProbe';
import { loadState } from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';

const MAX_IPINFO_BYTES = 64 * 1024;
const MAX_TRACE_BYTES = 32 * 1024;

async function readBoundedText(res: Response, maxBytes: number, label: string): Promise<string> {
  const contentLen = Number(res.headers?.get?.('content-length') ?? 0);
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    await Promise.resolve(res.body?.cancel?.()).catch(() => {});
    throw new Error(`Ответ ${label} превышает лимит ${Math.round(maxBytes / 1024)} КБ.`);
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`Ответ ${label} превышает лимит ${Math.round(maxBytes / 1024)} КБ.`);
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock?.();
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`Ответ ${label} превышает лимит ${Math.round(maxBytes / 1024)} КБ.`);
  }
  return text;
}

function parseCdnTrace(text: string): { ip?: string; loc?: string; colo?: string } {
  const result: { ip?: string; loc?: string; colo?: string } = {};
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'ip') result.ip = val;
    else if (key === 'loc') result.loc = val;
    else if (key === 'colo') result.colo = val;
  }
  return result;
}

export function registerNetworkIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  handle('net:get-traffic', () => ctx.trafficMonitor.getStats());

  const ipCheckPromises = new Map<string, Promise<PublicIpInfo>>();
  handle('myvpn:checkPublicIp', async () => {
    const viaProxy = Boolean(ctx.singbox.personal.isRunning);
    const port = viaProxy && !ctx.tunActive ? ctx.singbox.personal.port : null;
    const key = `${ctx.personalSessionEpoch}:${port}:${ctx.nodeHealth?.status.active?.tag ?? ''}`;
    const existing = ipCheckPromises.get(key);
    if (existing) return existing;
    const promise = (async (): Promise<PublicIpInfo> => {
      const start = Date.now();
      try {
        const probe = session.fromPartition('vpn-builder-ipcheck');
        await probe.setProxy(
          port ? { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${port}` } : { mode: 'direct' }
        );
        await probe.closeAllConnections();
        try {
          const res = await probe.fetch('https://ipinfo.io/json', {
            signal: AbortSignal.timeout(7000),
            cache: 'no-store',
            redirect: 'error',
          });
          if (res.ok) {
            const bodyText = await readBoundedText(res, MAX_IPINFO_BYTES, 'ipinfo.io');
            const parsed = JSON.parse(bodyText) as {
              ip?: string;
              country?: string;
              city?: string;
              org?: string;
            };
            if (typeof parsed.ip === 'string' && parsed.ip) {
              return {
                ok: true,
                ip: parsed.ip,
                country: typeof parsed.city === 'string' && parsed.city ? parsed.city : undefined,
                city: typeof parsed.city === 'string' ? parsed.city.trim() || undefined : undefined,
                countryCode: typeof parsed.country === 'string' ? parsed.country.toUpperCase() : undefined,
                isp: typeof parsed.org === 'string' ? parsed.org : undefined,
                viaProxy,
                latencyMs: Date.now() - start,
              };
            }
          }
        } catch {
          // Try Chromium trace fallback (uses OS CA store) before Node HTTPS fallback
        }

        const traceRes = await probe.fetch('https://1.1.1.1/cdn-cgi/trace', {
          signal: AbortSignal.timeout(7000),
          cache: 'no-store',
          redirect: 'error',
        });
        if (traceRes.ok) {
          const traceText = await readBoundedText(traceRes, MAX_TRACE_BYTES, '1.1.1.1');
          const trace = parseCdnTrace(traceText);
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
        }
      } catch {
        // Fallback to netTests checkPublicIp below
      }
      return checkPublicIp(port);
    })().finally(() => {
      if (ipCheckPromises.get(key) === promise) {
        ipCheckPromises.delete(key);
      }
    });
    ipCheckPromises.set(key, promise);
    return promise;
  });

  handle('net:leak-test', async () => {
    const port = ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : null;
    const state = await loadState();
    const report = await runLeakTest({
      proxyPort: port,
      state,
      tunActive: ctx.tunActive,
    } as Parameters<typeof runLeakTest>[0] & { tunActive?: boolean });
    ctx.lastLeakTest = report;
    return report;
  });

  handle('net:speed-test', async (_e, rawOptions: unknown) => {
    const port = ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : null;
    if (!port) {
      return {
        ok: false,
        sizeMb: 5,
        direction: 'both',
        error: 'Сначала запустите VPN.',
      };
    }
    if (ctx.speedTestAbort) {
      return {
        ok: false,
        sizeMb: 5,
        direction: 'both',
        error: 'Тест скорости уже выполняется.',
      };
    }
    const optsObj = (rawOptions && typeof rawOptions === 'object' ? rawOptions : {}) as Record<string, unknown>;
    const sizeMb = ([1, 5, 10, 25].includes(Number(optsObj.sizeMb)) ? Number(optsObj.sizeMb) : 5) as 1 | 5 | 10 | 25;
    const direction =
      optsObj.direction === 'download' || optsObj.direction === 'upload' || optsObj.direction === 'both'
        ? optsObj.direction
        : 'both';
    const controller = new AbortController();
    ctx.speedTestAbort = controller;
    try {
      return await runSpeedTest(port, { sizeMb, direction }, controller.signal);
    } finally {
      if (ctx.speedTestAbort === controller) {
        ctx.speedTestAbort = null;
      }
    }
  });

  handle('net:speed-test-cancel', () => {
    if (ctx.speedTestAbort) {
      ctx.speedTestAbort.abort();
      return true;
    }
    return false;
  });

  handle('net:scan-clean-ips', async (_e, customIps: unknown) => {
    const state = await loadState();
    const sniHost = state.gcoreDomain?.trim() || '';
    if (!sniHost) {
      return {
        ok: false,
        results: [],
        skippedPrivate: 0,
        error: 'Сначала укажите домен Gcore CDN.',
      };
    }
    const list = Array.isArray(customIps)
      ? customIps.filter((item): item is string => typeof item === 'string').slice(0, 30)
      : [];
    ctx.emitLog('app', 'Запущено реальное сканирование Clean IP (TLS + HTTP проверка узлов)…', 'info');
    const requestPath = state.securePath ? `/${encodeURIComponent(state.securePath)}/gcore` : '/';
    return scanCleanIps(sniHost, list, 30, 3000, { realHttpCheck: true, requestPath });
  });

  handle('net:probe-countries', async () => {
    const state = await loadState();
    const nodes = Array.isArray(state.nodes) ? state.nodes : [];
    const sni = state.gcoreDomain?.trim() || '';
    if (nodes.length === 0) {
      return { ok: false, engine: 'rust' as const, elapsedMs: 0, reputation: getNodeReputationMap(), error: 'Нет серверов для проверки.' };
    }
    const ips = nodes.map(([ip]) => ip);
    const rust = await probeNodesWithRust(ips, sni, 2500);
    if (rust.ok) {
      const reputation = recordNodeProbeResults(rust.results);
      return { ok: true, engine: 'rust' as const, elapsedMs: rust.elapsedMs, reputation };
    }
    const t0 = Date.now();
    const fallback = await probeGcoreNodes(nodes, sni);
    const reputation = recordNodeProbeResults(
      fallback.map((item) => ({
        ip: item.ip,
        ok: item.ok,
        tcpMs: item.latencyMs ?? null,
        tlsMs: item.latencyMs ?? null,
        dpiStatus: item.ok ? 'ok' : 'timeout',
        error: item.error ?? null,
      }))
    );
    return { ok: true, engine: 'js-fallback' as const, elapsedMs: Date.now() - t0, reputation };
  });

  handle('net:webrtc-leak-check', async () => {
    const vpnPort = ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : null;
    let vpnIp: string | null = null;
    if (vpnPort) {
      const ipRes = await checkPublicIp(vpnPort).catch(() => null);
      if (ipRes?.ok && ipRes.ip) vpnIp = ipRes.ip;
    }
    const res = await checkWebRtcLeakWithRust(vpnIp, 2000);
    return {
      ...res,
      connectionMode: ctx.tunActive ? ('tun' as const) : ('proxy' as const),
    };
  });

  handle('net:node-reputation', () => getNodeReputationMap());
  handle('net:clear-node-blacklist', () => clearNodeBlacklist());
}
