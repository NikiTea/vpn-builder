const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { buildSync } = require('esbuild');

const browser = process.env.CHROME_BIN || ({
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: 'chromium',
})[process.platform];

function setup() {
  localStorage.removeItem('vpn.seenCriticalUpdate');
  localStorage.removeItem('vpn.hiddenUpdate');
  sessionStorage.clear();
  let state = {
    nodes: [
      ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
      ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
      ['192.0.2.3', 'Custom Node'],
    ],
    projectName: 'demo-test',
    mainDomain: 'pages.example.org',
    gcoreDomain: 'cdn.example.org',
    securePath: 'test',
    guestWorkerVersion: '2',
    connectionMode: 'proxy',
    connectionModeConfirmed: false,
    showTelegramOnHome: false,
    selectedNodeTag: 'auto',
    language: 'ru',
    tgProxyPort: 10808,
  };
  let status = { myVpnRunning: false, tgProxyRunning: false, bootstrapConfigured: true, bootstrapRunning: false };
  let notifyProxyStatus;
  let notifyPromptMode;
  let publishFailOnce = true;
  let notifyReconnect;
  window.deleteCalls = 0;
  window.guestCreateCalls = 0;
  window.nodeWrites = 0;
  window.publishCalls = 0;
  window.reissueCalls = 0;
  window.transferCalls = 0;
  window.directCalls = 0;
  window.ipCalls = 0;
  window.clearCookiesCalls = 0;
  window.emitProxyStatus = next => notifyProxyStatus(status = next);
  window.setPhase = phase => window.emitProxyStatus({
    ...status,
    nodeHealth: { ...status.nodeHealth, phase, checkedAt: Date.now() },
    recovery: phase === 'ready' ? {
      session: 1, phase: 'verified', scenario: 'network', mode: 'proxy', startedAt: Date.now(), elapsedMs: 0,
    } : undefined,
  });
  window.emitPromptMode = payload => notifyPromptMode?.(payload);
  window.vpnApi = {
    onLog: callback => { window.emitUpdateLog = message => callback({ source: 'app', message }); return () => {}; },
    onUpdateAvailable: callback => { window.showUpdate = callback; return () => {}; },
    onPromptConnectionMode: callback => { notifyPromptMode = callback; return () => {}; },
    onProxyStatus: callback => { notifyProxyStatus = callback; return () => {}; },
    downloadUpdate: () => new Promise(resolve => { window.finishDownload = resolve; }),
    autoTuneDpi: async () => ({
      ok: true,
      applied: { tlsFragment: 'record', utlsFingerprint: 'chrome', strictTls13: true },
      latencyMs: 95,
      testedCount: 1,
      attempts: [{ label: 'Record + Chrome + TLS 1.3', tlsFragment: 'record', utlsFingerprint: 'chrome', strictTls13: true, ok: true, latencyMs: 95 }],
      state,
      status,
    }),
    checkCfAccountHealth: async () => ({
      ok: true,
      status: 'ok',
      testWorkerOk: true,
      detail: 'Аккаунт Cloudflare активен.',
    }),
    init: async () => ({
      status,
      oauthLoggedIn: true,
      state,
      activeProfileId: 'default',
      profiles: [{ id: 'default', label: 'Очень длинное название тестового VPN профиля для проверки переполнения', ready: true }],
    }),
    onCfReconnect: callback => { notifyReconnect = callback; return () => {}; },
    cfReconnect: async accept => {
      if (!accept) throw new Error('Unexpected cancel');
      notifyReconnect('waiting');
      return true;
    },
    deleteProfile: async id => {
      if (id !== 'draft') throw new Error('Unexpected profile');
      window.deleteCalls++;
      return { ok: true, profiles: [{ id: 'default', label: 'VPN 1', ready: true }] };
    },
    listProfilesDetailed: async () => [
      ...(window.deleteCalls ? [] : [{ id: 'draft', label: 'Test Account', ready: false, active: false, nodesCount: 0 }]),
      { id: 'default', label: 'Очень длинное название тестового VPN профиля для проверки переполнения', gcoreDomain: 'cdn.example.org', nodesCount: state.nodes.length, ready: true, active: true },
    ],
    diagnoseMyVpn: async () => ({ ok: true, latencyMs: 44 }),
    checkPublicIp: async () => {
      window.ipCalls++;
      return { ok: true, countryCode: status.myVpnRunning ? 'PL' : undefined, city: status.myVpnRunning ? 'Варшава' : undefined, ip: status.myVpnRunning ? '203.0.113.42' : '198.51.100.27', viaProxy: status.myVpnRunning };
    },
    onTraffic: callback => {
      window.sendSample = callback;
      callback({ downBps: 1048576, upBps: 2048, totalDown: 0, totalUp: 0 });
      return () => {};
    },
    cleanupProfile: async (id, name) => {
      if (name || id !== 'default') throw new Error('Unexpected delete');
      return { ok: true, items: ['Pages · demo-test'], skipped: ['Gcore'], needsToken: false };
    },
    manageGuests: async (id, action) => {
      if (id !== 'default') throw new Error('Wrong profile');
      if (action.type === 'list') return { ok: true, keys: [] };
      if (action.type === 'create') {
        if (action.name !== 'Телефон' || action.minutes !== 1440 || !action.activity) throw new Error('Guest parameters');
        window.guestCreateCalls++;
        notifyReconnect('expired');
        await new Promise(resolve => {
          window.finishReconnect = () => { notifyReconnect('closed'); resolve(); };
        });
        const created = {
          id: 'a'.repeat(32), name: action.name, expiresAt: Date.now() + 86400000,
          activity: true, lastSeen: Date.now(), edge: 'AMS',
        };
        return { ok: true, created, keys: [created] };
      }
      if (action.type === 'pause') return { ok: true, keys: [{ id: action.id, name: 'Телефон', paused: action.paused,
        expiresAt: Number.MAX_SAFE_INTEGER, activity: false, metered: true, used: 100, limit: 1048576 }] };
      if (action.type === 'revoke' && action.id === 'a'.repeat(32)) return { ok: true, keys: [] };
      throw new Error('Unexpected guest request');
    },
    reissueSubscription: async (target, id) => {
      if (id !== 'default') throw new Error('Invalid profile');
      if (window.failReissue) {
        window.failReissue = false;
        return { ok: false, error: 'Ошибка перевыпуска' };
      }
      window.reissueCalls++;
      state = { ...state, securePath: 'replacement' + window.reissueCalls };
      return { ok: true, state, combinedUrl: target === 'combined' ? 'https://shared.example.org/new/combined' : undefined };
    },
    verifyVpnTransfer: async (autoDisconnect = true) => {
      window.transferCalls++;
      if (window.failNextTransfer) {
        window.failNextTransfer = false;
        if (autoDisconnect) {
          status = { ...status, myVpnRunning: false, systemProxyEnabled: false, sessionId: (status.sessionId || 1) + 1 };
          notifyProxyStatus(status);
        }
        return {
          ok: false,
          failedStage: 'upload',
          bytesDownloaded: 1048576,
          bytesUploaded: 0,
          error: 'Ошибка отправки 1 МБ: Таймаут сетевого запроса.',
          autoDisconnected: Boolean(autoDisconnect),
          status,
        };
      }
      return {
        ok: true,
        latencyMs: 44,
        downloadMs: 180,
        uploadMs: 210,
        bytesDownloaded: 1048576,
        bytesUploaded: 1048576,
        status,
      };
    },
    openHiddify: async () => ({ ok: true }),
    startMyVpn: async () => {
      if (state.connectionMode === 'tun') {
        return { ok: false, error: 'Для режима TUN требуются права администратора.', status: { ...status, myVpnRunning: false } };
      }
      status = {
        ...status,
        myVpnRunning: true,
        myVpnPort: 1080,
        systemProxyEnabled: true,
        sessionId: 1,
        nodeHealth: {
          active: { tag: 'node-1', ip: '192.0.2.1', name: 'Польша' },
          phase: 'ready', delays: { 'node-1': 44 }, reserves: 1, nodes: [],
        },
        rules: { ads: 'unavailable', geoIp: 'off' },
      };
      return { ok: true, status, state };
    },
    startCombinedVpn: async () => ({ ok: true, status: { ...status, myVpnRunning: true, combinedActive: true, sessionId: 2 }, profilesUsed: 1 }),
    publishCombinedSubscription: async () => {
      window.publishCalls++;
      if (publishFailOnce) {
        publishFailOnce = false;
        return { ok: false, error: 'Ошибка публикации теста' };
      }
      return { ok: true, url: 'https://shared.example.org/combined' };
    },
    buildCombinedSub: async () => ({ ok: true, linksText: 'vless://example', totalLinks: 1, profilesUsed: 1 }),
    retryRules: async () => {
      status = {
        ...status,
        myVpnRunning: true,
        myVpnPort: 1080,
        systemProxyEnabled: true,
        sessionId: 2,
        rules: { ads: 'active', geoIp: 'off' },
        nodeHealth: {
          mode: 'auto',
          active: { tag: 'node-1', ip: '185.158.211.186', name: '🇵🇱 Польша (Варшава)' },
          nodes: [{ tag: 'node-1', ip: '185.158.211.186', name: '🇵🇱 Польша (Варшава)' }],
          phase: 'ready',
          checkedAt: Date.now(),
          delays: { 'node-1': 42 },
          reserves: 1,
        },
      };
      return { ok: true, status, state };
    },
    connections: async () => ({
      connections: [{
        id: 'example',
        application: 'browser.exe',
        host: 'news.example.org',
        destination: '192.0.2.1:443',
        network: 'tcp',
        chain: ['node-1'],
        rule: 'domain_suffix=example.org => route(proxy)',
        upload: 1,
        download: 1,
      }],
    }),
    previewRoute: async (domain, _app, draft) => draft.vpnDomains.includes(domain) ? 'Через VPN · домен ' + domain : 'Напрямую',
    updateSecuritySettings: async patch => {
      state = { ...state, ...patch };
      return state;
    },
    stopMyVpn: async () => {
      status = { ...status, myVpnRunning: false, systemProxyEnabled: false, combinedActive: false };
      return status;
    },
    startTgProxy: async () => {
      status = { ...status, tgProxyRunning: true, tgProxyPort: 10808 };
      return { ok: true, status, state };
    },
    stopTgProxy: async () => {
      status = { ...status, tgProxyRunning: false };
      return status;
    },
    selectMyVpnNode: async tag => {
      state = { ...state, selectedNodeTag: tag };
      return { ok: true, selectedNodeTag: tag, appliedLive: true, state };
    },
    updateState: async patch => {
      window.nodeWrites++;
      state = { ...state, ...patch };
      return state;
    },
    testSub: async () => { window.directCalls++; return { ok: true, latencyMs: 42, lineCount: 1 }; },
    probeNodes: async () => state.nodes.map(([ip]) => ({ ip, ok: true, latencyMs: 43 })),
    clearBrowserCookies: async () => {
      window.clearCookiesCalls++;
      return { ok: false, error: 'Закройте окно браузера, открытое мастером, и повторите.' };
    },
    copyText: async value => { window.lastCopy = value; return true; },
    cfDeployBpb: async () => ({ ok: false, error: 'Тестовый сбой деплоя', state }),
  };
}

async function checkRenderer() {
  const button = (label, root = document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === label);
  const hasText = text => document.getElementById('root').textContent.includes(text);
  const checkOverflow = label => {
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) {
      throw new Error(`Horizontal overflow at ${label}: ${document.documentElement.scrollWidth} > ${document.documentElement.clientWidth}`);
    }
  };
  async function waitFor(condition, label = '') {
    for (let i = 0; i < 120; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Timeout: ' + (label || condition));
  }
  async function click(label, root = document) {
    await waitFor(() => button(label, root)?.disabled === false, 'button enabled: ' + label);
    button(label, root).click();
  }
  async function clickPower(expectedLabel, expectedState) {
    await waitFor(() => {
      const el = document.querySelector('.vpn-orb-btn');
      return el && !el.disabled && el.getAttribute('aria-label') === expectedLabel && el.getAttribute('data-state') === expectedState;
    }, `power button ${expectedLabel} (${expectedState})`);
    document.querySelector('.vpn-orb-btn').click();
  }

  // 1. Home screen initial layout & no Telegram card by default & no ThemeSwitch
  await waitFor(() => document.querySelector('h1')?.textContent === 'Мой VPN', 'home title');
  if (document.querySelector('.stepper')) throw new Error('Wizard stepper visible on ready home');
  if (document.querySelector('.dashboard-menu')) throw new Error('Old 6-tab sidebar still visible');
  if (document.querySelector('.theme-switch')) throw new Error('ThemeSwitch must be removed');
  if (!button('Все настройки')) throw new Error('Missing Все настройки button');
  if (!button('Профили') || !button('Устройства') || !button('Настройки')) throw new Error('Missing navigation');
  if (button('Показать QR') || hasText('/test/gcore')) throw new Error('Subscription leaked on home');
  if (hasText('Telegram прокси')) throw new Error('Telegram card must be hidden by default');
  if (window.publishCalls !== 0) throw new Error('Must not auto-publish on home load');
  await waitFor(() => hasText('198.51.100.27'), 'initial public IP');
  if (document.querySelectorAll('.connection-state').length !== 1 || !hasText('Отключено')) throw new Error('Missing single connection status');
  checkOverflow('home initial');
  const content = document.querySelector('.window-content');
  if (content.scrollHeight > content.clientHeight) throw new Error('Home scrolls while disconnected');
  document.querySelector('.home-node-probe-btn').click();
  await waitFor(() => document.querySelector('.utility-dialog[open] .check-results'), 'quick diagnostics');
  if (document.querySelector('.check-results').textContent.includes('undefined')) throw new Error('Missing node label');
  document.querySelector('.utility-dialog header button').click();
  await waitFor(() => !document.querySelector('.utility-dialog'), 'close quick check');
  const afterQuickCheck = window.directCalls;

  // 2. First-run mode choice dialog: TUN denied -> Choose Proxy fallback -> VPN connected
  await clickPower('Включить VPN', 'disconnected');
  await waitFor(() => document.querySelector('.mode-modal[open]'), 'mode dialog open');
  await click('Отмена', document.querySelector('.mode-modal[open]'));
  await waitFor(() => !document.querySelector('.mode-modal[open]'), 'mode dialog closed');
  await clickPower('Включить VPN', 'disconnected');
  await waitFor(() => document.querySelector('.mode-modal[open]'), 'mode dialog reopen');
  const modeModal = document.querySelector('.mode-modal[open]');
  [...modeModal.querySelectorAll('.mode-option-card')].find(el => el.textContent.includes('TUN')).click();
  await click('Сохранить и включить', modeModal);
  await waitFor(() => hasText('Выбрать прокси'), 'TUN denied fallback');
  await click('Выбрать прокси', modeModal);
  await waitFor(() => {
    const caption = document.querySelector('.vpn-orb-caption')?.textContent || '';
    return document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') === 'connected' && caption.includes('Подключено') && /\d{2}:\d{2}:\d{2}/.test(document.querySelector('.session-time')?.textContent || '');
  }, 'VPN running via proxy');
  await waitFor(() => hasText('Польша · Варшава') && hasText('44 мс') && hasText('203.0.113.42') &&
    document.querySelector('.home-rates')?.textContent.includes('8.4'), 'node and traffic');
  const initialLine = document.querySelector('.rate-line')?.getAttribute('d');
  window.sendSample({ downBps: 5312500, upBps: 2262500, active: true });
  await waitFor(() => hasText('42.5') && hasText('18.1') && document.querySelectorAll('.home-rates .rate-line').length === 2, 'Mbps and traffic history');
  if (!initialLine || document.querySelector('.rate-line')?.getAttribute('d') === initialLine) throw new Error('Chart did not update');
  checkOverflow('home connected');
  if (content.scrollHeight > content.clientHeight) throw new Error('Home scrolls while connected');
  const beforeDetails = window.ipCalls;
  await click('Подробнее');
  await waitFor(() => Boolean(document.querySelector('.home-diag-logs .console-drawer')), 'embedded log drawer');
  if (!hasText('Соединение работает')) throw new Error('Missing detailed connection health');
  if (window.transferCalls || window.directCalls !== afterQuickCheck || window.ipCalls !== beforeDetails) throw new Error('Passive details must not run a test');
  document.querySelector('.home-diag-logs .console-drawer-toggle').click();
  window.emitUpdateLog?.('Тестовая запись лога');
  await waitFor(() => document.querySelector('.home-diag-logs')?.textContent?.includes('Тестовая запись лога'), 'live log inside details');
  await waitFor(() => hasText('Повторить загрузку правил'), 'rules retry button');
  await click('Повторить загрузку правил');
  await waitFor(() => !hasText('Повторить загрузку правил'), 'rules recovered');

  for (const [phase, title] of [['checking', 'Проверяем связь…'], ['unavailable', 'Нет ответа через VPN'], ['offline', 'Нет сети'], ['proxy-changed', 'Системный прокси изменён']]) {
    window.setPhase(phase);
    await waitFor(() => document.querySelector('.connection-state')?.textContent === title, phase + ' headline');
    const power = document.querySelector('.vpn-orb-btn');
    if (power.disabled || power.dataset.state === 'connected') throw new Error('Unverified route shown as connected or cannot stop');
  }
  window.setPhase('ready');
  await waitFor(() => hasText('Связь восстановлена'), 'automatic recovery');
  if (window.transferCalls) throw new Error('Recovery ran a full test');
  // Full transfer failure must auto-disconnect VPN and keep the problem card visible.
  window.failNextTransfer = true;
  await click('Проверить передачу (↓ 1 МБ, ↑ 1 МБ)');
  await waitFor(() => hasText('Проверка 1 МБ не пройдена') && Boolean(document.querySelector('.home-problem-card')), 'manual test failed');
  if (window.transferCalls !== 1 || document.querySelector('.vpn-orb-btn')?.dataset.state !== 'disconnected') {
    throw new Error('Failed 1 MB test must auto-disconnect VPN and keep problem card visible');
  }
  document.querySelector('.vpn-orb-btn').click();
  await waitFor(() => document.querySelector('.vpn-orb-btn')?.dataset.state === 'connected', 'reconnect after failed check');
  await waitFor(() => !document.querySelector('.home-problem-card'), 'problem card cleared on new session');
  await waitFor(() => document.querySelector('.rate-line')?.getAttribute('d') === initialLine, 'traffic reset on reconnect');
  await click('Подробнее');
  await click('Проверить передачу (↓ 1 МБ, ↑ 1 МБ)');
  await waitFor(() => (hasText('Связь восстановлена') || hasText('Соединение работает')) && !document.querySelector('.home-problem-card'), 'retry');
  document.querySelector('.utility-dialog header button').click();
  await click('Устройства');
  if (hasText('/test/gcore')) throw new Error('Link must stay private');
  await click('Показать ссылку');
  await waitFor(() => hasText('/test/gcore'), 'link revealed');
  await click('Перевыпустить ссылку');
  await waitFor(() => document.querySelector('.confirm-modal[open]'), 'reissue confirm');
  if (document.activeElement?.textContent.trim() !== 'Отмена') throw new Error('Expected focus on cancel');
  await click('Отмена', document.querySelector('.confirm-modal[open]'));
  if (window.reissueCalls) throw new Error('Reissued without confirmation');
  window.failReissue = true;
  await click('Перевыпустить ссылку');
  await click('Перевыпустить ссылку', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => hasText('Ошибка перевыпуска'), 'failed reissue');
  document.querySelector('main > .alert .dismiss-btn').click();
  await waitFor(() => !hasText('Ошибка перевыпуска'), 'dismiss alert');
  window.failReissue = true;
  await click('Перевыпустить ссылку');
  await click('Перевыпустить ссылку', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => hasText('Ошибка перевыпуска'), 'second reissue alert');
  await click('Профили');
  await waitFor(() => !hasText('Ошибка перевыпуска') && button('Добавить профиль'), 'stale alert on profiles');
  await click('Устройства');
  await click('Показать ссылку');
  await waitFor(() => hasText('/test/gcore'), 'previous link preserved');
  await click('Перевыпустить ссылку');
  await click('Перевыпустить ссылку', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => window.reissueCalls === 1 && button('Показать ссылку'), 'link reissued');
  await click('Показать ссылку');
  await waitFor(() => hasText('/replacement1/gcore') && !hasText('/test/gcore'), 'new link');
  checkOverflow('personal devices');
  await click('Показать QR');
  await waitFor(() => document.querySelector('img[alt="QR-код подписки VPN"]'), 'personal QR visible');
  await waitFor(() => button('Happ') && button('v2rayNG'), 'mobile client presets in QR panel');
  await click('Happ');
  await waitFor(() => button('Ссылка для Happ'), 'Happ deeplink copy button');
  await click('Проверить без VPN');
  await waitFor(() => hasText('Открывается напрямую без VPN'), 'direct subscription reachability result');
  await click('Скрыть QR');
  await waitFor(() => Boolean(button('Показать QR')) && button('Показать QR').getAttribute('aria-expanded') === 'false', 'personal QR toggled closed');

  document.querySelector('.guest-access summary').click();
  await waitFor(() => hasText('Активных гостевых ключей пока нет.'), 'empty guest list');
  const nameInput = document.querySelector('.guest-form input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(nameInput, 'Телефон');
  nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('.guest-form input[type=checkbox]').click();
  await click('Создать ключ');
  await waitFor(() => document.querySelector('.cf-reconnect[open]') &&
    document.activeElement?.textContent === 'Переподключить Cloudflare', 'reconnect focused');
  checkOverflow('reconnect dialog');
  await click('Переподключить Cloudflare', document.querySelector('.cf-reconnect[open]'));
  await waitFor(() => document.querySelector('.cf-reconnect[open] h2')?.textContent === 'Ожидаем входа', 'oauth pending');
  if (nameInput.value !== 'Телефон' || window.guestCreateCalls !== 1) throw new Error('Lost request while signing in');
  window.finishReconnect();
  await waitFor(() => hasText('Узел Cloudflare AMS') && button('Копировать гостевую ссылку'), 'guest created');
  await click('Копировать гостевую ссылку');
  await waitFor(() => window.lastCopy === 'https://cdn.example.org/guest/' + 'a'.repeat(32) + '/sub#' + encodeURIComponent('Телефон'), 'guest copied without owner key');
  await click('QR-код гостя');
  await waitFor(() => document.querySelector('img[alt="QR-код гостя"]'), 'guest QR');
  checkOverflow('guest details');
  await click('Приостановить');
  await waitFor(() => hasText('На паузе') && button('Возобновить'), 'device pause');
  await click('Возобновить');
  await waitFor(() => hasText('До отзыва') && document.querySelector('.guest-key progress'), 'metered device');
  checkOverflow('metered device');
  await click('Отозвать доступ');
  await waitFor(() => document.querySelector('.confirm-modal[open]'), 'revoke guest confirm');
  await click('Отозвать доступ', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => !document.querySelector('.guest-key') && hasText('Ключ удалён.'), 'guest revoked');

  await click('Профили');
  await waitFor(() => button('Удалить VPN из облака'), 'cloud delete button in profiles');
  await click('Удалить VPN из облака');
  await waitFor(() => document.querySelector('.remove-vpn summary'), 'personal cleanup');
  document.querySelector('.remove-vpn summary').click();
  await click('Показать план удаления');
  await waitFor(() => hasText('Pages · demo-test'), 'preview only');
  if (!button('Проверить и подтвердить удаление…').disabled) throw Error('Deletion unlocked without confirmation');
  checkOverflow('delete preview');
  await click('Отмена', document.querySelector('.remove-vpn-modal[open]'));
  await waitFor(() => !document.querySelector('.remove-vpn-modal[open]'), 'cloud delete modal closed');

  // 5. Combined VPN selector (no auto-publish, error + retry publish -> Hiddify & QR)
  await click('Главная');
  const profileCombo = document.querySelector('.home-profile-select-wrap [role="combobox"]');
  if (!profileCombo.textContent.includes('Очень длинное')) throw new Error('Empty current profile');
  profileCombo.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await waitFor(() => document.querySelector('[role="listbox"]'), 'profile listbox');
  const combinedOpt = [...document.querySelectorAll('[role="option"]')].find(o => o.textContent.includes('Общий VPN'));
  if (!combinedOpt || !combinedOpt.textContent.includes('(1)')) throw new Error('Missing combined option with ready count');
  combinedOpt.click();
  await waitFor(() => profileCombo.textContent.includes('Общий VPN') && hasText('Сейчас работает личный VPN'), 'combined selected');
  checkOverflow('combined selected');
  await click('Устройства');
  await waitFor(() => hasText('Общая подписка'), 'combined view');
  if (document.querySelector('.guest-access')) throw new Error('Guest scope leaked into combined view');
  if (window.publishCalls !== 0) throw new Error('Selecting Combined VPN must not auto-publish');
  await click('Опубликовать общую ссылку');
  await waitFor(() => hasText('Ошибка публикации теста') && button('Повторить публикацию'), 'publish failure retry');
  await click('Повторить публикацию');
  await click('Показать ссылку');
  await waitFor(() => hasText('https://shared.example.org/combined') && button('Показать QR'), 'combined published');
  await click('Показать QR');
  await waitFor(() => document.querySelector('img[alt="QR-код подписки VPN"]'), 'combined QR visible');
  checkOverflow('home combined');

  await click('Перевыпустить ссылку');
  await click('Перевыпустить ссылку', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => window.reissueCalls === 2 && button('Показать ссылку'), 'combined reissued');
  await click('Показать ссылку');
  await waitFor(() => hasText('https://shared.example.org/new/combined'), 'combined new link');
  await click('Главная');
  // 6. Stop VPN and verify settings, country grouping and Telegram.
  await clickPower('Выключить VPN', 'connected');
  await waitFor(() => hasText('Отключено') && document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') === 'disconnected', 'VPN off');
  await waitFor(() => document.querySelector('.ip-readout')?.textContent === '198.51.100.27', 'direct IP after disconnect');
  if (document.querySelector('.rate-plot') || ![...document.querySelectorAll('.rate-value')].every(el => el.firstChild?.textContent.trim() === '0')) {
    throw new Error('Traffic history or nonzero speed remained after disconnect');
  }
  await click('Все настройки');
  await waitFor(() => button('← К подключению') || button('К подключению'), 'settings back button');
  if (hasText('Сканер Clean IP')) throw new Error('Manual Clean IP Scanner must be removed');
  checkOverflow('settings connection');

  // Open Technical details inside Connection tab
  document.querySelector('.ds-details summary').click();
  await waitFor(() => document.querySelectorAll('tbody tr').length === 3, '3 raw IP rows inside tech details');

  // Check country dropdown groups Poland (2 nodes -> 1 entry) + Other nodes
  const countryCombo = document.querySelector('[aria-label="Выбор страны"]');
  countryCombo.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await waitFor(() => document.querySelector('[role="listbox"]'), 'country listbox');
  const countryOptions = [...document.querySelectorAll('[role="option"]')].map(o => o.textContent.trim());
  if (countryOptions.filter(x => x.includes('Польша')).length !== 1) {
    throw new Error('Poland must appear once in country selector: ' + countryOptions.join(', '));
  }
  if (!countryOptions.some(x => x.includes('Другие узлы'))) {
    throw new Error('Custom node must group under Другие узлы: ' + countryOptions.join(', '));
  }
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => !document.querySelector('[role="listbox"]'), 'country listbox closed');

  // Start Telegram in settings and verify it appears under Devices.
  const openSection = async name => {
    if (innerWidth <= 820) {
      const mobileCombo = document.querySelector('.settings-mobile-nav [role="combobox"]');
      mobileCombo.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await waitFor(() => document.querySelector('[role="listbox"]'), 'mobile nav open');
      [...document.querySelectorAll('[role="option"]')].find(el => el.textContent.trim() === name).click();
    } else {
      await click(name);
    }
  };
  await openSection('Приложение');
  await click('Запустить Telegram SOCKS5');
  await waitFor(() => button('Остановить Telegram SOCKS5'), 'telegram started while hidden');
  await click('К подключению');
  await click('Устройства');
  await waitFor(() => hasText('Telegram прокси'), 'telegram visible on devices');
  checkOverflow('devices with telegram');
  await click('Настройки');
  await waitFor(() => button('← К подключению') || button('К подключению'), 'settings');
  await click('Профили');
  await waitFor(() => button('Добавить профиль') && button('Изменить настройку'), 'profiles screen');
  const trash = document.querySelector('[aria-label="Удалить профиль Test Account"]');
  await waitFor(() => trash && !trash.disabled, 'delete incomplete profile');
  checkOverflow('profiles');
  trash.click();
  await waitFor(() => document.querySelector('.profiles-screen dialog[open]'), 'deletion confirm');
  await click('Отмена', document.querySelector('.profiles-screen dialog[open]'));
  await waitFor(() => !document.querySelector('.profiles-screen dialog[open]'), 'deletion cancelled');
  if (window.deleteCalls) throw new Error('Deleted before confirmation');
  trash.click();
  await waitFor(() => document.querySelector('.profiles-screen dialog[open]'), 'deletion confirm reopen');
  await click('Удалить профиль', document.querySelector('.profiles-screen dialog[open]'));
  await waitFor(() => window.deleteCalls === 1 && !hasText('Test Account'), 'profile deleted');
  await click('Изменить настройку');
  await waitFor(() => document.querySelectorAll('.step').length === 4, 'wizard open');
  if (document.querySelector('.app-footer-bar')) throw new Error('Wizard footer Мои VPN must be removed');
  document.querySelectorAll('.step')[0].click();
  await waitFor(() => button('К моему VPN'), 'return to my vpn button on step 1');
  if (document.querySelector('.wizard-card-top .wizard-cookie-btn')) {
    throw new Error('Cookie button must NOT be in wizard hero header on step 1');
  }
  const cookieBtn = document.querySelector('.wizard-return-row .wizard-cookie-btn');
  if (!cookieBtn) throw new Error('Missing cookie button in bottom return row on step 1');
  cookieBtn.click();
  await waitFor(() => document.querySelector('.confirm-modal[open]'), 'cookie confirm modal open');
  if (document.activeElement?.textContent.trim() !== 'Отмена') {
    throw new Error('Initial focus in cookie confirmation must be on Отмена');
  }
  await click('Отмена', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => !document.querySelector('.confirm-modal[open]'), 'cookie confirm canceled');

  // Step 2: no sliders/cookie button, install log visible, failure shows retry
  document.querySelectorAll('.step')[1].click();
  await waitFor(() => hasText('Журнал установки'), 'step 2 install log');
  if (document.querySelector('.wizard-proxy-btn') || document.querySelector('.wizard-cookie-btn')) {
    throw new Error('Step 2 must not show sliders or cookie button');
  }
  await click('Установить заново');
  await waitFor(() => hasText('Тестовый сбой деплоя'), 'step 2 deploy error');
  checkOverflow('wizard step 2');

  // Step 3: cookie button present in bottom action row (not header), busy error preserves gcoreInput
  document.querySelectorAll('.step')[2].click();
  await waitFor(() => document.querySelector('.wizard-gcore-actions .wizard-cookie-btn'), 'cookie button on step 3 bottom row');
  if (document.querySelector('.wizard-card-top .wizard-cookie-btn')) {
    throw new Error('Cookie button must NOT be in wizard header on step 3');
  }
  const domainInput = document.querySelector('input[placeholder="myname.gcorecdn.com"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(domainInput, 'keepme.gcorecdn.com');
  domainInput.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('.wizard-gcore-actions .wizard-cookie-btn').click();
  await waitFor(() => document.querySelector('.confirm-modal[open]'), 'step 3 cookie modal');
  await click('Очистить', document.querySelector('.confirm-modal[open]'));
  await waitFor(() => hasText('Закройте окно браузера, открытое мастером, и повторите.'), 'busy cookie error');
  if (domainInput.value !== 'keepme.gcorecdn.com') {
    throw new Error('Failed cookie clear wiped step 3 domain input');
  }
  checkOverflow('wizard step 3');
  document.querySelectorAll('.step')[3].click();
  await waitFor(() => !document.querySelector('main > .alert'), 'alert cleared on navigation');
  await click('Устройства');
  if (hasText('Закройте окно браузера, открытое мастером, и повторите.')) throw new Error('Stale alert');
}

const dir = path.resolve('node_modules/.cache/vpn-builder-ui-test');
fs.mkdirSync(dir, { recursive: true });
buildSync({
  entryPoints: ['src/renderer/src/main.tsx'],
  outfile: path.join(dir, 'ui.js'),
  bundle: true,
  jsx: 'automatic',
  loader: { '.woff2': 'dataurl', '.jpg': 'empty', '.png': 'empty', '.webp': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
});
const file = path.join(dir, 'test.html');
fs.writeFileSync(file, [
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="ui.css"><div id="root"></div>',
  '<script>(' + setup + ')()</script><script src="ui.js"></script>',
  '<script>(' + checkRenderer + ')().then(() => report("PASS"), error => report(error.message));',
  'function report(result) { document.title = result; if (parent !== window) parent.postMessage(result, "*"); }</script>',
].join('\n'));
const phone = path.join(dir, 'phone.html');
fs.writeFileSync(phone, [
  '<!doctype html><meta charset="utf-8"><title>Pending</title>',
  '<script>addEventListener("message", event => { if (event.source === frames[0]) document.title = event.data; });</script>',
  '<iframe title="Phone viewport" width="390" height="640" src="test.html?width=390"></iframe>',
].join('\n'));
for (const width of [390, 780, 1280]) {
  const html = execFileSync(browser, [
    '--headless', '--lang=ru-RU', '--disable-extensions', '--force-prefers-reduced-motion', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
    '--window-size=' + Math.max(width, 780) + ',900', '--user-data-dir=' + path.join(dir, 'profile'),
    '--virtual-time-budget=15000', '--dump-dom', pathToFileURL(width === 390 ? phone : file).href,
  ], { encoding: 'utf8', windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1], 'PASS');
  console.log('PASS at ' + width + 'px: home, mode dialog, diagnostics, QR, combined publish, settings (7 sections), telegram, wizard cookie & install log');
}
