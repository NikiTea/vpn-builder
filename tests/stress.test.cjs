const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function loadTsModule(relPath, { platform = 'win32', env = {}, mocks = {}, globals = {} } = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const defaultModules = {
    'node:path': path,
    'node:crypto': require('node:crypto'),
    'node:util': require('node:util'),
    'node:http': require('node:http'),
    'node:https': require('node:https'),
    'node:net': net,
    'node:tls': require('node:tls'),
    'node:dns': require('node:dns'),
    'node:os': require('node:os'),
    'node:fs': fs,
    'node:child_process': require('node:child_process'),
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      if (id in defaultModules) return defaultModules[id];
      throw new Error(`Missing mock for ${id} in ${relPath}`);
    },
    process: { ...process, platform, env: { ...env } },
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setImmediate,
    console,
    AbortSignal,
    ...globals,
  });
  return mod.exports;
}

function createMemoryFs() {
  const files = new Map();
  return {
    files,
    fsMock: {
      existsSync: (file) => files.has(file),
      readFileSync: (file) => files.get(file),
      writeFileSync: (file, value) => files.set(file, String(value)),
      copyFileSync: (src, dst) => files.set(dst, files.get(src)),
      mkdirSync() {},
      renameSync(from, to) {
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync: (file) => files.delete(file),
      rmSync: (file) => files.delete(file),
      statSync: (file) => ({ size: Buffer.byteLength(files.get(file) || '') }),
    },
  };
}

function createWindowsRegistry(initialServer) {
  const registry = { ProxyEnable: initialServer ? '1' : '0' };
  if (initialServer) registry.ProxyServer = initialServer;
  const execFile = async (command, args) => {
    if (command === 'powershell') return { stdout: '' };
    assert.equal(command, 'reg');
    if (args[0] === 'query') {
      return {
        stdout:
          `    ProxyEnable    REG_DWORD    0x${registry.ProxyEnable}\r\n` +
          (registry.ProxyServer ? `    ProxyServer    REG_SZ    ${registry.ProxyServer}` : ''),
      };
    }
    if (args[0] === 'delete') {
      delete registry[args[3]];
      return { stdout: '' };
    }
    registry[args[3]] = args[7];
    return { stdout: '' };
  };
  return { registry, execFile };
}

test('SSRF protection: blocks private/reserved IPv4 & IPv6, invalid hostnames, bad securePath, DNS rebinding, and HTTP redirects', async () => {
  const blockedIps = [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    'not-an-ip',
  ];
  const publicIps = ['92.223.84.84', '185.158.211.186', '1.1.1.1', '2606:4700:4700::1111'];

  let dnsRecords = [{ address: '127.0.0.1', family: 4 }];
  let httpsStatus = 302;
  let httpsRequests = 0;

  const mod = loadTsModule('src/main/gcoreTest.ts', {
    mocks: {
      'node:dns': {
        promises: {
          lookup: async () => dnsRecords,
        },
      },
      'node:https': {
        request(_opts, cb) {
          httpsRequests++;
          const req = new EventEmitter();
          req.setTimeout = () => {};
          req.destroy = () => {};
          req.end = () => {
            const res = new EventEmitter();
            res.statusCode = httpsStatus;
            res.resume = () => {};
            res.destroy = () => {};
            process.nextTick(() => {
              cb(res);
              if (httpsStatus === 200) {
                res.emit('data', Buffer.from('vless://111@92.223.84.84:443#node'));
                res.emit('end');
              }
            });
          };
          return req;
        },
      },
    },
  });

  for (const ip of blockedIps) {
    assert.equal(mod.isPrivateOrReservedIp(ip), true, `expected ${ip} to be blocked`);
  }
  for (const ip of publicIps) {
    assert.equal(mod.isPrivateOrReservedIp(ip), false, `expected ${ip} to be allowed`);
  }

  for (const badHost of [
    'localhost',
    'sub.localhost',
    'printer.local',
    'meta.internal',
    '127.0.0.1',
    'http://example.gcorecdn.com',
    'example.gcorecdn.com:8443',
    'example.gcorecdn.com/path',
    'user@example.gcorecdn.com',
    'bad host.com',
    '',
  ]) {
    assert.equal(mod.normalizeAndValidatePublicHostname(badHost), null, `expected ${badHost} rejected`);
  }
  assert.equal(mod.normalizeAndValidatePublicHostname('https://MyApp.gcorecdn.com'), 'myapp.gcorecdn.com');

  for (const badPath of ['../secret', 'a/b', 'abc', 'path?x=1', 'path#frag', 'has space']) {
    assert.equal(mod.isValidSecurePath(badPath), false, `expected securePath ${badPath} rejected`);
  }
  assert.equal(mod.isValidSecurePath('Valid_Path-123456'), true);

  // Probe rejects private IP without opening TLS socket
  const probeRes = await mod.probeGcoreIp('127.0.0.1', 'Local', 'myapp.gcorecdn.com');
  assert.equal(probeRes.ok, false);
  assert.match(probeRes.error, /Недопустимый или локальный IP/);

  // DNS rebinding: public + private record -> blocked before HTTPS request
  dnsRecords = [
    { address: '92.223.84.84', family: 4 },
    { address: '169.254.169.254', family: 4 },
  ];
  const rebindRes = await mod.testDirectSubscription('myapp.gcorecdn.com', 'Valid_Path-123456');
  assert.equal(rebindRes.ok, false);
  assert.match(rebindRes.error, /Заблокировано/);
  assert.equal(httpsRequests, 0, 'must not open HTTPS request on DNS rebinding');

  // Redirect 302 -> rejected
  dnsRecords = [{ address: '92.223.84.84', family: 4 }];
  httpsStatus = 302;
  const redirRes = await mod.testDirectSubscription('myapp.gcorecdn.com', 'Valid_Path-123456');
  assert.equal(redirRes.ok, false);
  assert.match(redirRes.error, /Перенаправление/);

  // Valid pinned HTTPS 200 -> succeeds
  httpsStatus = 200;
  const okRes = await mod.testDirectSubscription('myapp.gcorecdn.com', 'Valid_Path-123456');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.lineCount, 1);
});

test('Telegram LAN without credentials is rejected by buildTelegramSocksConfig', () => {
  const mod = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });
  const baseState = {
    gcoreDomain: 'vpn.gcorecdn.com',
    vlUUID: '00000000-0000-0000-0000-000000000001',
    nodes: [['92.223.84.84', 'NL']],
    tgProxyUser: '',
    tgProxyPass: '',
  };
  assert.throws(
    () => mod.buildTelegramSocksConfig(10808, baseState, true),
    /обязательны логин и пароль/
  );
  const localCfg = mod.buildTelegramSocksConfig(10808, baseState, false);
  assert.equal(localCfg.inbounds[0].listen, '127.0.0.1');
});

test('System proxy conflict: third-party proxy change is not clobbered on disable()', async () => {
  const memFs = createMemoryFs();
  const win = createWindowsRegistry();
  const { SystemProxyManager } = loadTsModule('src/main/systemProxy.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': { execFile: win.execFile },
      'node:util': { promisify: (fn) => fn },
      electron: { app: { getPath: () => '.' } },
    },
  });

  const mgr = new SystemProxyManager();
  await mgr.enable(19123);
  assert.equal(win.registry.ProxyServer, '127.0.0.1:19123');
  assert.equal(win.registry.ProxyEnable, '1');

  // Another VPN/proxy app takes over the Windows system proxy
  win.registry.ProxyServer = 'corp-vpn.local:8888';
  win.registry.ProxyEnable = '1';

  await mgr.disable();
  assert.equal(mgr.enabled, false);
  assert.equal(win.registry.ProxyServer, 'corp-vpn.local:8888');
  assert.equal(win.registry.ProxyEnable, '1');
  assert.equal(memFs.files.size, 0, 'backup marker should still be cleaned up');
});

function createMainHarness({ bootstrapDelayMs = 0, personalFail = false } = {}) {
  const appEmitter = new EventEmitter();
  const ipcHandlers = new Map();
  const memFs = createMemoryFs();
  const win = createWindowsRegistry();
  let quitCalls = 0;
  let activePersonalCount = 0;
  let activeBootstrapCount = 0;
  let bootstrapStops = 0;
  let personalPortCounter = 20000;
  let mainWebContents = null;
  let storedProfiles = [{ id: 'default', label: 'acc1@example.org', ready: true }];
  let activeProfileId = 'default';
  let currentState = {
    projectName: 'weather-notes-abc123',
    vlUUID: '00000000-0000-0000-0000-000000000001',
    trPass: 'pass',
    securePath: 'SecurePath_123456',
    mainDomain: 'weather-notes-abc123.pages.dev',
    gcoreDomain: 'vpn.gcorecdn.com',
    nodes: [['92.223.84.84', 'NL']],
    autoReconnect: false,
    protectSystemProxy: false,
    tgProxyPort: 10808,
    tgProxyLan: false,
    tgProxyUser: 'tguser12',
    tgProxyPass: 'tgpass12345678',
  };

  appEmitter.requestSingleInstanceLock = () => true;
  appEmitter.whenReady = () => Promise.resolve();
  appEmitter.quit = () => {
    quitCalls++;
  };

  const { SystemProxyManager } = loadTsModule('src/main/systemProxy.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': { execFile: win.execFile },
      'node:util': { promisify: (fn) => fn },
      electron: { app: { getPath: () => '.' } },
    },
  });

  loadTsModule('src/main/index.ts', {
    platform: 'win32',
    mocks: {
      electron: {
        app: appEmitter,
        BrowserWindow: class {
          constructor() {
            this.webContents = {
              setWindowOpenHandler() {},
              on() {},
              send() {},
              reload() {},
              session: { setPermissionRequestHandler() {} },
            };
            mainWebContents = this.webContents;
          }
          static getAllWindows() {
            return [];
          }
          setMenuBarVisibility() {}
          loadFile() {}
          loadURL() {}
          on() {}
          isDestroyed() {
            return false;
          }
        },
        clipboard: { writeText() {}, readText: () => '' },
        ipcMain: { handle: (name, fn) => ipcHandlers.set(name, fn) },
        shell: { openExternal: async () => {} },
        session: {
          fromPartition: () => ({
            setProxy: async () => {},
            closeAllConnections: async () => {},
            fetch: async () => ({ status: 204 }),
          }),
        },
        dialog: {
          showSaveDialog: async () => ({ canceled: true }),
          showOpenDialog: async () => ({ canceled: true }),
          showMessageBox: async () => ({ response: 0 }),
        },
      },
      './cloudflare': { cancelWranglerLogin() {}, hasOAuthToken: () => true, startWranglerOAuthLogin: async () => '' },
      './deploy': {
        deployBpbPages: async () => {
          await new Promise((r) => setTimeout(r, 15));
          return currentState;
        },
        ensureAccountInfo: async () => ({ accEmail: 'a@b.c', accId: '1' }),
      },
      './externalBrowser': {
        clearCleanBrowserProfile: () => ({ ok: true }),
        findChromiumBrowser: () => ({ browserName: 'Chrome', executable: null }),
        openInWizardBrowser: async () => ({ ok: true, browserName: 'Chrome' }),
        setWizardBrowserProxyUpstream() {},
        stopWizardBrowserProxy() {},
      },
      './gcoreApi': { autoSetupGcoreCdn: async () => ({ ok: true, gcoreDomain: 'vpn.gcorecdn.com' }) },
      './gcoreTest': { probeGcoreNodes: async () => [], testDirectSubscription: async () => ({ ok: true }) },
      './singbox': {
        SingboxManager: class {
          constructor() {
            this.bootstrap = { isRunning: false, port: null };
            this.personal = { isRunning: false, port: null };
            this.telegram = { isRunning: false, port: null };
          }
          isBootstrapConfigured() {
            return true;
          }
          async startBootstrap() {
            if (bootstrapDelayMs) await new Promise((r) => setTimeout(r, bootstrapDelayMs));
            activeBootstrapCount++;
            this.bootstrap.isRunning = true;
            this.bootstrap.port = 18080;
            return 18080;
          }
          async stopBootstrap() {
            if (this.bootstrap.isRunning) {
              activeBootstrapCount--;
              bootstrapStops++;
            }
            this.bootstrap.isRunning = false;
            this.bootstrap.port = null;
          }
          async startPersonal() {
            if (personalFail) throw new Error('simulated connection drop during start');
            const port = personalPortCounter++;
            if (!this.personal.isRunning) activePersonalCount++;
            this.personal.isRunning = true;
            this.personal.port = port;
            return port;
          }
          async stopPersonal() {
            if (this.personal.isRunning) activePersonalCount--;
            this.personal.isRunning = false;
            this.personal.port = null;
          }
          async startTelegramProxy() {
            this.telegram.isRunning = true;
            this.telegram.port = 10808;
            return 10808;
          }
          async stopTelegramProxy() {
            this.telegram.isRunning = false;
            this.telegram.port = null;
          }
          async stopAll() {
            await this.stopBootstrap();
            await this.stopPersonal();
            await this.stopTelegramProxy();
          }
        },
      },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: () => currentState,
        updateState: (p) => {
          currentState = { ...currentState, ...p };
          return currentState;
        },
        getStatePath: () => 'state.json',
        canEncryptState: () => true,
        restoreStateBackup: () => currentState,
        listProfiles: () => storedProfiles,
        getActiveProfileId: () => activeProfileId,
        createProfile: () => {
          const id = '11111111-1111-4111-8111-111111111111';
          storedProfiles.push({ id, label: 'VPN 2', ready: false });
          activeProfileId = id;
          return id;
        },
        activateProfile: (id) => {
          activeProfileId = id;
        },
      },
      './systemProxy': { SystemProxyManager },
      './tray': { TrayController: class { init() {} update() {} destroy() {} } },
      './updates': { UPDATE_CHECK_INTERVAL_MS: 21600000, checkForUpdates: async () => ({ ok: true, currentVersion: '1.2.2', updateAvailable: false, severity: 'normal', checkedAt: 0 }), downloadAndVerifyUpdate: async () => ({ ok: false, error: 'stub' }) },
      './killSwitch': { KillSwitchManager: class { constructor() { this.active = false; } async enable() { return false; } async disable() {} } },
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
    ipcHandlers,
    memFs,
    win,
    getState: () => ({
      quitCalls,
      activePersonalCount,
      activeBootstrapCount,
      bootstrapStops,
      activeProfileId,
      mainWebContents,
    }),
  };
}

test('Stress: 100 start/stop cycles on mock infrastructure leave zero leaked processes or proxy markers', async () => {
  const h = createMainHarness();
  await new Promise((r) => setImmediate(r));
  const ev = { sender: h.getState().mainWebContents };

  for (let i = 0; i < 100; i++) {
    const startRes = await h.ipcHandlers.get('myvpn:start')(ev);
    assert.equal(startRes.ok, true, `cycle ${i} start failed: ${startRes.error}`);
    assert.equal(h.win.registry.ProxyEnable, '1');
    const stopStatus = await h.ipcHandlers.get('myvpn:stop')(ev);
    assert.equal(stopStatus.myVpnRunning, false);
    assert.equal(stopStatus.systemProxyEnabled, false);
  }

  assert.equal(h.getState().activePersonalCount, 0);
  assert.equal(h.win.registry.ProxyEnable, '0');
  assert.equal(h.win.registry.ProxyServer, undefined);
  assert.equal(h.memFs.files.size, 0);
});

test('Stress: concurrent IPC requests serialize safely, reject unauthorized senders, and handle profile switching', async () => {
  const h = createMainHarness();
  await new Promise((r) => setImmediate(r));
  const validEv = { sender: h.getState().mainWebContents };
  const badEv = { sender: { rogue: true } };

  // Unauthorized sender rejected
  await assert.rejects(h.ipcHandlers.get('myvpn:start')(badEv), /Недопустимый отправитель IPC/);
  const badSwitch = await h.ipcHandlers.get('profiles:change')(badEv, undefined);
  assert.equal(badSwitch.ok, false);

  // Concurrent start/stop burst settles cleanly
  const burst = await Promise.all([
    h.ipcHandlers.get('myvpn:start')(validEv),
    h.ipcHandlers.get('myvpn:stop')(validEv),
    h.ipcHandlers.get('myvpn:start')(validEv),
    h.ipcHandlers.get('myvpn:stop')(validEv),
  ]);
  assert.equal(burst[3].myVpnRunning, false);
  assert.equal(h.getState().activePersonalCount, 0);
  assert.equal(h.win.registry.ProxyEnable, '0');

  // Concurrent deploy rejects second caller cleanly
  const [d1, d2] = await Promise.all([
    h.ipcHandlers.get('cf:deployBpb')(validEv),
    h.ipcHandlers.get('cf:deployBpb')(validEv),
  ]);
  assert.equal(d1.ok, true);
  assert.equal(d2.ok, false);
  assert.match(d2.error, /уже выполняется/);

  // Start VPN then switch profile -> stops VPN & disables proxy before activating new profile
  const started = await h.ipcHandlers.get('myvpn:start')(validEv);
  assert.equal(started.ok, true);
  const created = await h.ipcHandlers.get('profiles:change')(validEv, undefined);
  assert.equal(created.ok, true);
  assert.equal(h.getState().activePersonalCount, 0);
  assert.equal(h.win.registry.ProxyEnable, '0');
  assert.notEqual(h.getState().activeProfileId, 'default');

  const switchedBack = await h.ipcHandlers.get('profiles:change')(validEv, 'default');
  assert.equal(switchedBack.ok, true);
  assert.equal(h.getState().activeProfileId, 'default');
});

test('Stress: connection drop during startup rolls back cleanly', async () => {
  const h = createMainHarness({ personalFail: true });
  await new Promise((r) => setImmediate(r));
  const ev = { sender: h.getState().mainWebContents };

  const res = await h.ipcHandlers.get('myvpn:start')(ev);
  assert.equal(res.ok, false);
  assert.match(res.error, /simulated connection drop/);
  assert.equal(h.win.registry.ProxyEnable, '0');
  assert.equal(h.memFs.files.size, 0);
});

test('Stress: quit during bootstrap startup stops bootstrap and leaves zero running processes', async () => {
  const h = createMainHarness({ bootstrapDelayMs: 60 });
  await new Promise((r) => setImmediate(r));
  const ev = { sender: h.getState().mainWebContents };

  const startPromise = h.ipcHandlers.get('bootstrap:start')(ev);
  await new Promise((r) => setTimeout(r, 15));

  const quitEvent = { prevented: false, preventDefault() { this.prevented = true; } };
  h.appEmitter.emit('before-quit', quitEvent);
  assert.equal(quitEvent.prevented, true);

  const startRes = await startPromise;
  assert.equal(startRes.ok, false);
  assert.match(startRes.error, /завершает работу/);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(h.getState().activeBootstrapCount, 0);
  assert.ok(h.getState().quitCalls >= 1);
});

test('Corrupted state.json creates backup and recovers cleanly without crashing', async () => {
  const memFs = createMemoryFs();
  memFs.files.set('state.json', '{broken-json');
  const store = loadTsModule('src/main/store.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      './cryptoBackup': loadTsModule('src/main/cryptoBackup.ts'),
      electron: {
        app: { getPath: () => '.' },
        safeStorage: { isEncryptionAvailable: () => false, isAsyncEncryptionAvailable: async () => false },
      },
    },
  });
  const recovered = await store.loadState();
  assert.ok(recovered.projectName.startsWith('weather-notes-'));
  const backupPath = store.consumeCorruptStateBackup();
  assert.ok(backupPath && backupPath.includes('state.corrupt.'));
  assert.equal(memFs.files.get(backupPath), '{broken-json');
});

test('Socket leak check: 20 failed CONNECT attempts clean up all router sockets on stopWizardBrowserProxy', async () => {
  const memFs = createMemoryFs();
  const ext = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });

  // Unused port so upstream fails fast
  const deadSrv = net.createServer();
  const deadPort = await new Promise((resolve) => deadSrv.listen(0, '127.0.0.1', () => resolve(deadSrv.address().port)));
  await new Promise((resolve) => deadSrv.close(resolve));

  ext.setWizardBrowserProxyUpstream(deadPort);
  const routerPort = await ext.ensureWizardBrowserProxy();

  await Promise.all(
    Array.from({ length: 20 }, () =>
      new Promise((resolve) => {
        const s = net.connect(routerPort, '127.0.0.1');
        let resp = '';
        s.once('connect', () => s.write('CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\n'));
        s.on('data', (c) => { resp += c.toString('latin1'); });
        s.on('error', () => resolve(resp));
        s.once('close', () => resolve(resp));
      })
    )
  );

  ext.stopWizardBrowserProxy();
  // Router port should no longer accept connections
  const refused = await new Promise((resolve) => {
    const s = net.connect(routerPort, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(false); });
    s.once('error', () => resolve(true));
  });
  assert.equal(refused, true, 'router server must stop accepting connections after stopWizardBrowserProxy');
});
