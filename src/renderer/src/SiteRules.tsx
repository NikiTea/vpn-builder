import React, { useEffect, useState } from 'react';
import type { BuilderState } from '../../shared/types';

type Lists = { directDomains: string[]; vpnDomains: string[] };
const split = (value: string) => value.split(/[\s,;]+/).filter(Boolean);

export function SiteRules({ state, busy, site, onSave }: {
  state: BuilderState | null;
  busy: boolean;
  site?: string;
  onSave: (lists: Lists) => void;
}) {
  const [direct, setDirect] = useState((state?.directDomains ?? []).join('\n'));
  const [vpn, setVpn] = useState((state?.vpnDomains ?? []).join('\n'));
  const [domain, setDomain] = useState(site ?? '');
  const [application, setApplication] = useState('');
  const [result, setResult] = useState('');
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    setResult('');
  }, [domain, application, direct, vpn, state?.splitMode, state?.directApps, state?.appsSplitMode]);

  const lists = { directDomains: split(direct), vpnDomains: split(vpn) };
  const shouldCheck = Boolean(domain.trim()) && !busy && !checking;

  async function check() {
    setChecking(true);
    setResult('');
    try {
      setResult(await window.vpnApi.previewRoute(domain, application, lists));
    } catch (error) {
      setResult(error instanceof Error ? error.message : 'Не удалось проверить маршрут.');
    } finally {
      setChecking(false);
    }
  }

  function move(throughVpn: boolean) {
    const host = domain.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0];
    const without = (items: string[]) => items.filter(item => item.toLowerCase() !== host);
    const directList = without(lists.directDomains);
    const vpnList = without(lists.vpnDomains);
    (throughVpn ? vpnList : directList).push(host);
    setDirect(directList.join('\n'));
    setVpn(vpnList.join('\n'));
  }

  return <section className="site-rules" aria-label="Правила сайтов">
    <div className="ds-form-grid">
      <label className="ds-field">
        <span className="ds-field-label">Через VPN</span>
        <textarea className="ds-textarea ds-mono" placeholder="example.com" disabled={busy || checking}
          value={vpn} onChange={event => setVpn(event.target.value)} />
      </label>
      <label className="ds-field">
        <span className="ds-field-label">Напрямую</span>
        <textarea className="ds-textarea ds-mono" placeholder="example.ru" disabled={busy || checking}
          value={direct} onChange={event => setDirect(event.target.value)} />
      </label>
    </div>
    <p className="ds-note">До 200 доменов в каждом списке. Правило включает поддомены и имеет приоритет над приложением. При совпадении двух списков сайт откроется напрямую.</p>
    {state?.splitMode === 'sites' && <p className="ds-note">Для остальных сайтов действует прямое подключение. Приложения из списка «Только эти приложения через VPN» используют VPN и для остальных сайтов.</p>}
    <div className="ds-actions">
      <button className="ds-btn ds-btn-primary" disabled={busy || checking} onClick={() => onSave(lists)}>Сохранить правила сайтов</button>
    </div>
    <div className="ds-form-grid">
      <label className="ds-field">Сайт
        <input className="ds-input" value={domain} disabled={checking} placeholder="news.example.com" onChange={e => setDomain(e.target.value)} />
      </label>
      <label className="ds-field">Приложение (необязательно)
        <input className="ds-input" value={application} disabled={checking} placeholder="chrome.exe" maxLength={260} onChange={e => setApplication(e.target.value)} />
      </label>
    </div>
    <div className="ds-actions">
      <button className="ds-btn" disabled={!shouldCheck} onClick={check}>Проверить маршрут</button>
      <button className="ds-btn" disabled={!shouldCheck} onClick={() => move(true)}>В список VPN</button>
      <button className="ds-btn" disabled={!shouldCheck} onClick={() => move(false)}>В список прямого доступа</button>
    </div>
    <p className="ds-note">Расчёт по текущим спискам сайтов и сохранённым настройкам приложений. Блокировка рекламы и локальные IP проверяются при подключении.</p>
    <div role="status">{checking ? 'Проверяем…' : result}</div>
  </section>;
}
