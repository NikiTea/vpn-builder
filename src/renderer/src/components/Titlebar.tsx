import { Minus, Settings, X } from 'lucide-react';
import { useI18n } from '../lib/i18nContext';

export function Titlebar({ home, busy, onSettings }: { home: boolean; busy: boolean; onSettings?: () => void }) {
  const { tr, locale } = useI18n();
  const minimize = locale === 'en' ? 'Minimize' : 'Свернуть';
  return (
    <header className="window-bar tw:flex tw:items-center tw:shrink-0">
      <svg viewBox="0 0 28 28" width="25" height="25" fill="none" stroke="currentColor" strokeWidth="2.8" aria-hidden="true">
        <rect x="1.5" y="1.5" width="25" height="25" rx="8" />
        <path d="M8.5 8.5 13 19a1.1 1.1 0 0 0 2 0l4.5-10.5M14 8v3" strokeLinecap="round" />
      </svg>
      <h1 className="tw:grow">{home ? tr.dashTitle : 'VPN Builder'}</h1>
      {onSettings && <button type="button" className="home-settings-btn" aria-label={tr.allSettingsBtn}
        disabled={busy} title={tr.allSettingsBtn} onClick={onSettings}>
        <Settings aria-hidden="true" /><span className="sr-only">{tr.allSettingsBtn}</span>
      </button>}
      <button type="button" aria-label={minimize} title={minimize} onClick={() => void window.vpnApi?.windowControl?.('minimize')}>
        <Minus aria-hidden="true" />
      </button>
      <button type="button" className="window-close" aria-label={tr.close} title={tr.close} onClick={() => void window.vpnApi?.windowControl?.('close')}>
        <X aria-hidden="true" />
      </button>
    </header>
  );
}
