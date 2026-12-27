import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Toaster, toast } from 'sonner';
import { Activity, ArrowLeft, Layers, SlidersHorizontal, Wand2 } from 'lucide-react';
import gcoreStartFreeImg from './assets/guides/gcore-start-free.jpg';
import gcoreCreateResourceImg from './assets/guides/gcore-create-resource.png';
import gcoreCreatedImg from './assets/guides/gcore-created.jpg';
import gcoreMenuWebsocketsImg from './assets/guides/gcore-menu-websockets.png';
import gcoreWebsocketsOnImg from './assets/guides/gcore-websockets-on.png';
import gcoreWaapDisableImg from './assets/guides/gcore-waap-disable.png';
import { VpnConnection, VpnDiagnostics, VpnLeakTest, VpnSpeedTest, VpnSubscription, VpnRules } from './MyVpn';
import { VpnSettings } from './VpnSettings';
import { Connections } from './Connections';
import { AllVpnTab } from './AllVpnTab';
import { resolveLocale, resolveTheme } from './lib/i18n';
import { ConsoleDrawer, type LogEntry } from './ConsoleDrawer';
import ElectricLogo, { VPN_LOGO_SVG } from './components/ElectricLogo';
import GradientWaves from './components/GradientWaves';
import {
  MOTION_DISCLOSURE,
  MOTION_ENTER,
  MOTION_SPRING_NAV,
  MOTION_TAB,
} from './lib/motionTokens';
import { explainError, stripAnsi } from './lib/errorHints';
import ShinyText from './components/ShinyText';
import { checkDirectVpn, type DirectVpnChecks, type ProxyCheck } from './vpnDiagnostics';
import type {
  AppLogEvent,
  BuilderState,
  GcoreNodeTestResult,
  LeakTestReport,
  ProfileOverviewItem,
  ProxyStatus,
  PublicIpInfo,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
  UpdateInfo,
  WizardStep,
} from '../../shared/types';

const STEP_LABELS: Array<{ id: WizardStep; title: string }> = [
  { id: 1, title: 'Cloudflare' },
  { id: 2, title: 'Установка BPB' },
  { id: 3, title: 'Gcore CDN' },
  { id: 4, title: 'Мой VPN' },
];

function isVpnReady(state: BuilderState | null) {
  return Boolean(state?.mainDomain && state.gcoreDomain && state.securePath && !state.pendingGcoreDomain);
}

function normalizePublicDomain(raw: string): string | null {
  const stripped = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '');
  if (!stripped || stripped.length > 253) return null;
  if (stripped.includes(':') || stripped.includes('@') || /\s/.test(stripped)) return null;
  if (stripped.startsWith('.') || stripped.endsWith('.') || stripped.includes('..')) return null;
  const labels = stripped.split('.');
  if (labels.length < 2) return null;
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return stripped;
}

function isPrivateOrReservedIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

const paths = {
  check: 'M5 12l5 5L20 7', arrow: 'M4 12h16m-7-7 7 7-7 7',
  external: 'M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  user: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M19 7v6m-3-3h6',
  key: 'M9 11a6.5 6.5 0 1 1 4 4l-2 2H8v3H3v-3l6-6ZM17 7h.01',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  log: 'M4 5l7 7-7 7m9-1h7',
  settings: 'M4 7h4m4 0h8M4 17h8m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m4 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  close: 'M6 6l12 12M6 18 18 6',
};

function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function CloudArt() {
  return (
    <svg className="art" viewBox="0 0 300 180" aria-hidden="true">
      <defs>
        <pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".9" fill="#7899d0" opacity=".32" /></pattern>
        <radialGradient id="globe"><stop stopColor="#35568e" stopOpacity=".65"/><stop offset="1" stopColor="#21385f" stopOpacity=".25"/></radialGradient>
      </defs>
      <path fill="url(#dots)" d="M0 0h300v180H0z" />
      <g stroke="#628cd5" strokeOpacity=".48" fill="none" transform="rotate(-19 158 90)">
        <circle cx="158" cy="90" r="73" fill="url(#globe)"/>
        {[28,52,68].map(radius => <ellipse key={radius} cx="158" cy="90" rx={radius} ry="73"/>)}
        <path d="M85 90h146M158 17v146M90 64q68-18 136 0M90 116q68 18 136 0M105 40q53-17 106 0M105 140q53 17 106 0"/>
        <ellipse cx="158" cy="90" rx="119" ry="34" stroke="#8eb6ff" strokeOpacity=".85" strokeDasharray="4 4"/>
        {[[52,105],[245,67],[125,25],[206,144]].map(([left,top]) => <circle key={left} cx={left} cy={top} r="4" fill="#95bcff" stroke="#477aca" strokeWidth="5"/>)}
      </g>
      <rect x="119" y="53" width="78" height="74" rx="19" fill="#1b202a" stroke="#46536c"/>
      <g transform="translate(126 71)">
        <path fill="#f6821f" d="M2 32q-1-10 10-11a9 9 0 0 1 14-10 16 16 0 0 1 30 6l-6 10-3 5z"/>
        <path fill="#fbad41" d="M48 32l4-9q2-6 6-5 8 2 7 14z"/>
        <path fill="#1b202a" d="M9 26l37-1 5-5-2 5 12 1-12 1-4 6 1-6z"/>
      </g>
    </svg>
  );
}

const guides = [
  [gcoreStartFreeImg, 'Создайте CDN', 'После регистрации откройте «Сеть → CDN» и нажмите «Начните бесплатно». Карта не нужна.'],
  [gcoreCreateResourceImg, 'Укажите источник', 'Выберите имя в зоне *.gcorecdn.com. В поле «URL или IP источника» вставьте домен Pages.'],
  [gcoreCreatedImg, 'Отключите защиту WAAP', 'На экране «Ресурс создан» выключите «Защитите ресурс». Иначе возможны ошибки 403 и 503.'],
  [gcoreWaapDisableImg, 'Проверьте статус WAAP', 'В «Безопасность → WAAP → Domains» статус должен быть Disabled.'],
  [gcoreMenuWebsocketsImg, 'Настройте протокол', 'В настройках CDN откройте «Общие» и выберите HTTPS для источника. Затем перейдите в «Контент → WebSockets».'],
  [gcoreWebsocketsOnImg, 'Включите WebSockets', 'Включите переключатель. Внизу раздела «HTTP-заголовки» выберите «Изменить заголовок Host» и вставьте домен Pages. Оставьте «Добавить заголовки запросов» выключенным.'],
];

function Guide() {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(0);
  return <>
    <ol className="guides">
      {guides.map(([image, title, hint], index) => <li key={image}>
        <div><b>{title}</b><p>{hint}</p></div>
        <button className="preview" aria-label={`Увеличить: ${title}`} onClick={() => { setSelected(index); dialog.current?.showModal(); }}>
          <img src={image} alt={title} /><Icon name="external" />
        </button>
      </li>)}
    </ol>
    <dialog ref={dialog} aria-label="Инструкция Gcore" onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div className="row"><b>{selected + 1}. {guides[selected][1]}</b><button aria-label="Закрыть" onClick={() => dialog.current?.close()}><Icon name="close" /></button></div>
      <img src={guides[selected][0]} alt={guides[selected][1]} />
    </dialog>
  </>;
}

export default function App() {
  const [profiles, setProfiles] = useState<import('../../shared/types').ProfileSummary[]>([]);
  const [activeProfileId, setActiveProfileId] = useState('default');
  const profileDialog = React.useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<WizardStep>(1);
  const [finalTab, setFinalTab] = useState<'main' | 'all' | 'settings' | 'connections'>('main');
  const [detailedProfiles, setDetailedProfiles] = useState<ProfileOverviewItem[]>([]);
  const [loadingDetailedProfiles, setLoadingDetailedProfiles] = useState(false);
  const [status, setStatus] = useState<ProxyStatus | null>(null);
  const [state, setState] = useState<BuilderState | null>(null);
  const [initializing, setInitializing] = useState(Boolean(window.vpnApi));
  const [oauthLoggedIn, setOauthLoggedIn] = useState(false);
  const [browserName, setBrowserName] = useState('Chrome/Edge');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = React.useRef(1);

  // Form & action states
  const [busy, setBusy] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'warn' | 'ok' | 'err'; text: string } | null>(null);
  const [gcoreInput, setGcoreInput] = useState('');
  const [gcoreToken, setGcoreToken] = useState('');
  const [cfTokenInput, setCfTokenInput] = useState('');
  const [publicIp, setPublicIp] = useState<PublicIpInfo | null>(null);
  const [checkingPublicIp, setCheckingPublicIp] = useState(false);
  const [chainProxyDraft, setChainProxyDraft] = useState('');
  const [configPreview, setConfigPreview] = useState<string | null>(null);
  const [loadingConfigPreview, setLoadingConfigPreview] = useState(false);
  const [subscriptionQr, setSubscriptionQr] = useState<{ url: string; data: string } | null>(null);
  const [tgQrDataUrl, setTgQrDataUrl] = useState<string>('');
  const [tgLan, setTgLan] = useState(false);
  const [directChecks, setDirectChecks] = useState<DirectVpnChecks | null>(null);
  const [proxyCheck, setProxyCheck] = useState<ProxyCheck | null>(null);
  const connectionRevision = React.useRef(0);
  const directChecksRevision = React.useRef(0);
  const gcoreInputRef = React.useRef(gcoreInput);
  const [newIp, setNewIp] = useState('');
  const [ipError, setIpError] = useState(false);
  const [newIpName, setNewIpName] = useState('');
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [portablePass, setPortablePass] = useState('');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [noticeVersion, setNoticeVersion] = useState('');
  const [hiddenUpdate, setHiddenUpdate] = useState(() => localStorage.getItem('vpn.hiddenUpdate') || '');
  const firstScreen = React.useRef<string | null>(null);
  const leftFirstScreen = React.useRef(false);
  useEffect(() => {
    if (initializing) return;
    const screen = step + '/' + finalTab;
    firstScreen.current ??= screen;
    if (firstScreen.current !== screen) leftFirstScreen.current = true;
    if (leftFirstScreen.current) {
      setNoticeVersion('');
      return;
    }
    const version = updateInfo?.latestVersion;
    if (version && updateInfo.updateAvailable && updateInfo.severity === 'critical' &&
        hiddenUpdate !== version && localStorage.getItem('vpn.seenCriticalUpdate') !== version) {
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
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [upgradingBpb, setUpgradingBpb] = useState(false);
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
  const [siteToEdit, setSiteToEdit] = useState('');
  const [directAppsText, setDirectAppsText] = useState('');
  const [isElevated, setIsElevated] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimer = React.useRef<number | undefined>(undefined);
  const [action, setAction] = useState('');
  const [proxyPending, setProxyPending] = useState(false);
  const proxyDialog = React.useRef<HTMLDialogElement>(null);
  const prevMyVpnRunningRef = React.useRef(false);
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() => resolveTheme('dark'));
  const [tgDetailsOpen, setTgDetailsOpen] = useState(false);
  const prevTgRunningRef = React.useRef(false);
  const actionLockRef = React.useRef(false);
  const ipCheckRevisionRef = React.useRef(0);
  const navigate = (next: WizardStep) => {
    setBanner(null);
    setSiteToEdit('');
    setFinalTab('main');
    setStep(next);
  };
  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  useEffect(() => { gcoreInputRef.current = gcoreInput; }, [gcoreInput]);
  useEffect(() => {
    setCfTokenInput('');
    setPortablePass('');
    setGcoreToken('');
    setConfirmRotate(false);
  }, [step, finalTab]);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const vpnReady = isVpnReady(state);
  const subUrl = vpnReady && state ? `https://${state.gcoreDomain}/${state.securePath}/gcore` : '';
  const nodeTests = useMemo(() => Object.fromEntries(directChecks?.nodes?.map(node => [node.ip, node]) ?? []), [directChecks]);
  const handleSelectNode = async (tag: string) => {
    try {
      const res = await window.vpnApi.selectMyVpnNode(tag);
      if (res.ok && res.state) {
        setState(res.state);
        const label = tag === 'auto' ? 'Авто' : tag === 'priority' ? 'По приоритету'
          : status?.nodeHealth?.nodes.find(node => node.tag === tag)?.name || tag;
        if (res.appliedLive) toast.success('Выбран режим · ' + label);
        else toast.info(label + ' · применится при запуске');
      } else if (!res.ok) {
        toast.error(res.error || 'Не удалось переключить сервер');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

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
    const params = new URLSearchParams({
      server: tgHost,
      port: String(tgPort),
    });
    if (state?.tgProxyUser) params.set('user', state.tgProxyUser);
    if (state?.tgProxyPass) params.set('pass', state.tgProxyPass);
    return `tg://socks?${params.toString()}`;
  }, [tgHost, tgPort, state?.tgProxyUser, state?.tgProxyPass]);

  const addLocalLog = (source: AppLogEvent['source'], message: string, level: AppLogEvent['level'] = 'info') => {
    const id = logIdRef.current++;
    setLogs((prev) => [
      ...prev.slice(-150),
      {
        id,
        time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
        source,
        message,
        level,
      },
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
      if (!prevTgRunningRef.current && s.tgProxyRunning) {
        setTgDetailsOpen(true);
      }
      prevTgRunningRef.current = s.tgProxyRunning;
      setStatus(s);
    });
    const unsubUpdate = window.vpnApi.onUpdateAvailable?.((info) => {
      if (info?.updateAvailable) {
        setUpdateInfo(info);
      }
    });

    (async () => {
      const init = await window.vpnApi.init();
      if (cancelled) return;
      setProfiles(init.profiles || []);
      setActiveProfileId(init.activeProfileId || 'default');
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

      const resume: WizardStep = isVpnReady(init.state) ? 4 : init.state.mainDomain ? 3 : init.oauthLoggedIn ? 2 : 1;
      setStep(resume);
      setInitializing(false);
      if (init.stateEncrypted === false && !init.status.lastError) setBanner({ type: 'warn', text: 'Системное шифрование недоступно: локальная конфигурация может храниться в открытом виде.' });
      if (resume !== 4 && init.status.bootstrapConfigured && !init.status.bootstrapRunning && !init.status.bootstrapBypassed) {
        const res = await window.vpnApi.startBootstrap();
        if (!cancelled) {
          setStatus(res.status);
          if (!res.ok) {
            setBanner({ type: 'err', text: res.error || 'Не удалось запустить временный прокси.' });
          }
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
    };
  }, []);

  // Shut down owner bootstrap proxy automatically when arriving on Step 4 (Final)
  useEffect(() => {
    if (step === 4 && vpnReady && status?.bootstrapRunning) {
      let cancelled = false;
      void window.vpnApi.stopBootstrap()
        .then((nextStatus) => {
          if (cancelled) return;
          if (nextStatus) setStatus(nextStatus);
          if (nextStatus?.lastError) {
            setBanner({ type: 'err', text: nextStatus.lastError });
          } else {
            addLocalLog('bootstrap', 'Мастер завершён: временный прокси владельца отключён.', 'info');
          }
        })
        .catch((err) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : String(err);
          setBanner({ type: 'err', text: `Не удалось остановить временный прокси: ${msg}` });
        });
      return () => { cancelled = true; };
    }
  }, [step, vpnReady, status?.bootstrapRunning]);

  // Generate QR code whenever subscription URL updates
  useEffect(() => {
    if (!subUrl) {
      setSubscriptionQr(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(subUrl, { width: 190, margin: 1 })
      .then(data => { if (!cancelled) setSubscriptionQr({ url: subUrl, data }); })
      .catch(() => { if (!cancelled) setSubscriptionQr({ url: subUrl, data: '' }); });
    return () => { cancelled = true; };
  }, [subUrl]);

  // Generate QR code for Telegram SOCKS5 link (useful in LAN Wi-Fi mode)
  useEffect(() => {
    if (!tgSocksLink || (tgLan && !status?.tgProxyLanIp)) {
      setTgQrDataUrl('');
      return;
    }
    let cancelled = false;
    setTgQrDataUrl('');
    QRCode.toDataURL(tgSocksLink, { width: 160, margin: 1 })
      .then((data) => { if (!cancelled) setTgQrDataUrl(data); })
      .catch(() => { if (!cancelled) setTgQrDataUrl(''); });
    return () => { cancelled = true; };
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
            setBanner({ type: 'info', text: `Подставили домен из буфера обмена: ${domain}` });
          }
        }
      } catch {
        // Ignore clipboard read errors
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', checkClipboard);
    };
  }, [step]);

  const copy = async (key: string, value: string) => {
    const copied = await window.vpnApi.copyText(value).catch(() => false);
    if (!copied) {
      setBanner({ type: 'err', text: 'Не удалось скопировать. Попробуйте ещё раз.' });
      return;
    }
    window.clearTimeout(copyTimer.current);
    setCopiedKey(key);
    toast.success('Скопировано в буфер обмена');
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const openPage = async (url: string, useProxy = true) => {
    try {
      const res = await window.vpnApi.openUrl(url, useProxy);
      if (!res.ok && res.error) {
        toast.warning(res.error);
      } else if (res.warning) {
        toast.warning(res.warning);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Не удалось открыть страницу: ${msg}` });
    }
  };

  const handleClearCookies = async () => {
    try {
      const res = await window.vpnApi.clearBrowserCookies();
      if (res.ok) {
        setBanner({ type: 'ok', text: 'Куки чистого профиля браузера очищены.' });
      } else if (res.error) {
        setBanner({ type: 'warn', text: res.error });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Не удалось очистить куки: ${msg}` });
    }
  };

  const handleCfLogin = async (useSystemDefault = false) => {
    if (oauthWaiting || busy) return;
    setOauthWaiting(true);
    setBanner({
      type: 'info',
      text: `Ожидаем подтверждения в ${useSystemDefault ? 'основном браузере' : browserName}. Нажмите «Allow» на странице Wrangler.`,
    });
    try {
      const res = await window.vpnApi.cfLogin(useSystemDefault);
      if (res.ok && res.state) {
        setState(res.state);
        setOauthLoggedIn(true);
        setBanner({ type: 'ok', text: `Cloudflare подключён: ${res.accEmail}` });
        setStep(2);
      } else if (res.error && !res.error.includes('код null')) {
        setBanner({ type: 'err', text: res.error });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Не удалось выполнить вход в Cloudflare: ${msg}` });
    } finally {
      setOauthWaiting(false);
    }
  };

  const handleReopenOAuth = async (useCleanBrowser: boolean) => {
    try {
      const res = await window.vpnApi.cfReopenOAuth(useCleanBrowser);
      if (!res.ok && res.error) {
        setBanner({ type: 'warn', text: res.error });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Не удалось повторно открыть окно входа: ${msg}` });
    }
  };

  const handleCancelOAuth = async () => {
    try {
      await window.vpnApi.cfCancelLogin();
      setOauthWaiting(false);
      setBanner({ type: 'info', text: 'Ожидание входа отменено. Можете нажать кнопку входа ещё раз.' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Не удалось отменить вход: ${msg}` });
    }
  };

  const clearTestResults = () => {
    directChecksRevision.current += 1;
    connectionRevision.current += 1;
    setDirectChecks(null);
    setProxyCheck(null);
  };

  useEffect(() => {
    setChainProxyDraft(state?.chainProxyUrl || '');
  }, [state?.chainProxyUrl]);

  useEffect(() => {
    if (state) {
      setDirectAppsText((state.directApps || []).join('\n'));
    }
  }, [state?.directApps]);

  const handleOpenCfTokenPage = async () => {
    try {
      const url = await window.vpnApi.cfTokenUrl();
      const res = await window.vpnApi.openExternal(url);
      if (!res.ok) setBanner({ type: 'err', text: res.error || 'Не удалось открыть страницу создания токена.' });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handleCfLoginWithToken = async () => {
    if (actionLockRef.current) return;
    const raw = cfTokenInput.trim();
    if (!raw) {
      setBanner({ type: 'warn', text: 'Вставьте API-токен Cloudflare.' });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    setBanner({ type: 'info', text: 'Проверяем API-токен Cloudflare…' });
    try {
      const res = await window.vpnApi.cfLoginWithToken(raw);
      if (!res.ok || !res.state) {
        setBanner({ type: 'err', text: res.error || 'Не удалось войти по API-токену.' });
        return;
      }
      setCfTokenInput('');
      setState(res.state);
      setOauthLoggedIn(true);
      toast.success(`Cloudflare подключён (${res.accEmail || 'API Token'})`);
      setBanner({ type: 'ok', text: `Cloudflare подключён по API-токену: ${res.accEmail || ''}` });
      setStep(2);
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleCheckPublicIp = async () => {
    const rev = ++ipCheckRevisionRef.current;
    setCheckingPublicIp(true);
    try {
      const info = await window.vpnApi.checkPublicIp();
      if (rev === ipCheckRevisionRef.current) {
        setPublicIp(info);
      }
    } catch (error) {
      if (rev === ipCheckRevisionRef.current) {
        setPublicIp({ ok: false, viaProxy: Boolean(prevMyVpnRunningRef.current), error: String(error) });
      }
    } finally {
      if (rev === ipCheckRevisionRef.current) {
        setCheckingPublicIp(false);
      }
    }
  };

  const handleLoadAllCountries = async () => {
    if (actionLockRef.current) return;
    const GLOBAL_NODES: Array<[string, string]> = [
      ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
      ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
      ['130.193.165.50', '🇩🇪 Германия (Франкфурт)'],
      ['92.223.40.17', '🇩🇪 Германия 2 (Франкфурт)'],
      ['92.223.124.32', '🇩🇪 Германия 3 (Франкфурт)'],
      ['217.195.193.13', '🇩🇪 Германия (Мюнхен)'],
      ['93.123.17.183', '🇳🇱 Нидерланды (Амстердам)'],
      ['85.234.77.12', '🇬🇧 Великобритания (Манчестер)'],
      ['82.158.113.5', '🇫🇷 Франция (Марсель)'],
      ['109.61.122.6', '🇮🇹 Италия (Рим)'],
      ['92.223.118.11', '🇺🇸 США (Вирджиния)'],
      ['85.234.75.17', '🇺🇸 США (Чикаго)'],
      ['92.223.107.152', '🇺🇸 США (Майами)'],
      ['202.78.171.11', '🇺🇸 США (Лос-Анджелес)'],
      ['92.223.116.244', '🇸🇬 Сингапур'],
      ['31.184.207.9', '🇯🇵 Япония (Осака)'],
      ['95.85.92.7', '🇧🇷 Бразилия (Рио)'],
    ];
    actionLockRef.current = true;
    setBusy(true);
    try {
      const updated = await window.vpnApi.updateState({ nodes: GLOBAL_NODES });
      setState(updated);
      toast.success(`Загружено ${GLOBAL_NODES.length} проверенных стран`);
      setBanner({
        type: 'ok',
        text: `Добавлены ${GLOBAL_NODES.length} проверенных серверов (PL, DE, NL, GB, FR, IT, US, SG, JP, BR). Нажмите «Обновить воркер с этими IP», чтобы они появились в Hiddify.`,
      });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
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
      const list = await window.vpnApi.listProfilesDetailed();
      setDetailedProfiles(list);
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setLoadingDetailedProfiles(false);
    }
  };

  useEffect(() => {
    if (step === 4 && finalTab === 'all') {
      void refreshDetailedProfiles();
    }
  }, [step, finalTab]);

  const handleStartCombinedVpn = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.startCombinedVpn();
      setStatus(res.status);
      if (res.ok) {
        toast.success(`Общий VPN запущен (аккаунтов: ${res.profilesUsed ?? 1})`);
      } else if (res.error) {
        setBanner({ type: 'err', text: res.error });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleCopyCombinedSub = async () => {
    try {
      const res = await window.vpnApi.buildCombinedSub();
      if (!res.ok || !res.linksText) {
        setBanner({ type: 'err', text: res.error || 'Не удалось собрать общую подписку.' });
        return;
      }
      await copy('combined-sub', res.linksText);
      toast.success(`Скопировано ${res.totalLinks} узлов из ${res.profilesUsed} акк. — вставьте в Hiddify`);
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handleLoadConfigPreview = async () => {
    if (loadingConfigPreview) return;
    setLoadingConfigPreview(true);
    try {
      const res = await window.vpnApi.getSingboxConfigPreview();
      if (res.ok && res.configJson) {
        setConfigPreview(res.configJson);
      } else {
        setBanner({ type: 'err', text: res.error || 'Не удалось сформировать конфиг sing-box.' });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setLoadingConfigPreview(false);
    }
  };

  const handleSecuritySetting = async (patch: {
    dnsUpstream?: 'cloudflare' | 'quad9' | 'adguard';
    strictTls13?: boolean;
    utlsFingerprint?: 'chrome' | 'firefox' | 'safari' | 'randomized';
    tlsFragment?: 'off' | 'fragment' | 'record';
    adBlock?: boolean;
    splitMode?: 'all' | 'foreign' | 'sites';
    directDomains?: string[];
    vpnDomains?: string[];
    directApps?: string[];
    appsSplitMode?: 'exclude' | 'include';
    chainProxyUrl?: string;
    connectionMode?: 'proxy' | 'tun';
  }) => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const updated = await window.vpnApi.updateSecuritySettings(patch);
      setState(updated);
      if (status?.myVpnRunning || status?.tgProxyRunning) {
        toast.info('Настройки сохранены. Перезапустите VPN для применения.');
        setBanner({ type: 'info', text: 'Настройки сохранены. Перезапустите VPN / Telegram-прокси для применения.' });
      } else {
        toast.success('Настройки сохранены');
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleRotateKeys = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.rotateProfileKeys();
      if (!res.ok || !res.state) {
        setBanner({ type: 'err', text: res.error || 'Не удалось ротировать ключи.' });
        return;
      }
      clearTestResults();
      setState(res.state);
      setConfirmRotate(false);
      setBanner({
        type: 'warn',
        text: 'Ключи ротированы. Нажмите «Обновить воркер с этими IP» и обновите подписку в VPN-клиенте.',
      });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleExportPortable = async () => {
    if (actionLockRef.current) return;
    if (portablePass.length < 8) {
      setBanner({ type: 'warn', text: 'Введите пароль длиной не менее 8 символов.' });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.exportPortableBackup(portablePass);
      if (res.canceled) return;
      if (res.ok) {
        setPortablePass('');
        toast.success('Портативная копия (.vpnbak) сохранена');
        setBanner({ type: 'ok', text: 'Портативная зашифрованная копия (.vpnbak) сохранена.' });
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка экспорта .vpnbak' });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleImportPortable = async () => {
    if (actionLockRef.current) return;
    if (portablePass.length < 8) {
      setBanner({ type: 'warn', text: 'Введите пароль длиной не менее 8 символов.' });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    try {
      const res = await window.vpnApi.importPortableBackup(portablePass);
      if (res.canceled) return;
      if (!res.ok || !res.state) {
        setBanner({ type: 'err', text: res.error || 'Ошибка импорта .vpnbak' });
        return;
      }
      clearTestResults();
      setState(res.state);
      setGcoreInput(res.state.pendingGcoreDomain || res.state.gcoreDomain || '');
      setTgLan(!!res.state.tgProxyLan);
      setDirectAppsText((res.state.directApps || []).join('\n'));
      setPortablePass('');
      setConfirmRotate(false);
      toast.success('Портативная копия импортирована');
      setBanner({ type: 'ok', text: 'Портативная копия импортирована. Проверьте Cloudflare OAuth отдельно.' });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleBackup = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const r = await window.vpnApi.backupState();
      if (!r.canceled) {
        if (r.ok) toast.success('Резервная копия сохранена');
        setBanner(r.ok ? { type: 'ok', text: 'Резервная копия сохранена.' } : { type: 'err', text: r.error || 'Ошибка резервного копирования' });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    try {
      const result = await window.vpnApi.restoreState();
      if (result.canceled) return;
      if (!result.ok || !result.state) {
        setBanner({ type: 'err', text: result.error || 'Ошибка восстановления' });
        return;
      }
      const restored = result.state;
      clearTestResults();
      setState(restored);
      setGcoreInput(restored.pendingGcoreDomain || restored.gcoreDomain || '');
      setTgLan(!!restored.tgProxyLan);
      setDirectAppsText((restored.directApps || []).join('\n'));
      setConfirmRotate(false);
      toast.success('Конфигурация восстановлена');
      setBanner({ type: 'ok', text: 'Конфигурация восстановлена. Проверьте Cloudflare OAuth отдельно.' });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const deploy = async (domain?: string) => {
    clearTestResults();
    const res = await window.vpnApi.cfDeployBpb(domain);
    if (res.state) setState(res.state);
    return res;
  };

  const handleDeployBpb = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setBusy(true);
    setBanner({ type: 'info', text: 'Создаём KV, Pages и загружаем BPB Worker...' });
    try {
      const res = await deploy();
      if (res.ok) {
        setBanner({
          type: 'ok',
          text: `Готово! BPB задеплоен на ${res.state?.mainDomain || state?.mainDomain || ''}`,
        });
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка деплоя BPB' });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Ошибка деплоя BPB: ${msg}` });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleGcoreAutoSetup = async () => {
    if (actionLockRef.current) return;
    const token = gcoreToken.trim();
    if (!token) {
      setBanner({ type: 'err', text: 'Вставьте API-токен Gcore.' });
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    setBanner({ type: 'info', text: 'Создаём CDN-ресурс Gcore (HTTPS + WebSockets + Host)…' });
    try {
      const setup = await window.vpnApi.gcoreAutoSetup(token);
      if (!setup.ok || !setup.gcoreDomain) {
        setBanner({ type: 'err', text: setup.error || 'Не удалось настроить Gcore по API' });
        return;
      }
      setGcoreInput(setup.gcoreDomain);
      setGcoreToken('');
      setBanner({ type: 'info', text: `Gcore готов (${setup.gcoreDomain}). Обновляем BPB Worker…` });
      const res = await deploy(setup.gcoreDomain);
      if (res.ok) {
        setBanner({ type: 'ok', text: `Готово! Gcore настроен автоматически на ${setup.gcoreDomain}` });
        setStep(4);
      } else {
        setBanner({ type: 'err', text: res.error || 'Gcore создан, но не удалось обновить BPB Worker' });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Ошибка автонастройки Gcore: ${msg}` });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleGcoreSaveAndRedeploy = async () => {
    if (actionLockRef.current) return;
    const clean = normalizePublicDomain(gcoreInput);
    if (!clean) {
      setBanner({ type: 'err', text: 'Введите корректный публичный домен Gcore, например: myname.gcorecdn.com' });
      return;
    }
    actionLockRef.current = true;
    setGcoreInput(clean);
    setBusy(true);
    setBanner({ type: 'info', text: 'Сохраняем домен Gcore и обновляем BPB Worker…' });
    try {
      const res = await deploy(clean);
      if (res.ok) {
        setBanner({ type: 'ok', text: `Готово! Подписка настроена на ${clean}` });
        setStep(4);
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка передеплоя' });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Ошибка сохранения Gcore и передеплоя: ${msg}` });
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  };

  const handleRunDiagnostics = async (includeProxy: boolean) => {
    if (!state) return;
    const directRev = directChecksRevision.current;
    const revision = connectionRevision.current;
    setAction(includeProxy ? 'diagnose' : 'test');
    setBusy(true);
    if (includeProxy) setProxyCheck(null);
    try {
      const [direct, proxy] = await Promise.all([
        checkDirectVpn(window.vpnApi, state),
        includeProxy && status?.myVpnRunning && !status.reconnecting
          ? Promise.resolve().then(() => window.vpnApi.diagnoseMyVpn()).catch(() => ({ ok: false, error: 'Не удалось выполнить проверку через прокси.' }))
          : null,
      ]);
      if (directRev === directChecksRevision.current) setDirectChecks(direct);
      if (includeProxy && revision === connectionRevision.current) setProxyCheck(proxy);
    } catch (error) {
      if (directRev === directChecksRevision.current) {
        const msg = error instanceof Error ? error.message : String(error);
        setBanner({ type: 'err', text: `Не удалось выполнить диагностику: ${msg}` });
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
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Не удалось сохранить список IP-адресов: ${msg}` });
      return false;
    } finally {
      setAction('');
      setBusy(false);
    }
  };

  const handleAddIp = async () => {
    if (busy || !state || !newIp.trim()) return;
    if (state.nodes.length >= 100) {
      setBanner({ type: 'warn', text: 'Достигнут лимит: не более 100 IP-адресов.' });
      return;
    }
    const ip = newIp.trim();
    const octets = ip.split('.');
    const validIpv4 =
      octets.length === 4 &&
      octets.every((o) => /^(0|[1-9]\d{0,2})$/.test(o) && Number(o) <= 255);
    if (!validIpv4) {
      setIpError(true);
      return;
    }
    if (isPrivateOrReservedIpv4(octets.map(Number))) {
      setBanner({ type: 'err', text: 'Нельзя добавить приватный, локальный или зарезервированный IPv4-адрес.' });
      return;
    }
    if (state.nodes.some(([addr]) => addr === ip)) {
      setBanner({ type: 'warn', text: `IP-адрес ${ip} уже есть в списке.` });
      return;
    }
    const label = newIpName.trim() || `${state.nodes.length + 1}. Gcore (${octets.slice(0, 2).join('.')})`;
    if (label.length > 120) {
      setBanner({ type: 'warn', text: 'Имя узла не должно превышать 120 символов.' });
      return;
    }
    const normalizedLabel = label.toLowerCase();
    if (state.nodes.some(([, existingName]) => existingName.trim().toLowerCase() === normalizedLabel)) {
      setBanner({ type: 'warn', text: `Узел с именем «${label}» уже существует. Укажите другое имя.` });
      return;
    }
    const nextNodes: Array<[string, string]> = [...state.nodes, [ip, label]];
    if (await saveNodes(nextNodes)) {
      setNewIp('');
      setNewIpName('');
      toast.success(`Узел ${ip} добавлен`);
    }
  };

  const handleRemoveIp = async (index: number) => {
    if (busy || !state || state.nodes.length <= 1) return;
    const removedIp = state.nodes[index]?.[0];
    if (await saveNodes(state.nodes.filter((_, i) => i !== index)) && removedIp) {
      toast.info(`Узел ${removedIp} удалён`);
    }
  };

  const handleRedeployWithIps = async () => {
    setAction('update');
    setBusy(true);
    setBanner({ type: 'info', text: 'Обновляем воркер со свежим списком IP...' });
    try {
      const res = await deploy();
      if (res.ok) {
        toast.success('Воркер обновлён со свежим списком IP');
        setBanner({ type: 'ok', text: 'Воркер обновлён! Обновите подписку в вашем VPN-клиенте.' });
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка передеплоя' });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Ошибка передеплоя: ${msg}` });
    } finally {
      setAction('');
      setBusy(false);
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
          text: res.error || 'Не удалось перезапустить с правами администратора.',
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
      if (!result.ok) setBanner({ type: 'err', text: result.error || 'Не удалось перезапустить VPN.' });
      else if (result.status.rules && Object.values(result.status.rules).includes('unavailable')) {
        toast.warning('Списки по-прежнему недоступны.');
      } else toast.success('Подключение обновлено');
    } catch {
      setBanner({ type: 'err', text: 'Не удалось повторить загрузку правил.' });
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
    try {
      if (status?.myVpnRunning || status?.systemProxyEnabled || status?.proxyProtectionActive || status?.reconnecting) {
        const s = await window.vpnApi.stopMyVpn();
        setStatus(s);
        setBanner(s.lastError ? { type: 'err', text: s.lastError } : null);
      } else {
        const res = await window.vpnApi.startMyVpn();
        setStatus(res.status);
        if (res.state) {
          setState(res.state);
        }
        if (!res.ok) {
          setBanner({ type: 'err', text: res.error || 'Не удалось запустить VPN' });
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

  const handleOpenTgExternal = async () => {
    try {
      const res = await window.vpnApi.openExternal(tgSocksLink);
      if (!res.ok) {
        setBanner({ type: 'err', text: res.error || 'Не удалось открыть ссылку в Telegram.' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBanner({ type: 'err', text: `Не удалось открыть ссылку в Telegram: ${msg}` });
    }
  };

  const handleToggleTgProxy = async () => {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    setAction('telegram');
    setBusy(true);
    try {
      if (status?.tgProxyRunning) {
        const s = await window.vpnApi.stopTgProxy();
        setStatus(s);
      } else {
        const res = await window.vpnApi.startTgProxy(tgLan);
        setStatus(res.status);
        setState(res.state);
        if (!res.ok) {
          setBanner({ type: 'err', text: res.error || 'Не удалось запустить Telegram SOCKS5' });
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setBanner({ type: 'err', text: `Ошибка управления Telegram SOCKS5: ${msg}` });
    } finally {
      actionLockRef.current = false;
      setAction('');
      setBusy(false);
    }
  };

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
    const loc = resolveLocale(state?.language || 'auto');
    document.documentElement.lang = loc;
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

  const handleDownloadUpdate = async () => {
    if (downloadingUpdate) return;
    setUpdateMessage('Запрашиваем файл обновления…');
    setDownloadingUpdate(true);
    try {
      const res = await window.vpnApi.downloadUpdate();
      if (res.ok) {
        setUpdateMessage('Обновление скачано.');
        toast.success(
          res.sha256Verified
            ? 'Обновление скачано и проверено (SHA-256)'
            : 'Обновление скачано'
        );
      } else {
        setUpdateMessage(res.error || 'Не удалось скачать обновление.');
        setBanner({ type: 'err', text: res.error || 'Не удалось скачать обновление.' });
      }
    } catch (error) {
      setUpdateMessage(String(error));
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleUpgradeBpb = async () => {
    if (upgradingBpb) return;
    setUpgradingBpb(true);
    try {
      const res = await window.vpnApi.upgradeBpbWorker();
      if (res.ok) {
        toast.success(`BPB Worker обновлён до ${res.version || 'последней версии'}`);
      } else {
        setBanner({
          type: 'err',
          text: res.rolledBack
            ? `Ошибка обновления BPB (выполнен откат): ${res.error}`
            : res.error || 'Не удалось обновить BPB Worker.',
        });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setUpgradingBpb(false);
    }
  };

  const handleExportDiagnostics = async () => {
    try {
      const res = await window.vpnApi.exportDiagnostics();
      if (res.ok) {
        toast.success('Диагностический бандл сохранён');
      } else if (!res.canceled && res.error) {
        setBanner({ type: 'err', text: res.error });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handlePickDirectApp = async () => {
    try {
      const res = await window.vpnApi.pickDirectApp();
      if (res.ok && res.name) {
        setDirectAppsText((prev) => {
          const lines = prev.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
          if (!lines.some((l) => l.toLowerCase() === res.name!.toLowerCase())) {
            lines.push(res.name!);
          }
          return lines.join('\n');
        });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.vpnApi.checkUpdates();
      setUpdateInfo(info);
      setHiddenUpdate('');
      localStorage.removeItem('vpn.hiddenUpdate');
      if (!info.ok) {
        setBanner({ type: 'warn', text: info.error || 'Не удалось проверить обновления.' });
      } else if (!info.updateAvailable) {
        setBanner({ type: 'ok', text: `Установлена актуальная версия (${info.currentVersion}).` });
      }
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleRunLeakTest = async () => {
    setCheckingLeak(true);
    try {
      const report = await window.vpnApi.runLeakTest();
      setLeakReport(report);
      if (report.error) {
        setBanner({ type: 'warn', text: report.error });
      }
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
      const res = await window.vpnApi.runSpeedTest({ sizeMb: speedSizeMb, direction: speedDirection });
      setSpeedResult(res);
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
      const custom = scanCustomIps
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await window.vpnApi.scanCleanIps(custom);
      if (!res.ok) {
        setBanner({ type: 'err', text: res.error || 'Ошибка сканирования IP.' });
        setScanResults([]);
        setScanSkipped(res.skippedPrivate || 0);
        return;
      }
      setScanResults(res.results);
      setScanSkipped(res.skippedPrivate || 0);
      const top3 = res.results.filter((r) => r.ok).slice(0, 3).map((r) => r.ip);
      setSelectedScanIps(new Set(top3));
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
      const nextNodes: Array<[string, string]> = items.slice(0, 100).map((r, i) => [
        r.ip,
        `${i + 1}. ${r.name || r.ip}`,
      ]);
      const updated = await window.vpnApi.updateState({ nodes: nextNodes });
      setState(updated);
      toast.success(`Применено узлов: ${nextNodes.length}`);
      setBanner({ type: 'ok', text: `Применено узлов: ${nextNodes.length}. Обновите воркер или перезапустите VPN.` });
    } catch (error) {
      setBanner({ type: 'err', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const noNodes = state?.nodes.length === 0;
  const activeProfile = profiles.find(profile => profile.id === activeProfileId);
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
  const changeProfile = async (id?: string) => {
    if (pending || proxyPending) return;
    setBusy(true);
    try {
      const result = await window.vpnApi.changeProfile(id);
      if (!result.ok) throw new Error(result.error || 'Не удалось переключить профиль.');
      // Remount the wizard so no QR codes, OAuth forms or async results survive the switch.
      // The main process reloads the renderer after a successful switch.
    } catch (error) { profileDialog.current?.close(); setBanner({ type: 'err', text: String(error) }); setBusy(false); }
  };
  const desktopOnly = () => setBanner({ type: 'info', text: 'Откройте VPN Builder на компьютере, чтобы выполнить это действие.' });

  return (
    <MotionConfig reducedMotion="user">
    <div className="app-shell" onClickCapture={event => {
      const button = (event.target as Element).closest('button');
      if (!window.vpnApi && button?.closest('[data-desktop]')) {
        event.stopPropagation();
        desktopOnly();
      }
    }}>
      <div className="app-bg-waves" aria-hidden="true">
        <GradientWaves
          horizonColor="#3b82f6"
          waveColor="#7dd3fc"
          crestColor="#f0f9ff"
          backgroundColor={resolvedTheme === 'light' ? '#f1f5f9' : '#09090b'}
          lightMode={resolvedTheme === 'light'}
          speed={0.38}
          amplitude={2.4}
          relief={1}
          lightAngle={120}
          sheen={0.38}
          opacity={0.86}
          brightness={1.25}
          quality="medium"
          mouseInteraction
          parallaxStrength={0.12}
          mouseStrength={0.25}
          swellOnClick={false}
        />
      </div>
      <dialog ref={profileDialog} aria-label="Мои VPN" onCancel={event => { if (busy) event.preventDefault(); }} onClick={event => { if (!busy && event.target === profileDialog.current) profileDialog.current?.close(); }}>
        <div className="card">
          <div className="row"><h2>Мои VPN</h2><button disabled={busy} aria-label="Закрыть" onClick={() => profileDialog.current?.close()}><Icon name="close" /></button></div>
          <p className="muted">У каждого VPN свой аккаунт и ключи. При переключении текущее подключение остановится, сервер и подписка сохранятся.</p>
          {profiles.map(profile => <div className="kv-row" key={profile.id}>
            <div><strong>{profile.id === activeProfileId ? state?.accEmail || profile.label : profile.label}</strong><div className="muted">{profile.projectName || ''} · {profile.id === activeProfileId ? 'Текущий' : profile.ready ? 'Готов' : 'Настройка'}</div></div>
            <button disabled={busy || profile.id === activeProfileId} onClick={() => void changeProfile(profile.id)}>{profile.id === activeProfileId ? 'Выбран' : 'Открыть'}</button>
          </div>)}
          <button className="primary" disabled={busy} onClick={() => void changeProfile()}>+ Создать ещё VPN</button>
        </div>
      </dialog>
      <dialog ref={proxyDialog} aria-label="Браузер и прокси" onClick={event => { if (event.target === proxyDialog.current) proxyDialog.current.close(); }}>
        <div className="card">
          <div className="row"><h2>Браузер и прокси</h2><button aria-label="Закрыть" onClick={() => proxyDialog.current?.close()}><Icon name="close" /></button></div>
          <p>Для входа через прокси используется отдельный профиль {browserName}. Временный прокси отключится после настройки VPN.</p>
          <div className="row-wrap">
            {status?.bootstrapConfigured ? <button disabled={proxyPending || busy} aria-busy={proxyPending} onClick={async () => {
              const wasRunning = status.bootstrapRunning;
              setProxyPending(true);
              try {
                if (wasRunning) {
                  const nextStatus = await window.vpnApi.stopBootstrap();
                  setStatus(nextStatus);
                  if (nextStatus.lastError) {
                    setBanner({ type: 'err', text: nextStatus.lastError });
                  }
                } else {
                  const res = await window.vpnApi.startBootstrap();
                  setStatus(res.status);
                  if (!res.ok) {
                    setBanner({ type: 'err', text: res.error || 'Не удалось включить прокси.' });
                  }
                }
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                setBanner({
                  type: 'err',
                  text: wasRunning
                    ? `Не удалось выключить прокси: ${msg}`
                    : `Не удалось включить прокси: ${msg}`,
                });
              } finally { setProxyPending(false); }
            }}>{status.bootstrapRunning ? `Выключить прокси (порт ${status.bootstrapPort})` : 'Включить прокси'}</button> : <span className="muted">Ключ прокси не настроен</span>}
            <button data-desktop="" onClick={() => { proxyDialog.current?.close(); void handleClearCookies(); }}>Очистить куки</button>
          </div>
        </div>
      </dialog>
      <main className={step === 4 ? 'wide vpn-dashboard' : ''}>
        {initializing ? (
          <div className="card vpn-loading" role="status"><h1>Загружаем настройки VPN…</h1></div>
        ) : <>
        {(step !== 4 || !vpnReady) && <nav className="stepper" aria-label="Этапы настройки">
          {STEP_LABELS.map(item => <React.Fragment key={item.id}>
            {item.id > 1 && <span className={`line ${item.id <= step && completed[item.id - 1] ? 'done' : ''}`} />}
            <button className={`step ${item.id === step ? 'active' : completed[item.id] ? 'done' : ''}`}
              aria-current={step === item.id ? 'step' : undefined} disabled={pending} onClick={() => navigate(item.id)}>
              {item.id === step && (
                <motion.i
                  layoutId="wizard-step-active"
                  className="step-active-bg"
                  transition={MOTION_SPRING_NAV}
                  aria-hidden="true"
                />
              )}
              <span>{item.id !== step && completed[item.id] ? <Icon name="check" /> : item.id}</span>{item.title}
            </button>
          </React.Fragment>)}
        </nav>}
        {updateInfo?.updateAvailable && updateInfo.severity === 'critical' && noticeVersion === updateInfo.latestVersion && (
          <motion.div
            key="update-banner"
            role="status"
            className={`update-banner ${updateInfo.severity}`}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={MOTION_ENTER}
          >
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div className="row-wrap" style={{ gap: 8 }}>
                <span className={`severity-badge ${updateInfo.severity}`}>
                  {updateInfo.severity === 'critical'
                    ? 'Критическое обновление'
                    : updateInfo.severity === 'important'
                      ? 'Важное обновление'
                      : 'Доступно обновление'}
                </span>
                <strong>{updateInfo.title || `v${updateInfo.latestVersion}`}</strong>
                <span className="muted">({updateInfo.currentVersion} → {updateInfo.latestVersion})</span>
              </div>
              <button className="sm" aria-label="Скрыть уведомление об обновлении" onClick={hideUpdate}>×</button>
            </div>
            {updateInfo.changelog && (
              <pre className="update-changelog">{updateInfo.changelog}</pre>
            )}
            {updateInfo.sha256Summary && (
              <details>
                <summary>SHA-256 контрольные суммы</summary>
                <pre className="update-changelog mono">{updateInfo.sha256Summary}</pre>
              </details>
            )}
            {updateMessage && <div style={{ overflowWrap: 'anywhere' }}>{updateMessage}</div>}
            <div className="row-wrap">
              {updateInfo.downloadAsset && (
                <button
                  className="sm primary"
                  disabled={downloadingUpdate}
                  onClick={() => void handleDownloadUpdate()}
                >
                  {downloadingUpdate ? 'Скачиваем…' : 'Скачать и установить'}
                </button>
              )}
              {updateInfo.releaseUrl && (
                <button
                  className={updateInfo.downloadAsset ? 'sm' : 'sm primary'}
                  onClick={() => {
                    void window.vpnApi.openExternal(updateInfo.releaseUrl!)
                      .then((res) => {
                        if (!res.ok) {
                          setBanner({ type: 'err', text: res.error || 'Не удалось открыть страницу релиза.' });
                        }
                      })
                      .catch((err) => {
                        const msg = err instanceof Error ? err.message : String(err);
                        setBanner({ type: 'err', text: `Не удалось открыть страницу релиза: ${msg}` });
                      });
                  }}
                >
                  Открыть релиз <Icon name="external" />
                </button>
              )}
            </div>
          </motion.div>
        )}
        <AnimatePresence initial={false}>
          {banner && (() => {
            const cleanBanner = stripAnsi(banner.text);
            const hint = banner.type === 'err' || banner.type === 'warn' ? explainError(cleanBanner) : null;
            return (
              <motion.div
                key={`${banner.type}-${banner.text}`}
                role={banner.type === 'err' ? 'alert' : 'status'}
                className={`alert ${banner.type}`}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={MOTION_ENTER}
              >
                {pending && <span className="spinner"/>}
                <div className="alert-body">
                  <div>{cleanBanner}</div>
                  {hint && <div className="alert-hint">{hint}</div>}
                </div>
              </motion.div>
            );
          })()}
        </AnimatePresence>
        <motion.section
          key={step}
          className="stage"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={MOTION_TAB}
        >
        {step === 1 && <div className="panel">
          <div className="ds-callout-info" role="note" style={{ marginBottom: 14 }}>
            <span>
              Приложение поддерживает режим <strong>TUN + Kill Switch</strong> (весь трафик ОС) и обычный <strong>Proxy</strong>. В режиме TUN при включении VPN Windows один раз запросит права администратора только для сетевого туннеля — все ваши профили и настройки остаются в вашей учётной записи.
            </span>
          </div>
          <div className="hero">
            <div className="wizard-card-top">
              <div className="eyebrow">Шаг 1 из 4</div>
              <button
                className={`ds-icon-btn wizard-proxy-btn ${status?.bootstrapRunning ? 'is-active' : ''}`}
                aria-label="Настройки браузера и прокси"
                title={status?.bootstrapRunning ? 'Настройки браузера и прокси (прокси включён)' : 'Настройки браузера и прокси'}
                onClick={() => proxyDialog.current?.showModal()}
              >
                <Icon name="settings" />
              </button>
            </div>
            <h1>
              <ShinyText
                text="Аккаунт Cloudflare"
                color="#c8cfd8"
                shineColor="#ffffff"
                speed={2.8}
                delay={1.4}
                shineWidth={42}
                softness={0.8}
                glow={0.22}
                direction="right"
                trigger="loop"
              />
            </h1>
            <p>Подключите Cloudflare, чтобы разместить ваш VPN на бесплатном тарифе.</p>
            <CloudArt />
          </div>
          <div className="action-row">
            <span className="tile"><Icon name="key" /></span>
            <div><h2>{oauthWaiting ? 'Ожидаем входа' : oauthLoggedIn ? 'Cloudflare подключён' : 'Войти или зарегистрироваться'}</h2>
              <p>{oauthLoggedIn && !oauthWaiting ? state?.accEmail : activeProfileId === 'default' ? 'Откроется ваш обычный браузер — быстрее всего войти через Google или GitHub, затем нажать «Allow».' : 'Откроется отдельный профиль браузера. Войдите в нужный аккаунт Cloudflare и нажмите «Allow». Если открылся обычный браузер, сначала смените аккаунт.'}</p>
            </div>
            {oauthWaiting ? <button className="primary" onClick={() => void handleReopenOAuth(activeProfileId !== 'default')}>Открыть снова <Icon name="external" /></button>
              : oauthLoggedIn ? <button className="primary" onClick={() => navigate(2)}>Далее <Icon name="arrow" /></button>
              : <button data-desktop="" className="primary" disabled={pending} onClick={() => void handleCfLogin(activeProfileId === 'default')}>Подключить Cloudflare <Icon name="arrow" /></button>}
          </div>
          <div className="action-row">
            <span className="tile"><Icon name="user" /></span>
            <div><h2>Нет аккаунта Cloudflare?</h2><p>Создайте его за 30 секунд в основном браузере (подойдёт вход через Google / GitHub или почта Proton Mail — <span className="mono">proton.me</span>).</p></div>
            <button data-desktop="" onClick={() => {
              void window.vpnApi.openExternal('https://dash.cloudflare.com/sign-up')
                .then((res) => {
                  if (!res.ok) setBanner({ type: 'err', text: res.error || 'Не удалось открыть страницу регистрации.' });
                })
                .catch((err) => {
                  const msg = err instanceof Error ? err.message : String(err);
                  setBanner({ type: 'err', text: `Не удалось открыть страницу регистрации: ${msg}` });
                });
            }}>Регистрация <Icon name="external" /></button>
          </div>
          {oauthWaiting && <div className="row-wrap inset"><button onClick={() => void handleReopenOAuth(true)}>Открыть в {browserName}</button><button onClick={() => void handleReopenOAuth(false)}>Обычный браузер</button><button className="danger" onClick={() => void handleCancelOAuth()}>Отменить вход</button></div>}
        </div>}
        {step === 1 && <details>
          <summary><Icon name="key" />Быстрый вход по Cloudflare API-токену (2 клика, без Wrangler)</summary>
          <div className="inside" data-desktop="">
            <p className="muted">
              Удобная альтернатива OAuth: нажмите кнопку ниже — откроется страница Cloudflare с уже выбранными правами. Создайте токен и вставьте сюда (можно вставлять целиком команду <span className="mono">curl ... Bearer</span> — токен извлечётся автоматически).
            </p>
            <div className="row-wrap">
              <button disabled={pending} onClick={() => void handleOpenCfTokenPage()}>
                Создать токен с нужными правами <Icon name="external" />
              </button>
            </div>
            <label className="field">Cloudflare API Token
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Вставьте Cloudflare API Token…"
                value={cfTokenInput}
                disabled={pending}
                onChange={(e) => setCfTokenInput(e.target.value)}
              />
            </label>
            <div className="row-wrap">
              <button
                className="primary"
                disabled={pending || !cfTokenInput.trim()}
                aria-busy={busy}
                onClick={() => void handleCfLoginWithToken()}
              >
                Подключить по API-токену <Icon name="arrow" />
              </button>
            </div>
          </div>
        </details>}
        {step === 1 && <details>
          <summary><Icon name="help" />Помощь со входом</summary>
          <div className="inside" data-desktop="">
            <p>Если основной браузер не открывает Cloudflare или проверка капчи не проходит, попробуйте изолированный {browserName} с прокси.</p>
            <p className="hint">Для регистрации без номера телефона подойдёт <strong>Proton Mail (proton.me)</strong> — одноразовые почты вроде temp-mail Cloudflare не подтверждает. Если при регистрации видите <em>«You are unable to sign up at this time»</em> (особенно после других попыток), просто смените сервер VPN или IP и попробуйте снова.</p>
            <div className="row-wrap">
              <button onClick={() => void openPage('https://dash.cloudflare.com/sign-up', true)}>Регистрация с прокси</button>
              <button onClick={() => void openPage('https://dash.cloudflare.com/login', true)}>Войти через прокси</button>
              {!oauthWaiting && <button disabled={pending} onClick={() => void handleCfLogin(false)}>OAuth через {browserName} с прокси</button>}
              {oauthLoggedIn && !oauthWaiting && <button disabled={pending} onClick={() => void handleCfLogin(true)}>Переподключить Cloudflare</button>}
            </div>
          </div>
        </details>}
        {step === 2 && <div className="card">
          <div className="wizard-card-top">
            <div className="eyebrow">Шаг 2 из 4</div>
            <button
              className={`ds-icon-btn wizard-proxy-btn ${status?.bootstrapRunning ? 'is-active' : ''}`}
              aria-label="Настройки браузера и прокси"
              title={status?.bootstrapRunning ? 'Настройки браузера и прокси (прокси включён)' : 'Настройки браузера и прокси'}
              onClick={() => proxyDialog.current?.showModal()}
            >
              <Icon name="settings" />
            </button>
          </div>
          <h1>Установка BPB</h1>
          <p>VPN Builder создаст проект Cloudflare Pages, хранилище KV и личные ключи, а затем установит BPB Worker.</p>
          {state?.projectName && <div className="kv-row">Проект <span className="mono">{state.projectName}</span></div>}
          {state?.mainDomain && <div className="alert ok">Домен Pages: {state.mainDomain}</div>}
          <div className="row-wrap">
            <button disabled={busy} onClick={() => navigate(1)}>← Назад</button>
            <button data-desktop="" onClick={() => void openPage('https://dash.cloudflare.com/', false)}>Панель Cloudflare <Icon name="external" /></button>
            <button data-desktop="" className={state?.mainDomain ? '' : 'primary'} disabled={busy} aria-busy={busy} onClick={() => void handleDeployBpb()}>{busy ? 'Установка…' : state?.mainDomain ? 'Установить заново' : 'Установить BPB'}</button>
            {state?.mainDomain && <button className="primary" disabled={busy} onClick={() => navigate(3)}>Далее к Gcore <Icon name="arrow" /></button>}
          </div>
        </div>}
        {step === 3 && <div className="card">
          <div className="wizard-card-top">
            <div className="eyebrow">Шаг 3 из 4</div>
            <button
              className={`ds-icon-btn wizard-proxy-btn ${status?.bootstrapRunning ? 'is-active' : ''}`}
              aria-label="Настройки браузера и прокси"
              title={status?.bootstrapRunning ? 'Настройки браузера и прокси (прокси включён)' : 'Настройки браузера и прокси'}
              onClick={() => proxyDialog.current?.showModal()}
            >
              <Icon name="settings" />
            </button>
          </div>
          <h1>Настройка Gcore CDN</h1>
          <p>Быстрый способ: войдите в Gcore (удобнее через Google/GitHub), активируйте бесплатный CDN («Сеть → CDN → Начните бесплатно») и вставьте API-токен — VPN Builder сам настроит HTTPS, WebSockets и заголовок Host.</p>
          <div className="row-wrap" data-desktop="">
            <button onClick={() => void openPage('https://portal.gcore.com/accounts/settings/api-tokens', true)}>Открыть API-токены Gcore <Icon name="external" /></button>
            <button onClick={() => void openPage('https://portal.gcore.com/cdn/resources', true)}>Открыть CDN в Gcore <Icon name="external" /></button>
          </div>
          {state?.mainDomain && (
            <div className="kv-row">
              <span>Источник: <span className="mono">{state.mainDomain}</span></span>
              <button className="sm copy-fixed-btn" onClick={() => void copy('origin-pages', state.mainDomain!)}>
                {copiedKey === 'origin-pages' ? 'Скопировано' : 'Копировать'}
              </button>
            </div>
          )}
          <label className="field">API-токен Gcore (для автонастройки — не сохраняется)
            <input type="password" autoComplete="off" spellCheck={false} placeholder="Вставьте API token из Gcore…" value={gcoreToken} disabled={busy} onChange={event => setGcoreToken(event.target.value)} />
          </label>
          <div className="row-wrap" data-desktop="">
            <button className="primary" disabled={busy || !gcoreToken.trim()} aria-busy={busy} onClick={() => void handleGcoreAutoSetup()}>
              {busy ? 'Настраиваем…' : 'Настроить Gcore автоматически'}
            </button>
          </div>
          <details>
            <summary><Icon name="help" />Или настроить вручную по скриншотам (6 шагов)</summary>
            <div className="inside">
              <p>Если не хотите создавать API-токен, настройте ресурс в портале вручную и скопируйте домен <span className="mono">*.gcorecdn.com</span> (при возврате в окно он подставится сам).</p>
              <Guide />
            </div>
          </details>
          <label className="field">Домен Gcore CDN<input type="text" placeholder="myname.gcorecdn.com" value={gcoreInput} disabled={busy} onChange={event => setGcoreInput(event.target.value)} /></label>
          <p>При сохранении VPN Builder обновит BPB Worker с новым доменом.</p>
          <div className="row-wrap"><button disabled={busy} onClick={() => navigate(2)}>← Назад</button>
            <button data-desktop="" className={gcoreInput.trim() ? 'primary' : ''} disabled={busy || !gcoreInput.trim()} aria-busy={busy} onClick={() => void handleGcoreSaveAndRedeploy()}>{busy ? 'Сохранение…' : 'Сохранить и завершить'}</button>
          </div>
        </div>}
        {step === 4 && (
          <>
            <header className="vpn-dashboard-heading">
              <div className="vpn-heading-brand">
                <div className="vpn-heading-logo">
                  <ElectricLogo
                    src={VPN_LOGO_SVG}
                    color="#dbeafe"
                    glowColor="#3b82f6"
                    theme={resolvedTheme}
                    scale={0.54}
                    strands={4}
                    thickness={1.5}
                    bend={0.55}
                    crackle={1.4}
                    arcs={1}
                    speed={2.4}
                    interactive
                  />
                </div>
                <div className="vpn-heading-identity">
                  <h1>
                    <ShinyText
                      text="Мой VPN"
                      color="#cbd5e1"
                      shineColor="#ffffff"
                      speed={2.6}
                      delay={1.6}
                      shineWidth={46}
                      softness={0.82}
                      glow={0.32}
                      direction="right"
                      trigger="loop"
                    />
                  </h1>
                  <div className="vpn-heading-meta">
                    {activeProfileLabel && <span className="vpn-heading-email">{activeProfileLabel}</span>}
                    <span
                      className={`status-chip ${
                        status?.reconnecting || status?.proxyProtectionActive
                          ? 'status-chip-warn'
                          : status?.myVpnRunning
                            ? 'status-chip-ok'
                            : 'status-chip-idle'
                      }`}
                    >
                      <span className={`status-chip-dot ${status?.myVpnRunning || status?.reconnecting ? 'status-dot-pulse' : ''}`} />
                      {status?.reconnecting
                        ? 'Переподключение'
                        : status?.proxyProtectionActive
                          ? 'Прокси удерживается'
                          : status?.myVpnRunning && status?.tunActive
                            ? 'TUN активен'
                            : status?.myVpnRunning
                              ? 'Подключён'
                              : 'Отключён'}
                    </span>
                  </div>
                </div>
              </div>
              <div className="vpn-heading-actions">
                <button
                  className="ds-btn ds-btn-ghost"
                  disabled={busy}
                  onClick={() => navigate(state?.mainDomain ? 3 : oauthLoggedIn ? 2 : 1)}
                >
                  <Wand2 size={14} />
                  К мастеру
                </button>
                <button
                  className={`ds-btn ${finalTab === 'all' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => setFinalTab(finalTab === 'all' ? 'main' : 'all')}
                >
                  <Layers size={14} />
                  Общий VPN
                </button>
                <button
                  className="ds-btn"
                  disabled={busy}
                  aria-pressed={finalTab === 'connections'}
                  onClick={() => setFinalTab(finalTab === 'connections' ? 'main' : 'connections')}
                >
                  {finalTab === 'connections' ? <ArrowLeft size={14} /> : <Activity size={14} />}
                  {finalTab === 'connections' ? 'К подключению' : 'Соединения'}
                </button>
                <button
                  className={`ds-btn ${finalTab === 'settings' ? 'ds-btn-primary' : ''}`}
                  disabled={busy}
                  onClick={() => {
                    setSiteToEdit('');
                    setFinalTab(finalTab === 'settings' ? 'main' : 'settings');
                  }}
                >
                  {finalTab === 'settings' ? <ArrowLeft size={14} /> : <SlidersHorizontal size={14} />}
                  {finalTab === 'settings' ? 'К подключению' : 'Настройки и IP'}
                </button>
              </div>
            </header>
            {finalTab === 'main' ? (
              <motion.div
                key="final-main"
                className="stage"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={MOTION_TAB}
              >
                <div className="vpn-overview" data-desktop="">
                  <VpnConnection ready={vpnReady} noNodes={noNodes} status={status} busy={busy}
                    toggling={busy && action === 'vpn'}
                    connectionMode={state?.connectionMode || 'proxy'}
                    elevated={isElevated}
                    nodes={state?.nodes || []}
                    selectedNodeTag={state?.selectedNodeTag || 'auto'}
                    publicIp={publicIp}
                    checkingPublicIp={checkingPublicIp}
                    onCheckPublicIp={() => void handleCheckPublicIp()}
                    onSelectNode={(tag) => void handleSelectNode(tag)}
                    onChangeMode={(mode) => void handleSecuritySetting({ connectionMode: mode })}
                    onRelaunchElevated={() => void handleRelaunchElevated()}
                    onToggle={() => void handleToggleMyVpn()} />
                  <VpnSubscription key={subUrl} url={subUrl} qr={subscriptionQr?.url === subUrl ? subscriptionQr.data : null}
                    title={state?.subscriptionTitle || state?.projectName} busy={busy} onPublish={(title) => {
                      void (async () => {
                        setBusy(true);
                        try {
                          setState(await window.vpnApi.updateState({ subscriptionTitle: title }));
                          const result = await deploy();
                          if (!result.ok) throw new Error(result.error);
                          toast.success('Подписка проверена и опубликована. Ссылка сохранена.');
                        } catch (error) { toast.error(String(error)); }
                        finally { setBusy(false); }
                      })();
                    }}
                    copied={copiedKey === 'sub'} onCopy={() => void copy('sub', subUrl)} />
                  {status && <VpnRules status={status} busy={busy} onRetry={() => void retryRules()} />}
                  <VpnDiagnostics ready={vpnReady} busy={busy} checking={busy && action === 'diagnose'}
                    report={directChecks} proxy={proxyCheck} proxyRunning={Boolean(status?.myVpnRunning && !status.reconnecting)}
                    onCheck={() => void handleRunDiagnostics(true)} />
                </div>
                <div className="grid-2" data-desktop="">
                  <VpnLeakTest
                    proxyRunning={Boolean(status?.myVpnRunning && !status.reconnecting)}
                    busy={busy}
                    checking={checkingLeak}
                    report={leakReport}
                    onRun={() => void handleRunLeakTest()}
                  />
                  <VpnSpeedTest
                    proxyRunning={Boolean(status?.myVpnRunning && !status.reconnecting)}
                    running={speedRunning}
                    sizeMb={speedSizeMb}
                    direction={speedDirection}
                    result={speedResult}
                    onSizeChange={setSpeedSizeMb}
                    onDirectionChange={setSpeedDirection}
                    onStart={() => void handleRunSpeedTest()}
                    onCancel={() => void handleCancelSpeedTest()}
                  />
                </div>
                <details open={tgDetailsOpen} onToggle={(e) => setTgDetailsOpen(e.currentTarget.open)}>
                  <summary>Прокси для Telegram (SOCKS5){status?.tgProxyRunning ? ' · включён' : ''}</summary>
                  <div className="inside" data-desktop="">
                  <p className="muted">
                    Направляет через VPN только трафик Telegram. Системный прокси для этого включать не нужно.
                  </p>
                  <label className="row" style={{ gap: 8, cursor: 'pointer', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={tgLan}
                      disabled={busy || status?.tgProxyRunning}
                      onChange={(e) => setTgLan(e.target.checked)}
                    />
                    <span>
                      Разрешить доступ по Wi-Fi / LAN для телефона дома{' '}
                      {status?.tgProxyLanIp ? <span className="mono">({status.tgProxyLanIp})</span> : null}
                    </span>
                  </label>
                  <div className="row-wrap">
                    <button
                      className={status?.tgProxyRunning ? 'danger' : ''} aria-busy={busy && action === 'telegram'}
                      disabled={busy || ((!vpnReady || noNodes) && !status?.tgProxyRunning)}
                      onClick={() => void handleToggleTgProxy()}
                    >
                      {status?.tgProxyRunning ? 'Остановить Telegram SOCKS5' : 'Запустить Telegram SOCKS5'}
                    </button>
                    <button
                      className="secondary"
                      disabled={!status?.tgProxyRunning}
                      onClick={() => void handleOpenTgExternal()}
                    >
                      Подключить в Telegram
                    </button>
                    <button className="sm" onClick={() => void copy('tgsocks', tgSocksLink)}>
                      {copiedKey === 'tgsocks' ? 'Скопировано' : 'Копировать ссылку'}
                    </button>
                  </div>
                  <details><summary>Параметры SOCKS5</summary>
                    <div className="inside mono">{tgHost}:{tgPort} | {state?.tgProxyUser || '—'} / {state?.tgProxyPass || '—'}</div>
                  </details>
                  <AnimatePresence initial={false}>
                  {status?.tgProxyRunning && tgLan && (
                    <motion.div
                      key="tg-qr-block"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={MOTION_DISCLOSURE}
                      style={{ overflow: 'hidden' }}
                    >
                    {status.tgProxyLanIp && tgQrDataUrl ? (
                      <div className="row" style={{ alignItems: 'center', gap: 14 }}>
                        <div className="qr-wrap">
                          <img src={tgQrDataUrl} alt="QR код Telegram SOCKS5" width={130} height={130} />
                        </div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          Отсканируйте камерой телефона в той же Wi-Fi сети — откроется Telegram с готовым прокси.
                        </div>
                      </div>
                    ) : !status.tgProxyLanIp ? (
                      <div className="alert warn">
                        Локальный IPv4-адрес сети (LAN) не обнаружен — QR-код для телефона скрыт, чтобы не ссылаться на 127.0.0.1. Проверьте подключение к Wi-Fi или локальной сети.
                      </div>
                    ) : null}
                    </motion.div>
                  )}
                  </AnimatePresence>
                  </div>
                </details>
              </motion.div>
            ) : finalTab === 'connections' ? (
              <Connections key={status?.sessionId} status={status} onEdit={host => {
                setSiteToEdit(host);
                setFinalTab('settings');
              }} />
            ) : finalTab === 'all' ? (
              <AllVpnTab
                profiles={detailedProfiles}
                loading={loadingDetailedProfiles}
                status={status}
                busy={busy}
                copiedKey={copiedKey}
                onRefresh={() => void refreshDetailedProfiles()}
                onStartCombined={() => void handleStartCombinedVpn()}
                onStopVpn={() => void handleToggleMyVpn()}
                onCopyCombinedSub={() => void handleCopyCombinedSub()}
                onSwitchProfile={(id) => void changeProfile(id)}
                onAddProfile={() => void changeProfile()}
                onCopyText={(key, val) => void copy(key, val)}
              />
            ) : (
              <motion.div
                key="final-settings"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={MOTION_TAB}
              >
              <VpnSettings
                initialSection={siteToEdit ? 'routing' : 'nodes'}
                siteToEdit={siteToEdit}
                state={state}
                status={status}
                panelUrl={panelUrl}
                oauthLoggedIn={oauthLoggedIn}
                busy={busy}
                action={action}
                stateLocked={stateLocked}
                noNodes={noNodes}
                nodeTests={nodeTests}
                copiedKey={copiedKey}
                newIp={newIp}
                ipError={ipError}
                newIpName={newIpName}
                confirmRotate={confirmRotate}
                portablePass={portablePass}
                updateInfo={hiddenUpdate && hiddenUpdate === updateInfo?.latestVersion ? null : updateInfo}
                updateMessage={updateMessage}
                onHideUpdate={hideUpdate}
                checkingUpdate={checkingUpdate}
                scanCustomIps={scanCustomIps}
                scanningIps={scanningIps}
                scanResults={scanResults}
                selectedScanIps={selectedScanIps}
                scanSkipped={scanSkipped}
                directAppsText={directAppsText}
                chainProxyDraft={chainProxyDraft}
                configPreview={configPreview}
                loadingConfigPreview={loadingConfigPreview}
                downloadingUpdate={downloadingUpdate}
                upgradingBpb={upgradingBpb}
                elevated={isElevated}
                onCopy={(key, val) => void copy(key, val)}
                onUpdateStateField={(patch) => {
                  void window.vpnApi
                    .updateState(patch)
                    .then((next) => {
                      setState(next);
                      toast.success('Настройка сохранена');
                    })
                    .catch((error) => {
                      setBanner({ type: 'err', text: String(error) });
                    });
                }}
                onSecuritySetting={(patch) => void handleSecuritySetting(patch)}
                onSetChainProxyDraft={setChainProxyDraft}
                onLoadConfigPreview={() => void handleLoadConfigPreview()}
                onSetConfirmRotate={setConfirmRotate}
                onRotateKeys={() => void handleRotateKeys()}
                onSetPortablePass={setPortablePass}
                onExportPortable={() => void handleExportPortable()}
                onImportPortable={() => void handleImportPortable()}
                onBackup={() => void handleBackup()}
                onRestore={() => void handleRestore()}
                onCheckUpdates={() => void handleCheckUpdates()}
                onDownloadUpdate={() => void handleDownloadUpdate()}
                onUpgradeBpb={() => void handleUpgradeBpb()}
                onExportDiagnostics={() => void handleExportDiagnostics()}
                onPickDirectApp={() => void handlePickDirectApp()}
                onRelaunchElevated={() => void handleRelaunchElevated()}
                onSetDirectAppsText={setDirectAppsText}
                onRunNodePing={() => void handleRunDiagnostics(false)}
                onRedeployWithIps={() => void handleRedeployWithIps()}
                onLoadAllCountries={() => void handleLoadAllCountries()}
                onSetNewIp={(val) => {
                  setNewIp(val);
                  setIpError(false);
                }}
                onSetNewIpName={setNewIpName}
                onAddIp={() => void handleAddIp()}
                onRemoveIp={(index) => void handleRemoveIp(index)}
                onSetScanCustomIps={setScanCustomIps}
                onScanCleanIps={() => void handleScanCleanIps()}
                onApplyScannedNodes={(items) => void applyScannedNodes(items)}
                onToggleScanIp={(ip, checked) => {
                  setSelectedScanIps((prev) => {
                    const next = new Set(prev);
                    if (checked) next.add(ip);
                    else next.delete(ip);
                    return next;
                  });
                }}
              />
              </motion.div>
            )}
          </>
        )}

        </motion.section>
        <ConsoleDrawer logs={logs} />
        <footer className="app-footer-bar">
          <button
            className="ds-btn ds-btn-ghost"
            disabled={pending || proxyPending || !state}
            onClick={() => profileDialog.current?.showModal()}
          >
            Мои VPN
          </button>
        </footer>
        </>}
      </main>
      <Toaster
        theme={resolvedTheme}
        position="bottom-right"
        toastOptions={{
          style:
            resolvedTheme === 'light'
              ? {
                  background: '#ffffff',
                  border: '1px solid rgba(15, 23, 42, 0.14)',
                  color: '#0f172a',
                  borderRadius: '8px',
                }
              : {
                  background: '#111114',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  color: '#f4f4f5',
                  borderRadius: '8px',
                },
        }}
      />
    </div>
    </MotionConfig>
  );
}
