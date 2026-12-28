const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function loadTsModule(relPath, { mocks = {}, platform = 'win32' } = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const defaults = {
    'node:crypto': require('node:crypto'),
    'node:dns': require('node:dns'),
    'node:fs': fs,
    'node:http': http,
    'node:https': https,
    'node:net': net,
    'node:os': require('node:os'),
    'node:path': path,
    'node:tls': tls,
    'node:util': require('node:util'),
    'node:child_process': require('node:child_process'),
  };
  const fakeProcess = {
    ...process,
    platform,
    argv: [],
    env: { ...process.env },
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      if (id in defaults) return defaults[id];
      throw new Error(`Missing mock for ${id} in ${relPath}`);
    },
    process: fakeProcess,
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
  });
  return mod.exports;
}

function createIndexHarness({
  initialProfileId = 'p1',
  profiles = {},
  elevated = true,
  killSwitchEnableResult = true,
  scanResults = [],
  onGcoreAutoSetup,
  getReadyProfilesOverride,
} = {}) {
  const appEmitter = new EventEmitter();
  appEmitter.isPackaged = false;
  appEmitter.requestSingleInstanceLock = () => true;
  appEmitter.whenReady = () => Promise.resolve();
  appEmitter.getPath = () => '.';
  appEmitter.getAppPath = () => '.';
  appEmitter.quit = () => {};
  appEmitter.setLoginItemSettings = () => {};

  const handlers = new Map();
  let activeProfileId = initialProfileId;
  let personalRunning = false;
  let mainWebContents = null;
  let onLogCb = null;
  let onExitCb = null;
  const statusEvents = [];
  const calls = {
    startPersonal: [],
    startCombined: [],
    stopPersonal: 0,
    ksEnable: 0,
    ksDisable: 0,
    sysEnable: 0,
    sysDisable: 0,
    activatedProfiles: [],
  };

  loadTsModule('src/main/index.ts', {
    mocks: {
      electron: {
        app: appEmitter,
        BrowserWindow: class {
          constructor() {
            this.webContents = {
              mainFrame: { id: 1 },
              send(ch, payload) {
                if (ch === 'proxy:status') statusEvents.push(payload);
              },
              reload() {},
              setWindowOpenHandler() {},
              on() {},
              session: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} },
            };
            mainWebContents = this.webContents;
          }
          setMenuBarVisibility() {}
          loadFile() {}
          on() {}
          isDestroyed() { return false; }
        },
        clipboard: { writeText() {}, readText: () => '' },
        ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
        shell: { openExternal: async () => {} },
        session: {},
        dialog: {},
        globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
        Notification: Object.assign(class { show() {} }, { isSupported: () => false }),
      },
      'node:child_process': {
        spawnSync: () => ({ status: elevated ? 0 : 2 }),
      },
      './cloudflare': {
        CF_API_TOKEN_CREATION_URL: 'https://dash.cloudflare.com/profile/api-tokens',
        cancelWranglerLogin() {},
        hasOAuthToken: () => false,
        normalizeCfApiToken: (v) => v,
        startWranglerOAuthLogin: async () => '',
      },
      './deploy': {
        deployBpbPages: async () => profiles[activeProfileId],
        ensureAccountInfo: async () => ({}),
      },
      './externalBrowser': {
        clearCleanBrowserProfile: () => ({ ok: true }),
        findChromiumBrowser: () => ({ browserName: 'Chrome', executable: null }),
        openInWizardBrowser: async () => ({ ok: true }),
        setWizardBrowserProxyUpstream() {},
        stopWizardBrowserProxy() {},
      },
      './gcoreApi': {
        autoSetupGcoreCdn: async (tok, origin, port) => {
          onGcoreAutoSetup?.({ tok, origin, port });
          return { ok: true };
        },
      },
      './gcoreTest': {
        probeGcoreNodes: async () => [],
        testDirectSubscription: async () => ({ ok: true }),
      },
      './singbox': {
        SingboxManager: class {
          constructor(onLog, onExit) {
            onLogCb = onLog;
            onExitCb = onExit;
            this.bootstrap = { isRunning: false, port: null };
            this.personal = { get isRunning() { return personalRunning; }, port: 18400 };
            this.telegram = { isRunning: false, port: null };
            this.personalClashPort = null;
            this.personalClashSecret = null;
          }
          isBootstrapConfigured() { return false; }
          async stopBootstrap() {}
          async startPersonal(st) {
            calls.startPersonal.push(activeProfileId);
            personalRunning = true;
            return 18400;
          }
          async startCombined(readyProfiles) {
            calls.startCombined.push(readyProfiles.map((p) => p.id));
            personalRunning = true;
            return 18401;
          }
          async stopPersonal() { calls.stopPersonal++; personalRunning = false; }
          async stopAll() { personalRunning = false; }
        },
        buildPersonalSingboxConfig: () => ({}),
        parseChainProxyOutbound: () => null,
        redactSingboxConfigForPreview: (x) => x,
      },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: () => profiles[activeProfileId],
        updateState: (patch) => {
          profiles[activeProfileId] = { ...profiles[activeProfileId], ...patch };
          return profiles[activeProfileId];
        },
        getStatePath: () => 'state.json',
        canEncryptState: () => true,
        restoreStateBackup: () => profiles[activeProfileId],
        listProfiles: () =>
          Object.entries(profiles).map(([id, st]) => ({
            id,
            label: st.label || id,
            ready: Boolean(st.gcoreDomain && st.nodes?.length),
            active: id === activeProfileId,
          })),
        listProfilesDetailed: () => [],
        loadAllReadyProfiles: () =>
          getReadyProfilesOverride
            ? getReadyProfilesOverride()
            : Object.entries(profiles)
                .filter(([, st]) => Boolean(st.gcoreDomain && st.nodes?.length))
                .map(([id, st]) => ({ id, label: st.label || id, state: st })),
        getActiveProfileId: () => activeProfileId,
        createProfile: () => 'p-new',
        activateProfile: (id) => {
          activeProfileId = id;
          calls.activatedProfiles.push(id);
        },
        rotateProfileSecrets: () => profiles[activeProfileId],
        exportPortableBackup: () => '',
        importPortableBackup: () => profiles[activeProfileId],
      },
      './systemProxy': {
        SystemProxyManager: class {
          constructor() { this.enabled = false; }
          async recoverIfDirty() { return false; }
          async enable() { calls.sysEnable++; this.enabled = true; }
          async disable() { calls.sysDisable++; this.enabled = false; }
        },
      },
      './tray': { TrayController: class { init() {} update() {} destroy() {} } },
      './updates': {
        UPDATE_CHECK_INTERVAL_MS: 21600000,
        checkForUpdates: async () => ({ ok: true, currentVersion: '1.4.1', updateAvailable: false, severity: 'normal', checkedAt: 0 }),
        downloadAndVerifyUpdate: async () => ({ ok: false, error: 'stub' }),
      },
      './killSwitch': {
        KillSwitchManager: class {
          constructor() { this.active = false; }
          async enable() {
            calls.ksEnable++;
            this.active = Boolean(killSwitchEnableResult);
            return Boolean(killSwitchEnableResult);
          }
          async disable() {
            calls.ksDisable++;
            this.active = false;
          }
        },
      },
      './bpbUpdate': { upgradeBpbWorker: async () => ({ ok: true, version: 'v5.1.1' }) },
      './diagnostics': { buildZipBuffer: () => Buffer.alloc(0) },
      './netTests': {
        TrafficMonitor: class { start() {} stop() {} getStats() { return { upBps: 0, downBps: 0, totalUp: 0, totalDown: 0, active: false }; } },
        checkPublicIp: async () => ({ ok: true, ip: '203.0.113.1' }),
        runLeakTest: async () => ({ ok: true, checkedAt: 0, items: [] }),
        runSpeedTest: async () => ({ ok: true, sizeMb: 5, direction: 'both' }),
        scanCleanIps: async () => ({ ok: true, results: scanResults, skippedPrivate: 0 }),
      },
    },
  });

  return {
    appEmitter,
    handlers,
    calls,
    statusEvents,
    getActiveProfileId: () => activeProfileId,
    getEvent: () => ({ sender: mainWebContents, senderFrame: mainWebContents?.mainFrame }),
    emitLog: (msg, level = 'info') => onLogCb?.(msg, level),
    emitCrash: (code = 1) => {
      personalRunning = false;
      onExitCb?.('personal', code, null);
    },
  };
}

test('audit fix #1: cloudflare, gcoreApi, and netTests do not combine agent:false with createConnection', () => {
  const cfSrc = fs.readFileSync(path.join(__dirname, '..', 'src/main/cloudflare.ts'), 'utf8');
  const gcoreSrc = fs.readFileSync(path.join(__dirname, '..', 'src/main/gcoreApi.ts'), 'utf8');
  const netTestsSrc = fs.readFileSync(path.join(__dirname, '..', 'src/main/netTests.ts'), 'utf8');

  // Verify no https.request options block sets both agent: false and createConnection unconditionally
  for (const [name, src] of [['cloudflare.ts', cfSrc], ['gcoreApi.ts', gcoreSrc]]) {
    const blocks = src.match(/https\.request\s*\(\s*\{[\s\S]*?\}\s*,/g) || [];
    for (const block of blocks) {
      assert.equal(
        /agent\s*:\s*false/.test(block) && /createConnection/.test(block),
        false,
        `${name} must not pass both agent: false and createConnection`
      );
    }
  }
  assert.match(netTestsSrc, /\.\.\.\(createConnection\s*\?\s*\{\s*createConnection\s*\}\s*:\s*\{\s*agent:\s*false\s*\}\)/);
});

test('audit fix #1b: netTests requestHttps invokes createConnection when proxyPort is given', async () => {
  let connectCalled = false;
  let createConnPassed = false;
  let agentFalsePassed = false;

  const gcoreTest = loadTsModule('src/main/gcoreTest.ts');
  const nt = loadTsModule('src/main/netTests.ts', {
    mocks: {
      './gcoreTest': gcoreTest,
      'node:http': {
        request() {
          connectCalled = true;
          const req = new EventEmitter();
          req.destroyed = false;
          req.destroy = () => { req.destroyed = true; };
          req.end = () => {
            process.nextTick(() => {
              const sock = new EventEmitter();
              sock.destroyed = false;
              sock.destroy = () => { sock.destroyed = true; };
              req.emit('connect', { statusCode: 200, on() {} }, sock);
            });
          };
          return req;
        },
      },
      'node:tls': {
        connect() {
          const s = new EventEmitter();
          s.destroyed = false;
          s.destroy = () => { s.destroyed = true; };
          return s;
        },
      },
      'node:https': {
        request(opts, cb) {
          if (opts.createConnection) {
            createConnPassed = true;
            assert.equal(opts.agent, undefined, 'agent must not be set alongside createConnection');
          }
          if (opts.agent === false) agentFalsePassed = true;
          const req = new EventEmitter();
          req.destroyed = false;
          req.write = () => true;
          req.destroy = () => { req.destroyed = true; };
          req.end = () => {
            process.nextTick(() => {
              const res = new EventEmitter();
              res.statusCode = 200;
              res.complete = true;
              cb(res);
              res.emit('data', Buffer.from('ip=198.51.100.7\nloc=DE\ncolo=FRA\n'));
              res.emit('end');
            });
          };
          return req;
        },
      },
    },
  });

  const report = await nt.runLeakTest({
    proxyPort: 18080,
    state: { dnsUpstream: 'cloudflare', strictTls13: true, utlsFingerprint: 'chrome' },
  });
  assert.equal(connectCalled, true);
  assert.equal(createConnPassed, true);
  assert.equal(agentFalsePassed, true, 'direct requests should still pass agent: false');
  assert.equal(report.proxyIp, '198.51.100.7');
});

test('audit fix #2: auto-failover switches to backup profile and restarts VPN without being blocked by failoverInProgress', async () => {
  const mkProfile = (label) => ({
    label,
    projectName: `proj-${label}`,
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    mainDomain: `${label}.pages.dev`,
    gcoreDomain: `${label}.gcorecdn.com`,
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
    killSwitch: false,
    autoFailoverIp: false,
    autoFailoverProfile: true,
    autoReconnect: false,
  });

  const h = createIndexHarness({
    initialProfileId: 'p1',
    profiles: { p1: mkProfile('p1'), p2: mkProfile('p2') },
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);

  const started = await h.handlers.get('myvpn:start')(ev);
  assert.equal(started.ok, true);
  assert.equal(h.getActiveProfileId(), 'p1');

  for (let i = 0; i < 6; i++) {
    h.emitLog('[personal] unexpected HTTP response status: 503', 'warn');
  }
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(h.getActiveProfileId(), 'p2', 'must switch to backup profile p2');
  assert.deepEqual(h.calls.startPersonal, ['p1', 'p2'], 'must restart VPN on backup profile p2');

  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('audit fix #3: Kill Switch failure fails myvpn:start cleanly instead of reporting ok:true', async () => {
  const h = createIndexHarness({
    initialProfileId: 'p1',
    elevated: true,
    killSwitchEnableResult: false,
    profiles: {
      p1: {
        label: 'p1',
        projectName: 'proj-p1',
        vlUUID: '11111111-2222-4333-8444-555555555555',
        trPass: 'pass',
        securePath: 'path1234',
        mainDomain: 'p1.pages.dev',
        gcoreDomain: 'p1.gcorecdn.com',
        nodes: [['92.223.84.84', 'NL']],
        connectionMode: 'tun',
        killSwitch: true,
      },
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);

  const res = await h.handlers.get('myvpn:start')(ev);
  assert.equal(res.ok, false);
  assert.equal(res.status.tunActive, false);
  assert.equal(res.status.killSwitchActive, false);
  assert.equal(res.status.myVpnRunning, false);
  assert.equal(h.calls.stopPersonal >= 1, true, 'must stop sing-box when kill switch fails');

  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('audit fix #4: combined VPN reconnects via startCombined after crash instead of startPersonal', async () => {
  const mkProfile = (label) => ({
    label,
    projectName: `proj-${label}`,
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    mainDomain: `${label}.pages.dev`,
    gcoreDomain: `${label}.gcorecdn.com`,
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
    killSwitch: false,
    autoReconnect: true,
  });

  const h = createIndexHarness({
    initialProfileId: 'p1',
    profiles: { p1: mkProfile('p1'), p2: mkProfile('p2') },
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);

  const started = await h.handlers.get('myvpn:startCombined')(ev);
  assert.equal(started.ok, true);
  assert.equal(started.status.combinedActive, true);
  assert.equal(h.calls.startCombined.length, 1);

  h.emitCrash(1);
  // First reconnect attempt runs after 2000ms
  await new Promise((r) => setTimeout(r, 2250));

  assert.equal(h.calls.startPersonal.length, 0, 'must NOT downgrade to startPersonal');
  assert.equal(h.calls.startCombined.length, 2, 'must reconnect via startCombined');
  assert.deepEqual(h.calls.startCombined[1], ['p1', 'p2']);
  const recovery = h.statusEvents.at(-1).recovery;
  assert.equal(recovery.scenario, 'process-exit');
  assert.equal(recovery.attempt, 1);
  assert.equal(recovery.phase, 'unconfirmed', 'a restarted process alone cannot confirm traffic');

  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('audit fix #5: Leak Test does not falsely confirm Quad9/AdGuard DNS resolution as ok', async () => {
  const gcoreTest = loadTsModule('src/main/gcoreTest.ts');
  const createNt = (traceIp) =>
    loadTsModule('src/main/netTests.ts', {
      mocks: {
        './gcoreTest': gcoreTest,
        'node:http': {
          request() {
            const req = new EventEmitter();
            req.destroyed = false;
            req.destroy = () => { req.destroyed = true; };
            req.end = () => {
              process.nextTick(() => {
                const sock = new EventEmitter();
                sock.destroyed = false;
                sock.destroy = () => { sock.destroyed = true; };
                req.emit('connect', { statusCode: 200, on() {} }, sock);
              });
            };
            return req;
          },
        },
        'node:tls': {
          connect() {
            const s = new EventEmitter();
            s.destroyed = false;
            s.destroy = () => { s.destroyed = true; };
            return s;
          },
        },
        'node:https': {
          request(opts, cb) {
            const isDirect = opts.hostname === '1.1.1.1' && opts.agent === false;
            const ip = isDirect ? '203.0.113.50' : traceIp;
            const req = new EventEmitter();
            req.destroyed = false;
            req.write = () => true;
            req.destroy = () => { req.destroyed = true; };
            req.end = () => {
              process.nextTick(() => {
                const res = new EventEmitter();
                res.statusCode = 200;
                res.complete = true;
                cb(res);
                res.emit('data', Buffer.from(`ip=${ip}\nloc=NL\ncolo=AMS\n`));
                res.emit('end');
              });
            };
            return req;
          },
        },
      },
    });

  const ntSafe = createNt('198.51.100.99');
  const q9 = await ntSafe.runLeakTest({
    proxyPort: 18080,
    state: { dnsUpstream: 'quad9', strictTls13: true, utlsFingerprint: 'chrome' },
  });
  const q9Dns = q9.items.find((i) => i.id === 'dns-tunnel');
  assert.equal(q9Dns.status, 'warn', 'must not falsely mark Quad9 DNS as confirmed ok');
  assert.match(q9Dns.detail, /Quad9/);
  assert.match(q9Dns.detail, /не определяется/);

  const ad = await ntSafe.runLeakTest({
    proxyPort: 18080,
    state: { dnsUpstream: 'adguard', strictTls13: true, utlsFingerprint: 'chrome' },
  });
  const adDns = ad.items.find((i) => i.id === 'dns-tunnel');
  assert.equal(adDns.status, 'warn', 'must not falsely mark AdGuard DNS as confirmed ok');
  assert.match(adDns.detail, /AdGuard/);

  const ntLeak = createNt('203.0.113.50');
  const leak = await ntLeak.runLeakTest({
    proxyPort: 18080,
    state: { dnsUpstream: 'quad9', strictTls13: true, utlsFingerprint: 'chrome' },
  });
  const leakDns = leak.items.find((i) => i.id === 'dns-tunnel');
  assert.equal(leakDns.status, 'fail', 'must fail when trace IP matches direct IP');
});

test('audit fix #6: gcoreApi deletes newly created origin group when CDN resource creation fails', async () => {
  const apiCalls = [];
  const gcore = loadTsModule('src/main/gcoreApi.ts', {
    mocks: {
      'node:https': {
        request(opts, cb) {
          apiCalls.push({ method: opts.method, path: opts.path });
          const req = new EventEmitter();
          req.destroyed = false;
          req.setTimeout = () => {};
          req.write = () => true;
          req.destroy = () => { req.destroyed = true; };
          req.end = () => {
            process.nextTick(() => {
              let status = 200;
              let payload = [];
              if (opts.method === 'GET' && opts.path === '/cdn/resources') {
                status = 200;
                payload = [];
              } else if (opts.method === 'POST' && opts.path === '/cdn/origin_groups') {
                status = 201;
                payload = { id: 777, name: 'vpn-origin-abc' };
              } else if (opts.method === 'POST' && opts.path === '/cdn/resources') {
                status = 422;
                payload = { message: 'quota exceeded' };
              } else if (opts.method === 'DELETE' && opts.path === '/cdn/origin_groups/777') {
                status = 204;
                payload = null;
              }
              const res = new EventEmitter();
              res.statusCode = status;
              res.complete = true;
              cb(res);
              if (payload !== null) res.emit('data', Buffer.from(JSON.stringify(payload)));
              res.emit('end');
            });
          };
          return req;
        },
      },
    },
  });

  const logs = [];
  const res = await gcore.autoSetupGcoreCdn('test-token', 'demo.pages.dev', null, (m, l) => logs.push({ m, l }));
  assert.equal(res.ok, false);
  assert.match(res.error, /quota exceeded/);
  assert.equal(
    apiCalls.some((c) => c.method === 'DELETE' && c.path === '/cdn/origin_groups/777'),
    true,
    'must DELETE orphaned origin group #777 after CDN creation failure'
  );
  assert.equal(logs.some((e) => e.m.includes('#777')), true);
});

test('audit fix #7: elevatedTun arms ksApplied and ksRuleNames before netsh loop so partial failure cleans up rules', () => {
  const ks = loadTsModule('src/main/killSwitch.ts');
  const et = loadTsModule('src/main/elevatedTun.ts', { mocks: { './killSwitch': ks } });
  const script = et.buildTunHelperScript();

  for (const marker of ['if ($init.killSwitchBlockRules', 'elseif ($init.killSwitchBlockChunks']) {
    const start = script.indexOf(marker);
    assert.ok(start !== -1, `missing branch ${marker}`);
    const branch = script.slice(start, start + 1100);
    const appliedIdx = branch.indexOf('$script:ksApplied = $true');
    const ruleAddIdx = branch.indexOf('$script:ksRuleNames += $ruleName');
    const netshIdx = branch.indexOf('& netsh advfirewall firewall add rule');
    assert.ok(appliedIdx !== -1 && appliedIdx < netshIdx, `${marker} must set ksApplied before netsh`);
    assert.ok(ruleAddIdx !== -1 && ruleAddIdx < netshIdx, `${marker} must append rule name before netsh`);
  }
});

test('audit fix #8: gcore:autoSetup falls back to running personal proxy port when bootstrap is inactive', async () => {
  let receivedPort = 'UNSET';
  const mkProfile = (label) => ({
    label,
    projectName: `proj-${label}`,
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    mainDomain: `${label}.pages.dev`,
    gcoreDomain: `${label}.gcorecdn.com`,
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
    killSwitch: false,
  });
  const h = createIndexHarness({
    initialProfileId: 'p1',
    profiles: { p1: mkProfile('p1') },
    onGcoreAutoSetup: ({ port }) => { receivedPort = port; },
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);
  await h.handlers.get('myvpn:start')(ev);
  await h.handlers.get('gcore:autoSetup')(ev, 'fake-token');
  assert.equal(receivedPort, 18400);
  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('audit fix #9: IP failover during Combined VPN restarts via startCombined instead of downgrading to startPersonal', async () => {
  const mkProfile = (label) => ({
    label,
    projectName: `proj-${label}`,
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    mainDomain: `${label}.pages.dev`,
    gcoreDomain: `${label}.gcorecdn.com`,
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
    killSwitch: false,
    autoFailoverIp: true,
    autoFailoverProfile: false,
    autoReconnect: false,
  });
  const h = createIndexHarness({
    initialProfileId: 'p1',
    profiles: { p1: mkProfile('p1'), p2: mkProfile('p2') },
    scanResults: [{ ip: '185.158.211.186', name: 'PL', ok: true, latencyMs: 110 }],
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);
  const started = await h.handlers.get('myvpn:startCombined')(ev);
  assert.equal(started.ok, true);
  assert.equal(h.calls.startCombined.length, 1);

  for (let i = 0; i < 6; i++) {
    h.emitLog('[personal] unexpected HTTP response status: 503', 'warn');
  }
  await new Promise((r) => setTimeout(r, 80));

  assert.equal(h.calls.startPersonal.length, 0, 'must not downgrade Combined VPN to personal');
  assert.equal(h.calls.startCombined.length, 2, 'must restart Combined VPN after IP failover');
  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('audit fix #10: startCombined falls back to a free port when preferredPort fails', async () => {
  const sbMod = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });
  const mgr = new sbMod.SingboxManager(() => {});
  const portsTried = [];
  mgr.personal.start = async (_cfg, port) => {
    portsTried.push(port);
    if (port === 18499) throw new Error('EADDRINUSE on preferredPort 18499');
    return port;
  };
  const prof = {
    projectName: 'proj-p1',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    gcoreDomain: 'p1.gcorecdn.com',
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
    adBlock: true,
    splitMode: 'foreign',
  };
  const bound = await mgr.startCombined([{ id: 'p1', label: 'p1', state: prof }], prof, 18499);
  assert.equal(portsTried[0], 18499);
  assert.notEqual(portsTried[1], 18499, 'retry must use a fresh free port');
  assert.equal(bound, portsTried[1]);
});

test('audit fix #11: Combined VPN reconnect stops immediately when no ready profiles remain', async () => {
  const mkProfile = (label) => ({
    label,
    projectName: `proj-${label}`,
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    mainDomain: `${label}.pages.dev`,
    gcoreDomain: `${label}.gcorecdn.com`,
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
    killSwitch: false,
    autoReconnect: true,
  });
  let readyList = [{ id: 'p1', label: 'p1', state: mkProfile('p1') }];
  const h = createIndexHarness({
    initialProfileId: 'p1',
    profiles: { p1: mkProfile('p1') },
    getReadyProfilesOverride: () => readyList,
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);
  await h.handlers.get('myvpn:startCombined')(ev);

  readyList = [];
  h.emitCrash(1);
  await new Promise((r) => setTimeout(r, 2250));

  const status = h.statusEvents[h.statusEvents.length - 1];
  assert.equal(status.reconnecting, false, 'must stop reconnecting immediately when 0 ready profiles remain');
  assert.match(status.lastError || '', /Нет готовых профилей/);
  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('repeated DNS tunnel failures disconnect the personal proxy and retain the reason', async t => {
  const h = createIndexHarness({ profiles: { p1: {
    label: 'primary', projectName: 'project', vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass', securePath: 'path', mainDomain: 'example.pages.dev', gcoreDomain: 'example.gcorecdn.com',
    nodes: [['92.223.84.84', 'NL']], connectionMode: 'proxy', autoFailoverIp: false, autoFailoverProfile: false,
  } } });
  t.after(() => h.appEmitter.emit('before-quit', { preventDefault() {} }));
  await new Promise(resolve => setTimeout(resolve, 20));
  const event = h.getEvent();
  await h.handlers.get('app:init')(event);
  assert.equal((await h.handlers.get('myvpn:start')(event)).ok, true);
  for (let i = 0; i < 6; i++) {
    h.emitLog('[personal] dns: exchange failed for example.org. IN A: http2: client connection force closed via ClientConn.Close', 'error');
  }
  await new Promise(resolve => setTimeout(resolve, 40));
  const status = h.statusEvents.at(-1);
  assert.equal(status.myVpnRunning, false);
  assert.match(status.lastError, /DNS/);
  assert.ok(h.calls.sysDisable > 0);
});
