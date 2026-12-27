const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function loadTsModule(relPath, { platform = 'win32', env = {}, mocks = {}, globals = {} } = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node20', sourcefile: fullPath });
  const mod = { exports: {} };
  const defaults = {
    'node:crypto': crypto,
    'node:fs': fs,
    'node:http': require('node:http'),
    'node:https': require('node:https'),
    'node:net': require('node:net'),
    'node:os': os,
    'node:path': path,
    'node:tls': require('node:tls'),
    'node:util': require('node:util'),
    'node:child_process': require('node:child_process'),
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
      if (Object.prototype.hasOwnProperty.call(defaults, id)) return defaults[id];
      return require(id);
    },
    process: { ...process, platform, env: { ...env } },
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setImmediate,
    AbortSignal,
    Uint32Array,
    console,
    ...globals,
  });
  return mod.exports;
}

test('updates.ts: downloadAndVerifyUpdate fails closed without SHA-256 and parseReleasePayload enforces repo slug', async () => {
  const updates = loadTsModule('src/main/updates.ts');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-upd-fc-'));
  try {
    const missingSha = await updates.downloadAndVerifyUpdate(
      {
        name: 'VPN-Builder-Setup-1.4.0.exe',
        url: 'https://github.com/NikiTea/vpn-builder/releases/download/v1.4.0/VPN-Builder-Setup-1.4.0.exe',
        size: 100,
      },
      tmpDir
    );
    assert.equal(missingSha.ok, false);
    assert.match(missingSha.error, /SHA-256/);

    const badSha = await updates.downloadAndVerifyUpdate(
      {
        name: 'VPN-Builder-Setup-1.4.0.exe',
        url: 'https://github.com/NikiTea/vpn-builder/releases/download/v1.4.0/VPN-Builder-Setup-1.4.0.exe',
        size: 100,
        sha256: 'not-a-valid-sha256',
      },
      tmpDir
    );
    assert.equal(badSha.ok, false);
    assert.match(badSha.error, /SHA-256/);

    // Slug prefix enforcement: github.com URL for a different repo must be rejected
    const foreignPayload = updates.parseReleasePayload(
      {
        tag_name: 'v9.9.9',
        html_url: 'https://github.com/EvilOrg/evil-repo/releases/tag/v9.9.9',
        assets: [
          {
            name: 'VPN-Builder-Setup-9.9.9.exe',
            browser_download_url: 'https://github.com/EvilOrg/evil-repo/releases/download/v9.9.9/VPN-Builder-Setup-9.9.9.exe',
            size: 123,
          },
        ],
      },
      '1.4.0',
      undefined,
      1000,
      'win32',
      'x64',
      'NikiTea/vpn-builder'
    );
    assert.equal(foreignPayload.releaseUrl, undefined);
    assert.equal(foreignPayload.downloadAsset, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bpbUpdate.ts: fails closed on missing/mismatched digest and writes .sha256 on matching digest', async () => {
  const validWorker = Buffer.from('/* bpb */ export{Bo as default};\n', 'utf8');
  const validSha = crypto.createHash('sha256').update(validWorker).digest('hex');

  function makeHttpsMock(releaseObj, workerBytes) {
    return {
      request(opts, cb) {
        const req = new EventEmitter();
        req.setTimeout = () => {};
        req.destroy = () => {};
        req.end = () => {
          const res = new EventEmitter();
          res.statusCode = 200;
          res.headers = {};
          res.complete = true;
          res.resume = () => {};
          res.destroy = () => {};
          const body = opts.hostname === 'api.github.com'
            ? Buffer.from(JSON.stringify(releaseObj), 'utf8')
            : workerBytes;
          process.nextTick(() => {
            cb(res);
            res.emit('data', body);
            res.emit('end');
          });
        };
        return req;
      },
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-bpb-'));
  try {
    const assetUrl = 'https://github.com/bia-pain-bache/BPB-Worker-Panel/releases/download/v5.2.0/worker.js';

    // 1. Missing digest -> fail closed
    const bpbNoDigest = loadTsModule('src/main/bpbUpdate.ts', {
      mocks: {
        'node:https': makeHttpsMock(
          { tag_name: 'v5.2.0', assets: [{ name: 'worker.js', browser_download_url: assetUrl }] },
          validWorker
        ),
      },
    });
    const res1 = await bpbNoDigest.upgradeBpbWorker({ userDataDir: tmpDir, deployFn: async () => {} });
    assert.equal(res1.ok, false);
    assert.match(res1.error, /SHA-256|digest/i);
    assert.equal(fs.existsSync(path.join(tmpDir, 'raw-worker.override.js')), false);

    // 2. Mismatched digest -> fail closed
    const bpbBadDigest = loadTsModule('src/main/bpbUpdate.ts', {
      mocks: {
        'node:https': makeHttpsMock(
          { tag_name: 'v5.2.0', assets: [{ name: 'worker.js', browser_download_url: assetUrl, digest: `sha256:${'0'.repeat(64)}` }] },
          validWorker
        ),
      },
    });
    const res2 = await bpbBadDigest.upgradeBpbWorker({ userDataDir: tmpDir, deployFn: async () => {} });
    assert.equal(res2.ok, false);
    assert.match(res2.error, /SHA-256|не совпал/i);
    assert.equal(fs.existsSync(path.join(tmpDir, 'raw-worker.override.js')), false);

    // 3. Matching digest -> succeeds and writes override + .sha256
    let deployed = false;
    const bpbOk = loadTsModule('src/main/bpbUpdate.ts', {
      mocks: {
        'node:https': makeHttpsMock(
          { tag_name: 'v5.2.0', assets: [{ name: 'worker.js', browser_download_url: assetUrl, digest: `sha256:${validSha}` }] },
          validWorker
        ),
      },
    });
    const res3 = await bpbOk.upgradeBpbWorker({
      userDataDir: tmpDir,
      deployFn: async () => { deployed = true; },
    });
    assert.equal(res3.ok, true);
    assert.equal(deployed, true);
    const { overridePath, sha256Path } = bpbOk.getBpbOverridePaths(tmpDir);
    assert.equal(fs.readFileSync(overridePath, 'utf8'), validWorker.toString('utf8'));
    assert.equal(fs.readFileSync(sha256Path, 'utf8').trim(), validSha);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('gcoreTest.ts: probeGcoreIpReal rejects CRLF and control characters in requestPath', async () => {
  let tlsCalled = false;
  const gt = loadTsModule('src/main/gcoreTest.ts', {
    mocks: {
      'node:tls': {
        connect() {
          tlsCalled = true;
          throw new Error('TLS connect must not be called for invalid requestPath');
        },
      },
    },
  });

  for (const badPath of [
    '/ok\r\nX-Injected: 1',
    '/ok\nHost: evil.com',
    '/ok\0null',
    '/has space',
    'no-leading-slash',
  ]) {
    const res = await gt.probeGcoreIpReal('185.158.211.186', 'PL', 'demo.gcorecdn.com', 2000, badPath);
    assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(badPath)}`);
  }
  assert.equal(tlsCalled, false);
});

test('killSwitch.ts: allows TUN IPv6 subnet, scopes Windows block rules to non-TUN localip, and cleans >16 slots', () => {
  const ks = loadTsModule('src/main/killSwitch.ts');

  // Helper to test IPv6 membership
  const parseV6 = (ip) => {
    const halves = ip.split('::');
    const left = halves[0] ? halves[0].split(':').map((g) => parseInt(g, 16)) : [];
    const right = halves[1] ? halves[1].split(':').map((g) => parseInt(g, 16)) : [];
    const full = halves.length === 2 ? [...left, ...new Array(8 - left.length - right.length).fill(0), ...right] : left;
    return full.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
  };
  const cidrContainsV6 = (cidr, ip) => {
    const [base, prefixStr] = cidr.split('/');
    const prefix = Number(prefixStr);
    const mask = prefix === 0 ? 0n : (~((1n << BigInt(128 - prefix)) - 1n)) & ((1n << 128n) - 1n);
    return (parseV6(ip) & mask) === (parseV6(base) & mask);
  };

  const { v6 } = ks.buildWindowsBlockCidrs(['185.158.211.186']);
  assert.equal(
    v6.some((c) => cidrContainsV6(c, 'fdfe:dcba:9876:42::1')),
    false,
    'TUN IPv6 subnet fdfe:dcba:9876:42::/126 must not be in blocked v6 CIDRs'
  );
  assert.equal(
    v6.some((c) => cidrContainsV6(c, '2606:4700:4700::1111')),
    true,
    'Public IPv6 must still be blocked'
  );

  // Scoped block rules must specify localip excluding TUN source subnets
  const scoped = ks.buildWindowsScopedBlockRules(['185.158.211.186']);
  assert.ok(scoped.length >= 2);
  for (const rule of scoped) {
    assert.ok(typeof rule.localip === 'string' && rule.localip.length > 0);
    assert.ok(typeof rule.remoteip === 'string' && rule.remoteip.length > 0);
  }
  const winEnable = ks.buildKillSwitchCommands('win32', 'enable', ['185.158.211.186']);
  const addCmds = winEnable.filter((c) => c.args.includes('add'));
  assert.ok(addCmds.length > 0);
  assert.ok(addCmds.every((c) => c.args.some((a) => a.startsWith('localip='))));

  // >16 slots cleanup
  const disable22 = ks.buildKillSwitchCommands('win32', 'disable', [], 22);
  assert.ok(disable22.some((c) => c.args.includes('name=VPNBuilderKillSwitch_BlockOut_21')));
});

test('cryptoBackup.ts: round-trip preserves adguard DNS and modern security/routing fields', () => {
  const cb = loadTsModule('src/main/cryptoBackup.ts');
  const fullState = {
    projectName: 'weather-notes-140',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'TrojanSecretPass_12345678',
    securePath: 'SecPath_ABCDEF123456',
    gcoreDomain: 'cdn.example.org',
    nodes: [['185.158.211.186', 'Gcore PL']],
    dnsUpstream: 'adguard',
    strictTls13: true,
    utlsFingerprint: 'firefox',
    tlsFragment: 'record',
    adBlock: true,
    splitMode: 'foreign',
    directDomains: ['example.ru'],
    vpnDomains: ['example.org'],
    directApps: ['chrome.exe'],
    appsSplitMode: 'include',
    connectionMode: 'tun',
    killSwitch: true,
    chainProxyUrl: 'socks5://alice:secret@203.0.113.10:1080',
  };

  const raw = cb.encryptPortableBackup(fullState, 'StrongPassphrase!42');
  const restored = cb.decryptPortableBackup(raw, 'StrongPassphrase!42');
  assert.equal(restored.dnsUpstream, 'adguard');
  assert.equal(restored.killSwitch, true);
  assert.equal(restored.tlsFragment, 'record');
  assert.equal(restored.adBlock, true);
  assert.equal(restored.splitMode, 'foreign');
  assert.equal(restored.connectionMode, 'tun');
  assert.equal(restored.appsSplitMode, 'include');
  assert.equal(restored.chainProxyUrl, 'socks5://alice:secret@203.0.113.10:1080');
  assert.deepEqual(Array.from(restored.directDomains), ['example.ru']);
  assert.deepEqual(Array.from(restored.vpnDomains), ['example.org']);
  assert.deepEqual(Array.from(restored.directApps), ['chrome.exe']);
});

test('singbox.ts: parseChainProxyOutbound rejects loopback & handles raw %, and DNS/http_clients detour through chain', () => {
  const sb = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  // Reject loopback targets
  assert.equal(sb.parseChainProxyOutbound('socks5://127.0.0.1:1080'), null);
  assert.equal(sb.parseChainProxyOutbound('http://localhost:8080'), null);
  assert.equal(sb.parseChainProxyOutbound('socks5://[::1]:1080'), null);

  // Raw '%' in credentials must not throw URIError
  const withPercent = sb.parseChainProxyOutbound('socks5://user%ZZ:p@ss%2@203.0.113.10:1080');
  assert.ok(withPercent === null || typeof withPercent === 'object');
  const validRawPct = sb.parseChainProxyOutbound('socks5://alice:100%25ok@203.0.113.10:1080');
  assert.equal(validRawPct?.server, '203.0.113.10');
  assert.equal(validRawPct?.password, '100%ok');

  // DNS and http_clients must detour through 'chain' when chainProxyUrl is active
  const cfg = sb.buildPersonalSingboxConfig(18400, {
    projectName: 'chain-dns-test',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'pass',
    securePath: 'secpath1234',
    gcoreDomain: 'cdn.example.org',
    nodes: [['185.158.211.186', 'PL']],
    adBlock: true,
    chainProxyUrl: 'socks5://alice:secret@203.0.113.10:1080',
  });
  assert.equal(cfg.dns.servers[0].detour, 'chain');
  assert.equal(cfg.http_clients[0].detour, 'chain');
});

test('index.ts: redactLogMessage masks socks5 URLs and packaged app ignores ELECTRON_RENDERER_URL', async () => {
  const appEmitter = new EventEmitter();
  appEmitter.isPackaged = true;
  appEmitter.requestSingleInstanceLock = () => true;
  appEmitter.whenReady = () => Promise.resolve();
  appEmitter.quit = () => {};
  appEmitter.getPath = () => '.';
  appEmitter.getAppPath = () => '.';
  appEmitter.getVersion = () => '1.4.0';

  const loadUrlCalls = [];
  const loadFileCalls = [];

  const indexMod = loadTsModule('src/main/index.ts', {
    env: { ELECTRON_RENDERER_URL: 'http://localhost:5173' },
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
          }
          setMenuBarVisibility() {}
          loadURL(u) { loadUrlCalls.push(u); }
          loadFile(f) { loadFileCalls.push(f); }
          on() {}
          isDestroyed() { return false; }
        },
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
      './singbox': {
        SingboxManager: class {
          constructor() {
            this.bootstrap = { isRunning: false, port: null };
            this.personal = { isRunning: false, port: null };
            this.telegram = { isRunning: false, port: null };
          }
          isBootstrapConfigured() { return false; }
          async stopAll() {}
        },
      },
      './store': {
        consumeCorruptStateBackup: () => null,
        loadState: async () => ({}),
        updateState: async (p) => p,
        getStatePath: () => 'state.json',
        canEncryptState: async () => true,
        restoreStateBackup: async () => ({}),
        listProfiles: async () => [],
        getActiveProfileId: () => 'default',
        createProfile: async () => 'p2',
        activateProfile: async () => {},
        rotateProfileSecrets: async () => ({}),
        exportPortableBackup: async () => '',
        importPortableBackup: async () => ({}),
      },
      './systemProxy': { SystemProxyManager: class { constructor() { this.enabled = false; } async recoverIfDirty() { return false; } async disable() {} } },
      './tray': { TrayController: class { init() {} update() {} destroy() {} } },
      './updates': { UPDATE_CHECK_INTERVAL_MS: 21600000, checkForUpdates: async () => ({ ok: true, currentVersion: '1.4.0', updateAvailable: false, severity: 'normal', checkedAt: 0 }), downloadAndVerifyUpdate: async () => ({ ok: false, error: 'stub' }) },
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

  await new Promise((r) => setTimeout(r, 25));

  // Packaged app must NEVER load ELECTRON_RENDERER_URL
  assert.equal(loadUrlCalls.length, 0, 'packaged app must ignore ELECTRON_RENDERER_URL');
  assert.equal(loadFileCalls.length, 1, 'packaged app must call loadFile');

  // socks5:// and socks:// URLs must be redacted
  const msg = 'chain=socks5://alice:SuperSecret99@203.0.113.5:1080 alt=socks://bob:OtherSecret88@203.0.113.6:1080';
  const redacted = indexMod.redactLogMessage(msg);
  assert.equal(redacted.includes('SuperSecret99'), false);
  assert.equal(redacted.includes('OtherSecret88'), false);
  assert.ok(redacted.includes('[URL скрыт]'));

  appEmitter.emit('before-quit', { preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
});
