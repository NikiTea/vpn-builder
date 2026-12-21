import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import path from 'node:path';
import { app } from 'electron';
import { getCfAuthDir } from './store';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

export type CfLogFn = (msg: string, level?: 'info' | 'warn' | 'error') => void;

export interface CfApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: {
    success?: boolean;
    result?: T;
    errors?: Array<{ code: number; message: string }>;
  } | null;
}

export function getWranglerConfigTomlPath(): string {
  return path.join(getCfAuthDir(), '.wrangler', 'config', 'default.toml');
}

export function resolveWranglerCli(): string {
  const candidates = [
    path.join(app.getAppPath(), 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
    path.join(process.resourcesPath || '', 'app', 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
    path.join(process.cwd(), 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      return c;
    }
  }
  try {
    return require.resolve('wrangler/wrangler-dist/cli.js');
  } catch {
    throw new Error('Не найден модуль wrangler/wrangler-dist/cli.js');
  }
}

function ensureWranglerPreloadShim(): string {
  const shimPath = path.join(app.getPath('userData'), 'wrangler-preload.cjs');
  const content = "Object.defineProperty(process,'defaultApp',{value:true,configurable:true});\n";
  if (!fs.existsSync(shimPath) || fs.readFileSync(shimPath, 'utf8') !== content) {
    fs.mkdirSync(path.dirname(shimPath), { recursive: true });
    fs.writeFileSync(shimPath, content, 'utf8');
  }
  return shimPath;
}

export function readOAuthToken(): string {
  const tomlPath = getWranglerConfigTomlPath();
  if (!fs.existsSync(tomlPath)) {
    throw new Error('Вы ещё не авторизовались в Cloudflare. Нажмите «Подключить Cloudflare».');
  }
  if (process.platform !== 'win32') fs.chmodSync(tomlPath, 0o600);
  const toml = fs.readFileSync(tomlPath, 'utf8');
  const match = toml.match(/^\s*oauth_token\s*=\s*"([^"]+)"/m);
  if (!match) {
    throw new Error('Токен Cloudflare не найден в конфиге wrangler. Повторите вход.');
  }
  return match[1];
}

export function hasOAuthToken(): boolean {
  try {
    readOAuthToken();
    return true;
  } catch {
    return false;
  }
}

let refreshInFlight: Promise<string> | null = null;

export async function refreshOAuthToken(
  bootstrapPort: number | null,
  onLog?: CfLogFn
): Promise<string> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    try {
      await runWranglerCommand(['whoami'], bootstrapPort, app.getPath('userData'), onLog);
      return readOAuthToken();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Токен Cloudflare истёк и не удалось обновить автоматически. Вернитесь на Шаг 1 и нажмите «Переподключить Cloudflare (OAuth)». (${detail})`
      );
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function isTokenExpiredResponse(resp: CfApiResponse<unknown>): boolean {
  if (resp.status === 401) return true;
  const errors = resp.data?.errors;
  if (!Array.isArray(errors)) return false;
  return errors.some(
    (e) =>
      e.code === 9109 ||
      e.code === 9106 ||
      /invalid access token|expired/i.test(e.message || '')
  );
}

export function clearOAuthSession(): void {
  const dir = getCfAuthDir();
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function buildWranglerEnv(
  bootstrapPort: number | null,
  extraEnv?: Record<string, string>
): NodeJS.ProcessEnv {
  const cfAuth = getCfAuthDir();
  fs.mkdirSync(cfAuth, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(cfAuth, 0o700);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(extraEnv || {}),
    ELECTRON_RUN_AS_NODE: '1',
    XDG_CONFIG_HOME: cfAuth,
    NO_PROXY: 'localhost,127.0.0.1',
    no_proxy: 'localhost,127.0.0.1',
  };
  delete env.CI;
  // OAuth must use this profile, not a token inherited from the shell.
  for (const key of ['CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CF_API_KEY', 'CLOUDFLARE_EMAIL', 'CF_EMAIL', 'CLOUDFLARE_ACCOUNT_ID', 'CF_ACCOUNT_ID', 'WRANGLER_HOME']) delete env[key];
  if (bootstrapPort) {
    const proxyUrl = `http://127.0.0.1:${bootstrapPort}`;
    env.HTTPS_PROXY = proxyUrl;
    env.HTTP_PROXY = proxyUrl;
    env.https_proxy = proxyUrl;
    env.http_proxy = proxyUrl;
  }
  return env;
}

function runWranglerOnce(
  args: string[],
  bootstrapPort: number | null,
  cwd: string,
  onLog?: CfLogFn,
  extraEnv?: Record<string, string>
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const wranglerCli = resolveWranglerCli();
    const preloadPath = ensureWranglerPreloadShim();
    const env = buildWranglerEnv(bootstrapPort, extraEnv);
    const child = spawn(process.execPath, ['-r', preloadPath, wranglerCli, ...args], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d: Buffer) => {
      const s = d.toString('utf8');
      stdout += s;
      const clean = s.trim();
      if (clean && onLog) onLog(`[wrangler] ${clean}`, 'info');
    });
    child.stderr?.on('data', (d: Buffer) => {
      const s = d.toString('utf8');
      stderr += s;
      const clean = s.trim();
      if (clean && onLog) onLog(`[wrangler] ${clean}`, 'warn');
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const msg = [stdout, stderr].filter(Boolean).join('\n').trim();
        reject(new Error(`wrangler ${args.join(' ')} завершился с кодом ${code}${msg ? `:\n${msg}` : ''}`));
      }
    });
  });
}

function isNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /fetch failed|ECONN[A-Z]*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|TLS|network|timeout|aborted|\b(?:error\s*1020|blocked by cloudflare)\b/i.test(
    msg
  );
}

export async function runWranglerCommand(
  args: string[],
  bootstrapPort: number | null,
  cwd: string,
  onLog?: CfLogFn,
  extraEnv?: Record<string, string>
): Promise<{ stdout: string; stderr: string }> {
  // Always try direct first (works with user's own VPN or direct ISP access to api.cloudflare.com)
  try {
    return await runWranglerOnce(args, null, cwd, onLog, extraEnv);
  } catch (directErr) {
    if (!bootstrapPort || !isNetworkError(directErr)) {
      throw directErr;
    }
    onLog?.('[wrangler] Прямое подключение к Cloudflare API не удалось — пробуем через прокси регистрации...', 'warn');
    return runWranglerOnce(args, bootstrapPort, cwd, onLog, extraEnv);
  }
}

let activeLoginProc: ChildProcess | null = null;

export function cancelWranglerLogin(): void {
  if (activeLoginProc && !activeLoginProc.killed) {
    activeLoginProc.kill();
    activeLoginProc = null;
  }
}

export function startWranglerOAuthLogin(
  bootstrapPort: number | null,
  onAuthUrl: (url: string) => void,
  onLog: CfLogFn
): Promise<string> {
  cancelWranglerLogin();
  return new Promise((resolve, reject) => {
    const wranglerCli = resolveWranglerCli();
    const preloadPath = ensureWranglerPreloadShim();
    const env = buildWranglerEnv(bootstrapPort);
    const child = spawn(process.execPath, ['-r', preloadPath, wranglerCli, 'login', '--browser=false'], {
      cwd: app.getPath('userData'),
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeLoginProc = child;

    let combined = '';
    let urlEmitted = false;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cancelWranglerLogin();
        reject(new Error('Таймаут ожидания входа через Cloudflare OAuth (3 минуты).'));
      }
    }, 180_000);

    const inspectChunk = (chunk: string, level: 'info' | 'warn') => {
      combined += chunk;
      const clean = chunk.trim();
      if (clean && !/https?:|oauth_token|refresh_token|authorization/i.test(clean)) onLog(`[wrangler login] ${clean}`, level);
      if (!urlEmitted) {
        const match = combined.match(/https:\/\/dash\.cloudflare\.com\/oauth2\/auth[^\s"'<>]+/i);
        if (match) {
          urlEmitted = true;
          onAuthUrl(match[0]);
        }
      }
    };

    child.stdout?.on('data', (d: Buffer) => inspectChunk(d.toString('utf8'), 'info'));
    child.stderr?.on('data', (d: Buffer) => inspectChunk(d.toString('utf8'), 'warn'));

    child.on('error', (err) => {
      clearTimeout(timer);
      if (activeLoginProc === child) activeLoginProc = null;
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      if (activeLoginProc === child) activeLoginProc = null;
      if (settled) return;
      settled = true;
      if (code === 0) {
        try {
          resolve(readOAuthToken());
        } catch (err) {
          reject(err);
        }
      } else {
        reject(new Error(`wrangler login завершился с кодом ${code}`));
      }
    });
  });
}

function httpsOverHttpProxy<T>(
  targetUrl: string,
  method: string,
  headers: Record<string, string>,
  bodyStr: string | undefined,
  proxyPort: number
): Promise<CfApiResponse<T>> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const targetPort = Number(parsed.port) || 443;
    let settled = false;
    let tlsTimer: NodeJS.Timeout | null = null;
    let activeReq: http.ClientRequest | null = null;
    let rawSocket: import('node:net').Socket | null = null;
    let tlsSock: tls.TLSSocket | null = null;

    const cleanupSockets = () => {
      if (tlsTimer) {
        clearTimeout(tlsTimer);
        tlsTimer = null;
      }
      if (activeReq && !activeReq.destroyed) activeReq.destroy();
      if (tlsSock && !tlsSock.destroyed) tlsSock.destroy();
      if (rawSocket && !rawSocket.destroyed) rawSocket.destroy();
    };
    const finishResolve = (res: CfApiResponse<T>) => {
      if (!settled) {
        settled = true;
        cleanupSockets();
        resolve(res);
      }
    };
    const finishReject = (err: Error) => {
      if (!settled) {
        settled = true;
        cleanupSockets();
        reject(err);
      }
    };

    const connectReq = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${parsed.hostname}:${targetPort}`,
      timeout: 20_000,
    });

    connectReq.on('connect', (res, socket) => {
      connectReq.setTimeout(0);
      rawSocket = socket;
      if (res.statusCode !== 200) {
        finishReject(new Error(`Proxy CONNECT failed with HTTP ${res.statusCode}`));
        return;
      }
      socket.on('error', (err) => finishReject(err));

      tlsTimer = setTimeout(() => {
        finishReject(new Error('Proxy TLS handshake timeout'));
      }, 20_000);

      tlsSock = tls.connect({
        socket,
        servername: parsed.hostname,
      });
      tlsSock.once('secureConnect', () => {
        if (tlsTimer) {
          clearTimeout(tlsTimer);
          tlsTimer = null;
        }
      });
      tlsSock.on('error', (err) => {
        finishReject(err);
      });

      const currentTlsSock = tlsSock;
      const req = https.request(
        {
          hostname: parsed.hostname,
          port: targetPort,
          path: parsed.pathname + parsed.search,
          method,
          headers,
          agent: false,
          timeout: 25_000,
          createConnection: () => currentTlsSock,
        },
        (resp) => {
          const chunks: Buffer[] = [];
          resp.on('data', (c: Buffer) => chunks.push(c));
          resp.on('error', (err) => {
            finishReject(err);
          });
          resp.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let data: CfApiResponse<T>['data'] = null;
            try {
              data = JSON.parse(raw);
            } catch {
              data = null;
            }
            const status = resp.statusCode || 0;
            finishResolve({ status, ok: status >= 200 && status < 300, data });
          });
        }
      );
      activeReq = req;
      req.on('error', (err) => {
        finishReject(err);
      });
      req.on('timeout', () => {
        req.destroy(new Error('Cloudflare API request timeout'));
      });
      if (bodyStr !== undefined) {
        req.write(bodyStr);
      }
      req.end();
    });

    connectReq.on('error', (err) => finishReject(err));
    connectReq.on('timeout', () => {
      connectReq.destroy(new Error('Proxy CONNECT timeout'));
    });
    connectReq.end();
  });
}

async function sendCfRequestOnce<T = unknown>(
  token: string,
  endpoint: string,
  opts: { method?: string; body?: unknown; bootstrapPort?: number | null } = {}
): Promise<CfApiResponse<T>> {
  const method = opts.method || 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
    headers['Content-Length'] = String(Buffer.byteLength(payload));
  }
  const url = `${CF_API_BASE}${endpoint}`;

  // Try direct connection first (api.cloudflare.com works directly or via user's own VPN);
  // fall back to bootstrap proxy only if direct connection fails.
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(12_000),
    });
    const data = (await res.json().catch(() => null)) as CfApiResponse<T>['data'];
    return { status: res.status, ok: res.ok, data };
  } catch (directErr) {
    if (!opts.bootstrapPort) {
      throw directErr;
    }
    return httpsOverHttpProxy<T>(url, method, headers, payload, opts.bootstrapPort);
  }
}

export async function cfRequest<T = unknown>(
  token: string,
  endpoint: string,
  opts: { method?: string; body?: unknown; bootstrapPort?: number | null } = {}
): Promise<CfApiResponse<T>> {
  let effectiveToken = token;
  try {
    effectiveToken = readOAuthToken();
  } catch {
    // fallback to passed token
  }
  const first = await sendCfRequestOnce<T>(effectiveToken, endpoint, opts);
  if (!isTokenExpiredResponse(first)) {
    return first;
  }

  // OAuth access_token expires after ~1 hour: auto-refresh via wrangler whoami and retry once
  const freshToken = await refreshOAuthToken(opts.bootstrapPort ?? null);
  return sendCfRequestOnce<T>(freshToken, endpoint, opts);
}

export function unwrapCf<T>(resp: CfApiResponse<T>, context: string): T {
  if (!resp.ok || !resp.data?.success || resp.data.result === undefined) {
    const errs =
      resp.data?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') ||
      `HTTP ${resp.status}`;
    throw new Error(`${context}: ${errs}`);
  }
  return resp.data.result;
}
