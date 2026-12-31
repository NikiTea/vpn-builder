import type { UpdateAssetInfo, UpdateInfo, UpdateSeverity } from '../../shared/types';

export const DEFAULT_REPO_SLUG = 'NikiTea/vpn-builder';
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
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

export function isAllowedGithubUrl(rawUrl: string, slug?: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'github.com') {
      if (slug) {
        return u.pathname.toLowerCase().startsWith(`/${slug.toLowerCase()}/`);
      }
      return true;
    }
    return (
      host === 'api.github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com'
    );
  } catch {
    return false;
  }
}

export function parseSha256Map(rawText?: string): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof rawText !== 'string' || !rawText.trim()) return map;
  for (const rawLine of rawText.replace(/\r\n?/g, '\n').split('\n')) {
    const match = rawLine.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (match) {
      map.set(match[2].trim().toLowerCase(), match[1].toLowerCase());
    }
  }
  return map;
}

export function selectAssetForPlatform(
  assets: unknown,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  sha256Text?: string,
  slug?: string
): UpdateAssetInfo | undefined {
  if (!Array.isArray(assets)) return undefined;
  const shaMap = parseSha256Map(sha256Text);
  const candidates = assets
    .filter(
      (a): a is { name: string; browser_download_url: string; size?: number } =>
        Boolean(a) &&
        typeof a === 'object' &&
        typeof (a as Record<string, unknown>).name === 'string' &&
        typeof (a as Record<string, unknown>).browser_download_url === 'string' &&
        isAllowedGithubUrl((a as Record<string, unknown>).browser_download_url as string, slug)
    )
    .map((a) => ({
      name: a.name,
      url: a.browser_download_url,
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : 0,
    }));

  const pick = (re: RegExp) => candidates.find((c) => re.test(c.name));
  let chosen: { name: string; url: string; size: number } | undefined;
  if (platform === 'win32') {
    chosen = pick(/Setup.*\.exe$/i) || pick(/Portable.*\.exe$/i) || pick(/\.exe$/i);
  } else if (platform === 'darwin') {
    chosen =
      arch === 'arm64'
        ? pick(/arm64.*\.dmg$/i) || pick(/\.dmg$/i)
        : pick(/(x64|intel|amd64).*\.dmg$/i) || pick(/\.dmg$/i);
  } else if (platform === 'linux') {
    chosen =
      arch === 'arm64'
        ? pick(/(arm64|aarch64).*\.AppImage$/i) || pick(/\.AppImage$/i)
        : pick(/(x86_64|amd64|x64).*\.AppImage$/i) || pick(/\.AppImage$/i);
  }
  if (!chosen) return undefined;
  return {
    ...chosen,
    sha256: shaMap.get(chosen.name.toLowerCase()),
    ...(slug ? { repoSlug: slug } : {}),
  };
}

export function parseReleasePayload(
  raw: unknown,
  currentVersion: string,
  sha256Text?: string,
  checkedAt = Date.now(),
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  slug?: string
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
    typeof obj.html_url === 'string' && isAllowedGithubUrl(obj.html_url, slug) ? obj.html_url : undefined;
  const updateAvailable = compareSemver(latestVersion, safeCurrent) > 0;
  const sha256Summary = sha256Text ? extractSha256Summary(sha256Text) : '';
  const downloadAsset = selectAssetForPlatform(obj.assets, platform, arch, sha256Text, slug);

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
    downloadAsset,
    checkedAt,
  };
}
