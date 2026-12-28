import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import type { ProxyStatus, VpnSession } from '../../shared/types';
import type { I18nStrings } from './lib/i18n';
import { useI18n } from './lib/i18nContext';
import { formatRate } from './MyVpn';

type Row = VpnSession & { rate?: number };

function describe(row: Row, tr: I18nStrings) {
  const direct = row.chain.includes('direct');
  const node = row.chain.find((item) => /^(node-\d+|p\d+-n\d+)$/.test(item));
  const route = direct
    ? tr.connsRouteDirect
    : node || row.chain.includes('proxy') || row.chain.includes('chain')
      ? tr.connsRouteVpn
      : tr.connsRouteUnknown;
  const rule = row.rule.split(' => ')[0];
  const reason = rule.includes('ip_is_private')
    ? tr.connsReasonLocal
    : rule.includes('process_')
      ? tr.connsReasonApp
      : rule.includes('domain_suffix')
        ? tr.connsReasonSite
        : rule.includes('geoip-ru')
          ? tr.connsReasonGeoRu
          : rule;
  return { route, node, reason };
}

export function Connections({ status, onEdit }: { status: ProxyStatus | null; onEdit: (host: string) => void }) {
  const { tr } = useI18n();
  const trRef = useRef(tr);
  trRef.current = tr;
  const sessionId = status?.myVpnRunning && !status.reconnecting ? status.sessionId : undefined;
  const [rows, setRows] = useState<Row[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [closing, setClosing] = useState('');
  const refresh = useRef<(id?: string) => void>(() => {});

  useEffect(() => {
    if (sessionId === undefined) {
      setRows(undefined);
      setClosing('');
      setError('');
      return;
    }
    let disposed = false;
    let timer: number;
    let pending = false;
    let previous = new Map<string, number>();
    let queuedClose: string | undefined;
    let last = 0;
    async function poll(closeId?: string) {
      if (disposed || document.hidden || sessionId === undefined) return;
      if (pending) {
        if (closeId) {
          queuedClose = closeId;
          setClosing(closeId);
        }
        return;
      }
      clearTimeout(timer);
      pending = true;
      if (closeId) setClosing(closeId);
      try {
        if (closeId) {
          const result = await window.vpnApi.connections(sessionId, closeId);
          if (disposed) return;
          if (result.error) throw new Error(result.error);
        }
        const result = await window.vpnApi.connections(sessionId);
        if (disposed) return;
        if (!result.connections) throw new Error(result.error);
        const now = performance.now();
        const next = new Map<string, number>();
        const snapshot = result.connections.map((row) => {
          const total = row.upload + row.download;
          next.set(row.id, total);
          const old = previous.get(row.id);
          const rate =
            old !== undefined && now > last ? (Math.max(0, total - old) * 1000) / (now - last) : undefined;
          return { ...row, rate };
        });
        setRows(snapshot);
        previous = next;
        last = now;
        setError('');
      } catch {
        if (!disposed) setError(closeId ? trRef.current.connsCloseErr : trRef.current.connsRefreshErr);
      } finally {
        pending = false;
        if (!disposed) {
          setClosing('');
          if (queuedClose) {
            const id = queuedClose;
            queuedClose = undefined;
            void poll(id);
          } else timer = window.setTimeout(poll, 2000);
        }
      }
    }
    refresh.current = poll;
    const visible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', visible);
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [sessionId]);

  if (sessionId === undefined) {
    return (
      <section className="card">
        <h2>{tr.navConnections}</h2>
        <p>{tr.connsStartVpnHint}</p>
      </section>
    );
  }
  const matches = rows?.filter((row) =>
    [row.application, row.host, row.destination, ...row.chain].some((field) =>
      field.toLowerCase().includes(query.trim().toLowerCase())
    )
  );
  return (
    <section className="card connections" aria-labelledby="connections-title">
      <div className="row-wrap">
        <h2 id="connections-title">
          {tr.navConnections}
          {rows && ` · ${rows.length}`}
        </h2>
        <button className="ds-btn" disabled={!!closing} onClick={() => refresh.current()}>
          <RefreshCw size={15} aria-hidden />
          {tr.allVpnRefresh}
        </button>
      </div>
      <input
        type="search"
        className="ds-input"
        aria-label={tr.connsSearchAria}
        placeholder={tr.connsSearchPlaceholder}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && (
        <p role="alert" className="warn">
          {error}
        </p>
      )}
      {!rows && !error && <div className="connection-loading" role="status" aria-label={tr.connsLoadingAria} />}
      {matches?.length === 0 && (
        <p className="muted">{rows?.length ? tr.connsNoMatches : tr.connsEmptyHint}</p>
      )}
      {matches?.map((row) => {
        const { route, node, reason } = describe(row, tr);
        return (
          <article className="connection-row" key={row.id}>
            <div>
              <strong>{row.application || tr.connsUnknownProcess}</strong>
              <div className="muted">
                {row.host || row.destination} · {row.network.toUpperCase()}
              </div>
              {row.host && row.destination && <div className="muted">{row.destination}</div>}
            </div>
            <div>
              {route}
              {node && ` · ${node}`}
              <div className="muted">{reason || tr.connsReasonDefault}</div>
              {row.host && (
                <button className="ds-btn ds-btn-ghost" onClick={() => onEdit(row.host)}>
                  {tr.connsEditRuleBtn}
                </button>
              )}
            </div>
            <span>{row.rate === undefined ? '—' : formatRate(row.rate, tr)}</span>
            <button
              className="ds-btn"
              disabled={!!closing}
              aria-label={`${tr.connsCloseAriaPrefix}${row.host || row.destination}`}
              onClick={() => refresh.current(row.id)}
            >
              <X size={15} aria-hidden />
              {tr.close}
            </button>
          </article>
        );
      })}
    </section>
  );
}
