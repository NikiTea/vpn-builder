import { memo, useEffect, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, ExternalLink, QrCode, RefreshCw, Wand2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  ConnectionMode,
  LeakTestReport,
  ProxyStatus,
  PublicIpInfo,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
  TrafficStats,
} from '../../shared/types';
import { DsSelect } from './components/DsSelect';
import { RecoveryDetails } from './components/RecoveryDetails';
import { VpnPowerButton } from './components/VpnPowerButton';
import { ConsoleDrawer, type LogEntry } from './ConsoleDrawer';
import { I18N, type I18nStrings } from './lib/i18n';
import { useI18n } from './lib/i18nContext';
import { MOTION_DISCLOSURE, MOTION_ENTER } from './lib/motionTokens';
import { isProblemAutoFixable, type VpnProblemAction, type VpnProblemDefinition } from './lib/vpnProblems';
import { ServicePicker } from './ServicePicker';
import type { DirectVpnChecks, ProxyCheck } from './vpnDiagnostics';

function formatBytes(bytes: number, tr: I18nStrings = I18N.ru): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${tr.unitB}`;
  if (bytes < 1024) return `${Math.round(bytes)} ${tr.unitB}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${tr.unitKb}`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} ${tr.unitMb}`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ${tr.unitGb}`;
}

export function formatRate(bps: number, tr: I18nStrings = I18N.ru): string {
  if (!Number.isFinite(bps) || bps <= 0) return `0 ${tr.unitKbs}`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} ${tr.unitKbs}`;
  return `${(bps / (1024 * 1024)).toFixed(2)} ${tr.unitMbs}`;
}

export const TrafficStrip = memo(function TrafficStrip({
  active,
  externalTraffic,
}: {
  active: boolean;
  externalTraffic?: TrafficStats | null;
}) {
  const { tr } = useI18n();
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
          aria-label={tr.trafficAria}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={MOTION_DISCLOSURE}
          style={{ overflow: 'hidden' }}
        >
          <span>↓ {formatRate(traffic.downBps, tr)}</span>
          <span>↑ {formatRate(traffic.upBps, tr)}</span>
          <span className="muted">
            {tr.trafficSessionPrefix} ↓ {formatBytes(traffic.totalDown, tr)} / ↑ {formatBytes(traffic.totalUp, tr)}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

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
  onOpenProfiles?: () => void;
  onOpenModeDialog?: () => void;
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
  logs?: LogEntry[];
  connectionProblem?: VpnProblemDefinition | null;
  connectionProblemAutoDisconnected?: boolean;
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
  connectionMode = 'proxy',
  nodes = [],
  selectedNodeTag = 'auto',
  onToggle,
  profileOptions,
  selectedTarget,
  isCombined = false,
  readyProfilesCount = 0,
  onSelectTarget,
  onOpenProfiles,
  onOpenModeDialog,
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
  logs = [],
  connectionProblem = null,
  connectionProblemAutoDisconnected = false,
  fixingProblem = false,
  onAutoFixProblem,
  onDismissProblem,
  onProblemAction,
}: ConnectionProps) {
  const { tr, locale } = useI18n();
  const [diagOpen, setDiagOpen] = useState(false);

  const { myVpnRunning, reconnecting, proxyProtectionActive, systemProxyEnabled, myVpnPort, tunActive } = status ?? {};
  const canStop = Boolean(myVpnRunning || reconnecting || systemProxyEnabled || proxyProtectionActive);
  const needsCombinedSetup = isCombined && !canStop && readyProfilesCount === 0;

  const statusShortLabel = reconnecting
    ? tr.statusReconnectingShort
    : toggling && !canStop
      ? tr.powerConnecting
      : myVpnRunning
        ? tr.statusOnShort
        : tr.statusOffShort;

  const powerLabel = needsCombinedSetup
    ? tr.powerSetupProfile
    : reconnecting
      ? tr.connCancelReconnect
      : toggling && !canStop
        ? tr.powerConnecting
        : canStop
          ? tr.powerTurnOff
          : tr.powerTurnOn;

  const powerVisualState: 'disconnected' | 'connecting' | 'reconnecting' | 'connected' = reconnecting
    ? 'reconnecting'
    : toggling && !canStop
      ? 'connecting'
      : canStop
        ? 'connected'
        : 'disconnected';
  const powerStatusTitle = needsCombinedSetup ? tr.powerSetupProfile : statusShortLabel;
  const powerStatusSubtitle =
    powerVisualState === 'connected'
      ? tr.statusOnShort
      : powerVisualState === 'connecting' || powerVisualState === 'reconnecting'
        ? tr.powerPleaseWait
        : tr.powerTapToConnect;
  const modeChipLabel = connectionMode === 'tun' ? tr.modeChipTun : tr.modeChipProxy;

  // Compute home diagnostic strip status (answers one question: did request pass through VPN?)
  const nodeHealth = status?.nodeHealth;
  const pingMs =
    tunnelCheck?.latencyMs ?? (nodeHealth?.active ? nodeHealth.delays[nodeHealth.active.tag] : undefined);
  const stripChecking = Boolean(checkingTunnel && myVpnRunning && !reconnecting);
  const stripText = stripChecking
    ? tr.homeCheckTransferRunning
    : myVpnRunning && !reconnecting && tunnelCheck
      ? tunnelCheck.ok
        ? pingMs != null
          ? `${tr.homeCheckOk} · ${pingMs} ${tr.msUnit}`
          : tr.homeCheckOk
        : tr.homeCheckFail
      : myVpnRunning && !reconnecting
        ? tr.homeCheckNotRun
        : connectionProblem
          ? tr.homeCheckFail
          : tr.statusOffShort;
  const stripTone = stripChecking
    ? 'muted'
    : myVpnRunning && !reconnecting && tunnelCheck
      ? tunnelCheck.ok
        ? 'ok'
        : 'err'
      : connectionProblem
        ? 'err'
        : 'muted';

  // Compute 3 independent rows inside "Подробнее"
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
    : myVpnRunning && !reconnecting && tunnelCheck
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
  const tunnelFailedUnknown = Boolean(
    myVpnRunning && !reconnecting && tunnelCheck && !tunnelCheck.ok && !noNodes && !pinnedNodeFailed && !subFailed && rulesFailedNames.length === 0
  );

  const handleToggleDiag = () => {
    const next = !diagOpen;
    setDiagOpen(next);
    if (next && !directChecks && !checkingDiagnostics && onRunDiagnostics) {
      onRunDiagnostics();
    }
  };

  return (
    <section className="card vpn-connection home-connection-card" aria-labelledby="vpn-connection-title">
      <h2 id="vpn-connection-title" className="sr-only">
        {tr.connTitle}
      </h2>

      {profileOptions && profileOptions.length > 0 && onSelectTarget && (
        <div className="home-profile-bar">
          <div className="home-profile-select-wrap">
            <DsSelect
              value={selectedTarget || profileOptions[0].value}
              onValueChange={onSelectTarget}
              disabled={busy}
              ariaLabel={tr.myVpnsBtn}
              options={profileOptions}
            />
          </div>
          {onOpenProfiles && (
            <button
              type="button"
              className="ds-btn ds-btn-ghost home-profiles-btn"
              disabled={busy}
              onClick={onOpenProfiles}
            >
              {tr.myVpnsBtn}
            </button>
          )}
        </div>
      )}

      {isCombined && (
        <p className="muted home-combined-meta" role="status">
          {tr.combinedReadyCount} <strong>{readyProfilesCount}</strong>
        </p>
      )}

      <div className="home-power-area">
        <VpnPowerButton
          state={powerVisualState}
          sessionId={status?.sessionId}
          ariaLabel={powerLabel}
          statusTitle={powerStatusTitle}
          statusSubtitle={powerStatusSubtitle}
          busy={toggling}
          disabled={toggling || !status || (!canStop && (busy || (!needsCombinedSetup && (!ready || noNodes))))}
          onClick={onToggle}
        />

        {/* Keep concise technical compatibility note only when SSR-tested without mode button */}
        {!onOpenModeDialog && myVpnRunning && !tunActive && (
          <p className="muted home-compat-note">
            {myVpnPort ? `${tr.connSysProxyPortPrefix}${myVpnPort}` : tr.connSysProxyOn}
          </p>
        )}

        {onOpenModeDialog && (
          <div className="home-mode-wrap">
            <button
              type="button"
              className="ds-btn ds-btn-ghost sm home-mode-chip"
              disabled={busy}
              onClick={onOpenModeDialog}
            >
              <span>{modeChipLabel}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {canStop && <span className="muted home-mode-lock-note">{tr.modeStopToChange}</span>}
          </div>
        )}
      </div>

      {tunPermissionDenied && onFallbackToProxy && (
        <div className="alert err home-inline-alert" role="alert">
          <div className="alert-body">
            <div>{tr.modeTunDeniedTitle}</div>
            <div className="row-wrap" style={{ marginTop: 6 }}>
              <button type="button" className="sm primary" disabled={busy} onClick={onFallbackToProxy}>
                {tr.modeChooseProxyBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {!isCombined && !ready && <p className="warn">{tr.connFinishWizardWarn}</p>}
      {!isCombined && ready && noNodes && <p className="warn">{tr.diagFixNoNodesTitle}</p>}

      {status?.recovery && (
        <RecoveryDetails key={status.recovery.session + status.recovery.phase} report={status.recovery} />
      )}

      {connectionProblem && (
        <div className={`home-problem-card ${connectionProblem.severity}`} role="alert">
          <div className="home-problem-head">
            <div className="home-problem-title-wrap">
              <span className="home-problem-badge">
                {!canStop && connectionProblemAutoDisconnected
                  ? tr.problemAutoDisconnectedBadge
                  : tr.problemCheckFailedBadge}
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
                    setDiagOpen(true);
                  } else {
                    onProblemAction(connectionProblem.action!);
                  }
                }}
              >
                {connectionProblem.actionLabel}
              </button>
            )}
            <button
              type="button"
              className="ds-btn sm"
              onClick={() => setDiagOpen(true)}
            >
              {tr.problemOpenLogsBtn}
            </button>
          </div>
        </div>
      )}

      <div className="home-diag-strip">
        <span className={`home-diag-summary ${stripTone}`} role="status">
          {stripText}
        </span>
        <button
          type="button"
          className="ds-btn ds-btn-ghost sm home-diag-toggle"
          aria-expanded={diagOpen}
          onClick={handleToggleDiag}
        >
          <span>{diagOpen ? tr.homeCheckHideBtn : tr.homeCheckDetailsBtn}</span>
          {diagOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
      </div>

      <AnimatePresence initial={false}>
        {diagOpen && (
          <motion.div
            key="home-diag-details"
            className="home-diag-details"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={MOTION_DISCLOSURE}
            style={{ overflow: 'hidden' }}
          >
            <dl className="home-diag-rows">
              <div>
                <dt>{tr.diagRowSub}</dt>
                <dd className={checkingDiagnostics ? 'muted' : subRow.tone}>
                  {checkingDiagnostics ? tr.checking : subRow.text}
                </dd>
              </div>
              <div>
                <dt>{tr.diagRowNode}</dt>
                <dd className={checkingDiagnostics ? 'muted' : nodeRow.tone}>
                  {checkingDiagnostics ? tr.checking : nodeRow.text}
                </dd>
              </div>
              <div>
                <dt>{tr.diagRowTunnel}</dt>
                <dd className={tunnelRow.tone}>{tunnelRow.text}</dd>
              </div>
            </dl>

            {/* Exact problem-specific remediation */}
            <div className="home-diag-fixes">
              {noNodes && onOpenCountrySettings && (
                <div className="home-diag-fix-row">
                  <span className="warn">{tr.diagFixNoNodesTitle}</span>
                  <button type="button" className="sm primary" disabled={busy} onClick={onOpenCountrySettings}>
                    {tr.diagFixNoNodesBtn}
                  </button>
                </div>
              )}
              {pinnedNodeFailed && onSwitchToAutoNode && (
                <div className="home-diag-fix-row">
                  <span className="warn">{tr.diagFixPinnedNodeTitle}</span>
                  <button type="button" className="sm primary" disabled={busy} onClick={onSwitchToAutoNode}>
                    {tr.diagFixPinnedNodeBtn}
                  </button>
                </div>
              )}
              {subFailed && onOpenProfileSetup && (
                <div className="home-diag-fix-row">
                  <span className="err">{tr.diagFixSubTitle}</span>
                  <button type="button" className="sm primary" disabled={busy} onClick={onOpenProfileSetup}>
                    {tr.diagFixSubBtn}
                  </button>
                </div>
              )}
              {rulesFailedNames.length > 0 && onRetryRules && (
                <div className="home-diag-fix-row">
                  <span className="warn">{rulesFailedNames.join(', ')}</span>
                  <button type="button" className="sm" disabled={busy} onClick={onRetryRules}>
                    {tr.diagFixRulesBtn}
                  </button>
                </div>
              )}
              {tunnelFailedUnknown && (
                <div className="home-diag-fix-row">
                  <span className="err">
                    {tr.diagRowTunnel}: {tunnelCheck?.error || tr.homeCheckFail}
                    {tunnelCheck?.at
                      ? ` · ${tunnelCheck.at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
                      : ''}
                  </span>
                  <div className="row-wrap">
                    {onRunDiagnostics && (
                      <button type="button" className="sm primary" disabled={busy} onClick={onRunDiagnostics}>
                        {tr.diagFixUnknownBtn}
                      </button>
                    )}
                    {onExportDiagnostics && (
                      <button type="button" className="sm" disabled={busy} onClick={onExportDiagnostics}>
                        {tr.diagSaveReportBtn}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="home-diag-logs">
              <ConsoleDrawer logs={logs} title={tr.homeDiagLogsTitle} defaultOpen />
            </div>

            <div className="home-diag-footer">
              {onRunDiagnostics && (
                <button
                  type="button"
                  className="ds-btn sm"
                  disabled={busy || checkingDiagnostics || checkingTunnel}
                  aria-busy={checkingDiagnostics || checkingTunnel}
                  onClick={onRunDiagnostics}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {tr.diagRetryBtn}
                </button>
              )}
              {onOpenAdvancedDiagnostics && (
                <button type="button" className="ds-btn ds-btn-ghost sm" onClick={onOpenAdvancedDiagnostics}>
                  {tr.diagAdvancedBtn}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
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

export function VpnRules({
  status,
  busy,
  onRetry,
}: {
  status: ProxyStatus;
  busy: boolean;
  onRetry: () => void;
}) {
  const { tr } = useI18n();
  const { rules } = status;
  if (!rules || !status.myVpnRunning || status.reconnecting) return null;
  const labels = { off: tr.rulesOff, active: tr.rulesActive, unavailable: tr.rulesUnavailable };
  const failed = rules.ads === 'unavailable' || rules.geoIp === 'unavailable';
  return (
    <section className="card vpn-rules" aria-label={tr.rulesTitle}>
      <div className="row-wrap">
        <h2>{tr.rulesTitle}</h2>
        {failed && (
          <button className="ds-btn" disabled={busy} onClick={onRetry}>
            <RefreshCw size={15} aria-hidden />
            {tr.rulesRetryBtn}
          </button>
        )}
      </div>
      <div className="row-wrap" role="status">
        <span className={rules.ads === 'unavailable' ? 'warn' : ''}>
          {tr.rulesAdBlock}
          {labels[rules.ads]}
        </span>
        <span className={rules.geoIp === 'unavailable' ? 'warn' : ''}>
          {tr.rulesGeoIpRu}
          {labels[rules.geoIp]}
        </span>
      </div>
      {failed && (
        <p className="muted">
          {tr.rulesFailPrefix}
          {status.killSwitchActive ? tr.rulesFailKillSwitchSuffix : ''}.
        </p>
      )}
    </section>
  );
}

interface SubscriptionProps {
  title?: string;
  busy?: boolean;
  url: string;
  qr: string | null;
  copied: boolean;
  onCopy: () => void;
  // Combined VPN mode support
  isCombined?: boolean;
  readyProfilesCount?: number;
  combinedPublishedUrl?: string;
  combinedQrDataUrl?: string;
  publishingCombined?: boolean;
  combinedPublishError?: string;
  copiedList?: boolean;
  onPublishCombined?: () => void;
  onCopyCombinedList?: () => void;
  onCopyCombinedPublished?: () => void;
  profileKey?: string;
}

export function VpnSubscription({
  url,
  qr,
  copied,
  onCopy,
  busy = false,
  isCombined = false,
  readyProfilesCount = 0,
  combinedPublishedUrl = '',
  combinedQrDataUrl = '',
  publishingCombined = false,
  combinedPublishError = '',
  copiedList = false,
  onPublishCombined,
  onCopyCombinedList,
  onCopyCombinedPublished,
  profileKey = '',
}: SubscriptionProps) {
  const { tr } = useI18n();
  const [qrOpen, setQrOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState('');

  // Close QR automatically when switching profile or URL
  useEffect(() => {
    setQrOpen(false);
    setMessage('');
  }, [url, isCombined, profileKey, combinedPublishedUrl]);

  async function openHiddify(target?: 'personal' | 'combined') {
    setOpening(true);
    setMessage('');
    try {
      const result = await window.vpnApi.openHiddify(target);
      setMessage(result.ok ? tr.subHiddifyConfirm : result.error || tr.subHiddifyCheck);
    } catch {
      setMessage(tr.subHiddifyFailed);
    } finally {
      setOpening(false);
    }
  }

  if (isCombined) {
    return (
      <section className="card home-sub-card" aria-labelledby="vpn-subscription-title">
        <h2 id="vpn-subscription-title">{tr.combinedSubTitle}</h2>
        {combinedPublishedUrl ? (
          <>
            <div className="home-sub-url mono">{combinedPublishedUrl}</div>
            <div className="row-wrap home-sub-actions">
              <button
                type="button"
                className="ds-btn ds-btn-primary"
                disabled={opening}
                aria-busy={opening}
                onClick={() => void openHiddify('combined')}
              >
                <ExternalLink size={15} aria-hidden="true" />
                {opening ? tr.subOpeningHiddify : tr.subOpenHiddify}
              </button>
              <button
                type="button"
                className="ds-btn"
                onClick={onCopyCombinedPublished || onCopy}
              >
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {copied ? tr.copied : tr.copy}
              </button>
              <button
                type="button"
                className="ds-btn"
                aria-expanded={qrOpen}
                onClick={() => setQrOpen((prev) => !prev)}
              >
                <QrCode size={15} aria-hidden="true" />
                {qrOpen ? tr.subHideQr : tr.subShowQr}
              </button>
            </div>
            {message && <p className="muted" role="status">{message}</p>}
            <AnimatePresence initial={false}>
              {qrOpen && (
                <motion.div
                  key="combined-qr"
                  className="home-qr-panel"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={MOTION_DISCLOSURE}
                  style={{ overflow: 'hidden' }}
                >
                  <div className="vpn-subscription">
                    <div className="qr-wrap" aria-busy={!combinedQrDataUrl}>
                      {combinedQrDataUrl ? (
                        <img src={combinedQrDataUrl} alt={tr.subQrAlt} width={144} height={144} />
                      ) : (
                        <div className="vpn-qr-placeholder" />
                      )}
                    </div>
                    <p className="muted">{tr.subQrHint}</p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            {onCopyCombinedList && (
              <div className="row-wrap">
                <button type="button" className="ds-btn ds-btn-ghost sm" disabled={busy} onClick={onCopyCombinedList}>
                  {copiedList ? tr.copied : tr.combinedCopyListBtn}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="muted">{tr.allVpnSharedLinkDesc}</p>
            {combinedPublishError && (
              <div className="alert err" role="alert" style={{ width: '100%' }}>
                {combinedPublishError}
              </div>
            )}
            <div className="row-wrap home-sub-actions">
              {onPublishCombined && (
                <button
                  type="button"
                  className="ds-btn ds-btn-primary"
                  disabled={busy || publishingCombined || readyProfilesCount === 0}
                  aria-busy={publishingCombined}
                  onClick={onPublishCombined}
                >
                  {publishingCombined
                    ? tr.allVpnPublishing
                    : combinedPublishError
                      ? tr.combinedRetryPublishBtn
                      : tr.combinedPublishBtn}
                </button>
              )}
              {onCopyCombinedList && (
                <button
                  type="button"
                  className="ds-btn"
                  disabled={busy || readyProfilesCount === 0}
                  onClick={onCopyCombinedList}
                >
                  {copiedList ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                  {copiedList ? tr.copied : tr.combinedCopyListBtn}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="card home-sub-card" aria-labelledby="vpn-subscription-title">
      <h2 id="vpn-subscription-title">{tr.homeSubTitle}</h2>
      {url ? (
        <>
          <div className="home-sub-url mono">{url}</div>
          <div className="row-wrap home-sub-actions">
            <button
              type="button"
              className="ds-btn ds-btn-primary"
              disabled={opening}
              aria-busy={opening}
              onClick={() => void openHiddify('personal')}
            >
              <ExternalLink size={15} aria-hidden="true" />
              {opening ? tr.subOpeningHiddify : tr.subOpenHiddify}
            </button>
            <button type="button" className="ds-btn" onClick={onCopy}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copied ? tr.copied : tr.copy}
            </button>
            <button
              type="button"
              className="ds-btn"
              aria-expanded={qrOpen}
              onClick={() => setQrOpen((prev) => !prev)}
            >
              <QrCode size={15} aria-hidden="true" />
              {qrOpen ? tr.subHideQr : tr.subShowQr}
            </button>
          </div>
          {message && (
            <p className="muted" role="status">
              {message}
            </p>
          )}
          <AnimatePresence initial={false}>
            {qrOpen && (
              <motion.div
                key="personal-qr"
                className="home-qr-panel"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={MOTION_DISCLOSURE}
                style={{ overflow: 'hidden' }}
              >
                <div className="vpn-subscription">
                  {qr !== '' && (
                    <div className="qr-wrap" aria-busy={qr === null}>
                      {qr ? (
                        <img src={qr} alt={tr.subQrAlt} width={144} height={144} />
                      ) : (
                        <div className="vpn-qr-placeholder" />
                      )}
                    </div>
                  )}
                  <p className="muted">{qr === '' ? tr.subCopyHint : tr.subQrHint}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      ) : (
        <p className="muted">{tr.subPendingGcore}</p>
      )}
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
  const { tr } = useI18n();
  const rows = report?.steps
    ? [
        ...report.steps.map((step) => ({
          label: step.label,
          result: {
            tone: step.status === 'ok' ? 'ok' : step.status === 'fail' ? 'err' : 'muted',
            text: step.detail,
          },
        })),
        {
          label: tr.diagTunnelReq,
          result: proxy
            ? { tone: proxy.ok ? 'ok' : 'err', text: proxy.ok ? tr.diagHttp204Ok : proxy.error || `${tr.connNoResponse}.` }
            : { tone: 'muted', text: tr.diagStartVpnDot },
        },
      ]
    : [
        {
          label: tr.diagSubRow,
          result: report?.subscription.ok
            ? {
                tone: 'ok',
                text:
                  report.subscription.latencyMs != null
                    ? `${tr.diagAvailable} · ${report.subscription.latencyMs} ${tr.msUnit}`
                    : tr.diagAvailable,
              }
            : report && { tone: 'err', text: report.subscription.error || tr.diagSubUnavailable },
        },
        { label: tr.diagNodesRow, result: report && summarizeNodes(report.nodes, tr) },
        {
          label: tr.diagProxyReqRow,
          result:
            report &&
            (proxy
              ? {
                  tone: proxy.ok ? 'ok' : 'err',
                  text: proxy.ok
                    ? proxy.latencyMs != null
                      ? `${tr.diagRespReceived} · ${proxy.latencyMs} ${tr.msUnit}`
                      : tr.diagRespReceived
                    : proxy.error || tr.connNoResponse,
                }
              : { tone: '', text: proxyRunning ? tr.diagRepeatCheck : tr.diagStartVpn }),
        },
      ];

  return (
    <section className="card" aria-labelledby="vpn-diagnostics-title">
      <div className="row-wrap vpn-diagnostics-header">
        <h2 id="vpn-diagnostics-title">{tr.diagTitle}</h2>
        <button aria-busy={checking} disabled={busy || !ready} onClick={onCheck}>
          {tr.diagCheckBtn}
        </button>
      </div>
      <p className="muted">{tr.diagSubtitle}</p>
      <div role="status" aria-busy={checking}>
        <dl className="vpn-checks">
          {rows.map(({ label, result }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={checking ? 'muted' : result?.tone || 'muted'}>
                {checking ? tr.checking : result?.text || tr.diagWaiting}
              </dd>
            </div>
          ))}
        </dl>
        {!checking && report && (
          <p className="muted vpn-check-advice">
            {report.steps
              ? report.steps.find((step) => step.status === 'fail')?.detail
              : diagnosticAdvice(report, proxy, proxyRunning, tr)}
          </p>
        )}
      </div>
    </section>
  );
}

function summarizeNodes(nodes: DirectVpnChecks['nodes'], tr: I18nStrings) {
  if (!nodes) return { tone: 'err', text: tr.diagNodesFailed };
  if (!nodes.length) return { tone: 'warn', text: tr.diagNodesEmpty };
  const available = nodes.filter((node) => node.ok).length;
  return {
    tone: available === nodes.length ? 'ok' : available ? 'warn' : 'err',
    text: `${tr.diagNodesAvailPrefix}${available}${tr.diagNodesAvailOf}${nodes.length}`,
  };
}

function diagnosticAdvice(
  { subscription, nodes }: DirectVpnChecks,
  proxy: ProxyCheck | null,
  proxyRunning: boolean,
  tr: I18nStrings
) {
  if (proxy && !proxy.ok) return tr.diagAdviceProxyFail;
  if (!subscription.ok) return tr.diagAdviceSubFail;
  if (nodes?.length === 0) return tr.diagAdviceNodesEmpty;
  if (!nodes || nodes.some((node) => !node.ok)) return tr.diagAdviceNodesFail;
  if (!proxy && !proxyRunning) return tr.diagAdviceStartVpn;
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
  const { tr } = useI18n();
  return (
    <section className="card" aria-labelledby="vpn-leak-title">
      <div className="row-wrap vpn-diagnostics-header">
        <h2 id="vpn-leak-title">{tr.leakTitle}</h2>
        <button className="sm" aria-busy={checking} disabled={busy || !proxyRunning} onClick={onRun}>
          {checking ? tr.checking : tr.leakRunBtn}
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
            {tr.leakEmptyHint}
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
  const { tr } = useI18n();
  return (
    <section className="card" aria-labelledby="vpn-speed-title">
      <div className="row-wrap vpn-diagnostics-header">
        <h2 id="vpn-speed-title">{tr.speedTitle}</h2>
        {running ? (
          <button className="sm danger" onClick={onCancel}>
            {tr.secCancelBtn}
          </button>
        ) : (
          <button className="sm" disabled={!proxyRunning} onClick={onStart}>
            {tr.speedStartBtn}
          </button>
        )}
      </div>
      <div className="row-wrap">
        <div className="inline-field">
          <span className="muted">{tr.speedSizeLabel}</span>
          <DsSelect
            compact
            ariaLabel={tr.speedSizeAria}
            value={String(sizeMb)}
            disabled={running}
            onValueChange={(v) => onSizeChange(Number(v) as SpeedTestSizeMb)}
            options={[
              { value: '1', label: `1 ${tr.unitMb}` },
              { value: '5', label: `5 ${tr.unitMb}` },
              { value: '10', label: `10 ${tr.unitMb}` },
              { value: '25', label: `25 ${tr.unitMb}` },
            ]}
          />
        </div>
        <div className="inline-field">
          <span className="muted">{tr.speedDirLabel}</span>
          <DsSelect
            compact
            ariaLabel={tr.speedDirAria}
            value={direction}
            disabled={running}
            onValueChange={(v) => onDirectionChange(v as SpeedTestDirection)}
            options={[
              { value: 'both', label: tr.speedDirBoth },
              { value: 'download', label: tr.speedDirDown },
              { value: 'upload', label: tr.speedDirUp },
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
            <p className="muted">
              {tr.speedRunningPrefix}
              {sizeMb}
              {tr.speedRunningSuffix}
            </p>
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
              <p className="muted">{tr.speedCanceled}</p>
            ) : result.ok ? (
              <dl className="vpn-checks">
                <div>
                  <dt>{tr.speedPingMedian}</dt>
                  <dd className="ok">{result.pingMs != null ? `${result.pingMs} ${tr.msUnit}` : '—'}</dd>
                </div>
                <div>
                  <dt>Download</dt>
                  <dd className="ok">
                    {result.downloadMbps != null ? `${result.downloadMbps} ${tr.unitMbps}` : '—'}
                  </dd>
                </div>
                <div>
                  <dt>Upload</dt>
                  <dd className="ok">
                    {result.uploadMbps != null ? `${result.uploadMbps} ${tr.unitMbps}` : '—'}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="err">{result.error || tr.speedFailed}</p>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
