import { useEffect, useState } from 'react';
import type { BuilderState } from '../../shared/types';
import { useI18n } from './lib/i18nContext';

type Lists = { directDomains: string[]; vpnDomains: string[] };
const split = (value: string) => value.split(/[\s,;]+/).filter(Boolean);

export function SiteRules({
  state,
  busy,
  site,
  onSave,
}: {
  state: BuilderState | null;
  busy: boolean;
  site?: string;
  onSave: (lists: Lists) => void;
}) {
  const { tr } = useI18n();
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
      setResult(error instanceof Error ? error.message : tr.siteRulesCheckErr);
    } finally {
      setChecking(false);
    }
  }

  function move(throughVpn: boolean) {
    const host = domain.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0];
    const without = (items: string[]) => items.filter((item) => item.toLowerCase() !== host);
    const directList = without(lists.directDomains);
    const vpnList = without(lists.vpnDomains);
    (throughVpn ? vpnList : directList).push(host);
    setDirect(directList.join('\n'));
    setVpn(vpnList.join('\n'));
  }

  return (
    <section className="site-rules" aria-label={tr.siteRulesAria}>
      <div className="ds-form-grid">
        <label className="ds-field">
          <span className="ds-field-label">{tr.siteRulesViaVpn}</span>
          <textarea
            className="ds-textarea ds-mono"
            placeholder="example.com"
            disabled={busy || checking}
            value={vpn}
            onChange={(event) => setVpn(event.target.value)}
          />
        </label>
        <label className="ds-field">
          <span className="ds-field-label">{tr.siteRulesDirect}</span>
          <textarea
            className="ds-textarea ds-mono"
            placeholder="example.ru"
            disabled={busy || checking}
            value={direct}
            onChange={(event) => setDirect(event.target.value)}
          />
        </label>
      </div>
      <p className="ds-note">{tr.siteRulesNote}</p>
      {state?.splitMode === 'sites' && <p className="ds-note">{tr.siteRulesSitesModeNote}</p>}
      <div className="ds-actions">
        <button className="ds-btn ds-btn-primary" disabled={busy || checking} onClick={() => onSave(lists)}>
          {tr.siteRulesSaveBtn}
        </button>
      </div>
      <div className="ds-form-grid">
        <label className="ds-field">
          {tr.siteRulesSiteLabel}
          <input
            className="ds-input"
            value={domain}
            disabled={checking}
            placeholder="news.example.com"
            onChange={(e) => setDomain(e.target.value)}
          />
        </label>
        <label className="ds-field">
          {tr.siteRulesAppLabel}
          <input
            className="ds-input"
            value={application}
            disabled={checking}
            placeholder="chrome.exe"
            maxLength={260}
            onChange={(e) => setApplication(e.target.value)}
          />
        </label>
      </div>
      <div className="ds-actions">
        <button className="ds-btn" disabled={!shouldCheck} onClick={check}>
          {tr.siteRulesCheckBtn}
        </button>
        <button className="ds-btn" disabled={!shouldCheck} onClick={() => move(true)}>
          {tr.siteRulesToVpnBtn}
        </button>
        <button className="ds-btn" disabled={!shouldCheck} onClick={() => move(false)}>
          {tr.siteRulesToDirectBtn}
        </button>
      </div>
      <p className="ds-note">{tr.siteRulesCalcNote}</p>
      <div role="status">{checking ? tr.checking : result}</div>
    </section>
  );
}
