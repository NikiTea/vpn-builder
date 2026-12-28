import { motion } from 'motion/react';
import { ArrowLeft, Plus } from 'lucide-react';
import type { ProfileOverviewItem } from '../../shared/types';
import { useI18n } from './lib/i18nContext';
import { MOTION_TAB } from './lib/motionTokens';

export interface AllVpnTabProps {
  profiles: ProfileOverviewItem[];
  loading: boolean;
  busy: boolean;
  onBack: () => void;
  onSelectProfile: (id: string) => void;
  onEditProfile: (id: string, isActive: boolean) => void;
  onAddProfile: () => void;
}

export function AllVpnTab({
  profiles,
  loading,
  busy,
  onBack,
  onSelectProfile,
  onEditProfile,
  onAddProfile,
}: AllVpnTabProps) {
  const { tr } = useI18n();

  return (
    <motion.div
      key="final-profiles"
      className="stage profiles-screen"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={MOTION_TAB}
    >
      <div className="profiles-topbar">
        <button type="button" className="ds-btn ds-btn-ghost" disabled={busy} onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" />
          {tr.profilesBackBtn.replace(/^←\s*/, '')}
        </button>
        <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={onAddProfile}>
          <Plus size={15} aria-hidden="true" />
          {tr.profilesAddBtn}
        </button>
      </div>

      <section className="ds-card" data-desktop="" style={{ width: '100%' }}>
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.myVpnsTitle}</h2>
            <p className="ds-subtitle">{tr.myVpnsDesc}</p>
          </div>
        </div>

        <div className="profiles-list" aria-busy={loading}>
          {profiles.map((p, idx) => (
            <div
              key={p.id}
              className={`profile-row ${p.active ? 'is-active' : ''}`}
            >
              <div className="profile-row-meta">
                <div className="profile-row-title">
                  <strong>{p.label || `VPN ${idx + 1}`}</strong>
                  {p.active && <span className="badge ok">{tr.profileCurrent}</span>}
                  <span className={`badge ${p.ready ? 'ok' : 'warn'}`}>
                    {p.ready ? `${tr.profileReady} · ${p.nodesCount} ${tr.profilesNodesSuffix}` : tr.allVpnBadgeIncomplete}
                  </span>
                </div>
                <span className="muted mono profile-row-sub">
                  {p.gcoreDomain
                    ? p.gcoreDomain
                    : p.mainDomain
                      ? `${p.mainDomain} ${tr.allVpnNeedsGcore}`
                      : tr.allVpnWizardNotDone}
                </span>
              </div>

              <div className="row-wrap profile-row-actions">
                <button
                  type="button"
                  className="ds-btn ds-btn-ghost sm"
                  disabled={busy}
                  onClick={() => onEditProfile(p.id, p.active)}
                >
                  {tr.profilesEditSetupBtn}
                </button>
                {p.ready ? (
                  <button
                    type="button"
                    className={`ds-btn sm ${p.active ? '' : 'ds-btn-primary'}`}
                    disabled={busy}
                    onClick={() => (p.active ? onBack() : onSelectProfile(p.id))}
                  >
                    {p.active ? tr.profileSelected : tr.profilesChooseBtn}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ds-btn ds-btn-primary sm"
                    disabled={busy}
                    onClick={() => onEditProfile(p.id, p.active)}
                  >
                    {tr.profilesContinueSetupBtn}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </motion.div>
  );
}
