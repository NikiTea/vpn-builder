import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { DpiAutoTuneResult } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';

interface DpiAutoTuneCardProps {
  ready: boolean;
  busy: boolean;
}

export function DpiAutoTuneCard({ ready, busy }: DpiAutoTuneCardProps) {
  const { locale } = useI18n();
  const en = locale === 'en';
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DpiAutoTuneResult | null>(null);

  const handleRun = async () => {
    if (running || busy || !ready) return;
    setRunning(true);
    setResult(null);
    try {
      const res = await window.vpnApi.autoTuneDpi();
      setResult(res);
      if (res.ok && res.applied) {
        toast.success(
          en
            ? `Working DPI mode found: ${res.applied.tlsFragment} / ${res.applied.utlsFingerprint}`
            : `Найден рабочий режим DPI: ${res.applied.tlsFragment} / ${res.applied.utlsFingerprint}`
        );
      } else if (res.error) {
        toast.error(res.error);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setResult({ ok: false, testedCount: 0, attempts: [], error: msg });
      toast.error(msg);
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="ds-card" aria-labelledby="dpi-autotune-title">
      <div className="ds-card-header">
        <div>
          <h2 id="dpi-autotune-title" className="ds-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={15} aria-hidden="true" />
            {en ? 'Auto-tune DPI bypass mode' : 'Подобрать рабочий режим (DPI)'}
          </h2>
          <p className="ds-subtitle">
            {en
              ? 'Tests TLS Fragment, uTLS fingerprint and TLS 1.3 combinations with a real 1 MB transfer check and saves the first working setup.'
              : 'Поочерёдно проверяет комбинации TLS Fragment, uTLS и TLS 1.3 реальным тестом 1 МБ и сохраняет первый стабильный режим.'}
          </p>
        </div>
        <button
          type="button"
          className="ds-btn ds-btn-primary"
          disabled={!ready || busy || running}
          aria-busy={running}
          onClick={() => void handleRun()}
        >
          <Sparkles size={14} aria-hidden="true" />
          {running
            ? en ? 'Testing modes…' : 'Подбираем режим…'
            : en ? 'Find working mode' : 'Подобрать режим'}
        </button>
      </div>

      {result && (
        <div style={{ marginTop: 10 }}>
          {result.ok && result.applied ? (
            <div className="alert ok" role="status">
              {en
                ? `Applied: TLS Fragment=${result.applied.tlsFragment}, uTLS=${result.applied.utlsFingerprint}, TLS 1.3=${result.applied.strictTls13 ? 'strict' : 'auto'}${result.latencyMs ? ` (${result.latencyMs} ms)` : ''}`
                : `Применено: TLS Fragment=${result.applied.tlsFragment}, uTLS=${result.applied.utlsFingerprint}, TLS 1.3=${result.applied.strictTls13 ? 'строгий' : 'авто'}${result.latencyMs ? ` (${result.latencyMs} мс)` : ''}`}
            </div>
          ) : (
            <div className="alert err" role="alert">
              {result.error || (en ? 'No working mode found.' : 'Рабочий режим не найден.')}
            </div>
          )}
          {result.attempts.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid', gap: 4, fontSize: 12 }}>
              {result.attempts.map((a, idx) => (
                <li key={idx} className="muted">
                  <span>{a.ok ? '✓' : '✕'} </span>
                  <strong>{a.label}</strong>
                  {a.latencyMs ? ` · ${a.latencyMs} ${en ? 'ms' : 'мс'}` : ''}
                  {a.error ? ` — ${a.error}` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
