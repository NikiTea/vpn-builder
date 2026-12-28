import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { motion } from 'motion/react';
import type { BuilderState, ConnectionMode, ProfileSummary, ProxyStatus, UpdateInfo } from '../../../shared/types';
import type { I18nStrings } from '../lib/i18n';
import { MOTION_ENTER } from '../lib/motionTokens';
import { WizardIcon } from './WizardIcons';

export function ProfileDialog({
  dialogRef,
  tr,
  profiles,
  activeProfileId,
  state,
  busy,
  onChangeProfile,
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  tr: I18nStrings;
  profiles: ProfileSummary[];
  activeProfileId: string;
  state: BuilderState | null;
  busy: boolean;
  onChangeProfile: (id?: string) => void;
}) {
  return (
    <dialog
      ref={dialogRef}
      aria-label={tr.myVpnsTitle}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClick={(event) => {
        if (!busy && event.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <div className="card">
        <div className="row">
          <h2>{tr.myVpnsTitle}</h2>
          <button disabled={busy} aria-label={tr.close} onClick={() => dialogRef.current?.close()}>
            <WizardIcon name="close" />
          </button>
        </div>
        <p className="muted">{tr.myVpnsDesc}</p>
        {profiles.map((profile) => (
          <div className="kv-row" key={profile.id}>
            <div>
              <strong>
                {profile.id === activeProfileId ? state?.accEmail || profile.label : profile.label}
              </strong>
              <div className="muted">
                {profile.projectName || ''} ·{' '}
                {profile.id === activeProfileId
                  ? tr.profileCurrent
                  : profile.ready
                    ? tr.profileReady
                    : tr.profileSetup}
              </div>
            </div>
            <button
              disabled={busy || profile.id === activeProfileId}
              onClick={() => onChangeProfile(profile.id)}
            >
              {profile.id === activeProfileId ? tr.profileSelected : tr.profileOpen}
            </button>
          </div>
        ))}
        <button className="primary" disabled={busy} onClick={() => onChangeProfile()}>
          {tr.profileAddNew}
        </button>
      </div>
    </dialog>
  );
}

export function ProxyDialog({
  dialogRef,
  tr,
  browserName,
  status,
  busy,
  proxyPending,
  onToggleBootstrap,
  onClearCookies,
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  tr: I18nStrings;
  browserName: string;
  status: ProxyStatus | null;
  busy: boolean;
  proxyPending: boolean;
  onToggleBootstrap: () => void;
  onClearCookies: () => void;
}) {
  return (
    <dialog
      ref={dialogRef}
      aria-label={tr.proxyDialogTitle}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current.close();
      }}
    >
      <div className="card">
        <div className="row">
          <h2>{tr.proxyDialogTitle}</h2>
          <button aria-label={tr.close} onClick={() => dialogRef.current?.close()}>
            <WizardIcon name="close" />
          </button>
        </div>
        <p>
          {tr.proxyDialogDescBefore}
          {browserName}
          {tr.proxyDialogDescAfter}
        </p>
        <div className="row-wrap">
          {status?.bootstrapConfigured ? (
            <button
              disabled={proxyPending || busy}
              aria-busy={proxyPending}
              onClick={onToggleBootstrap}
            >
              {status.bootstrapRunning
                ? `${tr.proxyDisablePrefix}${status.bootstrapPort})`
                : tr.proxyEnableBtn}
            </button>
          ) : (
            <span className="muted">{tr.proxyNotConfigured}</span>
          )}
          <button
            data-desktop=""
            onClick={() => {
              dialogRef.current?.close();
              onClearCookies();
            }}
          >
            {tr.clearCookiesBtn}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function ClearCookiesDialog({
  open,
  busy,
  tr,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  busy: boolean;
  tr: I18nStrings;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      cancelRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="confirm-modal"
      aria-label={tr.cookieClearTooltip}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(event) => {
        if (!busy && event.target === dialogRef.current) onCancel();
      }}
    >
      <div className="card modal-card">
        <h2>{tr.cookieClearTooltip}</h2>
        <p>{tr.cookieClearConfirmText}</p>
        <div className="row-wrap modal-actions">
          <button ref={cancelRef} type="button" disabled={busy} onClick={onCancel}>
            {tr.secCancelBtn}
          </button>
          <button type="button" className="danger" disabled={busy} onClick={onConfirm}>
            {tr.cookieClearConfirmBtn}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function ModeChoiceDialog({
  open,
  initialMode,
  currentMode,
  running,
  autoStart,
  busy,
  tunError,
  tr,
  onCancel,
  onConfirm,
  onChooseProxyFallback,
}: {
  open: boolean;
  initialMode: ConnectionMode;
  currentMode: ConnectionMode;
  running: boolean;
  autoStart: boolean;
  busy: boolean;
  tunError: string | null;
  tr: I18nStrings;
  onCancel: () => void;
  onConfirm: (mode: ConnectionMode) => void;
  onChooseProxyFallback: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<ConnectionMode>(initialMode);

  useEffect(() => {
    if (open) setSelected(initialMode);
  }, [open, initialMode]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const needsStop = running && selected !== currentMode;

  return (
    <dialog
      ref={dialogRef}
      className="mode-modal"
      aria-label={tr.modeDialogTitle}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(event) => {
        if (!busy && event.target === dialogRef.current) onCancel();
      }}
    >
      <div className="card modal-card">
        <div className="row">
          <h2>{tr.modeDialogTitle}</h2>
          <button type="button" disabled={busy} aria-label={tr.close} onClick={onCancel}>
            <WizardIcon name="close" />
          </button>
        </div>

        <div className="mode-option-list" role="radiogroup" aria-label={tr.modeDialogTitle}>
          <button
            type="button"
            role="radio"
            aria-checked={selected === 'proxy'}
            className={`mode-option-card ${selected === 'proxy' ? 'is-selected' : ''}`}
            disabled={busy}
            onClick={() => setSelected('proxy')}
          >
            <strong>{tr.modeProxyTitle}</strong>
            <span className="muted">{tr.modeProxyDesc}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={selected === 'tun'}
            className={`mode-option-card ${selected === 'tun' ? 'is-selected' : ''}`}
            disabled={busy}
            onClick={() => setSelected('tun')}
          >
            <strong>{tr.modeTunTitle}</strong>
            <span className="muted">{tr.modeTunDesc}</span>
          </button>
        </div>

        {needsStop && (
          <div className="alert warn" role="status">
            {tr.modeStopToChange}
          </div>
        )}

        {tunError && (
          <div className="alert err" role="alert">
            <div className="alert-body">
              <strong>{tr.modeTunDeniedTitle}</strong>
              <span className="alert-hint">{tunError}</span>
              <div className="row-wrap" style={{ marginTop: 6 }}>
                <button type="button" className="primary sm" disabled={busy} onClick={onChooseProxyFallback}>
                  {tr.modeChooseProxyBtn}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="row-wrap modal-actions">
          <button type="button" disabled={busy} onClick={onCancel}>
            {tr.secCancelBtn}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || needsStop}
            onClick={() => onConfirm(selected)}
          >
            {autoStart ? tr.modeSaveAndStart : tr.modeSaveOnly}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function UpdateBanner({
  tr,
  updateInfo,
  updateMessage,
  downloadingUpdate,
  onHideUpdate,
  onDownloadUpdate,
  onOpenRelease,
}: {
  tr: I18nStrings;
  updateInfo: UpdateInfo;
  updateMessage: string;
  downloadingUpdate: boolean;
  onHideUpdate: () => void;
  onDownloadUpdate: () => void;
  onOpenRelease: (url: string) => void;
}) {
  return (
    <motion.div
      key="update-banner"
      role="status"
      className={`update-banner ${updateInfo.severity}`}
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={MOTION_ENTER}
    >
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap" style={{ gap: 8 }}>
          <span className={`severity-badge ${updateInfo.severity}`}>
            {updateInfo.severity === 'critical'
              ? tr.updateCritical
              : updateInfo.severity === 'important'
                ? tr.updateImportant
                : tr.updateAvailable}
          </span>
          <strong>{updateInfo.title || `v${updateInfo.latestVersion}`}</strong>
          <span className="muted">
            ({updateInfo.currentVersion} → {updateInfo.latestVersion})
          </span>
        </div>
        <button className="sm" aria-label={tr.hideUpdateAria} onClick={onHideUpdate}>
          ×
        </button>
      </div>
      {updateInfo.changelog && <pre className="update-changelog">{updateInfo.changelog}</pre>}
      {updateInfo.sha256Summary && (
        <details>
          <summary>{tr.sha256Checksums}</summary>
          <div className="inside">
            <pre className="update-changelog mono">{updateInfo.sha256Summary}</pre>
          </div>
        </details>
      )}
      {updateMessage && <div style={{ overflowWrap: 'anywhere' }}>{updateMessage}</div>}
      <div className="row-wrap">
        {updateInfo.downloadAsset && (
          <button
            className="sm primary"
            disabled={downloadingUpdate}
            onClick={onDownloadUpdate}
          >
            {downloadingUpdate ? tr.downloading : tr.installUpdate}
          </button>
        )}
        {updateInfo.releaseUrl && (
          <button
            className={updateInfo.downloadAsset ? 'sm' : 'sm primary'}
            onClick={() => onOpenRelease(updateInfo.releaseUrl!)}
          >
            {tr.openReleaseBtn} <WizardIcon name="external" />
          </button>
        )}
      </div>
    </motion.div>
  );
}
