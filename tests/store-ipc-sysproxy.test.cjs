const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const { loadTsModule: _loadTs } = require('./_loadTsModule.cjs');
function loadTsModule(relPath, { platform = 'win32', env = {}, mocks = {}, globals = {} } = {}) {
  return _loadTs(relPath, { platform, env, mocks, globals });
}

function createMemoryFs() {
  const files = new Map();
  let renameFail = false;
  let unlinkEnoent = false;
  return {
    files,
    setRenameFail(val) {
      renameFail = val;
    },
    setUnlinkEnoent(val) {
      unlinkEnoent = val;
    },
    fsMock: {
      existsSync: (file) => files.has(file),
      readFileSync: (file) => {
        if (!files.has(file)) {
          const err = new Error(`ENOENT: ${file}`);
          err.code = 'ENOENT';
          throw err;
        }
        return files.get(file);
      },
      writeFileSync: (file, value) => files.set(file, String(value)),
      mkdirSync() {},
      renameSync(from, to) {
        if (renameFail) throw new Error('EPERM: rename failed');
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync(file) {
        if (unlinkEnoent) {
          const err = new Error(`ENOENT: ${file}`);
          err.code = 'ENOENT';
          throw err;
        }
        files.delete(file);
      },
      copyFileSync: (from, to) => files.set(to, files.get(from)),
      statSync(file) {
        if (!files.has(file)) {
          const err = new Error(`ENOENT: ${file}`);
          err.code = 'ENOENT';
          throw err;
        }
        return {
          size: Buffer.byteLength(files.get(file)),
          isFile: () => true,
        };
      },
    },
  };
}

function makeSampleState(overrides = {}) {
  return {
    projectName: 'weather-notes-abc123',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'TrojanSecretPass_12345678',
    securePath: 'SecPath_ABCDEF123456',
    accId: 'acc-1234567890',
    accEmail: 'user@example.org',
    mainDomain: 'weather-notes-abc123.pages.dev',
    gcoreDomain: 'cdn.example.org',
    nodes: [
      ['92.223.84.84', '1. Gcore NL'],
      ['185.158.211.186', '2. Gcore PL'],
    ],
    autoReconnect: true,
    protectSystemProxy: false,
    tgProxyPort: 10808,
    tgProxyLan: false,
    tgProxyUser: 'tguser12',
    tgProxyPass: 'TgSecretPass1234',
    dnsUpstream: 'cloudflare',
    strictTls13: true,
    utlsFingerprint: 'chrome',
    ...overrides,
  };
}

function createStoreFixture({ encrypted = false } = {}) {
  const memFs = createMemoryFs();
  const cryptoBackup = loadTsModule('src/main/cryptoBackup.ts');
  const safeStorage = encrypted
    ? {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text, 'utf8').map((b) => b ^ 0x5a),
        decryptString: (buf) => Buffer.from(buf).map((b) => b ^ 0x5a).toString('utf8'),
        isAsyncEncryptionAvailable: async () => true,
        encryptStringAsync: async (text) => Buffer.from(text, 'utf8').map((b) => b ^ 0x5a),
        decryptStringAsync: async (buf) => ({ result: Buffer.from(buf).map((b) => b ^ 0x5a).toString('utf8'), shouldReEncrypt: false }),
      }
    : { isEncryptionAvailable: () => false, isAsyncEncryptionAvailable: async () => false };
  const store = loadTsModule('src/main/store.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      './cryptoBackup': cryptoBackup,
      electron: { app: { getPath: () => '.', getAppPath: () => '.' }, safeStorage },
    },
  });
  return { memFs, cryptoBackup, safeStorage, store };
}

const plain = (v) => JSON.parse(JSON.stringify(v));

function createIndexHarness(options = {}) {
  const appEmitter = new EventEmitter();
  const ipcHandlers = new Map();
  const logs = [];
  const memFs = createMemoryFs();
  const enableCalls = [];
  const disableCalls = [];
  let loadStateCalls = 0;
  let dialogConfirmResponse = options.confirmResponse ?? 1;
  let dialogOpenResult = options.openResult ?? { canceled: false, filePaths: ['backup.vpnbak'] };
  let mainWebContents = null;
  let windowDestroyed = false;
  let reloadCalls = 0;
  let currentState = makeSampleState(options.stateOverrides);
  let storedProfiles = [{ id: 'default', label: 'user@example.org', ready: true }];
  let activeProfileId = 'default';
  let gcoreAutoSetupCalls = 0;
  let tgEvents = [];
  let diagnoseCloseCalls = 0;
  let diagnoseFetchCalls = 0;
  let diagnoseBodyCanceled = 0;
  let personalPortIndex = 0;
  const personalPorts = options.personalPorts ?? [21001, 21002];
  let exitHandler = null;
  let loginHasStarted = false;
  let loginStarted = null;
  let loginRelease = null;

  appEmitter.requestSingleInstanceLock = () => true;
  appEmitter.whenReady = () => Promise.resolve();
  appEmitter.quit = () => {};

  const sysProxyState = {
    enabled: false,
    failDisable: false,
  };

  const mockSysProxy = class {
    async isWindowsProxyApplied() { return this.enabled; }
    constructor() {
      this.enabled = false;
      sysProxyState.instance = this;
    }
    async recoverIfDirty() {
      return false;
    }
    async enable(port) {
      enableCalls.push(port);
      this.enabled = true;
      sysProxyState.enabled = true;
    }
    async disable() {
      disableCalls.push('disable');
      if (sysProxyState.failDisable) throw new Error('disable failed');
      this.enabled = false;
      sysProxyState.enabled = false;
    }
  };

  const mockSingbox = class {
    constructor(_onLog, onExit) {
      exitHandler = onExit;
      this.bootstrap = { isRunning: false, port: null };
      this.personal = { isRunning: false, port: null };
      this.telegram = { isRunning: false, port: null };
      sysProxyState.singbox = this;
    }
    isBootstrapConfigured() {
      return options.bootstrapConfigured ?? false;
    }
    async startBootstrap() {
      if (options.startBootstrapImpl) return options.startBootstrapImpl(this);
      this.bootstrap.isRunning = true;
      this.bootstrap.port = 18080;
      return 18080;
    }
    async stopBootstrap() {
      this.bootstrap.isRunning = false;
      this.bootstrap.port = null;
    }
    async startPersonal(_state, preferredPort) {
      if (options.startPersonalImpl) return options.startPersonalImpl(this, preferredPort);
      const port = personalPorts[Math.min(personalPortIndex++, personalPorts.length - 1)];
      this.personal.isRunning = true;
      this.personal.port = port;
      return port;
    }
    async stopPersonal() {
      this.personal.isRunning = false;
      this.personal.port = null;
    }
    async startTelegramProxy(_state, lan) {
      tgEvents.push(`start-begin:${lan}`);
      if (options.tgStartDelayMs) await new Promise((r) => setTimeout(r, options.tgStartDelayMs));
      this.telegram.isRunning = true;
      this.telegram.port = 10808;
      tgEvents.push(`start-end:${lan}`);
      return 10808;
    }
    async stopTelegramProxy() {
      tgEvents.push('stop-begin');
      if (options.tgStopDelayMs) await new Promise((r) => setTimeout(r, options.tgStopDelayMs));
      this.telegram.isRunning = false;
      this.telegram.port = null;
      tgEvents.push('stop-end');
    }
    async stopAll() {
      await this.stopBootstrap();
      await this.stopPersonal();
      await this.stopTelegramProxy();
    }
  };

  const timers = [];
  const fakeSetTimeout = (fn, ms, ...args) => {
    const id = setTimeout(fn, ms, ...args);
    timers.push(id);
    return id;
  };

  const indexMod = loadTsModule('src/main/index.ts', {
    globals: {
      setTimeout: fakeSetTimeout,
    },
    mocks: {
      'node:fs': memFs.fsMock,
      electron: {
        app: appEmitter,
        BrowserWindow: class {
          constructor() {
            this.webContents = {
              setWindowOpenHandler() {},
              on() {},
              send(channel, payload) {
                if (channel === 'app:log') logs.push(payload);
              },
              reload() {
                reloadCalls++;
              },
              session: { setPermissionRequestHandler() {} },
            };
            mainWebContents = this.webContents;
          }
          static getAllWindows() {
            return [];
          }
          minimize() { options.onControl?.("minimize"); }
          close() { options.onControl?.("close"); }
          setMenuBarVisibility() {}
          loadFile() {}
          loadURL() {}
          on() {}
          isDestroyed() {
            return windowDestroyed;
          }
        },
        clipboard: { writeText() {}, readText: () => '' },
        ipcMain: { handle: (name, fn) => ipcHandlers.set(name, fn) },
        shell: { openExternal: options.openExternal ?? (async () => {}) },
        session: {
          fromPartition: () => ({
            setProxy: async () => {},
            closeAllConnections: async () => {
              diagnoseCloseCalls++;
              await new Promise((r) => setTimeout(r, 15));
            },
            fetch: async () => {
              diagnoseFetchCalls++;
              await new Promise((r) => setTimeout(r, 25));
              return {
                status: options.failFirstProbe && diagnoseFetchCalls === 1 ? 503 : 204,
                body: {
                  cancel: async () => {
                    diagnoseBodyCanceled++;
                  },
                },
              };
            },
          }),
        },
        dialog: {
          showSaveDialog: async () => ({ canceled: true }),
          showOpenDialog: async () => dialogOpenResult,
          showMessageBox: async () => ({ response: dialogConfirmResponse }),
        },
      },
      './cloudflare': {
        cancelWranglerLogin() {},
        hasOAuthToken: () => true,
        startWranglerOAuthLogin: async () => {
          loginHasStarted = true;
          loginStarted?.();
          await new Promise((r) => {
            loginRelease = r;
          });
          return '';
        },
      },
      './deploy': {
        deployBpbPages: async () => currentState,
        ensureAccountInfo: async () => ({ accEmail: 'a@b.c', accId: currentState.accId }),
      },
      './externalBrowser': {
        clearCleanBrowserProfile: () => ({ ok: true }),
        findChromiumBrowser: () => ({ browserName: 'Chrome', executable: null }),
        openInWizardBrowser: async () => ({ ok: true, browserName: 'Chrome' }),
        setWizardBrowserProxyUpstream() {},
        stopWizardBrowserProxy() {},
      },
      './gcoreApi': {
        autoSetupGcoreCdn: async () => {
          gcoreAutoSetupCalls++;
          await new Promise((r) => setTimeout(r, options.gcoreDelayMs ?? 30));
          return { ok: true, gcoreDomain: 'new.gcorecdn.com' };
        },
      },
      './gcoreTest': {
        probeGcoreNodes: async () => [],
        testDirectSubscription: async () => ({ ok: true }),
      },
      './singbox': { SingboxManager: mockSingbox },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: () => {
          loadStateCalls++;
          return currentState;
        },
        updateState: (patch) => {
          currentState = { ...currentState, ...patch };
          return currentState;
        },
        getStatePath: () => 'state.json',
        canEncryptState: () => true,
        restoreStateBackup: () => currentState,
        listProfiles: () => storedProfiles,
        getActiveProfileId: () => activeProfileId,
        createProfile: () => {
          const id = '22222222-2222-4222-8222-222222222222';
          storedProfiles.push({ id, label: 'VPN 2', ready: false });
          activeProfileId = id;
          return id;
        },
        activateProfile: (id) => {
          activeProfileId = id;
        },
        rotateProfileSecrets: () => {
          currentState = {
            ...currentState,
            vlUUID: '99999999-8888-4777-8666-555555555555',
            trPass: 'RotatedTrojanPass_9999',
            securePath: 'RotatedPath_9999',
            tgProxyPass: 'RotatedTgPass_9999',
          };
          return currentState;
        },
        exportPortableBackup: () => '{"portable":true}',
        importPortableBackup: () => {
          currentState = {
            ...currentState,
            vlUUID: '77777777-6666-4555-8444-333333333333',
            trPass: 'ImportedTrojanPass_777',
          };
          return currentState;
        },
      },
      './systemProxy': { SystemProxyManager: mockSysProxy },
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
    logs,
    memFs,
    indexMod,
    enableCalls,
    disableCalls,
    tgEvents,
    sysProxyState,
    getMainEvent: () => ({ sender: mainWebContents }),
    setWindowDestroyed: (v) => {
      windowDestroyed = v;
    },
    setConfirmResponse: (v) => {
      dialogConfirmResponse = v;
    },
    setOpenResult: (v) => {
      dialogOpenResult = v;
    },
    triggerExit: (...args) => exitHandler?.(...args),
    waitForLoginStart: () =>
      loginHasStarted
        ? Promise.resolve()
        : new Promise((resolve) => {
            loginStarted = resolve;
          }),
    releaseLogin: () => loginRelease?.(),
    cleanupTimers: () => {
      for (const id of timers) clearTimeout(id);
    },
    stats: () => ({
      loadStateCalls,
      gcoreAutoSetupCalls,
      diagnoseCloseCalls,
      diagnoseFetchCalls,
      diagnoseBodyCanceled,
      reloadCalls,
      currentState,
      activeProfileId,
    }),
  };
}

// 1. store.loadState normalization + empty nodes preserved + prototype pollution stripped
test('store.loadState normalizes invalid/empty/null/out-of-range fields, strips unknown keys, and preserves nodes: []', async () => {
  const { memFs, store } = createStoreFixture();

  const dirty =
    '{' +
    '"__proto__":{"pollutedFromLoad":true},' +
    '"unknownKey":"drop-me",' +
    '"projectName":"",' +
    '"vlUUID":"   ",' +
    '"trPass":null,' +
    '"securePath":12345,' +
    '"tgProxyUser":"",' +
    '"tgProxyPass":null,' +
    '"tgProxyPort":70000,' +
    '"autoReconnect":"yes",' +
    '"protectSystemProxy":1,' +
    '"tgProxyLan":"no",' +
    '"dnsUpstream":"google",' +
    '"strictTls13":"false",' +
    '"utlsFingerprint":"ie11",' +
    '"accId":123,' +
    '"nameServers":["ns1.example",42],' +
    '"nodes":[["92.223.84.84","NL"]]' +
    '}';
  memFs.files.set('state.json', dirty);

  const loaded = await store.loadState();
  assert.equal(({}).pollutedFromLoad, undefined);
  assert.equal('unknownKey' in loaded, false);
  assert.ok(loaded.projectName.startsWith('weather-notes-'));
  assert.match(loaded.vlUUID, /^[0-9a-f-]{36}$/i);
  assert.ok(loaded.trPass.length >= 20);
  assert.ok(loaded.securePath.length >= 16);
  assert.ok(loaded.tgProxyUser.startsWith('tg'));
  assert.ok(loaded.tgProxyPass.length >= 10);
  assert.equal(loaded.tgProxyPort, 10808);
  assert.equal(loaded.autoReconnect, true);
  assert.equal(loaded.protectSystemProxy, false);
  assert.equal(loaded.tgProxyLan, false);
  assert.equal(loaded.dnsUpstream, 'adguard');
  assert.equal(loaded.strictTls13, true);
  assert.equal(loaded.utlsFingerprint, 'chrome');
  assert.equal(loaded.accId, undefined);
  assert.equal(loaded.nameServers, undefined);
  assert.deepEqual(plain(loaded.nodes), [['92.223.84.84', 'NL']]);

  // Migrated file persisted cleanly without unknown keys
  const persisted = JSON.parse(memFs.files.get('state.json'));
  assert.equal('unknownKey' in persisted, false);
  assert.equal(persisted.tgProxyPort, 10808);

  // Intentionally empty nodes: [] MUST survive reload
  await store.updateState({ nodes: [] });
  const reloaded = await store.loadState();
  assert.deepEqual(plain(reloaded.nodes), []);
});

test('store.loadState replaces invalid projectName format and preserves valid names', async () => {
  const { memFs, store } = createStoreFixture();
  memFs.files.set(
    'state.json',
    JSON.stringify({
      projectName: '../Bad Name!',
      vlUUID: '00000000-0000-4000-8000-000000000000',
      trPass: 'valid-password-123456',
      securePath: 'valid-secure-path-1234',
      tgProxyUser: 'tguser1',
      tgProxyPass: 'tgpass123456',
    })
  );
  const replaced = await store.loadState();
  assert.ok(replaced.projectName.startsWith('weather-notes-'));

  memFs.files.set(
    'state.json',
    JSON.stringify({
      projectName: 'p',
      vlUUID: '00000000-0000-4000-8000-000000000000',
      trPass: 'valid-password-123456',
      securePath: 'valid-secure-path-1234',
      tgProxyUser: 'tguser1',
      tgProxyPass: 'tgpass123456',
    })
  );
  const preservedShort = await store.loadState();
  assert.equal(preservedShort.projectName, 'p');
});

test('store.readProfileIndex rejects invalid JSON and non-object roots without modifying profiles.json', async () => {
  const { memFs, store } = createStoreFixture();
  for (const raw of ['{broken', 'null', '[]']) {
    memFs.files.set('profiles.json', raw);
    await assert.rejects(() => store.loadState(), /Повреждён список VPN-профилей/);
    assert.equal(memFs.files.get('profiles.json'), raw);
  }
});

// 2. importPortableBackup & restoreStateBackup sanitize legacy backups + invalid JSON
test('store.importPortableBackup and restoreStateBackup sanitize legacy backups, block prototype pollution, and handle invalid JSON', async () => {
  const { memFs, cryptoBackup, store } = createStoreFixture({ encrypted: true });
  await store.loadState();

  const legacyPortableObj = JSON.parse(
    '{' +
      '"__proto__":{"pollutedPortable":true},' +
      '"evilField":"nope",' +
      '"projectName":"legacy-proj",' +
      '"vlUUID":"11111111-2222-4333-8444-555555555555",' +
      '"trPass":"LegacyTrPass_1234",' +
      '"securePath":"LegacySecPath_1234",' +
      '"tgProxyPort":0,' +
      '"autoReconnect":"nope",' +
      '"nodes":[["192.0.2.5","Legacy Node"]]' +
      '}'
  );
  const portableRaw = cryptoBackup.encryptPortableBackup(legacyPortableObj, 'StrongPass123!');
  const imported = await store.importPortableBackup(portableRaw, 'StrongPass123!');
  assert.equal(({}).pollutedPortable, undefined);
  assert.equal('evilField' in imported, false);
  assert.equal(imported.projectName, 'legacy-proj');
  assert.equal(imported.tgProxyPort, 10808);
  assert.equal(imported.autoReconnect, true);
  assert.ok(imported.tgProxyUser.startsWith('tg'));
  assert.ok(imported.tgProxyPass.length >= 10);
  assert.equal(imported.dnsUpstream, 'adguard');
  assert.equal(imported.strictTls13, true);
  assert.equal(imported.utlsFingerprint, 'chrome');
  assert.deepEqual(plain(imported.nodes), [['192.0.2.5', 'Legacy Node']]);

  // restoreStateBackup: invalid JSON gives clear error
  memFs.files.set('corrupt.vpnbackup', '{not-json');
  await assert.rejects(() => store.restoreStateBackup('corrupt.vpnbackup'), /ожидается JSON/);

  // restoreStateBackup: legacy encrypted backup with extra keys & bad port/booleans
  const legacyDiskPayload = {
    encrypted: true,
    data: Buffer.from(
      '{' +
        '"__proto__":{"pollutedRestore":true},' +
        '"extraKey":"strip-me",' +
        '"projectName":"restored-legacy",' +
        '"vlUUID":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",' +
        '"trPass":"RestoredTrPass_123",' +
        '"securePath":"RestoredSec_12345",' +
        '"tgProxyPort":-5,' +
        '"strictTls13":"bad",' +
        '"dnsUpstream":"bad",' +
        '"utlsFingerprint":"bad",' +
        '"nodes":[["192.0.2.9","Restored Node"]]' +
        '}',
      'utf8'
    )
      .map((b) => b ^ 0x5a)
      .toString('base64'),
  };
  memFs.files.set('legacy.vpnbackup', JSON.stringify(legacyDiskPayload));
  const restored = await store.restoreStateBackup('legacy.vpnbackup');
  assert.equal(({}).pollutedRestore, undefined);
  assert.equal('extraKey' in restored, false);
  assert.equal(restored.projectName, 'restored-legacy');
  assert.equal(restored.tgProxyPort, 10808);
  assert.equal(restored.strictTls13, true);
  assert.equal(restored.dnsUpstream, 'adguard');
  assert.equal(restored.utlsFingerprint, 'chrome');
  assert.ok(restored.tgProxyUser.startsWith('tg'));
  assert.ok(restored.tgProxyPass.length >= 10);
});

// 3. cryptoBackup CPU DoS guard + plaintext zeroing + prototype pollution strip
test('cryptoBackup enforces 128*N*r*p <= 64 MiB, rejects non-canonical base64, strips unknown keys, and zeroes plaintext buffers', () => {
  const trackedPlaintextBuffers = [];
  const originalBufferFrom = Buffer.from.bind(Buffer);
  const originalBufferConcat = Buffer.concat.bind(Buffer);

  const trackedBuffer = new Proxy(Buffer, {
    get(target, prop, receiver) {
      if (prop === 'from') {
        return (...args) => {
          const buf = originalBufferFrom(...args);
          if (typeof args[0] === 'string' && args[1] === 'utf8' && args[0].includes('SuperSecretPlaintextMarker')) {
            trackedPlaintextBuffers.push({ stage: 'encrypt', buf });
          }
          return buf;
        };
      }
      if (prop === 'concat') {
        return (...args) => {
          const buf = originalBufferConcat(...args);
          if (buf.toString('utf8').includes('SuperSecretPlaintextMarker')) {
            trackedPlaintextBuffers.push({ stage: 'decrypt', buf });
          }
          return buf;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const cb = loadTsModule('src/main/cryptoBackup.ts', { globals: { Buffer: trackedBuffer } });
  const state = makeSampleState({ trPass: 'SuperSecretPlaintextMarker_42' });
  const raw = cb.encryptPortableBackup(state, 'CorrectPassphrase!1');
  const env = JSON.parse(raw);

  // Reject N=65536, r=4, p=4 (mem=32 MiB passes, CPU=128 MiB > 64 MiB must fail)
  const cpuDosEnv = { ...env, kdfParams: { N: 65536, r: 4, p: 4, keyLen: 32 } };
  assert.throws(
    () => cb.decryptPortableBackup(JSON.stringify(cpuDosEnv), 'CorrectPassphrase!1'),
    /Недопустимые параметры KDF/
  );

  // Reject N=32768, r=8, p=3 (CPU=96 MiB > 64 MiB)
  const cpuDosEnv2 = { ...env, kdfParams: { N: 32768, r: 8, p: 3, keyLen: 32 } };
  assert.throws(
    () => cb.decryptPortableBackup(JSON.stringify(cpuDosEnv2), 'CorrectPassphrase!1'),
    /Недопустимые параметры KDF/
  );

  // Standard N=32768, r=8, p=1 passes and zeroes plaintext buffer
  const restored = cb.decryptPortableBackup(raw, 'CorrectPassphrase!1');
  assert.equal(restored.trPass, 'SuperSecretPlaintextMarker_42');
  const encryptBufs = trackedPlaintextBuffers.filter((x) => x.stage === 'encrypt');
  const decryptBufs = trackedPlaintextBuffers.filter((x) => x.stage === 'decrypt');
  assert.ok(encryptBufs.length >= 1, 'expected encrypt plaintext buffer');
  assert.ok(decryptBufs.length >= 1, 'expected decrypt plaintext buffer');
  for (const { stage, buf } of trackedPlaintextBuffers) {
    assert.ok(buf.every((b) => b === 0), `expected ${stage} plaintext buffer to be zeroed`);
  }

  // Non-canonical base64 padding bits rejected
  const ivChars = env.iv.split('');
  assert.equal(ivChars.length, 16);
  const nonCanonicalSalt = env.salt.slice(0, -2) + 'B=';
  if (nonCanonicalSalt !== env.salt) {
    const badEnv = { ...env, salt: nonCanonicalSalt };
    assert.throws(
      () => cb.decryptPortableBackup(JSON.stringify(badEnv), 'CorrectPassphrase!1'),
      /Некорректный формат/
    );
  }
});

// 4. systemProxy timeouts, NaN guard, ENOENT unlink, persistBackup rollback
test('systemProxy handles NaN ProxyEnable, normalizes targetEnable, sets timeouts, ignores ENOENT on unlink, and keeps backup on port-change persist failure', async () => {
  const memFs = createMemoryFs();
  const seenTimeouts = [];
  const registry = { ProxyEnable: '0xZZZ', ProxyServer: 'orig.local:8080' };
  const execFile = async (command, args, opts) => {
    seenTimeouts.push({ command, timeout: opts?.timeout });
    if (command === 'powershell') return { stdout: '' };
    if (args[0] === 'query') {
      return {
        stdout:
          `    ProxyEnable    REG_DWORD    ${registry.ProxyEnable}\r\n` +
          (registry.ProxyServer ? `    ProxyServer    REG_SZ    ${registry.ProxyServer}` : ''),
      };
    }
    if (args[0] === 'delete') delete registry[args[3]];
    else registry[args[3]] = args[7];
    return { stdout: '' };
  };
  const { SystemProxyManager } = loadTsModule('src/main/systemProxy.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': { execFile },
      'node:util': { promisify: (fn) => fn },
      electron: { app: { getPath: () => '.' } },
    },
  });

  const mgr = new SystemProxyManager();
  await assert.rejects(mgr.enable(0), /Недопустимый порт/);
  await assert.rejects(mgr.enable(70000), /Недопустимый порт/);

  await mgr.enable(10809);
  assert.equal(registry.ProxyEnable, '1');
  assert.equal(registry.ProxyServer, '127.0.0.1:10809');
  assert.ok(seenTimeouts.some((t) => t.command === 'reg' && t.timeout === 15_000));
  assert.ok(seenTimeouts.some((t) => t.command === 'powershell' && t.timeout === 10_000));

  // Fail persistBackup on port change: previous backup MUST be preserved so rollback restores original settings
  memFs.setRenameFail(true);
  await assert.rejects(mgr.enable(10810), /rename failed/);
  memFs.setRenameFail(false);
  assert.equal(mgr.enabled, false);
  assert.equal(registry.ProxyEnable, '0');
  assert.equal(registry.ProxyServer, 'orig.local:8080');

  // ENOENT race during restore unlinkSync is ignored
  await mgr.enable(10811);
  memFs.setUnlinkEnoent(true);
  await mgr.disable();
  assert.equal(mgr.enabled, false);

  // Non-zero DWORD (0x2) normalizes to '1' on restore
  registry.ProxyEnable = '0x2';
  registry.ProxyServer = 'corp.local:3128';
  memFs.setUnlinkEnoent(false);
  await mgr.enable(10812);
  await mgr.disable();
  assert.equal(registry.ProxyEnable, '1');
  assert.equal(registry.ProxyServer, 'corp.local:3128');
});

test('Hiddify uses only the saved subscription and rejects malformed profile data', async t => {
  const links = [];
  const h = createIndexHarness({ openExternal: async url => links.push(url) });
  t.after(() => h.cleanupTimers());
  await new Promise(resolve => setImmediate(resolve));
  const event = h.getMainEvent();
  const open = h.ipcHandlers.get('subscription:openHiddify');
  assert.equal((await open(event, 'file:///other')).ok, true);
  assert.deepEqual(links, ['hiddify://import/https://cdn.example.org/SecPath_ABCDEF123456/gcore#weather-notes-abc123']);
  assert.equal((await h.ipcHandlers.get('browser:openExternal')(event, links[0])).ok, false);
  h.stats().currentState.securePath = 'unsafe#link';
  assert.equal((await open(event)).ok, false);
  assert.equal(links.length, 1);
});

test('retrying missing rule lists restarts the active session only', async t => {
  const h = createIndexHarness({
    startPersonalImpl(singbox) {
      singbox.personal.isRunning = true;
      singbox.personal.port = 21001;
      singbox.ruleStatus = { ads: 'unavailable', geoIp: 'off' };
      return 21001;
    },
  });
  t.after(() => h.cleanupTimers());
  await new Promise(resolve => setImmediate(resolve));
  const event = h.getMainEvent();
  const first = await h.ipcHandlers.get('myvpn:start')(event);
  const retry = h.ipcHandlers.get('myvpn:retryRules');
  assert.equal(first.status.rules.ads, 'unavailable');
  const second = await retry(event, first.status.sessionId);
  assert.equal(second.ok, true);
  assert.notEqual(second.status.sessionId, first.status.sessionId);
  assert.equal((await retry(event, first.status.sessionId)).ok, false);
  assert.equal(h.enableCalls.length, 2);
  assert.equal((await h.ipcHandlers.get('myvpn:stop')(event)).rules, undefined);
});

// 5. index.ts: appliedSysProxyPort re-applies system proxy when port changes during reconnect
test('index.ts updates OS system proxy when protectSystemProxy is enabled and sing-box reconnects on a new port', async () => {
  const h = createIndexHarness({
    stateOverrides: { protectSystemProxy: true, autoReconnect: true },
    personalPorts: [21001, 21002],
  });
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    const started = await h.ipcHandlers.get('myvpn:start')(ev);
    assert.equal(started.ok, true);
    assert.deepEqual(h.enableCalls, [21001]);

    // Simulate sing-box crash with protectSystemProxy=true -> proxy stays enabled, reconnect timer fires
    h.sysProxyState.singbox.personal.isRunning = false;
    h.sysProxyState.singbox.personal.port = null;
    h.triggerExit('personal', 1, null);

    // Wait for first reconnect delay (2000ms) + async tick
    await new Promise((r) => setTimeout(r, 2150));
    assert.deepEqual(h.enableCalls, [21001, 21002], 'expected sysProxy.enable called again with new port 21002');

    // Stop resets appliedSysProxyPort
    await h.ipcHandlers.get('myvpn:stop')(ev);
    assert.ok(h.disableCalls.length >= 1);
  } finally {
    h.cleanupTimers();
  }
});

// 6. index.ts: tgproxy:start / tgproxy:stop serialization + cleanupAll reset
test('index.ts serializes tgproxy:start/stop and waits for telegramQueue on cleanupAll and profiles:change', async () => {
  const h = createIndexHarness({ tgStartDelayMs: 40, tgStopDelayMs: 20 });
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    const p1 = h.ipcHandlers.get('tgproxy:start')(ev, true);
    const p2 = h.ipcHandlers.get('tgproxy:stop')(ev);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.tgProxyRunning, false);
    assert.equal(r2.tgProxyLan, false);
    assert.deepEqual(h.tgEvents, ['start-begin:true', 'start-end:true', 'stop-begin', 'stop-end']);

    // Start again, then quit -> cleanupAll waits for telegramQueue and resets tgProxyLanEnabled
    const startDuringQuit = h.ipcHandlers.get('tgproxy:start')(ev, true);
    await new Promise((r) => setTimeout(r, 10));
    const quitEvent = { prevented: false, preventDefault() { this.prevented = true; } };
    h.appEmitter.emit('before-quit', quitEvent);
    assert.equal(quitEvent.prevented, true);
    await startDuringQuit;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(h.sysProxyState.singbox.telegram.isRunning, false);
  } finally {
    h.cleanupTimers();
  }
});

// 7. index.ts: gcore:autoSetup prevents duplicate parallel calls
test('index.ts deduplicates parallel gcore:autoSetup calls and blocks profile switching while running', async () => {
  const h = createIndexHarness({ gcoreDelayMs: 40 });
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    const p1 = h.ipcHandlers.get('gcore:autoSetup')(ev, 'token-123');
    const p2 = h.ipcHandlers.get('gcore:autoSetup')(ev, 'token-123');
    const switchDuringSetup = await h.ipcHandlers.get('profiles:change')(ev, undefined);
    assert.equal(switchDuringSetup.ok, false);

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, false);
    assert.match(r2.error, /уже выполняется/);
    assert.equal(h.stats().gcoreAutoSetupCalls, 1);

    // Empty token rejected
    const rEmpty = await h.ipcHandlers.get('gcore:autoSetup')(ev, '   ');
    assert.equal(rEmpty.ok, false);
  } finally {
    h.cleanupTimers();
  }
});

// 8. index.ts: security:rotate-keys & security:import-portable-backup guards
test('index.ts enforces busy/shutdown guards on security:rotate-keys and confirmation dialog on security:import-portable-backup', async () => {
  const h = createIndexHarness({ confirmResponse: 0 });
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();
  const badEv = { sender: { rogue: true } };

  try {
    // Unauthorized sender still throws for rotate-keys
    await assert.rejects(h.ipcHandlers.get('security:rotate-keys')(badEv), /Недопустимый отправитель/);

    // Busy (personal VPN active) -> returns { ok: false, error }
    await h.ipcHandlers.get('myvpn:start')(ev);
    const rotBusy = await h.ipcHandlers.get('security:rotate-keys')(ev);
    assert.equal(rotBusy.ok, false);
    assert.match(rotBusy.error, /Остановите прокси/);
    await h.ipcHandlers.get('myvpn:stop')(ev);

    // Busy (login in progress) -> returns { ok: false, error }
    const loginPromise = h.ipcHandlers.get('cf:login')(ev, false);
    await h.waitForLoginStart();
    const rotLogin = await h.ipcHandlers.get('security:rotate-keys')(ev);
    assert.equal(rotLogin.ok, false);
    h.releaseLogin();
    await loginPromise;

    // Idle -> succeeds
    const rotOk = await h.ipcHandlers.get('security:rotate-keys')(ev);
    assert.equal(rotOk.ok, true);
    assert.equal(rotOk.state.vlUUID, '99999999-8888-4777-8666-555555555555');

    // import-portable-backup requires confirmation dialog (response=0 cancels)
    h.memFs.files.set('backup.vpnbak', '{}');
    const canceled = await h.ipcHandlers.get('security:import-portable-backup')(ev, 'StrongPass123!');
    assert.equal(canceled.ok, false);
    assert.equal(canceled.canceled, true);

    // response=1 proceeds
    h.setConfirmResponse(1);
    const imported = await h.ipcHandlers.get('security:import-portable-backup')(ev, 'StrongPass123!');
    assert.equal(imported.ok, true);
    assert.equal(imported.state.vlUUID, '77777777-6666-4555-8444-333333333333');

    // Blocked during quit
    const quitEvent = { prevented: false, preventDefault() { this.prevented = true; } };
    h.appEmitter.emit('before-quit', quitEvent);
    const rotQuit = await h.ipcHandlers.get('security:rotate-keys')(ev);
    assert.equal(rotQuit.ok, false);
    const impQuit = await h.ipcHandlers.get('security:import-portable-backup')(ev, 'StrongPass123!');
    assert.equal(impQuit.ok, false);
    assert.match(impQuit.error, /завершает работу/);
  } finally {
    h.cleanupTimers();
  }
});

// 9. index.ts: state:update trims IP, rejects duplicates & private/reserved IPv4, allows 192.0.2.x
test('index.ts state:update trims IPv4, rejects duplicates and private/reserved ranges, and allows 192.0.2.x', async () => {
  const h = createIndexHarness();
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    const blocked = [
      '0.1.2.3',
      '10.0.0.1',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '198.18.0.1',
      '198.19.255.254',
      '224.0.0.1',
      '240.0.0.1',
    ];
    for (const ip of blocked) {
      await assert.rejects(
        h.ipcHandlers.get('state:update')(ev, { nodes: [[ip, 'bad']] }),
        /приватный или зарезервированный/,
        `expected ${ip} rejected`
      );
    }

    // Duplicate detection after trimming
    await assert.rejects(
      h.ipcHandlers.get('state:update')(ev, {
        nodes: [
          ['92.223.84.84', 'A'],
          [' 92.223.84.84 ', 'B'],
        ],
      }),
      /Дублирующийся/
    );

    // Trimming + 192.0.2.x allowed
    const updated = await h.ipcHandlers.get('state:update')(ev, {
      nodes: [
        [' 192.0.2.10 ', 'Doc Test'],
        ['  92.223.84.84  ', 'Gcore NL'],
      ],
    });
    assert.deepEqual(plain(updated.nodes), [
      ['192.0.2.10', 'Doc Test'],
      ['92.223.84.84', 'Gcore NL'],
    ]);
  } finally {
    h.cleanupTimers();
  }
});

// 10. index.ts: redactLogMessage + no premature loadState() before app:init
test('index.ts redacts proxy URLs, all UUID versions, access_token/api_key, and avoids loadState() before app:init', async () => {
  const h = createIndexHarness();
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    // Trigger emitLog via browser:openExternal blocked URL BEFORE app:init
    const beforeCalls = h.stats().loadStateCalls;
    await h.ipcHandlers.get('browser:openExternal')(ev, 'javascript:alert(1)');
    assert.equal(h.stats().loadStateCalls, beforeCalls, 'logging before app:init must not call loadState()');

    const sample = [
      'tg://socks?server=1.2.3.4&port=10808&user=u&pass=secretTg',
      'vless://00000000-0000-0000-0000-000000000001@host:443#n',
      'trojan://trSecret@host:443#n',
      'vmess://ewogICJ2IjogIjIiCn0=',
      'ss://YWVzLTI1Ni1nY206cGFzcw==@host:443',
      'hy2://hySecret@host:443',
      'hysteria2://hy2Secret@host:443',
      'tuic://uuid:tuicSecret@host:443',
      'uuid_v1=550e8400-e29b-11d4-a716-446655440000',
      'uuid_nil=00000000-0000-0000-0000-000000000001',
      'access_token=AccessTokSecret99',
      'api_key="ApiKeySecret88"',
      'dyn=LongSecretValueXYZ short=Long',
    ].join(' ');
    const redacted = h.indexMod.redactLogMessage(sample, ['Long', 'LongSecretValueXYZ']);

    for (const leaked of [
      'secretTg',
      'trSecret',
      'ewogICJ2IjogIjIiCn0=',
      'YWVzLTI1Ni1nY206cGFzcw==',
      'hySecret',
      'hy2Secret',
      'tuicSecret',
      '550e8400-e29b-11d4-a716-446655440000',
      '00000000-0000-0000-0000-000000000001',
      'AccessTokSecret99',
      'ApiKeySecret88',
      'LongSecretValueXYZ',
    ]) {
      assert.equal(redacted.includes(leaked), false, `secret "${leaked}" leaked in: ${redacted}`);
    }
    assert.ok(redacted.includes('[URL скрыт]'));
    assert.ok(redacted.includes('[UUID скрыт]'));

    // After app:init, dynamic secrets are cached and redacted without extra loadState() hits
    await h.ipcHandlers.get('app:init')(ev);
    const afterInitCalls = h.stats().loadStateCalls;
    await h.ipcHandlers.get('browser:openExternal')(ev, `file:///${h.stats().currentState.trPass}`);
    assert.equal(h.stats().loadStateCalls, afterInitCalls);
    assert.ok(h.logs.some((l) => !l.message.includes(h.stats().currentState.trPass)));
  } finally {
    h.cleanupTimers();
  }
});

// 11. index.ts: myvpn:diagnose deduplicates concurrent probes and cancels res.body
test('index.ts myvpn:diagnose deduplicates parallel calls and cancels response body', async () => {
  const h = createIndexHarness();
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    await h.ipcHandlers.get('myvpn:start')(ev);
    const [d1, d2] = await Promise.all([
      h.ipcHandlers.get('myvpn:diagnose')(ev),
      h.ipcHandlers.get('myvpn:diagnose')(ev),
    ]);
    assert.equal(d1.ok, true);
    assert.equal(d2.ok, true);
    assert.equal(h.stats().diagnoseCloseCalls, 1);
    assert.equal(h.stats().diagnoseFetchCalls, 1);
    assert.equal(h.stats().diagnoseBodyCanceled, 1);
  } finally {
    h.cleanupTimers();
  }
});

// 12. index.ts: bootstrap:stop cancels in-flight startBootstrapInternal & destroyed window reload guard
test('index.ts bootstrap:stop cancels in-flight bootstrap start and profiles:change skips reload on destroyed window', async () => {
  let resolveBoot;
  const h = createIndexHarness({
    bootstrapConfigured: true,
    startBootstrapImpl: (mgr) =>
      new Promise((resolve) => {
        resolveBoot = () => {
          mgr.bootstrap.isRunning = true;
          mgr.bootstrap.port = 18080;
          resolve(18080);
        };
      }),
  });
  await new Promise((r) => setImmediate(r));
  const ev = h.getMainEvent();

  try {
    const startP = h.ipcHandlers.get('bootstrap:start')(ev);
    await new Promise((r) => setImmediate(r));
    await h.ipcHandlers.get('bootstrap:stop')(ev);
    resolveBoot();
    const startRes = await startP;
    assert.equal(startRes.ok, false);
    assert.match(startRes.error, /отменён/);
    assert.equal(h.sysProxyState.singbox.bootstrap.isRunning, false);

    // profiles:change with window destroyed right after returning must not throw
    const sw = await h.ipcHandlers.get('profiles:change')(ev, undefined);
    assert.equal(sw.ok, true);
    h.setWindowDestroyed(true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.stats().reloadCalls, 0);
  } finally {
    h.cleanupTimers();
  }
});

test('proxy verification retries a failed endpoint once without stopping the VPN', async t => {
  const h = createIndexHarness({ failFirstProbe: true });
  t.after(() => h.cleanupTimers());
  await new Promise(resolve => setImmediate(resolve));
  const ev = h.getMainEvent();
  await h.ipcHandlers.get('myvpn:start')(ev);
  const result = await h.ipcHandlers.get('myvpn:diagnose')(ev);
  assert.equal(result.ok, true);
  assert.equal(h.stats().diagnoseFetchCalls, 2);
  assert.equal(h.stats().diagnoseBodyCanceled, 2);
  assert.equal(h.sysProxyState.singbox.personal.isRunning, true);
});

test('window controls target only the main window and ignore unsupported actions', async t => {
  const calls = [];
  const h = createIndexHarness({ onControl: action => calls.push(action) });
  t.after(() => h.cleanupTimers());
  await new Promise(resolve => setImmediate(resolve));
  const command = h.ipcHandlers.get('app:windowControl');
  await command(h.getMainEvent(), 'minimize');
  await command(h.getMainEvent(), 'maximize');
  await command(h.getMainEvent(), 'close');
  assert.deepEqual(calls, ['minimize', 'close']);
});
