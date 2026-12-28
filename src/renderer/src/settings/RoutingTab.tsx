import { motion } from 'motion/react';
import { Plus } from 'lucide-react';
import type { BuilderState } from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import type { I18nStrings } from '../lib/i18n';
import { MOTION_SPRING_NAV } from '../lib/motionTokens';
import { SiteRules } from '../SiteRules';
import type { SecuritySettingPatch } from './types';

export interface RoutingTabProps {
  state: BuilderState | null;
  tr: I18nStrings;
  busy: boolean;
  siteToEdit?: string;
  directAppsText: string;
  onSecuritySetting: (patch: SecuritySettingPatch) => void;
  onPickDirectApp?: () => void;
  onSetDirectAppsText?: (value: string) => void;
}

export function RoutingTab({
  state,
  tr,
  busy,
  siteToEdit,
  directAppsText,
  onSecuritySetting,
  onPickDirectApp,
  onSetDirectAppsText,
}: RoutingTabProps) {
  return (
    <section className="ds-card">
      <div className="ds-card-header">
        <div>
          <h2 className="ds-title">{tr.routingTitle}</h2>
          <p className="ds-subtitle">{tr.routingSub}</p>
        </div>
      </div>

      <div className="ds-form-grid">
        <div className="ds-field ds-field-full">
          <span className="ds-field-label">{tr.routingSplitModeLabel}</span>
          <DsSelect
            ariaLabel={tr.routingSplitModeLabel}
            value={state?.splitMode || 'all'}
            disabled={busy}
            onValueChange={(v) => onSecuritySetting({ splitMode: v as 'all' | 'foreign' | 'sites' })}
            options={[
              { value: 'all', label: tr.routingSplitAll },
              { value: 'sites', label: tr.routingSplitSites },
              { value: 'foreign', label: tr.routingSplitForeign },
            ]}
          />
        </div>
      </div>

      <SiteRules state={state} busy={busy} site={siteToEdit} onSave={onSecuritySetting} />

      <div className="ds-divider" />

      <div className="ds-form-grid">
        <div className="ds-field ds-field-full">
          <span className="ds-field-label">{tr.routingAppsModeLabel}</span>
          <div className="ds-segmented" role="radiogroup" aria-label={tr.routingAppsModeAria}>
            {(
              [
                { id: 'exclude', label: tr.routingAppsExclude },
                { id: 'include', label: tr.routingAppsInclude },
              ] as const
            ).map((m) => {
              const active = (state?.appsSplitMode || 'exclude') === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  className={`ds-segmented-item ${active ? 'is-active' : ''}`}
                  onClick={() => onSecuritySetting({ appsSplitMode: m.id })}
                >
                  {active && (
                    <motion.span
                      layoutId="apps-split-mode-pill"
                      className="ds-segmented-bg"
                      transition={MOTION_SPRING_NAV}
                    />
                  )}
                  <span className="ds-segmented-label">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>
        <label className="ds-field ds-field-full">
          <span className="ds-field-label">
            {state?.appsSplitMode === 'include' ? tr.routingAppsIncludeLabel : tr.directAppsLabel}
          </span>
          <span className="ds-note">
            {state?.appsSplitMode === 'include' ? tr.routingAppsIncludeHint : tr.directAppsHint}
          </span>
          <textarea
            className="ds-textarea ds-mono"
            aria-label={tr.directAppsLabel}
            placeholder={'steam.exe\ndiscord.exe'}
            value={directAppsText}
            disabled={busy}
            onChange={(e) => onSetDirectAppsText?.(e.target.value)}
          />
        </label>
      </div>
      <div className="ds-actions">
        {onPickDirectApp && (
          <button className="ds-btn" disabled={busy} onClick={onPickDirectApp}>
            <Plus size={14} />
            {tr.pickApp}
          </button>
        )}
        <button
          className="ds-btn ds-btn-primary"
          disabled={busy}
          onClick={() => {
            const list = directAppsText
              .split(/[\r\n]+/)
              .map((s) => s.trim())
              .filter(Boolean);
            onSecuritySetting({ directApps: list });
          }}
        >
          {tr.saveApps}
        </button>
      </div>
    </section>
  );
}
