import React from 'react';
import type { ProxyStatus } from '../../shared/types';
import type { DirectVpnChecks, ProxyCheck } from './vpnDiagnostics';

interface ConnectionProps {
  ready: boolean;
  noNodes: boolean;
  status: ProxyStatus | null;
  busy: boolean;
  toggling: boolean;
  onToggle: () => void;
}

export function VpnConnection({ ready, noNodes, status, busy, toggling, onToggle }: ConnectionProps) {
  const { myVpnRunning, reconnecting, proxyProtectionActive, systemProxyEnabled, myVpnPort } = status ?? {};
  const canStop = Boolean(myVpnRunning || reconnecting || systemProxyEnabled || proxyProtectionActive);
  const connection = reconnecting
    ? { tone: 'warn', label: 'Переподключение' }
    : proxyProtectionActive
      ? { tone: 'warn', label: 'Системный прокси удерживается' }
      : myVpnRunning
        ? { tone: 'ok', label: 'Локальный прокси подключён' }
        : { tone: '', label: 'VPN выключен' };

  return (
    <section className="card vpn-connection" aria-labelledby="vpn-connection-title">
      <h2 id="vpn-connection-title">Подключение на этом компьютере</h2>
      <div role="status">
        <span className={`badge ${connection.tone}`}><span className="dot" />{connection.label}</span>
      </div>
      {proxyProtectionActive ? (
        <p className="warn">Отключите VPN, чтобы восстановить прежние настройки системного прокси.</p>
      ) : (
        <p className="muted">
          {myVpnRunning ? `Системный прокси включён · 127.0.0.1:${myVpnPort}` : 'Подключение через системный прокси.'}
        </p>
      )}
      {!ready && <p className="warn">Завершите настройку Cloudflare и Gcore в мастере.</p>}
      {ready && noNodes && <p className="warn">Для запуска добавьте IP-адрес Gcore в разделе «Настройки и IP».</p>}
      <div className="row-wrap">
        <button className={canStop ? 'danger' : 'primary'} aria-busy={toggling}
          disabled={busy || !status || (!canStop && (!ready || noNodes))} onClick={onToggle}>
          {reconnecting ? 'Отменить переподключение' : canStop ? 'Отключить VPN' : 'Запустить мой VPN'}
        </button>
      </div>
    </section>
  );
}

interface SubscriptionProps {
  url: string;
  qr: string | null;
  copied: boolean;
  onCopy: () => void;
}

export function VpnSubscription({ url, qr, copied, onCopy }: SubscriptionProps) {
  return (
    <section className="card" aria-labelledby="vpn-subscription-title">
      <h2 id="vpn-subscription-title">Ваша ссылка подписки</h2>
      {url ? (
        <>
          <div className="vpn-subscription">
            {qr !== '' && (
              <div className="qr-wrap" aria-busy={qr === null}>
                {qr ? <img src={qr} alt="QR-код подписки VPN" width={144} height={144} /> : <div className="vpn-qr-placeholder" />}
              </div>
            )}
            <p className="muted">{qr === ''
              ? 'Скопируйте ссылку и импортируйте её в VPN-клиент.'
              : 'Отсканируйте QR-код в VPN-клиенте на телефоне или импортируйте ссылку.'}</p>
          </div>
          <div className="kv-row">
            <span className="mono">{url}</span>
            <button className="sm" onClick={onCopy}>{copied ? 'Скопировано' : 'Копировать'}</button>
          </div>
        </>
      ) : <p className="muted">Подписка появится после завершения настройки Gcore.</p>}
    </section>
  );
}

interface DiagnosticsProps {
  ready: boolean;
  busy: boolean;
  checking: boolean;
  report: DirectVpnChecks | null;
  proxy: ProxyCheck | null;
  proxyRunning: boolean;
  onCheck: () => void;
}

export function VpnDiagnostics({ ready, busy, checking, report, proxy, proxyRunning, onCheck }: DiagnosticsProps) {
  const rows = [
    { label: 'Подписка', result: report?.subscription.ok
      ? { tone: 'ok', text: `Доступна · ${report.subscription.latencyMs} мс` }
      : report && { tone: 'err', text: report.subscription.error || 'Подписка недоступна' } },
    { label: 'Узлы Gcore', result: report && summarizeNodes(report.nodes) },
    { label: 'Запрос через локальный прокси', result: report && (
      proxy ? { tone: proxy.ok ? 'ok' : 'err', text: proxy.ok ? `Ответ получен · ${proxy.latencyMs} мс` : proxy.error || 'Нет ответа' }
        : { tone: '', text: proxyRunning ? 'Повторите проверку для текущего подключения' : 'Запустите VPN для проверки' }
    ) },
  ];

  return (
    <section className="card" aria-labelledby="vpn-diagnostics-title">
      <div className="row-wrap vpn-diagnostics-header">
        <h2 id="vpn-diagnostics-title">Диагностика</h2>
        <button aria-busy={checking} disabled={busy || !ready} onClick={onCheck}>Проверить подключение</button>
      </div>
      <p className="muted">Подписка и узлы проверяются напрямую. При включённом VPN отдельно проверяется запрос через локальный прокси.</p>
      <div role="status" aria-busy={checking}>
        <dl className="vpn-checks">
          {rows.map(({ label, result }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={checking ? 'muted' : result?.tone || 'muted'}>
                {checking ? 'Проверяем…' : result?.text || 'Ожидает проверки'}
              </dd>
            </div>
          ))}
        </dl>
        {!checking && report && <p className="muted vpn-check-advice">{diagnosticAdvice(report, proxy, proxyRunning)}</p>}
      </div>
    </section>
  );
}

function summarizeNodes(nodes: DirectVpnChecks['nodes']) {
  if (!nodes) return { tone: 'err', text: 'Не удалось проверить узлы' };
  if (!nodes.length) return { tone: 'warn', text: 'IP-адреса не добавлены' };
  const available = nodes.filter(node => node.ok).length;
  return {
    tone: available === nodes.length ? 'ok' : available ? 'warn' : 'err',
    text: `Доступно ${available} из ${nodes.length}`,
  };
}

function diagnosticAdvice({ subscription, nodes }: DirectVpnChecks, proxy: ProxyCheck | null, proxyRunning: boolean) {
  if (proxy && !proxy.ok) return 'Перезапустите VPN и повторите проверку. Если запрос снова не пройдёт, откройте «Лог работы».';
  if (!subscription.ok) return 'Если подписка не импортируется, проверьте домен и настройки Gcore в мастере.';
  if (nodes?.length === 0) return 'Добавьте IP-адрес Gcore в разделе «Настройки и IP».';
  if (!nodes || nodes.some(node => !node.ok)) return 'Откройте «Настройки и IP», чтобы проверить задержку и доступность отдельных узлов.';
  if (!proxy && !proxyRunning) return 'Запустите VPN и повторите проверку, чтобы проверить запрос через прокси.';
  return '';
}
