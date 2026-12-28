import { useEffect, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import type { BuilderState, ProxyStatus } from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import type { I18nStrings } from '../lib/i18n';

export interface AppTabProps {
  state: BuilderState | null;
  status: ProxyStatus | null;
  tr: I18nStrings;
  busy: boolean;
  action: string;
  vpnReady: boolean;
  noNodes: boolean;
  tgHost: string;
  tgPort: number;
  onUpdateStateField: (patch: Partial<BuilderState>) => void;
  onToggleTgProxy: () => void;
  onOpenTips: () => void;
}

export function AppTab({
  state,
  status,
  tr,
  busy,
  action,
  vpnReady,
  noNodes,
  tgHost,
  tgPort,
  onUpdateStateField,
  onToggleTgProxy,
  onOpenTips,
}: AppTabProps) {
  const [hotkeyDraft, setHotkeyDraft] = useState<string>(state?.hotkey ?? 'CommandOrControl+Shift+V');

  useEffect(() => {
    setHotkeyDraft(state?.hotkey ?? 'CommandOrControl+Shift+V');
  }, [state?.hotkey]);

  return (
    <>
      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.appBehaviorTitle}</h2>
            <p className="ds-subtitle">{tr.appBehaviorSub}</p>
          </div>
          <div className="ds-actions">
            <button type="button" className="ds-btn" onClick={onOpenTips}>
              <Lightbulb size={14} aria-hidden="true" />
              {tr.openTipsBtn}
            </button>
          </div>
        </div>

        <div className="ds-form-grid">
          <div className="ds-field">
            <span className="ds-field-label">{tr.languageLabel}</span>
            <DsSelect
              ariaLabel={tr.languageLabel}
              value={state?.language || 'auto'}
              disabled={busy}
              onValueChange={(v) => onUpdateStateField({ language: v as 'auto' | 'ru' | 'en' })}
              options={[
                { value: 'auto', label: tr.langAuto },
                { value: 'ru', label: tr.langRu },
                { value: 'en', label: tr.langEn },
              ]}
            />
          </div>
          <div className="ds-field">
            <span className="ds-field-label">{tr.themeLabel}</span>
            <DsSelect
              ariaLabel={tr.themeLabel}
              value={state?.theme || 'dark'}
              disabled={busy}
              onValueChange={(v) => onUpdateStateField({ theme: v as 'dark' | 'light' | 'system' })}
              options={[
                { value: 'dark', label: tr.themeDark },
                { value: 'light', label: tr.themeLight },
                { value: 'system', label: tr.themeSystem },
              ]}
            />
          </div>
          <div className="ds-field ds-field-full">
            <span className="ds-field-label">{tr.bgWavesLabel}</span>
            <DsSelect
              ariaLabel={tr.bgWavesLabel}
              value={state?.backgroundWaves || 'auto'}
              disabled={busy}
              onValueChange={(v) => onUpdateStateField({ backgroundWaves: v as 'auto' | 'on' | 'off' })}
              options={[
                { value: 'auto', label: tr.bgWavesAuto },
                { value: 'on', label: tr.bgWavesOn },
                { value: 'off', label: tr.bgWavesOff },
              ]}
            />
          </div>
          <div className="ds-field ds-field-full">
            <span className="ds-field-label">{tr.hotkeyLabel}</span>
            <div className="ds-add-ip-bar" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
              <input
                type="text"
                className="ds-input ds-mono"
                aria-label={tr.hotkeyLabel}
                placeholder={tr.hotkeyPlaceholder}
                value={hotkeyDraft}
                disabled={busy}
                onChange={(e) => setHotkeyDraft(e.target.value)}
              />
              <button
                className="ds-btn"
                disabled={busy}
                onClick={() => onUpdateStateField({ hotkey: hotkeyDraft.trim() })}
              >
                OK
              </button>
            </div>
          </div>
        </div>

        <div className="ds-toggle-list">
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={state?.minimizeToTray !== false}
              disabled={busy}
              onChange={(e) => onUpdateStateField({ minimizeToTray: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.minimizeToTrayTitle}</div>
              <div className="ds-toggle-desc">{tr.minimizeToTrayDesc}</div>
            </div>
          </label>

          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(state?.autoStart)}
              disabled={busy}
              onChange={(e) => onUpdateStateField({ autoStart: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.autoStartTitle}</div>
              <div className="ds-toggle-desc">{tr.autoStartDesc}</div>
            </div>
          </label>

          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={state?.notifications !== false}
              disabled={busy}
              onChange={(e) => onUpdateStateField({ notifications: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.notificationsTitle}</div>
              <div className="ds-toggle-desc">{tr.notificationsDesc}</div>
            </div>
          </label>
        </div>
      </section>

      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.tgSectionTitle}</h2>
            <p className="ds-subtitle">{tr.tgSectionSub}</p>
          </div>
          <span className={`tg-status-pill ${status?.tgProxyRunning ? 'is-on' : 'is-off'}`}>
            <span className={`tg-status-dot ${status?.tgProxyRunning ? 'status-dot-pulse' : ''}`} />
            {status?.tgProxyRunning ? `${tr.tgStatusOn} · ${tgHost}:${tgPort}` : tr.tgStatusOff}
          </span>
        </div>

        <div className="ds-toggle-list">
          <label className="ds-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(state?.showTelegramOnHome)}
              disabled={busy}
              onChange={(e) => onUpdateStateField({ showTelegramOnHome: e.target.checked })}
            />
            <div>
              <div className="ds-toggle-title">{tr.tgShowOnHomeTitle}</div>
              <div className="ds-toggle-desc">{tr.tgShowOnHomeDesc}</div>
            </div>
          </label>
        </div>

        <div className="ds-actions">
          <button
            type="button"
            className={`ds-btn ${status?.tgProxyRunning ? 'ds-btn-danger' : 'ds-btn-primary'}`}
            aria-busy={busy && action === 'telegram'}
            disabled={busy || ((!vpnReady || noNodes) && !status?.tgProxyRunning)}
            onClick={onToggleTgProxy}
          >
            {status?.tgProxyRunning ? tr.tgStopBtn : tr.tgStartBtn}
          </button>
        </div>
      </section>
    </>
  );
}
