const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const { loadTsModule: _loadTs } = require('./_loadTsModule.cjs');
function loadTsModule(relPath, { platform = 'win32', env = {}, mocks = {}, globals = {} } = {}) {
  return _loadTs(relPath, { platform, env, mocks, globals });
}

function createMemoryFs() {
  const files = new Map();
  let renameShouldFail = false;
  return {
    files,
    setRenameFailure(val) {
      renameShouldFail = val;
    },
    fsMock: {
      existsSync: (file) => files.has(file),
      readFileSync: (file) => files.get(file),
      writeFileSync: (file, value) => files.set(file, String(value)),
      mkdirSync() {},
      renameSync(from, to) {
        if (renameShouldFail) throw new Error('EPERM: rename failed');
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync: (file) => files.delete(file),
      rmSync: (file) => files.delete(file),
    },
  };
}

function createSystemProxyFixture(platform, execFileImpl, memFs = createMemoryFs()) {
  const { SystemProxyManager } = loadTsModule('src/main/systemProxy.ts', {
    platform,
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': { execFile: execFileImpl },
      'node:util': { promisify: (fn) => fn },
      electron: { app: { getPath: () => '.' } },
    },
  });
  return { memFs, manager: () => new SystemProxyManager() };
}

function createWindowsRegistry(initialServer) {
  const registry = { ProxyEnable: initialServer ? '1' : '0' };
  if (initialServer) registry.ProxyServer = initialServer;
  let failOnProxyEnableSet = false;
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
    if (args[0] === 'add' && args[3] === 'ProxyEnable' && failOnProxyEnableSet) {
      throw new Error('registry write failed');
    }
    if (args[0] === 'delete') delete registry[args[3]];
    else registry[args[3]] = args[7];
    return { stdout: '' };
  };
  return {
    registry,
    execFile,
    setFailOnProxyEnable(v) {
      failOnProxyEnableSet = v;
    },
  };
}

async function getUnusedLoopbackPort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return addr.port;
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(addr.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function createDelayedConnectProxy({ delayMs = 60, statusLine = 'HTTP/1.1 200 Connection Established', leftover = Buffer.alloc(0) } = {}) {
  const receivedAfter200 = [];
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    let tunneled = false;
    socket.on('data', (chunk) => {
      if (tunneled) {
        receivedAfter200.push(chunk);
        return;
      }
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx === -1) return;
      // Record any unexpected bytes sent right after CONNECT headers before 200.
      const extraBefore200 = buf.subarray(idx + 4);
      if (extraBefore200.length > 0) {
        receivedAfter200.push(Buffer.from(`PREMATURE:${extraBefore200.toString('utf8')}`));
      }
      setTimeout(() => {
        if (socket.destroyed) return;
        const response = Buffer.concat([Buffer.from(`${statusLine}\r\n\r\n`, 'latin1'), leftover]);
        socket.write(response);
        tunneled = true;
      }, delayMs);
    });
    socket.on('error', () => {});
  });
  return { server, receivedAfter200 };
}

test('systemProxy quarantines corrupted/truncated/invalid-shape backup and allows subsequent enable()', async () => {
  const badPayloads = [
    '{truncated json',
    'null',
    '[]',
    JSON.stringify({ platform: 'win32', winBackup: { proxyEnable: 'not-a-number', proxyServer: '' } }),
    JSON.stringify({ platform: 'win32' }),
  ];

  for (const payload of badPayloads) {
    const win = createWindowsRegistry();
    const { memFs, manager } = createSystemProxyFixture('win32', win.execFile);
    memFs.files.set('sysproxy-backup.json', payload);

    const proxy = manager();
    assert.equal(await proxy.recoverIfDirty(), false);
    assert.equal(memFs.files.has('sysproxy-backup.json'), false);
    assert.ok([...memFs.files.keys()].some((k) => k.startsWith('sysproxy-backup.corrupt.')), `expected quarantine for: ${payload}`);

    await proxy.enable(18080);
    assert.equal(proxy.enabled, true);
    assert.equal(win.registry.ProxyServer, '127.0.0.1:18080');
    await proxy.disable();
    assert.equal(proxy.enabled, false);
  }
});

test('systemProxy falls back to unlink when quarantining corrupt backup fails', async () => {
  const win = createWindowsRegistry();
  const memFs = createMemoryFs();
  memFs.setRenameFailure(true);
  memFs.files.set('sysproxy-backup.json', '{bad');
  const { manager } = createSystemProxyFixture('win32', win.execFile, memFs);

  const proxy = manager();
  assert.equal(await proxy.recoverIfDirty(), false);
  assert.equal(memFs.files.has('sysproxy-backup.json'), false);
});

test('systemProxy rejects and quarantines invalid KDE writeCmd backup on Linux', async () => {
  let execCalled = false;
  const { memFs, manager } = createSystemProxyFixture('linux', async () => {
    execCalled = true;
    return { stdout: '' };
  });
  memFs.files.set(
    'sysproxy-backup.json',
    JSON.stringify({
      platform: 'linux',
      linuxBackup: {
        backend: 'kde',
        writeCmd: 'sh',
        proxyType: '0',
        httpProxy: '',
        httpsProxy: '',
        socksProxy: '',
      },
    })
  );

  const proxy = manager();
  assert.equal(await proxy.recoverIfDirty(), false);
  assert.equal(execCalled, false);
  assert.equal(memFs.files.has('sysproxy-backup.json'), false);
  assert.ok([...memFs.files.keys()].some((k) => k.startsWith('sysproxy-backup.corrupt.')));
});

test('systemProxy enable failure triggers rollback and clears enabled flag', async () => {
  const win = createWindowsRegistry();
  const { memFs, manager } = createSystemProxyFixture('win32', win.execFile);
  const proxy = manager();

  // Fail only on the enable() ProxyEnable=1 write, allow rollback restore.
  let enableAttempt = 0;
  const wrappedExec = async (cmd, args) => {
    if (cmd === 'reg' && args[0] === 'add' && args[3] === 'ProxyEnable' && args[7] === '1' && enableAttempt === 0) {
      enableAttempt++;
      throw new Error('denied setting ProxyEnable');
    }
    return win.execFile(cmd, args);
  };
  const rollbackFixture = createSystemProxyFixture('win32', wrappedExec, memFs);
  const mgr = rollbackFixture.manager();

  await assert.rejects(mgr.enable(19090), /denied setting ProxyEnable/);
  assert.equal(mgr.enabled, false);
  assert.equal(win.registry.ProxyEnable, '0');
  assert.equal(win.registry.ProxyServer, undefined);
  assert.equal(memFs.files.size, 0);
});

test('gcoreApi rejects cleanly when bootstrap proxy port is unreachable', async () => {
  const deadPort = await getUnusedLoopbackPort();
  const { autoSetupGcoreCdn } = loadTsModule('src/main/gcoreApi.ts');

  const res = await autoSetupGcoreCdn('test-token', 'origin.example.org', deadPort);
  assert.equal(res.ok, false);
  assert.ok(typeof res.error === 'string' && res.error.length > 0);
});

test('gcoreApi rejects cleanly on mid-handshake TLS socket reset without unhandled errors', async () => {
  const proxyServer = http.createServer();
  proxyServer.on('connect', (_req, socket) => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.once('data', () => {
      // Abruptly reset socket mid-TLS handshake.
      socket.resetAndDestroy?.();
      if (!socket.destroyed) socket.destroy();
    });
    socket.on('error', () => {});
  });
  const port = await listenServer(proxyServer);

  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  process.on('uncaughtException', onUnhandled);

  try {
    const { autoSetupGcoreCdn } = loadTsModule('src/main/gcoreApi.ts');
    const res = await autoSetupGcoreCdn('test-token', 'origin.example.org', port);
    assert.equal(res.ok, false);
    assert.ok(typeof res.error === 'string' && res.error.length > 0);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(unhandled.length, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    process.off('uncaughtException', onUnhandled);
    await closeServer(proxyServer);
  }
});

test('externalBrowser waits for delayed 200 CONNECT response and delivers head only after 200, plus forwards leftover bytes to client', async () => {
  const leftoverBytes = Buffer.from('SERVER_LEFTOVER_BYTES');
  const upstream = createDelayedConnectProxy({ delayMs: 80, leftover: leftoverBytes });
  const upstreamPort = await listenServer(upstream.server);

  const memFs = createMemoryFs();
  const ext = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });

  try {
    ext.setWizardBrowserProxyUpstream(upstreamPort);
    const routerPort = await ext.ensureWizardBrowserProxy();

    const clientResult = await new Promise((resolve, reject) => {
      const sock = net.connect(routerPort, '127.0.0.1');
      let buf = Buffer.alloc(0);
      sock.once('connect', () => {
        // Send CONNECT request + immediate tunnel head bytes in the same write.
        sock.write('CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\nCLIENT_HEAD_DATA');
      });
      sock.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (buf.includes(leftoverBytes)) {
          sock.destroy();
          resolve(buf);
        }
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('timeout waiting for leftover bytes'));
      }, 3000);
    });

    const text = clientResult.toString('utf8');
    assert.ok(text.startsWith('HTTP/1.1 200 Connection Established\r\n\r\n'));
    assert.ok(text.includes('SERVER_LEFTOVER_BYTES'));

    await new Promise((r) => setTimeout(r, 40));
    const received = Buffer.concat(upstream.receivedAfter200).toString('utf8');
    assert.equal(received.includes('PREMATURE:'), false);
    assert.equal(received, 'CLIENT_HEAD_DATA');
  } finally {
    ext.stopWizardBrowserProxy();
    await closeServer(upstream.server);
  }
});

test('externalBrowser forwards non-200 CONNECT response cleanly without tunneling head', async () => {
  const upstream = createDelayedConnectProxy({ delayMs: 20, statusLine: 'HTTP/1.1 407 Proxy Authentication Required' });
  const upstreamPort = await listenServer(upstream.server);

  const memFs = createMemoryFs();
  const ext = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });

  try {
    ext.setWizardBrowserProxyUpstream(upstreamPort);
    const routerPort = await ext.ensureWizardBrowserProxy();

    const response = await new Promise((resolve, reject) => {
      const sock = net.connect(routerPort, '127.0.0.1');
      let data = '';
      sock.once('connect', () => {
        sock.write('CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\nSECRET_HEAD');
      });
      sock.on('data', (chunk) => {
        data += chunk.toString('latin1');
      });
      sock.once('end', () => resolve(data));
      sock.once('close', () => resolve(data));
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('timeout waiting for non-200 response'));
      }, 3000);
    });

    assert.ok(response.startsWith('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'));
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(upstream.receivedAfter200.length, 0);
  } finally {
    ext.stopWizardBrowserProxy();
    await closeServer(upstream.server);
  }
});

test('cloudflare cfRequest does not retry through proxy on HTTP 403, but falls back on fetch failed / ECONNRESET', async () => {
  const makeFixture = (mode) => {
    let proxyAttempts = 0;
    const fsMock = {
      existsSync: () => true,
      readFileSync: () => 'oauth_token = "tok"',
      writeFileSync() {},
      mkdirSync() {},
    };
    const electronMock = { app: { getPath: () => '.', getAppPath: () => '.' } };
    const storeMock = { getCfAuthDir: () => '.cf-auth' };
    const oauthVault = loadTsModule('src/main/oauthVault.ts', {
      mocks: {
        electron: electronMock,
        './store': storeMock,
        'node:fs': fsMock,
      },
    });
    const fakeHttp = {
      request() {
        proxyAttempts++;
        const req = new EventEmitter();
        req.destroyed = false;
        req.setTimeout = () => {};
        req.destroy = () => { req.destroyed = true; };
        req.end = () => process.nextTick(() => req.emit('error', new Error('proxy fallback reached')));
        return req;
      },
    };
    const mod = loadTsModule('src/main/cloudflare.ts', {
      globals: {
        fetch: async () => {
          if (mode === '403') {
            return {
              ok: false,
              status: 403,
              text: async () => JSON.stringify({ success: false, errors: [{ code: 9109, message: 'forbidden' }] }),
            };
          }
          throw new Error(mode);
        },
      },
      mocks: {
        electron: electronMock,
        './store': storeMock,
        './oauthVault': oauthVault,
        'node:fs': fsMock,
        'node:http': fakeHttp,
      },
    });
    return { getProxyAttempts: () => proxyAttempts, cfRequest: mod.cfRequest };
  };

  const err403 = makeFixture('403');
  const res403 = await err403.cfRequest('tok', '/accounts', { bootstrapPort: 10809, useExplicitToken: true });
  assert.equal(res403.status, 403);
  assert.equal(err403.getProxyAttempts(), 0, 'HTTP 403 should not trigger proxy fallback retry');

  const errFetch = makeFixture('TypeError: fetch failed');
  await assert.rejects(
    errFetch.cfRequest('tok', '/accounts', { bootstrapPort: 10809, useExplicitToken: true }),
    /proxy fallback reached/
  );
  assert.equal(errFetch.getProxyAttempts(), 1, 'fetch failed should trigger proxy fallback retry');

  const errReset = makeFixture('read ECONNRESET');
  await assert.rejects(
    errReset.cfRequest('tok', '/accounts', { bootstrapPort: 10809, useExplicitToken: true }),
    /proxy fallback reached/
  );
  assert.equal(errReset.getProxyAttempts(), 1, 'ECONNRESET should trigger proxy fallback retry');
});

test('singbox logs actual bind host 0.0.0.0 when listen is 0.0.0.0 and 127.0.0.1 otherwise', async () => {
  const logs = [];
  const memFs = createMemoryFs();
  memFs.files.set(path.join('resources', 'bin', 'win-x64', 'sing-box.exe'), 'stub');

  const stubListener = net.createServer((s) => s.end());
  const listenPort = await listenServer(stubListener);

  const mod = loadTsModule('src/main/singbox.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': {
        spawn() {
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.killed = false;
          child.exitCode = null;
          child.signalCode = null;
          child.kill = () => {
            child.killed = true;
            child.exitCode = 0;
            process.nextTick(() => child.emit('exit', 0, null));
          };
          return child;
        },
      },
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  const mgr = new mod.SingboxManager((msg) => logs.push(msg));
  const state = {
    gcoreDomain: 'cdn.example.org',
    vlUUID: '00000000-0000-0000-0000-000000000001',
    nodes: [['192.0.2.1', 'Test']],
    tgProxyPort: listenPort,
    tgProxyUser: 'u',
    tgProxyPass: 'p',
  };

  try {
    await mgr.telegram.start(mod.buildTelegramSocksConfig(listenPort, state, true), listenPort);
    assert.ok(logs.some((l) => l.includes(`0.0.0.0:${listenPort}`)), `expected 0.0.0.0:${listenPort} in ${JSON.stringify(logs)}`);
    await mgr.telegram.stop();

    logs.length = 0;
    await mgr.telegram.start(mod.buildTelegramSocksConfig(listenPort, state, false), listenPort);
    assert.ok(logs.some((l) => l.includes(`127.0.0.1:${listenPort}`)), `expected 127.0.0.1:${listenPort} in ${JSON.stringify(logs)}`);
    await mgr.telegram.stop();
  } finally {
    await closeServer(stubListener);
  }
});

test('main index waits for single cleanupPromise across repeated before-quit events and blocks myvpn:start during quit', async () => {
  const appEmitter = new EventEmitter();
  const ipcHandlers = new Map();
  let quitCalls = 0;
  let disableCalls = 0;
  let resolveDisable;
  const disableFinished = new Promise((r) => {
    resolveDisable = r;
  });
  let startPersonalCalled = false;

  appEmitter.requestSingleInstanceLock = () => true;
  appEmitter.whenReady = () => Promise.resolve();
  appEmitter.quit = () => {
    quitCalls++;
  };

  loadTsModule('src/main/index.ts', {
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
          }
          static getAllWindows() {
            return [];
          }
          setMenuBarVisibility() {}
          loadFile() {}
          loadURL() {}
          on() {}
          isDestroyed() {
            return true;
          }
        },
        clipboard: { writeText() {}, readText: () => '' },
        ipcMain: { handle: (name, fn) => ipcHandlers.set(name, fn) },
        shell: { openExternal: async () => {} },
        session: { fromPartition: () => ({ setProxy: async () => {}, closeAllConnections: async () => {}, fetch: async () => ({ status: 204 }) }) },
        dialog: { showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }) },
      },
      './cloudflare': { cancelWranglerLogin() {}, hasOAuthToken: () => false, startWranglerOAuthLogin: async () => '' },
      './deploy': { deployBpbPages: async () => ({}), ensureAccountInfo: async () => ({}) },
      './externalBrowser': {
        clearCleanBrowserProfile: () => ({ ok: true }),
        findChromiumBrowser: () => ({ browserName: 'Chrome', executable: null }),
        openInWizardBrowser: async () => ({ ok: true, browserName: 'Chrome' }),
        setWizardBrowserProxyUpstream() {},
        stopWizardBrowserProxy() {},
      },
      './gcoreApi': { autoSetupGcoreCdn: async () => ({ ok: true }) },
      './gcoreTest': { probeGcoreNodes: async () => [], testDirectSubscription: async () => ({ ok: true }) },
      './singbox': {
        SingboxManager: class {
          constructor() {
            this.bootstrap = { isRunning: false, port: null };
            this.personal = { isRunning: false, port: null };
            this.telegram = { isRunning: false, port: null };
          }
          isBootstrapConfigured() {
            return false;
          }
          async startPersonal() {
            startPersonalCalled = true;
            return 10809;
          }
          async stopBootstrap() {}
          async stopPersonal() {}
          async stopTelegramProxy() {}
          async stopAll() {}
        },
      },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: () => ({}),
        updateState: (p) => p,
        getStatePath: () => 'state.json',
        canEncryptState: () => true,
        restoreStateBackup: () => ({}),
        listProfiles: () => [{ id: 'default', label: 'Default', ready: false }],
        getActiveProfileId: () => 'default',
        createProfile: () => 'p2',
        activateProfile: () => {},
      },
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
      './systemProxy': {
        SystemProxyManager: class {
          constructor() {
            this.enabled = false;
          }
          async recoverIfDirty() {
            return false;
          }
          async enable() {
            this.enabled = true;
          }
          async disable() {
            disableCalls++;
            await disableFinished;
            this.enabled = false;
          }
        },
      },
    },
  });

  await new Promise((r) => setImmediate(r));
  assert.ok(ipcHandlers.has('myvpn:start'));

  const e1 = { prevented: false, preventDefault() { this.prevented = true; } };
  const e2 = { prevented: false, preventDefault() { this.prevented = true; } };

  appEmitter.emit('before-quit', e1);
  appEmitter.emit('before-quit', e2);
  await new Promise((r) => setImmediate(r));
  assert.equal(e1.prevented, true);
  assert.equal(e2.prevented, true);
  assert.equal(disableCalls, 1, 'repeated before-quit must share a single cleanupPromise');
  assert.equal(quitCalls, 0, 'must not call app.quit() before sysProxy.disable() completes');

  const startDuringQuit = await ipcHandlers.get('myvpn:start')();
  assert.equal(startDuringQuit.ok, false);
  assert.equal(startPersonalCalled, false, 'myvpn:start must abort while quitting');

  resolveDisable();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(quitCalls >= 1, 'app.quit() should be called after cleanup finishes');

  const e3 = { prevented: false, preventDefault() { this.prevented = true; } };
  appEmitter.emit('before-quit', e3);
  assert.equal(e3.prevented, false, 'before-quit after cleanupDone must allow exit');
});

test('App.tsx hides Telegram LAN QR and clears data URL when tgLan is enabled without tgProxyLanIp', () => {
  const src = [
    fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/App.tsx'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/hooks/useVpnCore.ts'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/steps/TelegramProxyCard.tsx'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'src/renderer/src/lib/i18n.ts'), 'utf8'),
  ].join('\n');
  assert.match(src, /if \(!tgSocksLink \|\| \(tgLan && !status\?\.tgProxyLanIp\)\) \{\s*setTgQrDataUrl\(''\);/);
  assert.match(src, /status\.tgProxyLanIp && tgQrDataUrl \?/);
  assert.match(src, /!status\.tgProxyLanIp \?/);
  assert.match(src, /127\.0\.0\.1/);
});

test('fetch-singbox.mjs and fetch-worker.mjs extract zip archives via tar.exe without PowerShell interpolation', () => {
  for (const rel of ['scripts/fetch-singbox.mjs', 'scripts/fetch-worker.mjs']) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.match(
      src,
      /const WIN_TAR = path\.join\(process\.env\.SystemRoot \|\| 'C:\\\\Windows', 'System32', 'tar\.exe'\);/,
      `System32 tar.exe path missing in ${rel}`
    );
    assert.match(
      src,
      /execFileSync\(WIN_TAR, \['-xf', path\.basename\((?:archivePath|zipPath)\)\], \{ cwd: tmpDir/,
      `tar.exe extraction missing in ${rel}`
    );
    assert.equal(
      /Expand-Archive/.test(src),
      false,
      `${rel} must not use Expand-Archive`
    );
  }
});
