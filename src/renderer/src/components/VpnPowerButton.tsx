import { Starfield } from './Starfield';
import { useI18n } from '../lib/i18nContext';
import { Clock3, Power } from 'lucide-react';
import { useEffect, useState } from 'react';
import './VpnPowerButton.css';

export type VpnOrbState = 'disconnected' | 'connecting' | 'reconnecting' | 'checking' | 'unavailable' | 'connected';

export interface VpnPowerButtonProps {
  state: VpnOrbState;
  sessionStartedAt?: number;
  ariaLabel: string;
  statusTitle: string;
  buttonText: string;
  connected: boolean;
  kickerLabel?: string;
  rates: React.ReactNode;
  location: React.ReactNode;
  children: React.ReactNode;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function VpnPowerButton({
  state,
  sessionStartedAt,
  ariaLabel,
  statusTitle,
  buttonText,
  connected,
  kickerLabel,
  rates,
  location,
  children,
  busy = false,
  disabled = false,
  onClick,
}: VpnPowerButtonProps) {
  const { locale } = useI18n();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!connected) {
      setElapsedSec(0);
      return;
    }
    const startedAt = sessionStartedAt ?? Date.now();
    setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [connected, sessionStartedAt]);

  const pending = state === 'connecting' || state === 'reconnecting' || busy;
  return (
    <div className="vpn-orb-wrapper" data-state={state} data-live={state === 'connected' && !busy} data-pending={pending}>
      <Starfield />
      <div className="vpn-orb-caption">
        <div className="connection-kicker">
          {location}
          <span className="connection-default">{kickerLabel || (locale === 'en' ? 'VPN connection' : 'VPN-соединение')}</span>
        </div>
        <span className="connection-state" role="status">{statusTitle}</span>
        <div className="connection-readings">{children}</div>
      </div>
      <div className="power-bezel">
        <button type="button" className="vpn-orb-btn" data-state={state}
          aria-label={ariaLabel} title={buttonText} aria-busy={pending}
          disabled={disabled} onClick={onClick}>
          <Power strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <div className="connection-metrics">
        {rates}
        <div className="session-metric">
          <span className="metric-label"><Clock3 size={13} aria-hidden="true" />{locale === 'en' ? 'Session' : 'Сеанс'}</span>
          <time className="session-time">{formatElapsed(connected ? elapsedSec : 0)}</time>
        </div>
      </div>
    </div>
  );
}
