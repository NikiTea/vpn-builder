import { useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Eye, EyeOff, QrCode } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../lib/i18nContext';
import { MOTION_DISCLOSURE } from '../lib/motionTokens';

interface SubscriptionProps {
  onReissue: () => void;
  reissuing: boolean;
  busy?: boolean;
  url: string;
  qr: string | null;
  copied: boolean;
  onCopy: () => void;
  // Combined VPN mode support
  isCombined?: boolean;
  readyProfilesCount?: number;
  combinedPublishedUrl?: string;
  combinedQrDataUrl?: string;
  publishingCombined?: boolean;
  combinedPublishError?: string;
  copiedList?: boolean;
  onPublishCombined?: () => void;
  onCopyCombinedList?: () => void;
  onCopyCombinedPublished?: () => void;
}

export function VpnSubscription({
  url,
  qr,
  onReissue,
  reissuing,
  copied,
  onCopy,
  busy = false,
  isCombined = false,
  readyProfilesCount = 0,
  combinedPublishedUrl = '',
  combinedQrDataUrl = '',
  publishingCombined = false,
  combinedPublishError = '',
  copiedList = false,
  onPublishCombined,
  onCopyCombinedList,
  onCopyCombinedPublished,
}: SubscriptionProps) {
  const { tr } = useI18n();
  const confirm = useRef<HTMLDialogElement>(null);
  const [revealed, setRevealed] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState('');

  async function openHiddify(target?: 'personal' | 'combined') {
    setOpening(true);
    setMessage('');
    try {
      const result = await window.vpnApi.openHiddify(target);
      setMessage(result.ok ? tr.subHiddifyConfirm : result.error || tr.subHiddifyCheck);
    } catch {
      setMessage(tr.subHiddifyFailed);
    } finally {
      setOpening(false);
    }
  }

  const link = isCombined ? combinedPublishedUrl : url;
  const image = isCombined ? combinedQrDataUrl : qr;
  const disabled = busy || opening || publishingCombined;
  return (
    <section className="card home-sub-card" aria-labelledby="vpn-subscription-title">
      <h2 id="vpn-subscription-title">{isCombined ? tr.combinedSubTitle : tr.homeSubTitle}</h2>
      {!link && isCombined ? (
        <>
          <p className="muted">{tr.allVpnSharedLinkDesc}</p>
          {combinedPublishError && (
            <div className="alert err" role="alert" style={{ width: '100%' }}>
              {combinedPublishError}
            </div>
          )}
          <div className="row-wrap home-sub-actions">
            {onPublishCombined && (
              <button
                type="button"
                className="ds-btn ds-btn-primary"
                disabled={busy || publishingCombined || readyProfilesCount === 0}
                aria-busy={publishingCombined}
                onClick={onPublishCombined}
              >
                {publishingCombined
                  ? tr.allVpnPublishing
                  : combinedPublishError
                    ? tr.combinedRetryPublishBtn
                    : tr.combinedPublishBtn}
              </button>
            )}
            {onCopyCombinedList && (
              <button
                type="button"
                className="ds-btn"
                disabled={busy || readyProfilesCount === 0}
                onClick={onCopyCombinedList}
              >
                {copiedList ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {copiedList ? tr.copied : tr.combinedCopyListBtn}
              </button>
            )}
          </div>
        </>
      ) : !link ? (
        <p className="muted">{tr.subPendingGcore}</p>
      ) : (
        <>
          {revealed && <div className="home-sub-url mono">{link}</div>}
          <div className="row-wrap home-sub-actions">
            <button type="button" className="ds-btn ds-btn-primary" disabled={disabled}
              aria-busy={opening} onClick={() => void openHiddify(isCombined ? 'combined' : 'personal')}>
              <ExternalLink size={15} aria-hidden="true" />
              {opening ? tr.subOpeningHiddify : tr.subOpenHiddify}
            </button>
            <button type="button" className="ds-btn" disabled={disabled}
              onClick={isCombined ? onCopyCombinedPublished : onCopy}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copied ? tr.copied : tr.copy}
            </button>
            <button type="button" className="ds-btn" disabled={disabled}
              aria-expanded={qrOpen} onClick={() => setQrOpen(prev => !prev)}>
              <QrCode size={15} aria-hidden="true" />
              {qrOpen ? tr.subHideQr : tr.subShowQr}
            </button>
            <button type="button" className="ds-btn" disabled={disabled}
              aria-expanded={revealed} onClick={() => setRevealed(prev => !prev)}>
              {revealed ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
              {revealed ? tr.hideLink : tr.showLink}
            </button>
          </div>
          {message && <p className="muted" role="status">{message}</p>}
          <AnimatePresence initial={false}>
            {qrOpen && (
              <motion.div className="home-qr-panel" initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                transition={MOTION_DISCLOSURE} style={{ overflow: 'hidden' }}>
                <div className="vpn-subscription">
                  <div className="qr-wrap" aria-busy={image == null}>
                    {image ? <img src={image} alt={tr.subQrAlt} width={144} height={144} />
                      : <div className="vpn-qr-placeholder" />}
                  </div>
                  <p className="muted">{image === '' ? tr.subCopyHint : tr.subQrHint}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {isCombined && onCopyCombinedList && (
            <div className="row-wrap">
              <button type="button" className="ds-btn ds-btn-ghost sm" disabled={disabled} onClick={onCopyCombinedList}>
                {copiedList ? tr.copied : tr.combinedCopyListBtn}
              </button>
            </div>
          )}
        </>
      )}
      {url && (!isCombined || readyProfilesCount > 0) && (
        <div className="row-wrap">
          <button type="button" className="ds-btn ds-btn-ghost sm" disabled={disabled}
            aria-busy={reissuing} onClick={() => confirm.current?.showModal()}>
            {reissuing ? tr.reissuingLink : tr.reissueLink}
          </button>
          <dialog ref={confirm} className="confirm-modal" aria-labelledby="reissue-title">
            <div className="card modal-card">
              <h2 id="reissue-title">{tr.reissueLink}</h2>
              <p>{tr.reissueWarning}</p>
              <p>{isCombined ? tr.reissueCombined : tr.reissuePersonal}</p>
              <div className="row-wrap modal-actions">
                <button type="button" onClick={() => confirm.current?.close()}>{tr.secCancelBtn}</button>
                <button type="button" className="danger" disabled={disabled} onClick={() => {
                  confirm.current?.close();
                  setRevealed(false);
                  setQrOpen(false);
                  onReissue();
                }}>{tr.reissueLink}</button>
              </div>
            </div>
          </dialog>
        </div>
      )}
    </section>
  );
}
