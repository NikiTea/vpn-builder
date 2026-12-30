import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import type { CfAccountHealthResult, CfAccountHealthStatus, CloudflareAccountInfo } from '../shared/types';
import {
  clearOAuthVault,
  extractOAuthTokenFromToml,
  extractRefreshTokenFromToml,
  getWranglerConfigTomlPath as getVaultWranglerConfigTomlPath,
  readOAuthToml,
  saveOAuthTokens,
} from './oauthVault';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const CF_OAUTH_CLIENT_ID = '54d11594-84e4-41aa-b438-e81b8fa78ee7';
const CF_OAUTH_AUTH_URL = 'https://dash.cloudflare.com/oauth2/auth';
const CF_OAUTH_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
const CF_OAUTH_CALLBACK_PORT = 8976;
const CF_OAUTH_REDIRECT_URI = `http://localhost:${CF_OAUTH_CALLBACK_PORT}/oauth/callback`;
const CF_OAUTH_SCOPES = [
  'account:read',
  'user:read',
  'workers:write',
  'workers_kv:write',
  'workers_routes:write',
  'workers_scripts:write',
  'workers_tail:read',
  'pages:write',
  'offline_access',
].join(' ');

const OAUTH_TIMEOUT_MS = 180_000;
const MAX_CF_RESPONSE_BYTES = 10 * 1024 * 1024;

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
  url.searchParams.set('name', 'Edge-Site-Deploy');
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
      cursor?: string;
    };
    errors?: Array<{ code: number; message: string }>;
  } | null;
}

export interface MultipartPart {
  name: string;
  value: string | Buffer;
  filename?: string;
  contentType?: string;
}

export function buildMultipartFormData(parts: MultipartPart[]): {
  contentType: string;
  payload: Buffer;
} {
  const boundary = `----WebKitFormBoundary${crypto.randomBytes(12).toString('hex')}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const safeName = part.name.replace(/["\r\n]/g, '');
    let header = `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"`;
    if (part.filename) {
      const safeFile = part.filename.replace(/["\r\n]/g, '');
      header += `; filename="${safeFile}"`;
    }
    header += '\r\n';
    if (part.contentType) {
      header += `Content-Type: ${part.contentType.replace(/[\r\n]/g, '')}\r\n`;
    }
    header += '\r\n';
    chunks.push(Buffer.from(header, 'utf8'));
    chunks.push(Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value, 'utf8'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

export function getWranglerConfigTomlPath(): string {
  return getVaultWranglerConfigTomlPath();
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

export function clearOAuthSession(): void {
  clearOAuthVault();
}

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export type ReconnectCloudflare = () => Promise<string>;

class OAuthExpired extends Error {}

interface OAuthTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function postOAuthTokenForm(
  params: URLSearchParams,
  bootstrapPort: number | null
): Promise<OAuthTokenResponse> {
  const bodyBuf = Buffer.from(params.toString(), 'utf8');
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    'Content-Length': String(bodyBuf.length),
  };
  let status = 0;
  let parsed: OAuthTokenResponse | null = null;
  try {
    const res = await fetch(CF_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers,
      body: bodyBuf,
      signal: AbortSignal.timeout(20_000),
    });
    status = res.status;
    parsed = (await readBoundedJson(res)) as OAuthTokenResponse | null;
  } catch (directErr) {
    if (
      !bootstrapPort ||
      (directErr instanceof Error && directErr.message.includes('превысил допустимый размер'))
    ) {
      throw directErr;
    }
    const viaProxy = await httpsOverHttpProxy<OAuthTokenResponse>(
      CF_OAUTH_TOKEN_URL,
      'POST',
      headers,
      bodyBuf,
      bootstrapPort
    );
    status = viaProxy.status;
    parsed = viaProxy.data as OAuthTokenResponse | null;
  }

  if (!parsed || status < 200 || status >= 300 || !parsed.access_token) {
    if (params.get('grant_type') === 'refresh_token' && (status === 401 || parsed?.error === 'invalid_grant' ||
      parsed?.error === 'invalid_token' || (status === 400 && /refresh token/i.test(parsed?.error_description ?? '')))) {
      throw new OAuthExpired('Сессия Cloudflare истекла (invalid_grant).');
    }
    const detail = parsed?.error_description || parsed?.error || `HTTP ${status}`;
    throw new Error(`Ошибка Cloudflare OAuth token endpoint: ${detail}`);
  }
  return parsed;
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
      const currentToml = readOAuthToml();
      let refreshToken: string;
      try {
        refreshToken = extractRefreshTokenFromToml(currentToml);
      } catch {
        throw new OAuthExpired('Сессия Cloudflare истекла.');
      }
      onLog?.('Обновляем истёкший токен Cloudflare OAuth...', 'info');
      const tokenData = await postOAuthTokenForm(
        new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: CF_OAUTH_CLIENT_ID,
          refresh_token: refreshToken,
        }),
        bootstrapPort
      );
      saveOAuthTokens({
        accessToken: tokenData.access_token!,
        refreshToken: tokenData.refresh_token || refreshToken,
        expiresIn: tokenData.expires_in,
      });
      return tokenData.access_token!;
    } catch (err) {
      if (err instanceof OAuthExpired) throw err;
      throw new Error('Не удалось обновить сессию Cloudflare. Проверьте соединение и повторите попытку.');
    }
  })().finally(() => { refreshInFlight = null; });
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

let activeLoginCancel: (() => void) | null = null;

export function cancelWranglerLogin(): void {
  const cancel = activeLoginCancel;
  activeLoginCancel = null;
  if (cancel) {
    try {
      cancel();
    } catch {
      // ignore cancel errors
    }
  }
}

export const cancelCloudflareLogin = cancelWranglerLogin;

export function startWranglerOAuthLogin(
  bootstrapPort: number | null,
  onAuthUrl: (url: string) => void,
  onLog: CfLogFn,
  validate?: (token: string) => Promise<void>
): Promise<string> {
  cancelWranglerLogin();
  return new Promise((resolve, reject) => {
    const codeVerifier = base64url(crypto.randomBytes(64));
    const codeChallenge = base64url(crypto.createHash('sha256').update(codeVerifier).digest());
    const expectedState = base64url(crypto.randomBytes(24));

    const authUrl = new URL(CF_OAUTH_AUTH_URL);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', CF_OAUTH_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', CF_OAUTH_REDIRECT_URI);
    authUrl.searchParams.set('scope', CF_OAUTH_SCOPES);
    authUrl.searchParams.set('state', expectedState);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    let settled = false;
    let server: http.Server | null = null;
    let timer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeLoginCancel === doCancel) {
        activeLoginCancel = null;
      }
      if (server) {
        try {
          server.closeAllConnections?.();
          server.close();
        } catch {
          // ignore close errors
        }
        server = null;
      }
    };

    const finishResolve = (token: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(token);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const doCancel = () => {
      finishReject(new Error('Вход через Cloudflare OAuth отменён.'));
    };
    activeLoginCancel = doCancel;

    timer = setTimeout(() => {
      finishReject(new Error('Таймаут ожидания входа через Cloudflare OAuth (3 минуты).'));
    }, OAUTH_TIMEOUT_MS);
    timer.unref?.();

    server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://localhost:${CF_OAUTH_CALLBACK_PORT}`);
      if (reqUrl.pathname !== '/oauth/callback') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const oauthErr = reqUrl.searchParams.get('error');
      const oauthErrDesc = reqUrl.searchParams.get('error_description');
      const retState = reqUrl.searchParams.get('state') || '';
      const retCode = reqUrl.searchParams.get('code') || '';

      if (oauthErr) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><meta charset="utf-8"><h3>Ошибка входа Cloudflare OAuth. Окно можно закрыть.</h3>');
        finishReject(new Error(`Cloudflare OAuth отклонил вход: ${oauthErrDesc || oauthErr}`));
        return;
      }

      if (!retCode || !constantTimeEquals(retState, expectedState)) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid OAuth state or missing authorization code.');
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:32px;background:#0f172a;color:#e2e8f0"><h2>Вход в Cloudflare выполнен</h2><p>Эту вкладку можно закрыть и вернуться в VPN Builder.</p></body>'
      );

      if (server) {
        try {
          server.close();
        } catch {
          // ignore
        }
        server = null;
      }

      onLog('Код авторизации Cloudflare получен, обмениваем на токен...', 'info');
      void postOAuthTokenForm(
        new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: CF_OAUTH_CLIENT_ID,
          code: retCode,
          redirect_uri: CF_OAUTH_REDIRECT_URI,
          code_verifier: codeVerifier,
        }),
        bootstrapPort
      )
        .then(async (tokenData) => {
          if (settled) return;
          if (validate) await validate(tokenData.access_token!);
          if (settled) return;
          saveOAuthTokens({
            accessToken: tokenData.access_token!,
            refreshToken: tokenData.refresh_token,
            expiresIn: tokenData.expires_in,
          });
          finishResolve(tokenData.access_token!);
        })
        .catch((err) => {
          finishReject(err instanceof Error ? err : new Error(String(err)));
        });
    });

    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        finishReject(
          new Error(
            `Локальный порт ${CF_OAUTH_CALLBACK_PORT} занят другим процессом. Закройте сторонний wrangler/приложение и повторите вход.`
          )
        );
      } else {
        finishReject(err);
      }
    });

    server.listen(CF_OAUTH_CALLBACK_PORT, '127.0.0.1', () => {
      if (settled) return;
      onAuthUrl(authUrl.toString());
    });
  });
}

export const startCloudflareOAuthLogin = startWranglerOAuthLogin;

function httpsOverHttpProxy<T>(
  targetUrl: string,
  method: string,
  headers: Record<string, string>,
  bodyData: string | Buffer | undefined,
  proxyPort: number,
  timeoutMs = 25_000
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
            timeout: timeoutMs,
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
        if (bodyData !== undefined && bodyData.length > 0) {
          req.write(bodyData);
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

async function readBoundedJson(res: Response): Promise<unknown> {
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
      return JSON.parse(raw);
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
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return await res.json().catch(() => null);
}

interface CfRequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: Buffer;
  contentType?: string;
  timeoutMs?: number;
  bootstrapPort?: number | null;
  useExplicitToken?: boolean;
  reconnect?: ReconnectCloudflare;
}

async function sendCfRequestOnce<T = unknown>(
  token: string,
  endpoint: string,
  opts: CfRequestOptions = {}
): Promise<CfApiResponse<T>> {
  const method = opts.method || 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  let payload: string | Buffer | undefined;
  if (opts.rawBody !== undefined) {
    payload = opts.rawBody;
    if (opts.contentType) {
      headers['Content-Type'] = opts.contentType;
    }
    headers['Content-Length'] = String(opts.rawBody.length);
  } else if (opts.body !== undefined) {
    const serialized = JSON.stringify(opts.body);
    if (serialized !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = serialized;
      headers['Content-Length'] = String(Buffer.byteLength(payload));
    }
  }
  const url = `${CF_API_BASE}${endpoint}`;
  const timeoutMs = opts.timeoutMs ?? 12_000;

  // Try direct connection first (api.cloudflare.com works directly or via user's own VPN);
  // fall back to bootstrap proxy only if direct connection fails.
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: payload as BodyInit | undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await readBoundedJson(res)) as CfApiResponse<T>['data'];
    return { status: res.status, ok: res.ok, data };
  } catch (directErr) {
    if (
      !opts.bootstrapPort ||
      (directErr instanceof Error && directErr.message.includes('превысил допустимый размер'))
    ) {
      throw directErr;
    }
    return httpsOverHttpProxy<T>(url, method, headers, payload, opts.bootstrapPort, Math.max(timeoutMs, 25_000));
  }
}

export async function cfRequest<T = unknown>(
  token: string,
  endpoint: string,
  opts: CfRequestOptions = {}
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

  // OAuth access_token expires after ~1 hour: auto-refresh via refresh_token and retry once
  let freshToken: string;
  try {
    freshToken = await refreshOAuthToken(opts.bootstrapPort ?? null);
  } catch (error) {
    if (!(error instanceof OAuthExpired) || !opts.reconnect) throw error;
    freshToken = await opts.reconnect();
  }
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
  opts: Pick<CfRequestOptions, 'bootstrapPort' | 'useExplicitToken' | 'reconnect'> & { token?: string } = {}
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
        reconnect: opts.reconnect,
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
      const error = new Error(`Выбранный аккаунт Cloudflare (${preferred}) не найден среди доступных аккаунтов.`);
      error.name = 'CloudflareAccountMissing';
      throw error;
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
    reconnect?: ReconnectCloudflare;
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

const TEST_WORKER_PREFIX = 'edge-status-check-';
const TEST_WORKER_SOURCE = 'export default { fetch() { return new Response("ok"); } };';

export function classifyCfHealthError(
  httpStatus: number,
  errors?: Array<{ code?: number; message?: string }>
): { status: CfAccountHealthStatus; code?: number; detail: string } {
  const list = Array.isArray(errors) ? errors : [];
  const firstCode = list.find((e) => typeof e.code === 'number')?.code;
  const text = list.map((e) => `${e.code ?? ''}: ${e.message ?? ''}`.trim()).filter(Boolean).join('; ');
  const low = text.toLowerCase();

  if (
    /suspend|banned|abuse|disabled|blocked|not allowed|terms of service|violation|trust and safety/.test(low) ||
    firstCode === 10014 ||
    firstCode === 10023 ||
    firstCode === 10035 ||
    firstCode === 8000018
  ) {
    return {
      status: 'banned',
      code: firstCode,
      detail: text || `Аккаунт Cloudflare заблокирован или ограничен (HTTP ${httpStatus}).`,
    };
  }
  if (
    httpStatus === 401 ||
    firstCode === 9109 ||
    firstCode === 6003 ||
    /invalid access token|expired|authentication error|unauthorized/.test(low)
  ) {
    return {
      status: 'token-expired',
      code: firstCode,
      detail: text || `Токен или сессия Cloudflare истекли (HTTP ${httpStatus}).`,
    };
  }
  if (httpStatus === 403 || firstCode === 10000) {
    return {
      status: 'banned',
      code: firstCode,
      detail: text || 'Доступ к Workers/Pages запрещён (HTTP 403 — возможен бан аккаунта или нехватка прав токена).',
    };
  }
  return {
    status: 'error',
    code: firstCode,
    detail: text || `Ошибка Cloudflare API (HTTP ${httpStatus}).`,
  };
}

/**
 * Verifies Cloudflare account health: checks account access, Pages project existence,
 * and deploys + immediately deletes a minimal empty test Worker to detect silent bans/restrictions.
 */
export async function checkCloudflareAccountHealth(opts: {
  token?: string;
  accountId?: string;
  projectName?: string;
  bootstrapPort?: number | null;
  onLog?: (msg: string, lvl?: 'info' | 'warn' | 'error') => void;
}): Promise<CfAccountHealthResult> {
  const explicitToken = opts.token?.trim() || '';
  const useExplicitToken = Boolean(explicitToken);
  let effectiveToken = explicitToken;
  if (!useExplicitToken) {
    try {
      effectiveToken = readOAuthToken();
    } catch {
      return {
        ok: false,
        status: 'no-credentials',
        detail: 'Нет активного токена или OAuth-сессии Cloudflare. Переподключите аккаунт на Шаге 1.',
      };
    }
  }

  let accId = opts.accountId?.trim() || '';
  const reqOpts: CfRequestOptions = {
    bootstrapPort: opts.bootstrapPort ?? null,
    useExplicitToken,
    timeoutMs: 15_000,
  };

  try {
    if (!accId) {
      const accounts = await listCloudflareAccounts({
        token: effectiveToken,
        useExplicitToken,
        bootstrapPort: opts.bootstrapPort ?? null,
      });
      accId = accounts[0]?.id || '';
    }
    if (!accId) {
      return {
        ok: false,
        status: 'error',
        detail: 'Не удалось определить ID аккаунта Cloudflare.',
      };
    }

    // 1. Verify account access
    const accResp = await cfRequest(effectiveToken, `/accounts/${encodeURIComponent(accId)}`, reqOpts);
    if (!accResp.ok || !accResp.data?.success) {
      const classified = classifyCfHealthError(accResp.status, accResp.data?.errors);
      return { ok: false, accountId: accId, ...classified };
    }

    // 2. Verify Pages project existence (if configured)
    let projectExists: boolean | undefined;
    if (opts.projectName?.trim()) {
      const projResp = await cfRequest(
        effectiveToken,
        `/accounts/${encodeURIComponent(accId)}/pages/projects/${encodeURIComponent(opts.projectName.trim())}`,
        reqOpts
      );
      if (projResp.status === 404) {
        return {
          ok: false,
          status: 'project-missing',
          accountId: accId,
          projectExists: false,
          detail: `Проект Pages «${opts.projectName.trim()}» не найден в аккаунте (возможно удалён). Переустановите на Шаге 2.`,
        };
      }
      if (!projResp.ok || !projResp.data?.success) {
        const classified = classifyCfHealthError(projResp.status, projResp.data?.errors);
        return { ok: false, accountId: accId, projectExists: false, ...classified };
      }
      projectExists = true;
    }

    // 3. Deploy minimal empty test worker under a unique neutral name (never touching existing workers) and immediately delete it
    opts.onLog?.('Проверка аккаунта Cloudflare: пробный деплой тестового воркера…', 'info');
    let probeWorkerName = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const candidate = `${TEST_WORKER_PREFIX}${crypto.randomBytes(6).toString('hex')}`;
      const existsResp = await cfRequest(
        effectiveToken,
        `/accounts/${encodeURIComponent(accId)}/workers/scripts/${candidate}`,
        { ...reqOpts, method: 'GET' }
      );
      if (existsResp.status === 404) {
        probeWorkerName = candidate;
        break;
      }
      if (!existsResp.ok && existsResp.status !== 200) {
        const classified = classifyCfHealthError(existsResp.status, existsResp.data?.errors);
        return {
          ok: false,
          accountId: accId,
          projectExists,
          testWorkerOk: false,
          ...classified,
        };
      }
    }
    if (!probeWorkerName) {
      return {
        ok: false,
        status: 'error',
        accountId: accId,
        projectExists,
        testWorkerOk: false,
        detail: 'Не удалось подобрать свободное имя для тестового воркера без конфликта с существующими скриптами.',
      };
    }

    const mp = buildMultipartFormData([
      {
        name: 'metadata',
        contentType: 'application/json',
        value: JSON.stringify({ main_module: 'worker.js', compatibility_date: '2024-01-01' }),
      },
      {
        name: 'worker.js',
        filename: 'worker.js',
        contentType: 'application/javascript+module',
        value: TEST_WORKER_SOURCE,
      },
    ]);

    let created = false;
    try {
      const putResp = await cfRequest(
        effectiveToken,
        `/accounts/${encodeURIComponent(accId)}/workers/scripts/${probeWorkerName}`,
        {
          ...reqOpts,
          method: 'PUT',
          rawBody: mp.payload,
          contentType: mp.contentType,
        }
      );
      if (!putResp.ok || !putResp.data?.success) {
        const classified = classifyCfHealthError(putResp.status, putResp.data?.errors);
        opts.onLog?.(`Проверка аккаунта Cloudflare: тестовый воркер отклонён (${classified.status}) — ${classified.detail}`, 'error');
        return {
          ok: false,
          accountId: accId,
          projectExists,
          testWorkerOk: false,
          ...classified,
        };
      }
      created = true;
      opts.onLog?.('Проверка аккаунта Cloudflare: тестовый воркер создан успешно, удаляем…', 'info');
      return {
        ok: true,
        status: 'ok',
        accountId: accId,
        projectExists,
        testWorkerOk: true,
        detail: 'Аккаунт Cloudflare активен, проект на месте, тестовый воркер создался без ошибок (бана нет).',
      };
    } finally {
      if (created) {
        await cfRequest(
          effectiveToken,
          `/accounts/${encodeURIComponent(accId)}/workers/scripts/${probeWorkerName}`,
          { ...reqOpts, method: 'DELETE' }
        ).catch(() => {});
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof OAuthExpired || /OAuth|истекла|expired/i.test(msg)) {
      return {
        ok: false,
        status: 'token-expired',
        accountId: accId || undefined,
        detail: msg,
      };
    }
    return {
      ok: false,
      status: 'error',
      accountId: accId || undefined,
      detail: msg,
    };
  }
}
