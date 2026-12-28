import { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Wand2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ConnectionMode, ProxyStatus, PublicIpInfo, TrafficStats } from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import { RecoveryDetails } from '../components/RecoveryDetails';
import { VpnPowerButton } from '../components/VpnPowerButton';
import { ConsoleDrawer, type LogEntry } from '../ConsoleDrawer';
import { useI18n } from '../lib/i18nContext';
import { MOTION_DISCLOSURE, MOTION_ENTER } from '../lib/motionTokens';
import { isProblemAutoFixable, type VpnProblemAction, type VpnProblemDefinition } from '../lib/vpnProblems';
import { ServicePicker } from '../ServicePicker';
import type { DirectVpnChecks } from '../vpnDiagnostics';
import { TrafficStrip } from './TrafficStrip';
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
