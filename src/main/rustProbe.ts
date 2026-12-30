import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export type RustDpiStatus = 'ok' | 'dpi_reset' | 'tls_alert' | 'timeout' | 'refused';

export interface RustNodeProbeItem {
  ip: string;
  ok: boolean;
  tcpMs: number | null;
  tlsMs: number | null;
  totalMs?: number | null;
  dpiStatus: RustDpiStatus;
  fragmentOk?: boolean;
  serverBytes?: number;
  error: string | null;
}

export interface RustNodeProbeResponse {
  ok: boolean;
  engine: 'rust' | 'js-fallback';
  elapsedMs: number;
  fragmentRecommended?: boolean;
  results: RustNodeProbeItem[];
}

export interface RustLeakCheckResponse {
  ok: boolean;
  engine: 'rust' | 'unavailable';
  webrtcLeak: boolean;
  webrtcIp: string | null;
  stunRttMs: number | null;
  ipv6Exposed: boolean;
  error?: string;
}

const BIN_NAME = process.platform === 'win32' ? 'edge-probe.exe' : 'edge-probe';

export function resolveEdgeProbeBinary(): string | null {
  const candidates: string[] = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'bin', BIN_NAME));
  }
  try {
    const appPath = app?.getAppPath?.();
    if (appPath) {
      candidates.push(path.join(appPath, 'resources', 'bin', BIN_NAME));
      candidates.push(path.join(appPath, 'native', 'edge-probe', 'target', 'release', BIN_NAME));
    }
  } catch {
    // app may not be initialized in unit tests
  }
  candidates.push(path.resolve(process.cwd(), 'resources', 'bin', BIN_NAME));
  candidates.push(path.resolve(process.cwd(), 'native', 'edge-probe', 'target', 'release', BIN_NAME));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // skip inaccessible candidate
    }
  }
  return null;
}

function runEdgeProbe(args: string[], stdinText: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const bin = resolveEdgeProbeBinary();
    if (!bin) {
      reject(new Error('edge-probe binary not found'));
      return;
    }
    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {}
      reject(new Error('edge-probe timed out'));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < 1_000_000) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 64_000) stderr += chunk;
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || `edge-probe exited with code ${code}`));
        return;
      }
      resolve(stdout.trim());
    });
    if (stdinText) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

export async function probeNodesWithRust(
  ips: string[],
  sni: string,
  timeoutMs = 2500
): Promise<RustNodeProbeResponse> {
  const startedAt = Date.now();
  const cleanIps = Array.from(new Set(ips.map((ip) => ip.trim()).filter(Boolean)));
  if (cleanIps.length === 0) {
    return { ok: true, engine: 'rust', elapsedMs: 0, results: [] };
  }
  const safeSni = (sni || '').replace(/[\r\n\t\0]/g, '').trim();
  const stdinLines = cleanIps.map((ip) => `${ip}\t443\t${safeSni}`).join('\n') + '\n';
  try {
    const raw = await runEdgeProbe(['probe-nodes', String(timeoutMs)], stdinLines, Math.max(timeoutMs + 4000, 6000));
    const parsed = JSON.parse(raw) as {
      ok?: boolean;
      fragmentRecommended?: boolean;
      results?: RustNodeProbeItem[];
    };
    if (parsed.ok && Array.isArray(parsed.results)) {
      return {
        ok: true,
        engine: 'rust',
        elapsedMs: Date.now() - startedAt,
        fragmentRecommended: Boolean(parsed.fragmentRecommended),
        results: parsed.results,
      };
    }
  } catch {
    // Fall back to JS prober when native binary is unavailable
  }
  return {
    ok: false,
    engine: 'js-fallback',
    elapsedMs: Date.now() - startedAt,
    results: [],
  };
}

export async function checkWebRtcLeakWithRust(
  vpnIp?: string | null,
  timeoutMs = 2000
): Promise<RustLeakCheckResponse> {
  const cleanVpnIp = (vpnIp || '').replace(/[\r\n\t\0\s]/g, '').trim() || '-';
  try {
    const raw = await runEdgeProbe(
      ['leak-check', cleanVpnIp, String(timeoutMs)],
      '',
      Math.max(timeoutMs + 3000, 5000)
    );
    const parsed = JSON.parse(raw) as {
      ok?: boolean;
      webrtcLeak?: boolean;
      webrtcIp?: string | null;
      stunRttMs?: number | null;
      ipv6Exposed?: boolean;
    };
    if (parsed.ok) {
      return {
        ok: true,
        engine: 'rust',
        webrtcLeak: Boolean(parsed.webrtcLeak),
        webrtcIp: typeof parsed.webrtcIp === 'string' ? parsed.webrtcIp : null,
        stunRttMs: typeof parsed.stunRttMs === 'number' ? parsed.stunRttMs : null,
        ipv6Exposed: Boolean(parsed.ipv6Exposed),
      };
    }
  } catch (err) {
    return {
      ok: false,
      engine: 'unavailable',
      webrtcLeak: false,
      webrtcIp: null,
      stunRttMs: null,
      ipv6Exposed: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  return {
    ok: false,
    engine: 'unavailable',
    webrtcLeak: false,
    webrtcIp: null,
    stunRttMs: null,
    ipv6Exposed: false,
  };
}
