import type { AppLocale, BuilderState } from '../../../shared/types';

export function isVpnReady(state: BuilderState | null): boolean {
  return Boolean(state?.mainDomain && state.gcoreDomain && state.securePath && !state.pendingGcoreDomain);
}

export function normalizePublicDomain(raw: string): string | null {
  const stripped = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '');
  if (!stripped || stripped.length > 253) return null;
  if (stripped.includes(':') || stripped.includes('@') || /\s/.test(stripped)) return null;
  if (stripped.startsWith('.') || stripped.endsWith('.') || stripped.includes('..')) return null;
  const labels = stripped.split('.');
  if (labels.length < 2) return null;
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return stripped;
}

export function isPrivateOrReservedIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

const GLOBAL_GCORE_NODES_BY_LOCALE: Record<AppLocale, Array<[string, string]>> = {
  ru: [
    ['92.223.40.17', '🇩🇪 Германия (Франкфурт)'],
    ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
    ['92.223.84.84', '🇳🇱 Нидерланды (Амстердам)'],
    ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
    ['130.193.165.50', '🇩🇪 Германия 2 (Франкфурт)'],
    ['217.195.193.13', '🇩🇪 Германия (Мюнхен)'],
    ['93.123.17.183', '🇳🇱 Нидерланды 2 (Амстердам)'],
    ['85.234.77.12', '🇬🇧 Великобритания (Манчестер)'],
    ['82.158.113.5', '🇫🇷 Франция (Марсель)'],
    ['109.61.122.6', '🇮🇹 Италия (Рим)'],
    ['92.223.118.11', '🇺🇸 США (Вирджиния)'],
    ['85.234.75.17', '🇺🇸 США (Чикаго)'],
    ['92.223.107.152', '🇺🇸 США (Майами)'],
    ['202.78.171.11', '🇺🇸 США (Лос-Анджелес)'],
    ['92.223.116.244', '🇸🇬 Сингапур'],
    ['31.184.207.9', '🇯🇵 Япония (Осака)'],
    ['95.85.92.7', '🇧🇷 Бразилия (Рио)'],
  ],
  en: [
    ['92.223.40.17', '🇩🇪 Germany (Frankfurt)'],
    ['185.158.211.186', '🇵🇱 Poland (Warsaw)'],
    ['92.223.84.84', '🇳🇱 Netherlands (Amsterdam)'],
    ['185.48.136.150', '🇵🇱 Poland 2 (Warsaw)'],
    ['130.193.165.50', '🇩🇪 Germany 2 (Frankfurt)'],
    ['217.195.193.13', '🇩🇪 Germany (Munich)'],
    ['93.123.17.183', '🇳🇱 Netherlands 2 (Amsterdam)'],
    ['85.234.77.12', '🇬🇧 United Kingdom (Manchester)'],
    ['82.158.113.5', '🇫🇷 France (Marseille)'],
    ['109.61.122.6', '🇮🇹 Italy (Rome)'],
    ['92.223.118.11', '🇺🇸 USA (Virginia)'],
    ['85.234.75.17', '🇺🇸 USA (Chicago)'],
    ['92.223.107.152', '🇺🇸 USA (Miami)'],
    ['202.78.171.11', '🇺🇸 USA (Los Angeles)'],
    ['92.223.116.244', '🇸🇬 Singapore'],
    ['31.184.207.9', '🇯🇵 Japan (Osaka)'],
    ['95.85.92.7', '🇧🇷 Brazil (Rio)'],
  ],
};

export function getGlobalGcoreNodes(locale: AppLocale): Array<[string, string]> {
  return GLOBAL_GCORE_NODES_BY_LOCALE[locale];
}
