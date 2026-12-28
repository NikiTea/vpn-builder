import { AnimatePresence, motion } from 'motion/react';
import type {
  LeakTestReport,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
} from '../../../shared/types';
import { DsSelect } from '../components/DsSelect';
import type { I18nStrings } from '../lib/i18n';
import { useI18n } from '../lib/i18nContext';
import { MOTION_ENTER } from '../lib/motionTokens';
import type { DirectVpnChecks, ProxyCheck } from '../vpnDiagnostics';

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

export function summarizeNodes(nodes: DirectVpnChecks['nodes'], tr: I18nStrings) {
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
