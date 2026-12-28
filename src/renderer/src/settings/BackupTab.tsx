import { AnimatePresence, motion } from 'motion/react';
import { Download, RefreshCw, Upload } from 'lucide-react';
import type { AppLocale, BuilderState, UpdateInfo } from '../../../shared/types';
import type { I18nStrings } from '../lib/i18n';
import { MOTION_ENTER } from '../lib/motionTokens';

export interface BackupTabProps {
  state: BuilderState | null;
  locale: AppLocale;
  tr: I18nStrings;
  oauthLoggedIn: boolean;
  busy: boolean;
  stateLocked: boolean;
  portablePass: string;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  downloadingUpdate: boolean;
  updateMessage?: string;
  upgradingBpb: boolean;
  onHideUpdate?: () => void;
  onSetPortablePass: (value: string) => void;
  onExportPortable: () => void;
  onImportPortable: () => void;
  onBackup: () => void;
  onRestore: () => void;
  onCheckUpdates: () => void;
  onDownloadUpdate?: () => void;
  onUpgradeBpb?: () => void;
}

export function BackupTab({
  tr,
  oauthLoggedIn,
  busy,
  stateLocked,
  portablePass,
  updateInfo,
  checkingUpdate,
  downloadingUpdate,
  updateMessage,
  upgradingBpb,
  onHideUpdate,
  onSetPortablePass,
  onExportPortable,
  onImportPortable,
  onBackup,
  onRestore,
  onCheckUpdates,
  onDownloadUpdate,
  onUpgradeBpb,
}: BackupTabProps) {
  return (
    <>
      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.appUpdatesTitle}</h2>
            <p className="ds-subtitle">{tr.appUpdatesSub}</p>
          </div>
          <div className="ds-actions">
            <button
              className="ds-btn"
              disabled={checkingUpdate || busy}
              aria-busy={checkingUpdate}
              onClick={onCheckUpdates}
            >
              <RefreshCw size={14} />
              {checkingUpdate ? tr.checking : tr.checkUpdates}
            </button>
            {updateInfo?.updateAvailable && updateInfo.downloadAsset && onDownloadUpdate && (
              <button
                className="ds-btn ds-btn-primary"
                disabled={downloadingUpdate || busy}
                aria-busy={downloadingUpdate}
                onClick={onDownloadUpdate}
              >
                <Download size={14} />
                {downloadingUpdate ? tr.downloading : tr.installUpdate}
              </button>
            )}
            {updateInfo?.updateAvailable && onHideUpdate && (
              <button className="ds-btn" onClick={onHideUpdate}>
                {tr.hideUpdateBtn}
              </button>
            )}
          </div>
        </div>
        {updateInfo?.updateAvailable && updateMessage && (
          <p role="status" className="ds-note" style={{ overflowWrap: 'anywhere' }}>
            {updateMessage}
          </p>
        )}
        <AnimatePresence initial={false}>
          {updateInfo?.ok && (
            <motion.p
              key={updateInfo.latestVersion || updateInfo.currentVersion}
              className="ds-note"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={MOTION_ENTER}
            >
              {updateInfo.updateAvailable
                ? `${tr.backupUpdateAvailable}${updateInfo.latestVersion}`
                : `${tr.backupUpToDate}${updateInfo.currentVersion}`}
            </motion.p>
          )}
        </AnimatePresence>
      </section>

      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.bpbCardTitle}</h2>
            <p className="ds-subtitle">{tr.bpbCardDesc}</p>
          </div>
          <div className="ds-actions">
            {onUpgradeBpb && (
              <button
                className="ds-btn ds-btn-primary"
                disabled={upgradingBpb || busy || !oauthLoggedIn}
                aria-busy={upgradingBpb}
                onClick={onUpgradeBpb}
              >
                <RefreshCw size={14} />
                {upgradingBpb ? tr.upgradingBpb : tr.upgradeBpb}
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.backupLocalTitle}</h2>
            <p className="ds-subtitle">{tr.backupLocalSub}</p>
          </div>
        </div>
        <div className="ds-actions">
          <button className="ds-btn ds-btn-primary" disabled={busy} onClick={onBackup}>
            <Download size={14} />
            {tr.backupSaveBtn}
          </button>
          <button className="ds-btn" disabled={stateLocked} onClick={onRestore}>
            <Upload size={14} />
            {tr.backupRestoreBtn}
          </button>
        </div>
      </section>

      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.backupPortableTitle}</h2>
            <p className="ds-subtitle">{tr.backupPortableSub}</p>
          </div>
        </div>

        <div className="ds-portable-row">
          <input
            type="password"
            className="ds-input"
            autoComplete="new-password"
            aria-label={tr.backupPortablePassAria}
            placeholder={tr.backupPortablePassPlaceholder}
            value={portablePass}
            disabled={busy}
            onChange={(e) => onSetPortablePass(e.target.value)}
          />
          <button
            className="ds-btn"
            disabled={busy || portablePass.length < 8}
            onClick={onExportPortable}
          >
            <Download size={14} />
            {tr.backupExportBtn}
          </button>
          <button
            className="ds-btn"
            disabled={stateLocked || portablePass.length < 8}
            onClick={onImportPortable}
          >
            <Upload size={14} />
            {tr.backupImportBtn}
          </button>
        </div>
        {portablePass.length > 0 && portablePass.length < 8 && (
          <p className="ds-note ds-note-warn">
            {tr.backupMoreCharsPrefix}
            {8 - portablePass.length}
            {tr.backupMoreCharsSuffix}
          </p>
        )}
      </section>
    </>
  );
}
