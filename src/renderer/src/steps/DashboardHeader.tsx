import { CirclePower, Ellipsis, Layers, MonitorSmartphone } from 'lucide-react';
import { useI18n } from '../lib/i18nContext';

export type FinalTab = 'main' | 'all' | 'devices' | 'tools' | 'settings';

export function DashboardNav({ tab, busy, onSelect }: {
  tab: FinalTab;
  busy: boolean;
  onSelect: (tab: FinalTab) => void;
}) {
  const { tr } = useI18n();
  const destinations = [
    ['main', tr.navHome, CirclePower], ['all', tr.navProfiles, Layers],
    ['devices', tr.navDevices, MonitorSmartphone], ['tools', tr.navMore, Ellipsis],
  ] as const;
  return <nav className="home-nav" aria-label={tr.dashTitle}>
    {destinations.map(([id, label, Icon]) => <button key={id} type="button" disabled={busy}
      className="ds-btn ds-btn-ghost" aria-current={tab === id ? 'page' : undefined}
      onClick={() => onSelect(id)}>
      <Icon aria-hidden="true" size={17} />{label}
    </button>)}
  </nav>;
}
