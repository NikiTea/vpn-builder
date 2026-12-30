import type {
  AppLocale,
  GcoreNodeTestResult,
  SubTestResult,
  TlsFragmentMode,
} from '../../../shared/types';

export type AutoDiagLevel = 'ok' | 'warn' | 'fail';

export interface AutoDiagRow {
  id: 'cdn' | 'ping' | 'dpi';
  level: AutoDiagLevel;
  title: string;
  detail: string;
}

export interface AutoDiagSummary {
  rows: AutoDiagRow[];
  bestNode?: {
    ip: string;
    name: string;
    latencyMs: number;
    tag?: string;
  };
  aliveCount: number;
  totalCount: number;
  suggestDpiTune: boolean;
  allOk: boolean;
}

export function evaluateProfileAutoDiag(input: {
  subResult: SubTestResult | null;
  nodeResults: GcoreNodeTestResult[];
  nodes: Array<[string, string]>;
  tlsFragment?: TlsFragmentMode;
  locale: AppLocale;
}): AutoDiagSummary {
  const en = input.locale === 'en';
  const rows: AutoDiagRow[] = [];

  // 1. Gcore CDN & blocks check
  const sub = input.subResult;
  let cdnOk = false;
  if (sub?.ok) {
    cdnOk = true;
    rows.push({
      id: 'cdn',
      level: 'ok',
      title: en ? 'Gcore CDN & blocks' : 'Gcore CDN и блокировки',
      detail: en
        ? `No blocks detected (HTTP ${sub.status ?? 200}${sub.latencyMs ? ` · ${sub.latencyMs} ms` : ''})`
        : `Блокировок нет (HTTP ${sub.status ?? 200}${sub.latencyMs ? ` · ${sub.latencyMs} мс` : ''})`,
    });
  } else if (sub?.status === 403) {
    rows.push({
      id: 'cdn',
      level: 'fail',
      title: en ? 'Gcore CDN & blocks' : 'Gcore CDN и блокировки',
      detail: en
        ? 'HTTP 403 — disable WAAP in Gcore CDN settings.'
        : 'HTTP 403 — отключите WAAP в настройках Gcore CDN.',
    });
  } else if (sub?.status === 502 || sub?.status === 503) {
    rows.push({
      id: 'cdn',
      level: 'fail',
      title: en ? 'Gcore CDN & blocks' : 'Gcore CDN и блокировки',
      detail: en
        ? `HTTP ${sub.status} — check Origin HTTPS and Host header in Gcore.`
        : `HTTP ${sub.status} — проверьте Origin HTTPS и Change Host header в Gcore.`,
    });
  } else {
    rows.push({
      id: 'cdn',
      level: 'warn',
      title: en ? 'Gcore CDN & blocks' : 'Gcore CDN и блокировки',
      detail:
        sub?.error ||
        (en ? 'Gcore domain did not respond directly.' : 'Домен Gcore не ответил напрямую.'),
    });
  }

  // 2. Lowest ping node
  const totalCount = input.nodeResults.length;
  const alive = input.nodeResults
    .filter((r) => r.ok && typeof r.latencyMs === 'number')
    .sort((a, b) => (a.latencyMs ?? 99999) - (b.latencyMs ?? 99999));
  const aliveCount = alive.length;
  let bestNode: AutoDiagSummary['bestNode'];

  if (alive.length > 0) {
    const top = alive[0];
    const idx = input.nodes.findIndex(([ip]) => ip === top.ip);
    const name = top.name || input.nodes[idx]?.[1] || top.ip;
    bestNode = {
      ip: top.ip,
      name,
      latencyMs: top.latencyMs ?? 0,
      tag: idx >= 0 ? `node-${idx + 1}` : undefined,
    };
    rows.push({
      id: 'ping',
      level: (top.latencyMs ?? 0) <= 220 ? 'ok' : 'warn',
      title: en ? 'Fastest server' : 'Самый быстрый сервер',
      detail: en
        ? `${name} · ${top.latencyMs} ms (${aliveCount}/${totalCount} reachable)`
        : `${name} · ${top.latencyMs} мс (доступно ${aliveCount}/${totalCount})`,
    });
  } else {
    rows.push({
      id: 'ping',
      level: 'fail',
      title: en ? 'Fastest server' : 'Самый быстрый сервер',
      detail: en
        ? `0/${totalCount} servers responded — ISP may be blocking Gcore IPs.`
        : `0/${totalCount} серверов ответили — провайдер может блокировать IP Gcore.`,
    });
  }

  // 3. DPI & TLS resilience heuristic
  const fragMode = input.tlsFragment ?? 'record';
  const ratio = totalCount > 0 ? aliveCount / totalCount : 0;
  let suggestDpiTune = false;

  if (aliveCount === 0) {
    suggestDpiTune = true;
    rows.push({
      id: 'dpi',
      level: 'fail',
      title: en ? 'DPI & TLS filtering' : 'DPI и фильтрация TLS',
      detail: en
        ? 'Strong signs of ISP DPI/TLS blocking. Run DPI auto-tune or scan Clean IPs.'
        : 'Признаки жёсткой DPI/TLS-блокировки. Запустите автоподбор DPI или Clean IP.',
    });
  } else if (ratio < 0.4 || !cdnOk) {
    suggestDpiTune = true;
    rows.push({
      id: 'dpi',
      level: 'warn',
      title: en ? 'DPI & TLS filtering' : 'DPI и фильтрация TLS',
      detail: en
        ? `Partial filtering detected (${aliveCount}/${totalCount} nodes). DPI bypass: ${fragMode}.`
        : `Частичная фильтрация (${aliveCount}/${totalCount} узлов). DPI-обход: ${fragMode}.`,
    });
  } else if (fragMode === 'off') {
    suggestDpiTune = true;
    rows.push({
      id: 'dpi',
      level: 'warn',
      title: en ? 'DPI & TLS filtering' : 'DPI и фильтрация TLS',
      detail: en
        ? 'TLS is clean now, but TLS Fragment is off (enable "record" for ISP DPI protection).'
        : 'TLS проходит чисто, но TLS Fragment выключен (рекомендуется «record» от DPI).',
    });
  } else {
    rows.push({
      id: 'dpi',
      level: 'ok',
      title: en ? 'DPI & TLS filtering' : 'DPI и фильтрация TLS',
      detail: en
        ? `TLS handshake clean · DPI bypass active (${fragMode}).`
        : `TLS проходит чисто · защита от DPI активна (${fragMode}).`,
    });
  }

  return {
    rows,
    bestNode,
    aliveCount,
    totalCount,
    suggestDpiTune,
    allOk: rows.every((r) => r.level === 'ok'),
  };
}
