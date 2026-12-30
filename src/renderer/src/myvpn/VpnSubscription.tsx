import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Eye, EyeOff, QrCode, ShieldCheck, Smartphone } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import { useI18n } from '../lib/i18nContext';
import {
  getMobileClientPreset,
  MOBILE_CLIENT_PRESETS,
  type MobileClientId,
  parseSubscriptionDirectTarget,
} from '../lib/mobileClients';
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
  subscriptionTitle?: string;
  onSaveSubscriptionTitle?: (title: string) => Promise<void> | void;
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
  subscriptionTitle = '',
  onSaveSubscriptionTitle,
}: SubscriptionProps) {
  const { tr, locale } = useI18n();
  const en = locale === 'en';
  const confirm = useRef<HTMLDialogElement>(null);
  const [revealed, setRevealed] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState('');
  const [mobileClient, setMobileClient] = useState<MobileClientId>('hiddify');
  const [clientQr, setClientQr] = useState<string>('');
  const [copiedDeepLink, setCopiedDeepLink] = useState(false);
  const [checkingDirect, setCheckingDirect] = useState(false);
  const [directCheckMsg, setDirectCheckMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [titleDraft, setTitleDraft] = useState(subscriptionTitle);
  const [savingTitle, setSavingTitle] = useState(false);

  useEffect(() => {
    setTitleDraft(subscriptionTitle);
  }, [subscriptionTitle]);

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
  const effectiveTitle = (titleDraft.trim() || subscriptionTitle.trim() || 'VPN Builder').slice(0, 80);
  const preset = getMobileClientPreset(mobileClient);
  const clientDeepLink = link ? preset.buildDeepLink(link, effectiveTitle) : '';

  async function saveTitle() {
    if (!onSaveSubscriptionTitle || savingTitle) return;
    const clean = titleDraft.trim().slice(0, 80);
    setSavingTitle(true);
    try {
      await onSaveSubscriptionTitle(clean);
      setMessage(en ? `Subscription name saved: ${clean || 'default'}` : `Название в Hiddify сохранено: ${clean || 'по умолчанию'}`);
    } finally {
      setSavingTitle(false);
    }
  }

  useEffect(() => {
    let active = true;
    if (!qrOpen || !clientDeepLink || mobileClient === 'hiddify') {
      setClientQr('');
      return;
    }
    void QRCode.toDataURL(clientDeepLink, { width: 168, margin: 1 })
      .then((data) => {
        if (active) setClientQr(data);
      })
      .catch(() => {
        if (active) setClientQr('');
      });
    return () => {
      active = false;
    };
  }, [qrOpen, clientDeepLink, mobileClient]);

  async function copyMobileDeepLink() {
    if (!clientDeepLink) return;
    const ok = await window.vpnApi.copyText(clientDeepLink).catch(() => false);
    if (ok) {
      setCopiedDeepLink(true);
      setTimeout(() => setCopiedDeepLink(false), 1800);
    }
  }

  async function checkDirectAccess() {
    if (!link || checkingDirect) return;
    const target = parseSubscriptionDirectTarget(link);
    if (!target) {
      setDirectCheckMsg({
        ok: false,
        text: en ? 'Cannot parse subscription host/path.' : 'Не удалось разобрать адрес подписки.',
      });
      return;
    }
    setCheckingDirect(true);
    setDirectCheckMsg(null);
    try {
      const res = await window.vpnApi.testSub(target.gcoreDomain, target.securePath);
      if (res.ok) {
        setDirectCheckMsg({
          ok: true,
          text: en
            ? `Reachable directly without VPN (HTTP ${res.status ?? 200}${res.latencyMs ? ` · ${res.latencyMs} ms` : ''})`
            : `Открывается напрямую без VPN (HTTP ${res.status ?? 200}${res.latencyMs ? ` · ${res.latencyMs} мс` : ''})`,
        });
      } else {
        setDirectCheckMsg({
          ok: false,
          text: res.error || (en ? 'Subscription link is unreachable directly.' : 'Ссылка подписки недоступна напрямую.'),
        });
      }
    } catch (err) {
      setDirectCheckMsg({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCheckingDirect(false);
    }
  }

  const image = mobileClient !== 'hiddify' && clientQr ? clientQr : isCombined ? combinedQrDataUrl : qr;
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
            <button
              type="button"
              className="ds-btn"
              disabled={disabled || checkingDirect}
              aria-busy={checkingDirect}
              onClick={() => void checkDirectAccess()}
            >
              <ShieldCheck size={15} aria-hidden="true" />
              {checkingDirect
                ? en ? 'Checking…' : 'Проверяем…'
                : en ? 'Check without VPN' : 'Проверить без VPN'}
            </button>
          </div>
          {directCheckMsg && (
            <div className={`alert ${directCheckMsg.ok ? 'ok' : 'err'}`} role="status" style={{ marginTop: 8 }}>
              {directCheckMsg.text}
            </div>
          )}
          {!isCombined && onSaveSubscriptionTitle && (
            <div className="row-wrap" style={{ marginTop: 10, gap: 8, alignItems: 'center' }}>
              <input
                type="text"
                className="ds-input"
                style={{ flex: '1 1 180px', minWidth: 140 }}
                maxLength={80}
                disabled={disabled || savingTitle}
                value={titleDraft}
                placeholder={en ? 'Name in Hiddify (e.g. My VPN)' : 'Название в Hiddify (напр. Мой VPN)'}
                aria-label={en ? 'Subscription name in Hiddify' : 'Название подписки в Hiddify'}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveTitle();
                }}
              />
              <button
                type="button"
                className="ds-btn sm"
                disabled={disabled || savingTitle || titleDraft.trim() === subscriptionTitle.trim()}
                onClick={() => void saveTitle()}
              >
                {savingTitle ? (en ? 'Saving…' : 'Сохраняем…') : en ? 'Save name' : 'Сохранить название'}
              </button>
            </div>
          )}
          {message && <p className="muted" role="status">{message}</p>}
          <AnimatePresence initial={false}>
            {qrOpen && (
              <motion.div className="home-qr-panel" initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                transition={MOTION_DISCLOSURE} style={{ overflow: 'hidden' }}>
                <div className="row-wrap" style={{ marginBottom: 10, gap: 6 }}>
                  <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                    <Smartphone size={13} aria-hidden="true" />
                    {en ? 'Client:' : 'Клиент:'}
                  </span>
                  {MOBILE_CLIENT_PRESETS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`ds-btn sm ${mobileClient === c.id ? 'ds-btn-primary' : 'ds-btn-ghost'}`}
                      onClick={() => setMobileClient(c.id)}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
                <div className="vpn-subscription">
                  <div className="qr-wrap" aria-busy={image == null}>
                    {image ? <img src={image} alt={tr.subQrAlt} width={144} height={144} />
                      : <div className="vpn-qr-placeholder" />}
                  </div>
                  <div className="vpn-subscription-info">
                    <p className="muted" style={{ margin: 0 }}>{preset.hint[locale]}</p>
                    <p className="muted" style={{ margin: 0, fontSize: 12 }}>{preset.platforms}</p>
                    <div className="row-wrap">
                      <button
                        type="button"
                        className="ds-btn sm"
                        disabled={disabled}
                        onClick={() => void copyMobileDeepLink()}
                      >
                        {copiedDeepLink ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                        {copiedDeepLink
                          ? tr.copied
                          : en ? `Copy ${preset.name} link` : `Ссылка для ${preset.name}`}
                      </button>
                      {url && (!isCombined || readyProfilesCount > 0) && (
                        <button
                          type="button"
                          className="ds-btn ds-btn-ghost sm"
                          disabled={disabled}
                          aria-busy={reissuing}
                          onClick={() => confirm.current?.showModal()}
                        >
                          {reissuing ? tr.reissuingLink : tr.reissueLink}
                        </button>
                      )}
                    </div>
                  </div>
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
        <>
          {!qrOpen && (
            <div className="row-wrap">
              <button type="button" className="ds-btn ds-btn-ghost sm" disabled={disabled}
                aria-busy={reissuing} onClick={() => confirm.current?.showModal()}>
                {reissuing ? tr.reissuingLink : tr.reissueLink}
              </button>
            </div>
          )}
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
        </>
      )}
    </section>
  );
}
