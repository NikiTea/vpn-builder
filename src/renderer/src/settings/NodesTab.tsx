import { useMemo } from 'react';
import { motion } from 'motion/react';
import { Activity, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { BuilderState, GcoreNodeTestResult, ProxyStatus, PublicIpInfo } from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import type { I18nStrings } from '../lib/i18n';
import { useI18n } from '../lib/i18nContext';
import { MOTION_SWAP } from '../lib/motionTokens';
import {
  groupNodesByCountry,
  pickBestNodeTagInGroup,
  resolveCountryValueForSelection,
} from '../lib/nodeCountries';
import { ActiveNode, TrafficStrip } from '../MyVpn';
import type { SecuritySettingPatch } from './types';

function formatPingErrorShort(tr: I18nStrings, err?: string): string {
  if (!err) return tr.pingError;
  if (/^\d+:error:|ERR_TLS|CERT_|SSL|handshake|wrong version/i.test(err)) return tr.pingTlsError;
  if (err.length > 24) return `${err.slice(0, 22)}…`;
  return err;
}

function PingBadge({ result, tr }: { result?: GcoreNodeTestResult; tr: I18nStrings }) {
  const key = !result ? 'idle' : !result.ok ? `err-${result.error}` : `ok-${result.latencyMs}`;
  const content = !result ? (
    <span className="ping-pill ping-idle">{tr.pingUnchecked}</span>
  ) : !result.ok ? (
    <span className="ping-pill ping-bad" title={result.error || tr.pingError}>
      <span className="ping-dot" />
      {formatPingErrorShort(tr, result.error)}
    </span>
  ) : (
    <span
      className={`ping-pill ${(result.latencyMs ?? 0) < 150 ? 'ping-good' : (result.latencyMs ?? 0) <= 350 ? 'ping-warn' : 'ping-bad'}`}
    >
      <span className="ping-dot" />
      {result.latencyMs ?? 0} {tr.msUnit}
      {result.httpStatus ? ` · HTTP ${result.httpStatus}` : ''}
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

export interface NodesTabProps {
  state: BuilderState | null;
  status: ProxyStatus | null;
  oauthLoggedIn: boolean;
  busy: boolean;
  action: string;
  stateLocked: boolean;
  noNodes: boolean;
  nodeTests: Record<string, GcoreNodeTestResult>;
  newIp: string;
  ipError: boolean;
  newIpName: string;
  publicIp?: PublicIpInfo | null;
  checkingPublicIp?: boolean;
  onCheckPublicIp?: () => void;
  onSelectNode: (tag: string) => void;
  onSecuritySetting: (patch: SecuritySettingPatch) => void;
  onRunNodePing: () => void;
  onRedeployWithIps: () => void;
  onLoadAllCountries?: () => void;
  onSetNewIp: (value: string) => void;
  onSetNewIpName: (value: string) => void;
  onAddIp: () => void;
  onRemoveIp: (index: number) => void;
}

export function NodesTab(props: NodesTabProps) {
  const { tr, locale } = useI18n();
  const {
    state,
    status,
    oauthLoggedIn,
    busy,
    action,
    stateLocked,
    noNodes,
    nodeTests,
    newIp,
    ipError,
    newIpName,
    publicIp,
    checkingPublicIp,
    onCheckPublicIp,
    onSelectNode,
    onSecuritySetting,
    onRunNodePing,
    onRedeployWithIps,
    onLoadAllCountries,
    onSetNewIp,
    onSetNewIpName,
    onAddIp,
    onRemoveIp,
  } = props;

  const nodes = state?.nodes ?? [];
  const groups = useMemo(() => groupNodesByCountry(nodes, locale), [nodes, locale]);
  const selectedTag = status?.nodeHealth?.mode ?? state?.selectedNodeTag ?? 'auto';
  const selectedCountry = resolveCountryValueForSelection(selectedTag, groups);
  const canStop = Boolean(
    status?.myVpnRunning || status?.reconnecting || status?.systemProxyEnabled || status?.proxyProtectionActive
  );

  const handleCountryChange = (countryKey: string) => {
    if (countryKey === 'auto') {
      onSelectNode('auto');
      return;
    }
    const group = groups.find((g) => g.key === countryKey);
    if (!group) {
      onSelectNode('auto');
      return;
    }
    const bestTag = pickBestNodeTagInGroup(group, status?.nodeHealth?.delays, nodeTests);
    onSelectNode(bestTag);
  };

  return (
    <>
      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.connectionModeTitle}</h2>
            <p className="ds-subtitle">{tr.connIdleHint}</p>
          </div>
        </div>
        <div className="ds-segmented" role="radiogroup" aria-label={tr.connModeAria}>
          {(
            [
              { id: 'proxy', label: tr.modeProxyTitle },
              { id: 'tun', label: tr.modeTunTitle },
            ] as const
          ).map((m) => {
            const active = (state?.connectionMode || 'proxy') === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={stateLocked}
                className={`ds-segmented-item ${active ? 'is-active' : ''}`}
                onClick={() => onSecuritySetting({ connectionMode: m.id, connectionModeConfirmed: true })}
              >
                {active && <span className="ds-segmented-bg" />}
                <span className="ds-segmented-label">{m.label}</span>
              </button>
            );
          })}
        </div>
        <p className="ds-note">
          {state?.connectionMode === 'tun' ? tr.modeTunDesc : tr.modeProxyDesc}
          {canStop ? ` ${tr.modeStopToChange}` : ''}
        </p>
      </section>

      <section className="ds-card">
        <div className="ds-card-header">
          <div>
            <h2 className="ds-title">{tr.connectionCountryTitle}</h2>
            <p className="ds-subtitle">{tr.connectionCountrySub}</p>
          </div>
        </div>
        <div className="ds-field ds-field-full">
          <span className="ds-field-label">{tr.countryLabel}</span>
          <DsSelect
            ariaLabel={tr.countrySelectorAria}
            value={selectedCountry}
            disabled={busy || status?.reconnecting || nodes.length === 0}
            onValueChange={handleCountryChange}
            options={[
              { value: 'auto', label: tr.countryAuto },
              ...groups.map((g) => ({
                value: g.key,
                label: g.label,
              })),
            ]}
          />
        </div>
        {noNodes && <p className="ds-note ds-note-warn">{tr.nodesEmptyWarn}</p>}
        {status?.myVpnRunning && !status.reconnecting && <ActiveNode status={status} />}
      </section>

      <details className="ds-details">
        <summary>{tr.techDetailsSummary}</summary>
        <div className="ds-details-body">
          <TrafficStrip active={Boolean(status?.myVpnRunning)} />

          {onCheckPublicIp && (
            <div className="ds-kv-item">
              <div className="ds-kv-meta">
                <span className="ds-kv-label">
                  {tr.connPublicIpLabel} {publicIp ? (publicIp.viaProxy ? tr.connViaVpn : tr.connDirect) : ''}
                </span>
                {checkingPublicIp ? (
                  <span className="muted">{tr.connDetectingIp}</span>
                ) : publicIp?.ok ? (
                  <span className="ds-kv-value ds-mono">
                    {publicIp.countryCode ? `[${publicIp.countryCode}] ` : ''}
                    {publicIp.ip}
                    {publicIp.country ? ` · ${publicIp.country}` : ''}
                    {publicIp.isp ? ` · ${publicIp.isp}` : ''}
                  </span>
                ) : publicIp?.error ? (
                  <span className="ds-error-text">{publicIp.error}</span>
                ) : (
                  <span className="muted">{tr.connCheckIpHint}</span>
                )}
              </div>
              <button
                type="button"
                className="ds-btn"
                disabled={busy || checkingPublicIp}
                aria-busy={checkingPublicIp}
                onClick={onCheckPublicIp}
              >
                {checkingPublicIp ? '…' : publicIp ? tr.connRefreshIpBtn : tr.connCheckIpBtn}
              </button>
            </div>
          )}

          <div className="ds-actions">
            <button
              className="ds-btn ds-btn-primary"
              aria-busy={busy && action === 'test'}
              disabled={busy || !state?.gcoreDomain}
              onClick={onRunNodePing}
            >
              <Activity size={14} />
              {tr.nodesCheckTls}
            </button>
            <button
              className="ds-btn"
              aria-busy={busy && action === 'update'}
              disabled={busy || !oauthLoggedIn}
              onClick={onRedeployWithIps}
            >
              <RefreshCw size={14} />
              {tr.nodesRedeployIps}
            </button>
            {onLoadAllCountries && (
              <button className="ds-btn" disabled={busy} onClick={onLoadAllCountries}>
                <Plus size={14} />
                {tr.nodesLoadAllCountries}
              </button>
            )}
          </div>

          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th style={{ width: '28%' }}>{tr.nodesColIp}</th>
                  <th>{tr.nodesColName}</th>
                  <th style={{ width: '24%' }}>{tr.nodesColStatus}</th>
                  <th style={{ width: 48 }} aria-label={tr.nodesColActions} />
                </tr>
              </thead>
              <tbody>
                {nodes.map(([ip, name], index) => {
                  const t = nodeTests[ip];
                  const liveDelay = status?.nodeHealth?.delays?.[`node-${index + 1}`];
                  const effective =
                    t ??
                    (typeof liveDelay === 'number'
                      ? { ip, name, ok: true, latencyMs: liveDelay }
                      : undefined);
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: composite ip-index key asserted by regression test
                    <tr key={`${ip}-${index}`}>
                      <td className="ds-mono">{ip}</td>
                      <td className="ds-node-name">{name}</td>
                      <td>
                        <PingBadge result={effective} tr={tr} />
                      </td>
                      <td className="ds-td-action">
                        <button
                          className="ds-icon-btn ds-icon-btn-danger"
                          disabled={busy || nodes.length === 1}
                          aria-label={`${tr.nodesDeleteAria} ${ip}`}
                          title={
                            nodes.length === 1
                              ? tr.nodesCannotDeleteLast
                              : `${tr.nodesDeleteAria} ${ip}`
                          }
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

          {nodes.length === 1 && <p className="ds-note">{tr.nodesLastGuard}</p>}

          <div className="ds-add-ip-bar">
            <input
              type="text"
              className="ds-input ds-mono"
              aria-label={tr.nodesNewIpAria}
              placeholder={tr.nodesNewIpPlaceholder}
              value={newIp}
              aria-invalid={ipError}
              aria-describedby={ipError ? 'ip-error' : undefined}
              onChange={(e) => onSetNewIp(e.target.value)}
            />
            <input
              type="text"
              className="ds-input"
              aria-label={tr.nodesColName}
              placeholder={tr.nodesNewNamePlaceholder}
              value={newIpName}
              onChange={(e) => onSetNewIpName(e.target.value)}
            />
            <button
              className="ds-btn ds-btn-primary ds-add-btn"
              disabled={busy || !newIp.trim()}
              onClick={onAddIp}
            >
              <Plus size={14} />
              {tr.nodesAddBtn}
            </button>
          </div>
          {ipError && (
            <p className="ds-error-text" role="alert" id="ip-error">
              {tr.nodesInvalidIpErr}
            </p>
          )}
        </div>
      </details>
    </>
  );
}
