import net from 'node:net';
import type { CleanIpScanResult, GcoreNodeTestResult } from '../../shared/types';
import { isPrivateOrReservedIp, probeGcoreIp, probeGcoreIpReal } from '../gcoreTest';

export const DEFAULT_CLEAN_IP_CANDIDATES: Array<[string, string]> = [
  ['92.223.84.84', '🇳🇱 Нидерланды (Амстердам)'],
  ['93.123.17.183', '🇳🇱 Нидерланды 2 (Амстердам)'],
  ['92.223.40.17', '🇩🇪 Германия (Франкфурт)'],
  ['92.223.124.32', '🇩🇪 Германия 2 (Франкфурт)'],
  ['217.195.193.13', '🇩🇪 Германия (Мюнхен)'],
  ['85.234.77.12', '🇬🇧 Великобритания (Манчестер)'],
  ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
  ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
  ['82.158.113.5', '🇫🇷 Франция (Марсель)'],
  ['109.61.122.6', '🇮🇹 Италия (Рим)'],
  ['92.223.118.11', '🇺🇸 США (Вирджиния)'],
  ['85.234.75.17', '🇺🇸 США (Чикаго)'],
  ['92.223.107.152', '🇺🇸 США (Майами)'],
  ['185.101.136.25', '🇺🇸 США (Даллас)'],
  ['92.38.159.11', '🇺🇸 США (Атланта)'],
  ['202.78.171.11', '🇺🇸 США (Лос-Анджелес)'],
  ['92.223.116.244', '🇸🇬 Сингапур'],
  ['31.184.207.9', '🇯🇵 Япония (Осака)'],
  ['95.85.92.7', '🇧🇷 Бразилия (Рио)'],
  ['212.47.156.36', '🇦🇿 Азербайджан (Баку)'],
  ['130.193.165.50', '🇮🇶 Ирак (Эрбиль)'],
];

export function rankCleanIpResults(results: GcoreNodeTestResult[]): GcoreNodeTestResult[] {
  return [...results].sort((a, b) => {
    if (a.ok && !b.ok) return -1;
    if (!a.ok && b.ok) return 1;
    if (a.ok && b.ok) {
      return (a.latencyMs ?? Number.MAX_SAFE_INTEGER) - (b.latencyMs ?? Number.MAX_SAFE_INTEGER);
    }
    return a.ip.localeCompare(b.ip);
  });
}

export function collectScanCandidates(
  customIps: string[] = [],
  maxCount = 30
): { candidates: Array<[string, string]>; skippedPrivate: number } {
  const cap = Math.max(1, Math.min(30, Math.floor(maxCount)));
  const seen = new Set<string>();
  const candidates: Array<[string, string]> = [];
  let skippedPrivate = 0;

  const tryAdd = (rawIp: string, label: string) => {
    if (candidates.length >= cap) return;
    const ip = rawIp.trim();
    if (!ip || net.isIP(ip) !== 4) {
      if (ip && net.isIP(ip) !== 0 && isPrivateOrReservedIp(ip)) skippedPrivate++;
      return;
    }
    if (isPrivateOrReservedIp(ip)) {
      skippedPrivate++;
      return;
    }
    if (seen.has(ip)) return;
    seen.add(ip);
    candidates.push([ip, label]);
  };

  for (let i = 0; i < customIps.length; i++) {
    const raw = customIps[i];
    if (typeof raw === 'string') {
      tryAdd(raw, `Custom ${i + 1}`);
    }
  }
  for (const [ip, label] of DEFAULT_CLEAN_IP_CANDIDATES) {
    tryAdd(ip, label);
  }
  return { candidates, skippedPrivate };
}

export async function scanCleanIps(
  sniHost: string,
  customIps: string[] = [],
  maxCount = 30,
  timeoutMs = 3000,
  opts?: { realHttpCheck?: boolean; requestPath?: string }
): Promise<CleanIpScanResult> {
  const { candidates, skippedPrivate } = collectScanCandidates(customIps, maxCount);
  if (candidates.length === 0) {
    return {
      ok: false,
      results: [],
      skippedPrivate,
      error: 'Нет допустимых публичных IPv4-кандидатов для сканирования.',
    };
  }
  const concurrency = 8;
  const results: GcoreNodeTestResult[] = new Array(candidates.length);
  let nextIdx = 0;
  const useReal = Boolean(opts?.realHttpCheck);
  const reqPath = opts?.requestPath || '/';

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= candidates.length) break;
      const [ip, label] = candidates[idx];
      results[idx] = useReal
        ? await probeGcoreIpReal(ip, label, sniHost, reqPath, timeoutMs)
        : await probeGcoreIp(ip, label, sniHost, timeoutMs);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, candidates.length) }, () => worker())
  );

  return {
    ok: true,
    results: rankCleanIpResults(results),
    skippedPrivate,
  };
}
