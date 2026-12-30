import { Activity } from 'lucide-react';
import type { NodeHealthStatus, NodeStabilityEvent } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';

interface StabilityHistoryCardProps {
  health?: NodeHealthStatus;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatEventLabel(ev: NodeStabilityEvent, en: boolean): string {
  if (ev.kind === 'switch') {
    const why = ev.reason.includes('16KB')
      ? en ? '16 KB DPI stall' : '16 КБ DPI-обрыв'
      : en ? 'node timeout' : 'таймаут узла';
    return en
      ? `Switched ${ev.fromTag ?? '?'} → ${ev.toTag ?? '?'} (${why})`
      : `Переключение ${ev.fromTag ?? '?'} → ${ev.toTag ?? '?'} (${why})`;
  }
  if (ev.kind === 'stall') {
    return en
      ? `16 KB DPI stall on ${ev.fromTag ?? 'active node'} — cooldown 15 min`
      : `16 КБ DPI-обрыв на ${ev.fromTag ?? 'активном узле'} — карантин 15 мин`;
  }
  if (ev.kind === 'recover') {
    return en
      ? `Recovered primary node ${ev.toTag ?? ''}`
      : `Возврат на основной узел ${ev.toTag ?? ''}`;
  }
  return en
    ? `All checked nodes unavailable (${ev.fromTag ?? 'pool'})`
    : `Проверенные узлы недоступны (${ev.fromTag ?? 'пул'})`;
}

export function StabilityHistoryCard({ health }: StabilityHistoryCardProps) {
  const { locale } = useI18n();
  const en = locale === 'en';
  const history = health?.history ?? [];
  const events = health?.events ?? [];

  if (history.length === 0 && events.length === 0) return null;

  const okDelays = history.map((p) => p.latencyMs).filter((v): v is number => typeof v === 'number' && v > 0);
  const avgMs = okDelays.length > 0 ? Math.round(okDelays.reduce((a, b) => a + b, 0) / okDelays.length) : null;
  const maxMs = okDelays.length > 0 ? Math.max(...okDelays, 100) : 500;
  const failCount = history.filter((p) => p.latencyMs === null).length;

  const width = 320;
  const height = 56;
  const pad = 6;
  const stepX = history.length > 1 ? (width - pad * 2) / (history.length - 1) : 0;

  const points = history.map((pt, idx) => {
    const x = pad + idx * stepX;
    if (pt.latencyMs === null) {
      return { x, y: height - pad, ok: false, latencyMs: null, tag: pt.tag };
    }
    const norm = Math.min(1, Math.max(0, pt.latencyMs / maxMs));
    const y = height - pad - norm * (height - pad * 2);
    return { x, y, ok: true, latencyMs: pt.latencyMs, tag: pt.tag };
  });

  const polyline = points
    .filter((p) => p.ok)
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

  return (
    <section className="ds-card" aria-labelledby="stability-history-title">
      <div className="ds-card-header">
        <div>
          <h2 id="stability-history-title" className="ds-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Activity size={15} aria-hidden="true" />
            {en ? 'Connection stability' : 'История стабильности'}
          </h2>
          <p className="ds-subtitle">
            {en
              ? `Samples: ${history.length} · Avg: ${avgMs !== null ? `${avgMs} ms` : '—'} · Drops: ${failCount}`
              : `Замеров: ${history.length} · Средний пинг: ${avgMs !== null ? `${avgMs} мс` : '—'} · Обрывов: ${failCount}`}
          </p>
        </div>
      </div>

      {history.length > 0 && (
        <div style={{ marginTop: 8, overflowX: 'auto' }}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            width="100%"
            height={height}
            role="img"
            aria-label={en ? 'Ping sparkline' : 'График пинга'}
            style={{ display: 'block', background: 'var(--bg-subtle, rgba(255,255,255,0.03))', borderRadius: 8 }}
          >
            {polyline && (
              <polyline
                fill="none"
                stroke="var(--accent, #60a5fa)"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={polyline}
              />
            )}
            {points.map((p, idx) => (
              <circle
                key={idx}
                cx={p.x}
                cy={p.y}
                r={p.ok ? 2.5 : 3.5}
                fill={p.ok ? 'var(--accent, #60a5fa)' : 'var(--err, #ef4444)'}
              >
                <title>
                  {p.ok ? `${p.tag}: ${p.latencyMs} ms` : `${p.tag}: ${en ? 'drop' : 'обрыв'}`}
                </title>
              </circle>
            ))}
          </svg>
        </div>
      )}

      {events.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'grid', gap: 4, fontSize: 12 }}>
          {events
            .slice()
            .reverse()
            .slice(0, 6)
            .map((ev, idx) => (
              <li key={`${ev.at}-${idx}`} className="muted" style={{ display: 'flex', gap: 8 }}>
                <span className="mono">{formatTime(ev.at)}</span>
                <span>{formatEventLabel(ev, en)}</span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
