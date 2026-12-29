import { useCallback, useEffect, useRef, useState } from 'react';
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
    setState,
    setStatus,
    setBusy,
    setAction,
    setBanner,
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
  const [published, setPublished] = useState<{ path: string; url: string } | null>(null);
  const combinedPublishedUrl = published && published.path === state?.securePath ? published.url : '';
  const [combinedPublishError, setCombinedPublishError] = useState('');
  const [publishingCombined, setPublishingCombined] = useState(false);
  const [combinedQr, setCombinedQr] = useState<{ url: string; data: string } | null>(null);
  const [tunnelCheck, setTunnelCheck] = useState<{ ok: boolean; at: Date; latencyMs?: number; error?: string } | null>(
    null
  );
  const [checkingTunnel, setCheckingTunnel] = useState(false);
  const [tunPermissionDenied, setTunPermissionDenied] = useState(false);
  const [connectionProblem, setConnectionProblem] = useState<VpnProblemDefinition | null>(null);
  const [fixingProblem, setFixingProblem] = useState(false);
  const tunnelCheckRevRef = useRef(0);
  const ipCheckRevisionRef = useRef(0);

  const isTunPermissionError = (msg?: string): boolean =>
    Boolean(msg && /администратор|administrator|elevation|UAC|canceled by the user|отменена пользователем|1223/i.test(msg));

  useEffect(() => {
    if (!combinedPublishedUrl) {
      setCombinedQr(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(combinedPublishedUrl, { width: 190, margin: 1 })
      .then((data) => {
        if (!cancelled) setCombinedQr({ url: combinedPublishedUrl, data });
      })
      .catch(() => {
        if (!cancelled) setCombinedQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [combinedPublishedUrl]);

  const runTunnelCheck = async () => {
    if (checkingTunnel || !status?.myVpnRunning || status.reconnecting) return;
    const rev = ++tunnelCheckRevRef.current;
    setCheckingTunnel(true);
    try {
      const result: TransferCheckResult = await window.vpnApi.verifyVpnTransfer(true)
        .catch((error) => ({ ok: false, error: String(error) }));
      if (rev !== tunnelCheckRevRef.current || result.canceled) return;
      if (result.status) setStatus(result.status);
      setTunnelCheck({ ok: result.ok, at: new Date(), latencyMs: result.latencyMs, error: result.error });
      setConnectionProblem(result.ok ? null : diagnoseVpnProblem({
        error: result.error, failedStage: result.failedStage,
        bytesDownloaded: result.bytesDownloaded, bytesUploaded: result.bytesUploaded,
        recentLogs: [...(result.recentLogs ?? []), ...core.logs.slice(-16).map(entry => entry.message)],
        state, status: result.status ?? status, locale,
      }));
    } finally {
      if (rev === tunnelCheckRevRef.current) setCheckingTunnel(false);
    }
  };

  const prevSessionRef = useRef({
    profileId: activeProfileId,
    sessionId: status?.sessionId,
    running: Boolean(status?.myVpnRunning),
    selectedNodeTag: state?.selectedNodeTag,
  });
  useEffect(() => {
    const prev = prevSessionRef.current;
    const nowRunning = Boolean(status?.myVpnRunning);
    const profileChanged = prev.profileId !== activeProfileId;
    const startedNewSession =
      (!prev.running && nowRunning) ||
      (nowRunning && prev.sessionId !== status?.sessionId);
    const manualNodeChanged = prev.selectedNodeTag !== state?.selectedNodeTag;
    prevSessionRef.current = {
      profileId: activeProfileId,
      sessionId: status?.sessionId,
      running: nowRunning,
      selectedNodeTag: state?.selectedNodeTag,
    };
    if (!profileChanged && !startedNewSession && !manualNodeChanged) return;
    tunnelCheckRevRef.current++;
    setTunnelCheck(null);
    setCheckingTunnel(false);
    setConnectionProblem(null);
    ipCheckRevisionRef.current++;
    setPublicIp(null);
    setCheckingPublicIp(false);
  }, [activeProfileId, status?.sessionId, status?.myVpnRunning, state?.selectedNodeTag]);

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

  const refreshDetailedProfiles = useCallback(async () => {
    if (!window.vpnApi) return;
    setLoadingDetailedProfiles(true);
    try {
      setDetailedProfiles(await window.vpnApi.listProfilesDetailed());
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setLoadingDetailedProfiles(false);
    }
  }, [setBanner]);

  useEffect(() => {
    if (step === 4 && (finalTab === 'all' || finalTab === 'main')) void refreshDetailedProfiles();
  }, [step, finalTab, refreshDetailedProfiles]);

  const combinedOwner = useRef(activeProfileId);
  useEffect(() => {
    if (combinedOwner.current === activeProfileId) return;
    combinedOwner.current = activeProfileId;
    setPublished(null);
    setCombinedPublishError('');
  }, [activeProfileId]);

  const handleDeleteProfile = async (profile: ProfileOverviewItem) => {
    if (busy || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    setBanner(null);
    try {
      if (profile.active) sessionStorage.setItem('vpn.preserveFinalTab', 'all');
      const result = await window.vpnApi.deleteProfile(profile.id);
      if (!result.ok) {
        sessionStorage.removeItem('vpn.preserveFinalTab');
        setBanner({ type: 'err', text: result.error || tr.deleteProfileError });
        return;
      }
      if (result.profiles) {
        core.setProfiles(result.profiles);
        setPublished(null);
        setCombinedPublishError('');
        await refreshDetailedProfiles();
        if (result.error) setBanner({ type: 'warn', text: result.error });
        else toast.success(tr.deleteProfileDone);
      }
    } catch {
      sessionStorage.removeItem('vpn.preserveFinalTab');
      setBanner({ type: 'err', text: tr.deleteProfileError });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleReissueLink = async () => {
    if (busy || publishingCombined || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    setAction('reissue');
    setBanner(null);
    try {
      const target = selectedTarget === COMBINED_TARGET_ID ? 'combined' : 'personal';
      const result = await window.vpnApi.reissueSubscription(target, activeProfileId);
      if (!result.ok) {
        setBanner({ type: 'err', text: result.error });
        return;
      }
      setState(result.state);
      clearTestResults();
      setPublished(result.combinedUrl ? { path: result.state.securePath, url: result.combinedUrl } : null);
      setCombinedPublishError('');
      toast.success(tr.linkReissued);
    } catch {
      setBanner({ type: 'err', text: tr.linkRetry });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
      setAction('');
    }
  };

  const handlePublishCombinedLink = async () => {
    if (publishingCombined || actionLockRef.current) return;
    setPublishingCombined(true);
    setCombinedPublishError('');
    try {
      const res = await window.vpnApi.publishCombinedSubscription();
      if (res.ok && res.url) {
        setPublished({ path: state?.securePath ?? '', url: res.url });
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
        setCheckingTunnel(false);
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
        tunnelCheckRevRef.current += 1;
        setCheckingTunnel(false);
        setTunnelCheck(null);
        setConnectionProblem(null);
        const s = await window.vpnApi.stopMyVpn();
        setStatus(s);
        setBanner(s.lastError ? { type: 'err', text: s.lastError } : null);
      } else {
        setConnectionProblem(null);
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
    combinedQrDataUrl: combinedQr?.url === combinedPublishedUrl ? combinedQr.data : '',
    reissuing: core.action === 'reissue',
    handleReissueLink,
    tunnelCheck,
    checkingTunnel,
    tunPermissionDenied,
    connectionProblem,
    fixingProblem,
    dismissConnectionProblem: () => {
      setConnectionProblem(null);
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
          case 'tun-permission-denied':
          case 'tun-adapter-failed': {
            currentState = await window.vpnApi.updateSecuritySettings({
              connectionMode: 'proxy',
              connectionModeConfirmed: true,
            });
            setState(currentState);
            setTunPermissionDenied(false);
            appliedSteps.push(locale === 'en' ? 'Switched mode to System Proxy' : 'Режим переключён на «Прокси»');
            break;
          }
          case 'kill-switch-firewall-failed': {
            currentState = await window.vpnApi.updateState({ killSwitch: false });
            setState(currentState);
            appliedSteps.push(locale === 'en' ? 'Disabled Kill Switch' : 'Kill Switch временно отключён');
            break;
          }
          case 'port-busy-conflict': {
            appliedSteps.push(locale === 'en' ? 'Reconnecting on a free local port' : 'Переподключаемся на свободный порт');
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
    handleDeleteProfile,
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
    handleOpenTgExternal,
    handleToggleTgProxy,
    handlePublishSubscription,
  };
}
