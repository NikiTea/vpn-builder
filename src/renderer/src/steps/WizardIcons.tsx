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

export function CloudArt() {
  return (
    <svg className="art" viewBox="0 0 300 180" aria-hidden="true">
      <defs>
        <pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".9" fill="#7899d0" opacity=".32" />
        </pattern>
        <radialGradient id="globe">
          <stop stopColor="#35568e" stopOpacity=".65" />
          <stop offset="1" stopColor="#21385f" stopOpacity=".25" />
        </radialGradient>
      </defs>
      <path fill="url(#dots)" d="M0 0h300v180H0z" />
      <g stroke="#628cd5" strokeOpacity=".48" fill="none" transform="rotate(-19 158 90)">
        <circle cx="158" cy="90" r="73" fill="url(#globe)" />
        {[28, 52, 68].map((radius) => (
          <ellipse key={radius} cx="158" cy="90" rx={radius} ry="73" />
        ))}
        <path d="M85 90h146M158 17v146M90 64q68-18 136 0M90 116q68 18 136 0M105 40q53-17 106 0M105 140q53 17 106 0" />
        <ellipse cx="158" cy="90" rx="119" ry="34" stroke="#8eb6ff" strokeOpacity=".85" strokeDasharray="4 4" />
        {[
          [52, 105],
          [245, 67],
          [125, 25],
          [206, 144],
        ].map(([left, top]) => (
          <circle key={left} cx={left} cy={top} r="4" fill="#95bcff" stroke="#477aca" strokeWidth="5" />
        ))}
      </g>
      <rect x="119" y="53" width="78" height="74" rx="19" fill="#1b202a" stroke="#46536c" />
      <g transform="translate(126 71)">
        <path fill="#f6821f" d="M2 32q-1-10 10-11a9 9 0 0 1 14-10 16 16 0 0 1 30 6l-6 10-3 5z" />
        <path fill="#fbad41" d="M48 32l4-9q2-6 6-5 8 2 7 14z" />
        <path fill="#1b202a" d="M9 26l37-1 5-5-2 5 12 1-12 1-4 6 1-6z" />
      </g>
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
