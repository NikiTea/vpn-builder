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
import { applyAutoFixProblem } from './dashboardAutoFix';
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
    if (!profileChanged && !startedNewSession && !manualNodeChanged) {
      if (prev.running && !nowRunning && status?.lastError) {
        setConnectionProblem((existing) =>
          existing ??
          diagnoseVpnProblem({
            error: status.lastError || '',
            recentLogs: core.logs.slice(-16).map((entry) => `[${entry.source}] ${entry.message}`),
            state,
            status,
            locale,
          })
        );
      }
      return;
    }
    tunnelCheckRevRef.current++;
    setTunnelCheck(null);
    setCheckingTunnel(false);
    setConnectionProblem(null);
    ipCheckRevisionRef.current++;
    setPublicIp(null);
    setCheckingPublicIp(false);
  }, [activeProfileId, status?.sessionId, status?.myVpnRunning, state?.selectedNodeTag]);

  const handleCheckPublicIp = useCallback(async () => {
    const rev = ++ipCheckRevisionRef.current;
    setCheckingPublicIp(true);
    try {
      const info = await window.vpnApi.checkPublicIp();
      if (rev === ipCheckRevisionRef.current) setPublicIp(info);
    } catch (error) {
      if (rev === ipCheckRevisionRef.current) {
        setPublicIp({ ok: false, viaProxy: Boolean(status?.myVpnRunning), error: String(error) });
      }
    } finally {
      if (rev === ipCheckRevisionRef.current) setCheckingPublicIp(false);
    }
  }, [status?.myVpnRunning]);

  const ipKey = step === 4 && finalTab === 'main' && status && !status.reconnecting
    ? JSON.stringify([activeProfileId, status.sessionId, status.myVpnRunning, status.nodeHealth?.active?.tag, state?.selectedNodeTag])
    : null;
  useEffect(() => {
    if (!ipKey || !window.vpnApi?.checkPublicIp) return;
    setPublicIp(null);
    const timer = window.setTimeout(() => void handleCheckPublicIp(), 150);
    return () => {
      window.clearTimeout(timer);
      ipCheckRevisionRef.current++;
      setCheckingPublicIp(false);
    };
  }, [ipKey, handleCheckPublicIp]);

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
    const stopping = status?.myVpnRunning || status?.systemProxyEnabled || status?.proxyProtectionActive || status?.reconnecting;
    setAction(stopping ? 'vpn-stop' : 'vpn');
    setBanner(null);
    setBusy(true);
    setTunPermissionDenied(false);
    try {
      if (stopping) {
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

        const { appliedSteps } = await applyAutoFixProblem(problem, {
          state,
          locale,
          setState,
          setTunPermissionDenied,
        });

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
        // After auto-fix for unreachable/timeout/reset errors, silently probe Cloudflare account via empty test worker
        if (
          selectedTarget !== COMBINED_TARGET_ID &&
          (problem.id === 'node-unreachable-timeout' ||
            problem.id === 'gcore-vhost-502-503' ||
            problem.id === 'vless-eof-reset' ||
            problem.id === 'unknown-transfer-failed')
        ) {
          void window.vpnApi.checkCfAccountHealth().then((cfHealth) => {
            if (!cfHealth.ok && (cfHealth.status === 'banned' || cfHealth.status === 'project-missing' || cfHealth.status === 'token-expired')) {
              const prefix =
                cfHealth.status === 'banned'
                  ? locale === 'en' ? 'Cloudflare account banned/restricted: ' : 'Аккаунт Cloudflare заблокирован/ограничен: '
                  : cfHealth.status === 'project-missing'
                    ? locale === 'en' ? 'Cloudflare Pages project missing: ' : 'Проект Cloudflare Pages отсутствует: '
                    : locale === 'en' ? 'Cloudflare session expired: ' : 'Сессия Cloudflare истекла: ';
              setBanner({ type: 'err', text: `${prefix}${cfHealth.detail}` });
              toast.error(`${prefix}${cfHealth.detail}`);
            }
          }).catch(() => {});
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
