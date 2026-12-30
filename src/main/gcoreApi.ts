import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import tls from 'node:tls';

const GCORE_API_BASE = 'https://api.gcore.com';

export type GcoreLogFn = (msg: string, level?: 'info' | 'warn' | 'error') => void;

interface HttpJsonResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: T | null;
  rawText: string;
}

interface GcoreCdnResource {
  id?: number;
  cname?: string;
  originGroup?: number;
  originProtocol?: string;
  options?: {
    hostHeader?: { enabled?: boolean; value?: string };
    websockets?: { enabled?: boolean; value?: boolean };
  };
}

interface GcoreOriginGroup {
  id?: number;
  name?: string;
  origins?: Array<{ source?: string; enabled?: boolean; backup?: boolean }>;
}

const MAX_API_BODY_BYTES = 5 * 1024 * 1024;
const OVERALL_REQUEST_TIMEOUT_MS = 30_000;

interface GcoreSessionContext {
  directBlocked: boolean;
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function requestViaOptionalProxy(
  method: string,
  fullUrl: string,
  headers: Record<string, string>,
  body: string | undefined,
  bootstrapPort: number | null
): Promise<{ status: number; body: string }> {
  const parsed = new URL(fullUrl);
  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  };
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
    reqHeaders['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let tlsHandshakeDone = false;
    let tlsTimer: NodeJS.Timeout | null = null;
    let totalTimer: NodeJS.Timeout | null = null;
    let proxyReq: http.ClientRequest | null = null;
    let activeReq: http.ClientRequest | null = null;
    let rawSocket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;

    const cleanup = () => {
      if (totalTimer) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
      if (tlsTimer) {
        clearTimeout(tlsTimer);
        tlsTimer = null;
      }
      if (activeReq && !activeReq.destroyed) activeReq.destroy();
      if (proxyReq && !proxyReq.destroyed) proxyReq.destroy();
      if (tlsSocket && !tlsSocket.destroyed) tlsSocket.destroy();
      if (rawSocket && !rawSocket.destroyed) rawSocket.destroy();
    };

    const settleResolve = (value: { status: number; body: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    if (bootstrapPort !== null && !isValidPort(bootstrapPort)) {
      settleReject(new Error('Недопустимый порт локального прокси'));
      return;
    }

    totalTimer = setTimeout(() => {
      settleReject(new Error('Общий таймаут запроса к Gcore API (30 сек)'));
    }, OVERALL_REQUEST_TIMEOUT_MS);

    const finishReq = (req: http.ClientRequest) => {
      activeReq = req;
      req.setTimeout(25_000, () => {
        settleReject(new Error('Таймаут запроса к Gcore API (25 сек)'));
      });
      req.on('error', settleReject);
      try {
        if (body !== undefined) req.write(body);
        req.end();
      } catch (err) {
        settleReject(err);
      }
    };

    const onResponse = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      res.on('data', (c: Buffer) => {
        totalBytes += c.length;
        if (totalBytes > MAX_API_BODY_BYTES) {
          res.destroy();
          settleReject(new Error('Ответ Gcore API превышает допустимый размер (5 МБ)'));
          return;
        }
        chunks.push(c);
      });
      res.on('error', settleReject);
      res.on('close', () => {
        if (!settled && !res.complete) {
          settleReject(new Error('Соединение с Gcore API прервано до получения ответа'));
        }
      });
      res.on('end', () => {
        settleResolve({
          status: res.statusCode || 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    };

    if (bootstrapPort === null) {
      try {
        const req = https.request(
          {
            hostname: parsed.hostname,
            port: parsed.port ? Number(parsed.port) : 443,
            path: `${parsed.pathname}${parsed.search}`,
            method,
            headers: { ...reqHeaders, Connection: 'close' },
            agent: false,
          },
          onResponse
        );
        finishReq(req);
      } catch (err) {
        settleReject(err);
      }
      return;
    }

    try {
      proxyReq = http.request({
        host: '127.0.0.1',
        port: bootstrapPort,
        method: 'CONNECT',
        path: `${parsed.hostname}:${parsed.port || 443}`,
      });
    } catch (err) {
      settleReject(err);
      return;
    }
    proxyReq.setTimeout(20_000, () => {
      settleReject(new Error('Таймаут подключения к Gcore API через прокси'));
    });
    proxyReq.on('error', settleReject);
    proxyReq.on('connect', (res, socket) => {
      proxyReq?.setTimeout(0);
      rawSocket = socket;
      socket.on('error', settleReject);
      res.on('error', settleReject);
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        settleReject(new Error(`Прокси отклонил соединение к Gcore API (HTTP ${res.statusCode})`));
        return;
      }

      tlsTimer = setTimeout(() => {
        settleReject(new Error('Таймаут TLS-рукопожатия с Gcore API через прокси (20 сек)'));
      }, 20_000);

      try {
        tlsSocket = tls.connect({
          socket,
          servername: parsed.hostname,
        });
      } catch (err) {
        settleReject(err);
        return;
      }
      tlsSocket.once('secureConnect', () => {
        tlsHandshakeDone = true;
        if (tlsTimer) {
          clearTimeout(tlsTimer);
          tlsTimer = null;
        }
      });
      tlsSocket.on('error', settleReject);
      tlsSocket.on('close', () => {
        if (!settled && !tlsHandshakeDone) {
          settleReject(new Error('TLS-соединение с Gcore API закрыто преждевременно'));
        }
      });

      const currentTlsSocket = tlsSocket;
      try {
        const req = https.request(
          {
            hostname: parsed.hostname,
            port: parsed.port ? Number(parsed.port) : 443,
            path: `${parsed.pathname}${parsed.search}`,
            method,
            headers: reqHeaders,
            createConnection: () => currentTlsSocket,
          },
          onResponse
        );
        finishReq(req);
      } catch (err) {
        settleReject(err);
      }
    });
    try {
      proxyReq.end();
    } catch (err) {
      settleReject(err);
    }
  });
}

function isTransientGcoreNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Client network socket disconnected|ECONNRESET|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|TLS|таймаут/i.test(
    msg
  );
}

function isPreSendConnectionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|Прокси отклонил|TLS-рукопожатия|Client network socket disconnected/i.test(
    msg
  );
}

export async function gcoreApi<T = unknown>(
  token: string,
  method: string,
  apiPath: string,
  bootstrapPort: number | null,
  payload?: unknown,
  session?: GcoreSessionContext
): Promise<HttpJsonResponse<T>> {
  const cleanToken = token.trim().replace(/^APIKey\s+/i, '');
  const body = payload !== undefined ? JSON.stringify(payload) : undefined;
  const url = `${GCORE_API_BASE}${apiPath}`;
  const headers = { Authorization: `APIKey ${cleanToken}` };
  const isPost = method.toUpperCase() === 'POST';

  let attemptPorts: Array<number | null>;
  if (bootstrapPort !== null && session?.directBlocked) {
    attemptPorts = isPost ? [bootstrapPort] : [bootstrapPort, bootstrapPort];
  } else if (bootstrapPort !== null) {
    attemptPorts = isPost ? [null, bootstrapPort] : [null, bootstrapPort, bootstrapPort];
  } else {
    attemptPorts = isPost ? [null] : [null, null];
  }

  let lastErr: unknown;
  let resp: { status: number; body: string } | null = null;
  for (let i = 0; i < attemptPorts.length; i += 1) {
    const portUsed = attemptPorts[i];
    try {
      resp = await requestViaOptionalProxy(method, url, headers, body, portUsed);
      break;
    } catch (err) {
      lastErr = err;
      if (portUsed === null && bootstrapPort !== null && session && isTransientGcoreNetworkError(err)) {
        session.directBlocked = true;
      }
      const canRetry = isPost ? isPreSendConnectionError(err) : isTransientGcoreNetworkError(err);
      if (!canRetry || i === attemptPorts.length - 1) {
        throw err;
      }
      if (attemptPorts[i] === attemptPorts[i + 1]) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }
  if (!resp) {
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? 'Ошибка Gcore API'));
  }

  let data: T | null = null;
  try {
    data = resp.body ? (JSON.parse(resp.body) as T) : null;
  } catch {
    data = null;
  }
  return {
    status: resp.status,
    ok: resp.status >= 200 && resp.status < 300,
    data,
    rawText: resp.body,
  };
}

function extractRawApiMessage(resp: HttpJsonResponse<unknown>): string {
  if (resp.data && typeof resp.data === 'object') {
    const obj = resp.data as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    if (obj.errors && typeof obj.errors === 'object') {
      return JSON.stringify(obj.errors);
    }
  }
  return resp.rawText.slice(0, 240) || `HTTP ${resp.status}`;
}

function extractApiError(resp: HttpJsonResponse<unknown>): string {
  const rawMsg = extractRawApiMessage(resp);
  if (resp.status === 401 || resp.status === 403) {
    if (/not activated|subscription|plan|trial|verify|email/i.test(rawMsg)) {
      return `CDN ещё не активирован или email не подтверждён (${rawMsg}). Откройте «Network → CDN → Start for free» и подтвердите почту в Gcore.`;
    }
    return rawMsg && rawMsg !== `HTTP ${resp.status}`
      ? `Доступ запрещён Gcore (${resp.status}): ${rawMsg}`
      : 'Неверный API-токен Gcore или недостаточно прав (нужны права на CDN).';
  }
  return rawMsg;
}

interface GcoreWaapDomain {
  id?: number;
  name?: string;
  status?: string;
}

async function tryDisableWaap(
  cleanToken: string,
  domain: string,
  bootstrapPort: number | null,
  onLog?: GcoreLogFn,
  session?: GcoreSessionContext
): Promise<void> {
  try {
    const listResp = await gcoreApi<GcoreWaapDomain[] | { results?: GcoreWaapDomain[] }>(
      cleanToken,
      'GET',
      '/waap/v1/domains',
      bootstrapPort,
      undefined,
      session
    );
    if (!listResp.ok) {
      if (listResp.status === 404 || listResp.status === 403) return;
      onLog?.(`Не удалось проверить WAAP (HTTP ${listResp.status}) — при ошибке 503 отключите WAAP вручную.`, 'warn');
      return;
    }
    const items = Array.isArray(listResp.data)
      ? listResp.data
      : Array.isArray(listResp.data?.results)
        ? listResp.data.results
        : [];
    const target = items.find(
      (d) => typeof d.name === 'string' && d.name.toLowerCase() === domain.toLowerCase()
    );
    if (!target || typeof target.id !== 'number') return;
    if (target.status === 'disabled') {
      onLog?.(`WAAP для ${domain} уже отключён.`, 'info');
      return;
    }
    const patchResp = await gcoreApi(
      cleanToken,
      'PATCH',
      `/waap/v1/domains/${target.id}`,
      bootstrapPort,
      { status: 'disabled' },
      session
    );
    if (patchResp.ok) {
      onLog?.(`WAAP для ${domain} отключён автоматически.`, 'info');
    } else {
      onLog?.(`Не удалось отключить WAAP автоматически (HTTP ${patchResp.status}) — отключите его в Gcore вручную.`, 'warn');
    }
  } catch {
    onLog?.('Не удалось проверить/отключить WAAP автоматически — при ошибке 503 выключите его вручную.', 'warn');
  }
}

async function tryDeleteOriginGroup(
  cleanToken: string,
  originGroupId: number,
  bootstrapPort: number | null,
  onLog?: GcoreLogFn,
  session?: GcoreSessionContext
): Promise<void> {
  try {
    const delResp = await gcoreApi(
      cleanToken,
      'DELETE',
      `/cdn/origin_groups/${originGroupId}`,
      bootstrapPort,
      undefined,
      session
    );
    if (delResp.ok || delResp.status === 404) {
      onLog?.(`Временная origin-группа Gcore #${originGroupId} удалена после ошибки.`, 'info');
    } else {
      onLog?.(
        `Не удалось автоматически удалить origin-группу Gcore #${originGroupId} (HTTP ${delResp.status}) — удалите её вручную в панели Gcore.`,
        'warn'
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onLog?.(`Не удалось автоматически удалить origin-группу Gcore #${originGroupId}: ${msg}`, 'warn');
  }
}

export async function autoSetupGcoreCdn(
  apiToken: string,
  originDomain: string,
  bootstrapPort: number | null,
  onLog?: GcoreLogFn
): Promise<{
  ok: boolean;
  gcoreDomain?: string;
  created?: boolean;
  resourceId?: number;
  originGroupId?: number;
  error?: string;
}> {
  const cleanToken =
    typeof apiToken === 'string' ? apiToken.trim().replace(/^APIKey\s+/i, '') : '';
  const cleanOrigin =
    typeof originDomain === 'string'
      ? originDomain
          .trim()
          .replace(/^https?:\/\//i, '')
          .replace(/\/.*$/, '')
          .toLowerCase()
      : '';

  if (!cleanToken) {
    return { ok: false, error: 'Вставьте API-токен Gcore.' };
  }
  if (/[\r\n\0]/.test(cleanToken)) {
    return { ok: false, error: 'API-токен Gcore содержит недопустимые символы.' };
  }
  if (!cleanOrigin || /[\s\r\n\0]/.test(cleanOrigin)) {
    return { ok: false, error: 'Сначала завершите Шаг 2 (установка Cloudflare Pages).' };
  }

  const session: GcoreSessionContext = { directBlocked: false };
  let createdOriginGroupId: number | null = null;
  let resourceCreated = false;

  try {
    onLog?.('Проверяем API-токен Gcore и список CDN-ресурсов...', 'info');
    const listResp = await gcoreApi<GcoreCdnResource[]>(cleanToken, 'GET', '/cdn/resources', bootstrapPort, undefined, session);
    if (!listResp.ok) {
      const rawMsg = extractRawApiMessage(listResp);
      const isNotActivated = /not activated|subscription|plan/i.test(rawMsg);
      if (isNotActivated) {
        return {
          ok: false,
          error:
            'CDN ещё не активирован в аккаунте Gcore. Откройте «Сеть → CDN → Начните бесплатно» (карта не нужна), затем повторите.',
        };
      }
      if (listResp.status === 403) {
        return {
          ok: false,
          error:
            'Доступ к Gcore CDN запрещён (HTTP 403). Убедитесь, что CDN активирован в аккаунте и что у API-токена есть права на CDN.',
        };
      }
      return { ok: false, error: `Gcore API: ${extractApiError(listResp)}` };
    }

    const existingList = Array.isArray(listResp.data) ? listResp.data : [];
    const existingMatch = existingList.find(
      (r) =>
        typeof r.cname === 'string' &&
        r.cname.toLowerCase().endsWith('.gcorecdn.com') &&
        r.options?.hostHeader?.value?.toLowerCase() === cleanOrigin
    );

    if (
      typeof existingMatch?.id === 'number' &&
      Number.isInteger(existingMatch.id) &&
      existingMatch.id > 0 &&
      existingMatch.cname
    ) {
      onLog?.(`Найден существующий ресурс ${existingMatch.cname}, проверяем HTTPS/WebSockets/Host...`, 'info');
      const patchResp = await gcoreApi<GcoreCdnResource>(
        cleanToken,
        'PATCH',
        `/cdn/resources/${existingMatch.id}`,
        bootstrapPort,
        {
          originProtocol: 'HTTPS',
          options: {
            hostHeader: { enabled: true, value: cleanOrigin },
            websockets: { enabled: true, value: true },
          },
        },
        session
      );
      if (!patchResp.ok) {
        return { ok: false, error: `Не удалось обновить опции ресурса: ${extractApiError(patchResp)}` };
      }
      await tryDisableWaap(cleanToken, existingMatch.cname, bootstrapPort, onLog, session);
      return {
        ok: true,
        gcoreDomain: existingMatch.cname,
        resourceId: existingMatch.id,
        originGroupId: existingMatch.originGroup,
      };
    }

    onLog?.(`Создаём origin-группу Gcore для ${cleanOrigin}...`, 'info');
    const suffix = crypto.randomBytes(3).toString('hex');
    const ogResp = await gcoreApi<GcoreOriginGroup>(
      cleanToken,
      'POST',
      '/cdn/origin_groups',
      bootstrapPort,
      {
        name: `vpn-origin-${suffix}`,
        use_next: true,
        sources: [{ source: cleanOrigin, enabled: true, backup: false }],
      },
      session
    );

    if (!ogResp.ok || typeof ogResp.data?.id !== 'number' || !Number.isInteger(ogResp.data.id) || ogResp.data.id <= 0) {
      return { ok: false, error: `Не удалось создать источник Gcore: ${extractApiError(ogResp)}` };
    }
    createdOriginGroupId = ogResp.data.id;

    const cname = `vpn-${suffix}.gcorecdn.com`;
    onLog?.(`Создаём CDN-ресурс ${cname} (HTTPS + WebSockets + Host=${cleanOrigin})...`, 'info');
    const createResp = await gcoreApi<GcoreCdnResource>(
      cleanToken,
      'POST',
      '/cdn/resources',
      bootstrapPort,
      {
        cname,
        originGroup: createdOriginGroupId,
        originProtocol: 'HTTPS',
        options: {
          hostHeader: { enabled: true, value: cleanOrigin },
          websockets: { enabled: true, value: true },
        },
      },
      session
    );

    if (!createResp.ok) {
      await tryDeleteOriginGroup(cleanToken, createdOriginGroupId, bootstrapPort, onLog, session);
      createdOriginGroupId = null;
      return { ok: false, error: `Не удалось создать CDN-ресурс: ${extractApiError(createResp)}` };
    }
    resourceCreated = true;

    const finalCname = createResp.data?.cname || cname;
    await tryDisableWaap(cleanToken, finalCname, bootstrapPort, onLog, session);
    onLog?.(`Gcore CDN настроен автоматически: ${finalCname}`, 'info');
    return {
      ok: true,
      gcoreDomain: finalCname,
      created: true,
      resourceId: createResp.data?.id,
      originGroupId: createdOriginGroupId,
    };
  } catch (err) {
    if (createdOriginGroupId !== null && !resourceCreated) {
      await tryDeleteOriginGroup(cleanToken, createdOriginGroupId, bootstrapPort, onLog, session);
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const hint = isTransientGcoreNetworkError(err)
      ? ' Если Gcore API блокируется провайдером, включите «Мой VPN» на соседней вкладке и повторите.'
      : '';
    const msg = `${rawMsg}${hint}`;
    onLog?.(`Ошибка Gcore API: ${msg}`, 'error');
    return { ok: false, error: msg };
  }
}
