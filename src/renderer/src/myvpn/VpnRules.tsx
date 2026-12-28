import { RefreshCw } from 'lucide-react';
import type { ProxyStatus } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';

export function VpnRules({
  status,
  busy,
  onRetry,
}: {
  status: ProxyStatus;
  busy: boolean;
  onRetry: () => void;
}) {
  const { tr } = useI18n();
  const { rules } = status;
  if (!rules || !status.myVpnRunning || status.reconnecting) return null;
  const labels = { off: tr.rulesOff, active: tr.rulesActive, unavailable: tr.rulesUnavailable };
  const failed = rules.ads === 'unavailable' || rules.geoIp === 'unavailable';
  return (
    <section className="card vpn-rules" aria-label={tr.rulesTitle}>
      <div className="row-wrap">
        <h2>{tr.rulesTitle}</h2>
        {failed && (
          <button className="ds-btn" disabled={busy} onClick={onRetry}>
            <RefreshCw size={15} aria-hidden />
            {tr.rulesRetryBtn}
          </button>
        )}
      </div>
      <div className="row-wrap" role="status">
        <span className={rules.ads === 'unavailable' ? 'warn' : ''}>
          {tr.rulesAdBlock}
          {labels[rules.ads]}
        </span>
        <span className={rules.geoIp === 'unavailable' ? 'warn' : ''}>
          {tr.rulesGeoIpRu}
          {labels[rules.geoIp]}
        </span>
      </div>
      {failed && (
        <p className="muted">
          {tr.rulesFailPrefix}
          {status.killSwitchActive ? tr.rulesFailKillSwitchSuffix : ''}.
        </p>
      )}
    </section>
  );
}
