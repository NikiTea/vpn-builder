import type { AppLocale } from '../../../shared/types';

export type MobileClientId = 'hiddify' | 'happ' | 'v2rayng' | 'streisand' | 'singbox';

export interface MobileClientPreset {
  id: MobileClientId;
  name: string;
  platforms: string;
  buildDeepLink: (subUrl: string, title?: string) => string;
  hint: Record<AppLocale, string>;
}

export const MOBILE_CLIENT_PRESETS: readonly MobileClientPreset[] = [
  {
    id: 'hiddify',
    name: 'Hiddify',
    platforms: 'iOS · Android · Desktop',
    buildDeepLink: (subUrl, title = 'VPN Builder') =>
      `hiddify://import/${subUrl}#${encodeURIComponent(title)}`,
    hint: {
      ru: 'Универсальный клиент. Нажмите «Импортировать» или отсканируйте QR в Hiddify.',
      en: 'Cross-platform client. Tap Import or scan the QR inside Hiddify.',
    },
  },
  {
    id: 'happ',
    name: 'Happ',
    platforms: 'iOS · Android',
    buildDeepLink: (subUrl) => `happ://add/${subUrl}`,
    hint: {
      ru: 'Быстрый мобильный клиент (App Store / Google Play). Поддерживает прямую ссылку и QR.',
      en: 'Fast mobile client (App Store / Google Play). Supports direct deeplink and QR.',
    },
  },
  {
    id: 'v2rayng',
    name: 'v2rayNG',
    platforms: 'Android',
    buildDeepLink: (subUrl, title = 'VPN Builder') =>
      `v2rayng://install-config?url=${encodeURIComponent(subUrl)}#${encodeURIComponent(title)}`,
    hint: {
      ru: 'Классический клиент для Android. Откройте ссылку или добавьте подписку по QR.',
      en: 'Classic Android client. Open the deeplink or add subscription via QR.',
    },
  },
  {
    id: 'streisand',
    name: 'Streisand',
    platforms: 'iOS · macOS',
    buildDeepLink: (subUrl, title = 'VPN Builder') =>
      `streisand://import/${subUrl}#${encodeURIComponent(title)}`,
    hint: {
      ru: 'Популярный клиент для iPhone/iPad. Откройте QR в Streisand → «+».',
      en: 'Popular iPhone/iPad client. Scan the QR in Streisand → “+”.',
    },
  },
  {
    id: 'singbox',
    name: 'sing-box',
    platforms: 'iOS · Android · macOS',
    buildDeepLink: (subUrl, title = 'VPN Builder') =>
      `sing-box://import-remote-profile?url=${encodeURIComponent(subUrl)}#${encodeURIComponent(title)}`,
    hint: {
      ru: 'Официальный клиент sing-box (SFI/SFA). Импортирует удалённый профиль по ссылке.',
      en: 'Official sing-box client (SFI/SFA). Imports remote profile from URL.',
    },
  },
];

export function getMobileClientPreset(id: MobileClientId): MobileClientPreset {
  return MOBILE_CLIENT_PRESETS.find((c) => c.id === id) ?? MOBILE_CLIENT_PRESETS[0];
}

export function parseSubscriptionDirectTarget(url: string): { gcoreDomain: string; securePath: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    // Standard BPB format: /<securePath>/gcore or /sub/<securePath>
    const subIdx = segments.findIndex((seg) => seg === 'gcore' || seg === 'sub' || seg === 'fragsub');
    const securePath = subIdx > 0 ? segments[subIdx - 1] : segments[0];
    if (!securePath) return null;
    return { gcoreDomain: parsed.hostname, securePath: decodeURIComponent(securePath) };
  } catch {
    return null;
  }
}
