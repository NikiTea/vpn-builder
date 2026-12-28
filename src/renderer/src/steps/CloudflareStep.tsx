import { Cookie } from 'lucide-react';
import type { BuilderState, CloudflareAccountInfo, ProxyStatus } from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import ShinyText from '../components/ShinyText';
import type { I18nStrings } from '../lib/i18n';
import { CloudArt, WizardCardTop, WizardIcon } from './WizardIcons';

export interface CloudflareStepProps {
  state: BuilderState | null;
  status: ProxyStatus | null;
  tr: I18nStrings;
  activeProfileId: string;
  browserName: string;
  oauthLoggedIn: boolean;
  oauthWaiting: boolean;
  busy: boolean;
  pending: boolean;
  cfTokenInput: string;
  cfAccounts?: CloudflareAccountInfo[];
  selectedCfAccountId?: string;
  loadingCfAccounts?: boolean;
  onSelectCfAccount?: (accountId: string) => void;
  onSetCfTokenInput: (value: string) => void;
  onOpenProxyDialog: () => void;
  onRequestClearCookies: () => void;
  hasReadyProfile?: boolean;
  onReturnToMyVpn?: () => void;
  onNavigateNext: () => void;
  onCfLogin: (useSystemDefault: boolean) => void;
  onReopenOAuth: (useCleanBrowser: boolean) => void;
  onCancelOAuth: () => void;
  onOpenCfSignUp: () => void;
  onOpenCfTokenPage: () => void;
  onCfLoginWithToken: () => void;
  onOpenPage: (url: string, useProxy: boolean) => void;
}

export function CloudflareStep({
  state,
  status,
  tr,
  activeProfileId,
  browserName,
  oauthLoggedIn,
  oauthWaiting,
  busy,
  pending,
  cfTokenInput,
  cfAccounts = [],
  selectedCfAccountId = '',
  loadingCfAccounts = false,
  onSelectCfAccount,
  onSetCfTokenInput,
  onOpenProxyDialog,
  onRequestClearCookies,
  hasReadyProfile,
  onReturnToMyVpn,
  onNavigateNext,
  onCfLogin,
  onReopenOAuth,
  onCancelOAuth,
  onOpenCfSignUp,
  onOpenCfTokenPage,
  onCfLoginWithToken,
  onOpenPage,
}: CloudflareStepProps) {
  return (
    <>
      <div className="panel">
        <div className="hero">
          <WizardCardTop eyebrow={tr.step1Eyebrow} />
          <h1>
            <ShinyText
              text={tr.step1Heading}
              color="#c8cfd8"
              shineColor="#ffffff"
              speed={2.8}
              delay={1.4}
              shineWidth={42}
              softness={0.8}
              glow={0.22}
              direction="right"
              trigger="loop"
            />
          </h1>
          <p>{tr.step1Subtitle}</p>
          <CloudArt />
        </div>
        <div className="action-row">
          <span className="tile">
            <WizardIcon name="key" />
          </span>
          <div>
            <h2>
              {oauthWaiting ? tr.cfWaitingTitle : oauthLoggedIn ? tr.cfConnectedTitle : tr.cfLoginTitle}
            </h2>
            <p>
              {oauthLoggedIn && !oauthWaiting
                ? state?.accEmail
                : activeProfileId === 'default'
                  ? tr.cfDefaultBrowserHint
                  : tr.cfIsolatedBrowserHint}
            </p>
          </div>
          {oauthWaiting ? (
            <button className="primary" onClick={() => onReopenOAuth(activeProfileId !== 'default')}>
              {tr.cfReopenBtn} <WizardIcon name="external" />
            </button>
          ) : oauthLoggedIn ? (
            <button className="primary" onClick={onNavigateNext}>
              {tr.next} <WizardIcon name="arrow" />
            </button>
          ) : (
            <div className="row-wrap wizard-login-actions">
              <button
                type="button"
                className={`ds-btn ds-btn-ghost sm wizard-inline-proxy-btn ${status?.bootstrapRunning ? 'is-active' : ''}`}
                title={status?.bootstrapRunning ? tr.proxyBtnActiveTitle : tr.proxyBtnAria}
                data-desktop=""
                onClick={onOpenProxyDialog}
              >
                {status?.bootstrapRunning && <span className="inline-status-dot" aria-hidden="true" />}
                {tr.tempProxyBtn}
              </button>
              <button
                data-desktop=""
                className="primary"
                disabled={pending}
                onClick={() => onCfLogin(activeProfileId === 'default')}
              >
                {tr.cfConnectBtn} <WizardIcon name="arrow" />
              </button>
            </div>
          )}
        </div>
        {oauthLoggedIn && !oauthWaiting && cfAccounts.length > 1 && onSelectCfAccount && (
          <div className="inset" style={{ paddingTop: 12 }} data-desktop="">
            <div className="ds-field" style={{ width: '100%' }}>
              <span className="ds-field-label">{tr.cfAccountLabel}</span>
              <DsSelect
                ariaLabel={tr.cfAccountAria}
                value={selectedCfAccountId || cfAccounts[0]?.id || ''}
                disabled={pending || loadingCfAccounts}
                onValueChange={onSelectCfAccount}
                options={cfAccounts.map((acc) => ({
                  value: acc.id,
                  label: acc.name ? `${acc.name} (${acc.id.slice(0, 8)}…)` : acc.id,
                }))}
              />
            </div>
          </div>
        )}
        <div className="action-row">
          <span className="tile">
            <WizardIcon name="user" />
          </span>
          <div>
            <h2>{tr.cfNoAccountTitle}</h2>
            <p>
              {tr.cfNoAccountDescBefore}
              <span className="mono">proton.me</span>
              {tr.cfNoAccountDescAfter}
            </p>
          </div>
          <button data-desktop="" onClick={onOpenCfSignUp}>
            {tr.cfSignUpBtn} <WizardIcon name="external" />
          </button>
        </div>
        {oauthWaiting && (
          <div className="row-wrap inset">
            <button onClick={() => onReopenOAuth(true)}>
              {tr.cfOpenInBrowser} {browserName}
            </button>
            <button onClick={() => onReopenOAuth(false)}>{tr.cfSystemBrowser}</button>
            <button className="danger" onClick={onCancelOAuth}>
              {tr.cfCancelLogin}
            </button>
          </div>
        )}
        <div className="row-wrap inset wizard-return-row">
          {hasReadyProfile && onReturnToMyVpn && (
            <button type="button" className="ds-btn ds-btn-ghost" disabled={pending} onClick={onReturnToMyVpn}>
              {tr.returnToMyVpnBtn}
            </button>
          )}
          <button
            type="button"
            className="ds-btn wizard-cookie-btn"
            disabled={pending}
            title={tr.cookieClearTooltip}
            data-desktop=""
            onClick={onRequestClearCookies}
          >
            <Cookie size={15} aria-hidden="true" />
            <span>{tr.cookieClearTooltip}</span>
          </button>
        </div>
      </div>

      <details>
        <summary>
          <WizardIcon name="key" />
          {tr.cfTokenSummary}
        </summary>
        <div className="inside" data-desktop="">
          <p className="muted">
            {tr.cfTokenDescBefore}
            <span className="mono">curl ... Bearer</span>
            {tr.cfTokenDescAfter}
          </p>
          <div className="row-wrap">
            <button disabled={pending} onClick={onOpenCfTokenPage}>
              {tr.cfCreateTokenBtn} <WizardIcon name="external" />
            </button>
          </div>
          <label className="field">
            {tr.cfTokenLabel}
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={tr.cfTokenPlaceholder}
              value={cfTokenInput}
              disabled={pending}
              onChange={(e) => onSetCfTokenInput(e.target.value)}
            />
          </label>
          <div className="row-wrap">
            <button
              className="primary"
              disabled={pending || !cfTokenInput.trim()}
              aria-busy={busy}
              onClick={onCfLoginWithToken}
            >
              {tr.cfConnectTokenBtn} <WizardIcon name="arrow" />
            </button>
          </div>
        </div>
      </details>

      <details>
        <summary>
          <WizardIcon name="help" />
          {tr.cfHelpSummary}
        </summary>
        <div className="inside" data-desktop="">
          <p>
            {tr.cfHelpDescBefore}
            {browserName}
            {tr.cfHelpDescAfter}
          </p>
          <p className="hint">
            {tr.cfHelpProtonHintBefore}
            <strong>Proton Mail (proton.me)</strong>
            {tr.cfHelpProtonHintMid}
            <em>{tr.cfHelpProtonHintQuote}</em>
            {tr.cfHelpProtonHintAfter}
          </p>
          <div className="row-wrap">
            <button onClick={() => onOpenPage('https://dash.cloudflare.com/sign-up', true)}>
              {tr.cfSignUpProxyBtn}
            </button>
            <button onClick={() => onOpenPage('https://dash.cloudflare.com/login', true)}>
              {tr.cfLoginProxyBtn}
            </button>
            {!oauthWaiting && (
              <button disabled={pending} onClick={() => onCfLogin(false)}>
                {tr.cfOauthProxyPrefix} {browserName} {tr.cfOauthProxySuffix}
              </button>
            )}
            {oauthLoggedIn && !oauthWaiting && (
              <button disabled={pending} onClick={() => onCfLogin(true)}>
                {tr.cfReconnectBtn}
              </button>
            )}
          </div>
        </div>
      </details>
    </>
  );
}
