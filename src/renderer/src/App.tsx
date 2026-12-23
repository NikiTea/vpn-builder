import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import gcoreStartFreeImg from './assets/guides/gcore-start-free.jpg';
import gcoreCreateResourceImg from './assets/guides/gcore-create-resource.png';
import gcoreCreatedImg from './assets/guides/gcore-created.jpg';
import gcoreMenuWebsocketsImg from './assets/guides/gcore-menu-websockets.png';
import gcoreWebsocketsOnImg from './assets/guides/gcore-websockets-on.png';
import gcoreWaapDisableImg from './assets/guides/gcore-waap-disable.png';
import { VpnConnection, VpnDiagnostics, VpnLeakTest, VpnSpeedTest, VpnSubscription } from './MyVpn';
import { checkDirectVpn, type DirectVpnChecks, type ProxyCheck } from './vpnDiagnostics';
import type {
  AppLogEvent,
  BuilderState,
  GcoreNodeTestResult,
  LeakTestReport,
  ProxyStatus,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
  TrafficStats,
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
    <dialog ref={dialog} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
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
  const [finalTab, setFinalTab] = useState<'main' | 'settings'>('main');
  const [status, setStatus] = useState<ProxyStatus | null>(null);
  const [state, setState] = useState<BuilderState | null>(null);
  const [initializing, setInitializing] = useState(Boolean(window.vpnApi));
  const [oauthLoggedIn, setOauthLoggedIn] = useState(false);
  const [browserName, setBrowserName] = useState('Chrome/Edge');
  const [logs, setLogs] = useState<AppLogEvent[]>([]);

  // Form & action states
  const [busy, setBusy] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'warn' | 'ok' | 'err'; text: string } | null>(null);
  const [gcoreInput, setGcoreInput] = useState('');
  const [gcoreToken, setGcoreToken] = useState('');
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
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [traffic, setTraffic] = useState<TrafficStats | null>(null);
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
  const [directDomainsText, setDirectDomainsText] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimer = React.useRef<number | undefined>(undefined);
  const [action, setAction] = useState('');
  const [proxyPending, setProxyPending] = useState(false);
  const proxyDialog = React.useRef<HTMLDialogElement>(null);
  const prevMyVpnRunningRef = React.useRef(false);
  const navigate = (next: WizardStep) => {
    setBanner(null);
    setStep(next);
  };
  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  useEffect(() => { gcoreInputRef.current = gcoreInput; }, [gcoreInput]);
  useEffect(() => {
    setPortablePass('');
    setGcoreToken('');
    setConfirmRotate(false);
  }, [step, finalTab]);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const vpnReady = isVpnReady(state);
  const subUrl = vpnReady && state ? `https://${state.gcoreDomain}/${state.securePath}/gcore` : '';
  const nodeTests = useMemo(() => Object.fromEntries(directChecks?.nodes?.map(node => [node.ip, node]) ?? []), [directChecks]);

  useEffect(() => {
    connectionRevision.current += 1;
    setProxyCheck(null);
  }, [status?.myVpnRunning, status?.myVpnPort, status?.reconnecting]);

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
    setLogs((prev) => [
      ...prev.slice(-150),
      {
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
      setLogs((prev) => [...prev.slice(-150), ev]);
    });
    const unsubProxy = window.vpnApi.onProxyStatus((s) => {
      if (prevMyVpnRunningRef.current && !s.myVpnRunning && s.lastError) {
        setBanner({ type: 'err', text: s.lastError });
      }
      prevMyVpnRunningRef.current = s.myVpnRunning;
      setStatus(s);
    });
    const unsubUpdate = window.vpnApi.onUpdateAvailable?.((info) => {
      if (info?.updateAvailable) {
        setUpdateInfo(info);
        setUpdateDismissed(false);
      }
    });
    const unsubTraffic = window.vpnApi.onTraffic?.((stats) => {
      setTraffic(stats);
    });

    (async () => {
      const init = await window.vpnApi.init();
      if (cancelled) return;
      setProfiles(init.profiles || []);
      setActiveProfileId(init.activeProfileId || 'default');
      prevMyVpnRunningRef.current = Boolean(init.status.myVpnRunning);
      setStatus(init.status);
      if (init.status.lastError) setBanner({ type: 'err', text: init.status.lastError });
      setState(init.state);
      setOauthLoggedIn(init.oauthLoggedIn);
      setBrowserName(init.browserName);
      setGcoreInput(init.state.pendingGcoreDomain || init.state.gcoreDomain || '');
      setTgLan(Boolean(init.state.tgProxyLan));
      setDirectDomainsText((init.state.directDomains || []).join('\n'));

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
      unsubTraffic?.();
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
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const openPage = async (url: string, useProxy = true) => {
    try {
      const res = await window.vpnApi.openUrl(url, useProxy);
      if (!res.ok && res.error) {
        setBanner({ type: 'warn', text: res.error });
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

  const handleSecuritySetting = async (patch: {
    dnsUpstream?: 'cloudflare' | 'quad9' | 'adguard';
    strictTls13?: boolean;
    utlsFingerprint?: 'chrome' | 'firefox' | 'safari' | 'randomized';
    tlsFragment?: 'off' | 'fragment' | 'record';
    adBlock?: boolean;
    splitMode?: 'all' | 'foreign';
    directDomains?: string[];
    connectionMode?: 'proxy' | 'tun';
  }) => {
    setBusy(true);
    try {
      const updated = await window.vpnApi.updateSecuritySettings(patch);
      setState(updated);
      if (status?.myVpnRunning || status?.tgProxyRunning) {
        setBanner({ type: 'info', text: 'Настройки шифрования сохранены. Перезапустите VPN / Telegram-прокси для применения.' });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleRotateKeys = async () => {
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
      setBusy(false);
    }
  };

  const handleExportPortable = async () => {
    if (portablePass.length < 8) {
      setBanner({ type: 'warn', text: 'Введите пароль длиной не менее 8 символов.' });
      return;
    }
    setBusy(true);
    try {
      const res = await window.vpnApi.exportPortableBackup(portablePass);
      if (res.canceled) return;
      if (res.ok) {
        setPortablePass('');
        setBanner({ type: 'ok', text: 'Портативная зашифрованная копия (.vpnbak) сохранена.' });
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка экспорта .vpnbak' });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleImportPortable = async () => {
    if (portablePass.length < 8) {
      setBanner({ type: 'warn', text: 'Введите пароль длиной не менее 8 символов.' });
      return;
    }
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
      setPortablePass('');
      setConfirmRotate(false);
      setBanner({ type: 'ok', text: 'Портативная копия импортирована. Проверьте Cloudflare OAuth отдельно.' });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleBackup = async () => {
    setBusy(true);
    try {
      const r = await window.vpnApi.backupState();
      if (!r.canceled) {
        setBanner(r.ok ? { type: 'ok', text: 'Резервная копия сохранена.' } : { type: 'err', text: r.error || 'Ошибка резервного копирования' });
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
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
      setConfirmRotate(false);
      setBanner({ type: 'ok', text: 'Конфигурация восстановлена. Проверьте Cloudflare OAuth отдельно.' });
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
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
      setBusy(false);
    }
  };

  const handleGcoreAutoSetup = async () => {
    const token = gcoreToken.trim();
    if (!token) {
      setBanner({ type: 'err', text: 'Вставьте API-токен Gcore.' });
      return;
    }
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
      setBusy(false);
    }
  };

  const handleGcoreSaveAndRedeploy = async () => {
    const clean = normalizePublicDomain(gcoreInput);
    if (!clean) {
      setBanner({ type: 'err', text: 'Введите корректный публичный домен Gcore, например: myname.gcorecdn.com' });
      return;
    }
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
    }
  };

  const handleRemoveIp = async (index: number) => {
    if (busy || !state || state.nodes.length <= 1) return;
    await saveNodes(state.nodes.filter((_, i) => i !== index));
  };

  const handleRedeployWithIps = async () => {
    setAction('update');
    setBusy(true);
    setBanner({ type: 'info', text: 'Обновляем воркер со свежим списком IP...' });
    try {
      const res = await deploy();
      if (res.ok) {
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

  const handleToggleMyVpn = async () => {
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
        if (!res.ok) {
          setBanner({ type: 'err', text: res.error || 'Не удалось запустить VPN' });
        }
      }
    } catch (error) {
      setBanner({ type: 'err', text: String(error) });
    } finally {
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
      setAction('');
      setBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdate(true);
    try {
      const info = await window.vpnApi.checkUpdates();
      setUpdateInfo(info);
      setUpdateDismissed(false);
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
    <div className="app-shell" onClickCapture={event => {
      const button = (event.target as Element).closest('button');
      if (!window.vpnApi && button?.closest('[data-desktop]')) {
        event.stopPropagation();
        desktopOnly();
      }
    }}>
      <header className="topbar">
        <div className="brand">
          <svg width="32" height="36" viewBox="0 0 32 36" fill="none" aria-hidden="true">
            <path d="M16 1 30 6v11q0 11-14 18Q2 28 2 17V6Z" fill="#739fff"/>
            <path d="m8 11 8 13 8-13" stroke="#101a30" strokeWidth="4" strokeLinejoin="round"/>
          </svg>
          VPN Builder
        </div>
        <div className="row">
          {step !== 4 && <span className={`badge ${status?.bootstrapRunning ? 'ok' : ''}`}><span className="dot" />
            {status?.bootstrapRunning ? 'Прокси включён' : 'Прокси выключен'}
          </span>}
          <button className="sm" disabled={pending || proxyPending || !state} onClick={() => profileDialog.current?.showModal()}>Мои VPN</button>
          {step !== 4 && <button className="square" aria-label="Настройки браузера и прокси" title="Настройки браузера и прокси" onClick={() => proxyDialog.current?.showModal()}><Icon name="settings" /></button>}
        </div>
      </header>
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
              <span>{item.id !== step && completed[item.id] ? <Icon name="check" /> : item.id}</span>{item.title}
            </button>
          </React.Fragment>)}
        </nav>}
        {updateInfo?.updateAvailable && !updateDismissed && (
          <div role="status" className={`update-banner ${updateInfo.severity}`}>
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
              <button className="sm" aria-label="Скрыть уведомление об обновлении" onClick={() => setUpdateDismissed(true)}>×</button>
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
            <div className="row-wrap">
              {updateInfo.releaseUrl && (
                <button
                  className="sm primary"
                  onClick={() => {
                    void window.vpnApi.openExternal(updateInfo.releaseUrl!).catch(() => {});
                  }}
                >
                  Открыть релиз <Icon name="external" />
                </button>
              )}
            </div>
          </div>
        )}
        {banner && <div role="status" className={`alert ${banner.type}`}>{pending && <span className="spinner"/>}{banner.text}</div>}
        <section key={step} className="stage">
        {step === 1 && <div className="panel">
          <div className="hero">
            <div className="eyebrow">Шаг 1 из 4</div>
            <h1>Аккаунт Cloudflare</h1>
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
            <div><h2>Нет аккаунта Cloudflare?</h2><p>Создайте его за 30 секунд в основном браузере (подходит вход через Google / GitHub).</p></div>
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
          <summary><Icon name="help" />Помощь со входом</summary>
          <div className="inside" data-desktop="">
            <p>Если основной браузер не открывает Cloudflare или проверка капчи не проходит, попробуйте изолированный {browserName} с прокси.</p>
            <div className="row-wrap">
              <button onClick={() => void openPage('https://dash.cloudflare.com/sign-up', true)}>Регистрация с прокси</button>
              <button onClick={() => void openPage('https://dash.cloudflare.com/login', true)}>Войти через прокси</button>
              {!oauthWaiting && <button disabled={pending} onClick={() => void handleCfLogin(false)}>OAuth через {browserName} с прокси</button>}
              {oauthLoggedIn && !oauthWaiting && <button disabled={pending} onClick={() => void handleCfLogin(true)}>Переподключить Cloudflare</button>}
            </div>
          </div>
        </details>}
        {step === 2 && <div className="card">
          <div className="eyebrow">Шаг 2 из 4</div>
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
          <div className="eyebrow">Шаг 3 из 4</div>
          <h1>Настройка Gcore CDN</h1>
          <p>Быстрый способ: войдите в Gcore (удобнее через Google/GitHub), активируйте бесплатный CDN («Сеть → CDN → Начните бесплатно») и вставьте API-токен — VPN Builder сам настроит HTTPS, WebSockets и заголовок Host.</p>
          <div className="row-wrap" data-desktop="">
            <button onClick={() => void openPage('https://portal.gcore.com/accounts/profile/api-tokens', true)}>Открыть API-токены Gcore <Icon name="external" /></button>
            <button onClick={() => void openPage('https://portal.gcore.com/cdn/resources', true)}>Открыть CDN в Gcore <Icon name="external" /></button>
            {state?.mainDomain && <button onClick={() => void copy('origin-pages', state.mainDomain!)}>{copiedKey === 'origin-pages' ? 'Скопировано' : `Копировать источник: ${state.mainDomain}`}</button>}
          </div>
          <label className="field">API-токен Gcore (для автонастройки — не сохраняется)
            <input type="password" placeholder="Вставьте API token из Gcore…" value={gcoreToken} disabled={busy} onChange={event => setGcoreToken(event.target.value)} />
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
              <div>
                <h1>Мой VPN</h1>
                {activeProfileLabel && <p className="muted">{activeProfileLabel}</p>}
              </div>
              <div className="row-wrap">
                <button disabled={busy} onClick={() => navigate(state?.mainDomain ? 3 : oauthLoggedIn ? 2 : 1)}>К мастеру</button>
                <button disabled={busy} onClick={() => setFinalTab(finalTab === 'main' ? 'settings' : 'main')}>
                  {finalTab === 'main' ? 'Настройки и IP' : 'К подключению'}
                </button>
              </div>
            </header>
            {finalTab === 'main' ? (
              <>
                <div className="vpn-overview" data-desktop="">
                  <VpnConnection ready={vpnReady} noNodes={noNodes} status={status} busy={busy}
                    toggling={busy && action === 'vpn'} traffic={traffic} onToggle={() => void handleToggleMyVpn()} />
                  <VpnSubscription url={subUrl} qr={subscriptionQr?.url === subUrl ? subscriptionQr.data : null}
                    copied={copiedKey === 'sub'} onCopy={() => void copy('sub', subUrl)} />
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
                <details open={status?.tgProxyRunning || undefined}>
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
                  {status?.tgProxyRunning && tgLan && (
                    status.tgProxyLanIp && tgQrDataUrl ? (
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
                    ) : null
                  )}
                  </div>
                </details>
              </>
            ) : (
              <div className="grid-2" data-desktop="">
                <details className="access">
                  <summary>Данные и доступы</summary><div className="inside">
                  {state && (
                    <>
                      {[
                        ['Панель BPB', panelUrl],
                        ['Логин панели', state.accEmail || '—'],
                        ['VLESS UUID', state.vlUUID],
                        ['Trojan пароль', state.trPass],
                        ['Pages домен', state.mainDomain || '—'],
                        ['Gcore домен', state.gcoreDomain || '—'],
                        ['Secure Path', state.securePath],
                      ].map(([label, val]) => (
                        <div key={label} className="kv-row">
                          <div>
                            <div className="muted" style={{ fontSize: 11 }}>{label}</div>
                            <div className="mono">{val || '—'}</div>
                          </div>
                          <button className="sm" disabled={!val || val === '—'} onClick={() => void copy(label, val)}>
                            {copiedKey === label ? 'Скопировано' : 'Копировать'}
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </div></details>

                <div className="card">
                  <details><summary>Безопасность</summary><div className="inside">
                  <label className="row"><input type="checkbox" checked={state?.autoReconnect !== false} disabled={busy || !!status?.myVpnRunning || !!status?.systemProxyEnabled || !!status?.reconnecting || !!status?.proxyProtectionActive} onChange={async e => { try { setState(await window.vpnApi.updateState({ autoReconnect: e.target.checked })); } catch (error) { setBanner({ type: 'err', text: String(error) }); } }} /> Автопереподключение при падении процесса</label>
                  <label className="row"><input type="checkbox" checked={!!state?.protectSystemProxy} disabled={busy || !!status?.myVpnRunning || !!status?.systemProxyEnabled || !!status?.reconnecting || !!status?.proxyProtectionActive} onChange={async e => { try { setState(await window.vpnApi.updateState({ protectSystemProxy: e.target.checked })); } catch (error) { setBanner({ type: 'err', text: String(error) }); } }} /> Не отключать системный прокси при сбое</label>
                  <p className="muted">Ограниченная защита: не является системным Kill Switch. Прямые соединения и DNS могут обходить прокси.</p>
                  </div></details>
                  <details><summary>Защита и шифрование</summary><div className="inside">
                    <label className="field">
                      <span>DoH DNS</span>
                      <select
                        aria-label="DoH DNS"
                        value={state?.dnsUpstream || 'cloudflare'}
                        disabled={busy}
                        onChange={e => void handleSecuritySetting({ dnsUpstream: e.target.value as 'cloudflare' | 'quad9' | 'adguard' })}
                      >
                        <option value="cloudflare">Cloudflare (1.1.1.1)</option>
                        <option value="quad9">Quad9 (9.9.9.9)</option>
                        <option value="adguard">AdGuard (94.140.14.14 — с фильтрацией)</option>
                      </select>
                    </label>
                    <label className="row" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={state?.strictTls13 !== false}
                        disabled={busy}
                        onChange={e => void handleSecuritySetting({ strictTls13: e.target.checked })}
                      />
                      Строгий TLS 1.3
                    </label>
                    <label className="field">
                      <span>Отпечаток uTLS</span>
                      <select
                        aria-label="Отпечаток uTLS"
                        value={state?.utlsFingerprint || 'chrome'}
                        disabled={busy}
                        onChange={e => void handleSecuritySetting({ utlsFingerprint: e.target.value as 'chrome' | 'firefox' | 'safari' | 'randomized' })}
                      >
                        <option value="chrome">Chrome</option>
                        <option value="firefox">Firefox</option>
                        <option value="safari">Safari</option>
                        <option value="randomized">Random</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Обход DPI (TLS Fragment)</span>
                      <select
                        aria-label="TLS Fragment"
                        value={state?.tlsFragment || 'off'}
                        disabled={busy}
                        onChange={e => void handleSecuritySetting({ tlsFragment: e.target.value as 'off' | 'fragment' | 'record' })}
                      >
                        <option value="off">Выключен</option>
                        <option value="record">Record Fragment (рекомендуется)</option>
                        <option value="fragment">TCP Fragment (при жёстком DPI)</option>
                      </select>
                    </label>
                    <label className="row" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(state?.adBlock)}
                        disabled={busy}
                        onChange={e => void handleSecuritySetting({ adBlock: e.target.checked })}
                      />
                      Блокировать рекламу и трекеры (rule_set)
                    </label>
                    <hr />
                    {!confirmRotate ? (
                      <div className="row-wrap">
                        <button className="danger sm" disabled={stateLocked} onClick={() => setConfirmRotate(true)}>
                          Ротировать ключи
                        </button>
                      </div>
                    ) : (
                      <div className="alert warn" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                        <span>Новые UUID, пароль Trojan, путь подписки и учётные данные Telegram SOCKS5 потребуют передеплоя BPB Worker и обновления подписки на всех устройствах.</span>
                        <div className="row-wrap">
                          <button className="danger sm" disabled={stateLocked} onClick={() => void handleRotateKeys()}>
                            Подтвердить ротацию
                          </button>
                          <button className="sm" disabled={busy} onClick={() => setConfirmRotate(false)}>
                            Отмена
                          </button>
                        </div>
                      </div>
                    )}
                    <hr />
                    <label className="field">
                      <span>Портативная копия (.vpnbak)</span>
                      <input
                        type="password"
                        autoComplete="new-password"
                        aria-label="Пароль для портативной копии"
                        placeholder="Пароль шифрования (мин. 8 символов)"
                        value={portablePass}
                        disabled={busy}
                        onChange={e => setPortablePass(e.target.value)}
                      />
                    </label>
                    <div className="row-wrap">
                      <button className="sm" disabled={busy || portablePass.length < 8} onClick={() => void handleExportPortable()}>
                        Экспорт .vpnbak
                      </button>
                      <button
                        className="sm"
                        disabled={stateLocked || portablePass.length < 8}
                        onClick={() => void handleImportPortable()}
                      >
                        Импорт .vpnbak
                      </button>
                    </div>
                    <p className="muted" style={{ fontSize: 12 }}>
                      Бесплатный режим скрывает трафик от провайдера и DPI, предотвращает утечки DNS (DoH через туннель) и шифрует локальные секреты. При этом Gcore CDN и Cloudflare терминируют TLS на своей стороне и технически видят метаданные подключений.
                    </p>
                  </div></details>
                  <details><summary>Маршрутизация (Split Tunneling)</summary><div className="inside">
                    <label className="field">
                      <span>Режим подключения</span>
                      <select
                        aria-label="Режим подключения"
                        value={state?.connectionMode || 'proxy'}
                        disabled={stateLocked}
                        onChange={e => void handleSecuritySetting({ connectionMode: e.target.value as 'proxy' | 'tun' })}
                      >
                        <option value="proxy">Системный прокси (без прав администратора)</option>
                        <option value="tun">TUN + Kill Switch (весь трафик ОС, нужны права администратора)</option>
                      </select>
                    </label>
                    {state?.connectionMode === 'tun' && (
                      <p className="warn" style={{ fontSize: 12 }}>
                        Режим TUN использует strict_route (Kill Switch) и требует запуска приложения от имени администратора. Системный прокси ОС в этом режиме не включается.
                      </p>
                    )}
                    <label className="field">
                      <span>Режим маршрутизации</span>
                      <select
                        aria-label="Режим маршрутизации"
                        value={state?.splitMode || 'all'}
                        disabled={busy}
                        onChange={e => void handleSecuritySetting({ splitMode: e.target.value as 'all' | 'foreign' })}
                      >
                        <option value="all">Весь трафик через VPN</option>
                        <option value="foreign">Только зарубежный (.ru, банки, Госуслуги — напрямую)</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Свои домены-исключения (напрямую, до 200)</span>
                      <textarea
                        aria-label="Домены-исключения"
                        placeholder="example.ru&#10;mybank.com"
                        value={directDomainsText}
                        disabled={busy}
                        onChange={e => setDirectDomainsText(e.target.value)}
                      />
                    </label>
                    <div className="row-wrap">
                      <button
                        className="sm"
                        disabled={busy}
                        onClick={async () => {
                          const list = directDomainsText
                            .split(/[\s,;]+/)
                            .map((s) => s.trim())
                            .filter(Boolean);
                          await handleSecuritySetting({ directDomains: list });
                        }}
                      >
                        Сохранить исключения
                      </button>
                    </div>
                  </div></details>
                  <details><summary>Приложение и обновления</summary><div className="inside">
                    <label className="row" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={state?.minimizeToTray !== false}
                        disabled={busy}
                        onChange={async e => {
                          try {
                            setState(await window.vpnApi.updateState({ minimizeToTray: e.target.checked }));
                          } catch (error) {
                            setBanner({ type: 'err', text: String(error) });
                          }
                        }}
                      />
                      Сворачивать в системный трей при закрытии окна
                    </label>
                    <label className="row" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(state?.autoStart)}
                        disabled={busy}
                        onChange={async e => {
                          try {
                            setState(await window.vpnApi.updateState({ autoStart: e.target.checked }));
                          } catch (error) {
                            setBanner({ type: 'err', text: String(error) });
                          }
                        }}
                      />
                      Запускать вместе с системой (свёрнутым в трей)
                    </label>
                    <div className="row-wrap">
                      <button className="sm" disabled={checkingUpdate || busy} aria-busy={checkingUpdate} onClick={() => void handleCheckUpdates()}>
                        {checkingUpdate ? 'Проверяем…' : 'Проверить обновления'}
                      </button>
                      {updateInfo?.ok && (
                        <span className="muted" style={{ fontSize: 12 }}>
                          {updateInfo.updateAvailable
                            ? `Доступна v${updateInfo.latestVersion}`
                            : `Актуальная версия v${updateInfo.currentVersion}`}
                        </span>
                      )}
                    </div>
                  </div></details>
                  <details><summary>Резервная копия</summary><div className="inside">
                  <p className="muted">Зашифрованная копия конфигурации для того же пользователя ОС. OAuth-токены не включаются.</p>
                  <button disabled={busy} onClick={() => void handleBackup()}>Сохранить резервную копию</button>
                  <button disabled={stateLocked} onClick={() => void handleRestore()}>Восстановить из копии</button>
                  </div></details>
                  <h2>Gcore IP-адреса и пинг</h2>
                  <div className="row-wrap">
                    <button className="sm primary" aria-busy={busy && action === 'test'} disabled={busy || !state?.gcoreDomain} onClick={() => void handleRunDiagnostics(false)}>
                      Проверить задержку (TLS)
                    </button>
                    <button className="sm" aria-busy={busy && action === 'update'} disabled={busy || !oauthLoggedIn} onClick={() => void handleRedeployWithIps()}>
                      Обновить воркер с этими IP
                    </button>
                  </div>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>IP</th>
                        <th>Название</th>
                        <th>Статус</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {state?.nodes.map(([ip, name], index) => {
                        const t = nodeTests[ip];
                        return (
                          <tr key={`${ip}-${index}`}>
                            <td className="mono">{ip}</td>
                            <td>{name}</td>
                            <td>
                              {!t ? '—' : t.ok ? <span style={{ color: '#6ee7b7' }}>{t.latencyMs} мс</span> : <span style={{ color: '#fca5a5' }}>{t.error || 'Ошибка'}</span>}
                            </td>
                            <td>
                              <button className="sm" disabled={busy || state.nodes.length === 1} aria-label={`Удалить ${ip}`} onClick={() => void handleRemoveIp(index)}>×</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {noNodes && <p className="muted">Добавьте IP-адрес Gcore для запуска VPN и Telegram-прокси.</p>}
                  {state?.nodes.length === 1 && <p className="muted">Чтобы заменить последний IP-адрес, сначала добавьте новый.</p>}
                  <div className="row">
                    <input
                      type="text"
                      aria-label="Новый Gcore IPv4" placeholder="Новый Gcore IPv4"
                      value={newIp}
                      aria-invalid={ipError}
                      aria-describedby={ipError ? 'ip-error' : undefined}
                      onChange={(e) => { setNewIp(e.target.value); setIpError(false); }}
                    />
                    <input
                      type="text"
                      aria-label="Имя узла" placeholder="Имя узла (опц.)"
                      value={newIpName}
                      onChange={(e) => setNewIpName(e.target.value)}
                    />
                    <button className="sm" disabled={busy || !newIp.trim()} onClick={() => void handleAddIp()}>Добавить</button>
                  </div>
                  {ipError && <p className="err" role="alert" id="ip-error">Введите IPv4 из четырёх чисел от 0 до 255 без ведущих нулей, например 92.223.84.84.</p>}
                  <details>
                    <summary>Сканер Clean IP (до 30 адресов)</summary>
                    <div className="inside">
                      <p className="muted" style={{ fontSize: 12 }}>
                        Проверяет TLS-рукопожатие (порт 443, SNI вашего Gcore-домена) для встроенных и дополнительных IPv4. Приватные адреса автоматически отбрасываются.
                      </p>
                      <textarea
                        aria-label="Дополнительные IPv4 для сканирования"
                        placeholder="Дополнительные IPv4 через пробел или новую строку (опц.)"
                        value={scanCustomIps}
                        disabled={scanningIps || busy}
                        onChange={(e) => setScanCustomIps(e.target.value)}
                      />
                      <div className="row-wrap">
                        <button className="sm primary" disabled={scanningIps || busy || !state?.gcoreDomain} aria-busy={scanningIps} onClick={() => void handleScanCleanIps()}>
                          {scanningIps ? 'Сканируем…' : 'Сканировать Clean IP'}
                        </button>
                        {scanResults.some((r) => r.ok) && (
                          <>
                            <button className="sm" disabled={busy} onClick={() => void applyScannedNodes(scanResults.filter((r) => r.ok).slice(0, 3))}>
                              Авто топ-3
                            </button>
                            <button
                              className="sm"
                              disabled={busy || selectedScanIps.size === 0}
                              onClick={() => void applyScannedNodes(scanResults.filter((r) => r.ok && selectedScanIps.has(r.ip)))}
                            >
                              Применить выбранные ({selectedScanIps.size})
                            </button>
                          </>
                        )}
                      </div>
                      {scanSkipped > 0 && (
                        <p className="muted" style={{ fontSize: 12 }}>Пропущено приватных/зарезервированных адресов: {scanSkipped}</p>
                      )}
                      {scanResults.length > 0 && (
                        <table className="table">
                          <thead>
                            <tr>
                              <th style={{ width: 28 }}></th>
                              <th>IP</th>
                              <th>Метка</th>
                              <th>Задержка</th>
                            </tr>
                          </thead>
                          <tbody>
                            {scanResults.map((r) => (
                              <tr key={r.ip}>
                                <td>
                                  <input
                                    type="checkbox"
                                    disabled={!r.ok || busy}
                                    checked={selectedScanIps.has(r.ip)}
                                    onChange={(e) => {
                                      setSelectedScanIps((prev) => {
                                        const next = new Set(prev);
                                        if (e.target.checked) next.add(r.ip);
                                        else next.delete(r.ip);
                                        return next;
                                      });
                                    }}
                                  />
                                </td>
                                <td className="mono">{r.ip}</td>
                                <td>{r.name}</td>
                                <td>{r.ok ? <span className="ok">{r.latencyMs} мс</span> : <span className="err">{r.error || 'Ошибка'}</span>}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </details>
                </div>
              </div>
            )}
          </>
        )}

        </section>
        <details className="logs">
          <summary><Icon name="log" />Лог работы</summary>
          <div className="log-box">
            {logs.length === 0 ? (
              <div className="muted">Логи операций появятся здесь...</div>
            ) : (
              logs.map((l, idx) => (
                <div key={idx} className={`log-line ${l.level}`}>
                  [{l.time}] [{l.source}] {l.message}
                </div>
              ))
            )}
          </div>
        </details>
        </>}
      </main>
    </div>
  );
}
