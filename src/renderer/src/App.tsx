import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type {
  AppLogEvent,
  BrowserState,
  BuilderState,
  FinalizeDomainResult,
  GcoreNodeTestResult,
  ProxyStatus,
  SubTestResult,
  WizardStep,
} from '../../shared/types';

const STEP_LABELS: Array<{ id: WizardStep; title: string }> = [
  { id: 1, title: '1. Cloudflare' },
  { id: 2, title: '2. Домен DigitalPlat' },
  { id: 3, title: '3. Деплой BPB' },
  { id: 4, title: '4. Gcore CDN' },
  { id: 5, title: '5. Готово и настройки' },
];

export default function App() {
  const [step, setStep] = useState<WizardStep>(1);
  const [finalTab, setFinalTab] = useState<'main' | 'settings'>('main');
  const [status, setStatus] = useState<ProxyStatus | null>(null);
  const [state, setState] = useState<BuilderState | null>(null);
  const [oauthLoggedIn, setOauthLoggedIn] = useState(false);
  const [browserState, setBrowserState] = useState<BrowserState>({
    url: '',
    canGoBack: false,
    canGoForward: false,
    isLoading: false,
    blockedNotice: null,
  });
  const [urlBar, setUrlBar] = useState('');
  const [logs, setLogs] = useState<AppLogEvent[]>([]);

  // Form & action states
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'info' | 'warn' | 'ok' | 'err'; text: string } | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [gcoreInput, setGcoreInput] = useState('');
  const [domainResult, setDomainResult] = useState<FinalizeDomainResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [subTest, setSubTest] = useState<SubTestResult | null>(null);
  const [nodeTests, setNodeTests] = useState<Record<string, GcoreNodeTestResult>>({});
  const [newIp, setNewIp] = useState('');
  const [newIpName, setNewIpName] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const browserMountRef = useRef<HTMLDivElement | null>(null);

  const subUrl = useMemo(() => {
    if (!state?.gcoreDomain || !state?.securePath) return '';
    return `https://${state.gcoreDomain}/${state.securePath}/gcore`;
  }, [state]);

  const panelUrl = useMemo(() => {
    if (!state?.mainDomain || !state?.securePath) return '';
    return `https://${state.mainDomain}/${state.securePath}/panel`;
  }, [state]);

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
    const unsubBrowser = window.vpnApi.onBrowserState((bs) => {
      setBrowserState(bs);
      if (bs.url) setUrlBar(bs.url);
    });

    (async () => {
      const init = await window.vpnApi.init();
      setStatus(init.status);
      setState(init.state);
      setOauthLoggedIn(init.oauthLoggedIn);
      setDomainInput(init.state.customDomain || '');
      setGcoreInput(init.state.gcoreDomain || '');
      setBrowserState(init.browserState);

      if (init.status.bootstrapConfigured && !init.status.bootstrapRunning && !init.status.bootstrapBypassed) {
        const res = await window.vpnApi.startBootstrap();
        if (res.ok) {
          await window.vpnApi.loadUrl('https://dash.cloudflare.com/sign-up');
        }
      } else {
        await window.vpnApi.loadUrl('https://dash.cloudflare.com/sign-up');
      }
    })();

    return () => {
      unsubLog();
      unsubProxy();
      unsubBrowser();
    };
  }, []);

  // Keep native WebContentsView aligned with right pane on steps 1..4
  useEffect(() => {
    const showBrowser = step !== 5;
    const syncBounds = () => {
      const el = browserMountRef.current;
      if (!showBrowser || !el) {
        void window.vpnApi.setBrowserVisible(false);
        return;
      }
      const rect = el.getBoundingClientRect();
      void window.vpnApi.setBrowserVisible(true, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
    };

    syncBounds();
    const ro = new ResizeObserver(() => syncBounds());
    if (browserMountRef.current && showBrowser) {
      ro.observe(browserMountRef.current);
    }
    window.addEventListener('resize', syncBounds);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
    };
  }, [step]);

  // Shut down owner bootstrap proxy automatically when arriving on Step 5
  useEffect(() => {
    if (step === 5 && status?.bootstrapRunning) {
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

  const copy = async (key: string, value: string) => {
    await window.vpnApi.copyText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleCfLogin = async (useExternalBrowser = false) => {
    setBusy(true);
    setBanner({
      type: 'info',
      text: useExternalBrowser
        ? 'Открываем страницу OAuth в вашем обычном браузере — войдите и нажмите «Allow»...'
        : 'Открываем страницу OAuth в браузере справа — нажмите «Allow»...',
    });
    try {
      const res = await window.vpnApi.cfLogin(useExternalBrowser);
      if (res.ok && res.state) {
        setState(res.state);
        setOauthLoggedIn(true);
        setBanner({ type: 'ok', text: `Cloudflare подключён: ${res.accEmail}` });
      } else {
        setBanner({ type: 'err', text: res.error || 'Не удалось войти через OAuth' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEnsureZone = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await window.vpnApi.cfEnsureZone(domainInput);
      setState(res.state);
      if (res.ok) {
        setBanner({
          type: 'ok',
          text: `Зона ${res.state.customDomain} найдена (статус: ${res.status || 'ok'}). Скопируйте 2 NS в DigitalPlat!`,
        });
      } else if (res.needsManualZone) {
        setBanner({ type: 'warn', text: res.error || 'Добавьте домен вручную в Cloudflare справа.' });
        await window.vpnApi.loadUrl('https://dash.cloudflare.com/');
      } else {
        setBanner({ type: 'err', text: res.error || 'Ошибка проверки домена' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeployBpb = async () => {
    setBusy(true);
    setBanner({ type: 'info', text: 'Создаём KV, Pages и загружаем BPB Worker...' });
    try {
      const res = await window.vpnApi.cfDeployBpb();
      setState(res.state);
      if (res.ok) {
        const fin = await window.vpnApi.cfFinalizeDomain();
        setState(fin.state);
        setDomainResult(fin);
        if (fin.needsManualDns) {
          setBanner({
            type: 'warn',
            text: `BPB задеплоен на ${res.state.mainDomain}, но DNS CNAME нужно добавить вручную в Cloudflare справа.`,
          });
        } else {
          setBanner({
            type: 'ok',
            text: `Готово! BPB задеплоен на ${res.state.mainDomain}`,
          });
        }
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
        setStep(5);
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
          {step !== 5 ? (
            status?.bootstrapRunning ? (
              <>
                <span className="badge ok">
                  <span className="dot" />
                  Прокси регистрации: {status.bootstrapPort}
                </span>
                <button className="sm" onClick={() => void window.vpnApi.stopBootstrap()}>
                  Выкл
                </button>
              </>
            ) : (
              <>
                <span className="badge warn">
                  <span className="dot" />
                  {status?.bootstrapConfigured ? 'Прокси регистрации выкл' : 'Без встроенного ключа'}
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

      {step !== 5 ? (
        <div className="workspace">
          <aside className="sidebar">
            <div className="sidebar-scroll">
              {banner && <div className={`alert ${banner.type}`}>{banner.text}</div>}

              {browserState.blockedNotice && (
                <div className="alert warn">{browserState.blockedNotice}</div>
              )}

              {step === 1 && (
                <div className="card">
                  <h2>Шаг 1. Аккаунт Cloudflare</h2>
                  <p className="muted">
                    Во встроенном браузере справа прокси владельца работает <b>строго</b> для сайтов регистрации.
                  </p>
                  <ol className="steps-list">
                    <li>Зарегистрируйтесь или войдите в Cloudflare в окне справа (используйте отдельную/чистую почту).</li>
                    <li>Если Cloudflare пишет <i>«You are unable to sign up at this time»</i> — нажмите <b>Выкл</b> в правом верхнем углу (антифрод CF не любит публичный ProxyIP), пройдите регистрацию напрямую или через Google, и затем снова нажмите <b>Вкл</b>.</li>
                    <li>После входа нажмите кнопку ниже — откроется страница подтверждения Wrangler, нажмите <b>Allow</b>.</li>
                  </ol>
                  <div className="row-wrap">
                    <button
                      className="sm"
                      onClick={() => void window.vpnApi.loadUrl('https://dash.cloudflare.com/sign-up')}
                    >
                      Открыть регистрацию CF
                    </button>
                    <button
                      className="sm"
                      onClick={() => void window.vpnApi.loadUrl('https://dash.cloudflare.com/login')}
                    >
                      Открыть вход CF
                    </button>
                  </div>
                  {oauthLoggedIn && state?.accEmail ? (
                    <div className="alert ok">
                      Подключён аккаунт: <b>{state.accEmail}</b>
                    </div>
                  ) : null}
                  <div className="row-wrap">
                    <button className="primary" disabled={busy} onClick={() => void handleCfLogin(true)}>
                      {oauthLoggedIn ? 'Переподключить (через Chrome/Edge)' : 'Подключить Cloudflare (через Chrome/Edge)'}
                    </button>
                    <button disabled={busy} onClick={() => void handleCfLogin(false)}>
                      В окне справа
                    </button>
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
                  <h2>Шаг 2. Бесплатный домен DigitalPlat</h2>
                  <ol className="steps-list">
                    <li>Откройте DigitalPlat справа и войдите через GitHub.</li>
                    <li>Зарегистрируйте бесплатный домен (например <span className="mono">myproxy.dpdns.org</span>). Если попросит заполнить адрес — воспользуйтесь генератором <span className="mono">usaddressgenerator.net/ru</span>.</li>
                    <li>Впишите полученный домен ниже и нажмите <b>Создать / Проверить в Cloudflare</b>.</li>
                    <li>Скопируйте выданные 2 NS-сервера и замените ими NS в DigitalPlat («Использовать другие серверы имён»).</li>
                  </ol>
                  <div className="row-wrap">
                    <button
                      className="sm"
                      onClick={() => void window.vpnApi.loadUrl('https://dash.domain.digitalplat.org/')}
                    >
                      Открыть DigitalPlat справа
                    </button>
                    <button
                      className="sm"
                      onClick={() => void window.vpnApi.loadUrl('https://usaddressgenerator.net/ru')}
                    >
                      Генератор адресов (US)
                    </button>
                  </div>
                  <div className="field">
                    <label>Ваш домен (без https://)</label>
                    <input
                      type="text"
                      placeholder="например: mynotes.dpdns.org"
                      value={domainInput}
                      onChange={(e) => setDomainInput(e.target.value)}
                    />
                  </div>
                  <div className="row">
                    <button className="primary" disabled={busy} onClick={() => void handleEnsureZone()}>
                      Создать / Проверить в Cloudflare
                    </button>
                  </div>
                  {state?.nameServers && state.nameServers.length > 0 && (
                    <div className="card">
                      <h3>NS-серверы для DigitalPlat:</h3>
                      {state.nameServers.map((ns) => (
                        <div key={ns} className="kv-row">
                          <span className="mono">{ns}</span>
                          <button className="sm" onClick={() => void copy(ns, ns)}>
                            {copiedKey === ns ? 'Скопировано' : 'Копировать'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="row">
                    <button onClick={() => setStep(1)}>← Назад</button>
                    <button className="success" onClick={() => setStep(3)}>
                      NS вставлены, далее →
                    </button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="card">
                  <h2>Шаг 3. Автодеплой BPB на Cloudflare</h2>
                  <p className="muted">
                    Приложение само создаст KV-хранилище, проект Cloudflare Pages <span className="mono">{state?.projectName}</span>, сгенерирует личные ключи и задеплоит воркер.
                  </p>
                  <div className="kv-row">
                    <span>Ваш домен:</span>
                    <span className="mono">{state?.customDomain || 'не указан'}</span>
                  </div>
                  <button className="primary" disabled={busy} onClick={() => void handleDeployBpb()}>
                    Задеплоить BPB сейчас
                  </button>

                  {state?.mainDomain && (
                    <div className="alert ok">
                      Pages: <span className="mono">{state.mainDomain}</span>
                    </div>
                  )}

                  {domainResult?.needsManualDns && (
                    <div className="alert warn">
                      Создайте CNAME в Cloudflare DNS: <b>Имя:</b> <span className="mono">@</span>,{' '}
                      <b>Цель:</b> <span className="mono">{state?.mainDomain}</span>, <b>Proxy:</b> ON. И добавьте{' '}
                      <span className="mono">{state?.customDomain}</span> в Pages → Custom domains.
                    </div>
                  )}

                  <div className="row">
                    <button onClick={() => setStep(2)}>← Назад</button>
                    {state?.mainDomain && (
                      <button className="success" onClick={() => setStep(4)}>
                        Далее к Gcore →
                      </button>
                    )}
                  </div>
                </div>
              )}

              {step === 4 && (
                <div className="card">
                  <h2>Шаг 4. Gcore Free CDN (обход 16 КБ)</h2>
                  <ol className="steps-list">
                    <li>Нажмите «Очистить куки» в панели браузера, если нужно, и зарегистрируйтесь в Gcore (всё идёт через зарубежный прокси).</li>
                    <li>Создайте бесплатный CDN-ресурс (Edge Network), укажите источник: <span className="mono">{state?.customDomain || state?.mainDomain}</span>.</li>
                    <li>В настройках ресурса включите: <b>Протокол источника = HTTPS</b>, <b>WebSockets = ON</b>, <b>Заголовок Host =</b> <span className="mono">{state?.customDomain || state?.mainDomain}</span>.</li>
                    <li>Впишите полученный домен <span className="mono">*.gcorecdn.com</span> ниже и нажмите завершить.</li>
                  </ol>
                  <button
                    className="sm"
                    onClick={() => void window.vpnApi.loadUrl('https://portal.gcore.com/')}
                  >
                    Открыть Gcore Portal справа
                  </button>
                  <div className="field">
                    <label>Домен Gcore CDN</label>
                    <input
                      type="text"
                      placeholder="например: myname.gcorecdn.com"
                      value={gcoreInput}
                      onChange={(e) => setGcoreInput(e.target.value)}
                    />
                  </div>
                  <div className="row">
                    <button onClick={() => setStep(3)}>← Назад</button>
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
            </div>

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
          </aside>

          <section className="browser-pane">
            <div className="browser-toolbar">
              <button
                className="sm"
                disabled={!browserState.canGoBack}
                onClick={() => void window.vpnApi.goBack()}
              >
                ←
              </button>
              <button
                className="sm"
                disabled={!browserState.canGoForward}
                onClick={() => void window.vpnApi.goForward()}
              >
                →
              </button>
              <button className="sm" onClick={() => void window.vpnApi.reloadBrowser()}>
                {browserState.isLoading ? '…' : '↻'}
              </button>
              <input
                className="url-input"
                type="text"
                value={urlBar}
                onChange={(e) => setUrlBar(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void window.vpnApi.loadUrl(urlBar);
                }}
              />
              <button
                className="sm"
                onClick={() => void window.vpnApi.clearBrowserCookies()}
                title="Очистить куки и кеш встроенного браузера"
              >
                Очистить куки
              </button>
            </div>
            <div ref={browserMountRef} className="browser-mount">
              <div className="browser-placeholder">
                Загрузка изолированного браузера...
              </div>
            </div>
          </section>
        </div>
      ) : (
        <div className="final-view">
          {banner && <div className={`alert ${banner.type}`}>{banner.text}</div>}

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
            <button
              onClick={() => {
                setStep(4);
              }}
            >
              ← Вернуться к мастеру
            </button>
          </div>

          {finalTab === 'main' ? (
            <div className="grid-2">
              <div className="card">
                <h2>Ваша ссылка подписки</h2>
                <p className="muted">
                  Временный прокси владельца полностью отключён. Теперь вы используете только свой собственный VPN.
                </p>
                <div className="kv-row">
                  <span className="mono">{subUrl || 'Сначала укажите Gcore домен на шаге 4'}</span>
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
                      ['Свой домен', state.customDomain || '—'],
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

          <div className="card">
            <h3>Лог работы</h3>
            <div className="log-box" style={{ height: 140, borderRadius: 7 }}>
              {logs.map((l, idx) => (
                <div key={idx} className={`log-line ${l.level}`}>
                  [{l.time}] [{l.source}] {l.message}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
