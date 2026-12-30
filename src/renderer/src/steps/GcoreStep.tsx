import { WizardFigure } from '../components/WizardFigure';
import { useRef, useState } from 'react';
import { Cookie } from 'lucide-react';
import gcoreStartFreeImg from '../assets/guides/gcore-start-free.webp';
import gcoreCreateResourceImg from '../assets/guides/gcore-create-resource.webp';
import gcoreCreatedImg from '../assets/guides/gcore-created.webp';
import gcoreMenuWebsocketsImg from '../assets/guides/gcore-menu-websockets.webp';
import gcoreWebsocketsOnImg from '../assets/guides/gcore-websockets-on.webp';
import gcoreWaapDisableImg from '../assets/guides/gcore-waap-disable.webp';
import type { BuilderState, ProxyStatus } from '../../../shared/types';
import type { I18nStrings } from '../lib/i18n';
import { WizardCardTop, WizardIcon } from './WizardIcons';

function GcoreGuide({ tr }: { tr: I18nStrings }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(0);
  const guides: Array<[string, string, string]> = [
    [gcoreStartFreeImg, tr.guide1Title, tr.guide1Hint],
    [gcoreCreateResourceImg, tr.guide2Title, tr.guide2Hint],
    [gcoreCreatedImg, tr.guide3Title, tr.guide3Hint],
    [gcoreWaapDisableImg, tr.guide4Title, tr.guide4Hint],
    [gcoreMenuWebsocketsImg, tr.guide5Title, tr.guide5Hint],
    [gcoreWebsocketsOnImg, tr.guide6Title, tr.guide6Hint],
  ];

  return (
    <>
      <ol className="guides">
        {guides.map(([image, title, hint], index) => (
          <li key={image}>
            <div>
              <b>{title}</b>
              <p>{hint}</p>
            </div>
            <button
              className="preview"
              aria-label={`${tr.guideZoomPrefix} ${title}`}
              onClick={() => {
                setSelected(index);
                dialog.current?.showModal();
              }}
            >
              <img src={image} alt={title} />
              <WizardIcon name="external" />
            </button>
          </li>
        ))}
      </ol>
      <dialog
        ref={dialog}
        aria-label={tr.guideDialogAria}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current.close();
        }}
      >
        <div className="row">
          <b>
            {selected + 1}. {guides[selected][1]}
          </b>
          <button aria-label={tr.close} onClick={() => dialog.current?.close()}>
            <WizardIcon name="close" />
          </button>
        </div>
        <img src={guides[selected][0]} alt={guides[selected][1]} />
      </dialog>
    </>
  );
}

export interface GcoreStepProps {
  state: BuilderState | null;
  status: ProxyStatus | null;
  tr: I18nStrings;
  busy: boolean;
  copiedKey: string | null;
  gcoreToken: string;
  gcoreInput: string;
  onSetGcoreToken: (value: string) => void;
  onSetGcoreInput: (value: string) => void;
  onOpenProxyDialog: () => void;
  onRequestClearCookies: () => void;
  onOpenPage: (url: string, useProxy: boolean) => void;
  onCopy: (key: string, value: string) => void;
  onAutoSetup: () => void;
  onSaveAndRedeploy: () => void;
  onBack: () => void;
}

export function GcoreStep({
  state,
  status,
  tr,
  busy,
  copiedKey,
  gcoreToken,
  gcoreInput,
  onSetGcoreToken,
  onSetGcoreInput,
  onOpenProxyDialog,
  onRequestClearCookies,
  onOpenPage,
  onCopy,
  onAutoSetup,
  onSaveAndRedeploy,
  onBack,
}: GcoreStepProps) {
  return (
    <div className="card">
      <div className="wizard-intro">
        <WizardCardTop eyebrow={tr.step3Eyebrow} />
        <h1>{tr.step3Heading}</h1>
        <p>{tr.step3Subtitle}</p>
        <WizardFigure step={3} />
      </div>
      <div className="row-wrap" data-desktop="">
        <button onClick={() => onOpenPage('https://portal.gcore.com/accounts/settings/api-tokens', true)}>
          {tr.step3OpenTokensBtn} <WizardIcon name="external" />
        </button>
        <button onClick={() => onOpenPage('https://portal.gcore.com/cdn/resources', true)}>
          {tr.step3OpenCdnBtn} <WizardIcon name="external" />
        </button>
        <button
          type="button"
          className={`ds-btn ds-btn-ghost sm wizard-inline-proxy-btn ${status?.bootstrapRunning ? 'is-active' : ''}`}
          title={status?.bootstrapRunning ? tr.proxyBtnActiveTitle : tr.proxyBtnAria}
          onClick={onOpenProxyDialog}
        >
          {status?.bootstrapRunning && <span className="inline-status-dot" aria-hidden="true" />}
          {tr.tempProxyBtn}
        </button>
      </div>
      {state?.mainDomain && (
        <div className="kv-row">
          <span>
            {tr.step3OriginLabel} <span className="mono">{state.mainDomain}</span>
          </span>
          <button
            className="sm copy-fixed-btn"
            onClick={() => onCopy('origin-pages', state.mainDomain!)}
          >
            {copiedKey === 'origin-pages' ? tr.copied : tr.copy}
          </button>
        </div>
      )}
      <label className="field">
        {tr.step3TokenLabel}
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={tr.step3TokenPlaceholder}
          value={gcoreToken}
          disabled={busy}
          onChange={(event) => onSetGcoreToken(event.target.value)}
        />
      </label>
      <div className="row-wrap" data-desktop="">
        <button
          className="primary"
          disabled={busy || !gcoreToken.trim()}
          aria-busy={busy}
          onClick={onAutoSetup}
        >
          {busy ? tr.step3AutoSetupBusy : tr.step3AutoSetupBtn}
        </button>
      </div>
      <details>
        <summary>
          <WizardIcon name="help" />
          {tr.step3ManualSummary}
        </summary>
        <div className="inside">
          <p>
            {tr.step3ManualDescBefore}
            <span className="mono">*.gcorecdn.com</span>
            {tr.step3ManualDescAfter}
          </p>
          <GcoreGuide tr={tr} />
        </div>
      </details>
      <label className="field">
        {tr.step3DomainLabel}
        <input
          type="text"
          placeholder="myname.gcorecdn.com"
          value={gcoreInput}
          disabled={busy}
          onChange={(event) => onSetGcoreInput(event.target.value)}
        />
      </label>
      <p>{tr.step3SaveNote}</p>
      <div className="row-wrap wizard-gcore-actions">
        <button disabled={busy} onClick={onBack}>
          {tr.back}
        </button>
        <button
          data-desktop=""
          className={gcoreInput.trim() ? 'primary' : ''}
          disabled={busy || !gcoreInput.trim()}
          aria-busy={busy}
          onClick={onSaveAndRedeploy}
        >
          {busy ? tr.step3Saving : tr.step3SaveFinish}
        </button>
        <button
          type="button"
          className="ds-btn wizard-cookie-btn"
          disabled={busy}
          title={tr.cookieClearTooltip}
          data-desktop=""
          onClick={onRequestClearCookies}
        >
          <Cookie size={15} aria-hidden="true" />
          <span>{tr.cookieClearTooltip}</span>
        </button>
      </div>
    </div>
  );
}
