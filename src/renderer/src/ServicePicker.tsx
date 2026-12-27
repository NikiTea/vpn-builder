import React, { useEffect, useRef, useState } from 'react';
import type { ProxyStatus, ServiceGoal, ServiceNodeResult } from '../../shared/types';

export function ServicePicker({ status }: { status: ProxyStatus }) {
  const [testing, setTesting] = useState(false);
  const [results, setResults] = useState<ServiceNodeResult[]>([]);
  const [message, setMessage] = useState('');
  const revision = useRef(0);
  useEffect(() => {
    revision.current++;
    setResults([]);
    setMessage('');
    setTesting(false);
    return () => { revision.current++; };
  }, [status.sessionId]);
  async function check(goal: ServiceGoal) {
    const current = revision.current;
    setTesting(true);
    setMessage('Проверяем узлы через туннель…');
    setResults([]);
    try {
      const result = await window.vpnApi.serviceNode(goal);
      if (current !== revision.current) return;
      setResults(result.results ?? []);
      setMessage(result.ok ? 'Выбран доступный узел. Резерв будет проверяться для этого сервиса.' : result.error || 'Проверка не завершена.');
    } catch { if (current === revision.current) setMessage('Не удалось проверить сервис. Повторите попытку.'); }
    finally { if (current === revision.current) setTesting(false); }
  }
  return <details className="vpn-service-picker">
    <summary>Подобрать узел для сервиса</summary>
    <p className="muted">Загрузка YouTube, Discord API или API OpenAI и Anthropic. Проверка AI оценивает сетевой доступ к API. Требуется работающий VPN.</p>
    <div className="row-wrap">
      {(['youtube', 'discord', 'ai'] as const).map(goal => <button key={goal} disabled={testing || !status.myVpnRunning}
        onClick={() => void check(goal)}>{({ youtube: 'YouTube', discord: 'Discord', ai: 'AI' })[goal]}</button>)}
    </div>
    <div role="status" aria-busy={testing}>
      {message && <p>{message}</p>}
      {results.length > 0 && <ul>{results.map(result => <li key={result.tag}>
        {status.nodeHealth?.nodes.find(node => node.tag === result.tag)?.name || result.tag} · {result.ok ? result.latencyMs + ' мс' : result.error}
      </li>)}</ul>}
    </div>
  </details>;
}
