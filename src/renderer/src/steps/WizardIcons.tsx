import type { I18nStrings } from '../lib/i18n';

const PATHS = {
  check: 'M5 12l5 5L20 7',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  external: 'M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  user: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M19 7v6m-3-3h6',
  key: 'M9 11a6.5 6.5 0 1 1 4 4l-2 2H8v3H3v-3l6-6ZM17 7h.01',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  log: 'M4 5l7 7-7 7m9-1h7',
  settings: 'M4 7h4m4 0h8M4 17h8m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m4 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  close: 'M6 6l12 12M6 18 18 6',
};

export type WizardIconName = keyof typeof PATHS;

export function WizardIcon({ name }: { name: WizardIconName }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function WizardCardTop({
  eyebrow,
}: {
  eyebrow: string;
  tr?: I18nStrings;
  onRequestClearCookies?: () => void;
  bootstrapRunning?: boolean;
  onOpenProxyDialog?: () => void;
}) {
  return (
    <div className="wizard-card-top">
      <div className="eyebrow">{eyebrow}</div>
    </div>
  );
}
