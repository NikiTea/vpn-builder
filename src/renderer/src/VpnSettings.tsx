import React, { useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  HardDriveDownload,
  KeyRound,
  Plus,
  RefreshCw,
  Route,
  ScanSearch,
  Server,
  Shield,
  Trash2,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import type {
  BuilderState,
  GcoreNodeTestResult,
  ProxyStatus,
  UpdateInfo,
} from '../../shared/types';
import {
  MOTION_DISCLOSURE,
  MOTION_ENTER,
  MOTION_SPRING_NAV,
  MOTION_SWAP,
  MOTION_TAB,
} from './lib/motionTokens';
import { DsSelect } from './components/DsSelect';
import { I18N, resolveLocale } from './lib/i18n';

export type SettingsSection = 'nodes' | 'access' | 'security' | 'routing' | 'backup';

export interface VpnSettingsProps {
  state: BuilderState | null;
  status: ProxyStatus | null;
  panelUrl: string;
  oauthLoggedIn: boolean;
  busy: boolean;
  action: string;
  stateLocked: boolean;
  noNodes: boolean;
  nodeTests: Record<string, GcoreNodeTestResult>;
  copiedKey: string | null;
  newIp: string;
  ipError: boolean;
  newIpName: string;
  confirmRotate: boolean;
  portablePass: string;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  scanCustomIps: string;
  scanningIps: boolean;
  scanResults: GcoreNodeTestResult[];
  selectedScanIps: Set<string>;
  scanSkipped: number;
  directDomainsText: string;
  directAppsText?: string;
  chainProxyDraft?: string;
  configPreview?: string | null;
  loadingConfigPreview?: boolean;
  downloadingUpdate?: boolean;
  upgradingBpb?: boolean;
  elevated?: boolean;
  onCopy: (key: string, value: string) => void;
  onUpdateStateField: (patch: Partial<BuilderState>) => void;
  onSecuritySetting: (patch: {
    dnsUpstream?: 'cloudflare' | 'quad9' | 'adguard';
    strictTls13?: boolean;
    utlsFingerprint?: 'chrome' | 'firefox' | 'safari' | 'randomized';
    tlsFragment?: 'off' | 'fragment' | 'record';
    adBlock?: boolean;
    splitMode?: 'all' | 'foreign';
    directDomains?: string[];
    directApps?: string[];
    appsSplitMode?: 'exclude' | 'include';
    chainProxyUrl?: string;
    connectionMode?: 'proxy' | 'tun';
  }) => void;
  onSetChainProxyDraft?: (value: string) => void;
  onLoadConfigPreview?: () => void;
  onSetConfirmRotate: (value: boolean) => void;
  onRotateKeys: () => void;
  onSetPortablePass: (value: string) => void;
  onExportPortable: () => void;
  onImportPortable: () => void;
  onBackup: () => void;
  onRestore: () => void;
  onCheckUpdates: () => void;
  onDownloadUpdate?: () => void;
  onUpgradeBpb?: () => void;
  onExportDiagnostics?: () => void;
  onPickDirectApp?: () => void;
  onRelaunchElevated?: () => void;
  onSetDirectDomainsText: (value: string) => void;
  onSetDirectAppsText?: (value: string) => void;
  onRunNodePing: () => void;
  onRedeployWithIps: () => void;
  onLoadAllCountries?: () => void;
  onSetNewIp: (value: string) => void;
  onSetNewIpName: (value: string) => void;
  onAddIp: () => void;
  onRemoveIp: (index: number) => void;
  onSetScanCustomIps: (value: string) => void;
  onScanCleanIps: () => void;
  onApplyScannedNodes: (items: GcoreNodeTestResult[]) => void;
  onToggleScanIp: (ip: string, checked: boolean) => void;
}

const NAV_ITEMS: Array<{
  id: SettingsSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string; size?: number }>;
}> = [
  { id: 'nodes', label: 'Подключение и Gcore IP', shortLabel: 'Gcore IP', icon: Server },
  { id: 'access', label: 'Данные и доступы', shortLabel: 'Доступы', icon: KeyRound },
  { id: 'security', label: 'Безопасность и шифрование', shortLabel: 'Безопасность', icon: Shield },
  { id: 'routing', label: 'Маршрутизация', shortLabel: 'Маршруты', icon: Route },
  { id: 'backup', label: 'Резервная копия и обновления', shortLabel: 'Бэкап', icon: HardDriveDownload },
];

function formatPingErrorShort(err?: string): string {
  if (!err) return 'Ошибка';
  if (/^\d+:error:|ERR_TLS|CERT_|SSL|handshake|wrong version/i.test(err)) return 'TLS ошибка';
  if (err.length > 24) return `${err.slice(0, 22)}…`;
  return err;
}

function PingBadge({ result }: { result?: GcoreNodeTestResult }) {
  const key = !result ? 'idle' : !result.ok ? `err-${result.error}` : `ok-${result.latencyMs}`;
  const content = !result ? (
    <span className="ping-pill ping-idle">Не проверен</span>
  ) : !result.ok ? (
    <span className="ping-pill ping-bad" title={result.error || 'Ошибка'}>
      <span className="ping-dot" />
      {formatPingErrorShort(result.error)}
    </span>
  ) : (
    <span className={`ping-pill ${(result.latencyMs ?? 0) < 150 ? 'ping-good' : (result.latencyMs ?? 0) <= 350 ? 'ping-warn' : 'ping-bad'}`}>
      <span className="ping-dot" />
      {result.latencyMs ?? 0} мс{result.httpStatus ? ` · HTTP ${result.httpStatus}` : ''}
    </span>
  );

  return (
    <motion.span
      key={key}
      initial={MOTION_SWAP.initial}
      animate={MOTION_SWAP.animate}
      transition={MOTION_SWAP.transition}
      style={{ display: 'inline-flex' }}
    >
      {content}
    </motion.span>
  );
}

export function VpnSettings(props: VpnSettingsProps) {
  const {
    state,
    status,
    panelUrl,
    oauthLoggedIn,
    busy,
    action,
    stateLocked,
    noNodes,
    nodeTests,
    copiedKey,
    newIp,
    ipError,
    newIpName,
    confirmRotate,
    portablePass,
    updateInfo,
    checkingUpdate,
    scanCustomIps,
    scanningIps,
    scanResults,
    selectedScanIps,
    scanSkipped,
    directDomainsText,
    directAppsText = '',
    chainProxyDraft = '',
    configPreview = null,
    loadingConfigPreview = false,
    downloadingUpdate = false,
    upgradingBpb = false,
    elevated = true,
    onCopy,
    onUpdateStateField,
    onSecuritySetting,
    onSetChainProxyDraft,
    onLoadConfigPreview,
    onSetConfirmRotate,
    onRotateKeys,
    onSetPortablePass,
    onExportPortable,
    onImportPortable,
    onBackup,
    onRestore,
    onCheckUpdates,
    onDownloadUpdate,
    onUpgradeBpb,
    onExportDiagnostics,
    onPickDirectApp,
    onRelaunchElevated,
    onSetDirectDomainsText,
    onSetDirectAppsText,
    onRunNodePing,
    onRedeployWithIps,
    onLoadAllCountries,
    onSetNewIp,
    onSetNewIpName,
    onAddIp,
    onRemoveIp,
    onSetScanCustomIps,
    onScanCleanIps,
    onApplyScannedNodes,
    onToggleScanIp,
  } = props;

  const [activeTab, setActiveTab] = useState<SettingsSection>('nodes');
  const [hotkeyDraft, setHotkeyDraft] = useState<string>(state?.hotkey ?? 'CommandOrControl+Shift+V');
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [showChainProxy, setShowChainProxy] = useState(false);

  useEffect(() => {
    setHotkeyDraft(state?.hotkey ?? 'CommandOrControl+Shift+V');
  }, [state?.hotkey]);
  const locale = resolveLocale(state?.language || 'auto');
  const tr = I18N[locale];
  const localizedNav = [
    { ...NAV_ITEMS[0], label: tr.navNodes },
    { ...NAV_ITEMS[1], label: tr.navAccess },
    { ...NAV_ITEMS[2], label: tr.navSecurity },
    { ...NAV_ITEMS[3], label: tr.navRouting },
    { ...NAV_ITEMS[4], label: tr.navBackup },
  ];

  const vpnActiveLock =
    busy ||
    !!status?.myVpnRunning ||
    !!status?.systemProxyEnabled ||
    !!status?.reconnecting ||
    !!status?.proxyProtectionActive;

  return (
    <Tabs.Root
      className="settings-shell"
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as SettingsSection)}
      orientation="vertical"
      data-desktop=""
    >
      <aside className="settings-sidebar" aria-label="Разделы настроек">
        <Tabs.List className="settings-nav" aria-label="Навигация по настройкам">
          {localizedNav.map(({ id, label, icon: IconComponent }) => {
            const isActive = activeTab === id;
            return (
              <Tabs.Trigger
                key={id}
                value={id}
                className="settings-nav-item"
                onClick={() => setActiveTab(id)}
              >
                {isActive && (
                  <motion.span
                    layoutId="settings-active-tab"
                    className="settings-nav-indicator"
                    transition={MOTION_SPRING_NAV}
                  />
                )}
                <IconComponent className="settings-nav-icon" size={16} />
                <span className="settings-nav-label">{label}</span>
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>
      </aside>

      <div className="settings-content">
        {/* 1. Подключение и Gcore IP */}
        <Tabs.Content value="nodes" asChild>
          <motion.div
            key="tab-nodes"
            className="settings-pane"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={MOTION_TAB}
          >
          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Gcore IP-адреса и пинг</h2>
                <p className="ds-subtitle">
                  Управляйте чистыми узлами Gcore CDN, проверяйте TLS-задержку и обновляйте конфигурацию воркера.
                </p>
              </div>
              <div className="ds-actions">
                <button
                  className="ds-btn ds-btn-primary"
                  aria-busy={busy && action === 'test'}
                  disabled={busy || !state?.gcoreDomain}
                  onClick={onRunNodePing}
                >
                  <Activity size={14} />
                  Проверить задержку (TLS)
                </button>
                <button
                  className="ds-btn"
                  aria-busy={busy && action === 'update'}
                  disabled={busy || !oauthLoggedIn}
                  onClick={onRedeployWithIps}
                >
                  <RefreshCw size={14} />
                  Обновить воркер с этими IP
                </button>
                {onLoadAllCountries && (
                  <button
                    className="ds-btn"
                    disabled={busy}
                    onClick={onLoadAllCountries}
                  >
                    <Plus size={14} />
                    Загрузить все страны (17)
                  </button>
                )}
              </div>
            </div>

            <div className="ds-table-wrap">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th style={{ width: '28%' }}>IP-адрес</th>
                    <th>Имя узла</th>
                    <th style={{ width: '24%' }}>Статус / Пинг</th>
                    <th style={{ width: 48 }} aria-label="Действия" />
                  </tr>
                </thead>
                <tbody>
                  {state?.nodes.map(([ip, name], index) => {
                    const t = nodeTests[ip];
                    return (
                      <tr key={`${ip}-${index}`}>
                        <td className="ds-mono">{ip}</td>
                        <td className="ds-node-name">{name}</td>
                        <td>
                          <PingBadge result={t} />
                        </td>
                        <td className="ds-td-action">
                          <button
                            className="ds-icon-btn ds-icon-btn-danger"
                            disabled={busy || state.nodes.length === 1}
                            aria-label={`Удалить ${ip}`}
                            title={state.nodes.length === 1 ? 'Нельзя удалить последний узел' : `Удалить ${ip}`}
                            onClick={() => onRemoveIp(index)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {noNodes && (
              <p className="ds-note ds-note-warn">Добавьте IP-адрес Gcore для запуска VPN и Telegram-прокси.</p>
            )}
            {state?.nodes.length === 1 && (
              <p className="ds-note">Чтобы заменить последний IP-адрес, сначала добавьте новый.</p>
            )}

            <div className="ds-divider" />

            <div className="ds-add-ip-bar">
              <input
                type="text"
                className="ds-input ds-mono"
                aria-label="Новый Gcore IPv4"
                placeholder="Новый Gcore IPv4 (напр. 92.223.84.84)"
                value={newIp}
                aria-invalid={ipError}
                aria-describedby={ipError ? 'ip-error' : undefined}
                onChange={(e) => onSetNewIp(e.target.value)}
              />
              <input
                type="text"
                className="ds-input"
                aria-label="Имя узла"
                placeholder="Имя узла (опц.)"
                value={newIpName}
                onChange={(e) => onSetNewIpName(e.target.value)}
              />
              <button
                className="ds-btn ds-btn-primary ds-add-btn"
                disabled={busy || !newIp.trim()}
                onClick={onAddIp}
              >
                <Plus size={14} />
                Добавить
              </button>
            </div>
            {ipError && (
              <p className="ds-error-text" role="alert" id="ip-error">
                Введите IPv4 из четырёх чисел от 0 до 255 без ведущих нулей, например 92.223.84.84.
              </p>
            )}
          </section>

          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Сканер Clean IP</h2>
                <p className="ds-subtitle">
                  Проверяет TLS-рукопожатие и реальный HTTP-ответ вашего Gcore-домена (порт 443, отсеивает 503 Default Vhost и 403 WAAP) для до 30 публичных IPv4.
                </p>
              </div>
              <div className="ds-actions">
                <button
                  className="ds-btn ds-btn-primary"
                  disabled={scanningIps || busy || !state?.gcoreDomain}
                  aria-busy={scanningIps}
                  onClick={onScanCleanIps}
                >
                  <ScanSearch size={14} />
                  {scanningIps ? 'Сканируем…' : 'Сканировать Clean IP'}
                </button>
              </div>
            </div>

            <textarea
              className="ds-textarea ds-mono"
              aria-label="Дополнительные IPv4 для сканирования"
              placeholder="Дополнительные IPv4 через пробел или новую строку (опц.)"
              value={scanCustomIps}
              disabled={scanningIps || busy}
              onChange={(e) => onSetScanCustomIps(e.target.value)}
            />

            {scanResults.some((r) => r.ok) && (
              <div className="ds-actions">
                <button
                  className="ds-btn"
                  disabled={busy}
                  onClick={() => onApplyScannedNodes(scanResults.filter((r) => r.ok).slice(0, 3))}
                >
                  Авто топ-3
                </button>
                <button
                  className="ds-btn ds-btn-primary"
                  disabled={busy || selectedScanIps.size === 0}
                  onClick={() => onApplyScannedNodes(scanResults.filter((r) => r.ok && selectedScanIps.has(r.ip)))}
                >
                  Применить выбранные ({selectedScanIps.size})
                </button>
              </div>
            )}

            <AnimatePresence initial={false}>
              {scanningIps && (
                <motion.div
                  key="scan-shimmer"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={MOTION_DISCLOSURE}
                  className="shimmer-status"
                  style={{ overflow: 'hidden' }}
                >
                  <p className="ds-note">Проверяем TLS-рукопожатие кандидатов Clean IP…</p>
                  <div className="shimmer-bar" aria-hidden="true" />
                </motion.div>
              )}
            </AnimatePresence>

            {scanSkipped > 0 && (
              <p className="ds-note">Пропущено приватных/зарезервированных адресов: {scanSkipped}</p>
            )}

            <AnimatePresence initial={false}>
            {scanResults.length > 0 && (
              <motion.div
                key="scan-results"
                className="ds-table-wrap"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={MOTION_ENTER}
              >
                <table className="ds-table">
                  <thead>
                    <tr>
                      <th style={{ width: 36 }} aria-label="Выбор" />
                      <th style={{ width: '28%' }}>IP-адрес</th>
                      <th>Метка</th>
                      <th style={{ width: '24%' }}>Задержка</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scanResults.map((r) => (
                      <tr key={r.ip}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Выбрать ${r.ip}`}
                            disabled={!r.ok || busy}
                            checked={selectedScanIps.has(r.ip)}
                            onChange={(e) => onToggleScanIp(r.ip, e.target.checked)}
                          />
                        </td>
                        <td className="ds-mono">{r.ip}</td>
                        <td className="ds-node-name">{r.name}</td>
                        <td>
                          <PingBadge result={r} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </motion.div>
            )}
            </AnimatePresence>
          </section>
          </motion.div>
        </Tabs.Content>

        {/* 2. Данные и доступы */}
        <Tabs.Content value="access" asChild>
          <motion.div
            key="tab-access"
            className="settings-pane"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={MOTION_TAB}
          >
          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Данные и доступы</h2>
                <p className="ds-subtitle">
                  Учётные данные панели BPB, ключи протоколов VLESS/Trojan и адреса вашего развёртывания.
                </p>
              </div>
            </div>

            {state ? (
              <div className="ds-kv-list">
                {(
                  [
                    ['Панель BPB', panelUrl, false],
                    ['Логин панели', state.accEmail || '—', false],
                    ['VLESS UUID', state.vlUUID, true],
                    ['Trojan пароль', state.trPass, true],
                    ['Pages домен', state.mainDomain || '—', false],
                    ['Gcore домен', state.gcoreDomain || '—', false],
                    ['Secure Path', state.securePath, true],
                  ] as Array<[string, string, boolean]>
                ).map(([label, val, sensitive]) => {
                  const isCopied = copiedKey === label;
                  const isRevealed = !sensitive || Boolean(revealedSecrets[label]);
                  const displayVal = !val ? '—' : isRevealed ? val : '••••••••••••••••';
                  return (
                    <div key={label} className="ds-kv-item">
                      <div className="ds-kv-meta">
                        <span className="ds-kv-label">{label}</span>
                        <span className="ds-kv-value ds-mono">{displayVal}</span>
                      </div>
                      <div className="ds-actions">
                        {sensitive && val && (
                          <button
                            type="button"
                            className="ds-icon-btn"
                            aria-label={isRevealed ? `Скрыть ${label}` : `Показать ${label}`}
                            title={isRevealed ? 'Скрыть' : 'Показать'}
                            onClick={() =>
                              setRevealedSecrets((prev) => ({ ...prev, [label]: !prev[label] }))
                            }
                          >
                            {isRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        )}
                        <button
                          className="ds-btn ds-btn-ghost"
                          disabled={!val || val === '—'}
                          onClick={() => onCopy(label, val)}
                        >
                          {isCopied ? <Check size={14} /> : <Copy size={14} />}
                          {isCopied ? 'Скопировано' : 'Копировать'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="ds-note">Данные профиля ещё не загружены.</p>
            )}
          </section>

          {onLoadConfigPreview && (
            <section className="ds-card">
              <div className="ds-card-header">
                <div>
                  <h2 className="ds-title">Конфигурация sing-box (JSON)</h2>
                  <p className="ds-subtitle">
                    Просмотр сгенерированного конфига ядра для диагностики. Все UUID, пароли и секреты автоматически скрыты (***).
                  </p>
                </div>
                <div className="ds-actions">
                  <button
                    className="ds-btn"
                    disabled={busy || loadingConfigPreview}
                    aria-busy={loadingConfigPreview}
                    onClick={onLoadConfigPreview}
                  >
                    <RefreshCw size={14} />
                    {loadingConfigPreview ? 'Загрузка…' : configPreview ? 'Обновить конфиг' : 'Показать конфиг'}
                  </button>
                  {configPreview && (
                    <button
                      className="ds-btn ds-btn-primary"
                      onClick={() => onCopy('singbox-config', configPreview)}
                    >
                      {copiedKey === 'singbox-config' ? <Check size={14} /> : <Copy size={14} />}
                      {copiedKey === 'singbox-config' ? 'Скопировано' : 'Копировать JSON'}
                    </button>
                  )}
                </div>
              </div>
              {configPreview && (
                <pre
                  className="ds-textarea ds-mono"
                  style={{ maxHeight: 280, overflow: 'auto', margin: 0, whiteSpace: 'pre', fontSize: 11.5 }}
                >
                  {configPreview}
                </pre>
              )}
            </section>
          )}
          </motion.div>
        </Tabs.Content>

        {/* 3. Безопасность и шифрование */}
        <Tabs.Content value="security" asChild>
          <motion.div
            key="tab-security"
            className="settings-pane"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={MOTION_TAB}
          >
          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Устойчивость соединения</h2>
                <p className="ds-subtitle">Поведение клиента при сбоях процесса или разрыве канала.</p>
              </div>
            </div>

            <div className="ds-toggle-list">
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={state?.autoReconnect !== false}
                  disabled={vpnActiveLock}
                  onChange={(e) => onUpdateStateField({ autoReconnect: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">Автопереподключение при падении процесса</div>
                  <div className="ds-toggle-desc">Автоматически перезапускает локальный клиент sing-box при сбое.</div>
                </div>
              </label>
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={!!state?.protectSystemProxy}
                  disabled={vpnActiveLock}
                  onChange={(e) => onUpdateStateField({ protectSystemProxy: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">Не отключать системный прокси при сбое</div>
                  <div className="ds-toggle-desc">
                    Ограниченная защита: не является системным Kill Switch. Прямые соединения и DNS могут обходить прокси.
                  </div>
                </div>
              </label>
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={state?.autoFailoverIp !== false}
                  disabled={busy}
                  onChange={(e) => onUpdateStateField({ autoFailoverIp: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.failoverIpTitle}</div>
                  <div className="ds-toggle-desc">{tr.failoverIpDesc}</div>
                </div>
              </label>
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={Boolean(state?.autoFailoverProfile)}
                  disabled={busy}
                  onChange={(e) => onUpdateStateField({ autoFailoverProfile: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.failoverProfileTitle}</div>
                  <div className="ds-toggle-desc">{tr.failoverProfileDesc}</div>
                </div>
              </label>
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={Boolean(state?.killSwitch)}
                  disabled={stateLocked}
                  onChange={(e) => onUpdateStateField({ killSwitch: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.killSwitchTitle}</div>
                  <div className="ds-toggle-desc">{tr.killSwitchDesc}</div>
                </div>
              </label>
            </div>
          </section>

          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Шифрование, DNS и обход DPI</h2>
                <p className="ds-subtitle">Быстрые пресеты обхода DPI или ручная настройка TLS, uTLS и DNS-over-HTTPS.</p>
              </div>
            </div>

            <div className="ds-field ds-field-full" style={{ marginBottom: 12 }}>
              <span className="ds-field-label">Быстрые пресеты DPI (1 клик)</span>
              <div className="ds-actions" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`ds-btn ${(state?.tlsFragment || 'off') === 'off' && (state?.utlsFingerprint || 'chrome') === 'chrome' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => onSecuritySetting({ tlsFragment: 'off', strictTls13: true, utlsFingerprint: 'chrome' })}
                >
                  Стандарт (без фрагментации)
                </button>
                <button
                  type="button"
                  className={`ds-btn ${state?.tlsFragment === 'fragment' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => onSecuritySetting({ tlsFragment: 'fragment', strictTls13: true, utlsFingerprint: 'chrome' })}
                >
                  Мягкий DPI (TCP Fragment)
                </button>
                <button
                  type="button"
                  className={`ds-btn ${state?.tlsFragment === 'record' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => onSecuritySetting({ tlsFragment: 'record', strictTls13: true, utlsFingerprint: 'firefox' })}
                >
                  Жёсткий DPI (Record + Firefox)
                </button>
              </div>
            </div>

            <div className="ds-form-grid">
              <div className="ds-field">
                <span className="ds-field-label">DoH DNS</span>
                <DsSelect
                  ariaLabel="DoH DNS"
                  value={state?.dnsUpstream || 'cloudflare'}
                  disabled={busy}
                  onValueChange={(v) =>
                    onSecuritySetting({ dnsUpstream: v as 'cloudflare' | 'quad9' | 'adguard' })
                  }
                  options={[
                    { value: 'cloudflare', label: 'Cloudflare (1.1.1.1)' },
                    { value: 'quad9', label: 'Quad9 (9.9.9.9)' },
                    { value: 'adguard', label: 'AdGuard (94.140.14.14 — с фильтрацией)' },
                  ]}
                />
              </div>

              <div className="ds-field">
                <span className="ds-field-label">Отпечаток uTLS</span>
                <DsSelect
                  ariaLabel="Отпечаток uTLS"
                  value={state?.utlsFingerprint || 'chrome'}
                  disabled={busy}
                  onValueChange={(v) =>
                    onSecuritySetting({
                      utlsFingerprint: v as 'chrome' | 'firefox' | 'safari' | 'randomized',
                    })
                  }
                  options={[
                    { value: 'chrome', label: 'Chrome' },
                    { value: 'firefox', label: 'Firefox' },
                    { value: 'safari', label: 'Safari' },
                    { value: 'randomized', label: 'Random' },
                  ]}
                />
              </div>

              <div className="ds-field ds-field-full">
                <span className="ds-field-label">Обход DPI (TLS Fragment)</span>
                <DsSelect
                  ariaLabel="TLS Fragment"
                  value={state?.tlsFragment || 'off'}
                  disabled={busy}
                  onValueChange={(v) =>
                    onSecuritySetting({ tlsFragment: v as 'off' | 'fragment' | 'record' })
                  }
                  options={[
                    { value: 'off', label: 'Выключен' },
                    { value: 'record', label: 'Record Fragment (рекомендуется)' },
                    { value: 'fragment', label: 'TCP Fragment (при жёстком DPI)' },
                  ]}
                />
              </div>
            </div>

            <div className="ds-toggle-list">
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={state?.strictTls13 !== false}
                  disabled={busy}
                  onChange={(e) => onSecuritySetting({ strictTls13: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">Строгий TLS 1.3</div>
                  <div className="ds-toggle-desc">Запрещает понижение версии протокола ниже TLS 1.3.</div>
                </div>
              </label>

              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={Boolean(state?.adBlock)}
                  disabled={busy}
                  onChange={(e) => onSecuritySetting({ adBlock: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">Блокировать рекламу и трекеры (rule_set)</div>
                  <div className="ds-toggle-desc">Фильтрует рекламные и трекинговые домены на уровне sing-box.</div>
                </div>
              </label>
            </div>

            <p className="ds-note">
              Бесплатный режим скрывает трафик от провайдера и DPI, предотвращает утечки DNS (DoH через туннель) и шифрует локальные секреты. При этом Gcore CDN и Cloudflare терминируют TLS на своей стороне и технически видят метаданные подключений.
            </p>
          </section>

          {onSetChainProxyDraft && (
            <section className="ds-card">
              <div className="ds-card-header">
                <div>
                  <h2 className="ds-title">Chain Proxy (каскад поверх туннеля)</h2>
                  <p className="ds-subtitle">
                    Опциональный выходной SOCKS5/HTTP прокси, который подключается через ваш Gcore/Cloudflare туннель. Помогает убрать капчи Google и сервисов на общих IP датацентров.
                  </p>
                </div>
              </div>
              <div
                className="ds-add-ip-bar"
                style={{ gridTemplateColumns: state?.chainProxyUrl ? '1fr auto auto auto' : '1fr auto auto' }}
              >
                <input
                  type={showChainProxy ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  className="ds-input ds-mono"
                  aria-label="Ссылка Chain Proxy"
                  placeholder="socks5://user:pass@host:1080 или http://host:8080 (пусто = выкл)"
                  value={chainProxyDraft}
                  disabled={busy}
                  onChange={(e) => onSetChainProxyDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="ds-icon-btn"
                  aria-label={showChainProxy ? 'Скрыть ссылку Chain Proxy' : 'Показать ссылку Chain Proxy'}
                  title={showChainProxy ? 'Скрыть' : 'Показать'}
                  onClick={() => setShowChainProxy((v) => !v)}
                >
                  {showChainProxy ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button
                  className="ds-btn ds-btn-primary"
                  disabled={busy}
                  onClick={() => onSecuritySetting({ chainProxyUrl: chainProxyDraft.trim() })}
                >
                  Сохранить
                </button>
                {state?.chainProxyUrl && (
                  <button
                    className="ds-btn"
                    disabled={busy}
                    onClick={() => {
                      onSetChainProxyDraft('');
                      onSecuritySetting({ chainProxyUrl: '' });
                    }}
                  >
                    Сбросить
                  </button>
                )}
              </div>
              {state?.chainProxyUrl && (
                <p className="ds-note">
                  Активен каскад: трафик идёт по цепочке <span className="ds-mono">ПК → Gcore/CF → Chain Proxy → Интернет</span>.
                </p>
              )}
            </section>
          )}

          <section className="ds-card ds-card-danger">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Ротация ключей</h2>
                <p className="ds-subtitle">
                  Сгенерирует новые VLESS UUID, пароль Trojan, путь подписки и учётные данные Telegram SOCKS5.
                </p>
              </div>
              {!confirmRotate && (
                <button
                  className="ds-btn ds-btn-danger"
                  disabled={stateLocked}
                  onClick={() => onSetConfirmRotate(true)}
                >
                  Ротировать ключи
                </button>
              )}
            </div>

            {confirmRotate && (
              <div className="ds-confirm-box" role="alert">
                <div className="ds-confirm-text">
                  <AlertTriangle size={16} />
                  <span>
                    Новые UUID, пароль Trojan, путь подписки и учётные данные Telegram SOCKS5 потребуют передеплоя BPB Worker и обновления подписки на всех устройствах.
                  </span>
                </div>
                <div className="ds-actions">
                  <button className="ds-btn ds-btn-danger" disabled={stateLocked} onClick={onRotateKeys}>
                    Подтвердить ротацию
                  </button>
                  <button className="ds-btn" disabled={busy} onClick={() => onSetConfirmRotate(false)}>
                    Отмена
                  </button>
                </div>
              </div>
            )}
          </section>
          </motion.div>
        </Tabs.Content>

        {/* 4. Маршрутизация */}
        <Tabs.Content value="routing" asChild>
          <motion.div
            key="tab-routing"
            className="settings-pane"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={MOTION_TAB}
          >
          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Маршрутизация и Split Tunneling</h2>
                <p className="ds-subtitle">
                  Настройте режим перехвата трафика и правила раздельного туннелирования.
                </p>
              </div>
            </div>

            <div className="ds-form-grid">
              <div className="ds-field ds-field-full">
                <span className="ds-field-label">Режим подключения</span>
                <div className="ds-segmented" role="radiogroup" aria-label="Режим подключения">
                  {(
                    [
                      { id: 'proxy', label: 'Системный прокси (без прав администратора)' },
                      { id: 'tun', label: 'TUN + Kill Switch (весь трафик ОС)' },
                    ] as const
                  ).map((mode) => {
                    const active = (state?.connectionMode || 'proxy') === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={stateLocked}
                        className={`ds-segmented-item ${active ? 'is-active' : ''}`}
                        onClick={() => onSecuritySetting({ connectionMode: mode.id })}
                      >
                        {active && (
                          <motion.span
                            layoutId="routing-mode-pill"
                            className="ds-segmented-bg"
                            transition={MOTION_SPRING_NAV}
                          />
                        )}
                        <span className="ds-segmented-label">{mode.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <AnimatePresence initial={false}>
              {state?.connectionMode === 'tun' && (
                <motion.div
                  key="tun-warn"
                  className="ds-callout-warn ds-field-full"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={MOTION_DISCLOSURE}
                  style={{ overflow: 'hidden' }}
                >
                  <AlertTriangle size={15} />
                  <span>
                    Режим TUN использует strict_route (Kill Switch). На Windows при запуске VPN один раз откроется запрос прав администратора только для сетевого движка — само приложение, профили и настройки останутся в вашей учётной записи.
                  </span>
                </motion.div>
              )}
              </AnimatePresence>

              <div className="ds-field ds-field-full">
                <span className="ds-field-label">Режим маршрутизации</span>
                <DsSelect
                  ariaLabel="Режим маршрутизации"
                  value={state?.splitMode || 'all'}
                  disabled={busy}
                  onValueChange={(v) => onSecuritySetting({ splitMode: v as 'all' | 'foreign' })}
                  options={[
                    { value: 'all', label: 'Весь трафик через VPN' },
                    { value: 'foreign', label: 'Только зарубежный (.ru, банки, Госуслуги — напрямую)' },
                  ]}
                />
              </div>

              <label className="ds-field ds-field-full">
                <span className="ds-field-label">Свои домены-исключения (напрямую, до 200)</span>
                <textarea
                  className="ds-textarea ds-mono"
                  aria-label="Домены-исключения"
                  placeholder={'example.ru\nmybank.com'}
                  value={directDomainsText}
                  disabled={busy}
                  onChange={(e) => onSetDirectDomainsText(e.target.value)}
                />
              </label>
            </div>

            <div className="ds-actions">
              <button
                className="ds-btn ds-btn-primary"
                disabled={busy}
                onClick={() => {
                  const list = directDomainsText
                    .split(/[\s,;]+/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onSecuritySetting({ directDomains: list });
                }}
              >
                Сохранить исключения
              </button>
            </div>

            <div className="ds-divider" />

            <div className="ds-form-grid">
              <div className="ds-field ds-field-full">
                <span className="ds-field-label">Режим списка приложений</span>
                <div className="ds-segmented" role="radiogroup" aria-label="Режим фильтрации приложений">
                  {(
                    [
                      { id: 'exclude', label: 'Исключить из VPN (идут напрямую)' },
                      { id: 'include', label: 'Только эти приложения через VPN' },
                    ] as const
                  ).map((m) => {
                    const active = (state?.appsSplitMode || 'exclude') === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={busy}
                        className={`ds-segmented-item ${active ? 'is-active' : ''}`}
                        onClick={() => onSecuritySetting({ appsSplitMode: m.id })}
                      >
                        {active && (
                          <motion.span
                            layoutId="apps-split-mode-pill"
                            className="ds-segmented-bg"
                            transition={MOTION_SPRING_NAV}
                          />
                        )}
                        <span className="ds-segmented-label">{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="ds-field ds-field-full">
                <span className="ds-field-label">
                  {state?.appsSplitMode === 'include'
                    ? 'Приложения, которые идут ТОЛЬКО через VPN (остальные — напрямую)'
                    : tr.directAppsLabel}
                </span>
                <span className="ds-note">
                  {state?.appsSplitMode === 'include'
                    ? 'В этом режиме весь остальной трафик ОС идёт напрямую, а через VPN работают только указанные программы (удобно для браузера/Discord при включённых играх).'
                    : tr.directAppsHint}
                </span>
                <textarea
                  className="ds-textarea ds-mono"
                  aria-label={tr.directAppsLabel}
                  placeholder={'steam.exe\ndiscord.exe'}
                  value={directAppsText}
                  disabled={busy}
                  onChange={(e) => onSetDirectAppsText?.(e.target.value)}
                />
              </label>
            </div>
            <div className="ds-actions">
              {onPickDirectApp && (
                <button className="ds-btn" disabled={busy} onClick={onPickDirectApp}>
                  <Plus size={14} />
                  {tr.pickApp}
                </button>
              )}
              <button
                className="ds-btn ds-btn-primary"
                disabled={busy}
                onClick={() => {
                  const list = directAppsText
                    .split(/[\r\n]+/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onSecuritySetting({ directApps: list });
                }}
              >
                {tr.saveApps}
              </button>
            </div>
          </section>
          </motion.div>
        </Tabs.Content>

        {/* 5. Резервная копия и обновления */}
        <Tabs.Content value="backup" asChild>
          <motion.div
            key="tab-backup"
            className="settings-pane"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={MOTION_TAB}
          >
          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">{tr.appSectionTitle}</h2>
                <p className="ds-subtitle">{tr.appSectionSub}</p>
              </div>
              <div className="ds-actions">
                <button
                  className="ds-btn"
                  disabled={checkingUpdate || busy}
                  aria-busy={checkingUpdate}
                  onClick={onCheckUpdates}
                >
                  <RefreshCw size={14} />
                  {checkingUpdate ? tr.checking : tr.checkUpdates}
                </button>
                {updateInfo?.updateAvailable && updateInfo.downloadAsset && onDownloadUpdate && (
                  <button
                    className="ds-btn ds-btn-primary"
                    disabled={downloadingUpdate || busy}
                    aria-busy={downloadingUpdate}
                    onClick={onDownloadUpdate}
                  >
                    <Download size={14} />
                    {downloadingUpdate ? tr.downloading : tr.installUpdate}
                  </button>
                )}
              </div>
            </div>

            <div className="ds-form-grid">
              <div className="ds-field">
                <span className="ds-field-label">{tr.languageLabel}</span>
                <DsSelect
                  ariaLabel={tr.languageLabel}
                  value={state?.language || 'auto'}
                  disabled={busy}
                  onValueChange={(v) => onUpdateStateField({ language: v as 'auto' | 'ru' | 'en' })}
                  options={[
                    { value: 'auto', label: tr.langAuto },
                    { value: 'ru', label: tr.langRu },
                    { value: 'en', label: tr.langEn },
                  ]}
                />
              </div>
              <div className="ds-field">
                <span className="ds-field-label">{tr.themeLabel}</span>
                <DsSelect
                  ariaLabel={tr.themeLabel}
                  value={state?.theme || 'dark'}
                  disabled={busy}
                  onValueChange={(v) => onUpdateStateField({ theme: v as 'dark' | 'light' | 'system' })}
                  options={[
                    { value: 'dark', label: tr.themeDark },
                    { value: 'light', label: tr.themeLight },
                    { value: 'system', label: tr.themeSystem },
                  ]}
                />
              </div>
              <div className="ds-field ds-field-full">
                <span className="ds-field-label">{tr.hotkeyLabel}</span>
                <div className="ds-add-ip-bar">
                  <input
                    type="text"
                    className="ds-input ds-mono"
                    aria-label={tr.hotkeyLabel}
                    placeholder={tr.hotkeyPlaceholder}
                    value={hotkeyDraft}
                    disabled={busy}
                    onChange={(e) => setHotkeyDraft(e.target.value)}
                  />
                  <button
                    className="ds-btn"
                    disabled={busy}
                    onClick={() => onUpdateStateField({ hotkey: hotkeyDraft.trim() })}
                  >
                    OK
                  </button>
                </div>
              </div>
            </div>

            <div className="ds-toggle-list">
              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={state?.minimizeToTray !== false}
                  disabled={busy}
                  onChange={(e) => onUpdateStateField({ minimizeToTray: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.minimizeToTrayTitle}</div>
                  <div className="ds-toggle-desc">{tr.minimizeToTrayDesc}</div>
                </div>
              </label>

              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={Boolean(state?.autoStart)}
                  disabled={busy}
                  onChange={(e) => onUpdateStateField({ autoStart: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.autoStartTitle}</div>
                  <div className="ds-toggle-desc">{tr.autoStartDesc}</div>
                </div>
              </label>

              <label className="ds-toggle-row">
                <input
                  type="checkbox"
                  checked={state?.notifications !== false}
                  disabled={busy}
                  onChange={(e) => onUpdateStateField({ notifications: e.target.checked })}
                />
                <div>
                  <div className="ds-toggle-title">{tr.notificationsTitle}</div>
                  <div className="ds-toggle-desc">{tr.notificationsDesc}</div>
                </div>
              </label>
            </div>

            <AnimatePresence initial={false}>
            {updateInfo?.ok && (
              <motion.p
                key={updateInfo.latestVersion || updateInfo.currentVersion}
                className="ds-note"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={MOTION_ENTER}
              >
                {updateInfo.updateAvailable
                  ? `Доступна новая версия: v${updateInfo.latestVersion}`
                  : `Установлена актуальная версия v${updateInfo.currentVersion}`}
              </motion.p>
            )}
            </AnimatePresence>
          </section>

          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">{tr.bpbCardTitle}</h2>
                <p className="ds-subtitle">{tr.bpbCardDesc}</p>
              </div>
              <div className="ds-actions">
                {onUpgradeBpb && (
                  <button
                    className="ds-btn ds-btn-primary"
                    disabled={upgradingBpb || busy || !oauthLoggedIn}
                    aria-busy={upgradingBpb}
                    onClick={onUpgradeBpb}
                  >
                    <RefreshCw size={14} />
                    {upgradingBpb ? tr.upgradingBpb : tr.upgradeBpb}
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">{tr.diagCardTitle}</h2>
                <p className="ds-subtitle">{tr.diagCardDesc}</p>
              </div>
              <div className="ds-actions">
                {onExportDiagnostics && (
                  <button className="ds-btn" disabled={busy} onClick={onExportDiagnostics}>
                    <Download size={14} />
                    {tr.exportDiag}
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Локальная резервная копия</h2>
                <p className="ds-subtitle">
                  Зашифрованная копия конфигурации для текущего пользователя ОС (safeStorage). OAuth-токены не включаются.
                </p>
              </div>
            </div>
            <div className="ds-actions">
              <button className="ds-btn ds-btn-primary" disabled={busy} onClick={onBackup}>
                <Download size={14} />
                Сохранить резервную копию
              </button>
              <button className="ds-btn" disabled={stateLocked} onClick={onRestore}>
                <Upload size={14} />
                Восстановить из копии
              </button>
            </div>
          </section>

          <section className="ds-card">
            <div className="ds-card-header">
              <div>
                <h2 className="ds-title">Портативная копия (.vpnbak)</h2>
                <p className="ds-subtitle">
                  Шифруется паролем (AES-256-GCM + scrypt) для переноса профиля между компьютерами.
                </p>
              </div>
            </div>

            <div className="ds-portable-row">
              <input
                type="password"
                className="ds-input"
                autoComplete="new-password"
                aria-label="Пароль для портативной копии"
                placeholder="Пароль шифрования (мин. 8 символов)"
                value={portablePass}
                disabled={busy}
                onChange={(e) => onSetPortablePass(e.target.value)}
              />
              <button
                className="ds-btn"
                disabled={busy || portablePass.length < 8}
                onClick={onExportPortable}
              >
                <Download size={14} />
                Экспорт .vpnbak
              </button>
              <button
                className="ds-btn"
                disabled={stateLocked || portablePass.length < 8}
                onClick={onImportPortable}
              >
                <Upload size={14} />
                Импорт .vpnbak
              </button>
            </div>
            {portablePass.length > 0 && portablePass.length < 8 && (
              <p className="ds-note ds-note-warn">
                Введите ещё {8 - portablePass.length} симв. (минимум 8 символов для шифрования).
              </p>
            )}
          </section>
          </motion.div>
        </Tabs.Content>
      </div>
    </Tabs.Root>
  );
}
