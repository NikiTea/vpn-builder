import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import type {
  AppLogEvent,
  BuilderState,
  ProfileSummary,
  ProxyStatus,
  UpdateInfo,
  WizardStep,
} from '../../../shared/types';
import type { LogEntry } from '../ConsoleDrawer';
import { I18N, resolveLocale, resolveTheme } from '../lib/i18n';
import { isVpnReady, normalizePublicDomain } from '../lib/validation';
import type { FinalTab } from '../steps/DashboardHeader';
import type { SettingsSection } from '../settings/types';
import type { DirectVpnChecks, ProxyCheck } from '../vpnDiagnostics';

export const COMBINED_TARGET_ID = '__combined__';

export interface ModeDialogState {
  open: boolean;
  autoStart: boolean;
  targetCombined: boolean;
  tunError: string | null;
}

export type AppBanner = { type: 'info' | 'warn' | 'ok' | 'err'; text: string } | null;

export function useVpnCore() {
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [activeProfileId, setActiveProfileId] = useState('default');
  const profileDialog = useRef<HTMLDialogElement>(null);
  const proxyDialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<WizardStep>(1);
  const [finalTab, setFinalTab] = useState<FinalTab>('main');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('connection');
  const [selectedTarget, setSelectedTarget] = useState<string>('default');
  const [guideDismissed, setGuideDismissed] = useState(false);
  const [clearCookiesDialogOpen, setClearCookiesDialogOpen] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [modeDialog, setModeDialog] = useState<ModeDialogState>({
    open: false,
    autoStart: false,
    targetCombined: false,
    tunError: null,
  });
  const [status, setStatus] = useState<ProxyStatus | null>(null);
  const [state, setState] = useState<BuilderState | null>(null);
  const [initializing, setInitializing] = useState(Boolean(window.vpnApi));
  const [oauthLoggedIn, setOauthLoggedIn] = useState(false);
  const [browserName, setBrowserName] = useState('Chrome/Edge');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = useRef(1);

  const [busy, setBusy] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [banner, setBanner] = useState<AppBanner>(null);
  const [gcoreInput, setGcoreInput] = useState('');
  const [gcoreToken, setGcoreToken] = useState('');
  const [cfTokenInput, setCfTokenInput] = useState('');
  const [chainProxyDraft, setChainProxyDraft] = useState('');
  const [subscriptionQr, setSubscriptionQr] = useState<{ url: string; data: string } | null>(null);
  const [tgQrDataUrl, setTgQrDataUrl] = useState<string>('');
  const [tgLan, setTgLan] = useState(false);
  const [directChecks, setDirectChecks] = useState<DirectVpnChecks | null>(null);
  const [proxyCheck, setProxyCheck] = useState<ProxyCheck | null>(null);
  const connectionRevision = useRef(0);
  const directChecksRevision = useRef(0);
  const gcoreInputRef = useRef(gcoreInput);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [portablePass, setPortablePass] = useState('');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [noticeVersion, setNoticeVersion] = useState('');
  const [hiddenUpdate, setHiddenUpdate] = useState(() => localStorage.getItem('vpn.hiddenUpdate') || '');
  const firstScreen = useRef<string | null>(null);
  const leftFirstScreen = useRef(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [siteToEdit, setSiteToEdit] = useState('');
  const [directAppsText, setDirectAppsText] = useState('');
  const [isElevated, setIsElevated] = useState(true);
  const [platform, setPlatform] = useState<string>('');
  const [arch, setArch] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimer = useRef<number | undefined>(undefined);
  const [action, setAction] = useState('');
  const [proxyPending, setProxyPending] = useState(false);
  const prevMyVpnRunningRef = useRef(false);
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() => resolveTheme('dark'));
  const [tgDetailsOpen, setTgDetailsOpen] = useState(false);
  const prevTgRunningRef = useRef(false);
  const actionLockRef = useRef(false);

  const locale = resolveLocale(state?.language || 'auto');
  const tr = I18N[locale];
  const trRef = useRef(tr);
  trRef.current = tr;

  useEffect(() => {
    if (initializing) return;
    const screen = `${step}/${finalTab}`;
    firstScreen.current ??= screen;
    if (firstScreen.current !== screen) leftFirstScreen.current = true;
    if (leftFirstScreen.current) {
      setNoticeVersion('');
      return;
    }
    const version = updateInfo?.latestVersion;
    if (
      version &&
      updateInfo.updateAvailable &&
      updateInfo.severity === 'critical' &&
      hiddenUpdate !== version &&
      localStorage.getItem('vpn.seenCriticalUpdate') !== version
    ) {
      localStorage.setItem('vpn.seenCriticalUpdate', version);
      setNoticeVersion(version);
    }
  }, [initializing, step, finalTab, updateInfo, hiddenUpdate]);

  const hideUpdate = () => {
    const version = updateInfo?.latestVersion;
    if (!version) return;
    setHiddenUpdate(version);
    localStorage.setItem('vpn.hiddenUpdate', version);
    setNoticeVersion('');
  };

  const navigate = (next: WizardStep) => {
    setBanner(null);
    setSiteToEdit('');
    setDeployError(null);
    setFinalTab('main');
    setStep(next);
  };

  const openSettings = (section: SettingsSection = 'connection') => {
    setSettingsSection(section);
    setFinalTab('settings');
  };

  const previousScreen = useRef('');
  useEffect(() => {
    if (initializing) return;
    const screen = [step, finalTab, settingsSection, selectedTarget].join('/');
    if (previousScreen.current && previousScreen.current !== screen) {
      setBanner(null);
      setDeployError(null);
    }
    previousScreen.current = screen;
  }, [initializing, step, finalTab, settingsSection, selectedTarget]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step, finalTab]);
  useEffect(() => {
    gcoreInputRef.current = gcoreInput;
  }, [gcoreInput]);
  useEffect(() => {
    setCfTokenInput('');
    setPortablePass('');
    setGcoreToken('');
    setConfirmRotate(false);
  }, [step, finalTab]);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const vpnReady = isVpnReady(state);
  const subUrl = vpnReady && state ? `https://${state.gcoreDomain}/${state.securePath}/gcore` : '';
  const nodeTests = useMemo(
    () => Object.fromEntries(directChecks?.nodes?.map((node) => [node.ip, node]) ?? []),
    [directChecks]
  );

  useEffect(() => {
    connectionRevision.current += 1;
    setProxyCheck(null);
  }, [status?.myVpnRunning, status?.myVpnPort, status?.reconnecting, status?.nodeHealth?.active?.tag]);

  const panelUrl = useMemo(() => {
    if (!state?.mainDomain || !state?.securePath) return '';
    return `https://${state.mainDomain}/${state.securePath}/panel`;
  }, [state]);

  const tgHost = useMemo(() => {
    if (tgLan && status?.tgProxyLanIp) return status.tgProxyLanIp;
    return '127.0.0.1';
  }, [tgLan, status?.tgProxyLanIp]);

  const tgPort = status?.tgProxyPort || state?.tgProxyPort || 10808;

  const tgSocksLink = useMemo(() => {
    const params = new URLSearchParams({ server: tgHost, port: String(tgPort) });
    if (state?.tgProxyUser) params.set('user', state.tgProxyUser);
    if (state?.tgProxyPass) params.set('pass', state.tgProxyPass);
    return `tg://socks?${params.toString()}`;
  }, [tgHost, tgPort, state?.tgProxyUser, state?.tgProxyPass]);

  const addLocalLog = (source: AppLogEvent['source'], message: string, level: AppLogEvent['level'] = 'info') => {
    const id = logIdRef.current++;
    setLogs((prev) => [
      ...prev.slice(-150),
      { id, time: new Date().toLocaleTimeString('ru-RU', { hour12: false }), source, message, level },
    ]);
  };

  useEffect(() => {
    if (!window.vpnApi) return;
    let cancelled = false;
    const unsubLog = window.vpnApi.onLog((ev) => {
      if (ev.source === 'app' && ev.message.startsWith('Обновление · ')) setUpdateMessage(ev.message);
      const id = logIdRef.current++;
      setLogs((prev) => [...prev.slice(-150), { ...ev, id }]);
    });
    const unsubProxy = window.vpnApi.onProxyStatus((s) => {
      if (prevMyVpnRunningRef.current && !s.myVpnRunning && s.lastError) {
        setBanner({ type: 'err', text: s.lastError });
      }
      prevMyVpnRunningRef.current = s.myVpnRunning;
      if (!prevTgRunningRef.current && s.tgProxyRunning) setTgDetailsOpen(true);
      prevTgRunningRef.current = s.tgProxyRunning;
      setStatus(s);
    });
    const unsubUpdate = window.vpnApi.onUpdateAvailable?.((info) => {
      if (info?.updateAvailable) setUpdateInfo(info);
    });
    const unsubPromptMode = window.vpnApi.onPromptConnectionMode?.(() => {
      setStep(4);
      setFinalTab('main');
      setModeDialog({ open: true, autoStart: true, targetCombined: false, tunError: null });
    });

    (async () => {
      const init = await window.vpnApi.init();
      if (cancelled) return;
      setProfiles(init.profiles || []);
      const resolvedActiveId = init.activeProfileId || 'default';
      setActiveProfileId(resolvedActiveId);
      setSelectedTarget(init.status.combinedActive ? COMBINED_TARGET_ID : resolvedActiveId);
      prevMyVpnRunningRef.current = Boolean(init.status.myVpnRunning);
      prevTgRunningRef.current = Boolean(init.status.tgProxyRunning);
      if (init.status.tgProxyRunning) setTgDetailsOpen(true);
      setStatus(init.status);
      if (init.status.lastError) setBanner({ type: 'err', text: init.status.lastError });
      setState(init.state);
      setOauthLoggedIn(init.oauthLoggedIn);
      setBrowserName(init.browserName);
      setGcoreInput(init.state.pendingGcoreDomain || init.state.gcoreDomain || '');
      setTgLan(Boolean(init.state.tgProxyLan));
      setDirectAppsText((init.state.directApps || []).join('\n'));
      setIsElevated(init.elevated !== false);
      if (init.platform) setPlatform(init.platform);
      if (init.arch) setArch(init.arch);

      const resume: WizardStep = isVpnReady(init.state) ? 4 : init.state.mainDomain ? 3 : init.oauthLoggedIn ? 2 : 1;
      const openWizardAfterSwitch = sessionStorage.getItem('vpn.openWizardAfterSwitch') === '1';
      if (openWizardAfterSwitch) {
        sessionStorage.removeItem('vpn.openWizardAfterSwitch');
        setStep(init.state.mainDomain ? 3 : init.oauthLoggedIn ? 2 : 1);
      } else {
        setStep(resume);
      }
      if (!openWizardAfterSwitch && resume === 4 && sessionStorage.getItem('vpn.preserveFinalTab') === 'all') {
        setFinalTab('all');
      }
      sessionStorage.removeItem('vpn.preserveFinalTab');
      setInitializing(false);
      if (init.stateEncrypted === false && !init.status.lastError) {
        setBanner({ type: 'warn', text: trRef.current.warnStateUnencrypted });
      }
      if (resume !== 4 && init.status.bootstrapConfigured && !init.status.bootstrapRunning && !init.status.bootstrapBypassed) {
        const res = await window.vpnApi.startBootstrap();
        if (!cancelled) {
          setStatus(res.status);
          if (!res.ok) setBanner({ type: 'err', text: res.error || trRef.current.errStartBootstrap });
        }
      }
    })().catch((error: unknown) => {
      if (cancelled) return;
      setInitializing(false);
      setBanner({ type: 'err', text: String(error) });
    });

    return () => {
      cancelled = true;
      unsubLog();
      unsubProxy();
      unsubUpdate?.();
      unsubPromptMode?.();
    };
  }, []);

  useEffect(() => {
    if (step === 4 && vpnReady && status?.bootstrapRunning) {
      let cancelled = false;
      void window.vpnApi
        .stopBootstrap()
        .then((nextStatus) => {
          if (cancelled) return;
          if (nextStatus) setStatus(nextStatus);
          if (nextStatus?.lastError) setBanner({ type: 'err', text: nextStatus.lastError });
          else addLocalLog('bootstrap', trRef.current.logBootstrapStopped, 'info');
        })
        .catch((err) => {
          if (cancelled) return;
          setBanner({
            type: 'err',
            text: `${trRef.current.errStopBootstrap}: ${err instanceof Error ? err.message : String(err)}`,
          });
        });
      return () => {
        cancelled = true;
      };
    }
  }, [step, vpnReady, status?.bootstrapRunning]);

  useEffect(() => {
    if (!subUrl) {
      setSubscriptionQr(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(subUrl, { width: 190, margin: 1 })
      .then((data) => {
        if (!cancelled) setSubscriptionQr({ url: subUrl, data });
      })
      .catch(() => {
        if (!cancelled) setSubscriptionQr({ url: subUrl, data: '' });
      });
    return () => {
      cancelled = true;
    };
  }, [subUrl]);

  useEffect(() => {
    if (!tgSocksLink || (tgLan && !status?.tgProxyLanIp)) {
      setTgQrDataUrl('');
      return;
    }
    let cancelled = false;
    setTgQrDataUrl('');
    QRCode.toDataURL(tgSocksLink, { width: 160, margin: 1 })
      .then((data) => {
        if (!cancelled) setTgQrDataUrl(data);
      })
      .catch(() => {
        if (!cancelled) setTgQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [tgSocksLink, tgLan, status?.tgProxyLanIp]);

  useEffect(() => {
    if (step !== 3 || !window.vpnApi?.readClipboard) return;
    let cancelled = false;
    const checkClipboard = async () => {
      try {
        const text = String((await window.vpnApi.readClipboard().catch(() => '')) || '').trim();
        if (cancelled) return;
        const match = text.match(/(?:^|[\s/:=?&@"'(])([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.gcorecdn\.com)(?![a-z0-9-]|\.[a-z0-9])/i);
        if (match && !gcoreInputRef.current.trim()) {
          const domain = normalizePublicDomain(match[1]);
          if (domain) {
            gcoreInputRef.current = domain;
            setGcoreInput(domain);
            setBanner({ type: 'info', text: `${trRef.current.msgClipboardDomain}${domain}` });
          }
        }
      } catch {
        // ignore clipboard read errors
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', checkClipboard);
    };
  }, [step]);

  useEffect(() => {
    setChainProxyDraft(state?.chainProxyUrl || '');
  }, [state?.chainProxyUrl]);

  useEffect(() => {
    if (state) setDirectAppsText((state.directApps || []).join('\n'));
  }, [state?.directApps]);

  useEffect(() => {
    const pref = state?.theme || 'dark';
    const applyTheme = () => {
      const theme = resolveTheme(pref);
      setResolvedTheme(theme);
      document.documentElement.dataset.theme = theme;
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.setAttribute('content', theme);
    };
    applyTheme();
    document.documentElement.lang = resolveLocale(state?.language || 'auto');
    if (pref !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [state?.theme, state?.language]);

  useEffect(() => {
    if (!banner || (banner.type !== 'ok' && banner.type !== 'info')) return;
    const timer = window.setTimeout(() => {
      setBanner((prev) => (prev === banner ? null : prev));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const clearTestResults = () => {
    directChecksRevision.current += 1;
    connectionRevision.current += 1;
    setDirectChecks(null);
    setProxyCheck(null);
  };

  const copy = async (key: string, value: string) => {
    const copied = await window.vpnApi.copyText(value).catch(() => false);
    if (!copied) {
      setBanner({ type: 'err', text: tr.errCopyFailed });
      return;
    }
    window.clearTimeout(copyTimer.current);
    setCopiedKey(key);
    toast.success(tr.toastCopied);
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const openPage = async (url: string, useProxy = true) => {
    try {
      const res = await window.vpnApi.openUrl(url, useProxy);
      if (!res.ok && res.error) toast.warning(res.error);
      else if (res.warning) toast.warning(res.warning);
    } catch (error) {
      setBanner({
        type: 'err',
        text: `${tr.errOpenPage}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  };

  const openExternalSafe = (url: string, fallbackErr: string) => {
    void window.vpnApi
      .openExternal(url)
      .then((res) => {
        if (!res.ok) setBanner({ type: 'err', text: res.error || fallbackErr });
      })
      .catch((err) => {
        setBanner({
          type: 'err',
          text: `${fallbackErr}: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
  };

  const noNodes = state?.nodes.length === 0;
  useEffect(() => {
    if (initializing || !state || !(state.accEmail || state.accId || state.mainDomain || state.cfApiToken)) return;
    setProfiles(prev => {
      const current = prev.find(p => p.id === activeProfileId);
      const label = state.accEmail || current?.label || state.projectName || `VPN ${prev.length + 1}`;
      if (current?.label === label && current.ready === vpnReady) return prev;
      const item = { id: activeProfileId, label, ready: vpnReady, projectName: state.projectName };
      return current ? prev.map(p => p.id === activeProfileId ? item : p) : [...prev, item];
    });
  }, [initializing, state, activeProfileId, vpnReady]);

  const activeProfile = profiles.find((profile) => profile.id === activeProfileId);
  const activeProfileLabel = state?.accEmail || activeProfile?.label || state?.projectName;
  const completed = [
    false,
    oauthLoggedIn,
    Boolean(state?.mainDomain),
    Boolean(state?.gcoreDomain && !state.pendingGcoreDomain),
    vpnReady,
  ];
  const pending = busy || oauthWaiting;
  const stateLocked =
    busy ||
    !!status?.myVpnRunning ||
    !!status?.systemProxyEnabled ||
    !!status?.tgProxyRunning ||
    !!status?.bootstrapRunning ||
    !!status?.reconnecting ||
    !!status?.proxyProtectionActive;

  const showWaves = useMemo(() => {
    const pref = state?.backgroundWaves || 'auto';
    if (pref === 'off') return false;
    if (pref === 'on') return true;
    const isIntelMac = platform === 'darwin' && arch === 'x64';
    const isLowCores =
      typeof navigator !== 'undefined' &&
      typeof navigator.hardwareConcurrency === 'number' &&
      navigator.hardwareConcurrency > 0 &&
      navigator.hardwareConcurrency <= 4;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return !isIntelMac && !isLowCores && !prefersReduced;
  }, [state?.backgroundWaves, platform, arch]);

  const changeProfile = async (id?: string) => {
    if (pending || proxyPending) return;
    setBusy(true);
    try {
      if (id && finalTab === 'all' && sessionStorage.getItem('vpn.openWizardAfterSwitch') !== '1') {
        sessionStorage.setItem('vpn.preserveFinalTab', 'all');
      } else {
        sessionStorage.removeItem('vpn.preserveFinalTab');
      }
      if (vpnReady) sessionStorage.setItem('vpn.previousProfile', activeProfileId);
      const result = await window.vpnApi.changeProfile(id);
      if (!result.ok) throw new Error(result.error || tr.errChangeProfile);
    } catch (error) {
      sessionStorage.removeItem('vpn.preserveFinalTab');
      profileDialog.current?.close();
      setBanner({ type: 'err', text: String(error) });
      setBusy(false);
    }
  };

  const desktopOnly = () => setBanner({ type: 'info', text: tr.msgDesktopOnly });

  return {
    profiles,
    setProfiles,
    activeProfileId,
    activeProfileLabel,
    profileDialog,
    proxyDialog,
    step,
    setStep,
    finalTab,
    setFinalTab,
    settingsSection,
    setSettingsSection,
    openSettings,
    selectedTarget,
    setSelectedTarget,
    guideDismissed,
    setGuideDismissed,
    clearCookiesDialogOpen,
    setClearCookiesDialogOpen,
    deployError,
    setDeployError,
    modeDialog,
    setModeDialog,
    status,
    setStatus,
    state,
    setState,
    initializing,
    oauthLoggedIn,
    setOauthLoggedIn,
    browserName,
    logs,
    busy,
    setBusy,
    oauthWaiting,
    setOauthWaiting,
    banner,
    setBanner,
    gcoreInput,
    setGcoreInput,
    gcoreToken,
    setGcoreToken,
    cfTokenInput,
    setCfTokenInput,
    chainProxyDraft,
    setChainProxyDraft,
    subscriptionQr,
    tgQrDataUrl,
    tgLan,
    setTgLan,
    directChecks,
    setDirectChecks,
    proxyCheck,
    setProxyCheck,
    connectionRevision,
    directChecksRevision,
    confirmRotate,
    setConfirmRotate,
    portablePass,
    setPortablePass,
    updateInfo,
    setUpdateInfo,
    noticeVersion,
    hiddenUpdate,
    setHiddenUpdate,
    hideUpdate,
    updateMessage,
    setUpdateMessage,
    siteToEdit,
    setSiteToEdit,
    directAppsText,
    setDirectAppsText,
    isElevated,
    copiedKey,
    action,
    setAction,
    proxyPending,
    setProxyPending,
    prevMyVpnRunningRef,
    resolvedTheme,
    tgDetailsOpen,
    setTgDetailsOpen,
    actionLockRef,
    locale,
    tr,
    vpnReady,
    subUrl,
    panelUrl,
    nodeTests,
    tgHost,
    tgPort,
    tgSocksLink,
    noNodes,
    completed,
    pending,
    stateLocked,
    showWaves,
    navigate,
    clearTestResults,
    copy,
    openPage,
    openExternalSafe,
    changeProfile,
    desktopOnly,
  };
}

export type VpnCore = ReturnType<typeof useVpnCore>;
