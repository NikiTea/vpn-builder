import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, QrCode } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useI18n } from '../lib/i18nContext';
import { MOTION_DISCLOSURE } from '../lib/motionTokens';

interface SubscriptionProps {
  title?: string;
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
  profileKey?: string;
}

export function VpnSubscription({
  url,
  qr,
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
  profileKey = '',
}: SubscriptionProps) {
  const { tr } = useI18n();
  const [qrOpen, setQrOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState('');

  // Close QR automatically when switching profile or URL
  useEffect(() => {
    setQrOpen(false);
    setMessage('');
  }, [url, isCombined, profileKey, combinedPublishedUrl]);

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

  if (isCombined) {
    return (
      <section className="card home-sub-card" aria-labelledby="vpn-subscription-title">
        <h2 id="vpn-subscription-title">{tr.combinedSubTitle}</h2>
        {combinedPublishedUrl ? (
          <>
            <div className="home-sub-url mono">{combinedPublishedUrl}</div>
            <div className="row-wrap home-sub-actions">
              <button
                type="button"
                className="ds-btn ds-btn-primary"
                disabled={opening}
                aria-busy={opening}
                onClick={() => void openHiddify('combined')}
              >
                <ExternalLink size={15} aria-hidden="true" />
                {opening ? tr.subOpeningHiddify : tr.subOpenHiddify}
              </button>
              <button
                type="button"
                className="ds-btn"
                onClick={onCopyCombinedPublished || onCopy}
              >
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {copied ? tr.copied : tr.copy}
              </button>
              <button
                type="button"
                className="ds-btn"
                aria-expanded={qrOpen}
                onClick={() => setQrOpen((prev) => !prev)}
              >
                <QrCode size={15} aria-hidden="true" />
                {qrOpen ? tr.subHideQr : tr.subShowQr}
              </button>
            </div>
            {message && <p className="muted" role="status">{message}</p>}
            <AnimatePresence initial={false}>
              {qrOpen && (
                <motion.div
                  key="combined-qr"
                  className="home-qr-panel"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={MOTION_DISCLOSURE}
                  style={{ overflow: 'hidden' }}
                >
                  <div className="vpn-subscription">
                    <div className="qr-wrap" aria-busy={!combinedQrDataUrl}>
                      {combinedQrDataUrl ? (
                        <img src={combinedQrDataUrl} alt={tr.subQrAlt} width={144} height={144} />
                      ) : (
                        <div className="vpn-qr-placeholder" />
                      )}
                    </div>
                    <p className="muted">{tr.subQrHint}</p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            {onCopyCombinedList && (
              <div className="row-wrap">
                <button type="button" className="ds-btn ds-btn-ghost sm" disabled={busy} onClick={onCopyCombinedList}>
                  {copiedList ? tr.copied : tr.combinedCopyListBtn}
                </button>
              </div>
            )}
          </>
        ) : (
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
        )}
      </section>
    );
  }

  return (
    <section className="card home-sub-card" aria-labelledby="vpn-subscription-title">
      <h2 id="vpn-subscription-title">{tr.homeSubTitle}</h2>
      {url ? (
        <>
          <div className="home-sub-url mono">{url}</div>
          <div className="row-wrap home-sub-actions">
            <button
              type="button"
              className="ds-btn ds-btn-primary"
              disabled={opening}
              aria-busy={opening}
              onClick={() => void openHiddify('personal')}
            >
              <ExternalLink size={15} aria-hidden="true" />
              {opening ? tr.subOpeningHiddify : tr.subOpenHiddify}
            </button>
            <button type="button" className="ds-btn" onClick={onCopy}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copied ? tr.copied : tr.copy}
            </button>
            <button
              type="button"
              className="ds-btn"
              aria-expanded={qrOpen}
              onClick={() => setQrOpen((prev) => !prev)}
            >
              <QrCode size={15} aria-hidden="true" />
              {qrOpen ? tr.subHideQr : tr.subShowQr}
            </button>
          </div>
          {message && (
            <p className="muted" role="status">
              {message}
            </p>
          )}
          <AnimatePresence initial={false}>
            {qrOpen && (
              <motion.div
                key="personal-qr"
                className="home-qr-panel"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={MOTION_DISCLOSURE}
                style={{ overflow: 'hidden' }}
              >
                <div className="vpn-subscription">
                  {qr !== '' && (
                    <div className="qr-wrap" aria-busy={qr === null}>
                      {qr ? (
                        <img src={qr} alt={tr.subQrAlt} width={144} height={144} />
                      ) : (
                        <div className="vpn-qr-placeholder" />
                      )}
                    </div>
                  )}
                  <p className="muted">{qr === '' ? tr.subCopyHint : tr.subQrHint}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      ) : (
        <p className="muted">{tr.subPendingGcore}</p>
      )}
    </section>
  );
}
