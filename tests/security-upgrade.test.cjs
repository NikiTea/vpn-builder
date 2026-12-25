const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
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
    console,
    AbortSignal,
    ...globals,
  });
  return mod.exports;
}

function createMemoryFs() {
  const files = new Map();
  const rmCalls = [];
  return {
    files,
    rmCalls,
    fsMock: {
      existsSync: (file) => files.has(file),
      readFileSync: (file) => files.get(file),
      writeFileSync: (file, value) => files.set(file, String(value)),
      mkdirSync() {},
      renameSync(from, to) {
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync: (file) => files.delete(file),
      rmSync(file, opts) {
        rmCalls.push({ file, opts });
        files.delete(file);
      },
      statSync: (file) => ({ size: Buffer.byteLength(files.get(file) || '') }),
      copyFileSync: (from, to) => files.set(to, files.get(from)),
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

function loadSingboxModule(extraMocks = {}) {
  return loadTsModule('src/main/singbox.ts', {
    platform: 'win32',
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
      ...extraMocks,
    },
  });
}

function checkSingboxConfigWithBinary(config, label) {
  const binPath = path.join(__dirname, '..', 'resources', 'bin', 'win-x64', 'sing-box.exe');
  assert.ok(fs.existsSync(binPath), `sing-box binary missing at ${binPath}`);
  const res = spawnSync(binPath, ['check', '-c', 'stdin'], {
    input: JSON.stringify(config),
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(
    res.status,
    0,
    `sing-box check failed for ${label} (status=${res.status}):\nstdout: ${res.stdout}\nstderr: ${res.stderr}`
  );
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test('singbox config generation uses encrypted DoH with detour, local only as default_domain_resolver, strictTls13, and utlsFingerprint', () => {
  const sb = loadSingboxModule();

  // Bootstrap config: cloudflare default + strictTls13 default + chrome default
  const bootstrapCf = sb.buildBootstrapSingboxConfig(10809, {
    enabled: true,
    server: '92.223.84.84',
    port: 443,
    uuid: '11111111-2222-4333-8444-555555555555',
    sni: 'boot.example.org',
    host: 'boot.example.org',
    path: '/vl/gcore',
  });
  assert.equal(bootstrapCf.dns.final, 'remote');
  assert.deepEqual(plain(bootstrapCf.dns.servers[0]), {
    type: 'https',
    tag: 'remote',
    server: '1.1.1.1',
    path: '/dns-query',
    tls: {
      enabled: true,
      server_name: 'cloudflare-dns.com',
    },
    detour: 'bootstrap-proxy',
  });
  assert.deepEqual(plain(bootstrapCf.dns.servers[1]), { type: 'local', tag: 'local' });
  assert.equal(bootstrapCf.route.default_domain_resolver, 'local');
  assert.equal(bootstrapCf.outbounds[0].tls.min_version, '1.3');
  assert.equal(bootstrapCf.outbounds[0].tls.utls.fingerprint, 'chrome');

  // Personal config: quad9, strictTls13=false, utlsFingerprint='randomized'
  const personalQuad9 = sb.buildPersonalSingboxConfig(
    10810,
    makeSampleState({
      dnsUpstream: 'quad9',
      strictTls13: false,
      utlsFingerprint: 'randomized',
    })
  );
  assert.equal(personalQuad9.dns.final, 'remote');
  assert.deepEqual(plain(personalQuad9.dns.servers[0]), {
    type: 'https',
    tag: 'remote',
    server: '9.9.9.9',
    path: '/dns-query',
    tls: {
      enabled: true,
      server_name: 'dns.quad9.net',
    },
    detour: 'proxy',
  });
  assert.equal(personalQuad9.route.default_domain_resolver, 'local');
  const vlessOutbounds = personalQuad9.outbounds.filter((o) => o.type === 'vless');
  assert.equal(vlessOutbounds.length, 2);
  for (const ob of vlessOutbounds) {
    assert.equal('min_version' in ob.tls, false, 'min_version should be omitted when strictTls13 is false');
    assert.equal(ob.tls.utls.fingerprint, 'randomized');
  }

  // Telegram config: firefox & safari fingerprints, cloudflare & quad9
  for (const fp of ['chrome', 'firefox', 'safari', 'randomized']) {
    const tgCfg = sb.buildTelegramSocksConfig(
      10808,
      makeSampleState({ dnsUpstream: 'quad9', strictTls13: true, utlsFingerprint: fp }),
      true
    );
    assert.equal(tgCfg.dns.final, 'remote');
    assert.equal(tgCfg.dns.servers[0].server, '9.9.9.9');
    assert.equal(tgCfg.dns.servers[0].detour, 'auto');
    assert.equal(tgCfg.route.default_domain_resolver, 'local');
    const tgVless = tgCfg.outbounds.filter((o) => o.type === 'vless');
    for (const ob of tgVless) {
      assert.equal(ob.tls.min_version, '1.3');
      assert.equal(ob.tls.utls.fingerprint, fp);
    }
  }
});

test('real sing-box.exe binary validates bootstrap, personal, and telegram configs via stdin', (t) => {
  const binPath = path.join(__dirname, '..', 'resources', 'bin', 'win-x64', 'sing-box.exe');
  if (process.env.CI && !fs.existsSync(binPath)) {
    t.skip('sing-box binary not fetched in CI test job');
    return;
  }
  const sb = loadSingboxModule();

  const bootstrapCf = sb.buildBootstrapSingboxConfig(18081, {
    enabled: true,
    server: '92.223.84.84',
    port: 443,
    uuid: '11111111-2222-4333-8444-555555555555',
    sni: 'boot.example.org',
    host: 'boot.example.org',
    path: '/vl/gcore',
  });
  checkSingboxConfigWithBinary(bootstrapCf, 'bootstrap-cloudflare');

  const bootstrapQ9 = sb.buildBootstrapSingboxConfig(
    18082,
    {
      enabled: true,
      server: '92.223.84.84',
      port: 443,
      uuid: '11111111-2222-4333-8444-555555555555',
      sni: 'boot.example.org',
      host: 'boot.example.org',
      path: '/vl/gcore',
    },
    { dnsUpstream: 'quad9', strictTls13: false, utlsFingerprint: 'firefox' }
  );
  checkSingboxConfigWithBinary(bootstrapQ9, 'bootstrap-quad9-firefox');

  const personalCf = sb.buildPersonalSingboxConfig(
    18083,
    makeSampleState({ dnsUpstream: 'cloudflare', strictTls13: true, utlsFingerprint: 'chrome' })
  );
  checkSingboxConfigWithBinary(personalCf, 'personal-cloudflare-tls13-chrome');

  const personalQ9 = sb.buildPersonalSingboxConfig(
    18084,
    makeSampleState({ dnsUpstream: 'quad9', strictTls13: false, utlsFingerprint: 'randomized' })
  );
  checkSingboxConfigWithBinary(personalQ9, 'personal-quad9-relaxed-randomized');

  const tgLocal = sb.buildTelegramSocksConfig(
    18085,
    makeSampleState({ dnsUpstream: 'cloudflare', strictTls13: true, utlsFingerprint: 'safari' }),
    false
  );
  checkSingboxConfigWithBinary(tgLocal, 'telegram-local-safari');

  const tgLan = sb.buildTelegramSocksConfig(
    18086,
    makeSampleState({ dnsUpstream: 'quad9', strictTls13: true, utlsFingerprint: 'firefox' }),
    true
  );
  checkSingboxConfigWithBinary(tgLan, 'telegram-lan-quad9-firefox');
});

test('SingboxProcess.start pipes config via stdin without writing secrets to disk', async () => {
  const memFs = createMemoryFs();
  memFs.files.set(path.join('resources', 'bin', 'win-x64', 'sing-box.exe'), 'stub');

  const stubListener = net.createServer((s) => s.end());
  const listenPort = await new Promise((resolve) => {
    stubListener.listen(0, '127.0.0.1', () => resolve(stubListener.address().port));
  });

  let spawnedArgs = null;
  let spawnedOpts = null;
  let stdinWritten = '';
  let stdinEnded = false;

  const sb = loadSingboxModule({
    'node:fs': memFs.fsMock,
    'node:child_process': {
      spawn(_bin, args, opts) {
        spawnedArgs = args;
        spawnedOpts = opts;
        const child = new EventEmitter();
        child.stdin = new EventEmitter();
        child.stdin.write = (chunk) => {
          stdinWritten += String(chunk);
        };
        child.stdin.end = () => {
          stdinEnded = true;
        };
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
  });

  const mgr = new sb.SingboxManager(() => {});
  const cfg = sb.buildPersonalSingboxConfig(listenPort, makeSampleState());
  try {
    await mgr.personal.start(cfg, listenPort);
    assert.deepEqual(plain(spawnedArgs), ['run', '-c', 'stdin']);
    assert.deepEqual(plain(spawnedOpts.stdio), ['pipe', 'pipe', 'pipe']);
    assert.equal(stdinEnded, true);
    assert.deepEqual(JSON.parse(stdinWritten), plain(cfg));
    assert.equal(memFs.files.size, 1, 'no config files should be written to disk');
    await mgr.personal.stop();
  } finally {
    await new Promise((r) => stubListener.close(() => r()));
  }
});

test('cryptoBackup encrypts/decrypts round-trip and rejects wrong passphrase, 1-byte tamper, short passphrase, and oversized input', () => {
  const cb = loadTsModule('src/main/cryptoBackup.ts');
  const state = makeSampleState();
  const passphrase = 'CorrectHorseBatteryStaple!99';

  const raw = cb.encryptPortableBackup(state, passphrase);
  assert.equal(raw.includes(state.vlUUID), false, 'plaintext vlUUID must not appear in backup');
  assert.equal(raw.includes(state.trPass), false, 'plaintext trPass must not appear in backup');

  const envelope = JSON.parse(raw);
  assert.equal(envelope.format, 'vpn-builder-portable-backup');
  assert.equal(envelope.version, 1);
  assert.equal(envelope.kdf, 'scrypt');
  assert.deepEqual(envelope.kdfParams, { N: 32768, r: 8, p: 1, keyLen: 32 });
  assert.equal(envelope.cipher, 'aes-256-gcm');

  const restored = cb.decryptPortableBackup(raw, passphrase);
  assert.deepEqual(plain(restored), state);

  // Wrong passphrase rejected
  assert.throws(
    () => cb.decryptPortableBackup(raw, 'WrongPassphrase!99'),
    /Неверный пароль|повреждён/
  );

  // 1-byte tampered ciphertext rejected
  const ctBuf = Buffer.from(envelope.ciphertext, 'base64');
  ctBuf[0] ^= 0x01;
  const tamperedCt = JSON.stringify({ ...envelope, ciphertext: ctBuf.toString('base64') });
  assert.throws(
    () => cb.decryptPortableBackup(tamperedCt, passphrase),
    /Неверный пароль|повреждён/
  );

  // 1-byte tampered authTag rejected
  const tagBuf = Buffer.from(envelope.authTag, 'base64');
  tagBuf[tagBuf.length - 1] ^= 0x01;
  const tamperedTag = JSON.stringify({ ...envelope, authTag: tagBuf.toString('base64') });
  assert.throws(
    () => cb.decryptPortableBackup(tamperedTag, passphrase),
    /Неверный пароль|повреждён/
  );

  // Short passphrase (<8) rejected
  assert.throws(() => cb.encryptPortableBackup(state, '1234567'), /не менее 8/);

  // Oversized input (>1 MiB) rejected
  const oversized = 'a'.repeat(1024 * 1024 + 1);
  assert.throws(() => cb.decryptPortableBackup(oversized, passphrase), /1 МБ|Слишком большой/);
});

test('store rotateProfileSecrets rotates all secrets while preserving projectName, nodes, and accId, and sets security defaults', async () => {
  const memFs = createMemoryFs();
  const cryptoBackup = loadTsModule('src/main/cryptoBackup.ts');
  const store = loadTsModule('src/main/store.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      electron: { app: { getPath: () => '.', getAppPath: () => '.' } },
      './cryptoBackup': cryptoBackup,
    },
  });

  const initial = await store.loadState();
  assert.equal(initial.dnsUpstream, 'cloudflare');
  assert.equal(initial.strictTls13, true);
  assert.equal(initial.utlsFingerprint, 'chrome');

  const customNodes = [['192.0.2.10', 'Custom Edge 1'], ['192.0.2.20', 'Custom Edge 2']];
  const before = await store.updateState({
    accId: 'acc-keep-me',
    accEmail: 'keep@example.org',
    mainDomain: 'keep.pages.dev',
    gcoreDomain: 'keep.gcorecdn.com',
    nodes: customNodes,
  });

  const after = await store.rotateProfileSecrets();
  assert.notEqual(after.vlUUID, before.vlUUID);
  assert.notEqual(after.trPass, before.trPass);
  assert.notEqual(after.securePath, before.securePath);
  assert.notEqual(after.tgProxyUser, before.tgProxyUser);
  assert.notEqual(after.tgProxyPass, before.tgProxyPass);

  assert.equal(after.projectName, before.projectName);
  assert.deepEqual(plain(after.nodes), customNodes);
  assert.equal(after.accId, 'acc-keep-me');
  assert.equal(after.mainDomain, 'keep.pages.dev');
  assert.equal(after.gcoreDomain, 'keep.gcorecdn.com');

  // Verify portable backup export/import + same-account check
  const exported = await store.exportPortableBackup('BackupPass123!');
  await store.updateState({ dnsUpstream: 'quad9' });
  const imported = await store.importPortableBackup(exported, 'BackupPass123!');
  assert.equal(imported.dnsUpstream, 'cloudflare');
  assert.equal(imported.vlUUID, after.vlUUID);

  const otherAccountRaw = cryptoBackup.encryptPortableBackup(
    makeSampleState({ accId: 'different-account' }),
    'BackupPass123!'
  );
  await assert.rejects(
    () => store.importPortableBackup(otherAccountRaw, 'BackupPass123!'),
    /другому аккаунту/
  );
});

test('redactLogMessage masks UUIDv4, secret key=value pairs, and dynamic state secrets', () => {
  const appEmitter = new EventEmitter();
  appEmitter.requestSingleInstanceLock = () => false; // prevent boot side effects
  appEmitter.quit = () => {};

  const indexMod = loadTsModule('src/main/index.ts', {
    mocks: {
      electron: {
        app: appEmitter,
        BrowserWindow: class {},
        clipboard: { writeText() {}, readText: () => '' },
        ipcMain: { handle() {} },
        shell: { openExternal: async () => {} },
        session: {},
        dialog: {},
      },
      './cloudflare': { cancelWranglerLogin() {}, hasOAuthToken: () => false, startWranglerOAuthLogin: async () => '' },
      './deploy': { deployBpbPages: async () => ({}), ensureAccountInfo: async () => ({}) },
      './externalBrowser': {
        clearCleanBrowserProfile: () => ({ ok: true }),
        findChromiumBrowser: () => ({ browserName: 'Chrome', executable: null }),
        openInWizardBrowser: async () => ({ ok: true }),
        setWizardBrowserProxyUpstream() {},
        stopWizardBrowserProxy() {},
      },
      './gcoreApi': { autoSetupGcoreCdn: async () => ({ ok: true }) },
      './gcoreTest': { probeGcoreNodes: async () => [], testDirectSubscription: async () => ({ ok: true }) },
      './singbox': { SingboxManager: class {} },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: () => makeSampleState(),
        updateState: (p) => p,
        getStatePath: () => 'state.json',
        canEncryptState: () => true,
        restoreStateBackup: () => ({}),
        listProfiles: () => [],
        getActiveProfileId: () => 'default',
        createProfile: () => 'p2',
        activateProfile: () => {},
        rotateProfileSecrets: () => makeSampleState(),
        exportPortableBackup: () => '',
        importPortableBackup: () => makeSampleState(),
      },
      './systemProxy': { SystemProxyManager: class {} },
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

  const sample =
    'uuid=11111111-2222-4333-8444-555555555555 ' +
    'private_key=SuperPrivKey99 ' +
    'preshared_key=PreShared99 ' +
    'pre_shared_key=PreSharedUnderscore99 ' +
    'vlUUID=raw-vluuid-val ' +
    'trPass=MyTrojanSecret ' +
    'securePath=MySecPathVal ' +
    'tgProxyPass=MyTgSecret ' +
    'rawDynamic=CustomDynamicSecretXYZ';

  const redacted = indexMod.redactLogMessage(sample, ['CustomDynamicSecretXYZ']);
  assert.equal(redacted.includes('11111111-2222-4333-8444-555555555555'), false);
  assert.ok(redacted.includes('[UUID скрыт]'));
  for (const leaked of [
    'SuperPrivKey99',
    'PreShared99',
    'PreSharedUnderscore99',
    'raw-vluuid-val',
    'MyTrojanSecret',
    'MySecPathVal',
    'MyTgSecret',
    'CustomDynamicSecretXYZ',
  ]) {
    assert.equal(redacted.includes(leaked), false, `expected secret "${leaked}" to be redacted in: ${redacted}`);
  }
});

test('deploy.ts sets nosniff and no-referrer headers on /gcore and /warp and removes dist/_worker.js in finally', async () => {
  const memFs = createMemoryFs();
  const cryptoBackup = loadTsModule('src/main/cryptoBackup.ts');
  const store = loadTsModule('src/main/store.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      electron: { app: { getPath: () => '.', getAppPath: () => '.' } },
      './cryptoBackup': cryptoBackup,
    },
  });

  memFs.files.set(path.join('resources', 'raw-worker.js'), 'export{Bo as default};');

  let capturedWorkerSource = '';
  let shouldFailDeploy = false;

  const cloudflare = {
    readOAuthToken: () => 'tok',
    unwrapCf: (v) => v,
    async cfRequest(_tok, url) {
      if (url === '/accounts') return [{ id: 'acc-1', name: 'Main' }];
      if (url === '/user') return { ok: true, data: { success: true, result: { email: 'dev@example.org' } } };
      if (url.includes('/storage/kv/')) return [{ id: 'kv-1', title: (await store.loadState()).projectName + '-kv' }];
      if (url.includes('/pages/projects')) return { subdomain: 'demo.pages.dev' };
      throw new Error(`Unexpected cfRequest: ${url}`);
    },
    async runWranglerCommand() {
      const workerPath = path.join('deploy-build', 'dist', '_worker.js');
      capturedWorkerSource = memFs.files.get(workerPath) || '';
      if (shouldFailDeploy) throw new Error('wrangler deploy failed');
    },
  };

  const { deployBpbPages } = loadTsModule('src/main/deploy.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './store': store,
      './cloudflare': cloudflare,
    },
  });

  // 1. Successful deploy: verify headers in generated worker AND _worker.js removed afterwards
  await deployBpbPages(null, () => {}, 'cdn.example.org');
  const workerPath = path.join('deploy-build', 'dist', '_worker.js');
  assert.equal(memFs.files.has(workerPath), false, 'dist/_worker.js must be removed after successful deploy');
  assert.ok(memFs.rmCalls.some((c) => c.file === workerPath));

  // Verify both /gcore and /warp branches include security headers
  const gcoreIdx = capturedWorkerSource.indexOf('url.pathname === base + "/gcore"');
  const warpIdx = capturedWorkerSource.indexOf('url.pathname === base + "/warp"');
  assert.ok(gcoreIdx > -1 && warpIdx > gcoreIdx, 'expected both /gcore and /warp branches in generated worker');
  const gcoreBlock = capturedWorkerSource.slice(gcoreIdx, warpIdx);
  const warpBlock = capturedWorkerSource.slice(warpIdx);

  for (const [name, block] of [['/gcore', gcoreBlock], ['/warp', warpBlock]]) {
    assert.match(block, /"x-content-type-options":\s*"nosniff"/, `missing nosniff header in ${name}`);
    assert.match(block, /"referrer-policy":\s*"no-referrer"/, `missing no-referrer header in ${name}`);
  }

  // 2. Failed deploy: verify _worker.js is STILL removed via finally
  shouldFailDeploy = true;
  await assert.rejects(deployBpbPages(null, () => {}, 'cdn.example.org'), /wrangler deploy failed/);
  assert.equal(memFs.files.has(workerPath), false, 'dist/_worker.js must be removed even when deploy fails');
});
