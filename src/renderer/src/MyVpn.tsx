import React from 'react';
import type {
  LeakTestReport,
  ProxyStatus,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
  TrafficStats,
} from '../../shared/types';
import type { DirectVpnChecks, ProxyCheck } from './vpnDiagnostics';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

function formatRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 КБ/с';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} КБ/с`;
  return `${(bps / (1024 * 1024)).toFixed(2)} МБ/с`;
}

interface ConnectionProps {
  ready: boolean;
  noNodes: boolean;
  status: ProxyStatus | null;
  busy: boolean;
  toggling: boolean;
  traffic?: TrafficStats | null;
  onToggle: () => void;
}

export function VpnConnection({ ready, noNodes, status, busy, toggling, traffic, onToggle }: ConnectionProps) {
  const { myVpnRunning, reconnecting, proxyProtectionActive, systemProxyEnabled, myVpnPort, tunActive } = status ?? {};
  const canStop = Boolean(myVpnRunning || reconnecting || systemProxyEnabled || proxyProtectionActive);
  const connection = reconnecting
    ? { tone: 'warn', label: 'Переподключение' }
    : proxyProtectionActive
      ? { tone: 'warn', label: 'Системный прокси удерживается' }
      : myVpnRunning && tunActive
        ? { tone: 'ok', label: 'TUN + Kill Switch активен' }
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
          {myVpnRunning
            ? tunActive
              ? 'Весь трафик ОС идёт через TUN (strict_route Kill Switch).'
              : myVpnPort
                ? `Системный прокси включён · 127.0.0.1:${myVpnPort}`
                : 'Системный прокси включён'
            : 'Подключение через системный прокси или TUN.'}
        </p>
      )}
      {myVpnRunning && traffic && (
        <div className="traffic-strip mono" aria-label="Трафик сессии">
          <span>↓ {formatRate(traffic.downBps)}</span>
          <span>↑ {formatRate(traffic.upBps)}</span>
          <span className="muted">Сессия: ↓ {formatBytes(traffic.totalDown)} / ↑ {formatBytes(traffic.totalUp)}</span>
        </div>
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
      ? { tone: 'ok', text: report.subscription.latencyMs != null ? `Доступна · ${report.subscription.latencyMs} мс` : 'Доступна' }
      : report && { tone: 'err', text: report.subscription.error || 'Подписка недоступна' } },
    { label: 'Узлы Gcore', result: report && summarizeNodes(report.nodes) },
    { label: 'Запрос через локальный прокси', result: report && (
      proxy ? { tone: proxy.ok ? 'ok' : 'err', text: proxy.ok ? (proxy.latencyMs != null ? `Ответ получен · ${proxy.latencyMs} мс` : 'Ответ получен') : proxy.error || 'Нет ответа' }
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

interface LeakTestCardProps {
  proxyRunning: boolean;
  busy: boolean;
  checking: boolean;
  report: LeakTestReport | null;
  onRun: () => void;
}

export function VpnLeakTest({ proxyRunning, busy, checking, report, onRun }: LeakTestCardProps) {
  return (
    <section className="card" aria-labelledby="vpn-leak-title">
      <div className="row-wrap vpn-diagnostics-header">
        <h2 id="vpn-leak-title">Проверка утечек (Leak Test)</h2>
        <button className="sm" aria-busy={checking} disabled={busy || !proxyRunning} onClick={onRun}>
          {checking ? 'Проверяем…' : 'Проверить утечки'}
        </button>
      </div>
      {!report ? (
        <p className="muted">Сравнивает внешний IPv4 напрямую и через VPN, проверяет прямой IPv6, DNS через туннель и TLS 1.3.</p>
      ) : (
        <dl className="vpn-checks leak-checks">
          {report.items.map((item) => (
            <div key={item.id}>
              <dt>{item.label}</dt>
              <dd className={item.status === 'ok' ? 'ok' : item.status === 'warn' ? 'warn' : 'err'}>
                {item.detail}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

interface SpeedTestCardProps {
  proxyRunning: boolean;
  running: boolean;
  sizeMb: SpeedTestSizeMb;
  direction: SpeedTestDirection;
  result: SpeedTestResult | null;
  onSizeChange: (size: SpeedTestSizeMb) => void;
  onDirectionChange: (dir: SpeedTestDirection) => void;
  onStart: () => void;
  onCancel: () => void;
}

export function VpnSpeedTest({
  proxyRunning,
  running,
  sizeMb,
  direction,
  result,
  onSizeChange,
  onDirectionChange,
  onStart,
  onCancel,
}: SpeedTestCardProps) {
  return (
    <section className="card" aria-labelledby="vpn-speed-title">
      <div className="row-wrap vpn-diagnostics-header">
        <h2 id="vpn-speed-title">Тест скорости</h2>
        {running ? (
          <button className="sm danger" onClick={onCancel}>Отмена</button>
        ) : (
          <button className="sm" disabled={!proxyRunning} onClick={onStart}>Запустить тест</button>
        )}
      </div>
      <div className="row-wrap">
        <label className="inline-field">
          <span className="muted">Объём</span>
          <select aria-label="Объём теста скорости" value={sizeMb} disabled={running} onChange={e => onSizeChange(Number(e.target.value) as SpeedTestSizeMb)}>
            <option value={1}>1 МБ</option>
            <option value={5}>5 МБ</option>
            <option value={10}>10 МБ</option>
            <option value={25}>25 МБ</option>
          </select>
        </label>
        <label className="inline-field">
          <span className="muted">Направление</span>
          <select aria-label="Направление теста скорости" value={direction} disabled={running} onChange={e => onDirectionChange(e.target.value as SpeedTestDirection)}>
            <option value="both">Туда и обратно</option>
            <option value="download">Только download</option>
            <option value="upload">Только upload</option>
          </select>
        </label>
      </div>
      {running && <p className="muted">Выполняется тест скорости ({sizeMb} МБ) через туннель…</p>}
      {!running && result && (
        result.canceled ? (
          <p className="muted">Тест скорости отменён.</p>
        ) : result.ok ? (
          <dl className="vpn-checks">
            <div><dt>Пинг (медиана)</dt><dd className="ok">{result.pingMs != null ? `${result.pingMs} мс` : '—'}</dd></div>
            <div><dt>Download</dt><dd className="ok">{result.downloadMbps != null ? `${result.downloadMbps} Мбит/с` : '—'}</dd></div>
            <div><dt>Upload</dt><dd className="ok">{result.uploadMbps != null ? `${result.uploadMbps} Мбит/с` : '—'}</dd></div>
          </dl>
        ) : (
          <p className="err">{result.error || 'Не удалось выполнить тест скорости.'}</p>
        )
      )}
    </section>
  );
}
