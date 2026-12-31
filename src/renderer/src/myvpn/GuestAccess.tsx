import { useEffect, useRef, useState } from 'react';
import { QrCode, RefreshCw, Users } from 'lucide-react';
import QRCode from 'qrcode';
import type { GuestAction, GuestKey } from '../../../shared/guests';
import { DsSelect } from '../components/DsSelect';
import { useI18n } from '../lib/i18nContext';

interface GuestProps {
  profileId: string;
  host: string;
  enabled: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  enable: () => void;
  copy: (key: string, value: string) => void;
  copiedKey: string | null;
}

function GuestQr({ link }: { link: string }) {
  const { tr } = useI18n();
  const [image, setImage] = useState<string>();
  useEffect(() => {
    let disposed = false;
    QRCode.toDataURL(link, { width: 200, margin: 4 })
      .then(data => { if (!disposed) setImage(data); })
      .catch(() => { if (!disposed) setImage(''); });
    return () => { disposed = true; };
  }, [link]);
  if (image === '') return <p role="alert">{tr.subCopyHint}</p>;
  return image ? <img src={image} alt={tr.guestQr} width={176} height={176} /> :
    <div className="vpn-qr-placeholder" aria-busy="true" />;
}

export function GuestAccess({ profileId, host, enabled, busy, setBusy, enable, copy, copiedKey }: GuestProps) {
  const { tr, locale } = useI18n();
  const [keys, setKeys] = useState<GuestKey[]>();
  const [name, setName] = useState('');
  const [minutes, setMinutes] = useState('1440');
  const en = locale === 'en';
  const [metered, setMetered] = useState(false);
  const [limit, setLimit] = useState('');
  const [activity, setActivity] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [qr, setQr] = useState('');
  const [now, setNow] = useState(Date.now);
  const [pending, setPending] = useState<GuestAction['type']>();
  const [selected, setSelected] = useState<GuestKey>();
  const confirm = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const running = useRef(false);
  const date = (ms: number) => new Date(ms).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const durations = [10, 60, 1440, 10080, 43200, 0].map((value, i) => ({
    value: String(value),
    label: [tr.guestTenMin, tr.guestHour, tr.guestDay, tr.guestWeek, tr.guestMonth, en ? 'Until revoked' : 'До отзыва'][i],
  }));

  useEffect(() => {
    if (!expanded || !keys?.length) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [keys, expanded]);

  const manage = async (action: GuestAction) => {
    if (busy || running.current) return;
    running.current = true;
    setBusy(true);
    setPending(action.type);
    setError('');
    setNotice('');
    setQr('');
    try {
      const result = await window.vpnApi.manageGuests(profileId, action);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNow(Date.now());
      setKeys(result.keys);
      if (result.created) {
        setName('');
        setActivity(false);
        setLimit('');
        setMetered(false);
        setNotice(tr.guestCreated);
      }
      if (action.type === 'pause') setNotice(en ? 'Updated. Changes may take a minute or longer.' : 'Изменено. Синхронизация может занять минуту или дольше.');
      if (action.type === 'revoke') setNotice(tr.guestRevoked);
    } catch {
      setError(tr.guestError);
    } finally {
      running.current = false;
      setPending(undefined);
      setBusy(false);
    }
  };

  return (
    <details className="guest-access" onToggle={event => {
      setExpanded(event.currentTarget.open);
      if (!event.currentTarget.open) setQr('');
      else if (enabled && !keys) void manage({ type: 'list' });
    }}>
      <summary><Users aria-hidden="true" size={17} /> {tr.guestTitle}</summary>
      <div className="guest-body" aria-busy={!!pending}>
        {!enabled ? (
          <>
            <p className="muted">{tr.guestSetup}</p>
            <button type="button" className="ds-btn" disabled={busy} onClick={enable}>{tr.guestEnable}</button>
          </>
        ) : (
          <>
            <p className="muted">{tr.guestHint}</p>
            <form className="guest-form" onSubmit={event => {
              event.preventDefault();
              if (name.trim() && minutes === '0' && !window.confirm(
                en
                  ? 'This key never expires and works until revoked. Continue?'
                  : 'Ключ без срока действия и работает до отзыва. Всё равно продолжить?'
              )) return;
              if (name.trim()) void manage({ type: 'create', name: name.trim(), minutes: Number(minutes), activity, metered,
                limit: metered && limit ? Number(limit) * 1048576 : undefined });
            }}>
              <label className="field">{tr.guestName}
                <input type="text" className="ds-input" value={name} onChange={event => setName(event.target.value)} maxLength={48}
                  autoComplete="off" disabled={busy} placeholder={tr.guestExample} required />
              </label>
              <div className="field">
                <span>{tr.guestDuration}</span>
                <DsSelect value={minutes} onValueChange={setMinutes} ariaLabel={tr.guestDuration}
                  options={durations} disabled={busy} />
              </div>
              <label className="guest-activity">
                <input type="checkbox" checked={activity} disabled={busy}
                  onChange={event => setActivity(event.target.checked)} />
                {tr.guestActivity}
              </label>
              {activity && <p className="muted">{tr.guestPrivacy}</p>}
              <label className="guest-activity">
                <input type="checkbox" checked={metered} disabled={busy} onChange={event => setMetered(event.target.checked)} />
                {en ? 'Measure traffic for this key' : 'Считать трафик этого ключа'}
              </label>
              {metered && <>
                <label className="field">{en ? 'Total allowance (MiB)' : 'Лимит за весь срок (МиБ)'}
                  <input className="ds-input" type="number" min="1" max="1048576" step="1" disabled={busy}
                    placeholder={en ? 'Unlimited' : 'Без лимита'} value={limit} onChange={e => setLimit(e.target.value)} />
                </label>
                <p className="muted">{en ? 'Tell the recipient. Approximate byte totals are stored in Cloudflare KV and consume operations. Parallel connections may exceed this limit.' :
                  'Предупредите получателя. Примерный объём хранится в Cloudflare KV и расходует операции. Параллельные подключения могут превысить лимит.'}</p>
              </>}
              <button type="submit" className="ds-btn ds-btn-primary" disabled={busy || !name.trim()}>
                {pending === 'create' ? tr.guestCreating : tr.guestCreate}
              </button>
            </form>
            <div className="row-wrap">
              <strong>
                {tr.guestList}
                {keys && keys.length > 0 && (() => {
                  const activeNow = keys.filter(k => {
                    const isExhausted = !!k.limit && (k.used || 0) >= k.limit;
                    return k.activity && !k.paused && !isExhausted && k.expiresAt > now && k.lastSeen && now - k.lastSeen < 120000;
                  }).length;
                  return (
                    <span className="muted" style={{ fontWeight: 400, marginLeft: 6 }}>
                      · {keys.length}{activeNow > 0 ? (en ? ` (${activeNow} active)` : ` (в сети: ${activeNow})`) : ''}
                    </span>
                  );
                })()}
              </strong>
              <button type="button" className="ds-btn sm" disabled={busy} onClick={() => void manage({ type: 'list' })}>
                <RefreshCw size={14} aria-hidden="true" /> {tr.guestRefresh}
              </button>
            </div>
            {pending === 'list' && <div role="status" className="muted guest-loading">{tr.checking}</div>}
            {error && <p className="err" role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {!pending && !error && keys?.length === 0 && <p className="muted">{tr.guestEmpty}</p>}
            {keys?.map(key => {
              const permanent = key.expiresAt === Number.MAX_SAFE_INTEGER;
              const exhausted = !!key.limit && (key.used || 0) >= key.limit;
              const recent = key.lastSeen && now - key.lastSeen < 120000;
              const mib = (bytes: number) => (bytes / 1048576).toLocaleString(locale, { maximumFractionDigits: 2 });
              const seconds = Math.max(0, Math.ceil((key.expiresAt - now) / 1000));
              const link = 'https://' + host + '/guest/' + key.id + '/sub#' + encodeURIComponent(key.name);
              const copyId = 'guest-' + key.id;
              const pct = key.limit ? Math.min(100, Math.max(0, ((key.used || 0) / key.limit) * 100)) : 0;
              const meterTone = pct >= 90 ? 'is-danger' : pct >= 70 ? 'is-warn' : 'is-ok';
              const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
                .map(n => String(n).padStart(2, '0')).join(':');
              return (
                <div className="guest-key" key={key.id}>
                  <div className="row-wrap">
                    <strong>{key.name}</strong>
                    <span className={seconds ? 'mono' : 'muted'}>{key.paused ? (en ? 'Paused' : 'На паузе') : exhausted ? (en ? 'Limit reached' : 'Лимит исчерпан') :
                      permanent ? (en ? 'Until revoked' : 'До отзыва') : seconds ? time : tr.guestExpired}</span>
                  </div>
                  {!permanent && <span className="muted">{tr.guestUntil} {date(key.expiresAt)}</span>}
                  {key.metered && (
                    <div className="guest-meter">
                      <div className="guest-meter-head">
                        <span>{en ? 'Traffic' : 'Трафик'} ≈ {mib(key.used || 0)} / {key.limit ? mib(key.limit) : '∞'} {en ? 'MiB' : 'МиБ'}</span>
                        {!!key.limit && (
                          <span className={`guest-meter-pct ${meterTone}`}>
                            {pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%
                          </span>
                        )}
                      </div>
                      {!!key.limit && (
                        <progress
                          className={`guest-meter-bar ${meterTone}`}
                          aria-label={en ? 'Usage' : 'Расход'}
                          value={key.used || 0}
                          max={key.limit}
                        />
                      )}
                    </div>
                  )}
                  {key.activity && !key.paused && !exhausted && seconds > 0 && <strong>
                    {recent ? (en ? 'Recently active' : 'Недавно в сети') : (en ? 'No recent signal' : 'Нет свежей активности')}
                  </strong>}
                  {key.activity && <span className="muted">
                    {key.lastSeen ? tr.guestSeen + ' ' + date(key.lastSeen) : tr.guestUnseen}
                    {key.edge && ' · ' + tr.guestEdge + ' ' + key.edge}
                  </span>}
                  {seconds > 0 && (
                    <>
                      <div className="row-wrap">
                        <button className="ds-btn sm" disabled={busy || key.paused || exhausted} type="button" onClick={() => copy(copyId, link)}>
                          {copiedKey === copyId ? tr.copied : tr.guestCopy}
                        </button>
                        <button className="ds-btn sm" disabled={busy || key.paused || exhausted} type="button" aria-expanded={qr === key.id}
                          onClick={() => setQr(qr === key.id ? '' : key.id)}>
                          <QrCode size={14} aria-hidden="true" /> {qr === key.id ? tr.subHideQr : tr.guestQr}
                        </button>
                        <button className="ds-btn sm" disabled={busy || exhausted} type="button"
                          onClick={() => void manage({ type: 'pause', id: key.id, paused: !key.paused })}>
                          {key.paused ? (en ? 'Resume' : 'Возобновить') : (en ? 'Pause' : 'Приостановить')}
                        </button>
                        <button className="ds-btn ds-btn-ghost sm" disabled={busy} type="button" onClick={() => {
                          setSelected(key);
                          confirm.current?.showModal();
                        }}>{tr.guestRevoke}</button>
                      </div>
                      {qr === key.id && <GuestQr link={link} />}
                    </>
                  )}
                </div>
              );
            })}
            <dialog ref={confirm} className="confirm-modal" aria-labelledby="guest-revoke-title">
              <div className="card modal-card">
                <h2 id="guest-revoke-title">{tr.guestRevoke} · {selected?.name}</h2>
                <p>{tr.guestDelay}</p>
                <div className="row-wrap modal-actions">
                  <button type="button" onClick={() => confirm.current?.close()}>{tr.secCancelBtn}</button>
                  <button type="button" className="danger" disabled={busy} onClick={() => {
                    confirm.current?.close();
                    if (selected) void manage({ type: 'revoke', id: selected.id });
                  }}>{tr.guestRevoke}</button>
                </div>
              </div>
            </dialog>
          </>
        )}
      </div>
    </details>
  );
}
