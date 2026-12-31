import { useState } from 'react';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';
import type { BuilderState } from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import type { I18nStrings } from '../lib/i18n';
import type { SecuritySettingPatch } from './types';

export interface SecurityTabProps {
  state: BuilderState | null;
  tr: I18nStrings;
  busy: boolean;
  stateLocked: boolean;
  vpnActiveLock: boolean;
  confirmRotate: boolean;
  chainProxyDraft: string;
  onUpdateStateField: (patch: Partial<BuilderState>) => void;
  onSecuritySetting: (patch: SecuritySettingPatch) => void;
  onSetChainProxyDraft?: (value: string) => void;
  onSetConfirmRotate: (value: boolean) => void;
  onRotateKeys: () => void;
}

export function SecurityTab({
  state,
  tr,
  busy,
  stateLocked,
  vpnActiveLock,
  confirmRotate,
  chainProxyDraft,
  onUpdateStateField,
  onSecuritySetting,
  onSetChainProxyDraft,
  onSetConfirmRotate,
  onRotateKeys,
}: SecurityTabProps) {
  const [showChainProxy, setShowChainProxy] = useState(false);

  return (
    <>
      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.navSecSecurity}</h2>
            <p className="ds-subtitle">{tr.secResilienceSub}</p>
          </div>
        </div>

        <div className="ds-toggle-list">
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={state?.autoReconnect !== false}
              disabled={vpnActiveLock}
              onChange={(e) => onUpdateStateField({ autoReconnect: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.secAutoReconnectTitle}</div>
              <div className="ds-toggle-desc">{tr.secAutoReconnectDesc}</div>
            </div>
          </label>
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={!!state?.protectSystemProxy}
              disabled={vpnActiveLock}
              onChange={(e) => onUpdateStateField({ protectSystemProxy: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.secProtectProxyTitle}</div>
              <div className="ds-toggle-desc">{tr.secProtectProxyDesc}</div>
            </div>
          </label>
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={state?.autoFailoverIp !== false}
              disabled={busy}
              onChange={(e) => onUpdateStateField({ autoFailoverIp: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.failoverIpTitle}</div>
              <div className="ds-toggle-desc">{tr.failoverIpDesc}</div>
            </div>
          </label>
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(state?.autoFailoverProfile)}
              disabled={busy}
              onChange={(e) => onUpdateStateField({ autoFailoverProfile: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.failoverProfileTitle}</div>
              <div className="ds-toggle-desc">{tr.failoverProfileDesc}</div>
            </div>
          </label>
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(state?.killSwitch)}
              disabled={stateLocked}
              onChange={(e) => onUpdateStateField({ killSwitch: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.killSwitchTitle}</div>
              <div className="ds-toggle-desc">{tr.killSwitchDesc}</div>
            </div>
          </label>
        </div>
      </section>

      <details className="ds-details">
        <summary>{tr.advancedSummary}</summary>
        <div className="ds-details-body">
          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">{tr.secDpiTitle}</h2>
                <p className="ds-subtitle">{tr.secDpiSub}</p>
              </div>
            </div>

            <div className="ds-field ds-field-full" style={{ marginBottom: 4 }}>
              <span className="ds-field-label">{tr.secDpiPresetsLabel}</span>
              <div className="ds-actions" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`ds-btn ${(state?.tlsFragment || 'off') === 'off' && (state?.utlsFingerprint || 'chrome') === 'chrome' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => onSecuritySetting({ tlsFragment: 'off', strictTls13: true, utlsFingerprint: 'chrome' })}
                >
                  {tr.secDpiStandard}
                </button>
                <button
                  type="button"
                  className={`ds-btn ${state?.tlsFragment === 'record' && (state?.utlsFingerprint || 'chrome') === 'chrome' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => onSecuritySetting({ tlsFragment: 'record', strictTls13: true, utlsFingerprint: 'chrome' })}
                >
                  {tr.secDpiSoft}
                </button>
                <button
                  type="button"
                  className={`ds-btn ${state?.tlsFragment === 'record' && state?.utlsFingerprint === 'firefox' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => onSecuritySetting({ tlsFragment: 'record', strictTls13: true, utlsFingerprint: 'firefox' })}
                >
                  {tr.secDpiHard}
                </button>
              </div>
            </div>

            <div className="ds-form-grid">
              <div className="ds-field">
                <span className="ds-field-label">DoH DNS</span>
                <DsSelect
                  ariaLabel="DoH DNS"
                  value={state?.dnsUpstream || 'adguard'}
                  disabled={busy}
                  onValueChange={(v) => {
                    const next = v as 'cloudflare' | 'quad9' | 'adguard';
                    onSecuritySetting(next === 'adguard' ? { dnsUpstream: next, adBlock: true } : { dnsUpstream: next });
                  }}
                  options={[
                    { value: 'cloudflare', label: 'Cloudflare (1.1.1.1)' },
                    { value: 'quad9', label: 'Quad9 (9.9.9.9)' },
                    { value: 'adguard', label: tr.secAdguardOption },
                  ]}
                />
              </div>

              <div className="ds-field">
                <span className="ds-field-label">{tr.secUtlsLabel}</span>
                <DsSelect
                  ariaLabel={tr.secUtlsLabel}
                  value={state?.utlsFingerprint || 'chrome'}
                  disabled={busy}
                  onValueChange={(v) =>
                    onSecuritySetting({
                      utlsFingerprint: v as 'chrome' | 'firefox' | 'safari' | 'randomized',
                    })
                  }
                  options={[
                    { value: 'chrome', label: 'Chrome' },
                    { value: 'firefox', label: 'Firefox' },
                    { value: 'safari', label: 'Safari' },
                    { value: 'randomized', label: 'Random' },
                  ]}
                />
              </div>

              <div className="ds-field ds-field-full">
                <span className="ds-field-label">{tr.secTlsFragLabel}</span>
                <DsSelect
                  ariaLabel="TLS Fragment"
                  value={state?.tlsFragment || 'off'}
                  disabled={busy}
                  onValueChange={(v) =>
                    onSecuritySetting({ tlsFragment: v as 'off' | 'fragment' | 'record' })
                  }
                  options={[
                    { value: 'off', label: tr.secTlsFragOff },
                    { value: 'record', label: tr.secTlsFragRecord },
                    { value: 'fragment', label: tr.secTlsFragTcp },
                  ]}
                />
              </div>
            </div>

            <div className="ds-toggle-list">
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={state?.strictTls13 !== false}
                  disabled={busy}
                  onChange={(e) => onSecuritySetting({ strictTls13: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.secStrictTlsTitle}</div>
                  <div className="ds-toggle-desc">{tr.secStrictTlsDesc}</div>
                </div>
              </label>

              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={Boolean(state?.adBlock)}
                  disabled={busy}
                  onChange={(e) => onSecuritySetting({ adBlock: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.secAdBlockTitle}</div>
                  <div className="ds-toggle-desc">{tr.secAdBlockDesc}</div>
                </div>
              </label>
            </div>

            <p className="ds-note">{tr.secFreeModeNote}</p>
          </section>

          {onSetChainProxyDraft && (
            <section className="ds-card">
              <div className="ds-card-header">
                <div>
                  <h2 className="ds-title">{tr.secChainTitle}</h2>
                  <p className="ds-subtitle">{tr.secChainSub}</p>
                </div>
              </div>
              <div
                className="ds-add-ip-bar"
                style={{ gridTemplateColumns: state?.chainProxyUrl ? '1fr auto auto auto' : '1fr auto auto' }}
              >
                <input
                  type={showChainProxy ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  className="ds-input ds-mono"
                  aria-label={tr.secChainAria}
                  placeholder={tr.secChainPlaceholder}
                  value={chainProxyDraft}
                  disabled={busy}
                  onChange={(e) => onSetChainProxyDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="ds-icon-btn"
                  aria-label={showChainProxy ? tr.secChainHideAria : tr.secChainShowAria}
                  title={showChainProxy ? tr.accessHide : tr.accessShow}
                  onClick={() => setShowChainProxy((v) => !v)}
                >
                  {showChainProxy ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button
                  className="ds-btn ds-btn-primary"
                  disabled={busy}
                  onClick={() => onSecuritySetting({ chainProxyUrl: chainProxyDraft.trim() })}
                >
                  {tr.secSaveBtn}
                </button>
                {state?.chainProxyUrl && (
                  <button
                    className="ds-btn"
                    disabled={busy}
                    onClick={() => {
                      onSetChainProxyDraft('');
                      onSecuritySetting({ chainProxyUrl: '' });
                    }}
                  >
                    {tr.secResetBtn}
                  </button>
                )}
              </div>
              {state?.chainProxyUrl && (
                <p className="ds-note">
                  {tr.secChainActivePrefix}
                  <span className="ds-mono">{tr.secChainActivePath}</span>.
                </p>
              )}
            </section>
          )}

          <section className="ds-card ds-card-danger">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">{tr.secRotateTitle}</h2>
                <p className="ds-subtitle">{tr.secRotateSub}</p>
              </div>
              {!confirmRotate && (
                <button
                  className="ds-btn ds-btn-danger"
                  disabled={stateLocked}
                  onClick={() => onSetConfirmRotate(true)}
                >
                  {tr.secRotateBtn}
                </button>
              )}
            </div>

            {confirmRotate && (
              <div className="ds-confirm-box" role="alert">
                <div className="ds-confirm-text">
                  <AlertTriangle size={16} />
                  <span>{tr.secRotateWarn}</span>
                </div>
                <div className="ds-actions">
                  <button className="ds-btn ds-btn-danger" disabled={stateLocked} onClick={onRotateKeys}>
                    {tr.secRotateConfirm}
                  </button>
                  <button className="ds-btn" disabled={busy} onClick={() => onSetConfirmRotate(false)}>
                    {tr.secCancelBtn}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </details>
    </>
  );
}
