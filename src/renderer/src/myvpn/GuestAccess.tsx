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
  const durations = [10, 60, 1440, 10080, 43200].map((value, i) => ({
    value: String(value),
    label: [tr.guestTenMin, tr.guestHour, tr.guestDay, tr.guestWeek, tr.guestMonth][i],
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
        setNotice(tr.guestCreated);
      }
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
              if (name.trim()) void manage({ type: 'create', name: name.trim(), minutes: Number(minutes), activity });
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
              <button type="submit" className="ds-btn ds-btn-primary" disabled={busy || !name.trim()}>
                {pending === 'create' ? tr.guestCreating : tr.guestCreate}
              </button>
            </form>
            <div className="row-wrap">
              <strong>{tr.guestList}</strong>
              <button type="button" className="ds-btn sm" disabled={busy} onClick={() => void manage({ type: 'list' })}>
                <RefreshCw size={14} aria-hidden="true" /> {tr.guestRefresh}
              </button>
            </div>
            {pending === 'list' && <div role="status" className="muted guest-loading">{tr.checking}</div>}
            {error && <p className="err" role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {!pending && !error && keys?.length === 0 && <p className="muted">{tr.guestEmpty}</p>}
            {keys?.map(key => {
              const seconds = Math.max(0, Math.ceil((key.expiresAt - now) / 1000));
              const link = 'https://' + host + '/guest/' + key.id + '/sub';
              const copyId = 'guest-' + key.id;
              const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
                .map(n => String(n).padStart(2, '0')).join(':');
              return (
                <div className="guest-key" key={key.id}>
                  <div className="row-wrap">
                    <strong>{key.name}</strong>
                    <span className={seconds ? 'mono' : 'muted'}>{seconds ? time : tr.guestExpired}</span>
                  </div>
                  <span className="muted">{tr.guestUntil} {date(key.expiresAt)}</span>
                  {key.activity && <span className="muted">
                    {key.lastSeen ? tr.guestSeen + ' ' + date(key.lastSeen) : tr.guestUnseen}
                    {key.edge && ' · ' + tr.guestEdge + ' ' + key.edge}
                  </span>}
                  {seconds > 0 && (
                    <>
                      <div className="row-wrap">
                        <button className="ds-btn sm" disabled={busy} type="button" onClick={() => copy(copyId, link)}>
                          {copiedKey === copyId ? tr.copied : tr.guestCopy}
                        </button>
                        <button className="ds-btn sm" disabled={busy} type="button" aria-expanded={qr === key.id}
                          onClick={() => setQr(qr === key.id ? '' : key.id)}>
                          <QrCode size={14} aria-hidden="true" /> {qr === key.id ? tr.subHideQr : tr.guestQr}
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
