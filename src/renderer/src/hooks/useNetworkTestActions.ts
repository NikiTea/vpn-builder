import { useState } from 'react';
import { toast } from 'sonner';
import type {
  BuilderState,
  GcoreNodeTestResult,
  LeakTestReport,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
} from '../../../shared/types';
import { isPrivateOrReservedIpv4 } from '../lib/validation';
import { checkDirectVpn } from '../vpnDiagnostics';
import type { VpnCore } from './useVpnCore';

export function useNetworkTestActions(
  core: VpnCore,
  deploy: (domain?: string) => Promise<{ ok: boolean; error?: string; state?: BuilderState }>
) {
  const {
    state,
    status,
    tr,
    busy,
    directChecksRevision,
    connectionRevision,
    setState,
    setBusy,
    setAction,
    setBanner,
    setDirectChecks,
    setProxyCheck,
    clearTestResults,
  } = core;

  const [newIp, setNewIp] = useState('');
  const [ipError, setIpError] = useState(false);
  const [newIpName, setNewIpName] = useState('');
  const [leakReport, setLeakReport] = useState<LeakTestReport | null>(null);
  const [checkingLeak, setCheckingLeak] = useState(false);
  const [speedSizeMb, setSpeedSizeMb] = useState<SpeedTestSizeMb>(5);
  const [speedDirection, setSpeedDirection] = useState<SpeedTestDirection>('both');
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedResult, setSpeedResult] = useState<SpeedTestResult | null>(null);
  const [scanCustomIps, setScanCustomIps] = useState('');
  const [scanningIps, setScanningIps] = useState(false);
  const [scanResults, setScanResults] = useState<GcoreNodeTestResult[]>([]);
  const [selectedScanIps, setSelectedScanIps] = useState<Set<string>>(new Set());
  const [scanSkipped, setScanSkipped] = useState(0);

  const handleRunDiagnostics = async (includeProxy: boolean) => {
    if (!state) return;
    const directRev = directChecksRevision.current;
    const revision = connectionRevision.current;
    setAction(includeProxy ? 'diagnose' : 'test');
    setBusy(true);
    if (includeProxy) setProxyCheck(null);
    try {
      const [direct, proxy] = await Promise.all([
        checkDirectVpn(window.vpnApi, state, core.locale),
        includeProxy && status?.myVpnRunning && !status.reconnecting
          ? Promise.resolve()
              .then(() => window.vpnApi.diagnoseMyVpn())
              .catch(() => ({ ok: false, error: tr.errProxyCheck }))
          : null,
      ]);
      if (directRev === directChecksRevision.current) setDirectChecks(direct);
      if (includeProxy && revision === connectionRevision.current) setProxyCheck(proxy);
    } catch (error) {
      if (directRev === directChecksRevision.current) {
        setBanner({
          type: 'err',
          text: `${tr.errDiagnostics}: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    } finally {
      setAction('');
      setBusy(false);
    }
  };

  const saveNodes = async (nodes: BuilderState['nodes']) => {
    setBusy(true);
    setAction('nodes');
    try {
      setState(await window.vpnApi.updateState({ nodes }));
      clearTestResults();
      setBanner(null);
      return true;
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errSaveNodes}: ${error instanceof Error ? error.message : String(error)}`,
      });
      return false;
    } finally {
      setAction('');
      setBusy(false);
    }
  };

  const handleAddIp = async () => {
    if (busy || !state || !newIp.trim()) return;
    if (state.nodes.length >= 100) {
      setBanner({ type: 'warn', text: tr.warnNodesLimit });
      return;
    }
    const ip = newIp.trim();
    const octets = ip.split('.');
    const validIpv4 = octets.length === 4 && octets.every((o) => /^(0|[1-9]\d{0,2})$/.test(o) && Number(o) <= 255);
    if (!validIpv4) {
      setIpError(true);
      return;
    }
    if (isPrivateOrReservedIpv4(octets.map(Number))) {
      setBanner({ type: 'err', text: tr.errPrivateIpv4 });
      return;
    }
    if (state.nodes.some(([addr]) => addr === ip)) {
      setBanner({ type: 'warn', text: `${tr.warnIpExistsPrefix}${ip}${tr.warnIpExistsSuffix}` });
      return;
    }
    const label = newIpName.trim() || `${state.nodes.length + 1}. Gcore (${octets.slice(0, 2).join('.')})`;
    if (label.length > 120) {
      setBanner({ type: 'warn', text: tr.warnNodeNameLong });
      return;
    }
    const normalizedLabel = label.toLowerCase();
    if (state.nodes.some(([, existingName]) => existingName.trim().toLowerCase() === normalizedLabel)) {
      setBanner({ type: 'warn', text: `${tr.warnNodeNameExistsPrefix}${label}${tr.warnNodeNameExistsSuffix}` });
      return;
    }
    if (await saveNodes([...state.nodes, [ip, label]])) {
      setNewIp('');
      setNewIpName('');
      toast.success(`${tr.toastNodeAddedPrefix}${ip}${tr.toastNodeAddedSuffix}`);
    }
  };

  const handleRemoveIp = async (index: number) => {
    if (busy || !state || state.nodes.length <= 1) return;
    const removedIp = state.nodes[index]?.[0];
    if ((await saveNodes(state.nodes.filter((_, i) => i !== index))) && removedIp) {
      toast.info(`${tr.toastNodeAddedPrefix}${removedIp}${tr.toastNodeRemovedSuffix}`);
    }
  };

  const handleRedeployWithIps = async () => {
    setAction('update');
    setBusy(true);
    setBanner({ type: 'info', text: tr.msgRedeployingIps });
    try {
      const res = await deploy();
      if (res.ok) {
        toast.success(tr.toastWorkerUpdatedIps);
        setBanner({ type: 'ok', text: tr.bannerWorkerUpdatedIps });
      } else {
        setBanner({ type: 'err', text: res.error || tr.errRedeploy });
      }
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errRedeploy}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      setAction('');
      setBusy(false);
    }
  };

  const handleRunLeakTest = async () => {
    setCheckingLeak(true);
    try {
      const report = await window.vpnApi.runLeakTest();
      setLeakReport(report);
      if (report.error) setBanner({ type: 'warn', text: report.error });
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setCheckingLeak(false);
    }
  };

  const handleRunSpeedTest = async () => {
    setSpeedRunning(true);
    setSpeedResult(null);
    try {
      setSpeedResult(await window.vpnApi.runSpeedTest({ sizeMb: speedSizeMb, direction: speedDirection }));
    } catch (error) {
      setSpeedResult({
        ok: false,
        sizeMb: speedSizeMb,
        direction: speedDirection,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSpeedRunning(false);
    }
  };

  const handleCancelSpeedTest = async () => {
    try {
      await window.vpnApi.cancelSpeedTest();
    } catch {
      // ignore
    }
  };

  const handleScanCleanIps = async () => {
    if (!state?.gcoreDomain) return;
    setScanningIps(true);
    try {
      const custom = scanCustomIps.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
      const res = await window.vpnApi.scanCleanIps(custom);
      if (!res.ok) {
        setBanner({ type: 'err', text: res.error || tr.errScanIps });
        setScanResults([]);
        setScanSkipped(res.skippedPrivate || 0);
        return;
      }
      setScanResults(res.results);
      setScanSkipped(res.skippedPrivate || 0);
      setSelectedScanIps(new Set(res.results.filter((r) => r.ok).slice(0, 3).map((r) => r.ip)));
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setScanningIps(false);
    }
  };

  const applyScannedNodes = async (items: GcoreNodeTestResult[]) => {
    if (!state || items.length === 0) return;
    setBusy(true);
    try {
      const nextNodes: Array<[string, string]> = items
        .slice(0, 100)
        .map((r, i) => [r.ip, `${i + 1}. ${r.name || r.ip}`]);
      setState(await window.vpnApi.updateState({ nodes: nextNodes }));
      toast.success(`${tr.toastAppliedNodes}${nextNodes.length}`);
      setBanner({
        type: 'ok',
        text: `${tr.toastAppliedNodes}${nextNodes.length}${tr.bannerAppliedNodesSuffix}`,
      });
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  return {
    newIp,
    setNewIp,
    ipError,
    setIpError,
    newIpName,
    setNewIpName,
    leakReport,
    checkingLeak,
    speedSizeMb,
    setSpeedSizeMb,
    speedDirection,
    setSpeedDirection,
    speedRunning,
    speedResult,
    scanCustomIps,
    setScanCustomIps,
    scanningIps,
    scanResults,
    selectedScanIps,
    setSelectedScanIps,
    scanSkipped,
    handleRunDiagnostics,
    handleAddIp,
    handleRemoveIp,
    handleRedeployWithIps,
    handleRunLeakTest,
    handleRunSpeedTest,
    handleCancelSpeedTest,
    handleScanCleanIps,
    applyScannedNodes,
  };
}
