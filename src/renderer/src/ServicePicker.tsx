import { useEffect, useRef, useState } from 'react';
import type { ProxyStatus, ServiceGoal, ServiceNodeResult } from '../../shared/types';
import { useI18n } from './lib/i18nContext';

export function ServicePicker({ status }: { status: ProxyStatus }) {
  const { tr } = useI18n();
  const [testing, setTesting] = useState(false);
  const [results, setResults] = useState<ServiceNodeResult[]>([]);
  const [message, setMessage] = useState('');
  const revision = useRef(0);

  useEffect(() => {
    revision.current++;
    setResults([]);
    setMessage('');
    setTesting(false);
    return () => {
      revision.current++;
    };
  }, [status.sessionId]);

  async function check(goal: ServiceGoal) {
    const current = revision.current;
    setTesting(true);
    setMessage(tr.svcChecking);
    setResults([]);
    try {
      const result = await window.vpnApi.serviceNode(goal);
      if (current !== revision.current) return;
      setResults(result.results ?? []);
      setMessage(result.ok ? tr.svcOk : result.error || tr.svcIncomplete);
    } catch {
      if (current === revision.current) setMessage(tr.svcFailed);
    } finally {
      if (current === revision.current) setTesting(false);
    }
  }

  return (
    <details className="vpn-service-picker">
      <summary>{tr.svcSummary}</summary>
      <div className="inside">
        <p className="muted">{tr.svcDesc}</p>
        <div className="row-wrap">
          {(['youtube', 'discord', 'ai'] as const).map((goal) => (
            <button key={goal} disabled={testing || !status.myVpnRunning} onClick={() => void check(goal)}>
              {{ youtube: 'YouTube', discord: 'Discord', ai: 'AI' }[goal]}
            </button>
          ))}
        </div>
        <div role="status" aria-busy={testing}>
          {message && <p>{message}</p>}
          {results.length > 0 && (
            <ul>
              {results.map((result) => (
                <li key={result.tag}>
                  {status.nodeHealth?.nodes.find((node) => node.tag === result.tag)?.name || result.tag} ·{' '}
                  {result.ok ? `${result.latencyMs} ${tr.msUnit}` : result.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </details>
  );
}
