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
  let state = {
    nodes: [['192.0.2.1', 'Example'], ['192.0.2.3', 'Other']],
    mainDomain: 'pages.example.org',
    gcoreDomain: 'cdn.example.org',
    securePath: 'test',
  };
  let status = { myVpnRunning: false };
  let trials = null;
  let notifyProxyStatus;
  window.nodeWrites = 0;
  window.emitProxyStatus = next => notifyProxyStatus(status = next);
  window.vpnApi = {
    onLog: callback => { window.emitUpdateLog = message => callback({ source: 'app', message }); return () => {}; },
    onUpdateAvailable: callback => { window.showUpdate = callback; return () => {}; },
    downloadUpdate: () => new Promise(resolve => { window.finishDownload = resolve; }),
    onProxyStatus: callback => { notifyProxyStatus = callback; return () => {}; },
    init: async () => ({
      status, oauthLoggedIn: true, state,
      activeProfileId: 'default', profiles: [{ id: 'default', label: 'Тестовый профиль', ready: true }],
    }),
    openHiddify: async () => ({ ok: true }),
    startMyVpn: async () => ({ ok: true, status: {
      myVpnRunning: true, myVpnPort: 1080, systemProxyEnabled: true, sessionId: 1,
      rules: { ads: 'unavailable', geoIp: 'off' },
    } }),
    retryRules: async () => ({ ok: true, status: {
      myVpnRunning: true, myVpnPort: 1080, systemProxyEnabled: true, sessionId: 2,
      rules: { ads: 'active', geoIp: 'off' },
      nodeHealth: {
        mode: 'auto', active: { tag: 'node-1', ip: '192.0.2.1', name: 'Основной' },
        nodes: [{ tag: 'node-1', ip: '192.0.2.1', name: 'Основной' }],
        phase: 'ready', checkedAt: Date.now(), delays: { 'node-1': 42 }, reserves: 0,
      },
    } }),
    connections: async (_session, id) => {
      if (id) window.closedConnection = id;
      return { connections: window.closedConnection ? [] : [{
        id: 'example', application: 'browser.exe', host: 'news.example.org', destination: '192.0.2.1:443',
        network: 'tcp', chain: ['node-1'], rule: 'domain_suffix=example.org => route(proxy)', upload: 1, download: 1,
      }] };
    },
    previewRoute: async (domain, app, draft) => draft.vpnDomains.includes(domain) ? 'Через VPN · домен ' + domain : 'Напрямую',
    updateSecuritySettings: async patch => (state = { ...state, ...patch }),
    stopMyVpn: async () => ({ myVpnRunning: false }),
    selectMyVpnNode: async (tag) => {
      state = { ...state, selectedNodeTag: tag };
      return { ok: true, selectedNodeTag: tag, appliedLive: true, state };
    },
    updateState: async patch => {
      window.nodeWrites++;
      state = { ...state, ...patch };
      return state;
    },
    restoreState: async (nodes = state.nodes) => {
      state = { ...state, nodes, gcoreDomain: 'restored.example.org' };
      return { ok: true, state };
    },
    testSub: async () => ({ ok: true, latencyMs: 42, lineCount: 1 }),
    probeNodes: async () => [{ ip: state.nodes[0][0], ok: true, latencyMs: 43 }],
    cfDeployBpb: () => new Promise(resolve => {
      window.finishDeploy = () => resolve({ ok: true, state });
    }),
  };
}

async function checkRenderer() {
  const button = label => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === label);
  const hasText = text => document.getElementById('root').textContent.includes(text);
  const expectedWidth = new URLSearchParams(location.search).get('width');
  if (expectedWidth && innerWidth !== Number(expectedWidth)) throw new Error('Unexpected viewport ' + innerWidth);
  async function waitFor(condition) {
    for (let i = 0; i < 100; i++) {
      if (condition()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Timeout: ' + condition);
  }
  async function click(label) {
    await waitFor(() => button(label)?.disabled === false);
    button(label).click();
  }
  await waitFor(() => document.querySelector('h1')?.textContent === 'Мой VPN');
  if (!hasText('Тестовый профиль') || document.querySelector('.stepper')) {
    throw new Error('Configured profile did not open its dashboard');
  }
  await waitFor(() => document.querySelector('img[alt="QR-код подписки VPN"]'));
  window.showUpdate({ updateAvailable: true, severity: 'important', currentVersion: '1', latestVersion: '2', downloadAsset: {} });
  await new Promise(resolve => setTimeout(resolve, 30));
  if (document.querySelector('.update-banner')) throw new Error('Noncritical startup banner');
  const critical = { ok: true, updateAvailable: true, severity: 'critical', currentVersion: '1', latestVersion: '3', downloadAsset: {} };
  window.showUpdate(critical);
  await click('Скачать и установить');
  window.emitUpdateLog('Обновление · Получено 2.0 МБ');
  await waitFor(() => button('Скачиваем…')?.disabled && hasText('Получено 2.0 МБ'));
  window.finishDownload({ ok: false, error: 'Сервер обновлений не ответил' });
  await waitFor(() => document.querySelector('.update-banner').textContent.includes('Сервер обновлений не ответил'));
  await click('Скачать и установить');
  window.finishDownload({ ok: true, sha256Verified: true });
  await waitFor(() => hasText('Обновление скачано.'));
  document.querySelector('[aria-label="Скрыть уведомление об обновлении"]').click();
  window.showUpdate({ ...critical });
  await waitFor(() => !document.querySelector('.update-banner'));
  await click('Открыть в Hiddify');
  await waitFor(() => hasText('Подтвердите добавление профиля'));
  await click('Проверить подключение');
  await waitFor(() => hasText('42 мс'));
  if (!hasText('Запустите VPN для проверки')) throw new Error('Proxy test not marked as skipped');
  await click('Настройки и IP');
  await waitFor(() => hasText('43 мс'));
  await click('Резервная копия и обновления');
  await waitFor(() => button('Восстановить из копии'));
  const restore = window.vpnApi.restoreState;
  window.vpnApi.restoreState = async () => ({ ok: false, error: 'Ошибка копии' });
  await click('Восстановить из копии');
  await waitFor(() => hasText('Ошибка копии'));
  await click('Подключение и Gcore IP');
  if (!hasText('43 мс')) throw new Error('Failed restore cleared latency');
  await click('Резервная копия и обновления');
  window.vpnApi.restoreState = restore;
  await click('Восстановить из копии');
  await waitFor(() => hasText('Конфигурация восстановлена'));
  await click('Подключение и Gcore IP');
  if (hasText('43 мс')) throw new Error('Old latency remained after restore');
  await click('К подключению');
  await waitFor(() => hasText('restored.example.org'));
  if (hasText('42 мс')) throw new Error('Old subscription result remained after restore');
  await click('Проверить подключение');
  await waitFor(() => hasText('42 мс'));
  await click('Настройки и IP');
  await waitFor(() => hasText('43 мс'));
  const ipField = () => document.querySelector('input[aria-label="Новый Gcore IPv4"]');
  function enterIp(ip) {
    const input = ipField();
    input.focus();
    if (document.activeElement !== input || getComputedStyle(input).outlineStyle === 'none') {
      throw new Error('IP input lacks visible focus');
    }
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ip);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  enterIp('192.0.2.2');
  await waitFor(() => !button('Добавить').disabled);
  await click('Обновить воркер с этими IP');
  await waitFor(() => document.querySelector('tbody button').disabled);
  if (!button('Добавить').disabled) throw new Error('Add remained enabled');
  window.finishDeploy();
  await waitFor(() => !document.querySelector('tbody button').disabled);
  if (hasText('43 мс')) throw new Error('Old latency remained visible');
  await click('К подключению');
  await waitFor(() => hasText('Ваша ссылка подписки'));
  if (hasText('42 мс')) throw new Error('Old subscription result remained visible');
  await click('Настройки и IP');
  const rows = () => document.querySelectorAll('tbody tr');
  await waitFor(() => rows().length === 2);
  const input = ipField();
  rows()[1].querySelector('button').click();
  await waitFor(() => rows().length === 1 && !button('Добавить').disabled);
  const last = document.querySelector('tbody button');
  if (!last.disabled || !hasText('сначала добавьте новый')) throw new Error('Last node removal not guarded');
  last.click();
  for (const invalid of ['192.168.001.001', '192.00.2.1', '192.0.2.256', '192.0.2']) {
    enterIp(invalid);
    await waitFor(() => input.getAttribute('aria-invalid') === 'false');
    await click('Добавить');
    await waitFor(() => input.getAttribute('aria-invalid') === 'true');
    if (!hasText('без ведущих нулей') || input.value !== invalid || window.nodeWrites !== 1) {
      throw new Error('Invalid IP handling failed for ' + invalid);
    }
  }
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) throw new Error('Settings overflow');
  enterIp('192.0.2.255');
  await click('Добавить');
  await waitFor(() => rows().length === 2 && !last.disabled);
  if (!hasText('192.0.2.255') || hasText('без ведущих нулей')) throw new Error('IP correction failed');
  window.vpnApi.restoreState = () => restore([]);
  await click('Резервная копия и обновления');
  await click('Восстановить из копии');
  await click('Подключение и Gcore IP');
  await waitFor(() => rows().length === 0 && hasText('Добавьте IP-адрес Gcore'));
  await click('К подключению');
  await waitFor(() => button('Запустить мой VPN')?.disabled && button('Запустить Telegram SOCKS5')?.disabled);
  await click('Настройки и IP');
  await waitFor(() => ipField());
  enterIp('192.0.2.1');
  await click('Добавить');
  await waitFor(() => rows().length === 1);
  await click('К подключению');
  await waitFor(() => button('Запустить мой VPN')?.disabled === false && button('Запустить Telegram SOCKS5')?.disabled === false);
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) throw new Error('Dashboard overflow');

  const start = button('Запустить мой VPN');
  start.focus();
  if (document.activeElement !== start || getComputedStyle(start).outlineStyle === 'none') throw new Error('VPN button lacks visible focus');
  await click('Запустить мой VPN');
  await waitFor(() => hasText('Локальный прокси подключён'));
  await waitFor(() => hasText('Список недоступен'));
  await click('Повторить загрузку');
  await waitFor(() => hasText('Блокировка рекламы · Включена'));
  await waitFor(() => document.querySelector('.vpn-active-node')?.textContent.includes('Основной'));
  const backup = { tag: 'p2-n1', ip: '192.0.2.9', name: 'Резервный узел' };
  window.emitProxyStatus({
    myVpnRunning: true, myVpnPort: 1080, systemProxyEnabled: true, sessionId: 2, combinedActive: true,
    nodeHealth: { mode: 'auto', active: backup, nodes: [backup], phase: 'ready', checkedAt: Date.now(),
      delays: { 'p2-n1': 65 }, reserves: 1 },
  });
  await waitFor(() => hasText('Резервный узел') && hasText('65 мс') && hasText('Резервов · 1'));
  const trigger = document.querySelector('.vpn-connection [role="combobox"]');
  trigger.scrollIntoView({ block: 'center' });
  trigger.focus();
  const before = trigger.getBoundingClientRect();
  const scrollBefore = window.scrollY;
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await waitFor(() => document.querySelector('[role="listbox"]') && document.body.hasAttribute('data-scroll-locked'));
  const after = trigger.getBoundingClientRect();
  if ([ 'left', 'top', 'width' ].some(key => Math.abs(before[key] - after[key]) > 1) || window.scrollY !== scrollBefore) {
    throw new Error('Opening a select moved the page');
  }
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => !document.querySelector('[role="listbox"]'));
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth) throw new Error('Node status overflow');
  window.vpnApi.serviceNode = async () => ({ ok: true, results: [{ tag: 'p2-n1', ok: true, latencyMs: 90 }] });
  document.querySelector('.vpn-service-picker summary').click();
  await click('YouTube');
  await waitFor(() => hasText('Выбран доступный узел') && hasText('90 мс'));
  await click('Соединения');
  await waitFor(() => hasText('browser.exe') && hasText('Правило сайта'));
  await click('Изменить правило');
  await waitFor(() => document.querySelector('.site-rules input')?.value === 'news.example.org');
  await click('В список VPN');
  await click('Проверить маршрут');
  await waitFor(() => hasText('Через VPN · домен news.example.org'));
  await click('Сохранить правила сайтов');
  await click('Соединения');
  await click('Закрыть');
  await waitFor(() => window.closedConnection === 'example' && hasText('Откройте сайт или приложение'));
  await click('К подключению');
  window.vpnApi.diagnoseMyVpn = () => new Promise(resolve => {
    window.finishProxyCheck = resolve;
  });
  window.vpnApi.probeNodes = async () => { throw new Error('IPC failed'); };
  await click('Проверить подключение');
  await waitFor(() => button('Проверить подключение').getAttribute('aria-busy') === 'true');
  window.finishProxyCheck({ ok: false, error: 'Таймаут подключения' });
  await waitFor(() => hasText('42 мс') && hasText('Не удалось проверить узлы') && hasText('Таймаут подключения'));
  window.vpnApi.diagnoseMyVpn = async () => ({ ok: true, latencyMs: 66 });
  await click('Проверить подключение');
  await waitFor(() => hasText('Ответ получен · 66 мс'));
  window.vpnApi.diagnosePath = async () => [
    { label: 'DNS', status: 'ok', detail: 'Публичный DNS подтверждён' },
    { label: 'Сертификат Gcore', status: 'ok', detail: 'Сертификат подтверждён' },
    { label: 'Подписка BPB', status: 'ok', detail: 'Подписка доступна' },
    { label: 'WebSocket', status: 'fail', detail: 'Проверьте WebSockets в Gcore' },
  ];
  await click('Проверить подключение');
  await waitFor(() => hasText('Проверьте WebSockets в Gcore') && hasText('Запрос через туннель'));
  delete window.vpnApi.diagnosePath;
  window.emitProxyStatus({ myVpnRunning: false, reconnecting: true, recovery: {
    scenario: 'process-exit', phase: 'retrying', attempt: 1, session: 8, version: 'test', mode: 'proxy', language: 'ru',
    raw: 'secret-token',
  } });
  await waitFor(() => hasText('Переподключаемся…'));
  document.querySelector('.vpn-connection details summary').click();
  let copiedReport;
  window.vpnApi.copyText = async value => { copiedReport = value; return true; };
  await click('Скопировать отчёт');
  await waitFor(() => hasText('Скопировано'));
  if (!copiedReport.includes('process-exit') || copiedReport.includes('secret-token')) throw new Error('Invalid recovery report');
  await waitFor(() => hasText('Переподключение') && !hasText('66 мс'));
  await click('Отменить переподключение');
  await waitFor(() => hasText('VPN выключен'));
  await click('К мастеру');
  await waitFor(() => document.querySelectorAll('.step').length === 4);
  document.querySelectorAll('.step')[3].click();
  await waitFor(() => document.querySelector('h1')?.textContent === 'Мой VPN');
}

const dir = path.resolve('node_modules/.cache/vpn-builder-ui-test');
fs.mkdirSync(dir, { recursive: true });
buildSync({
  entryPoints: ['src/renderer/src/main.tsx'],
  outfile: path.join(dir, 'ui.js'),
  bundle: true,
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
    '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(width === 390 ? phone : file).href,
  ], { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1], 'PASS');
  console.log('PASS at ' + width + 'px: VPN dashboard, rules, connections, diagnostics, restore, publish and node editing');
}
