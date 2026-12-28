import { app, net as electronNet } from 'electron';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { normalizeDirectDomain } from '../singbox';

export const BOOTSTRAP_MAX_SESSION_MS = 30 * 60 * 1000;

export const VIRTUAL_IFACE_RE =
  /vethernet|wsl|hyper-v|virtualbox|vbox|vmware|docker|tailscale|wireguard|zerotier|hamachi|radmin|loopback|^tun\d*$|^tap\d*$|^utun\d*$/i;

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const PROXY_URL_RE = /\b(?:https?|socks5?|tg|vless|trojan|vmess|ss|hy2|hysteria2|tuic):\/\/[^\s]+/gi;
const SECRET_KV_RE =
  /\b(oauth_token|refresh_token|api_token|access_token|api_key|authorization|password|private_key|preshared_key|pre_shared_key|vlUUID|trPass|securePath|tgProxyPass)("?\s*[:=]\s*"?)([^\s,;'"}\]]+)/gi;

export function formatBpsCompact(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 B/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function networkSignature(): string {
  const addresses = Object.entries(os.networkInterfaces()).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter((entry) => !entry.internal && !VIRTUAL_IFACE_RE.test(name))
      .map((entry) => name + '/' + entry.address)
  );
  return [electronNet?.isOnline?.() ?? true, ...addresses.sort()].join('|');
}

export function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'tg:';
  } catch {
    return false;
  }
}

export function detectLanIpv4(): string | null {
  const nets = os.networkInterfaces();
  let fallback: string | null = null;
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs || VIRTUAL_IFACE_RE.test(name)) continue;
    for (const a of addrs) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      if (/\b(wi-?fi|ethernet|en0|en1|wlan)\b|беспровод|локальн/i.test(name)) {
        return a.address;
      }
      if (!fallback) fallback = a.address;
    }
  }
  return fallback;
}

export function resolveAppLocale(pref?: string): 'ru' | 'en' {
  if (pref === 'en') return 'en';
  if (pref === 'ru') return 'ru';
  try {
    const sys = typeof app.getLocale === 'function' ? app.getLocale() : 'ru';
    return sys.toLowerCase().startsWith('ru') ? 'ru' : 'en';
  } catch {
    return 'ru';
  }
}

let cachedElevated: boolean | null = null;
export function isElevated(): boolean {
  if (cachedElevated !== null) return cachedElevated;
  if (process.platform === 'win32') {
    try {
      const res = spawnSync('net', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      if (res.status === 0) {
        cachedElevated = true;
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const res = spawnSync('fltmc', [], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      cachedElevated = res.status === 0;
      return cachedElevated;
    } catch {
      cachedElevated = false;
      return false;
    }
  }
  cachedElevated = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
  return cachedElevated;
}

export function readPackageHomepage(): string | undefined {
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { homepage?: unknown };
      if (typeof pkg.homepage === 'string') return pkg.homepage;
    }
  } catch {
    // Fallback to default slug inside updates.ts
  }
  return undefined;
}

export function applyAutoStartSetting(enabled: boolean): void {
  if (typeof app.setLoginItemSettings !== 'function') return;
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        args: ['--hidden'],
      });
    } catch {
      // Ignore unsupported environment errors
    }
  }
}

export function redactLogMessage(message: string, dynamicSecrets: string[] = []): string {
  let out = message
    .replace(PROXY_URL_RE, '[URL скрыт]')
    .replace(/\b(Bearer|APIKey)\s+[^\s]+/gi, '$1 [скрыто]')
    .replace(SECRET_KV_RE, '$1$2[скрыто]')
    .replace(UUID_RE, '[UUID скрыт]');
  const sortedSecrets = dynamicSecrets
    .filter((s): s is string => typeof s === 'string' && s.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const secret of sortedSecrets) {
    if (out.includes(secret)) {
      out = out.split(secret).join('[скрыто]');
    }
  }
  return out;
}

export function isDisallowedNodeIpv4(ip: string): boolean {
  if (net.isIP(ip) !== 4) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

export function isAllowedDevRendererUrl(raw?: string): raw is string {
  if (app.isPackaged || typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    return (
      u.protocol === 'http:' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

export function parseDomains(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 200) throw new Error('В каждом списке допускается до 200 доменов.');
  const domains = new Set<string>();
  for (const value of input) {
    const domain = typeof value === 'string' ? normalizeDirectDomain(value) : null;
    if (!domain) throw new Error('Проверьте адреса сайтов. Укажите домены без IP-адресов и учётных данных.');
    domains.add(domain);
  }
  return [...domains];
}
