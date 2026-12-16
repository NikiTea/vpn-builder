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
  const state = {
    nodes: [['192.0.2.1', 'Example']],
    mainDomain: 'pages.example.org',
    gcoreDomain: 'cdn.example.org',
    securePath: 'test',
  };
  window.vpnApi = {
    onLog: () => () => {},
    onProxyStatus: () => () => {},
    init: async () => ({ status: {}, oauthLoggedIn: true, state }),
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
  await waitFor(() => document.querySelectorAll('.step').length === 4);
  document.querySelectorAll('.step')[3].click();
  await click('Проверить подписку и IP напрямую');
  await waitFor(() => hasText('42 мс'));
  await click('Настройки и IP');
  await waitFor(() => hasText('43 мс'));
  const input = document.querySelector('input[aria-label="Новый Gcore IPv4"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '192.0.2.2');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(() => !button('Добавить').disabled);
  await click('Обновить воркер с этими IP');
  await waitFor(() => document.querySelector('tbody button').disabled);
  if (!button('Добавить').disabled) throw new Error('Add remained enabled');
  window.finishDeploy();
  await waitFor(() => !document.querySelector('tbody button').disabled);
  if (hasText('43 мс')) throw new Error('Old latency remained visible');
  await click('Подписка и запуск');
  await waitFor(() => hasText('Ваша ссылка подписки'));
  if (hasText('42 мс')) throw new Error('Old subscription result remained visible');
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
  '<!doctype html><meta charset="utf-8"><div id="root"></div>',
  '<script>(' + setup + ')()</script><script src="ui.js"></script>',
  '<script>(' + checkRenderer + ')().then(() => document.title = "PASS", error => document.title = error.message)</script>',
].join('\n'));
const html = execFileSync(browser, [
  '--headless', '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
  '--user-data-dir=' + path.join(dir, 'profile'), '--virtual-time-budget=5000', '--dump-dom',
  pathToFileURL(file).href,
], { encoding: 'utf8', windowsHide: true, timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1], 'PASS');
console.log('PASS: node edits locked during publish, previous test results cleared');
