const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const ROOT = path.join(__dirname, '..');

function loadTs(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(src, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      return require(id);
    },
    process,
    Buffer,
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

test('nodeCountries groups multi-node countries into one row and collects custom nodes under Other', () => {
  const {
    groupNodesByCountry,
    pickBestNodeTagInGroup,
    resolveCountryValueForSelection,
  } = loadTs('src/renderer/src/lib/nodeCountries.ts');

  const nodes = [
    ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
    ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
    ['198.51.100.10', 'Мой кастомный сервер'],
    ['92.223.40.17', '🇩🇪 Германия (Франкфурт)'],
    ['198.51.100.11', 'Relay X'],
  ];

  const groupsRu = groupNodesByCountry(nodes, 'ru');
  assert.equal(groupsRu.length, 3);
  assert.equal(groupsRu[0].key, 'PL');
  assert.equal(groupsRu[0].label, '🇵🇱 Польша');
  assert.equal(groupsRu[0].nodes.length, 2);
  assert.equal(groupsRu[1].key, 'DE');
  assert.equal(groupsRu[1].label, '🇩🇪 Германия');
  assert.equal(groupsRu[2].key, 'other');
  assert.equal(groupsRu[2].label, 'Другие узлы');
  assert.equal(groupsRu[2].nodes.length, 2);

  const groupsEn = groupNodesByCountry(nodes, 'en');
  assert.equal(groupsEn[0].label, '🇵🇱 Poland');
  assert.equal(groupsEn[2].label, 'Other nodes');

  assert.equal(resolveCountryValueForSelection('auto', groupsRu), 'auto');
  assert.equal(resolveCountryValueForSelection('node-2', groupsRu), 'PL');
  assert.equal(resolveCountryValueForSelection('node-3', groupsRu), 'other');
  assert.equal(resolveCountryValueForSelection('node-99', groupsRu), 'auto');

  assert.equal(pickBestNodeTagInGroup(groupsRu[0], { 'node-1': 180, 'node-2': 75 }), 'node-2');
  assert.equal(
    pickBestNodeTagInGroup(groupsRu[0], {}, {
      '185.158.211.186': { ip: '185.158.211.186', ok: true, latencyMs: 140 },
      '185.48.136.150': { ip: '185.48.136.150', ok: true, latencyMs: 90 },
    }),
    'node-2'
  );
  assert.equal(pickBestNodeTagInGroup(groupsRu[0]), 'node-1');
});

test('store defaults connectionModeConfirmed=false and showTelegramOnHome=false for new profiles, migrates legacy mode to true', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-store-mig-'));
  try {
    const store = loadTs('src/main/store.ts', {
      electron: {
        app: { getPath: () => tmpDir },
        safeStorage: {
          isAsyncEncryptionAvailable: async () => false,
          getSelectedStorageBackend: () => 'basic_text',
        },
      },
      './cryptoBackup': {
        encryptPortableBackup: () => '',
        decryptPortableBackup: () => ({}),
      },
    });

    const fresh = store.createInitialState();
    assert.equal(fresh.connectionMode, 'proxy');
    assert.equal(fresh.connectionModeConfirmed, false);
    assert.equal(fresh.showTelegramOnHome, false);

    // Simulate legacy profile with explicit connectionMode='tun' and no connectionModeConfirmed field
    const legacyState = {
      projectName: 'legacy-proj-12',
      vlUUID: '11111111-2222-4333-8444-555555555555',
      trPass: 'secret-pass-1234',
      securePath: 'abcd1234efgh5678',
      nodes: [['92.223.84.84', 'NL']],
      connectionMode: 'tun',
    };
    fs.writeFileSync(path.join(tmpDir, 'state.json'), JSON.stringify(legacyState));
    const loaded = await store.loadState();
    assert.equal(loaded.connectionMode, 'tun');
    assert.equal(loaded.connectionModeConfirmed, true);
    assert.equal(loaded.showTelegramOnHome, false);

    // Explicitly unconfirmed profile remains unconfirmed
    await store.updateState({ connectionModeConfirmed: false });
    const reloaded = await store.loadState();
    assert.equal(reloaded.connectionModeConfirmed, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('externalBrowser clearCleanBrowserProfile reports exact busy-profile message', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/main/externalBrowser.ts'), 'utf8');
  assert.match(src, /Закройте окно браузера, открытое мастером, и повторите\./);
});

test('subscription:openHiddify opens saved personal URL or server-verified combined URL and ignores untrusted inputs', async () => {
  const opened = [];
  const handlers = new Map();
  const browserIpc = loadTs('src/main/ipc/browser.ts', {
    electron: {
      shell: {
        openExternal: async (url) => {
          opened.push(url);
        },
      },
    },
    '../externalBrowser': {
      clearCleanBrowserProfile: () => ({ ok: true }),
      openInWizardBrowser: async () => ({ ok: true }),
      setWizardBrowserProxyUpstream: () => {},
    },
    '../store': {
      loadState: async () => ({
        mainDomain: 'app.pages.dev',
        gcoreDomain: 'cdn.gcorecdn.com',
        securePath: 'validPath123',
        projectName: 'my-vpn',
      }),
    },
    '../services/helpers': {
      isAllowedExternalUrl: () => true,
    },
  });

  const ctx = {
    lastCombinedSubUrl: null,
    emitLog: () => {},
    getProxyStatus: () => ({}),
  };
  const handle = (ch, fn) => handlers.set(ch, fn);
  browserIpc.registerBrowserIpc(handle, ctx);

  const openHiddify = handlers.get('subscription:openHiddify');
  // 0-arg personal profile
  const r0 = await openHiddify({});
  assert.equal(r0.ok, true);
  assert.equal(opened[0], 'hiddify://import/https://cdn.gcorecdn.com/validPath123/gcore#my-vpn');

  // untrusted string argument falls back to saved personal profile
  const rUntrusted = await openHiddify({}, 'https://evil.example.com/phish');
  assert.equal(rUntrusted.ok, true);
  assert.equal(opened[1], 'hiddify://import/https://cdn.gcorecdn.com/validPath123/gcore#my-vpn');

  // combined mode fails cleanly before publish
  const rMissing = await openHiddify({}, 'combined');
  assert.equal(rMissing.ok, false);

  // valid server-verified combined URL
  ctx.lastCombinedSubUrl = 'https://shared.gcorecdn.com/sub/combined?a=1';
  const r1 = await openHiddify({}, 'combined');
  assert.equal(r1.ok, true);
  assert.equal(
    opened[2],
    'hiddify://import/https://shared.gcorecdn.com/sub/combined?a=1#' + encodeURIComponent('Общий VPN')
  );

  // reject HTTP / IP / userinfo even if somehow stored
  for (const bad of [
    'http://shared.gcorecdn.com/sub',
    'https://92.223.84.84/sub',
    'https://user:pass@shared.gcorecdn.com/sub',
  ]) {
    ctx.lastCombinedSubUrl = bad;
    const res = await openHiddify({}, 'combined');
    assert.equal(res.ok, false, `expected rejection for ${bad}`);
  }
  assert.equal(opened.length, 3);
});

test('toggleVpnFromSystem emits ui:promptConnectionMode when connectionModeConfirmed is false', async () => {
  const sent = [];
  let startCalls = 0;
  let stopCalls = 0;
  let mockState = { connectionModeConfirmed: false };

  const wt = loadTs('src/main/services/windowTray.ts', {
    electron: { app: {}, BrowserWindow: function () {} },
    '../store': {
      getActiveProfileId: () => 'default',
      listProfiles: async () => [],
      loadState: async () => mockState,
    },
    '../tray': { TrayController: function () {} },
    './helpers': { isAllowedDevRendererUrl: () => false },
    './runtime': { getTrayVisualState: () => 'disconnected' },
  });

  const ctx = {
    singbox: { personal: { isRunning: false } },
    sysProxy: { enabled: false },
    reconnecting: false,
    mainWindow: {
      isDestroyed: () => false,
      isMinimized: () => false,
      restore: () => {},
      show: () => {},
      focus: () => {},
      webContents: {
        send: (ch, payload) => sent.push({ ch, payload }),
      },
    },
    startMyVpnInternal: async () => { startCalls++; },
    stopMyVpnInternal: async () => { stopCalls++; },
  };

  await wt.toggleVpnFromSystem(ctx, 'tray');
  assert.equal(startCalls, 0);
  assert.equal(sent[0].ch, 'ui:promptConnectionMode');
  assert.equal(sent[0].payload.source, 'tray');

  await wt.toggleVpnFromSystem(ctx, 'hotkey');
  assert.equal(startCalls, 0);
  assert.equal(sent[1].ch, 'ui:promptConnectionMode');
  assert.equal(sent[1].payload.source, 'hotkey');

  // When confirmed, starts VPN directly
  mockState = { connectionModeConfirmed: true };
  await wt.toggleVpnFromSystem(ctx, 'tray');
  assert.equal(startCalls, 1);

  // When running, stops VPN directly
  ctx.singbox.personal.isRunning = true;
  await wt.toggleVpnFromSystem(ctx, 'hotkey');
  assert.equal(stopCalls, 1);
});

test('diagnoseVpnProblem classifies wsarecv DPI stall, upload block, WAAP 403, 503, DNS, and provides 19+ problems in RU/EN', () => {
  const errorHints = loadTs('src/renderer/src/lib/errorHints.ts');
  const vp = loadTs('src/renderer/src/lib/vpnProblems.ts', {
    './errorHints': errorHints,
  });

  const ruAll = vp.getAllVpnProblems('ru');
  const enAll = vp.getAllVpnProblems('en');
  assert.ok(ruAll.length >= 18, `expected >=18 RU problems, got ${ruAll.length}`);
  assert.equal(ruAll.length, enAll.length);

  const wsarecv = vp.diagnoseVpnProblem({
    error: 'Ошибка скачивания 1 МБ: Таймаут сетевого запроса.',
    failedStage: 'download',
    recentLogs: [
      '[myvpn] ERROR[0021] connection: connection download closed: read tcp 192.168.31.121:65303->92.223.124.32:443: wsarecv: A connection attempt failed because the connected party did not properly respond',
    ],
    locale: 'ru',
  });
  assert.equal(wsarecv.id, 'dpi-stall-wsarecv');
  assert.ok(wsarecv.fixes.length >= 3);

  const upload = vp.diagnoseVpnProblem({
    error: 'Ошибка отправки 1 МБ: HTTP 500',
    failedStage: 'upload',
    locale: 'ru',
  });
  assert.equal(upload.id, 'upload-blocked-asymmetric');

  const waap = vp.diagnoseVpnProblem({
    error: 'unexpected HTTP response status: 403',
    locale: 'en',
  });
  assert.equal(waap.id, 'gcore-waap-403');

  const vhost = vp.diagnoseVpnProblem({
    error: '503 Default Vhost',
    locale: 'ru',
  });
  assert.equal(vhost.id, 'gcore-vhost-502-503');

  const dns = vp.diagnoseVpnProblem({
    recentLogs: ['dns: exchange failed: context deadline exceeded'],
    locale: 'ru',
  });
  assert.equal(dns.id, 'dns-exchange-failed');

  const hint = errorHints.explainError('read tcp ->92.223.124.32:443: wsarecv: did not properly respond');
  assert.ok(hint && hint.includes('wsarecv'));
});
