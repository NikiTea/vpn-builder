import { ServicePicker } from './ServicePicker';
import { RecoveryDetails } from './components/RecoveryDetails';
import React, { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  LeakTestReport,
  ProxyStatus,
  PublicIpInfo,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
  TrafficStats,
} from '../../shared/types';
import type { DirectVpnChecks, ProxyCheck } from './vpnDiagnostics';
import { MOTION_DISCLOSURE, MOTION_ENTER, MOTION_SPRING_PRESS, MOTION_SWAP } from './lib/motionTokens';
import { DsSelect } from './components/DsSelect';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

export function formatRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 КБ/с';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} КБ/с`;
  return `${(bps / (1024 * 1024)).toFixed(2)} МБ/с`;
}

const TrafficStrip = React.memo(function TrafficStrip({
  active,
  externalTraffic,
}: {
  active: boolean;
  externalTraffic?: TrafficStats | null;
}) {
  const [liveTraffic, setLiveTraffic] = useState<TrafficStats | null>(null);

  useEffect(() => {
    if (!active) {
      setLiveTraffic(null);
      return;
    }
    if (typeof window === 'undefined' || !window.vpnApi?.onTraffic) return;
    const unsub = window.vpnApi.onTraffic((stats) => {
      setLiveTraffic(stats);
    });
    return () => {
      unsub();
    };
  }, [active]);

  const traffic = externalTraffic ?? liveTraffic;

  return (
    <AnimatePresence initial={false}>
      {active && traffic && (
        <motion.div
          key="traffic-strip"
          className="traffic-strip mono"
          aria-label="Трафик сессии"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={MOTION_DISCLOSURE}
          style={{ overflow: 'hidden' }}
        >
          <span>↓ {formatRate(traffic.downBps)}</span>
          <span>↑ {formatRate(traffic.upBps)}</span>
          <span className="muted">Сессия: ↓ {formatBytes(traffic.totalDown)} / ↑ {formatBytes(traffic.totalUp)}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

interface ConnectionProps {
  ready: boolean;
  noNodes: boolean;
  status: ProxyStatus | null;
  busy: boolean;
  toggling: boolean;
  traffic?: TrafficStats | null;
  connectionMode?: 'proxy' | 'tun';
  elevated?: boolean;
  nodes?: Array<[string, string]>;
  selectedNodeTag?: string;
  publicIp?: PublicIpInfo | null;
  checkingPublicIp?: boolean;
  onCheckPublicIp?: () => void;
  onSelectNode?: (tag: string) => void;
  onChangeMode?: (mode: 'proxy' | 'tun') => void;
  onRelaunchElevated?: () => void;
  onToggle: () => void;
}

export function VpnConnection({
  ready,
  noNodes,
  status,
  busy,
  toggling,
  traffic,
  connectionMode = 'proxy',
  elevated = true,
  nodes = [],
  selectedNodeTag = 'auto',
  publicIp = null,
  checkingPublicIp = false,
  onCheckPublicIp,
  onSelectNode,
  onChangeMode,
  onRelaunchElevated,
  onToggle,
}: ConnectionProps) {
  const { myVpnRunning, reconnecting, proxyProtectionActive, systemProxyEnabled, myVpnPort, tunActive } = status ?? {};
  const health = status?.nodeHealth;
  const pool = health?.nodes ?? nodes.map(([ip, name], index) => ({ tag: 'node-' + (index + 1), ip, name }));
  const mode = health?.mode ?? selectedNodeTag;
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

  const isPulsing = Boolean(myVpnRunning || reconnecting || toggling);
  const buttonStateKey = reconnecting ? 'reconnecting' : canStop ? 'stop' : 'start';
  const buttonLabel = reconnecting ? 'Отменить переподключение' : canStop ? 'Отключить VPN' : 'Запустить мой VPN';

  return (
    <section className="card vpn-connection" aria-labelledby="vpn-connection-title">
      <h2 id="vpn-connection-title">Подключение на этом компьютере</h2>
      <div role="status">
        <motion.span
          key={connection.label}
          className={`badge ${connection.tone}`}
          initial={MOTION_SWAP.initial}
          animate={MOTION_SWAP.animate}
          transition={MOTION_SWAP.transition}
        >
          <span className={`dot ${isPulsing ? 'status-dot-pulse' : ''}`} />
          {connection.label}
        </motion.span>
      </div>
      {status?.recovery && <RecoveryDetails key={status.recovery.session + status.recovery.phase} report={status.recovery} />}
      {proxyProtectionActive ? (
        <p className="warn">Отключите VPN, чтобы восстановить прежние настройки системного прокси.</p>
      ) : (
        <p className="muted">
          {myVpnRunning
            ? tunActive
              ? 'TUN обрабатывает трафик по правилам маршрутизации.'
              : myVpnPort
                ? `Системный прокси включён · 127.0.0.1:${myVpnPort}`
                : 'Системный прокси включён'
            : 'Подключение через системный прокси или TUN.'}
        </p>
      )}
      <TrafficStrip active={Boolean(myVpnRunning)} externalTraffic={traffic} />
      {onCheckPublicIp && (
        <div
          className="kv-row"
          style={{ alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px' }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              Внешний IP {publicIp ? (publicIp.viaProxy ? '(через VPN)' : '(напрямую)') : ''}
            </span>
            {checkingPublicIp ? (
              <span className="muted" style={{ fontSize: 13 }}>Определяем IP и страну…</span>
            ) : publicIp?.ok ? (
              <span className="mono" style={{ fontSize: 13, wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                {publicIp.countryCode ? `[${publicIp.countryCode}] ` : ''}
                {publicIp.ip}
                {publicIp.country ? ` · ${publicIp.country}` : ''}
                {publicIp.isp ? ` · ${publicIp.isp}` : ''}
              </span>
            ) : publicIp?.error ? (
              <span className="err" style={{ fontSize: 12.5 }}>{publicIp.error}</span>
            ) : (
              <span className="muted" style={{ fontSize: 12.5 }}>Нажмите «Проверить IP», чтобы увидеть текущую локацию</span>
            )}
          </div>
          <button
            className="sm"
            type="button"
            disabled={busy || checkingPublicIp}
            aria-busy={checkingPublicIp}
            onClick={onCheckPublicIp}
          >
            {checkingPublicIp ? '…' : publicIp ? 'Обновить IP' : 'Проверить IP'}
          </button>
        </div>
      )}
      {!ready && <p className="warn">Завершите настройку Cloudflare и Gcore в мастере.</p>}
      {ready && noNodes && <p className="warn">Для запуска добавьте IP-адрес Gcore в разделе «Настройки и IP».</p>}
      {onChangeMode && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div className="ds-segmented" role="radiogroup" aria-label="Режим подключения VPN">
            {(
              [
                { id: 'proxy', label: 'Proxy (прокси)' },
                { id: 'tun', label: 'TUN + Kill Switch' },
              ] as const
            ).map((m) => {
              const active = connectionMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy || canStop}
                  className={`ds-segmented-item ${active ? 'is-active' : ''}`}
                  onClick={() => onChangeMode(m.id)}
                >
                  {active && <span className="ds-segmented-bg" />}
                  <span className="ds-segmented-label">{m.label}</span>
                </button>
              );
            })}
          </div>
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.4 }}>
            {connectionMode === 'tun'
              ? elevated
                ? 'TUN: перехватывает весь трафик ОС (игры, терминал, Discord, UDP) и защищает от утечек через Kill Switch.'
                : 'TUN: перехватывает весь трафик ОС (игры, терминал, Discord, UDP) и защищает от утечек. При нажатии «Запустить мой VPN» Windows один раз запросит пароль администратора — ваши профили и настройки останутся на месте.'
              : 'Proxy: подходит для браузеров и большинства программ без прав администратора. Не перехватывает системный UDP и игры.'}
          </p>
        </div>
      )}
      {onSelectNode && pool.length > 0 && (
        <div className="vpn-node-picker">
          <span className="muted">Сервер Gcore</span>
          <DsSelect
            value={mode === 'priority' || pool.some(node => node.tag === mode) ? mode : 'auto'}
            onValueChange={onSelectNode}
            disabled={busy || reconnecting || (myVpnRunning && !health)}
            ariaLabel="Выбор сервера Gcore"
            options={[
              { value: 'auto', label: 'Авто (лучший пинг)' },
              { value: 'priority', label: 'По приоритету списка' },
              ...pool.map(({ tag, ip, name }) => {
                const delay = health?.delays[tag];
                const base = name ? `${name} (${ip})` : ip;
                const suffix = delay ? ` · ${delay} мс` : delay === null ? ' · Нет ответа' : '';
                return { value: tag, label: base + suffix };
              }),
            ]}
          />
          {myVpnRunning && !reconnecting && <ActiveNode status={status} />}
        </div>
      )}
      <div className="row-wrap">
        <motion.button
          className={canStop ? 'danger' : 'primary'}
          aria-busy={toggling}
          disabled={busy || !status || (!canStop && (!ready || noNodes))}
          onClick={onToggle}
          whileTap={busy ? undefined : { scale: 0.97 }}
          transition={MOTION_SPRING_PRESS}
        >
          <motion.span
            key={buttonStateKey}
            initial={MOTION_SWAP.initial}
            animate={MOTION_SWAP.animate}
            transition={MOTION_SWAP.transition}
            style={{ display: 'inline-flex', alignItems: 'center' }}
          >
            {buttonLabel}
          </motion.span>
        </motion.button>
      </div>
    </section>
  );
}

export function ActiveNode({ status }: { status: ProxyStatus | null }) {
  const health = status?.nodeHealth;
  const active = health?.active;
  const delay = active && health?.delays[active.tag];
  const message = {
    checking: 'Проверяем узел…',
    ready: '',
    degraded: 'Узел не отвечает',
    unavailable: 'Ищем рабочий узел',
    offline: 'Нет сети',
    unknown: 'Нет данных от ядра',
  }[health?.phase ?? 'checking'];
  return <><div className="vpn-active-node" role="status" aria-live="polite">
    {active && <span title={active.ip}>{active.name || active.ip}</span>}
    {delay && <span>{delay} мс</span>}
    {message && <span className={health?.phase === 'checking' ? 'muted' : 'warn'}>{message}</span>}
    {health?.checkedAt && <span className="muted">Резервов · {health.reserves}</span>}
  </div>{status && <ServicePicker status={status} />}</>;
}

export function VpnRules({ status, busy, onRetry }: {
  status: ProxyStatus; busy: boolean; onRetry: () => void;
}) {
  const { rules } = status;
  if (!rules || !status.myVpnRunning || status.reconnecting) return null;
  const labels = { off: 'Выключена', active: 'Включена', unavailable: 'Список недоступен' };
  const failed = rules.ads === 'unavailable' || rules.geoIp === 'unavailable';
  return <section className="card vpn-rules" aria-label="Правила подключения">
    <div className="row-wrap">
      <h2>Правила подключения</h2>
      {failed && <button className="ds-btn" disabled={busy} onClick={onRetry}>
        <RefreshCw size={15} aria-hidden />Повторить загрузку
      </button>}
    </div>
    <div className="row-wrap" role="status">
      <span className={rules.ads === 'unavailable' ? 'warn' : ''}>Блокировка рекламы · {labels[rules.ads]}</span>
      <span className={rules.geoIp === 'unavailable' ? 'warn' : ''}>Маршрутизация по IP России · {labels[rules.geoIp]}</span>
    </div>
    {failed && <p className="muted">VPN работает без недоступных списков. Повторная загрузка временно отключит VPN{status.killSwitchActive ? ' и Kill Switch' : ''}.</p>}
  </section>;
}

interface SubscriptionProps {
  title?: string;
  busy?: boolean;
  onPublish?: (title: string) => void;
  url: string;
  qr: string | null;
  copied: boolean;
  onCopy: () => void;
}

export function VpnSubscription({ url, qr, copied, onCopy, title = '', busy, onPublish }: SubscriptionProps) {
  const [name, setName] = useState(title);
  useEffect(() => setName(title), [title]);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState('');
  async function openHiddify() {
    setOpening(true);
    setMessage('');
    try {
      const result = await window.vpnApi.openHiddify();
      setMessage(result.ok ? 'Подтвердите добавление профиля в Hiddify.' : result.error || 'Проверьте установку Hiddify.');
    } catch {
      setMessage('Не удалось открыть Hiddify. Скопируйте ссылку и добавьте её вручную.');
    } finally {
      setOpening(false);
    }
  }

  return (
    <section className="card" aria-labelledby="vpn-subscription-title">
      <h2 id="vpn-subscription-title">Ваша ссылка подписки</h2>
      {onPublish && <details>
        <summary>Настройки подписки</summary>
        <label>Имя профиля<input value={name} maxLength={80} disabled={busy} onChange={event => setName(event.target.value)} /></label>
        <p className="muted">Обновление в клиенте каждые 12 часов. После публикации телефон получает новые IP по прежней ссылке. Клиент должен поддерживать автообновление подписок.</p>
        <button disabled={busy} onClick={() => onPublish(name)}>Проверить и опубликовать</button>
      </details>}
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
          <button className="ds-btn ds-btn-primary" disabled={opening} aria-busy={opening} onClick={openHiddify}>
            <ExternalLink size={16} aria-hidden />{opening ? 'Открываем…' : 'Открыть в Hiddify'}
          </button>
          {message && <p role="status">{message}</p>}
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
  const rows = report?.steps ? [
    ...report.steps.map(step => ({ label: step.label, result: {
      tone: step.status === 'ok' ? 'ok' : step.status === 'fail' ? 'err' : 'muted', text: step.detail,
    } })),
    { label: 'Запрос через туннель', result: proxy
      ? { tone: proxy.ok ? 'ok' : 'err', text: proxy.ok ? 'Ответ HTTP 204 получен.' : proxy.error || 'Нет ответа.' }
      : { tone: 'muted', text: 'Запустите VPN для проверки.' } },
  ] : [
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
        {!checking && report && <p className="muted vpn-check-advice">{report.steps ? report.steps.find(step => step.status === 'fail')?.detail : diagnosticAdvice(report, proxy, proxyRunning)}</p>}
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
      <AnimatePresence mode="wait" initial={false}>
        {!report ? (
          <motion.p
            key="leak-empty"
            className="muted"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={MOTION_ENTER}
          >
            Сравнивает внешний IPv4 напрямую и через VPN, проверяет прямой IPv6, DNS через туннель и TLS 1.3.
          </motion.p>
        ) : (
          <motion.dl
            key="leak-report"
            className="vpn-checks leak-checks"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={MOTION_ENTER}
          >
            {report.items.map((item) => (
              <div key={item.id}>
                <dt>{item.label}</dt>
                <dd className={item.status === 'ok' ? 'ok' : item.status === 'warn' ? 'warn' : 'err'}>
                  {item.detail}
                </dd>
              </div>
            ))}
          </motion.dl>
        )}
      </AnimatePresence>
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
        <div className="inline-field">
          <span className="muted">Объём</span>
          <DsSelect
            compact
            ariaLabel="Объём теста скорости"
            value={String(sizeMb)}
            disabled={running}
            onValueChange={(v) => onSizeChange(Number(v) as SpeedTestSizeMb)}
            options={[
              { value: '1', label: '1 МБ' },
              { value: '5', label: '5 МБ' },
              { value: '10', label: '10 МБ' },
              { value: '25', label: '25 МБ' },
            ]}
          />
        </div>
        <div className="inline-field">
          <span className="muted">Направление</span>
          <DsSelect
            compact
            ariaLabel="Направление теста скорости"
            value={direction}
            disabled={running}
            onValueChange={(v) => onDirectionChange(v as SpeedTestDirection)}
            options={[
              { value: 'both', label: 'Туда и обратно' },
              { value: 'download', label: 'Только download' },
              { value: 'upload', label: 'Только upload' },
            ]}
          />
        </div>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {running ? (
          <motion.div
            key="speed-running"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={MOTION_ENTER}
            className="shimmer-status"
          >
            <p className="muted">Выполняется тест скорости ({sizeMb} МБ) через туннель…</p>
            <div className="shimmer-bar" aria-hidden="true" />
          </motion.div>
        ) : result ? (
          <motion.div
            key="speed-result"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={MOTION_ENTER}
          >
            {result.canceled ? (
              <p className="muted">Тест скорости отменён.</p>
            ) : result.ok ? (
              <dl className="vpn-checks">
                <div><dt>Пинг (медиана)</dt><dd className="ok">{result.pingMs != null ? `${result.pingMs} мс` : '—'}</dd></div>
                <div><dt>Download</dt><dd className="ok">{result.downloadMbps != null ? `${result.downloadMbps} Мбит/с` : '—'}</dd></div>
                <div><dt>Upload</dt><dd className="ok">{result.uploadMbps != null ? `${result.uploadMbps} Мбит/с` : '—'}</dd></div>
              </dl>
            ) : (
              <p className="err">{result.error || 'Не удалось выполнить тест скорости.'}</p>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
