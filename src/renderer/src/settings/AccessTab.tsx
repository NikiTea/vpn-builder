import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Eye, EyeOff, RefreshCw } from 'lucide-react';
import type { BuilderState } from '../../../shared/types';
import { useI18n } from '../lib/i18nContext';

export interface AccessTabProps {
  state: BuilderState | null;
  panelUrl: string;
  busy: boolean;
  copiedKey: string | null;
  configPreview: string | null;
  loadingConfigPreview: boolean;
  onCopy: (key: string, value: string) => void;
  onLoadConfigPreview?: () => void;
  onPublishSubscription?: (title: string) => void;
  onEditProfileSetup?: () => void;
  onOpenPanel?: () => void;
}

export function AccessTab({
  state,
  panelUrl,
  busy,
  copiedKey,
  configPreview,
  loadingConfigPreview,
  onCopy,
  onLoadConfigPreview,
  onPublishSubscription,
  onEditProfileSetup,
  onOpenPanel,
}: AccessTabProps) {
  const { tr } = useI18n();
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [subTitle, setSubTitle] = useState(state?.subscriptionTitle || state?.projectName || '');

  useEffect(() => {
    setSubTitle(state?.subscriptionTitle || state?.projectName || '');
  }, [state?.subscriptionTitle, state?.projectName]);

  return (
    <>
      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.accessSubTitle}</h2>
            <p className="ds-subtitle">{tr.accessSubSub}</p>
          </div>
          <div className="ds-actions">
            {onOpenPanel && panelUrl && (
              <button type="button" className="ds-btn" disabled={busy} onClick={onOpenPanel}>
                <ExternalLink size={14} />
                {tr.openPanelBtn}
              </button>
            )}
            {onEditProfileSetup && (
              <button type="button" className="ds-btn" disabled={busy} onClick={onEditProfileSetup}>
                {tr.accessOpenWizardBtn}
              </button>
            )}
          </div>
        </div>

        {onPublishSubscription && (
          <div className="ds-field ds-field-full">
            <span className="ds-field-label">{tr.subProfileName}</span>
            <div className="ds-add-ip-bar" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
              <input
                type="text"
                className="ds-input"
                maxLength={80}
                value={subTitle}
                disabled={busy}
                onChange={(e) => setSubTitle(e.target.value)}
              />
              <button
                type="button"
                className="ds-btn ds-btn-primary"
                disabled={busy}
                onClick={() => onPublishSubscription(subTitle)}
              >
                {tr.subPublishBtn}
              </button>
            </div>
            <p className="ds-note">{tr.subAutoUpdateHint}</p>
          </div>
        )}
      </section>

      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.accessTitle}</h2>
            <p className="ds-subtitle">{tr.accessSubtitle}</p>
          </div>
        </div>

        {state ? (
          <div className="ds-kv-list">
            {(
              [
                [tr.accessBpbPanel, panelUrl, false],
                [tr.accessPanelLogin, state.accEmail || '—', false],
                ['VLESS UUID', state.vlUUID, true],
                [tr.accessTrojanPass, state.trPass, true],
                [tr.accessPagesDomain, state.mainDomain || '—', false],
                [tr.accessGcoreDomain, state.gcoreDomain || '—', false],
                ['Secure Path', state.securePath, true],
              ] as Array<[string, string, boolean]>
            ).map(([label, val, sensitive]) => {
              const isCopied = copiedKey === label;
              const isRevealed = !sensitive || Boolean(revealedSecrets[label]);
              const displayVal = !val ? '—' : isRevealed ? val : '••••••••••••••••';
              return (
                <div key={label} className="ds-kv-item">
                  <div className="ds-kv-meta" style={{ minWidth: 0, flex: 1 }}>
                    <span className="ds-kv-label">{label}</span>
                    <span className="ds-kv-value ds-mono" style={{ overflowWrap: 'anywhere' }}>{displayVal}</span>
                  </div>
                  <div className="ds-actions" style={{ flexShrink: 0 }}>
                    {sensitive && val && (
                      <button
                        type="button"
                        className="ds-icon-btn"
                        aria-label={isRevealed ? `${tr.accessHide} ${label}` : `${tr.accessShow} ${label}`}
                        title={isRevealed ? tr.accessHide : tr.accessShow}
                        onClick={() =>
                          setRevealedSecrets((prev) => ({ ...prev, [label]: !prev[label] }))
                        }
                      >
                        {isRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    )}
                    <button
                      className="ds-btn ds-btn-ghost"
                      style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                      disabled={!val || val === '—'}
                      onClick={() => onCopy(label, val)}
                    >
                      {isCopied ? <Check size={14} /> : <Copy size={14} />}
                      {isCopied ? tr.copied : tr.copy}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="ds-note">{tr.accessNotLoaded}</p>
        )}
      </section>

      {onLoadConfigPreview && (
        <section className="ds-card">
          <div className="ds-card-header">
            <div>
              <h2 className="ds-title">{tr.accessConfigTitle}</h2>
              <p className="ds-subtitle">{tr.accessConfigSubtitle}</p>
            </div>
            <div className="ds-actions">
              <button
                className="ds-btn"
                disabled={busy || loadingConfigPreview}
                aria-busy={loadingConfigPreview}
                onClick={onLoadConfigPreview}
              >
                <RefreshCw size={14} />
                {loadingConfigPreview
                  ? tr.accessLoading
                  : configPreview
                    ? tr.accessRefreshConfig
                    : tr.accessShowConfig}
              </button>
              {configPreview && (
                <button
                  className="ds-btn ds-btn-primary"
                  onClick={() => onCopy('singbox-config', configPreview)}
                >
                  {copiedKey === 'singbox-config' ? <Check size={14} /> : <Copy size={14} />}
                  {copiedKey === 'singbox-config' ? tr.copied : tr.accessCopyJson}
                </button>
              )}
            </div>
          </div>
          {configPreview && (
            <pre
              className="ds-textarea ds-mono"
              style={{ maxHeight: 280, overflow: 'auto', margin: 0, whiteSpace: 'pre', fontSize: 11.5 }}
            >
              {configPreview}
            </pre>
          )}
        </section>
      )}
    </>
  );
}
