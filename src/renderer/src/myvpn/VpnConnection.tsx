import { WizardFigure } from '../components/WizardFigure';
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ArrowUpRight, Signal, Server, RefreshCw, ShieldAlert, Wand2, X, XCircle, Zap } from 'lucide-react';
import { UtilityDialog } from '../components/UtilityDialog';
import type {
  CfAccountHealthResult,
  ConnectionMode,
  NodeReputationEntry,
  ProxyStatus,
  PublicIpInfo,
  TrafficStats,
  WebRtcLeakResult,
} from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import { RecoveryDetails } from '../components/RecoveryDetails';
import { VpnPowerButton } from '../components/VpnPowerButton';
import { ConsoleDrawer, type LogEntry } from '../ConsoleDrawer';
import { useI18n } from '../lib/i18nContext';
import { isProblemAutoFixable, type VpnProblemAction, type VpnProblemDefinition } from '../lib/vpnProblems';
import { ServicePicker } from '../ServicePicker';
import type { DirectVpnChecks } from '../vpnDiagnostics';
import { SessionRates } from './SessionRates';
import { ConnectionLocation } from './ConnectionLocation';
import { summarizeNodes } from './VpnNetworkCards';

export interface TunnelCheckState {
  ok: boolean;
  at: Date;
  latencyMs?: number;
  error?: string;
}

interface ConnectionProps {
  ready: boolean;
  noNodes: boolean;
  status: ProxyStatus | null;
  busy: boolean;
  toggling: boolean;
  stopping?: boolean;
  traffic?: TrafficStats | null;
  connectionMode?: ConnectionMode;
  elevated?: boolean;
  nodes?: Array<[string, string]>;
  selectedNodeTag?: string;
  publicIp?: PublicIpInfo | null;
  checkingPublicIp?: boolean;
  onCheckPublicIp?: () => void;
  onSelectNode?: (tag: string) => void;
  onChangeMode?: (mode: ConnectionMode) => void;
  onRelaunchElevated?: () => void;
  onToggle: () => void;
  // Home refactor props
  profileOptions?: Array<{ value: string; label: string }>;
  selectedTarget?: string;
  isCombined?: boolean;
  readyProfilesCount?: number;
  onSelectTarget?: (value: string) => void;
  onToggleCombined?: () => void;
  tunPermissionDenied?: boolean;
  onFallbackToProxy?: () => void;
  tunnelCheck?: TunnelCheckState | null;
  checkingTunnel?: boolean;
  directChecks?: DirectVpnChecks | null;
  checkingDiagnostics?: boolean;
  onRunDiagnostics?: () => void;
  onOpenCountrySettings?: () => void;
  onSwitchToAutoNode?: () => void;
  onOpenProfileSetup?: () => void;
  onRetryRules?: () => void;
  onExportDiagnostics?: () => void;
  onOpenAdvancedDiagnostics?: () => void;
  onQuickDiagnostics?: () => void;
  logs?: LogEntry[];
  connectionProblem?: VpnProblemDefinition | null;
  fixingProblem?: boolean;
  onAutoFixProblem?: (problem: VpnProblemDefinition) => void;
  onDismissProblem?: () => void;
  onProblemAction?: (action: VpnProblemAction) => void;
}

export function VpnConnection({
  ready,
  noNodes,
  status,
  busy,
  toggling,
  stopping,
  traffic,
  connectionMode = 'proxy',
  nodes = [],
  selectedNodeTag = 'auto',
  onSelectNode,
  onToggle,
  profileOptions,
  selectedTarget,
  isCombined = false,
  readyProfilesCount = 0,
  onSelectTarget,
  onToggleCombined,
  onChangeMode,
  publicIp,
  checkingPublicIp,
  onCheckPublicIp,
  tunPermissionDenied = false,
  onFallbackToProxy,
  tunnelCheck = null,
  checkingTunnel = false,
  directChecks = null,
  checkingDiagnostics = false,
  onRunDiagnostics,
  onOpenCountrySettings,
  onSwitchToAutoNode,
  onOpenProfileSetup,
  onRetryRules,
  onExportDiagnostics,
  onOpenAdvancedDiagnostics,
  onQuickDiagnostics,
  logs = [],
  connectionProblem = null,
  fixingProblem = false,
  onAutoFixProblem,
  onDismissProblem,
  onProblemAction,
}: ConnectionProps) {
  const { tr, locale } = useI18n();
  const [diagOpen, setDiagOpen] = useState(false);
  const [openLogs, setOpenLogs] = useState(false);
  const [cfHealth, setCfHealth] = useState<CfAccountHealthResult | null>(null);
  const [checkingCfHealth, setCheckingCfHealth] = useState(false);
  const [nodeRep, setNodeRep] = useState<Record<string, NodeReputationEntry>>({});
  const [probingCountries, setProbingCountries] = useState(false);
  const [leakResult, setLeakResult] = useState<WebRtcLeakResult | null>(null);
  const [checkingLeaks, setCheckingLeaks] = useState(false);

  useEffect(() => {
    if (typeof window.vpnApi?.getNodeReputation === 'function') {
      void window.vpnApi.getNodeReputation().then((map) => {
        if (map && typeof map === 'object') setNodeRep(map);
      }).catch(() => {});
    }
  }, [selectedTarget, status?.myVpnRunning]);

  const handleProbeCountries = async () => {
    if (probingCountries) return;
    if (onQuickDiagnostics) onQuickDiagnostics();
    if (typeof window.vpnApi?.probeCountriesFast !== 'function') return;
    setProbingCountries(true);
    try {
      const res = await window.vpnApi.probeCountriesFast();
      if (res?.reputation) setNodeRep(res.reputation);
    } finally {
      setProbingCountries(false);
    }
  };

  const handleClearBlacklist = async () => {
    if (typeof window.vpnApi?.clearNodeBlacklist !== 'function') return;
    const map = await window.vpnApi.clearNodeBlacklist().catch(() => null);
    if (map) setNodeRep(map);
  };

  const handleCheckLeaks = async () => {
    if (checkingLeaks || typeof window.vpnApi?.checkWebRtcLeak !== 'function') return;
    setCheckingLeaks(true);
    try {
      const res = await window.vpnApi.checkWebRtcLeak();
      setLeakResult(res);
    } finally {
      setCheckingLeaks(false);
    }
  };

  const shouldAutoCheckCfAccount = Boolean(
    connectionProblem &&
      !isCombined &&
      (connectionProblem.id === 'node-unreachable-timeout' ||
        connectionProblem.id === 'gcore-vhost-502-503' ||
        connectionProblem.id === 'vless-eof-reset' ||
        connectionProblem.id === 'dpi-stall-wsarecv' ||
        connectionProblem.id === 'upload-blocked-asymmetric' ||
        connectionProblem.id === 'unknown-transfer-failed')
  );

  // Reset cached Cloudflare account check result when switching profile or dismissing error
  useEffect(() => {
    setCfHealth(null);
    setCheckingCfHealth(false);
  }, [selectedTarget, connectionProblem?.id]);

  const handleCheckCfAccount = async () => {
    if (checkingCfHealth || typeof window.vpnApi?.checkCfAccountHealth !== 'function') return;
    setCheckingCfHealth(true);
    try {
      const res = await window.vpnApi.checkCfAccountHealth();
      setCfHealth(res);
    } catch (err) {
      setCfHealth({
        ok: false,
        status: 'error',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCheckingCfHealth(false);
    }
  };
  const showLogs = () => {
    setOpenLogs(true);
    setDiagOpen(true);
  };

  const { myVpnRunning, reconnecting, proxyProtectionActive, systemProxyEnabled, myVpnPort, tunActive } = status ?? {};
  const canStop = Boolean(myVpnRunning || reconnecting || systemProxyEnabled || proxyProtectionActive);
  const needsCombinedSetup = isCombined && !canStop && readyProfilesCount === 0;

  const en = locale === 'en';
  const running = Boolean(myVpnRunning && !reconnecting);
  const displayIp = publicIp?.ok && publicIp.viaProxy === running ? publicIp.ip : undefined;
  const mode = myVpnRunning ? (tunActive ? 'tun' : 'proxy') : connectionMode;

  const powerLabel = needsCombinedSetup
    ? tr.powerSetupProfile
    : reconnecting
      ? tr.connCancelReconnect
      : toggling && !canStop
        ? tr.powerConnecting
        : canStop
          ? tr.powerTurnOff
          : tr.powerTurnOn;

  const buttonText = needsCombinedSetup ? tr.powerSetupProfile : reconnecting ? tr.connCancelReconnect
    : canStop ? (en ? 'Disconnect' : 'Отключить') : (en ? 'Connect' : 'Подключить');

  // Compute home diagnostic strip status (answers one question: did request pass through VPN?)
  const nodeHealth = status?.nodeHealth;
  const active = nodeHealth?.active;
  const pingMs = active ? nodeHealth?.delays[active.tag] : undefined;

  const phase = nodeHealth?.phase;
  const recovering = phase === 'degraded' || phase === 'unavailable';
  const report = status?.recovery;
  const confirmed = phase === 'ready' || (!phase && tunnelCheck?.ok);
  const restored = report?.phase === 'verified' && phase === 'ready' &&
    (nodeHealth?.checkedAt ?? Date.now()) - report.startedAt - report.elapsedMs < 10_000;
  const proxyChanged = running && phase === 'proxy-changed';
  const stripText = proxyChanged ? tr.systemProxyChanged
    : checkingTunnel ? tr.homeCheckTransferRunning
    : reconnecting ? tr.statusReconnectingShort
    : tunnelCheck && !tunnelCheck.ok ? tr.problemCheckFailedBadge
    : !running ? tr.statusOffShort
    : phase === 'offline' ? tr.activeNodeOffline
    : recovering ? tr.homeRetrying
    : phase === 'unknown' ? tr.activeNodeUnknown
    : report?.phase === 'checking' ? tr.homeCheckRunning
    : report?.phase === 'unconfirmed' && !tunnelCheck?.ok ? tr.homeCheckFail
    : restored ? tr.homeRestored
    : confirmed ? tr.homeHealthy
    : !nodeHealth ? tr.homeCheckNotRun
    : tr.homeCheckRunning;
  const showReport = (running && stripText !== tr.homeHealthy) || checkingTunnel || tunnelCheck?.ok === false;
  const stripTone = proxyChanged ? 'warn'
    : checkingTunnel || report?.phase === 'checking' ? 'muted'
    : tunnelCheck?.ok === false ? 'warn'
    : !running ? 'muted'
    : report?.phase === 'unconfirmed' && !tunnelCheck?.ok ? 'warn'
    : recovering || phase === 'offline' || phase === 'unknown' ? 'warn'
    : confirmed ? 'ok' : 'muted';
  const powerVisualState = reconnecting ? 'reconnecting'
    : running ? (stripTone === 'ok' ? 'connected' : stripTone === 'warn' ? 'unavailable' : 'checking')
    : toggling && !canStop ? 'connecting' : 'disconnected';
  const powerStatusTitle = reconnecting ? tr.statusReconnectingShort
    : toggling && stopping ? (en ? 'Disconnecting…' : 'Отключение…')
    : toggling && !running ? (en ? 'Connecting…' : 'Подключение…')
    : running && powerVisualState === 'connected' ? (en ? 'Connected' : 'Подключено')
    : proxyChanged ? tr.systemProxyChanged
    : running && phase === 'offline' ? tr.activeNodeOffline
    : running && powerVisualState === 'unavailable' ? tr.homeCheckFail
    : running ? tr.homeCheckRunning
    : canStop ? (en ? 'Protection active' : 'Защита активна')
    : (en ? 'Disconnected' : 'Отключено');

  // Render only diagnostics already available for this session.
  const subRow = directChecks
    ? directChecks.subscription.ok
      ? {
          tone: 'ok',
          text:
            directChecks.subscription.latencyMs != null
              ? `${tr.diagAvailable} · ${directChecks.subscription.latencyMs} ${tr.msUnit}`
              : tr.diagAvailable,
        }
      : { tone: 'err', text: directChecks.subscription.error || tr.diagFixSubTitle }
    : { tone: 'muted', text: tr.diagWaiting };

  const nodeRow = nodeHealth?.active
    ? nodeHealth.phase === 'checking'
      ? { tone: 'muted', text: `${nodeHealth.active.name || nodeHealth.active.ip} · ${tr.diagNodeChecking}` }
      : nodeHealth.phase === 'ready'
        ? {
            tone: 'ok',
            text: `${nodeHealth.active.name || nodeHealth.active.ip}${
              nodeHealth.delays[nodeHealth.active.tag]
                ? ` · ${nodeHealth.delays[nodeHealth.active.tag]} ${tr.msUnit}`
                : ''
            }`,
          }
        : { tone: 'err', text: `${nodeHealth.active.name || nodeHealth.active.ip} · ${tr.diagNodeFail}` }
    : directChecks?.nodes
      ? summarizeNodes(directChecks.nodes, tr)
      : { tone: 'muted', text: tr.diagWaiting };

  const tunnelRow = checkingTunnel
    ? { tone: 'muted', text: tr.homeCheckRunning }
    : tunnelCheck && (!tunnelCheck.ok || (myVpnRunning && !reconnecting))
      ? tunnelCheck.ok
        ? {
            tone: 'ok',
            text:
              tunnelCheck.latencyMs != null
                ? `${tr.diagRespReceived} · ${tunnelCheck.latencyMs} ${tr.msUnit}`
                : tr.homeCheckOk,
          }
        : {
            tone: 'err',
            text: `${tunnelCheck.error || tr.homeCheckFail} · ${tunnelCheck.at.toLocaleTimeString(locale, {
              hour: '2-digit',
              minute: '2-digit',
            })}`,
          }
      : { tone: 'muted', text: myVpnRunning && !reconnecting ? tr.homeCheckNotRun : tr.diagStartVpn };

  // Determine exact problem fix button (Section 3 table)
  const rulesFailedNames: string[] = [];
  if (status?.rules?.ads === 'unavailable') rulesFailedNames.push(tr.diagRuleAdsName);
  if (status?.rules?.geoIp === 'unavailable') rulesFailedNames.push(tr.diagRuleGeoName);

  const isPinnedNode = Boolean(selectedNodeTag && selectedNodeTag !== 'auto' && selectedNodeTag !== 'priority');
  const pinnedNodeFailed = Boolean(
    isPinnedNode &&
      nodes.length > 1 &&
      ((myVpnRunning && tunnelCheck && !tunnelCheck.ok) ||
        nodeHealth?.phase === 'degraded' ||
        nodeHealth?.phase === 'unavailable')
  );
  const subFailed = Boolean(directChecks && !directChecks.subscription.ok);
  const handleToggleDiag = () => setDiagOpen(open => !open);
  useEffect(() => {
    if (connectionProblem) setDiagOpen(false);
  }, [connectionProblem]);

  const formatNodeMeta = (ip: string, liveDelay?: number): string => {
    const rep = nodeRep[ip];
    const rtt = liveDelay ?? rep?.lastLatencyMs;
    const parts: string[] = [];
    if (rtt != null) parts.push(`${rtt} ${tr.msUnit}`);
    if (rep?.blacklistedUntil && rep.blacklistedUntil > Date.now()) {
      parts.push(locale === 'en' ? '16KB block' : '16 КБ блок');
    } else if (rep?.dpiStatus === 'ok') {
      parts.push('DPI OK');
    } else if (rep?.dpiStatus === 'dpi_reset') {
      parts.push(locale === 'en' ? 'DPI reset' : 'DPI сброс');
    } else if (rep?.dpiStatus === 'timeout') {
      parts.push(locale === 'en' ? 'Timeout' : 'Таймаут');
    }
    return parts.join(' · ');
  };

  const blacklistedCount = nodes.filter(([ip]) => {
    const until = nodeRep[ip]?.blacklistedUntil;
    return typeof until === 'number' && until > Date.now();
  }).length;

  const livePoolNodes = running && nodeHealth?.nodes?.length ? nodeHealth.nodes : null;
  const homeNodeOptions: Array<{ value: string; label: string }> =
    livePoolNodes && livePoolNodes.length > 0
      ? [
          { value: 'auto', label: tr.homeNodeAutoMinPing },
          { value: 'priority', label: tr.nodeModePriority },
          ...livePoolNodes.map((node) => {
            const meta = formatNodeMeta(node.ip, nodeHealth?.delays[node.tag] ?? undefined);
            const base = node.name || node.ip;
            return {
              value: node.tag,
              label: meta ? `${base} · ${meta}` : base,
            };
          }),
        ]
      : nodes.length > 0
        ? [
            { value: 'auto', label: tr.homeNodeAutoMinPing },
            { value: 'priority', label: tr.nodeModePriority },
            ...nodes.map(([ip, name], idx) => {
              const meta = formatNodeMeta(ip);
              const base = name || ip;
              return {
                value: `node-${idx + 1}`,
                label: meta ? `${base} · ${meta}` : base,
              };
            }),
          ]
        : [];
  const rawNodeValue = running && nodeHealth?.mode ? nodeHealth.mode : selectedNodeTag || 'auto';
  const homeNodeValue = homeNodeOptions.some((o) => o.value === rawNodeValue) ? rawNodeValue : 'auto';

  return (
    <section className="vpn-connection" aria-labelledby="vpn-connection-title">
      <h2 id="vpn-connection-title" className="sr-only">
        {tr.connTitle}
      </h2>

      {canStop && isCombined !== Boolean(status?.combinedActive) && (
        <p className="muted home-combined-meta" role="status">
          {isCombined ? tr.personalStillRunning : tr.combinedStillRunning}
        </p>
      )}

      <div className="home-power-area">
        <VpnPowerButton
          state={powerVisualState}
          sessionStartedAt={status?.sessionStartedAt}
          ariaLabel={powerLabel}
          statusTitle={powerStatusTitle}
          buttonText={buttonText}
          connected={running}
          kickerLabel={isCombined ? tr.combinedVpnOption : undefined}
          rates={<SessionRates active={running} key={running ? status?.sessionId : 'idle'} externalTraffic={traffic} />}
          location={running && <ConnectionLocation nodeName={active?.name} info={displayIp ? publicIp : null} />}
          busy={toggling}
          disabled={toggling || !status || (!canStop && (busy || (!isCombined && (!ready || noNodes))))}
          onClick={onToggle}
        >
          <button type="button" className="ip-readout"
            aria-label={`${en ? 'Refresh public IP' : 'Обновить внешний IP'} ${displayIp || ''}`} disabled={checkingPublicIp || !onCheckPublicIp || toggling || reconnecting}
            title={displayIp || (en ? 'Refresh public IP' : 'Обновить внешний IP')} onClick={onCheckPublicIp}>
            {checkingPublicIp || toggling || reconnecting ? 'IP …' : displayIp || 'IP —'}
          </button>
          <span
            className={`ping-readout${running && pingMs != null ? (pingMs <= 150 ? ' is-good' : pingMs <= 350 ? ' is-mid' : ' is-slow') : ''}`}
            title={active?.name}
          >
            <Signal size={13} aria-hidden="true" />{running && pingMs != null ? pingMs : '—'} {tr.msUnit}
          </span>
        </VpnPowerButton>

        {!onChangeMode && myVpnRunning && !tunActive && (
          <p className="muted home-compat-note">
            {myVpnPort ? `${tr.connSysProxyPortPrefix}${myVpnPort}` : tr.connSysProxyOn}
          </p>
        )}

      </div>
      <div className="connection-config tw:grid">
        <div className="home-diag-strip">
          <span data-report={showReport} className={`home-diag-summary ${stripTone}`} role="status">
            {showReport ? stripText : (en ? 'Configuration' : 'Параметры')}
          </span>
          <button type="button" className="home-diag-toggle" aria-haspopup="dialog" onClick={handleToggleDiag}>
            {tr.homeCheckDetailsBtn}<ArrowUpRight aria-hidden="true" />
          </button>
        </div>
        <div className="config-heading">{en ? 'Profile' : 'Профиль'}</div>
        {profileOptions && profileOptions.length > 0 && onSelectTarget && (
          <div className="home-profile-bar">
            <div className="home-profile-select-wrap">
              <Server aria-hidden="true" size={16} />
              <DsSelect
                value={selectedTarget || profileOptions[0].value}
                placeholder={tr.choosePersonalProfile}
                onValueChange={onSelectTarget}
                disabled={busy}
                ariaLabel={tr.myVpnsBtn}
                options={profileOptions}
              />
            </div>
          </div>
        )}

        {onChangeMode && (
          <>
            <div className="config-heading">{en ? 'Mode' : 'Режим работы'}</div>
            <div className="mode-segments tw:grid tw:grid-cols-2" data-mode={mode} role="group" aria-label={tr.modeDialogTitle}
              title={canStop ? tr.modeStopToChange : undefined}>
              {(['proxy', 'tun'] as const).map(value => (
                <button key={value} type="button" aria-pressed={mode === value} disabled={busy || canStop}
                  onClick={() => onChangeMode(value)}>
                  {value === 'proxy' ? tr.modeProxyTitle : 'TUN / VPN'}
                </button>
              ))}
            </div>
          </>
        )}
        <div className="config-heading tw:flex tw:justify-between">
          {en ? 'Routing' : 'Маршрутизация'}
        </div>
        {onSelectNode && homeNodeOptions.length > 0 && (
          <div className="home-node-picker-wrap">
            <div className="home-node-picker-row">
              <div className="home-node-picker-field">
                <DsSelect
                  value={homeNodeValue}
                  onValueChange={onSelectNode}
                  disabled={busy}
                  ariaLabel={tr.homeNodePickerAria}
                  options={homeNodeOptions}
                />
              </div>
              {(onQuickDiagnostics || (typeof window.vpnApi?.probeCountriesFast === 'function' && nodes.length > 0)) && (
                <button
                  type="button"
                  className="ds-btn ds-btn-ghost sm home-node-probe-btn"
                  disabled={busy || probingCountries}
                  aria-busy={probingCountries}
                  aria-label={locale === 'en' ? 'Quick diagnostics: ping, DPI and blocking' : 'Быстрая автодиагностика: пинг, DPI и блокировки'}
                  title={locale === 'en' ? 'Quick diagnostics: ping, DPI and blocking' : 'Быстрая автодиагностика: пинг, DPI и блокировки'}
                  onClick={handleProbeCountries}
                >
                  {probingCountries ? <RefreshCw size={14} className="spin" aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />}
                </button>
              )}
            </div>
            {blacklistedCount > 0 && (
              <div className="home-probe-meta">
                <button
                  type="button"
                  className="ds-btn ds-btn-ghost sm home-blacklist-reset"
                  onClick={handleClearBlacklist}
                >
                  {locale === 'en'
                    ? `16KB blacklist: ${blacklistedCount} (reset)`
                    : `16 КБ бан-лист: ${blacklistedCount} (сбросить)`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {tunPermissionDenied && onFallbackToProxy && (
        <div className="alert err home-inline-alert" role="alert">
          <div className="alert-body">
            <div>{tr.modeTunDeniedTitle}</div>
            <div className="row-wrap home-fallback-actions">
              <button type="button" className="ds-btn ds-btn-primary sm" disabled={busy} onClick={onFallbackToProxy}>
                {tr.modeChooseProxyBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {!isCombined && !ready && <p className="warn">{tr.connFinishWizardWarn}</p>}
      {!isCombined && ready && noNodes && <div className="home-no-nodes"><WizardFigure /><p className="warn">{tr.diagFixNoNodesTitle}</p></div>}

      {status?.recovery && (diagOpen || status.recovery.phase === 'stopped') && (
        <RecoveryDetails key={status.recovery.session + status.recovery.phase} report={status.recovery} />
      )}

      {connectionProblem && (
        <div className={`home-problem-card ${connectionProblem.severity}`} role="alert">
          <div className="home-problem-head">
            <div className="home-problem-title-wrap">
              <span className="home-problem-badge">
                {tunnelCheck?.ok === false ? tr.problemCheckFailedBadge : tr.errStartVpn}
              </span>
              <strong className="home-problem-title">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{connectionProblem.title}</span>
              </strong>
            </div>
            {onDismissProblem && (
              <button
                type="button"
                className="ds-btn ds-btn-ghost sm home-problem-close"
                aria-label={tr.problemDismissAria}
                onClick={onDismissProblem}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="home-problem-desc">{connectionProblem.description}</p>
          {(checkingCfHealth || cfHealth) && (
            <div
              className={`alert home-inline-check-alert ${checkingCfHealth ? 'info' : cfHealth?.ok ? 'ok' : 'err'}`}
              role="status"
            >
              {checkingCfHealth ? (
                <RefreshCw size={14} className="spin" aria-hidden="true" />
              ) : cfHealth?.ok ? (
                <CheckCircle2 size={14} aria-hidden="true" />
              ) : (
                <XCircle size={14} aria-hidden="true" />
              )}
              <div>
                <strong>{locale === 'en' ? 'Cloudflare account check: ' : 'Проверка аккаунта Cloudflare: '}</strong>
                {checkingCfHealth
                  ? locale === 'en'
                    ? 'Deploying & removing empty test worker…'
                    : 'Создаём и удаляем пустой тестовый воркер…'
                  : cfHealth?.status === 'banned'
                    ? `${locale === 'en' ? 'ACCOUNT BANNED / RESTRICTED — ' : 'АККАУНТ ЗАБЛОКИРОВАН / ОГРАНИЧЕН — '}${cfHealth.detail}`
                    : cfHealth?.detail}
              </div>
            </div>
          )}
          <div className="home-problem-fixes">
            <div className="home-problem-fixes-label">{tr.problemHowToFixTitle}</div>
            <ol className="home-problem-fixes-list">
              {connectionProblem.fixes.map((fix, idx) => (
                <li key={idx}>{fix}</li>
              ))}
            </ol>
          </div>
          <div className="row-wrap home-problem-actions">
            {isProblemAutoFixable(connectionProblem.id) && onAutoFixProblem && (
              <button
                type="button"
                className="ds-btn ds-btn-primary sm"
                disabled={busy || fixingProblem}
                onClick={() => onAutoFixProblem(connectionProblem)}
              >
                <Wand2 size={14} aria-hidden="true" />
                <span>{fixingProblem ? tr.problemAutoFixingBtn : tr.problemAutoFixBtn}</span>
              </button>
            )}
            {connectionProblem.action && connectionProblem.actionLabel && onProblemAction && (
              <button
                type="button"
                className={isProblemAutoFixable(connectionProblem.id) && onAutoFixProblem ? 'ds-btn sm' : 'ds-btn ds-btn-primary sm'}
                disabled={busy || fixingProblem}
                onClick={() => {
                  if (connectionProblem.action === 'open-logs') {
                    showLogs();
                  } else {
                    onProblemAction(connectionProblem.action!);
                  }
                }}
              >
                {connectionProblem.actionLabel}
              </button>
            )}
            {shouldAutoCheckCfAccount && typeof window.vpnApi?.checkCfAccountHealth === 'function' && (
              <button
                type="button"
                className="ds-btn sm"
                disabled={busy || fixingProblem || checkingCfHealth}
                aria-busy={checkingCfHealth}
                onClick={() => void handleCheckCfAccount()}
              >
                {checkingCfHealth
                  ? locale === 'en' ? 'Checking Cloudflare…' : 'Проверяем Cloudflare…'
                  : locale === 'en' ? 'Check Cloudflare account' : 'Проверить аккаунт Cloudflare'}
              </button>
            )}
            <button
              type="button"
              className="ds-btn sm"
              onClick={showLogs}
            >
              {tr.problemOpenLogsBtn}
            </button>
          </div>
        </div>
      )}

      {diagOpen && (
        <UtilityDialog label={tr.homeCheckDetailsBtn} onDismiss={() => setDiagOpen(false)}>
          <div className="home-diag-details">
            {running && stripText === tr.homeHealthy && <p>{stripText}</p>}
            <dl className="home-diag-rows">
              {(directChecks || checkingDiagnostics) && <div>
                <dt>{tr.diagRowSub}</dt>
                <dd className={checkingDiagnostics ? 'muted' : subRow.tone}>
                  {checkingDiagnostics ? tr.checking : subRow.text}
                </dd>
              </div>}
              <div>
                <dt>{tr.diagRowNode}</dt>
                <dd className={checkingDiagnostics ? 'muted' : nodeRow.tone}>
                  {checkingDiagnostics ? tr.checking : nodeRow.text}
                </dd>
              </div>
              {(checkingTunnel || tunnelCheck) && <div>
                <dt>{tr.diagRowTunnel}</dt>
                <dd className={tunnelRow.tone}>{tunnelRow.text}</dd>
              </div>}
            </dl>

            {/* Exact problem-specific remediation */}
            <div className="home-diag-fixes">
              {noNodes && onOpenCountrySettings && (
                <div className="home-diag-fix-row">
                  <span className="warn">{tr.diagFixNoNodesTitle}</span>
                  <button type="button" className="ds-btn ds-btn-primary sm" disabled={busy} onClick={onOpenCountrySettings}>
                    {tr.diagFixNoNodesBtn}
                  </button>
                </div>
              )}
              {pinnedNodeFailed && onSwitchToAutoNode && (
                <div className="home-diag-fix-row">
                  <span className="warn">{tr.diagFixPinnedNodeTitle}</span>
                  <button type="button" className="ds-btn ds-btn-primary sm" disabled={busy} onClick={onSwitchToAutoNode}>
                    {tr.diagFixPinnedNodeBtn}
                  </button>
                </div>
              )}
              {subFailed && onOpenProfileSetup && (
                <div className="home-diag-fix-row">
                  <span className="err">{tr.diagFixSubTitle}</span>
                  <button type="button" className="ds-btn ds-btn-primary sm" disabled={busy} onClick={onOpenProfileSetup}>
                    {tr.diagFixSubBtn}
                  </button>
                </div>
              )}
              {rulesFailedNames.length > 0 && onRetryRules && (
                <div className="home-diag-fix-row">
                  <span className="warn">{rulesFailedNames.join(', ')}</span>
                  <button type="button" className="ds-btn ds-btn-ghost sm" disabled={busy} onClick={onRetryRules}>
                    {tr.diagFixRulesBtn}
                  </button>
                </div>
              )}
              {tunnelCheck?.ok === false && onExportDiagnostics && (
                <button type="button" className="ds-btn ds-btn-ghost sm" disabled={busy} onClick={onExportDiagnostics}>
                  {tr.diagSaveReportBtn}
                </button>
              )}
            </div>

            {leakResult && (
              <div
                className={`alert home-leak-alert ${!leakResult.ok ? 'warn' : leakResult.webrtcLeak || leakResult.ipv6Exposed ? 'warn' : 'ok'}`}
                role="status"
              >
                {!leakResult.ok ? (
                  <span>{locale === 'en' ? 'Leak check unavailable.' : 'Проверка утечек недоступна.'}</span>
                ) : leakResult.webrtcLeak || leakResult.ipv6Exposed ? (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <div>
                      {leakResult.webrtcLeak ? (
                        <>
                          <strong>
                            {locale === 'en' ? 'WebRTC IP leak detected: ' : 'Обнаружена утечка WebRTC: '}
                          </strong>
                          <code>{leakResult.webrtcIp}</code>
                          {leakResult.stunRttMs != null ? ` (${leakResult.stunRttMs} ${tr.msUnit})` : ''}.{' '}
                          {leakResult.connectionMode === 'proxy'
                            ? locale === 'en'
                              ? 'In Proxy mode browsers bypass proxy for UDP WebRTC. Switch to TUN mode or disable WebRTC in browser.'
                              : 'В режиме Прокси браузеры шлют UDP WebRTC напрямую. Переключитесь в режим TUN или отключите WebRTC в браузере.'
                            : locale === 'en'
                              ? 'Check that TUN mode and Kill Switch are active.'
                              : 'Проверьте, что режим TUN и Kill Switch активны.'}
                        </>
                      ) : (
                        <strong>
                          {locale === 'en' ? 'Direct IPv6 route detected.' : 'Обнаружен прямой маршрут IPv6.'}
                        </strong>
                      )}
                      {leakResult.webrtcLeak && leakResult.ipv6Exposed && (
                        <div className="home-leak-detail">
                          {locale === 'en'
                            ? 'IPv6 route is also exposed directly.'
                            : 'Также обнаружен прямой маршрут IPv6.'}
                        </div>
                      )}
                    </div>
                    <div className="row-wrap" style={{ gap: 6 }}>
                      {leakResult.connectionMode === 'proxy' && onChangeMode ? (
                        <button
                          type="button"
                          className="ds-btn ds-btn-primary sm"
                          disabled={busy}
                          onClick={() => {
                            setLeakResult(null);
                            onChangeMode('tun');
                          }}
                        >
                          <Wand2 size={13} aria-hidden="true" />
                          {locale === 'en' ? 'Auto-fix (switch to TUN)' : 'Исправить автоматически (TUN)'}
                        </button>
                      ) : onProblemAction ? (
                        <button
                          type="button"
                          className="ds-btn ds-btn-primary sm"
                          disabled={busy}
                          onClick={() => {
                            setDiagOpen(false);
                            onProblemAction('security');
                          }}
                        >
                          <Wand2 size={13} aria-hidden="true" />
                          {locale === 'en' ? 'Open Kill Switch settings' : 'Открыть Kill Switch в Защите'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div>
                    <strong>
                      {locale === 'en' ? 'No WebRTC leak detected' : 'Утечек WebRTC не обнаружено'}
                    </strong>
                    {leakResult.stunRttMs != null ? ` (Rust STUN · ${leakResult.stunRttMs} ${tr.msUnit})` : ''}
                  </div>
                )}
              </div>
            )}

            <div className="home-diag-logs">
              <ConsoleDrawer logs={logs} title={tr.homeDiagLogsTitle} defaultOpen={openLogs} />
            </div>

            <div className="home-diag-footer">
              {running && onRunDiagnostics && (
                <button
                  type="button"
                  className="ds-btn sm"
                  disabled={busy || checkingDiagnostics || checkingTunnel}
                  aria-busy={checkingDiagnostics || checkingTunnel}
                  onClick={onRunDiagnostics}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {tr.homeFullTest}
                </button>
              )}
              {typeof window.vpnApi?.checkWebRtcLeak === 'function' && (
                <button
                  type="button"
                  className="ds-btn sm"
                  disabled={busy || checkingLeaks}
                  aria-busy={checkingLeaks}
                  onClick={handleCheckLeaks}
                >
                  <ShieldAlert size={14} aria-hidden="true" />
                  {checkingLeaks
                    ? locale === 'en' ? 'Checking WebRTC…' : 'Проверка WebRTC…'
                    : locale === 'en' ? 'WebRTC / IPv6 leak check' : 'Утечка WebRTC / IPv6'}
                </button>
              )}
              {onOpenAdvancedDiagnostics && (
                <button type="button" className="ds-btn ds-btn-ghost sm" onClick={onOpenAdvancedDiagnostics}>
                  {tr.diagAdvancedBtn}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </UtilityDialog>
      )}
    </section>
  );
}

export function ActiveNode({ status }: { status: ProxyStatus | null }) {
  const { tr } = useI18n();
  const health = status?.nodeHealth;
  const active = health?.active;
  const delay = active && health?.delays[active.tag];
  const message = {
    checking: tr.activeNodeChecking,
    ready: '',
    degraded: tr.activeNodeDegraded,
    unavailable: tr.activeNodeUnavailable,
    offline: tr.activeNodeOffline,
    'proxy-changed': tr.systemProxyChanged,
    unknown: tr.activeNodeUnknown,
  }[health?.phase ?? 'checking'];
  return (
    <>
      <div className="vpn-active-node" role="status" aria-live="polite">
        {active && <span title={active.ip}>{active.name || active.ip}</span>}
        {delay && (
          <span>
            {delay} {tr.msUnit}
          </span>
        )}
        {message && <span className={health?.phase === 'checking' ? 'muted' : 'warn'}>{message}</span>}
        {health?.checkedAt && (
          <span className="muted">
            {tr.activeNodeReserves}
            {health.reserves}
          </span>
        )}
      </div>
      {status && <ServicePicker status={status} />}
    </>
  );
}
