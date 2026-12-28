import { Activity, CirclePower, Layers, MonitorSmartphone, Settings, Stethoscope } from 'lucide-react';
import { useI18n } from '../lib/i18nContext';

export type FinalTab = 'main' | 'all' | 'devices' | 'tools' | 'connections' | 'settings';

export function DashboardHeader({ tab, busy, onSelect }: {
  tab: FinalTab;
  busy: boolean;
  onSelect: (tab: FinalTab) => void;
}) {
  const { tr } = useI18n();
  const destinations = [
    ['main', tr.navHome, CirclePower], ['all', tr.navProfiles, Layers],
    ['devices', tr.navDevices, MonitorSmartphone], ['tools', tr.navTools, Stethoscope],
    ['connections', tr.navConnections, Activity], ['settings', tr.navPrefs, Settings],
  ] as const;
  return <nav className="dashboard-menu" aria-label={tr.dashTitle}>
    {destinations.map(([id, label, Icon]) => <button key={id} type="button" disabled={busy}
      aria-current={tab === id ? 'page' : undefined} onClick={() => onSelect(id)}>
      <Icon aria-hidden="true" size={17} />{label}
    </button>)}
  </nav>;
}
