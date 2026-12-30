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
 * - ellipsis: AnimateIcons / Lucide, author Avijit Dey (https://21st.dev/community/icons?icon=06940421-ab82-46e2-8cd7-e8b59fa63a0f)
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

function MoreNavIcon({ size = 16, strokeWidth = 1.75, 'aria-hidden': ariaHidden = true }: NavIconProps) {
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
      <path d="M8.625 12C8.625 12.2071 8.45711 12.375 8.25 12.375C8.04289 12.375 7.875 12.2071 7.875 12C7.875 11.7929 8.04289 11.625 8.25 11.625C8.45711 11.625 8.625 11.7929 8.625 12ZM8.625 12H8.25" />
      <path d="M12.375 12C12.375 12.2071 12.2071 12.375 12 12.375C11.7929 12.375 11.625 12.2071 11.625 12C11.625 11.7929 11.7929 11.625 12 11.625C12.2071 11.625 12.375 11.7929 12.375 12ZM12.375 12H12" />
      <path d="M16.125 12C16.125 12.2071 15.9571 12.375 15.75 12.375C15.5429 12.375 15.375 12.2071 15.375 12C15.375 11.7929 15.5429 11.625 15.75 11.625C15.9571 11.625 16.125 11.7929 16.125 12ZM16.125 12H15.75" />
      <path d="M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12Z" />
    </svg>
  );
}

export function DashboardNav({ tab, busy, onSelect }: {
  tab: FinalTab;
  busy: boolean;
  onSelect: (tab: FinalTab) => void;
}) {
  const { tr } = useI18n();
  const destinations = [
    ['main', tr.navHome, HomeNavIcon], ['all', tr.navProfiles, ProfilesNavIcon],
    ['devices', tr.navDevices, DevicesNavIcon], ['tools', tr.navMore, MoreNavIcon],
  ] as const;
  return <nav className="home-nav" aria-label={tr.dashTitle}>
    {destinations.map(([id, label, Icon]) => <button key={id} type="button" disabled={busy}
      className="ds-btn ds-btn-ghost" aria-current={tab === id ? 'page' : undefined}
      onClick={() => onSelect(id)}>
      <Icon strokeWidth={1.75} aria-hidden="true" size={16} />{label}
    </button>)}
  </nav>;
}
