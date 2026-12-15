import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import gcoreStartFreeImg from './assets/guides/gcore-start-free.jpg';
import gcoreCreateResourceImg from './assets/guides/gcore-create-resource.png';
import gcoreCreatedImg from './assets/guides/gcore-created.jpg';
import gcoreMenuWebsocketsImg from './assets/guides/gcore-menu-websockets.png';
import gcoreWebsocketsOnImg from './assets/guides/gcore-websockets-on.png';
import gcoreWaapDisableImg from './assets/guides/gcore-waap-disable.png';
import type {
  AppLogEvent,
  BuilderState,
  GcoreNodeTestResult,
  ProxyStatus,
  SubTestResult,
  WizardStep,
} from '../../shared/types';

const STEP_LABELS: Array<{ id: WizardStep; title: string }> = [
  { id: 1, title: '1. Cloudflare' },
  { id: 2, title: '2. Деплой BPB' },
  { id: 3, title: '3. Gcore CDN' },
  { id: 4, title: '4. Готово и настройки' },
];

export default function App() {
  const [step, setStep] = useState<WizardStep>(1);
  const [finalTab, setFinalTab] = useState<'main' | 'settings'>('main');
  const [status, setStatus] = useState<ProxyStatus | null>(null);
  const [state, setState] = useState<BuilderState | null>(null);
  const [oauthLoggedIn, setOauthLoggedIn] = useState(false);
  const [browserName, setBrowserName] = useState('Chrome/Edge');
  const [logs, setLogs] = useState<AppLogEvent[]>([]);

  // Form & action states
  const [busy, setBusy] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'warn' | 'ok' | 'err'; text: string } | null>(null);
  const [gcoreInput, setGcoreInput] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [tgQrDataUrl, setTgQrDataUrl] = useState<string>('');
  const [tgLan, setTgLan] = useState(false);
  const [subTest, setSubTest] = useState<SubTestResult | null>(null);
  const [nodeTests, setNodeTests] = useState<Record<string, GcoreNodeTestResult>>({});
  const [newIp, setNewIp] = useState('');
  const [newIpName, setNewIpName] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const subUrl = useMemo(() => {
    if (!state?.gcoreDomain || !state?.securePath) return '';
    return `https://${state.gcoreDomain}/${state.securePath}/gcore`;
  }, [state]);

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
    const unsubLog = window.vpnApi.onLog((ev) => {
      setLogs((prev) => [...prev.slice(-150), ev]);
    });
    const unsubProxy = window.vpnApi.onProxyStatus((s) => setStatus(s));

    (async () => {
      const init = await window.vpnApi.init();
      setStatus(init.status);
      setState(init.state);
      setOauthLoggedIn(init.oauthLoggedIn);
      setBrowserName(init.browserName);
      setGcoreInput(init.state.gcoreDomain || '');
      setTgLan(Boolean(init.state.tgProxyLan));

      if (init.status.bootstrapConfigured && !init.status.bootstrapRunning && !init.status.bootstrapBypassed) {
        await window.vpnApi.startBootstrap();
      }
    })();

    return () => {
      unsubLog();
      unsubProxy();
    };
  }, []);

  // Shut down owner bootstrap proxy automatically when arriving on Step 4 (Final)
  useEffect(() => {
    if (step === 4 && status?.bootstrapRunning) {
      void window.vpnApi.stopBootstrap();
      addLocalLog('bootstrap', 'Мастер завершён: временный прокси владельца отключён.', 'info');
    }
  }, [step, status?.bootstrapRunning]);

  // Generate QR code whenever subscription URL updates
  useEffect(() => {
    if (!subUrl) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(subUrl, { width: 190, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [subUrl]);

  // Generate QR code for Telegram SOCKS5 link (useful in LAN Wi-Fi mode)
  useEffect(() => {
    if (!tgSocksLink) {
      setTgQrDataUrl('');
      return;
    }
    QRCode.toDataURL(tgSocksLink, { width: 160, margin: 1 })
      .then(setTgQrDataUrl)
      .catch(() => setTgQrDataUrl(''));
  }, [tgSocksLink]);

  const copy = async (key: string, value: string) => {
    await window.vpnApi.copyText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const openPage = async (url: string, useProxy = true) => {
    const res = await window.vpnApi.openUrl(url, useProxy);
    if (!res.ok && res.error) {
      setBanner({ type: 'warn', text: res.error });
    }
  };

  const handleClearCookies = async () => {
    const res = await window.vpnApi.clearBrowserCookies();
    if (res.ok) {
      setBanner({ type: 'ok', text: 'Куки чистого профиля браузера очищены.' });
    } else if (res.error) {
      setBanner({ type: 'warn', text: res.error });
    }
  };

  const handleCfLogin = async (useSystemDefault = false) => {
    setOauthWaiting(true);
    setBanner({
      type: 'info',
      text: `Открываем страницу Cloudflare OAuth в ${useSystemDefault ? 'основном браузере' : browserName} — войдите и нажмите «Allow». Если случайно закроете окно, нажмите «Открыть ссылку OAuth ещё раз».`,
    });
    try {
      const res = await window.vpnApi.cfLogin(useSystemDefault);
      if (res.ok && res.state) {
        setState(res.state);
        setOauthLoggedIn(true);
        setBanner({ type: 'ok', text: `Cloudflare подключён: ${res.accEmail}` });
      } else if (res.error && !res.error.includes('код null')) {
        setBanner({ type: 'err', text: res.error });
      }
    } finally {
      setOauthWaiting(false);
    }
  };

  const handleReopenOAuth = async (useCleanBrowser: boolean) => {
    const res = await window.vpnApi.cfReopenOAuth(useCleanBrowser);
    if (!res.ok && res.error) {
      setBanner({ type: 'warn', text: res.error });
    }
  };

  const handleCancelOAuth = async () => {
    await window.vpnApi.cfCancelLogin();
    setOauthWaiting(false);
    setBanner({ type: 'info', text: 'Ожидание входа отменено. Можете нажать кнопку входа ещё раз.' });
  };

  const handleDeployBpb = async () => {
    setBusy(true);
    setBanner({ type: 'info', text: 'Создаём KV, Pages и загружаем BPB Worker...' });
    try {
      const res = await window.vpnApi.cfDeployBpb();
      setState(res.state);
      if (res.ok) {
        setBanner({
          type: 'ok',
          text: `Готово! BPB задеплоен на ${res.state.mainDomain}`,
        });
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка деплоя BPB' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGcoreSaveAndRedeploy = async () => {
    const clean = gcoreInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!clean || !clean.includes('.')) {
      setBanner({ type: 'err', text: 'Введите домен Gcore, например: myname.gcorecdn.com' });
      return;
    }
    setBusy(true);
    setBanner({ type: 'info', text: 'Сохраняем Gcore-домен и передеплоим воркер...' });
    try {
      const updated = await window.vpnApi.updateState({ gcoreDomain: clean });
      setState(updated);
      const res = await window.vpnApi.cfDeployBpb();
      setState(res.state);
      if (res.ok) {
        setBanner({ type: 'ok', text: `Готово! Подписка настроена на ${clean}` });
        setStep(4);
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка передеплоя' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRunDirectTests = async () => {
    if (!state) return;
    setBusy(true);
    try {
      const [subRes, nodesRes] = await Promise.all([
        state.gcoreDomain
          ? window.vpnApi.testSub(state.gcoreDomain, state.securePath)
          : Promise.resolve({ ok: false, error: 'Gcore домен не задан' }),
        state.gcoreDomain
          ? window.vpnApi.probeNodes(state.nodes, state.gcoreDomain)
          : Promise.resolve([]),
      ]);
      setSubTest(subRes);
      const map: Record<string, GcoreNodeTestResult> = {};
      for (const r of nodesRes) map[r.ip] = r;
      setNodeTests(map);
    } finally {
      setBusy(false);
    }
  };

  const handleAddIp = async () => {
    if (!state || !newIp.trim()) return;
    const ip = newIp.trim();
    const label = newIpName.trim() || `${state.nodes.length + 1}. Gcore (${ip.split('.').slice(0, 2).join('.')})`;
    const nextNodes: Array<[string, string]> = [...state.nodes, [ip, label]];
    const updated = await window.vpnApi.updateState({ nodes: nextNodes });
    setState(updated);
    setNewIp('');
    setNewIpName('');
  };

  const handleRemoveIp = async (ip: string) => {
    if (!state) return;
    const nextNodes = state.nodes.filter(([addr]) => addr !== ip);
    const updated = await window.vpnApi.updateState({ nodes: nextNodes });
    setState(updated);
  };

  const handleRedeployWithIps = async () => {
    setBusy(true);
    setBanner({ type: 'info', text: 'Обновляем воркер со свежим списком IP...' });
    try {
      const res = await window.vpnApi.cfDeployBpb();
      setState(res.state);
      if (res.ok) {
        setBanner({ type: 'ok', text: 'Воркер обновлён! Обновите подписку в вашем VPN-клиенте.' });
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка передеплоя' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMyVpn = async () => {
    setBusy(true);
    try {
      if (status?.myVpnRunning) {
        const s = await window.vpnApi.stopMyVpn();
        setStatus(s);
      } else {
        const res = await window.vpnApi.startMyVpn();
        setStatus(res.status);
        if (!res.ok) {
          setBanner({ type: 'err', text: res.error || 'Не удалось запустить VPN' });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTgProxy = async () => {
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
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">VPN Builder</div>
        <nav className="stepper">
          {STEP_LABELS.map((item) => (
            <button
              key={item.id}
              className={`step-pill ${step === item.id ? 'active' : ''}`}
              onClick={() => {
                setBanner(null);
                setStep(item.id);
              }}
            >
              {item.title}
            </button>
          ))}
        </nav>
        <div className="status-box">
          {step !== 4 ? (
            status?.bootstrapRunning ? (
              <>
                <span className="badge ok">
                  <span className="dot" />
                  Прокси ({browserName}): {status.bootstrapPort}
                </span>
                <button className="sm" onClick={() => void window.vpnApi.stopBootstrap()}>
                  Выкл
                </button>
              </>
            ) : (
              <>
                <span className="badge warn">
                  <span className="dot" />
                  {status?.bootstrapConfigured ? 'Прокси выкл' : 'Без ключа'}
                </span>
                {status?.bootstrapConfigured && (
                  <button className="sm" onClick={() => void window.vpnApi.startBootstrap()}>
                    Вкл
                  </button>
                )}
              </>
            )
          ) : status?.myVpnRunning ? (
            <span className="badge ok">
              <span className="dot" />
              Ваш VPN активен (:{status.myVpnPort})
            </span>
          ) : (
            <span className="badge">Готово к подключению</span>
          )}
        </div>
      </header>

      <div className="final-view">
        {banner && <div className={`alert ${banner.type}`}>{banner.text}</div>}

        {step !== 4 && (
          <div className="alert info row-wrap" style={{ justifyContent: 'space-between' }}>
            <span>
              Все сайты открываются в отдельном чистом окне <b>{browserName}</b> с временным прокси только на время регистрации (ваш обычный браузер не затрагивается, прокси автоотключается после завершения). Если случайно закрыли браузер — просто нажмите нужную кнопку снова.
            </span>
            <button className="sm" onClick={() => void handleClearCookies()}>
              Очистить куки
            </button>
          </div>
        )}

        {step === 1 && (
          <div className="card">
            <h2>Шаг 1. Аккаунт Cloudflare</h2>
            <ol className="steps-list">
              <li>
                Зарегистрируйтесь или войдите в Cloudflare. Если при регистрации через прокси вылезет{' '}
                <i>«You are unable to sign up at this time»</i> или капча выдаёт <i>«Сбой проверки»</i> — нажмите{' '}
                <b>Выкл</b> у прокси в правом верхнем углу (или откройте регистрацию <b>в основном браузере</b>).
              </li>
              <li>После входа нажмите <b>Подключить Cloudflare (OAuth)</b> — откроется страница подтверждения Wrangler, нажмите <b>Allow</b>.</li>
            </ol>
            <div className="row-wrap">
              <button onClick={() => void openPage('https://dash.cloudflare.com/sign-up', false)}>
                Открыть регистрацию CF (напрямую)
              </button>
              <button onClick={() => void openPage('https://dash.cloudflare.com/login', true)}>
                Открыть вход CF (через прокси)
              </button>
              <button onClick={() => void window.vpnApi.openExternal('https://dash.cloudflare.com/sign-up')}>
                В основном браузере
              </button>
            </div>
            {oauthLoggedIn && state?.accEmail ? (
              <div className="alert ok">
                Подключён аккаунт: <b>{state.accEmail}</b>
              </div>
            ) : null}
            <div className="row-wrap">
              {!oauthWaiting ? (
                <>
                  <button className="primary" onClick={() => void handleCfLogin(true)}>
                    {oauthLoggedIn ? 'Переподключить Cloudflare (OAuth)' : 'Подключить Cloudflare (OAuth)'}
                  </button>
                  <button onClick={() => void handleCfLogin(false)}>
                    OAuth через чистый {browserName} (с прокси)
                  </button>
                </>
              ) : (
                <>
                  <button className="primary" onClick={() => void handleReopenOAuth(false)}>
                    Открыть ссылку OAuth ещё раз (основной браузер)
                  </button>
                  <button onClick={() => void handleReopenOAuth(true)}>
                    Открыть в чистом {browserName} (с прокси)
                  </button>
                  <button className="danger" onClick={() => void handleCancelOAuth()}>
                    Отменить и начать заново
                  </button>
                </>
              )}
              {oauthLoggedIn && (
                <button className="success" onClick={() => setStep(2)}>
                  Далее →
                </button>
              )}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="card">
            <h2>Шаг 2. Автодеплой BPB на Cloudflare</h2>
            <p className="muted">
              Приложение само создаст KV-хранилище, проект Cloudflare Pages <span className="mono">{state?.projectName}</span>, сгенерирует личные ключи и задеплоит воркер.
            </p>
            <div className="row-wrap">
              <button className="primary" disabled={busy} onClick={() => void handleDeployBpb()}>
                Задеплоить BPB сейчас
              </button>
              <button onClick={() => void openPage('https://dash.cloudflare.com/', false)}>
                Открыть Cloudflare Dashboard
              </button>
            </div>

            {state?.mainDomain && (
              <div className="alert ok">
                Pages: <span className="mono">{state.mainDomain}</span>
              </div>
            )}

            <div className="row-wrap">
              <button onClick={() => setStep(1)}>← Назад</button>
              {state?.mainDomain && (
                <button className="success" onClick={() => setStep(3)}>
                  Далее к Gcore →
                </button>
              )}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="card">
            <h2>Шаг 3. Gcore Free CDN (обход 16 КБ)</h2>
            <ol className="steps-list">
              <li>
                Нажмите <b>Открыть Gcore Portal</b> — откроется чистый {browserName} через зарубежный прокси (чтобы Gcore не видел РФ). Если раньше заходили без прокси, сначала нажмите «Очистить куки».
              </li>
              <li>
                После регистрации перейдите слева в <b>Сеть → CDN</b> и нажмите белую кнопку <b>«Начните бесплатно»</b> (карта не нужна).
              </li>
              <li>
                На экране создания ресурса в блоке <b>Домен</b> оставьте или задайте имя <span className="mono">*.gcorecdn.com</span>, а в блоке <b>Источник → URL или IP источника</b> вставьте:{' '}
                <span className="mono">{state?.mainDomain}</span>.
              </li>
              <li>
                После создания на экране «Ресурс создан» <b>ВЫКЛЮЧИТЕ</b> зелёный тумблер <b>«Защитите ресурс» (WAAP)</b> — или зайдите слева в <b>Безопасность → WAAP → Domains</b> и переключите <b>Status → Disabled</b> (иначе антибот Gcore будет резать VPN-клиенты с ошибкой 403/503!). Затем нажмите <b>«Открыть настройки CDN ресурса →»</b> и настройте 3 пункта:
                <br />• <b>Общие:</b> Протокол источника = <b>HTTPS</b> (обязательно, иначе будет редирект 301).
                <br />• <b>Контент → WebSockets:</b> включите тумблер <b>«Включить WebSockets»</b>.
                <br />• <b>HTTP-заголовки → в самом низу «Заголовок Host» → «Изменить заголовок Host»:</b> впишите{' '}
                <span className="mono">{state?.mainDomain}</span> (верхний пункт «Добавить заголовки запросов» оставьте выключенным!).
              </li>
              <li>
                Впишите полученный домен <span className="mono">*.gcorecdn.com</span> ниже и нажмите <b>Сохранить, передеплоить и завершить</b>.
              </li>
            </ol>

            <details className="guide-details">
              <summary>Показать скриншоты настройки Gcore CDN (создание, WebSockets и отключение WAAP)</summary>
              <img className="guide-img" src={gcoreStartFreeImg} alt="Gcore CDN — Начните бесплатно" />
              <img className="guide-img" src={gcoreCreateResourceImg} alt="Gcore CDN — Домен и URL источника" />
              <img className="guide-img" src={gcoreCreatedImg} alt="Gcore CDN — Ресурс создан" />
              <img className="guide-img" src={gcoreMenuWebsocketsImg} alt="Gcore CDN — Меню Контент → WebSockets" />
              <img className="guide-img" src={gcoreWebsocketsOnImg} alt="Gcore CDN — Включить WebSockets" />
              <img className="guide-img" src={gcoreWaapDisableImg} alt="Gcore WAAP — Status Disabled" />
            </details>

            <div className="row-wrap">
              <button className="primary" onClick={() => void openPage('https://portal.gcore.com/', true)}>
                Открыть Gcore Portal (с прокси)
              </button>
              {state?.mainDomain && (
                <button className="sm" onClick={() => void copy('origin-pages', state.mainDomain!)}>
                  {copiedKey === 'origin-pages' ? 'Скопировано!' : `Копировать источник (${state.mainDomain})`}
                </button>
              )}
            </div>
            <div className="field">
              <label>Домен Gcore CDN</label>
              <input
                type="text"
                placeholder="например: myname.gcorecdn.com"
                value={gcoreInput}
                onChange={(e) => setGcoreInput(e.target.value)}
              />
            </div>
            <div className="row-wrap">
              <button onClick={() => setStep(2)}>← Назад</button>
              <button
                className="primary"
                disabled={busy}
                onClick={() => void handleGcoreSaveAndRedeploy()}
              >
                Сохранить, передеплоить и завершить
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <>
            <div className="row-wrap">
              <button
                className={finalTab === 'main' ? 'primary' : ''}
                onClick={() => setFinalTab('main')}
              >
                Подписка и запуск
              </button>
              <button
                className={finalTab === 'settings' ? 'primary' : ''}
                onClick={() => setFinalTab('settings')}
              >
                Все настройки и проверка Gcore IP
              </button>
              <button onClick={() => setStep(3)}>← Вернуться к мастеру</button>
            </div>

            {finalTab === 'main' ? (
              <div className="grid-2">
                <div className="card">
                  <h2>Ваша ссылка подписки</h2>
                  <p className="muted">
                    Временный прокси владельца полностью отключён. Теперь вы используете только свой собственный VPN.
                  </p>
                  <div className="kv-row">
                    <span className="mono">{subUrl || 'Сначала укажите Gcore домен на шаге 3'}</span>
                    {subUrl && (
                      <button className="sm" onClick={() => void copy('sub', subUrl)}>
                        {copiedKey === 'sub' ? 'Скопировано!' : 'Копировать'}
                      </button>
                    )}
                  </div>
                  {qrDataUrl && (
                    <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
                      <div className="qr-wrap">
                        <img src={qrDataUrl} alt="QR код подписки" width={170} height={170} />
                      </div>
                      <div className="muted">
                        <b>Как подключить на телефоне или ПК:</b>
                        <br />• Android / iOS: <b>Happ</b>, <b>Hiddify</b> или <b>v2rayNG</b> — отсканируйте QR или вставьте ссылку.
                        <br />• Windows / Mac: <b>Happ</b> или <b>v2rayN</b> — «Добавить из буфера» / «Подписки».
                      </div>
                    </div>
                  )}
                  <div className="row-wrap">
                    <button className="primary" disabled={busy || !subUrl} onClick={() => void handleRunDirectTests()}>
                      Проверить подписку и IP напрямую
                    </button>
                  </div>
                  {subTest && (
                    <div className={`alert ${subTest.ok ? 'ok' : 'err'}`}>
                      {subTest.ok
                        ? `Подписка доступна напрямую! Отклик ${subTest.latencyMs} мс, узлов в подписке: ${subTest.lineCount}`
                        : `Не удалось загрузить подписку напрямую: ${subTest.error || `HTTP ${subTest.status}`}`}
                    </div>
                  )}
                </div>

                <div className="card">
                  <h2>Быстрый запуск прямо здесь</h2>
                  <div className="alert info">
                    Для постоянной повседневной работы <b>лучше вставить ссылку в профильный клиент</b> (Happ, Hiddify или v2rayN) — там есть TUN-режим, автопереключение и удобный трей. Кнопка ниже включает системный прокси Windows/Mac без прав администратора для быстрой проверки.
                  </div>
                  <div className="row-wrap">
                    <button
                      className={status?.myVpnRunning ? 'danger' : 'success'}
                      disabled={busy || !state?.gcoreDomain}
                      onClick={() => void handleToggleMyVpn()}
                    >
                      {status?.myVpnRunning ? 'Остановить мой VPN' : 'Запустить мой VPN'}
                    </button>
                  </div>
                  {status?.myVpnRunning && (
                    <div className="alert ok">
                      Ваш VPN работает на локальном порту <b>127.0.0.1:{status.myVpnPort}</b> (системный прокси включён и выключится автоматически при выходе).
                    </div>
                  )}

                  <hr style={{ borderColor: '#253142', margin: '14px 0' }} />

                  <h2>Прокси для Telegram (SOCKS5)</h2>
                  <p className="muted">
                    Поднимает локальный SOCKS5-прокси через ваш VPN <b>только для Telegram</b> — без включения системного VPN (игры и браузер идут напрямую).
                    Cloudflare Workers не принимают сырой TCP/MTProto напрямую, поэтому SOCKS5 работает локально через встроенный <span className="mono">sing-box</span>.
                  </p>
                  <label className="row" style={{ gap: 8, cursor: 'pointer', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={tgLan}
                      disabled={status?.tgProxyRunning}
                      onChange={(e) => setTgLan(e.target.checked)}
                    />
                    <span>
                      Разрешить доступ по Wi-Fi / LAN для телефона дома{' '}
                      {status?.tgProxyLanIp ? <span className="mono">({status.tgProxyLanIp})</span> : null}
                    </span>
                  </label>
                  <div className="row-wrap">
                    <button
                      className={status?.tgProxyRunning ? 'danger' : 'primary'}
                      disabled={busy || !state?.gcoreDomain}
                      onClick={() => void handleToggleTgProxy()}
                    >
                      {status?.tgProxyRunning ? 'Остановить Telegram SOCKS5' : 'Запустить Telegram SOCKS5'}
                    </button>
                    <button
                      className="success"
                      disabled={!status?.tgProxyRunning}
                      onClick={() => void window.vpnApi.openExternal(tgSocksLink)}
                    >
                      Подключить в Telegram (1 клик)
                    </button>
                    <button className="sm" onClick={() => void copy('tgsocks', tgSocksLink)}>
                      {copiedKey === 'tgsocks' ? 'Скопировано!' : 'Копировать ссылку'}
                    </button>
                  </div>
                  <div className="kv-row">
                    <span className="mono">
                      SOCKS5: {tgHost}:{tgPort} | {state?.tgProxyUser || '—'} / {state?.tgProxyPass || '—'}
                    </span>
                  </div>
                  {status?.tgProxyRunning && tgLan && tgQrDataUrl && (
                    <div className="row" style={{ alignItems: 'center', gap: 14 }}>
                      <div className="qr-wrap">
                        <img src={tgQrDataUrl} alt="QR код Telegram SOCKS5" width={130} height={130} />
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        Отсканируйте камерой телефона в той же Wi-Fi сети — откроется Telegram с готовым прокси.
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid-2">
                <div className="card">
                  <h2>Все данные и доступы</h2>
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
                            <div className="mono">{val}</div>
                          </div>
                          <button className="sm" onClick={() => void copy(label, val)}>
                            {copiedKey === label ? 'OK' : 'Копировать'}
                          </button>
                        </div>
                      ))}
                    </>
                  )}
                </div>

                <div className="card">
                  <h2>Gcore IP-адреса и пинг</h2>
                  <div className="row-wrap">
                    <button className="sm primary" disabled={busy || !state?.gcoreDomain} onClick={() => void handleRunDirectTests()}>
                      Проверить задержку (TLS)
                    </button>
                    <button className="sm success" disabled={busy || !oauthLoggedIn} onClick={() => void handleRedeployWithIps()}>
                      Передеплоить воркер с этими IP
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
                      {state?.nodes.map(([ip, name]) => {
                        const t = nodeTests[ip];
                        return (
                          <tr key={ip}>
                            <td className="mono">{ip}</td>
                            <td>{name}</td>
                            <td>
                              {!t ? '—' : t.ok ? <span style={{ color: '#6ee7b7' }}>{t.latencyMs} мс</span> : <span style={{ color: '#fca5a5' }}>{t.error}</span>}
                            </td>
                            <td>
                              <button className="sm" onClick={() => void handleRemoveIp(ip)}>×</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="row">
                    <input
                      type="text"
                      placeholder="Новый Gcore IPv4"
                      value={newIp}
                      onChange={(e) => setNewIp(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Имя узла (опц.)"
                      value={newIpName}
                      onChange={(e) => setNewIpName(e.target.value)}
                    />
                    <button className="sm" onClick={() => void handleAddIp()}>Добавить</button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        <div className="card">
          <h3>Лог работы</h3>
          <div className="log-box" style={{ height: 150, borderRadius: 7 }}>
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
        </div>
      </div>
    </div>
  );
}
