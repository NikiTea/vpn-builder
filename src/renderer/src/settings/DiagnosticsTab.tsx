import { Download } from 'lucide-react';
import type {
  LeakTestReport,
  ProxyStatus,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
} from '../../../shared/types';
import { Connections } from '../Connections';
import { ConsoleDrawer, type LogEntry } from '../ConsoleDrawer';
import { DpiAutoTuneCard } from '../components/DpiAutoTuneCard';
import { StabilityHistoryCard } from '../components/StabilityHistoryCard';
import { useI18n } from '../lib/i18nContext';
import { getAllVpnProblems } from '../lib/vpnProblems';
import { VpnDiagnostics, VpnLeakTest, VpnRules, VpnSpeedTest } from '../MyVpn';
import type { DirectVpnChecks, ProxyCheck } from '../vpnDiagnostics';

export interface DiagnosticsTabProps {
  ready: boolean;
  busy: boolean;
  checking: boolean;
  status: ProxyStatus | null;
  directChecks: DirectVpnChecks | null;
  proxyCheck: ProxyCheck | null;
  logs: LogEntry[];
  leakReport: LeakTestReport | null;
  checkingLeak: boolean;
  speedRunning: boolean;
  speedSizeMb: SpeedTestSizeMb;
  speedDirection: SpeedTestDirection;
  speedResult: SpeedTestResult | null;
  onRunDiagnostics: (includeProxy: boolean) => void;
  onRetryRules: () => void;
  onRunLeakTest: () => void;
  onSpeedSizeChange: (size: SpeedTestSizeMb) => void;
  onSpeedDirectionChange: (dir: SpeedTestDirection) => void;
  onRunSpeedTest: () => void;
  onCancelSpeedTest: () => void;
  onEditRuleFromConnections: (host: string) => void;
  onExportDiagnostics?: () => void;
}

export function DiagnosticsTab({
  ready,
  busy,
  checking,
  status,
  directChecks,
  proxyCheck,
  logs,
  leakReport,
  checkingLeak,
  speedRunning,
  speedSizeMb,
  speedDirection,
  speedResult,
  onRunDiagnostics,
  onRetryRules,
  onRunLeakTest,
  onSpeedSizeChange,
  onSpeedDirectionChange,
  onRunSpeedTest,
  onCancelSpeedTest,
  onEditRuleFromConnections,
  onExportDiagnostics,
}: DiagnosticsTabProps) {
  const { tr, locale } = useI18n();
  const proxyRunning = Boolean(status?.myVpnRunning && !status.reconnecting);
  const allProblems = getAllVpnProblems(locale);

  return (
    <>
      <VpnDiagnostics
        ready={ready}
        busy={busy}
        checking={checking}
        report={directChecks}
        proxy={proxyCheck}
        proxyRunning={proxyRunning}
        onCheck={() => onRunDiagnostics(true)}
      />

      {status && <VpnRules status={status} busy={busy} onRetry={onRetryRules} />}

      <StabilityHistoryCard health={status?.nodeHealth} />

      <DpiAutoTuneCard ready={ready} busy={busy} />

      <Connections key={status?.sessionId} status={status} onEdit={onEditRuleFromConnections} />

      <div className="grid-2" data-desktop="">
        <VpnLeakTest
          proxyRunning={proxyRunning}
          busy={busy}
          checking={checkingLeak}
          report={leakReport}
          onRun={onRunLeakTest}
        />
        <VpnSpeedTest
          proxyRunning={proxyRunning}
          running={speedRunning}
          sizeMb={speedSizeMb}
          direction={speedDirection}
          result={speedResult}
          onSizeChange={onSpeedSizeChange}
          onDirectionChange={onSpeedDirectionChange}
          onStart={onRunSpeedTest}
          onCancel={onCancelSpeedTest}
        />
      </div>

      {onExportDiagnostics && (
        <section className="ds-card">
          <div className="ds-card-header">
            <div>
              <h2 className="ds-title">{tr.diagExportTitle}</h2>
              <p className="ds-subtitle">{tr.diagExportSub}</p>
            </div>
            <button type="button" className="ds-btn" disabled={busy} onClick={onExportDiagnostics}>
              <Download size={14} />
              {tr.exportDiag}
            </button>
          </div>
        </section>
      )}

      <section className="ds-card">
        <details className="problems-catalog">
          <summary className="problems-catalog-summary">
            <div>
              <h2 className="ds-title">{tr.problemCatalogTitle}</h2>
              <p className="ds-subtitle">{tr.problemCatalogSub}</p>
            </div>
          </summary>
          <div className="problems-catalog-list">
            {allProblems.map((problem) => (
              <article key={problem.id} className="problems-catalog-item">
                <h3>{problem.title}</h3>
                <p className="muted">{problem.description}</p>
                <ol>
                  {problem.fixes.map((fix, idx) => (
                    <li key={idx}>{fix}</li>
                  ))}
                </ol>
              </article>
            ))}
          </div>
        </details>
      </section>

      <ConsoleDrawer logs={logs} />
    </>
  );
}
