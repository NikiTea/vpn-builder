import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import type {
  BuilderState,
  ConnectionMode,
  ProfileOverviewItem,
  PublicIpInfo,
  TransferCheckResult,
} from '../../../shared/types';
import { getGlobalGcoreNodes } from '../lib/validation';
import { diagnoseVpnProblem, type VpnProblemDefinition } from '../lib/vpnProblems';
import { useMaintenanceActions } from './useMaintenanceActions';
import { useNetworkTestActions } from './useNetworkTestActions';
import { COMBINED_TARGET_ID, type VpnCore } from './useVpnCore';

export function useDashboardActions(core: VpnCore, deploy: (domain?: string) => Promise<{ ok: boolean; error?: string; state?: BuilderState }>) {
  const {
    state,
    status,
    step,
    finalTab,
    locale,
    tr,
    busy,
    tgLan,
    tgSocksLink,
    actionLockRef,
    prevMyVpnRunningRef,
    connectionRevision,
    setState,
    setStatus,
    setBusy,
    setAction,
    setBanner,
    setTgLan,
    setModeDialog,
    selectedTarget,
    activeProfileId,
    vpnReady,
    noNodes,
    modeDialog,
    clearTestResults,
    copy,
  } = core;

  const maintenance = useMaintenanceActions(core);
  const networkTests = useNetworkTestActions(core, deploy);

  const [detailedProfiles, setDetailedProfiles] = useState<ProfileOverviewItem[]>([]);
  const [loadingDetailedProfiles, setLoadingDetailedProfiles] = useState(false);
  const [publicIp, setPublicIp] = useState<PublicIpInfo | null>(null);
  const [checkingPublicIp, setCheckingPublicIp] = useState(false);
  const [combinedPublishedUrl, setCombinedPublishedUrl] = useState('');
  const [combinedPublishError, setCombinedPublishError] = useState('');
  const [publishingCombined, setPublishingCombined] = useState(false);
  const [combinedQrDataUrl, setCombinedQrDataUrl] = useState('');
  const [tunnelCheck, setTunnelCheck] = useState<{ ok: boolean; at: Date; latencyMs?: number; error?: string } | null>(
    null
  );
  const [checkingTunnel, setCheckingTunnel] = useState(false);
  const [tunPermissionDenied, setTunPermissionDenied] = useState(false);
  const [connectionProblem, setConnectionProblem] = useState<VpnProblemDefinition | null>(null);
  const [connectionProblemAutoDisconnected, setConnectionProblemAutoDisconnected] = useState(false);
  const [fixingProblem, setFixingProblem] = useState(false);
  const tunnelCheckRevRef = useRef(0);
  const inFlightAutoDisconnectRevRef = useRef<number | null>(null);
  const checkedSessionIdRef = useRef<number | null>(null);
  const ipCheckRevisionRef = useRef(0);

  const isTunPermissionError = (msg?: string): boolean =>
    Boolean(msg && /администратор|administrator|elevation|UAC|canceled by the user|отменена пользователем|1223/i.test(msg));

  useEffect(() => {
    if (!combinedPublishedUrl) {
      setCombinedQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(combinedPublishedUrl, { width: 190, margin: 1 })
      .then((data) => {
        if (!cancelled) setCombinedQrDataUrl(data);
      })
      .catch(() => {
        if (!cancelled) setCombinedQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [combinedPublishedUrl]);

  const runTunnelCheck = async (autoDisconnectOnFail = false) => {
    const rev = ++tunnelCheckRevRef.current;
    if (autoDisconnectOnFail) inFlightAutoDisconnectRevRef.current = rev;
    else inFlightAutoDisconnectRevRef.current = null;
    setCheckingTunnel(true);
    try {
      const hasTransferCheck = typeof window.vpnApi.verifyVpnTransfer === 'function';
      const res: TransferCheckResult = hasTransferCheck
        ? await window.vpnApi.verifyVpnTransfer(autoDisconnectOnFail)
        : await window.vpnApi.diagnoseMyVpn();
      if (rev !== tunnelCheckRevRef.current) return;
      if (res.canceled) return;
      if (res.ok) {
        if (res.status) setStatus(res.status);
        setTunnelCheck({ ok: true, at: new Date(), latencyMs: res.latencyMs });
        setConnectionProblem(null);
        setConnectionProblemAutoDisconnected(false);
      } else {
        const recentLogs = [
          ...(Array.isArray(res.recentLogs) ? res.recentLogs : []),
          ...core.logs.slice(-16).map((entry) => `[${entry.source}] ${entry.message}`),
        ];
        const problem = diagnoseVpnProblem({
          error: res.error,
          failedStage: res.failedStage,
          bytesDownloaded: res.bytesDownloaded,
          bytesUploaded: res.bytesUploaded,
          recentLogs,
          state,
          status: res.status ?? status,
          locale,
        });
        let latestStatus = res.status;
        let autoDisconnected = Boolean(res.autoDisconnected);
        if (autoDisconnectOnFail && !autoDisconnected) {
          try {
            const stopped = await window.vpnApi.stopMyVpn();
            latestStatus = stopped;
            autoDisconnected = !stopped.myVpnRunning && !stopped.systemProxyEnabled && !stopped.reconnecting;
          } catch {
            // Keep problem card visible even if stop returned an error
          }
        }
        if (rev !== tunnelCheckRevRef.current) return;
        if (latestStatus) setStatus(latestStatus);
        setCheckingTunnel(false);
        setTunnelCheck({ ok: false, at: new Date(), latencyMs: res.latencyMs, error: res.error });
        setConnectionProblem(problem);
        setConnectionProblemAutoDisconnected(autoDisconnected);
      }
    } catch (err) {
      if (rev !== tunnelCheckRevRef.current) return;
      const errMsg = err instanceof Error ? err.message : tr.errProxyCheck;
      const problem = diagnoseVpnProblem({
        error: errMsg,
        recentLogs: core.logs.slice(-16).map((entry) => `[${entry.source}] ${entry.message}`),
        state,
        status,
        locale,
      });
      let autoDisconnected = false;
      if (autoDisconnectOnFail) {
        try {
          const stopped = await window.vpnApi.stopMyVpn();
          setStatus(stopped);
          autoDisconnected = !stopped.myVpnRunning && !stopped.systemProxyEnabled && !stopped.reconnecting;
        } catch {
          // ignore
        }
      }
      if (rev !== tunnelCheckRevRef.current) return;
      setCheckingTunnel(false);
      setTunnelCheck({ ok: false, at: new Date(), error: errMsg });
      setConnectionProblem(problem);
      setConnectionProblemAutoDisconnected(autoDisconnected);
    } finally {
      if (inFlightAutoDisconnectRevRef.current === rev) inFlightAutoDisconnectRevRef.current = null;
      if (rev === tunnelCheckRevRef.current) setCheckingTunnel(false);
    }
  };

  useEffect(() => {
    checkedSessionIdRef.current = null;
    inFlightAutoDisconnectRevRef.current = null;
    tunnelCheckRevRef.current += 1;
    setTunnelCheck(null);
    setCheckingTunnel(false);
  }, [activeProfileId, selectedTarget, state?.selectedNodeTag]);

  useEffect(() => {
    if (!window.vpnApi || !status?.myVpnRunning || status.reconnecting) {
      checkedSessionIdRef.current = null;
      setCheckingTunnel(false);
      if (inFlightAutoDisconnectRevRef.current !== tunnelCheckRevRef.current) {
        tunnelCheckRevRef.current += 1;
      }
      return;
    }
    const sessionKey = status.sessionId ?? -1;
    if (checkedSessionIdRef.current === sessionKey) return;
    checkedSessionIdRef.current = sessionKey;
    setTunnelCheck(null);
    void runTunnelCheck(true);
  }, [
    activeProfileId,
    selectedTarget,
    status?.sessionId,
    status?.myVpnRunning,
    status?.reconnecting,
    state?.selectedNodeTag,
  ]);

  const handleCheckPublicIp = async () => {
    const rev = ++ipCheckRevisionRef.current;
    setCheckingPublicIp(true);
    try {
      const info = await window.vpnApi.checkPublicIp();
      if (rev === ipCheckRevisionRef.current) setPublicIp(info);
    } catch (error) {
      if (rev === ipCheckRevisionRef.current) {
        setPublicIp({ ok: false, viaProxy: Boolean(prevMyVpnRunningRef.current), error: String(error) });
      }
    } finally {
      if (rev === ipCheckRevisionRef.current) setCheckingPublicIp(false);
    }
  };

  useEffect(() => {
    if (!window.vpnApi || !status?.myVpnRunning || status.reconnecting) {
      ipCheckRevisionRef.current += 1;
      return;
    }
    const timer = window.setTimeout(() => {
      void handleCheckPublicIp();
    }, 800);
    return () => {
      window.clearTimeout(timer);
      ipCheckRevisionRef.current += 1;
    };
  }, [status?.myVpnRunning, status?.reconnecting, status?.nodeHealth?.active?.tag]);

  const refreshDetailedProfiles = async () => {
    if (!window.vpnApi) return;
    setLoadingDetailedProfiles(true);
    try {
      setDetailedProfiles(await window.vpnApi.listProfilesDetailed());
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setLoadingDetailedProfiles(false);
    }
  };

  useEffect(() => {
    if (step === 4 && (finalTab === 'all' || finalTab === 'main')) void refreshDetailedProfiles();
  }, [step, finalTab]);

  const handlePublishCombinedLink = async () => {
    if (publishingCombined || actionLockRef.current) return;
    setPublishingCombined(true);
    setCombinedPublishError('');
    try {
      const res = await window.vpnApi.publishCombinedSubscription();
      if (res.ok && res.url) {
        setCombinedPublishedUrl(res.url);
        setCombinedPublishError('');
        toast.success(tr.toastSubPublished);
      } else {
        setCombinedPublishError(res.error || tr.allVpnPublishFailed);
      }
    } catch (error) {
      setCombinedPublishError(error instanceof Error ? error.message : String(error));
    } finally {
      setPublishingCombined(false);
    }
  };

  const handleSelectNode = async (tag: string) => {
    try {
      const res = await window.vpnApi.selectMyVpnNode(tag);
      if (res.ok && res.state) {
        setState(res.state);
        tunnelCheckRevRef.current += 1;
        setTunnelCheck(null);
        const label =
          tag === 'auto'
            ? tr.nodeModeAuto
            : tag === 'priority'
              ? tr.nodeModePriority
              : status?.nodeHealth?.nodes.find((node) => node.tag === tag)?.name || tag;
        if (res.appliedLive) toast.success(`${tr.toastNodeModeSelected}${label}`);
        else toast.info(`${label}${tr.toastNodeModeOnStart}`);
      } else if (!res.ok) {
        toast.error(res.error || tr.errSwitchServer);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadAllCountries = async () => {
    if (actionLockRef.current) return;
    const nodes = getGlobalGcoreNodes(locale);
    actionLockRef.current = true;
    setBusy(true);
    try {
      setState(await window.vpnApi.updateState({ nodes }));
      toast.success(`${tr.toastCountriesLoadedPrefix}${nodes.length}${tr.toastCountriesLoadedSuffix}`);
      setBanner({
        type: 'ok',
        text: `${tr.bannerCountriesLoadedPrefix}${nodes.length}${tr.bannerCountriesLoadedSuffix}`,
      });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleStartCombinedVpn = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setAction('vpn');
    setBusy(true);
    setTunPermissionDenied(false);
    setConnectionProblem(null);
    try {
      const res = await window.vpnApi.startCombinedVpn();
      setStatus(res.status);
      if (res.ok) {
        setTunPermissionDenied(false);
        toast.success(`${tr.toastCombinedStarted}${res.profilesUsed ?? 1})`);
      } else if (res.error) {
        if (state?.connectionMode === 'tun' && isTunPermissionError(res.error)) {
          setTunPermissionDenied(true);
        }
        setBanner({ type: 'err', text: res.error });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setAction('');
      setBusy(false);
    }
  };

  const handleCopyCombinedSub = async () => {
    try {
      const res = await window.vpnApi.buildCombinedSub();
      if (!res.ok || !res.linksText) {
        setBanner({ type: 'err', text: res.error || tr.errCombinedSub });
        return;
      }
      await copy('combined-sub', res.linksText);
      toast.success(
        `${tr.toastCombinedSubCopiedPrefix}${res.totalLinks}${tr.toastCombinedSubCopiedMid}${res.profilesUsed}${tr.toastCombinedSubCopiedSuffix}`
      );
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handleRelaunchElevated = async () => {
    setAction('elevate');
    setBanner(null);
    setBusy(true);
    try {
      const res = await window.vpnApi.relaunchElevated();
      if (!res.ok) {
        setBanner({
          type: res.canceled ? 'info' : 'err',
          text: res.error || tr.errRelaunchElevated,
        });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setAction('');
      setBusy(false);
    }
  };

  const retryRules = async () => {
    if (actionLockRef.current || status?.sessionId === undefined) return;
    actionLockRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const result = await window.vpnApi.retryRules(status.sessionId);
      setStatus(result.status);
      if (result.state) setState(result.state);
      if (!result.ok) setBanner({ type: 'err', text: result.error || tr.errRestartVpn });
      else if (result.status.rules && Object.values(result.status.rules).includes('unavailable')) {
        toast.warning(tr.toastRulesStillUnavailable);
      } else toast.success(tr.toastConnUpdated);
    } catch {
      setBanner({ type: 'err', text: tr.errRetryRules });
    } finally {
      setBusy(false);
      actionLockRef.current = false;
    }
  };

  const handleToggleMyVpn = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setAction('vpn');
    setBanner(null);
    setBusy(true);
    setTunPermissionDenied(false);
    try {
      if (status?.myVpnRunning || status?.systemProxyEnabled || status?.proxyProtectionActive || status?.reconnecting) {
        inFlightAutoDisconnectRevRef.current = null;
        checkedSessionIdRef.current = null;
        tunnelCheckRevRef.current += 1;
        setCheckingTunnel(false);
        const s = await window.vpnApi.stopMyVpn();
        setStatus(s);
        setBanner(s.lastError ? { type: 'err', text: s.lastError } : null);
      } else {
        setConnectionProblem(null);
        setConnectionProblemAutoDisconnected(false);
        const res = await window.vpnApi.startMyVpn();
        setStatus(res.status);
        if (res.state) setState(res.state);
        if (!res.ok) {
          if (state?.connectionMode === 'tun' && isTunPermissionError(res.error)) {
            setTunPermissionDenied(true);
          }
          setConnectionProblem(
            diagnoseVpnProblem({
              error: res.error || tr.errStartVpn,
              recentLogs: core.logs.slice(-16).map((entry) => `[${entry.source}] ${entry.message}`),
              state: res.state ?? state,
              status: res.status,
              locale,
            })
          );
          setBanner({ type: 'err', text: res.error || tr.errStartVpn });
        }
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setAction('');
      setBusy(false);
    }
  };

  const handlePowerClick = async () => {
    if (actionLockRef.current) return;
    const isActive = Boolean(
      status?.myVpnRunning || status?.systemProxyEnabled || status?.proxyProtectionActive || status?.reconnecting
    );
    if (isActive) {
      await handleToggleMyVpn();
      return;
    }
    if (busy) return;
    const targetCombined = selectedTarget === COMBINED_TARGET_ID;
    if (targetCombined) {
      const readyCount = detailedProfiles.filter((p) => p.ready).length;
      if (readyCount === 0) {
        core.setFinalTab('all');
        return;
      }
      if (state?.connectionModeConfirmed === false) {
        setModeDialog({ open: true, autoStart: true, targetCombined: true, tunError: null });
        return;
      }
      await handleStartCombinedVpn();
      return;
    }
    if (!vpnReady) {
      core.navigate(state?.mainDomain ? 3 : core.oauthLoggedIn ? 2 : 1);
      return;
    }
    if (noNodes) {
      core.openSettings('connection');
      return;
    }
    if (state?.connectionModeConfirmed === false) {
      setModeDialog({ open: true, autoStart: true, targetCombined: false, tunError: null });
      return;
    }
    await handleToggleMyVpn();
  };

  const handleConfirmModeChoice = async (mode: ConnectionMode) => {
    if (actionLockRef.current) return;
    const shouldStart = modeDialog.autoStart;
    const targetCombined = modeDialog.targetCombined;
    actionLockRef.current = true;
    setAction('vpn');
    setBusy(true);
    setBanner(null);
    setTunPermissionDenied(false);
    try {
      const updated = await window.vpnApi.updateSecuritySettings({
        connectionMode: mode,
        connectionModeConfirmed: true,
      });
      setState(updated);
      if (!shouldStart) {
        setModeDialog({ open: false, autoStart: false, targetCombined: false, tunError: null });
        toast.success(tr.toastSettingsSaved);
        return;
      }
      const res = targetCombined ? await window.vpnApi.startCombinedVpn() : await window.vpnApi.startMyVpn();
      setStatus(res.status);
      if ('state' in res && res.state) setState(res.state);
      if (res.ok) {
        setModeDialog({ open: false, autoStart: false, targetCombined: false, tunError: null });
        setTunPermissionDenied(false);
      } else {
        const msg = res.error || tr.errStartVpn;
        if (mode === 'tun' && isTunPermissionError(msg)) {
          setTunPermissionDenied(true);
          setModeDialog((prev) => ({ ...prev, open: true, tunError: msg }));
        } else {
          setModeDialog({ open: false, autoStart: false, targetCombined: false, tunError: null });
          setBanner({ type: 'err', text: msg });
        }
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setAction('');
      setBusy(false);
    }
  };

  const handleFallbackToProxy = async () => {
    if (actionLockRef.current) return;
    const targetCombined = modeDialog.targetCombined || selectedTarget === COMBINED_TARGET_ID;
    actionLockRef.current = true;
    setAction('vpn');
    setBusy(true);
    setBanner(null);
    setTunPermissionDenied(false);
    try {
      const updated = await window.vpnApi.updateSecuritySettings({
        connectionMode: 'proxy',
        connectionModeConfirmed: true,
      });
      setState(updated);
      setModeDialog({ open: false, autoStart: false, targetCombined: false, tunError: null });
      const res = targetCombined ? await window.vpnApi.startCombinedVpn() : await window.vpnApi.startMyVpn();
      setStatus(res.status);
      if ('state' in res && res.state) setState(res.state);
      if (!res.ok) setBanner({ type: 'err', text: res.error || tr.errStartVpn });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setAction('');
      setBusy(false);
    }
  };

  const handleSwitchToAutoNodeAndRecheck = async () => {
    await handleSelectNode('auto');
    if (status?.myVpnRunning && !status.reconnecting) {
      await runTunnelCheck();
    }
    await networkTests.handleRunDiagnostics(true);
  };

  const handleOpenTgExternal = async () => {
    try {
      const res = await window.vpnApi.openExternal(tgSocksLink);
      if (!res.ok) setBanner({ type: 'err', text: res.error || tr.errOpenTgLink });
    } catch (err) {
      setBanner({
        type: 'err',
        text: `${tr.errOpenTgLink} ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const handleToggleTgProxy = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setAction('telegram');
    setBusy(true);
    try {
      if (status?.tgProxyRunning) {
        setStatus(await window.vpnApi.stopTgProxy());
      } else {
        const res = await window.vpnApi.startTgProxy(tgLan);
        setStatus(res.status);
        setState(res.state);
        if (!res.ok) setBanner({ type: 'err', text: res.error || tr.errStartTgProxy });
      }
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errTgProxyCtrl}: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      actionLockRef.current = false;
      setAction('');
      setBusy(false);
    }
  };

  const handlePublishSubscription = (title: string) => {
    void (async () => {
      setBusy(true);
      try {
        setState(await window.vpnApi.updateState({ subscriptionTitle: title }));
        const result = await deploy();
        if (!result.ok) throw new Error(result.error);
        toast.success(tr.toastSubPublished);
      } catch (error) {
        toast.error(String(error));
      } finally {
        setBusy(false);
      }
    })();
  };

  return {
    detailedProfiles,
    loadingDetailedProfiles,
    publicIp,
    checkingPublicIp,
    ...maintenance,
    ...networkTests,
    combinedPublishedUrl,
    combinedPublishError,
    publishingCombined,
    combinedQrDataUrl,
    tunnelCheck,
    checkingTunnel,
    tunPermissionDenied,
    connectionProblem,
    connectionProblemAutoDisconnected,
    fixingProblem,
    dismissConnectionProblem: () => {
      setConnectionProblem(null);
      setConnectionProblemAutoDisconnected(false);
    },
    handleAutoFixProblem: async (problem: VpnProblemDefinition) => {
      if (actionLockRef.current || fixingProblem || !state) return;
      actionLockRef.current = true;
      setFixingProblem(true);
      setAction('vpn');
      setBusy(true);
      setBanner(null);
      try {
        // Stop VPN first if still running so new settings take effect cleanly
        if (status?.myVpnRunning || status?.systemProxyEnabled || status?.proxyProtectionActive || status?.reconnecting) {
          inFlightAutoDisconnectRevRef.current = null;
          checkedSessionIdRef.current = null;
          tunnelCheckRevRef.current += 1;
          setCheckingTunnel(false);
          const stopped = await window.vpnApi.stopMyVpn();
          setStatus(stopped);
        }

        let currentState = state;
        const appliedSteps: string[] = [];

        const rotateNode = async () => {
          if (!currentState.nodes || currentState.nodes.length < 2) {
            const curated = getGlobalGcoreNodes(locale);
            currentState = await window.vpnApi.updateState({ nodes: curated, selectedNodeTag: 'auto' });
            setState(currentState);
            appliedSteps.push(locale === 'en' ? 'Loaded curated Gcore servers (Auto)' : 'Загружен список серверов Gcore (Авто)');
            return;
          }
          const curTag = currentState.selectedNodeTag || 'auto';
          if (curTag !== 'auto' && curTag !== 'priority') {
            const match = /^node-(\d+)$/.exec(curTag);
            const curIdx = match ? Number(match[1]) - 1 : 0;
            const nextIdx = (curIdx + 1) % currentState.nodes.length;
            const nextTag = `node-${nextIdx + 1}`;
            const res = await window.vpnApi.selectMyVpnNode(nextTag);
            if (res.ok && res.state) {
              currentState = res.state;
              setState(currentState);
              appliedSteps.push(
                locale === 'en'
                  ? `Switched server to ${currentState.nodes[nextIdx]?.[1] || nextTag}`
                  : `Сервер сменён на ${currentState.nodes[nextIdx]?.[1] || nextTag}`
              );
            }
          } else {
            // Rotate the first node to the end so sing-box tries a fresh node first
            const [first, ...rest] = currentState.nodes;
            const rotated: Array<[string, string]> = [...rest, first];
            currentState = await window.vpnApi.updateState({ nodes: rotated, selectedNodeTag: 'node-1' });
            setState(currentState);
            appliedSteps.push(
              locale === 'en'
                ? `Switched server to ${rotated[0]?.[1] || rotated[0]?.[0]}`
                : `Сервер сменён на ${rotated[0]?.[1] || rotated[0]?.[0]}`
            );
          }
        };

        switch (problem.id) {
          case 'no-nodes-configured': {
            const curated = getGlobalGcoreNodes(locale);
            currentState = await window.vpnApi.updateState({ nodes: curated, selectedNodeTag: 'auto' });
            setState(currentState);
            appliedSteps.push(locale === 'en' ? 'Loaded Gcore servers' : 'Загружены серверы Gcore');
            break;
          }
          case 'pinned-node-dead': {
            const res = await window.vpnApi.selectMyVpnNode('auto');
            if (res.ok && res.state) {
              currentState = res.state;
              setState(currentState);
            }
            appliedSteps.push(locale === 'en' ? 'Switched server selection to Auto' : 'Выбор сервера переключён на «Авто»');
            break;
          }
          case 'tun-permission-denied': {
            currentState = await window.vpnApi.updateSecuritySettings({
              connectionMode: 'proxy',
              connectionModeConfirmed: true,
            });
            setState(currentState);
            setTunPermissionDenied(false);
            appliedSteps.push(locale === 'en' ? 'Switched mode to System Proxy' : 'Режим переключён на «Прокси»');
            break;
          }
          case 'chain-proxy-failed': {
            currentState = await window.vpnApi.updateSecuritySettings({ chainProxyUrl: '' });
            setState(currentState);
            appliedSteps.push(locale === 'en' ? 'Cleared Chain Proxy' : 'Очищена цепочка прокси');
            break;
          }
          case 'dns-doh-x509':
          case 'dns-exchange-failed': {
            const nextDns =
              currentState.dnsUpstream === 'cloudflare'
                ? 'quad9'
                : currentState.dnsUpstream === 'quad9'
                  ? 'adguard'
                  : 'cloudflare';
            const nextFrag = currentState.tlsFragment && currentState.tlsFragment !== 'off' ? 'off' : currentState.tlsFragment;
            currentState = await window.vpnApi.updateSecuritySettings({
              dnsUpstream: nextDns,
              ...(nextFrag ? { tlsFragment: nextFrag } : {}),
            });
            setState(currentState);
            appliedSteps.push(
              locale === 'en' ? `Switched DNS to ${nextDns}` : `DNS переключён на ${nextDns}`
            );
            break;
          }
          case 'tls-handshake-failed': {
            const nextFrag = currentState.tlsFragment === 'record' ? 'off' : 'record';
            currentState = await window.vpnApi.updateSecuritySettings({
              strictTls13: false,
              tlsFragment: nextFrag,
            });
            setState(currentState);
            appliedSteps.push(
              locale === 'en'
                ? `Relaxed TLS 1.3 and set TLS Fragment: ${nextFrag}`
                : `Отключён строгий TLS 1.3, TLS Fragment: ${nextFrag}`
            );
            break;
          }
          case 'gcore-vhost-502-503':
          case 'node-unreachable-timeout': {
            await rotateNode();
            break;
          }
          case 'upload-blocked-asymmetric':
          case 'dpi-stall-wsarecv':
          case 'vless-eof-reset':
          case 'unknown-transfer-failed':
          default: {
            const nextFrag =
              currentState.tlsFragment === 'off'
                ? 'record'
                : currentState.tlsFragment === 'record'
                  ? 'fragment'
                  : 'off';
            const nextUtls =
              currentState.utlsFingerprint === 'chrome'
                ? 'firefox'
                : currentState.utlsFingerprint === 'firefox'
                  ? 'safari'
                  : 'chrome';
            currentState = await window.vpnApi.updateSecuritySettings({
              tlsFragment: nextFrag,
              utlsFingerprint: nextUtls,
            });
            setState(currentState);
            appliedSteps.push(
              locale === 'en'
                ? `TLS Fragment → ${nextFrag}, uTLS → ${nextUtls}`
                : `TLS Fragment → ${nextFrag}, uTLS → ${nextUtls}`
            );
            await rotateNode();
            break;
          }
        }

        setConnectionProblem(null);
        setConnectionProblemAutoDisconnected(false);
        if (appliedSteps.length > 0) {
          toast.info(appliedSteps.join(' · '));
        }

        const startRes =
          selectedTarget === COMBINED_TARGET_ID
            ? await window.vpnApi.startCombinedVpn()
            : await window.vpnApi.startMyVpn();
        setStatus(startRes.status);
        if ('state' in startRes && startRes.state) setState(startRes.state);
        if (!startRes.ok && startRes.error) {
          setBanner({ type: 'err', text: startRes.error });
        }
      } catch (err) {
        setBanner({ type: 'err', text: err instanceof Error ? err.message : String(err) });
      } finally {
        actionLockRef.current = false;
        setFixingProblem(false);
        setAction('');
        setBusy(false);
      }
    },
    handleCheckPublicIp,
    refreshDetailedProfiles,
    handlePublishCombinedLink,
    runTunnelCheck,
    handleSelectNode,
    handleLoadAllCountries,
    handleStartCombinedVpn,
    handleCopyCombinedSub,
    handleRelaunchElevated,
    retryRules,
    handleToggleMyVpn,
    handlePowerClick,
    handleConfirmModeChoice,
    handleFallbackToProxy,
    handleSwitchToAutoNodeAndRecheck,
    handleOpenTgExternal,
    handleToggleTgProxy,
    handlePublishSubscription,
  };
}
