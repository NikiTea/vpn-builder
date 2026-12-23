import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import type { UpdateInfo, UpdateSeverity } from '../shared/types';

export const DEFAULT_REPO_SLUG = 'NikiTea/vpn-builder';
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_CHANGELOG_CHARS = 4000;

export function parseRepoSlug(homepage?: string): string {
  if (typeof homepage !== 'string' || !homepage.trim()) return DEFAULT_REPO_SLUG;
  try {
    const url = new URL(homepage.trim());
    if (url.hostname.toLowerCase() !== 'github.com') return DEFAULT_REPO_SLUG;
    const parts = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '').split('/').filter(Boolean);
    if (parts.length >= 2 && /^[A-Za-z0-9_.-]+$/.test(parts[0]) && /^[A-Za-z0-9_.-]+$/.test(parts[1])) {
      return `${parts[0]}/${parts[1]}`;
    }
  } catch {
    // Fallback below
  }
  return DEFAULT_REPO_SLUG;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

function parseSemverParts(raw: string): { core: number[]; prerelease: string[] } | null {
  const clean = normalizeVersion(raw);
  const match = clean.match(/^(\d+(?:\.\d+){0,2})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  const core = match[1].split('.').map((part) => Number(part));
  while (core.length < 3) core.push(0);
  if (core.some((n) => !Number.isSafeInteger(n) || n < 0)) return null;
  const prerelease = match[2] ? match[2].split('.') : [];
  return { core, prerelease };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] > pb.core[i] ? 1 : -1;
  }
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) > Number(bi) ? 1 : -1;
    if (aNum) return -1;
    if (bNum) return 1;
    return ai > bi ? 1 : -1;
  }
  return 0;
}

export function parseUpdateSeverity(title: string, body: string): UpdateSeverity {
  const bodyMarker = body.match(/<!--\s*severity\s*:\s*(critical|important|normal)\s*-->/i);
  if (bodyMarker) {
    return bodyMarker[1].toLowerCase() as UpdateSeverity;
  }
  const trimmedTitle = title.trim();
  if (/^\s*\[critical\]/i.test(trimmedTitle)) return 'critical';
  if (/^\s*\[important\]/i.test(trimmedTitle)) return 'important';
  return 'normal';
}

export function sanitizeChangelog(body: string, maxLen = MAX_CHANGELOG_CHARS): string {
  if (typeof body !== 'string') return '';
  let text = body
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > maxLen) {
    text = text.slice(0, maxLen).trimEnd() + '…';
  }
  return text;
}

export function extractSha256Summary(rawText: string): string {
  if (typeof rawText !== 'string' || !rawText.trim()) return '';
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[a-f0-9]{64}\s+\*?\S+/i.test(line));
  if (lines.length === 0) return '';
  return lines.slice(0, 10).join('\n');
}

function isAllowedGithubUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'api.github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com'
    );
  } catch {
    return false;
  }
}

export function parseReleasePayload(
  raw: unknown,
  currentVersion: string,
  sha256Text?: string,
  checkedAt = Date.now()
): UpdateInfo {
  const safeCurrent = normalizeVersion(currentVersion || '0.0.0');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      currentVersion: safeCurrent,
      updateAvailable: false,
      severity: 'normal',
      checkedAt,
      error: 'Некорректный ответ GitHub API.',
    };
  }
  const obj = raw as Record<string, unknown>;
  const tagName = typeof obj.tag_name === 'string' ? obj.tag_name.trim() : '';
  if (!tagName) {
    return {
      ok: false,
      currentVersion: safeCurrent,
      updateAvailable: false,
      severity: 'normal',
      checkedAt,
      error: 'В ответе GitHub Releases отсутствует версия (tag_name).',
    };
  }
  const latestVersion = normalizeVersion(tagName);
  const title = typeof obj.name === 'string' ? obj.name.trim() : tagName;
  const rawBody = typeof obj.body === 'string' ? obj.body : '';
  const severity = parseUpdateSeverity(title, rawBody);
  const changelog = sanitizeChangelog(rawBody);
  const htmlUrl =
    typeof obj.html_url === 'string' && isAllowedGithubUrl(obj.html_url) ? obj.html_url : undefined;
  const updateAvailable = compareSemver(latestVersion, safeCurrent) > 0;
  const sha256Summary = sha256Text ? extractSha256Summary(sha256Text) : '';

  return {
    ok: true,
    currentVersion: safeCurrent,
    latestVersion,
    updateAvailable,
    severity,
    title: title.slice(0, 200),
    changelog,
    releaseUrl: htmlUrl,
    sha256Summary: sha256Summary || undefined,
    checkedAt,
  };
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

    const timer = setTimeout(() => {
      cleanup();
      finish(new Error('Таймаут запроса через прокси.'));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      if (req) req.destroy();
      if (tlsSocket) tlsSocket.destroy();
    };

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

    const connectReq = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: `${parsed.hostname}:${targetPort}`,
    });

    connectReq.on('error', (err) => finish(err));
    connectReq.on('connect', (res, socket) => {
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
  maxRedirects = 3
): Promise<HttpResult> {
  let current = urlStr;
  for (let i = 0; i <= maxRedirects; i++) {
    if (!isAllowedGithubUrl(current)) {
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
      res = await fetchGithubUrl(apiUrl, null, headers, timeoutMs, 2);
    } catch (directErr) {
      if (options.proxyPort) {
        res = await fetchGithubUrl(apiUrl, options.proxyPort, headers, timeoutMs, 2);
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
          const sumsRes = await fetchGithubUrl(
            assetUrl,
            options.proxyPort ?? null,
            { 'User-Agent': headers['User-Agent'], Accept: 'text/plain' },
            timeoutMs,
            3
          );
          if (sumsRes.status >= 200 && sumsRes.status < 300) {
            sha256Text = sumsRes.body;
          }
        } catch {
          // Best-effort checksum fetch
        }
      }
    }

    return parseReleasePayload(parsed, currentVersion, sha256Text, checkedAt);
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
