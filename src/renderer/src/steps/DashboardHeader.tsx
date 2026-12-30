import { useI18n } from '../lib/i18nContext';

export type FinalTab = 'main' | 'all' | 'devices' | 'tools' | 'settings';

interface NavIconProps {
  size?: number;
  strokeWidth?: number;
  'aria-hidden'?: boolean | 'true' | 'false';
}

/*
 * Open-source navigation icons (MIT licence) sourced via 21st.dev:
 * - home-07: Hugeicons (https://21st.dev/community/icons?icon=22c54570-645e-4afe-b1d6-b67fd691ba5f)
 * - users: AnimateIcons / Lucide, author Avijit Dey (https://21st.dev/community/icons?icon=46ec1c08-fb79-491f-a43b-7e4432b243a6)
 * - computer-phone-sync: Hugeicons (https://21st.dev/community/icons?icon=a44015fb-ead8-41b3-8dfd-646f16e3f825)
 * - settings-0-1: AnimateIcons / Hugeicons, author Avijit Dey (https://21st.dev/community/icons?icon=42fb2eff-a0f7-445f-b4d3-1175149d6faa)
 */

function HomeNavIcon({ size = 16, strokeWidth = 1.75, 'aria-hidden': ariaHidden = true }: NavIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
    >
      <path d="m12.892 2.81l8.596 6.785A1.347 1.347 0 0 1 20.653 12H20v3.5c0 2.828 0 4.243-.879 5.121c-.878.879-2.293.879-5.121.879h-4c-2.828 0-4.243 0-5.121-.879C4 19.743 4 18.328 4 15.5V12h-.653a1.347 1.347 0 0 1-.835-2.405l8.596-6.785a1.44 1.44 0 0 1 1.784 0" />
      <path d="M14.5 21.5V17c0-.935 0-1.402-.201-1.75a1.5 1.5 0 0 0-.549-.549c-.348-.201-.815-.201-1.75-.201s-1.402 0-1.75.201a1.5 1.5 0 0 0-.549.549c-.201.348-.201.815-.201 1.75v4.5" />
    </svg>
  );
}

function ProfilesNavIcon({ size = 16, strokeWidth = 1.75, 'aria-hidden': ariaHidden = true }: NavIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
    >
      <path d="M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-17.87a4 4 0 0 1 0 7.75M21 21v-2a4 4 0 0 0-3-3.85" />
    </svg>
  );
}

function DevicesNavIcon({ size = 16, strokeWidth = 1.75, 'aria-hidden': ariaHidden = true }: NavIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
    >
      <path d="M12 17H8c-2.828 0-4.243 0-5.121-.879C2 15.243 2 13.828 2 11V9c0-2.828 0-4.243.879-5.121C3.757 3 5.172 3 8 3h8c2.828 0 4.243 0 5.121.879c.826.825.876 2.123.879 4.621" />
      <path d="M16 14v4c0 1.414 0 2.121.44 2.56c.439.44 1.146.44 2.56.44s2.121 0 2.56-.44c.44-.439.44-1.146.44-2.56v-4c0-1.414 0-2.121-.44-2.56C21.122 11 20.415 11 19 11s-2.121 0-2.56.44C16 11.878 16 12.585 16 14m-6 7H8m2 0a1.5 1.5 0 0 0 1.5-1.5V17h.5m-2 4h2.5v-4H12m0 0v4" />
    </svg>
  );
}

function SettingsNavIcon({ size = 16, strokeWidth = 1.75, 'aria-hidden': ariaHidden = true }: NavIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
    >
      <path d="M12 9c1.66 0 3 1.34 3 3c0 1.66 -1.34 3 -3 3c-1.66 0 -3 -1.34 -3 -3c0 -1.66 1.34 -3 3 -3Z" />
      <path d="M15.24 6.37c0.41 0.23 0.8 0.51 1.14 0.83c0 0 2.62 -1.08 2.63 -1.06c0 0 1.56 2.7 1.56 2.7c0.01 0.03 -2.22 1.75 -2.22 1.75c0.1 0.45 0.15 0.93 0.15 1.41" />
      <path d="M18.5 11.99c0.01 0.47 -0.04 0.95 -0.15 1.4c0 0 2.25 1.73 2.23 1.75c0 0 -1.56 2.7 -1.56 2.7c-0.02 0.02 -2.63 -1.05 -2.63 -1.05c-0.34 0.31 -0.73 0.59 -1.15 0.83" />
      <path d="M15.26 17.62c-0.4 0.24 -0.84 0.44 -1.29 0.57c0 0 -0.37 2.81 -0.4 2.81c0 0 -3.12 0 -3.12 0c-0.03 -0.01 -0.41 -2.8 -0.41 -2.8c-0.44 -0.14 -0.88 -0.34 -1.3 -0.58" />
      <path d="M8.76 17.63c-0.41 -0.23 -0.8 -0.51 -1.14 -0.83c0 0 -2.62 1.08 -2.63 1.06c0 0 -1.56 -2.7 -1.56 -2.7c-0.01 -0.03 2.22 -1.75 2.22 -1.75c-0.1 -0.45 -0.15 -0.93 -0.15 -1.41" />
      <path d="M5.5 12.01c-0.01 -0.47 0.04 -0.95 0.15 -1.4c0 0 -2.25 -1.73 -2.23 -1.75c0 0 1.56 -2.7 1.56 -2.7c0.02 -0.02 2.63 1.05 2.63 1.05c0.34 -0.31 0.73 -0.59 1.15 -0.83" />
      <path d="M8.74 6.38c0.4 -0.24 0.84 -0.44 1.29 -0.57c0 0 0.37 -2.81 0.4 -2.81c0 0 3.12 0 3.12 0c0.03 0.01 0.41 2.8 0.41 2.8c0.44 0.14 0.88 0.34 1.3 0.58" />
    </svg>
  );
}

export function DashboardNav({ tab, busy, onSelect }: {
  tab: FinalTab;
  busy: boolean;
  onSelect: (tab: FinalTab) => void;
}) {
  const { tr, locale } = useI18n();
  const destinations = [
    ['main', tr.navHome, HomeNavIcon],
    ['all', tr.navProfiles, ProfilesNavIcon],
    ['devices', tr.navDevices, DevicesNavIcon],
    ['settings', locale === 'en' ? 'Settings' : 'Настройки', SettingsNavIcon],
  ] as const;
  return <nav className="home-nav" aria-label={tr.dashTitle}>
    {destinations.map(([id, label, Icon]) => <button key={id} type="button" disabled={busy}
      className="ds-btn ds-btn-ghost" aria-current={tab === id || (id === 'settings' && tab === 'tools') ? 'page' : undefined}
      onClick={() => onSelect(id)}>
      <Icon strokeWidth={1.75} aria-hidden="true" size={16} />{label}
    </button>)}
  </nav>;
}
