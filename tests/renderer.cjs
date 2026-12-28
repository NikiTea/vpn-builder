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
    mainDomain: 'pages.example.org',
    gcoreDomain: 'cdn.example.org',
    securePath: 'test',
    connectionMode: 'proxy',
    connectionModeConfirmed: false,
    showTelegramOnHome: false,
    selectedNodeTag: 'auto',
    tgProxyPort: 10808,
  };
  let status = { myVpnRunning: false, tgProxyRunning: false, bootstrapConfigured: true, bootstrapRunning: false };
  let notifyProxyStatus;
  let notifyPromptMode;
  let publishFailOnce = true;
  window.nodeWrites = 0;
  window.publishCalls = 0;
  window.clearCookiesCalls = 0;
  window.emitProxyStatus = next => notifyProxyStatus(status = next);
  window.emitPromptMode = payload => notifyPromptMode?.(payload);
  window.vpnApi = {
    onLog: callback => { window.emitUpdateLog = message => callback({ source: 'app', message }); return () => {}; },
    onUpdateAvailable: callback => { window.showUpdate = callback; return () => {}; },
    onPromptConnectionMode: callback => { notifyPromptMode = callback; return () => {}; },
    onProxyStatus: callback => { notifyProxyStatus = callback; return () => {}; },
    downloadUpdate: () => new Promise(resolve => { window.finishDownload = resolve; }),
    init: async () => ({
      status,
      oauthLoggedIn: true,
      state,
      activeProfileId: 'default',
      profiles: [{ id: 'default', label: 'Очень длинное название тестового VPN профиля для проверки переполнения', ready: true }],
    }),
    listProfilesDetailed: async () => [
      { id: 'default', label: 'Очень длинное название тестового VPN профиля для проверки переполнения', gcoreDomain: 'cdn.example.org', nodesCount: state.nodes.length, ready: true, active: true },
    ],
    diagnoseMyVpn: async () => ({ ok: true, latencyMs: 44 }),
    verifyVpnTransfer: async (autoDisconnect = false) => {
      if (window.failNextTransfer) {
        window.failNextTransfer = false;
        if (autoDisconnect) {
          status = { ...status, myVpnRunning: false, systemProxyEnabled: false, combinedActive: false };
          notifyProxyStatus?.(status);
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
    testSub: async () => ({ ok: true, latencyMs: 42, lineCount: 1 }),
    probeNodes: async () => state.nodes.map(([ip]) => ({ ip, ok: true, latencyMs: 43 })),
    clearBrowserCookies: async () => {
      window.clearCookiesCalls++;
      return { ok: false, error: 'Закройте окно браузера, открытое мастером, и повторите.' };
    },
    copyText: async () => true,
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
  if (!button('Мои VPN')) throw new Error('Missing Мои VPN button');
  if (hasText('Telegram прокси')) throw new Error('Telegram card must be hidden by default');
  if (window.publishCalls !== 0) throw new Error('Must not auto-publish on home load');
  checkOverflow('home initial');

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
    return document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') === 'connected' && caption.includes('VPN включён') && /\d{2}:\d{2}:\d{2}/.test(caption);
  }, 'VPN running via proxy');
  await waitFor(() => hasText('Запрос через VPN прошёл · 44 мс'), 'tunnel check ping success');
  const diagSummaryText = document.querySelector('.home-diag-summary')?.textContent || '';
  if (/\d{2}:\d{2}/.test(diagSummaryText)) {
    throw new Error('Diagnostic summary must show ping instead of clock timestamp: ' + diagSummaryText);
  }
  checkOverflow('home connected');

  // 3. Inline diagnostics ("Подробнее") + 3 rows + embedded live logs + rules retry
  await click('Подробнее');
  await waitFor(() => hasText('Подписка') && hasText('Узел') && hasText('Запрос через VPN'), '3 diag rows');
  await waitFor(() => Boolean(document.querySelector('.home-diag-logs .console-drawer')), 'embedded log drawer');
  window.emitUpdateLog?.('Тестовая запись лога');
  await waitFor(() => document.querySelector('.home-diag-logs')?.textContent?.includes('Тестовая запись лога'), 'live log inside details');
  await waitFor(() => hasText('Повторить загрузку правил'), 'rules retry button');
  await click('Повторить загрузку правил');
  await waitFor(() => !hasText('Повторить загрузку правил'), 'rules recovered');

  // 3b. Auto-disconnect on 1 MB upload failure must turn orb OFF and clear checking state
  await clickPower('Выключить VPN', 'connected');
  await waitFor(() => document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') === 'disconnected', 'VPN stopped before fail test');
  window.failNextTransfer = true;
  await clickPower('Включить VPN', 'disconnected');
  await waitFor(() => hasText('VPN отключён автоматически · проверка 1 МБ не пройдена'), 'auto-disconnect problem badge');
  if (document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') !== 'disconnected') {
    throw new Error('Orb must be disconnected after 1 MB auto-disconnect, got: ' + document.querySelector('.vpn-orb-btn')?.getAttribute('data-state'));
  }
  if (hasText('Проверяем связь (1 МБ туда и обратно)')) {
    throw new Error('Bottom strip must not stay stuck on checking after auto-disconnect');
  }
  // Click "Исправить автоматически" -> auto-fixes TLS/node and reconnects cleanly
  await click('Исправить автоматически');
  await waitFor(() => document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') === 'connected', 'VPN reconnected after auto-fix');
  await waitFor(() => hasText('Запрос через VPN прошёл · 44 мс'), 'tunnel check restored after auto-fix');

  // 4. Subscription QR toggle (personal)
  await click('Показать QR');
  await waitFor(() => document.querySelector('img[alt="QR-код подписки VPN"]'), 'personal QR visible');
  await click('Скрыть QR');
  await waitFor(() => Boolean(button('Показать QR')) && button('Показать QR').getAttribute('aria-expanded') === 'false', 'personal QR toggled closed');

  // 5. Combined VPN selector (no auto-publish, error + retry publish -> Hiddify & QR)
  const profileCombo = document.querySelector('.home-profile-select-wrap [role="combobox"]');
  profileCombo.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await waitFor(() => document.querySelector('[role="listbox"]'), 'profile listbox open');
  [...document.querySelectorAll('[role="option"]')].find(el => el.textContent.includes('Общий VPN')).click();
  await waitFor(() => hasText('Общая подписка') && hasText('Готовых профилей:'), 'combined view');
  if (window.publishCalls !== 0) throw new Error('Selecting Combined VPN must not auto-publish');
  await click('Опубликовать общую ссылку');
  await waitFor(() => hasText('Ошибка публикации теста') && button('Повторить публикацию'), 'publish failure retry');
  await click('Повторить публикацию');
  await waitFor(() => hasText('https://shared.example.org/combined') && button('Показать QR'), 'combined published');
  await click('Показать QR');
  await waitFor(() => document.querySelector('img[alt="QR-код подписки VPN"]'), 'combined QR visible');
  checkOverflow('home combined');

  // 6. Stop VPN & verify Settings (7 sections, Country grouping, no manual scanner, Telegram toggle)
  await clickPower('Выключить VPN', 'connected');
  await waitFor(() => hasText('VPN выключен') && document.querySelector('.vpn-orb-btn')?.getAttribute('data-state') === 'disconnected', 'VPN off');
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

  // Open App section -> start Telegram while hidden -> enable "Показывать на главной"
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
  const showTgCheckbox = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Показывать на главной')).querySelector('input');
  showTgCheckbox.click();
  await click('К подключению');
  await waitFor(() => hasText('Telegram прокси'), 'telegram card visible on home');
  checkOverflow('home with telegram');

  // 7. Profiles screen -> Edit setup -> Wizard steps 1/2/3 cookie confirmation + install log + no footer
  await click('Мои VPN');
  await waitFor(() => button('Добавить профиль') && button('Изменить настройку'), 'profiles screen');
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
}

const dir = path.resolve('node_modules/.cache/vpn-builder-ui-test');
fs.mkdirSync(dir, { recursive: true });
buildSync({
  entryPoints: ['src/renderer/src/main.tsx'],
  outfile: path.join(dir, 'ui.js'),
  bundle: true,
  jsx: 'automatic',
  loader: { '.jpg': 'empty', '.png': 'empty' },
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
  '<iframe title="Phone viewport" width="390" height="800" src="test.html?width=390"></iframe>',
].join('\n'));
for (const width of [390, 780, 1280]) {
  const html = execFileSync(browser, [
    '--headless', '--disable-extensions', '--force-prefers-reduced-motion', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
    '--window-size=' + Math.max(width, 780) + ',900', '--user-data-dir=' + path.join(dir, 'profile'),
    '--virtual-time-budget=8000', '--dump-dom', pathToFileURL(width === 390 ? phone : file).href,
  ], { encoding: 'utf8', windowsHide: true, timeout: 40000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1], 'PASS');
  console.log('PASS at ' + width + 'px: home, mode dialog, diagnostics, QR, combined publish, settings (7 sections), telegram, wizard cookie & install log');
}
