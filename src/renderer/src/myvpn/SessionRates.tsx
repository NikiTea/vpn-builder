import { memo, useEffect, useId, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { TrafficStats } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';

const HISTORY = 24;
type Sample = Pick<TrafficStats, 'downBps' | 'upBps'>;

function chartPath(values: number[]) {
  // Keep the most recent sample on the right, with no synthetic history.
  const peak = Math.max(1, ...values);
  const x = (index: number) => 2 + 4 * (HISTORY - values.length + index);
  const y = (value: number) => 25 - 22 * value / peak;
  const first = x(0) + ' ' + y(values[0]);
  // Collapsed segments keep the SVG commands interpolable as the buffer fills.
  let d = 'M' + first + (' C' + first + ' ' + first + ' ' + first).repeat(HISTORY - values.length);
  for (let i = 1; i < values.length; i++) {
    const mid = x(i) - 2;
    d += ' C' + mid + ' ' + y(values[i - 1]) + ' ' + mid + ' ' + y(values[i]) + ' ' + x(i) + ' ' + y(values[i]);
  }
  return { d, start: x(0), end: y(values[values.length - 1]) };
}

function RateChart({ samples, field, active }: { active: boolean; samples: Sample[]; field: keyof Sample }) {
  const { locale } = useI18n();
  const id = useId();
  const down = field === 'downBps';
  const Icon = down ? ArrowDown : ArrowUp;
  const label = locale === 'en' ? (down ? 'Download' : 'Upload') : (down ? 'Загрузка' : 'Отдача');
  const data = samples.map(sample => Number.isFinite(sample[field]) ? Math.max(0, sample[field]) : 0);
  const graph = data.length ? chartPath(data) : null;
  const mbps = data.length ? data[data.length - 1] * 8 / 1_000_000 : null;
  return (
    <div className={down ? 'rate-chart down' : 'rate-chart up'} title={label}>
      <span className="metric-label"><Icon size={14} aria-hidden="true" />{label}</span>
      {graph && <svg className="rate-plot" viewBox="0 0 96 28" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={id} x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".25" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d="M2 25H94" stroke="currentColor" strokeDasharray="1 3" opacity=".3" />
        <path d={graph.d + ' V28 H' + graph.start + ' Z'} fill={'url(#' + id + ')'} />
        <path className="rate-line" d={graph.d} fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="94" cy={graph.end} r="1.8" fill="currentColor" />
      </svg>}
      <span className="rate-value">
        {!active ? '0' : mbps == null ? '—' : mbps > 0 && mbps < 0.1 ? '<0.1' : mbps.toFixed(1)}
        <span className="rate-unit">{locale === 'en' ? 'Mbps' : 'Мбит/с'}</span>
      </span>
    </div>
  );
}

// Keyed by session ID, so a new connection starts with an empty buffer.
export const SessionRates = memo(function SessionRates({ active, externalTraffic }: { active: boolean; externalTraffic?: TrafficStats | null }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    if (!active) return;
    const append = (sample: Sample) => {
      setSamples(previous => [...previous.slice(1 - HISTORY), sample]);
    };
    if (externalTraffic) {
      append(externalTraffic);
      return;
    }
    if (typeof window !== 'undefined') return window.vpnApi?.onTraffic?.(append);
  }, [active, externalTraffic]);
  return (
    <div className="home-rates">
      <RateChart active={active} samples={samples} field="downBps" />
      <RateChart active={active} samples={samples} field="upBps" />
    </div>
  );
});
