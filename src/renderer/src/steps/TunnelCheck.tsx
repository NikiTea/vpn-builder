import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18nContext';

export function TunnelCheck({ running, onDiagnose }: { running: boolean; onDiagnose: () => void }) {
  const { tr, locale } = useI18n();
  const [result, setResult] = useState<{ ok: boolean; at: Date } | null>(null);
  const [checking, setChecking] = useState(false);
  const revision = useRef(0);
  const check = useCallback(async () => {
    const id = ++revision.current;
    setChecking(true);
    let ok = false;
    try {
      ok = (await window.vpnApi.diagnoseMyVpn()).ok;
    } catch {
      ok = false;
    }
    if (revision.current === id) {
      setResult({ ok, at: new Date() });
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    if (running) void check();
    return () => { revision.current++; };
  }, [running, check]);
  return <section className="card">
    <p role="status">{checking ? tr.checking : result ? (result.ok ? tr.checkOk : tr.checkFail) +
      ' · ' + result.at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : tr.checkOff}</p>
    <button disabled={!running || checking} aria-busy={checking} onClick={check}>{tr.diagCheckBtn}</button>
    {result && !result.ok && <button onClick={onDiagnose}>{tr.navTools}</button>}
  </section>;
}
