import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import path from 'node:path';
import { app } from 'electron';
import type { CloudflareAccountInfo } from '../shared/types';
import {
  beginTransientWranglerToml,
  clearOAuthVault,
  endTransientWranglerToml,
  extractOAuthTokenFromToml,
  getWranglerConfigTomlPath as getVaultWranglerConfigTomlPath,
  readOAuthToml,
  withTransientWranglerToml,
} from './oauthVault';
import { getCfAuthDir } from './store';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

export const CF_API_TOKEN_CREATION_URL = (() => {
  const permissions = JSON.stringify([
    { key: 'workers_scripts', type: 'edit' },
    { key: 'page', type: 'edit' },
    { key: 'workers_kv_storage', type: 'edit' },
    { key: 'account_settings', type: 'read' },
    { key: 'user_details', type: 'read' },
  ]);
  const url = new URL('https://dash.cloudflare.com/profile/api-tokens');
  url.searchParams.set('permissionGroupKeys', permissions);
  url.searchParams.set('accountId', '*');
  url.searchParams.set('zoneId', 'all');
  url.searchParams.set('name', 'VPN-Builder');
  return url.toString();
})();

/**
 * Extracts a clean Cloudflare Bearer API token from pasted text (supports full curl commands,
 * multi-line wraps, quotes, and rejects Global API Keys). Inspired by BPB-VPN / BPB-Wizard.
 */
export function normalizeCfApiToken(input: string): string {
  if (typeof input !== 'string') {
    throw new Error('Введите Cloudflare API-токен.');
  }
  let text = input.trim();
  const bearerIdx = text.toLowerCase().lastIndexOf('bearer');
  if (bearerIdx >= 0) {
    text = text.slice(bearerIdx + 'bearer'.length);
    const quoteEnd = text.search(/["']/);
    if (quoteEnd > 0) text = text.slice(0, quoteEnd);
  }
  const cleaned = text.replace(/[^A-Za-z0-9_-]/g, '');
  if (!cleaned || cleaned.length < 20 || cleaned.length > 160) {
    throw new Error('Некорректный формат Cloudflare API-токена.');
  }
  if (/^[a-f0-9]{37}$/i.test(cleaned)) {
    throw new Error('Это Global API Key, а не API Token. Создайте API Token по кнопке выше.');
  }
  return cleaned;
}
const WRANGLER_TIMEOUT_MS = 180_000;
const MAX_WRANGLER_OUTPUT_CHARS = 1024 * 1024;
const MAX_OAUTH_BUFFER_CHARS = 65_536;
const MAX_CF_RESPONSE_BYTES = 10 * 1024 * 1024;

const BLOCKED_INHERITED_ENV_KEYS: ReadonlySet<string> = new Set([
  'ci',
  'cloudflare_api_token',
  'cf_api_token',
  'cloudflare_api_key',
  'cf_api_key',
  'cloudflare_email',
  'cf_email',
  'cloudflare_account_id',
  'cf_account_id',
  'wrangler_home',
  'home',
  'userprofile',
  'node_options',
  'node_extra_ca_certs',
  'node_tls_reject_unauthorized',
  'ssl_cert_file',
  'ssl_cert_dir',
]);

export type CfLogFn = (msg: string, level?: 'info' | 'warn' | 'error') => void;

export interface CfApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: {
    success?: boolean;
    result?: T;
    result_info?: {
      page?: number;
      per_page?: number;
      count?: number;
      total_count?: number;
      total_pages?: number;
    };
    errors?: Array<{ code: number; message: string }>;
  } | null;
}

export function getWranglerConfigTomlPath(): string {
  return getVaultWranglerConfigTomlPath();
}

export function resolveWranglerCli(): string {
  const candidates = [
    path.join(app.getAppPath(), 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
    ...(process.resourcesPath
      ? [
          path.join(process.resourcesPath, 'app', 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
          path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js'),
        ]
      : []),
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
    fs.writeFileSync(shimPath, content, { encoding: 'utf8', mode: 0o600 });
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(shimPath, 0o600);
    } catch {
      // Best-effort permission tightening.
    }
  }
  return shimPath;
}

export function readOAuthToken(): string {
  return extractOAuthTokenFromToml(readOAuthToml());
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
  clearOAuthVault();
}

function buildWranglerEnv(
  bootstrapPort: number | null,
  extraEnv?: Record<string, string>
): NodeJS.ProcessEnv {
  const cfAuth = getCfAuthDir();
  fs.mkdirSync(cfAuth, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(cfAuth, 0o700);
    } catch {
      // Best-effort permission tightening.
    }
  }
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CI;
  // OAuth must use this profile, not a token inherited from the shell (case-insensitive for Windows).
  for (const key of Object.keys(env)) {
    if (BLOCKED_INHERITED_ENV_KEYS.has(key.toLowerCase())) {
      delete env[key];
    }
  }
  if (extraEnv) {
    Object.assign(env, extraEnv);
  }
  env.ELECTRON_RUN_AS_NODE = '1';
  env.XDG_CONFIG_HOME = cfAuth;
  env.HOME = cfAuth;
  env.USERPROFILE = cfAuth;
  env.NO_PROXY = 'localhost,127.0.0.1';
  env.no_proxy = 'localhost,127.0.0.1';
  if (bootstrapPort) {
    const proxyUrl = `http://127.0.0.1:${bootstrapPort}`;
    env.HTTPS_PROXY = proxyUrl;
    env.HTTP_PROXY = proxyUrl;
    env.https_proxy = proxyUrl;
    env.http_proxy = proxyUrl;
  }
  return env;
}

function appendCapped(current: string, chunk: string, limit: number): string {
  const next = current + chunk;
  return next.length > limit ? next.slice(-limit) : next;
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
    let settled = false;

    const idleTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(new Error('Cloudflare не сообщает о ходе операции уже 60 секунд. Повторите попытку.'));
    }, 60_000);
    const timer = setTimeout(() => {
      clearTimeout(idleTimer);
      if (settled) return;
      settled = true;
      try {
        if (!child.killed) child.kill();
      } catch {
        // ignore kill errors
      }
      reject(new Error(`Таймаут выполнения wrangler ${args.join(' ')} (3 минуты).`));
    }, WRANGLER_TIMEOUT_MS);

    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.stdout?.on('data', (d: Buffer) => {
      idleTimer.refresh?.();
      const s = d.toString('utf8');
      stdout = appendCapped(stdout, s, MAX_WRANGLER_OUTPUT_CHARS);
      const clean = s.trim();
      if (clean && onLog) onLog(`[wrangler] ${clean}`, 'info');
    });
    child.stderr?.on('data', (d: Buffer) => {
      idleTimer.refresh?.();
      const s = d.toString('utf8');
      stderr = appendCapped(stderr, s, MAX_WRANGLER_OUTPUT_CHARS);
      const clean = s.trim();
      if (clean && onLog) onLog(`[wrangler] ${clean}`, 'warn');
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(idleTimer);
      reject(err);
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(idleTimer);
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
  return /fetch failed|ECONN[A-Z]*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|socket|TLS|network|timeout|aborted|\b(?:error\s*1020|blocked by cloudflare)\b/i.test(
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
  return withTransientWranglerToml(async () => {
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
  });
}

let activeLoginProc: ChildProcess | null = null;

export function cancelWranglerLogin(): void {
  const proc = activeLoginProc;
  activeLoginProc = null;
  if (proc && !proc.killed) {
    try {
      proc.kill();
    } catch {
      // ignore kill errors
    }
  }
}

export function startWranglerOAuthLogin(
  bootstrapPort: number | null,
  onAuthUrl: (url: string) => void,
  onLog: CfLogFn
): Promise<string> {
  cancelWranglerLogin();
  return new Promise((resolve, reject) => {
    const vaultHandle = beginTransientWranglerToml();
    let child: ChildProcess;
    try {
      const wranglerCli = resolveWranglerCli();
      const preloadPath = ensureWranglerPreloadShim();
      const env = buildWranglerEnv(bootstrapPort);
      child = spawn(process.execPath, ['-r', preloadPath, wranglerCli, 'login', '--browser=false'], {
        cwd: app.getPath('userData'),
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      endTransientWranglerToml(vaultHandle, { captureUpdated: false });
      reject(err);
      return;
    }
    activeLoginProc = child;

    let combined = '';
    let urlEmitted = false;
    let settled = false;
    let lastErrorLine = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          if (!child.killed) child.kill();
        } catch {
          // ignore kill errors
        }
        if (activeLoginProc === child) activeLoginProc = null;
        endTransientWranglerToml(vaultHandle, { captureUpdated: false });
        reject(new Error('Таймаут ожидания входа через Cloudflare OAuth (3 минуты).'));
      }
    }, WRANGLER_TIMEOUT_MS);

    const inspectChunk = (chunk: string, level: 'info' | 'warn') => {
      if (settled) return;
      const continuesOAuthUrl =
        !urlEmitted && /https:\/\/dash\.cloudflare\.com\/oauth2\/[^\s"'<>]*$/i.test(combined);
      const clean = chunk.trim();
      const hasSecretOrAuthUrl =
        /dash\.cloudflare\.com\/oauth2\/(?!token\b)|oauth_token|refresh_token|authorization|[?&](?:state|code_challenge|code_verifier|redirect_uri|client_id)=/i.test(
          clean
        );
      if (clean && !continuesOAuthUrl && !hasSecretOrAuthUrl) {
        onLog(`[wrangler login] ${clean}`, level);
        const plain = clean.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim();
        if (
          plain &&
          (level === 'warn' ||
            /\[ERROR\]|Could not reach|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed/i.test(plain)) &&
          !/Logs were written to/i.test(plain)
        ) {
          lastErrorLine = plain.split(/\r?\n/).find((l) => l.trim())?.trim() || plain;
        }
      }
      if (!urlEmitted) {
        combined = appendCapped(combined, chunk, MAX_OAUTH_BUFFER_CHARS);
        const match = combined.match(/https:\/\/dash\.cloudflare\.com\/oauth2\/auth[^\s"'<>]+/i);
        if (match) {
          urlEmitted = true;
          combined = '';
          onAuthUrl(match[0]);
        }
      }
    };

    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.stdout?.on('data', (d: Buffer) => inspectChunk(d.toString('utf8'), 'info'));
    child.stderr?.on('data', (d: Buffer) => inspectChunk(d.toString('utf8'), 'warn'));

    child.on('error', (err) => {
      clearTimeout(timer);
      if (activeLoginProc === child) activeLoginProc = null;
      if (!settled) {
        settled = true;
        endTransientWranglerToml(vaultHandle, { captureUpdated: false });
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
          endTransientWranglerToml(vaultHandle, { captureUpdated: true });
          resolve(readOAuthToken());
        } catch (err) {
          reject(err);
        }
      } else {
        endTransientWranglerToml(vaultHandle, { captureUpdated: false });
        reject(
          new Error(
            lastErrorLine
              ? `wrangler login завершился с кодом ${code}: ${lastErrorLine}`
              : `wrangler login завершился с кодом ${code}`
          )
        );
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
    let connectReq: http.ClientRequest | null = null;
    let activeReq: http.ClientRequest | null = null;
    let rawSocket: import('node:net').Socket | null = null;
    let tlsSock: tls.TLSSocket | null = null;

    const cleanupSockets = () => {
      if (tlsTimer) {
        clearTimeout(tlsTimer);
        tlsTimer = null;
      }
      if (connectReq && !connectReq.destroyed) connectReq.destroy();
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

    const reqConnect = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${parsed.hostname}:${targetPort}`,
      timeout: 20_000,
    });
    connectReq = reqConnect;

    reqConnect.on('connect', (res, socket) => {
      reqConnect.setTimeout(0);
      if (settled) {
        socket.on('error', () => {});
        socket.destroy();
        return;
      }
      rawSocket = socket;
      socket.on('error', (err) => finishReject(err));
      if (res.statusCode !== 200) {
        finishReject(new Error(`Proxy CONNECT failed with HTTP ${res.statusCode}`));
        return;
      }

      try {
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
            timeout: 25_000,
            createConnection: () => currentTlsSock,
          },
          (resp) => {
            const chunks: Buffer[] = [];
            let totalBytes = 0;
            resp.on('data', (c: Buffer) => {
              if (settled) return;
              totalBytes += c.length;
              if (totalBytes > MAX_CF_RESPONSE_BYTES) {
                finishReject(new Error('Ответ Cloudflare API превысил допустимый размер (10 МБ).'));
                return;
              }
              chunks.push(c);
            });
            resp.on('error', (err) => {
              finishReject(err);
            });
            resp.on('close', () => {
              if (!settled && !resp.complete) {
                finishReject(new Error('Соединение с Cloudflare API было прервано'));
              }
            });
            resp.on('end', () => {
              if (settled) return;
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
        if (bodyStr !== undefined && bodyStr.length > 0) {
          req.write(bodyStr);
        }
        req.end();
      } catch (err) {
        finishReject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    reqConnect.on('error', (err) => finishReject(err));
    reqConnect.on('close', () => {
      if (!settled && !rawSocket) {
        finishReject(new Error('Соединение с прокси было прервано'));
      }
    });
    reqConnect.on('timeout', () => {
      reqConnect.destroy(new Error('Proxy CONNECT timeout'));
    });
    reqConnect.end();
  });
}

async function readBoundedCfJson<T>(res: Response): Promise<CfApiResponse<T>['data']> {
  const contentLength = typeof res.headers?.get === 'function' ? res.headers.get('content-length') : null;
  if (contentLength !== null) {
    const parsedLen = Number(contentLength);
    if (Number.isFinite(parsedLen) && parsedLen > MAX_CF_RESPONSE_BYTES) {
      throw new Error('Ответ Cloudflare API превысил допустимый размер (10 МБ).');
    }
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_CF_RESPONSE_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error('Ответ Cloudflare API превысил допустимый размер (10 МБ).');
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    try {
      return JSON.parse(raw) as CfApiResponse<T>['data'];
    } catch {
      return null;
    }
  }
  if (typeof res.text === 'function') {
    const raw = await res.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_CF_RESPONSE_BYTES) {
      throw new Error('Ответ Cloudflare API превысил допустимый размер (10 МБ).');
    }
    try {
      return JSON.parse(raw) as CfApiResponse<T>['data'];
    } catch {
      return null;
    }
  }
  return (await res.json().catch(() => null)) as CfApiResponse<T>['data'];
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
    const serialized = JSON.stringify(opts.body);
    if (serialized !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = serialized;
      headers['Content-Length'] = String(Buffer.byteLength(payload));
    }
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
    const data = await readBoundedCfJson<T>(res);
    return { status: res.status, ok: res.ok, data };
  } catch (directErr) {
    if (
      !opts.bootstrapPort ||
      (directErr instanceof Error && directErr.message.includes('превысил допустимый размер'))
    ) {
      throw directErr;
    }
    return httpsOverHttpProxy<T>(url, method, headers, payload, opts.bootstrapPort);
  }
}

export async function cfRequest<T = unknown>(
  token: string,
  endpoint: string,
  opts: { method?: string; body?: unknown; bootstrapPort?: number | null; useExplicitToken?: boolean } = {}
): Promise<CfApiResponse<T>> {
  let effectiveToken = token;
  let usingOAuth = false;
  if (!opts.useExplicitToken) {
    try {
      effectiveToken = readOAuthToken();
      usingOAuth = true;
    } catch {
      // fallback to passed token
    }
  }
  const first = await sendCfRequestOnce<T>(effectiveToken, endpoint, opts);
  if (!isTokenExpiredResponse(first) || !usingOAuth) {
    return first;
  }

  // OAuth access_token expires after ~1 hour: auto-refresh via wrangler whoami and retry once
  const freshToken = await refreshOAuthToken(opts.bootstrapPort ?? null);
  return sendCfRequestOnce<T>(freshToken, endpoint, opts);
}

export function unwrapCf<T>(resp: CfApiResponse<T>, context: string): T {
  if (!resp.ok || !resp.data?.success || resp.data.result === undefined) {
    const errorsList = Array.isArray(resp.data?.errors) ? resp.data.errors : [];
    const errs =
      errorsList.map((e) => `${e.code}: ${e.message}`).join('; ') ||
      `HTTP ${resp.status}`;
    throw new Error(`${context}: ${errs}`);
  }
  return resp.data.result;
}

const MAX_CF_ACCOUNT_PAGES = 20;

/**
 * Lists all Cloudflare accounts accessible to the current OAuth session (or explicit API token),
 * handling pagination across /accounts.
 */
export async function listCloudflareAccounts(
  opts: { token?: string; bootstrapPort?: number | null; useExplicitToken?: boolean } = {}
): Promise<CloudflareAccountInfo[]> {
  const explicitToken = opts.token?.trim() || '';
  const useExplicitToken = opts.useExplicitToken ?? Boolean(explicitToken);
  const seen = new Set<string>();
  const accounts: CloudflareAccountInfo[] = [];

  for (let page = 1; page <= MAX_CF_ACCOUNT_PAGES; page++) {
    const resp = await cfRequest<Array<{ id?: unknown; name?: unknown; type?: unknown }>>(
      explicitToken,
      `/accounts?page=${page}&per_page=50`,
      {
        bootstrapPort: opts.bootstrapPort ?? null,
        useExplicitToken,
      }
    );
    const items = unwrapCf(resp, 'GET /accounts');
    if (Array.isArray(items)) {
      for (const item of items) {
        const id = typeof item?.id === 'string' ? item.id.trim() : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const name = typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : id;
        const type = typeof item?.type === 'string' && item.type.trim() ? item.type.trim() : undefined;
        accounts.push(type ? { id, name, type } : { id, name });
      }
    }
    const totalPages = resp.data?.result_info?.total_pages;
    if (!totalPages || page >= totalPages || !Array.isArray(items) || items.length === 0) {
      break;
    }
  }

  return accounts;
}

/**
 * Selects the preferred Cloudflare account (when a single OAuth login has multiple accounts)
 * or falls back to the first account when no preference is set.
 */
export function selectCloudflareAccount(
  accounts: CloudflareAccountInfo[],
  preferredAccountId?: string | null
): CloudflareAccountInfo {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error('Не найдено ни одного аккаунта Cloudflare.');
  }
  const preferred = typeof preferredAccountId === 'string' ? preferredAccountId.trim() : '';
  if (preferred) {
    const match = accounts.find((a) => a.id === preferred);
    if (!match) {
      throw new Error(
        `Выбранный аккаунт Cloudflare (${preferred}) не найден среди доступных аккаунтов.`
      );
    }
    return match;
  }
  return accounts[0];
}

export async function resolveCloudflareAccount(
  opts: {
    token?: string;
    preferredAccountId?: string | null;
    bootstrapPort?: number | null;
    useExplicitToken?: boolean;
  } = {}
): Promise<{ account: CloudflareAccountInfo; accounts: CloudflareAccountInfo[]; multiple: boolean }> {
  const accounts = await listCloudflareAccounts(opts);
  const account = selectCloudflareAccount(accounts, opts.preferredAccountId);
  return {
    account,
    accounts,
    multiple: accounts.length > 1,
  };
}
