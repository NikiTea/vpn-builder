const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const { loadTsModule: _loadTs } = require('./_loadTsModule.cjs');
function loadTsModule(relPath, { mocks = {}, platform = 'win32' } = {}) {
  return _loadTs(relPath, { mocks, platform, env: {} });
}

function checkWithSingbox(cfg, label) {
  const binPath = path.join(__dirname, '..', 'resources', 'bin', 'win-x64', 'sing-box.exe');
  if (process.env.CI && !fs.existsSync(binPath)) return;
  const res = spawnSync(binPath, ['check', '-c', 'stdin'], {
    input: JSON.stringify(cfg),
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.status, 0, `sing-box check failed for ${label}: ${res.stderr}`);
}

test('real sing-box.exe validates TUN config matrix (no stack) and leaves proxy default unchanged', () => {
  const sb = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  // Default proxy mode must NOT include tun inbound
  const proxyCfg = sb.buildPersonalSingboxConfig(18300, {
    projectName: 'proxy-default',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    gcoreDomain: 'cdn.example.org',
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: 'proxy',
  });
  assert.equal(proxyCfg.inbounds.some((i) => i.type === 'tun'), false);
  assert.equal(proxyCfg.route.auto_detect_interface, undefined);
  checkWithSingbox(proxyCfg, 'proxy-default');

  for (const splitMode of ['all', 'foreign']) {
    for (const adBlock of [false, true]) {
      for (const tlsFragment of ['off', 'record']) {
        const cfg = sb.buildPersonalSingboxConfig(18301, {
          projectName: 'tun-test',
          vlUUID: '11111111-2222-4333-8444-555555555555',
          trPass: 'pass',
          securePath: 'path1234',
          gcoreDomain: 'cdn.example.org',
          nodes: [['92.223.84.84', 'NL'], ['185.158.211.186', 'PL']],
          dnsUpstream: adBlock ? 'adguard' : 'cloudflare',
          strictTls13: true,
          utlsFingerprint: 'chrome',
          tlsFragment,
          adBlock,
          splitMode,
          connectionMode: 'tun',
        }, undefined, { excludedAutoIps: new Set(['92.223.84.84']) });
        const label = `tun,split=${splitMode},adBlock=${adBlock},fragment=${tlsFragment}`;
        const tunInbound = cfg.inbounds.find((i) => i.type === 'tun');
        assert.ok(tunInbound, 'expected tun inbound');
        assert.equal(tunInbound.interface_name, 'vpnb-tun');
        assert.equal(tunInbound.auto_route, true);
        assert.equal(tunInbound.strict_route, true);
        assert.deepEqual(Array.from(cfg.outbounds.find(o => o.tag === 'auto').outbounds), ['node-2']);
        assert.ok(cfg.outbounds.find(o => o.tag === 'proxy').outbounds.includes('node-1'));
        const dnsProbeRule = cfg.dns.rules.find(rule => rule.disable_cache);
        assert.equal(cfg.dns.strategy, 'ipv4_only');
        assert.equal(dnsProbeRule.action, 'route-options');
        assert.ok(dnsProbeRule.domain.includes('www.gstatic.com'));
        assert.equal('stack' in tunInbound, false, 'stack must be omitted for sing-box 1.14');
        assert.deepEqual(Array.from(tunInbound.route_exclude_address), [
          '92.223.84.84/32',
          '185.158.211.186/32',
          '10.0.0.0/8',
          '172.16.0.0/12',
          '192.168.0.0/16',
          '169.254.0.0/16',
          'fe80::/10',
        ]);
        assert.equal(cfg.inbounds.some((i) => i.type === 'mixed'), true, 'mixed inbound must remain for Clash/tests');
        assert.equal(cfg.route.auto_detect_interface, true);
        assert.equal(cfg.route.rules[0].action, 'sniff');
        assert.equal(cfg.route.rules[1].action, 'hijack-dns');
        assert.deepEqual(Array.from(cfg.route.rules[2].process_name), ['sing-box.exe', 'sing-box']);
        assert.equal(cfg.route.rules[2].outbound, 'direct');

        // VLESS-over-WS is TCP-only: TUN mode must reject UDP early so QUIC
        // (UDP/443) fails fast instead of blackholing (ERR_QUIC_PROTOCOL_ERROR).
        const udpRejectIndex = cfg.route.rules.findIndex((rule) => rule.action === 'reject' && rule.network === 'udp');
        assert.ok(udpRejectIndex > 1, 'TUN mode must include an early UDP reject rule');
        // DNS is hijacked before this point, so QUIC rejects never affect DoH.
        assert.equal(cfg.route.rules[1].action, 'hijack-dns');

        checkWithSingbox(cfg, label);
      }
    }
  }
});

test('macOS (darwin) TUN config omits interface_name so Darwin kernel auto-assigns utunN', () => {
  const sbMac = loadTsModule('src/main/singbox.ts', {
    platform: 'darwin',
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });
  const cfg = sbMac.buildPersonalSingboxConfig(18302, {
    projectName: 'mac-tun',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    gcoreDomain: 'cdn.example.org',
    nodes: [['185.158.211.186', 'PL']],
    connectionMode: 'tun',
  });
  const tunInbound = cfg.inbounds.find((i) => i.type === 'tun');
  assert.ok(tunInbound, 'expected tun inbound on darwin');
  assert.equal('interface_name' in tunInbound, false, 'darwin must omit interface_name to avoid bad tun name');
  checkWithSingbox(cfg, 'darwin-tun');
});

function createIndexHarness({ elevated, initialMode = 'tun', supportsElevatedHelper = false, killSwitchEnabled = false }) {
  const appEmitter = new EventEmitter();
  appEmitter.requestSingleInstanceLock = () => true;
  appEmitter.whenReady = () => Promise.resolve();
  appEmitter.quit = () => {};
  appEmitter.getVersion = () => '1.4.0';
  appEmitter.getAppPath = () => '.';
  const handlers = new Map();
  let state = {
    projectName: 'tun-proj',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'path1234',
    mainDomain: 'tun-proj.pages.dev',
    gcoreDomain: 'cdn.example.org',
    nodes: [['92.223.84.84', 'NL']],
    connectionMode: initialMode,
    killSwitch: killSwitchEnabled,
  };
  let sysEnableCalls = 0;
  let sysDisableCalls = 0;
  let ksEnableCalls = 0;
  let lastStartPersonalOpts = null;
  let personalRunning = false;
  let mainWebContents = null;

  loadTsModule('src/main/index.ts', {
    mocks: {
      electron: {
        app: appEmitter,
        BrowserWindow: class {
          constructor() {
            this.webContents = {
              mainFrame: { id: 1 },
              send() {},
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
      },
      'node:child_process': {
        spawnSync: () => ({ status: elevated ? 0 : 2 }),
      },
      './cloudflare': { cancelWranglerLogin() {}, hasOAuthToken: () => false, startWranglerOAuthLogin: async () => '' },
      './deploy': { deployBpbPages: async () => state, ensureAccountInfo: async () => ({}) },
      './externalBrowser': {
        clearCleanBrowserProfile: () => ({ ok: true }),
        findChromiumBrowser: () => ({ browserName: 'Chrome', executable: null }),
        openInWizardBrowser: async () => ({ ok: true }),
        setWizardBrowserProxyUpstream() {},
        stopWizardBrowserProxy() {},
      },
      './gcoreApi': { autoSetupGcoreCdn: async () => ({ ok: true }) },
      './gcoreTest': { probeGcoreNodes: async () => [], testDirectSubscription: async () => ({ ok: true }) },
      './singbox': {
        SingboxManager: class {
          constructor() {
            this.bootstrap = { isRunning: false, port: null };
            this.personal = { get isRunning() { return personalRunning; }, port: 18305 };
            this.telegram = { isRunning: false, port: null };
            this.personalClashPort = null;
            this.personalClashSecret = null;
            if (supportsElevatedHelper) {
              this.supportsElevatedTunHelper = () => true;
            }
          }
          isBootstrapConfigured() { return false; }
          async stopBootstrap() {}
          async startPersonal(_state, _port, opts) {
            lastStartPersonalOpts = opts ?? null;
            personalRunning = true;
            return 18305;
          }
          async stopPersonal() { personalRunning = false; }
          async stopAll() { personalRunning = false; }
        },
      },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: () => state,
        updateState: (patch) => { state = { ...state, ...patch }; return state; },
        getStatePath: () => 'state.json',
        canEncryptState: () => true,
        restoreStateBackup: () => state,
        listProfiles: () => [],
        getActiveProfileId: () => 'default',
        createProfile: () => 'p2',
        activateProfile: () => {},
        rotateProfileSecrets: () => state,
        exportPortableBackup: () => '',
        importPortableBackup: () => state,
      },
      './systemProxy': {
        SystemProxyManager: class {
          constructor() { this.enabled = false; }
          async recoverIfDirty() { return false; }
          async enable() { sysEnableCalls++; this.enabled = true; }
          async disable() { sysDisableCalls++; this.enabled = false; }
        },
      },
      './tray': { TrayController: class { init() {} update() {} destroy() {} } },
      './updates': { UPDATE_CHECK_INTERVAL_MS: 21600000, checkForUpdates: async () => ({ ok: true, currentVersion: '1.2.2', updateAvailable: false, severity: 'normal', checkedAt: 0 }), downloadAndVerifyUpdate: async () => ({ ok: false, error: 'stub' }) },
      './killSwitch': {
        KillSwitchManager: class {
          constructor() { this.active = false; }
          async enable() { ksEnableCalls++; this.active = true; return true; }
          async disable() { this.active = false; }
        },
      },
      './bpbUpdate': { upgradeBpbWorker: async () => ({ ok: true, version: 'v5.1.1' }) },
      './diagnostics': { buildZipBuffer: () => Buffer.alloc(0) },
      './netTests': {
        TrafficMonitor: class { start() {} stop() {} getStats() { return { upBps: 0, downBps: 0, totalUp: 0, totalDown: 0, active: false }; } },
        runLeakTest: async () => ({ ok: true, checkedAt: 0, items: [] }),
        runSpeedTest: async () => ({ ok: true, sizeMb: 5, direction: 'both' }),
        scanCleanIps: async () => ({ ok: true, results: [], skippedPrivate: 0 }),
      },
    },
  });

  return {
    appEmitter,
    handlers,
    getState: () => state,
    getEvent: () => ({ sender: mainWebContents, senderFrame: mainWebContents?.mainFrame }),
    getCalls: () => ({ sysEnableCalls, sysDisableCalls, ksEnableCalls, lastStartPersonalOpts }),
  };
}

test('index.ts TUN mode skips sysProxy.enable when elevated and falls back to proxy when non-elevated', async () => {
  // 1. Elevated: starts TUN, NEVER calls sysProxy.enable
  const elev = createIndexHarness({ elevated: true, initialMode: 'tun' });
  await new Promise((r) => setTimeout(r, 20));
  await elev.handlers.get('app:init')({});
  const resOk = await elev.handlers.get('myvpn:start')({});
  assert.equal(resOk.ok, true);
  assert.equal(resOk.status.myVpnRunning, true);
  assert.equal(resOk.status.tunActive, true);
  assert.equal(elev.getCalls().sysEnableCalls, 0);

  // Diagnose returns clear message in TUN mode
  const diag = await elev.handlers.get('myvpn:diagnose')({});
  assert.equal(diag.ok, false);
  assert.match(diag.error, /проверки активного узла/);

  // 2. Non-elevated: refuses TUN, rolls back connectionMode to 'proxy', does NOT enable sysProxy
  const nonElev = createIndexHarness({ elevated: false, initialMode: 'tun' });
  await new Promise((r) => setTimeout(r, 20));
  await nonElev.handlers.get('app:init')({});
  const resFail = await nonElev.handlers.get('myvpn:start')({});
  assert.equal(resFail.ok, false);
  assert.match(resFail.error, /администратора/i);
  assert.equal(nonElev.getState().connectionMode, 'proxy');
  assert.equal(nonElev.getCalls().sysEnableCalls, 0);

  elev.appEmitter.emit('before-quit', { preventDefault() {} });
  nonElev.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});

test('elevated TUN receives the full active pool for Kill Switch, including combined reserves', async () => {
  const { SingboxManager } = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });
  const manager = new SingboxManager(() => {});
  const state = {
    projectName: 'tun-test', vlUUID: '11111111-2222-4333-8444-555555555555',
    gcoreDomain: 'cdn.example.org', nodes: [['92.223.84.84', 'NL']], connectionMode: 'tun', killSwitch: true,
  };
  const profiles = [
    { id: 'one', state },
    { id: 'two', state: { ...state, nodes: [['185.158.211.186', 'PL'], ['92.223.84.84', 'NL']] } },
  ];
  let received;
  manager.personal.startElevated = async (cfg, port, ips) => {
    received = { cfg, ips: Array.from(ips) };
    return port;
  };
  await manager.startCombined(profiles, state, undefined, { useElevatedHelper: true });
  assert.deepEqual(received.ips, ['92.223.84.84', '185.158.211.186']);
  const tun = received.cfg.inbounds.find(input => input.type === 'tun');
  for (const ip of received.ips) assert.ok(tun.route_exclude_address.includes(ip + '/32'));
  const health = received.cfg.inbounds.find(input => input.tag === 'health-in');
  assert.equal(health.users.length, 3);
  assert.equal(new Set([manager.personalClashPort, health.listen_port, received.cfg.inbounds[0].listen_port]).size, 3);
  assert.notEqual(manager.personalClashSecret, health.users[0].password);
  assert.equal(manager.personalClashSecret.length, 64);
});

test('index.ts TUN mode uses elevated helper when non-elevated and supportsElevatedTunHelper is true', async () => {
  const h = createIndexHarness({
    elevated: false,
    initialMode: 'tun',
    supportsElevatedHelper: true,
    killSwitchEnabled: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  const ev = h.getEvent();
  await h.handlers.get('app:init')(ev);
  const res = await h.handlers.get('myvpn:start')(ev);
  assert.equal(res.ok, true);
  assert.equal(res.status.myVpnRunning, true);
  assert.equal(res.status.tunActive, true);
  assert.equal(h.getCalls().sysEnableCalls, 0);
  assert.equal(h.getCalls().ksEnableCalls, 0, 'Kill Switch should be delegated to elevated helper');
  assert.equal(h.getCalls().lastStartPersonalOpts?.useElevatedHelper, true);
  assert.equal(h.getState().connectionMode, 'tun');

  h.appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});
