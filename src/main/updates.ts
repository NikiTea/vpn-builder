import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import type { UpdateAssetInfo, UpdateDownloadResult, UpdateInfo } from '../shared/types';
import {
  DEFAULT_REPO_SLUG,
  isAllowedGithubUrl,
  normalizeVersion,
  parseReleasePayload,
  parseRepoSlug,
} from './updates/releaseMeta';

export {
  compareSemver,
  DEFAULT_REPO_SLUG,
  extractSha256Summary,
  normalizeVersion,
  parseReleasePayload,
  parseRepoSlug,
  parseSha256Map,
  parseUpdateSeverity,
  sanitizeChangelog,
  selectAssetForPlatform,
  UPDATE_CHECK_INTERVAL_MS,
} from './updates/releaseMeta';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 1024 * 1024;

function safeRmSync(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // Best-effort cleanup (e.g. Windows EBUSY)
  }
}

interface HttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function fetchHttpsDirect(urlStr: string, headers: Record<string, string>, timeoutMs: number): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    let settled = false;
    const finish = (err: Error | null, value?: HttpResult) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(value!);
    };

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_BODY_BYTES) {
            req.destroy();
            res.destroy();
            finish(new Error('Ответ сервера превышает лимит 1 МБ.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          finish(null, {
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('close', () => {
          if (!res.complete) finish(new Error('Соединение закрыто до завершения ответа.'));
        });
        res.on('error', (err) => finish(err));
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Таймаут запроса к GitHub API.'));
    });
    req.on('error', (err) => finish(err));
    req.end();
  });
}

function fetchHttpsViaProxy(
  urlStr: string,
  proxyPort: number,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const targetPort = parsed.port ? Number(parsed.port) : 443;
    let settled = false;
    let tlsSocket: tls.TLSSocket | null = null;
    let req: http.ClientRequest | null = null;
    let connectReq: http.ClientRequest | null = null;

    const cleanup = () => {
      clearTimeout(timer);
      if (req) req.destroy();
      if (tlsSocket) tlsSocket.destroy();
      if (connectReq) connectReq.destroy();
    };

    const timer = setTimeout(() => {
      cleanup();
      finish(new Error('Таймаут запроса через прокси.'));
    }, timeoutMs);

    const finish = (err: Error | null, value?: HttpResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        cleanup();
        reject(err);
      } else {
        resolve(value!);
      }
    };

    connectReq = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${parsed.hostname}:${targetPort}`,
    });

    connectReq.on('error', (err) => finish(err));
    connectReq.on('connect', (res, socket) => {
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        socket.destroy();
        finish(new Error(`Прокси отклонил CONNECT: HTTP ${res.statusCode ?? 0}`));
        return;
      }
      tlsSocket = tls.connect({
        socket,
        servername: parsed.hostname,
        rejectUnauthorized: true,
      });
      tlsSocket.on('error', (err) => finish(err));

      req = https.request(
        {
          hostname: parsed.hostname,
          port: targetPort,
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
          headers: { ...headers, Connection: 'close' },
          createConnection: () => tlsSocket!,
        },
        (resp) => {
          const chunks: Buffer[] = [];
          let total = 0;
          resp.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > MAX_BODY_BYTES) {
              cleanup();
              finish(new Error('Ответ сервера превышает лимит 1 МБ.'));
              return;
            }
            chunks.push(chunk);
          });
          resp.on('end', () => {
            finish(null, {
              status: resp.statusCode ?? 0,
              headers: resp.headers,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
          resp.on('close', () => {
            if (!resp.complete) finish(new Error('Соединение закрыто до завершения ответа.'));
          });
          resp.on('error', (err) => finish(err));
        }
      );
      req.setTimeout(timeoutMs, () => finish(new Error('Таймаут скачивания обновления через прокси.')));
      req.on('error', (err) => finish(err));
      req.end();
    });
    connectReq.end();
  });
}

async function fetchGithubUrl(
  urlStr: string,
  proxyPort: number | null | undefined,
  headers: Record<string, string>,
  timeoutMs: number,
  maxRedirects = 3,
  slug?: string
): Promise<HttpResult> {
  let current = urlStr;
  for (let i = 0; i <= maxRedirects; i++) {
    if (!isAllowedGithubUrl(current, slug)) {
      throw new Error('Запрещённый адрес перенаправления GitHub.');
    }
    const res =
      typeof proxyPort === 'number' && Number.isInteger(proxyPort) && proxyPort >= 1 && proxyPort <= 65535
        ? await fetchHttpsViaProxy(current, proxyPort, headers, timeoutMs)
        : await fetchHttpsDirect(current, headers, timeoutMs);
    if (res.status >= 300 && res.status < 400 && typeof res.headers.location === 'string') {
      current = new URL(res.headers.location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error('Слишком много перенаправлений GitHub API.');
}

export interface CheckUpdatesOptions {
  proxyPort?: number | null;
  currentVersion?: string;
  homepage?: string;
  timeoutMs?: number;
}

export async function checkForUpdates(options: CheckUpdatesOptions = {}): Promise<UpdateInfo> {
  const checkedAt = Date.now();
  const currentVersion = normalizeVersion(options.currentVersion || '0.0.0');
  const slug = parseRepoSlug(options.homepage);
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const headers = {
    'User-Agent': `vpn-builder/${currentVersion}`,
    Accept: 'application/vnd.github+json',
  };

  try {
    const apiUrl = `https://api.github.com/repos/${slug}/releases/latest`;
    let res: HttpResult;
    try {
      res = await fetchGithubUrl(apiUrl, null, headers, timeoutMs, 2, slug);
    } catch (directErr) {
      if (options.proxyPort) {
        res = await fetchGithubUrl(apiUrl, options.proxyPort, headers, timeoutMs, 2, slug);
      } else {
        throw directErr;
      }
    }

    if (res.status === 404) {
      return {
        ok: true,
        currentVersion,
        updateAvailable: false,
        severity: 'normal',
        checkedAt,
        error: 'Опубликованных релизов пока нет.',
      };
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        currentVersion,
        updateAvailable: false,
        severity: 'normal',
        checkedAt,
        error: `GitHub API вернул HTTP ${res.status}.`,
      };
    }

    const parsed = JSON.parse(res.body) as Record<string, unknown>;
    let sha256Text: string | undefined;
    if (Array.isArray(parsed.assets)) {
      const sumsAsset = parsed.assets.find(
        (a): a is Record<string, unknown> =>
          Boolean(a) &&
          typeof a === 'object' &&
          typeof (a as Record<string, unknown>).name === 'string' &&
          /^SHA256SUMS\.txt$/i.test((a as Record<string, unknown>).name as string) &&
          typeof (a as Record<string, unknown>).browser_download_url === 'string'
      );
      if (sumsAsset) {
        const assetUrl = sumsAsset.browser_download_url as string;
        try {
          let sumsRes: HttpResult;
          try {
            sumsRes = await fetchGithubUrl(
              assetUrl,
              null,
              { 'User-Agent': headers['User-Agent'], Accept: 'text/plain' },
              timeoutMs,
              3,
              slug
            );
          } catch (directSumsErr) {
            if (options.proxyPort) {
              sumsRes = await fetchGithubUrl(
                assetUrl,
                options.proxyPort,
                { 'User-Agent': headers['User-Agent'], Accept: 'text/plain' },
                timeoutMs,
                3,
                slug
              );
            } else {
              throw directSumsErr;
            }
          }
          if (sumsRes.status >= 200 && sumsRes.status < 300) {
            sha256Text = sumsRes.body;
          }
        } catch {
          // Best-effort checksum fetch
        }
      }
    }

    return parseReleasePayload(parsed, currentVersion, sha256Text, checkedAt, process.platform, process.arch, slug);
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      updateAvailable: false,
      severity: 'normal',
      checkedAt,
      error: err instanceof Error ? err.message : 'Не удалось проверить обновления.',
    };
  }
}

const MAX_UPDATE_BYTES = 450 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;

function isValidProxyPort(port: number | null | undefined): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isTransientDownloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /socket disconnected|TLS|ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|Таймаут|Соединение закрыто/i.test(
    msg
  );
}

function pipeBinaryResponse(
  res: http.IncomingMessage,
  destPath: string,
  onAbort: () => void,
  finish: (err: Error | null, value?: { status: number; location?: string; sha256?: string }) => void,
  progress?: (bytes: number) => void
): () => void {
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400 && typeof res.headers.location === 'string') {
    res.resume();
    finish(null, { status, location: res.headers.location });
    return () => {};
  }
  if (status < 200 || status >= 300) {
    res.resume();
    finish(new Error(`Сервер вернул HTTP ${status} при скачивании обновления.`));
    return () => {};
  }
  const hash = crypto.createHash('sha256');
  let total = 0;
  let out: fs.WriteStream | null = fs.createWriteStream(destPath, { mode: 0o600 });
  const destroyOut = () => {
    if (out) {
      const stream = out;
      out = null;
      try {
        stream.once('close', () => safeRmSync(destPath));
        stream.destroy();
      } catch {
        // ignore
      }
    }
  };
  out.on('error', (err) => {
    destroyOut();
    onAbort();
    finish(err);
  });
  res.on('data', (chunk: Buffer) => {
    total += chunk.length;
    if (total > MAX_UPDATE_BYTES) {
      destroyOut();
      onAbort();
      res.destroy();
      finish(new Error('Файл обновления превышает допустимый размер (450 МБ).'));
      return;
    }
    progress?.(total);
    hash.update(chunk);
    if (out && !out.write(chunk)) {
      res.pause();
      out.once('drain', () => res.resume());
    }
  });
  res.on('end', () => {
    if (!out) {
      finish(new Error('Ошибка записи файла обновления.'));
      return;
    }
    const stream = out;
    out = null;
    stream.end(() => {
      finish(null, { status, sha256: hash.digest('hex') });
    });
  });
  res.on('close', () => {
    if (!res.complete) {
      destroyOut();
      finish(new Error('Соединение закрыто до завершения скачивания обновления.'));
    }
  });
  res.on('error', (err) => {
    destroyOut();
    finish(err);
  });
  return destroyOut;
}

function downloadBinaryOnce(
  urlStr: string,
  destPath: string,
  timeoutMs: number,
  progress?: (bytes: number) => void
): Promise<{ status: number; location?: string; sha256?: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    let settled = false;
    let closeOut: (() => void) | null = null;

    const finish = (err: Error | null, res?: { status: number; location?: string; sha256?: string }) => {
      if (settled) return;
      settled = true;
      if (err) {
        closeOut?.();
        safeRmSync(destPath);
        reject(err);
      } else {
        resolve(res!);
      }
    };

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'vpn-builder-updater',
          Accept: 'application/octet-stream',
        },
      },
      (res) => {
        if (settled) {
          res.resume();
          return;
        }
        clearTimeout(headerTimer);
        closeOut = pipeBinaryResponse(res, destPath, () => req.destroy(), finish, progress);
      }
    );
    const headerTimer = setTimeout(() => req.destroy(new Error('Сервер обновлений не ответил за 15 секунд.')), 15_000);
    req.once('error', () => clearTimeout(headerTimer));
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Таймаут скачивания обновления.'));
    });
    req.on('error', (err) => finish(err));
    req.end();
  });
}

function downloadBinaryViaProxy(
  urlStr: string,
  proxyPort: number,
  destPath: string,
  timeoutMs: number,
  progress?: (bytes: number) => void
): Promise<{ status: number; location?: string; sha256?: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const targetPort = parsed.port ? Number(parsed.port) : 443;
    let settled = false;
    let tlsSocket: tls.TLSSocket | null = null;
    let req: http.ClientRequest | null = null;
    let connectReq: http.ClientRequest | null = null;
    let closeOut: (() => void) | null = null;

    const cleanup = () => {
      clearTimeout(timer);
      if (req) req.destroy();
      if (tlsSocket) tlsSocket.destroy();
      if (connectReq) connectReq.destroy();
    };

    const finish = (err: Error | null, res?: { status: number; location?: string; sha256?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        closeOut?.();
        cleanup();
        safeRmSync(destPath);
        reject(err);
      } else {
        resolve(res!);
      }
    };

    const timer = setTimeout(() => {
      finish(new Error('Таймаут скачивания обновления через прокси.'));
    }, timeoutMs);

    connectReq = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${parsed.hostname}:${targetPort}`,
    });

    connectReq.on('error', (err) => finish(err));
    connectReq.on('connect', (res, socket) => {
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        socket.destroy();
        finish(new Error(`Прокси отклонил CONNECT: HTTP ${res.statusCode ?? 0}`));
        return;
      }
      tlsSocket = tls.connect({
        socket,
        servername: parsed.hostname,
        rejectUnauthorized: true,
      });
      tlsSocket.on('error', (err) => finish(err));

      req = https.request(
        {
          hostname: parsed.hostname,
          port: targetPort,
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
          headers: {
            'User-Agent': 'vpn-builder-updater',
            Accept: 'application/octet-stream',
            Connection: 'close',
          },
          createConnection: () => tlsSocket!,
        },
        (resp) => {
          if (settled) {
            resp.resume();
            return;
          }
          clearTimeout(timer);
          closeOut = pipeBinaryResponse(resp, destPath, cleanup, finish, progress);
        }
      );
      req.setTimeout(timeoutMs, () => finish(new Error('Таймаут скачивания обновления через прокси.')));
      req.on('error', (err) => finish(err));
      req.end();
    });
    connectReq.end();
  });
}

export async function downloadAndVerifyUpdate(
  asset: UpdateAssetInfo,
  destDir: string,
  maxRedirects = 5,
  proxyPort?: number | null,
  requireSha256 = true,
  report?: (message: string) => void
): Promise<UpdateDownloadResult> {
  // Bind downloads to the release repository so redirects cannot wander into
  // another github.com repo while keeping only the asset-host allowlist.
  const repoSlug = typeof asset.repoSlug === 'string' && asset.repoSlug.trim()
    ? asset.repoSlug.trim()
    : undefined;
  if (!asset || typeof asset.url !== 'string' || !isAllowedGithubUrl(asset.url, repoSlug)) {
    return { ok: false, error: 'Недопустимый URL файла обновления.' };
  }
  const safeName = path.basename(asset.name || '').replace(/[^\w.\- ]+/g, '_');
  if (!safeName || safeName === '.' || safeName === '..') {
    return { ok: false, error: 'Некорректное имя файла обновления.' };
  }
  const expectedSha256 = typeof asset.sha256 === 'string' ? asset.sha256.trim() : '';
  const hasValidExpectedSha256 = /^[a-f0-9]{64}$/i.test(expectedSha256);
  fs.mkdirSync(destDir, { recursive: true });
  const tmpPath = path.join(destDir, `${safeName}.part`);
  const finalPath = path.join(destDir, safeName);
  if (requireSha256 && !hasValidExpectedSha256) {
    safeRmSync(tmpPath);
    return {
      ok: false,
      error: 'Не удалось получить контрольную сумму SHA-256 из релиза. Установка отменена.',
    };
  }

  try {
    let current = asset.url;
    let downloadedHash = '';
    let gotFile = false;
    let preferProxy = false;
    let lastReport = 0;
    const progress = (bytes: number) => {
      if (Date.now() - lastReport < 1500) return;
      lastReport = Date.now();
      report?.(`Обновление · Получено ${(bytes / 1048576).toFixed(1)} МБ`);
    };
    for (let i = 0; i <= maxRedirects; i++) {
      if (!isAllowedGithubUrl(current, repoSlug)) {
        return { ok: false, error: 'Запрещённый адрес перенаправления при скачивании.' };
      }
      let res: { status: number; location?: string; sha256?: string };
      if (preferProxy && isValidProxyPort(proxyPort)) {
        try {
          res = await downloadBinaryViaProxy(current, proxyPort, tmpPath, DOWNLOAD_TIMEOUT_MS, progress);
        } catch (proxyErr) {
          if (isTransientDownloadError(proxyErr)) {
            res = await downloadBinaryViaProxy(current, proxyPort, tmpPath, DOWNLOAD_TIMEOUT_MS, progress);
          } else {
            throw proxyErr;
          }
        }
      } else {
        try {
          report?.('Обновление · Подключение к ' + new URL(current).hostname);
          res = await downloadBinaryOnce(current, tmpPath, DOWNLOAD_TIMEOUT_MS, progress);
        } catch (directErr) {
          if (isValidProxyPort(proxyPort)) {
            report?.('Обновление · Прямое подключение не удалось. Пробуем через прокси.');
            preferProxy = true;
            try {
              res = await downloadBinaryViaProxy(current, proxyPort, tmpPath, DOWNLOAD_TIMEOUT_MS, progress);
            } catch (proxyErr) {
              if (isTransientDownloadError(proxyErr)) {
                res = await downloadBinaryViaProxy(current, proxyPort, tmpPath, DOWNLOAD_TIMEOUT_MS, progress);
              } else {
                throw proxyErr;
              }
            }
          } else if (isTransientDownloadError(directErr)) {
            await new Promise((r) => setTimeout(r, 800));
            res = await downloadBinaryOnce(current, tmpPath, DOWNLOAD_TIMEOUT_MS, progress);
          } else {
            throw directErr;
          }
        }
      }
      if (res.status >= 300 && res.status < 400 && res.location) {
        current = new URL(res.location, current).toString();
        continue;
      }
      downloadedHash = res.sha256 || '';
      gotFile = true;
      break;
    }
    if (!gotFile) {
      safeRmSync(tmpPath);
      return { ok: false, error: 'Слишком много перенаправлений при скачивании обновления.' };
    }
    let sha256Verified = false;
    if (hasValidExpectedSha256) {
      if (downloadedHash.toLowerCase() !== expectedSha256.toLowerCase()) {
        safeRmSync(tmpPath);
        return { ok: false, error: 'Контрольная сумма SHA-256 не совпала! Установка отменена.' };
      }
      sha256Verified = true;
    } else if (requireSha256) {
      safeRmSync(tmpPath);
      return {
        ok: false,
        error: 'Не удалось получить контрольную сумму SHA-256 из релиза. Установка отменена.',
      };
    }
    fs.renameSync(tmpPath, finalPath);
    if (process.platform === 'linux' && finalPath.toLowerCase().endsWith('.appimage')) {
      try {
        fs.chmodSync(finalPath, 0o755);
      } catch {
        // Best-effort
      }
    }
    return { ok: true, filePath: finalPath, sha256Verified };
  } catch (err) {
    safeRmSync(tmpPath);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Не удалось скачать обновление.',
    };
  }
}
