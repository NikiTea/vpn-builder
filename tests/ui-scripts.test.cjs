const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync, buildSync } = require('esbuild');

const ROOT = path.join(__dirname, '..');
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function loadModule(relPath, { loader = 'ts', mocks = {}, processOverrides = {}, globals = {}, append = '' } = {}) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8') + append;
  const { code } = transformSync(source, { loader, format: 'cjs', jsx: 'automatic' });
  const mod = { exports: {} };
  const defaults = {
    './ServicePicker': { ServicePicker: () => null },
    'node:fs': fs,
    'node:path': path,
    'node:crypto': crypto,
    'node:child_process': require('node:child_process'),
  };
  const proc = {
    ...process,
    cwd: () => ROOT,
    env: {},
    argv: ['node', fullPath],
    exit: (codeArg) => {
      throw new Error(`process.exit(${codeArg})`);
    },
    ...processOverrides,
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      if (id in defaults) return defaults[id];
      if (id.startsWith('.')) {
        const resolved = path.resolve(path.dirname(fullPath), id);
        for (const [k, v] of Object.entries(mocks)) {
          if (k.startsWith('.') && path.resolve(ROOT, 'src/renderer/src', k) === resolved) {
            return v;
          }
        }
        if (path.basename(resolved) === 'ServicePicker') return defaults['./ServicePicker'];
        for (const ext of ['.ts', '.tsx', '.js', '.cjs']) {
          if (fs.existsSync(resolved + ext)) {
            return loadModule(path.relative(ROOT, resolved + ext), {
              loader: ext === '.tsx' ? 'tsx' : 'ts',
              mocks,
              globals,
              processOverrides,
            });
          }
        }
      }
      return require(id);
    },
    process: proc,
    Buffer,
    URL,
    URLSearchParams,
    AbortSignal,
    console,
    setTimeout,
    clearTimeout,
    ...globals,
  });
  return mod.exports;
}

function loadAppHelpers() {
  const src = readRel('src/renderer/src/lib/validation.ts');
  const { code } = transformSync(src, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  vm.runInNewContext(code, { module: mod, exports: mod.exports });
  assert.equal(typeof mod.exports.normalizePublicDomain, 'function', 'Expected normalizePublicDomain in validation.ts');
  assert.equal(typeof mod.exports.isPrivateOrReservedIpv4, 'function', 'Expected isPrivateOrReservedIpv4 in validation.ts');
  return mod.exports;
}

function createScriptFsMock() {
  const files = new Map();
  const dirs = new Set();
  const rmCalls = [];
  return {
    files,
    dirs,
    rmCalls,
    fsMock: {
      existsSync: (p) => files.has(p) || dirs.has(p),
      readFileSync: (p, enc) => {
        if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
        const val = files.get(p);
        return enc ? Buffer.from(val).toString(enc) : Buffer.from(val);
      },
      writeFileSync: (p, data) => {
        files.set(p, Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(String(data)));
      },
      copyFileSync: (src, dest) => {
        if (!files.has(src)) throw new Error(`ENOENT: ${src}`);
        files.set(dest, Buffer.from(files.get(src)));
      },
      renameSync: (src, dest) => {
        if (!files.has(src)) throw new Error(`ENOENT: ${src}`);
        files.set(dest, Buffer.from(files.get(src)));
        files.delete(src);
      },
      chmodSync() {},
      mkdirSync: (p) => {
        dirs.add(p);
      },
      rmSync: (p, opts) => {
        rmCalls.push({ p, opts });
        dirs.delete(p);
        files.delete(p);
        for (const k of [...files.keys()]) {
          if (k.startsWith(p + path.sep)) files.delete(k);
        }
        for (const d of [...dirs.keys()]) {
          if (d.startsWith(p + path.sep)) dirs.delete(d);
        }
      },
      readdirSync: (dir) => {
        const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
        const seen = new Map();
        for (const k of files.keys()) {
          if (k.startsWith(prefix)) {
            const rest = k.slice(prefix.length);
            const seg = rest.split(path.sep)[0];
            seen.set(seg, rest.includes(path.sep));
          }
        }
        return [...seen.entries()].map(([name, isDir]) => ({
          name,
          isDirectory: () => isDir,
        }));
      },
    },
  };
}

test('renderer index.html narrows CSP connect-src without wildcard ws:', () => {
  const html = readRel('src/renderer/index.html');
  assert.match(html, /connect-src 'self' ws:\/\/localhost:\* ws:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*;/);
  assert.equal(/connect-src[^;]*\bws:\s/.test(html), false, 'wildcard ws: must not remain in CSP');
});

test('renderer main.tsx bundles cleanly via esbuild', () => {
  const result = buildSync({
    entryPoints: [path.join(ROOT, 'src/renderer/src/main.tsx')],
    bundle: true,
    jsx: 'automatic',
    write: false,
    loader: { '.jpg': 'empty', '.png': 'empty', '.webp': 'empty', '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  assert.ok(result.outputFiles.length > 0 && result.outputFiles[0].contents.length > 1000);
});

test('App.tsx normalizePublicDomain accepts valid domains and rejects malformed/IP/special inputs', () => {
  const { normalizePublicDomain } = loadAppHelpers();

  assert.equal(normalizePublicDomain('myname.gcorecdn.com'), 'myname.gcorecdn.com');
  assert.equal(normalizePublicDomain('  HTTPS://My-Cdn.GcoreCDN.com/path?a=1#frag  '), 'my-cdn.gcorecdn.com');
  assert.equal(normalizePublicDomain('a.b.c.gcorecdn.com'), 'a.b.c.gcorecdn.com');
  assert.equal(normalizePublicDomain('xn--e1afmkfd.xn--p1ai'), 'xn--e1afmkfd.xn--p1ai');

  const invalid = [
    '',
    'localhost',
    'myname.gcorecdn.com.',
    '.myname.gcorecdn.com',
    'my..gcorecdn.com',
    'my name.gcorecdn.com',
    'myname.gcorecdn.com:443',
    'user:pass@myname.gcorecdn.com',
    'user@myname.gcorecdn.com',
    '-bad.gcorecdn.com',
    'bad-.gcorecdn.com',
    'bad_name.gcorecdn.com',
    'myname.gcorecdn.com\\@evil.com',
    '192.0.2.1',
    '92.223.84.84',
    '[::1]',
    '123.456',
    `${'a'.repeat(250)}.com`,
    `${'a'.repeat(64)}.gcorecdn.com`,
  ];
  for (const raw of invalid) {
    assert.equal(normalizePublicDomain(raw), null, `expected rejected domain for "${raw}"`);
  }
});

test('App.tsx isPrivateOrReservedIpv4 blocks reserved ranges while keeping 192.0.2.x and public IPs valid', () => {
  const { isPrivateOrReservedIpv4 } = loadAppHelpers();
  const blocked = [
    '0.0.0.0', '0.255.255.255',
    '10.0.0.1', '10.255.255.255',
    '100.64.0.1', '100.127.255.254',
    '127.0.0.1', '127.255.255.254',
    '169.254.1.1',
    '172.16.0.1', '172.31.255.254',
    '192.168.0.1', '192.168.255.254',
    '198.18.0.1', '198.19.255.254',
    '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIpv4(ip.split('.').map(Number)), true, `expected blocked IP ${ip}`);
  }

  const allowed = [
    '1.1.1.1',
    '92.223.84.84',
    '100.63.255.255',
    '100.128.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.0.2.1',
    '192.0.2.2',
    '192.0.2.255',
    '198.17.255.255',
    '198.20.0.0',
    '223.255.255.255',
  ];
  for (const ip of allowed) {
    assert.equal(isPrivateOrReservedIpv4(ip.split('.').map(Number)), false, `expected allowed IP ${ip}`);
  }
});

test('App.tsx preserves hardening/renderer invariants and adds race, secret, error, and locking guards', () => {
  const src = [
    readRel('src/renderer/src/App.tsx'),
    readRel('src/renderer/src/hooks/useVpnCore.ts'),
    readRel('src/renderer/src/hooks/useWizardActions.ts'),
    readRel('src/renderer/src/hooks/useDashboardActions.ts'),
    readRel('src/renderer/src/hooks/useMaintenanceActions.ts'),
    readRel('src/renderer/src/hooks/useNetworkTestActions.ts'),
  ].join('\n');
  const combinedUiSrc = [
    src,
    readRel('src/renderer/src/VpnSettings.tsx'),
    readRel('src/renderer/src/steps/TelegramProxyCard.tsx'),
    readRel('src/renderer/src/settings/NodesTab.tsx'),
    readRel('src/renderer/src/settings/AccessTab.tsx'),
    readRel('src/renderer/src/settings/SecurityTab.tsx'),
    readRel('src/renderer/src/settings/BackupTab.tsx'),
    readRel('src/renderer/src/lib/i18n.ts'),
    readRel('src/renderer/src/lib/locales/ru.ts'),
    readRel('src/renderer/src/lib/locales/en.ts'),
  ].join('\n');

  // hardening.test.cjs regexes
  assert.match(src, /if \(!tgSocksLink \|\| \(tgLan && !status\?\.tgProxyLanIp\)\) \{\s*setTgQrDataUrl\(''\);/);
  assert.match(combinedUiSrc, /status\.tgProxyLanIp && tgQrDataUrl \?/);
  assert.match(combinedUiSrc, /!status\.tgProxyLanIp \?/);
  assert.match(combinedUiSrc, /127\.0\.0\.1/);

  // renderer.cjs IP validation message & aria-invalid
  assert.match(combinedUiSrc, /без ведущих нулей/);
  assert.match(combinedUiSrc, /aria-invalid=\{ipError\}/);
  assert.match(src, /state\.nodes\.length >= 100/);
  assert.match(src, /label\.length > 120/);

  // QR race cleanup and clearing stale QR data
  assert.match(src, /if \(!subUrl\) \{\s*setSubscriptionQr\(null\);\s*return;\s*\}/);
  assert.match(
    src,
    /if \(!tgSocksLink \|\| \(tgLan && !status\?\.tgProxyLanIp\)\) \{\s*setTgQrDataUrl\(''\);\s*return;\s*\}\s*let cancelled = false;\s*setTgQrDataUrl\(''\);\s*QRCode\.toDataURL\(tgSocksLink[\s\S]*?if \(!cancelled\) setTgQrDataUrl\(data\)[\s\S]*?if \(!cancelled\) setTgQrDataUrl\(''\)[\s\S]*?return \(\) => \{\s*cancelled = true;\s*\};/
  );

  // directChecksRevision & connectionRevision incremented on clearTestResults
  assert.match(src, /const directChecksRevision = (?:React\.)?useRef\(0\);/);
  assert.match(
    src,
    /const clearTestResults = \(\) => \{\s*directChecksRevision\.current \+= 1;\s*connectionRevision\.current \+= 1;\s*setDirectChecks\(null\);\s*setProxyCheck\(null\);\s*\};/
  );
  assert.match(src, /if \(directRev === directChecksRevision\.current\) setDirectChecks\(direct\);/);
  assert.match(src, /if \(directRev === directChecksRevision\.current\) \{\s*[\s\S]*?error instanceof Error/);

  // Clipboard effect uses gcoreInputRef and does not resubscribe on gcoreInput
  const clipMatch = src.match(/window\.addEventListener\('focus', checkClipboard\);[\s\S]*?\}, \[([^\]]*)\]\);/);
  assert.ok(clipMatch, 'clipboard useEffect not found');
  assert.equal(clipMatch[1].trim(), 'step');
  assert.match(src, /gcoreInputRef\.current\.trim\(\)/);

  // Secrets & rotation confirmation cleared on step/finalTab changes
  assert.match(src, /setPortablePass\(''\);\s*setGcoreToken\(''\);\s*setConfirmRotate\(false\);\s*\}, \[step, finalTab\]\);/);

  // Copy button disabled when empty or placeholder em-dash
  assert.match(combinedUiSrc, /disabled=\{!val \|\| val === '—'\}\s*onClick=\{\(\) => (?:void copy|onCopy)\(label, val\)\}/);

  // Unique composite key for nodes table
  assert.match(combinedUiSrc, /<tr key=\{`\$\{ip\}-\$\{index\}`\}>/);

  // Consistent stateLocked gating
  assert.match(
    src,
    /const stateLocked =\s*busy \|\|\s*!!status\?\.myVpnRunning \|\|\s*!!status\?\.systemProxyEnabled \|\|\s*!!status\?\.tgProxyRunning \|\|\s*!!status\?\.bootstrapRunning \|\|\s*!!status\?\.reconnecting \|\|\s*!!status\?\.proxyProtectionActive;/
  );
  assert.match(combinedUiSrc, /disabled=\{stateLocked\}\s*onClick=\{\(\) => (?:setConfirmRotate|onSetConfirmRotate)\(true\)\}/);
  assert.match(combinedUiSrc, /disabled=\{stateLocked\}\s*onClick=\{(?:\(\) => void handleRotateKeys\(\)|onRotateKeys)\}/);
  assert.match(combinedUiSrc, /disabled=\{stateLocked \|\| portablePass\.length < 8\}\s*onClick=\{(?:\(\) => void handleImportPortable\(\)|onImportPortable)\}/);
  assert.match(combinedUiSrc, /disabled=\{stateLocked\}\s*onClick=\{(?:\(\) => void handleRestore\(\)|onRestore)\}/);

  // Error handling present for stopBootstrap, openExternal, and async handlers
  assert.match(src, /stopBootstrap\(\)[\s\S]*?\.catch\(/);
  assert.match(src, /openExternal\((?:url|'https:\/\/dash\.cloudflare\.com\/sign-up')\)[\s\S]*?\.catch\(/);
  assert.match(src, /https:\/\/dash\.cloudflare\.com\/sign-up/);
  for (const fn of [
    'openPage',
    'handleClearCookies',
    'handleCfLogin',
    'handleReopenOAuth',
    'handleCancelOAuth',
    'handleDeployBpb',
    'handleGcoreAutoSetup',
    'handleGcoreSaveAndRedeploy',
    'handleRunDiagnostics',
    'saveNodes',
    'handleRedeployWithIps',
    'handleToggleTgProxy',
    'handleBackup',
  ]) {
    const start = src.indexOf(`const ${fn} =`);
    assert.ok(start > 0, `handler ${fn} missing`);
    const next = src.indexOf('\n  const ', start + 10);
    const body = src.slice(start, next > start ? next : undefined);
    assert.match(body, /catch\s*\(/, `handler ${fn} must have catch block`);
  }
});

test('App.tsx clipboard gcorecdn regex ignores suffix spoofing and invalid leading hyphen labels', () => {
  const src = readRel('src/renderer/src/hooks/useVpnCore.ts');
  const m = src.match(/const match = text\.match\((.+)\);/);
  assert.ok(m, 'clipboard regex not found');
  const re = vm.runInNewContext(`(${m[1]})`);

  assert.equal('my-node.gcorecdn.com'.match(re)?.[1], 'my-node.gcorecdn.com');
  assert.equal('https://a.b-1.gcorecdn.com/path'.match(re)?.[1], 'a.b-1.gcorecdn.com');
  assert.equal('https://evil.com?next=ok.gcorecdn.com'.match(re)?.[1], 'ok.gcorecdn.com');
  assert.equal('my-node.gcorecdn.com.evil.com'.match(re), null);
  assert.equal('-bad.gcorecdn.com'.match(re), null);
  assert.equal('bad-.gcorecdn.com'.match(re), null);
  assert.equal('notgcorecdn.com'.match(re), null);
});

test('MyVpn.tsx handles missing optional myVpnPort and latencyMs cleanly', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const i18n = loadModule('src/renderer/src/lib/i18n.ts');
  const i18nContext = loadModule('src/renderer/src/lib/i18nContext.ts', { mocks: { './i18n': i18n } });
  const motionTokens = loadModule('src/renderer/src/lib/motionTokens.ts');
  const dsSelect = loadModule('src/renderer/src/components/DsSelect.tsx', { loader: 'tsx' });
  const { VpnConnection, VpnDiagnostics } = loadModule('src/renderer/src/MyVpn.tsx', {
    loader: 'tsx',
    mocks: {
      './lib/i18n': i18n,
      './lib/i18nContext': i18nContext,
      './lib/motionTokens': motionTokens,
      './lib/vpnProblems': { isProblemAutoFixable: () => true },
      './components/DsSelect': dsSelect,
      './ConsoleDrawer': {
        ConsoleDrawer: () => null,
      },
      './components/VpnPowerButton': loadModule('src/renderer/src/components/VpnPowerButton.tsx', {
        loader: 'tsx',
        mocks: { './VpnPowerButton.css': {} },
      }),
      './components/RecoveryDetails': loadModule('src/renderer/src/components/RecoveryDetails.tsx', {
        loader: 'tsx',
        mocks: { '../lib/i18nContext': i18nContext },
      }),
    },
  });

  const connHtml = renderToStaticMarkup(
    React.createElement(VpnConnection, {
      ready: true,
      noNodes: false,
      status: { myVpnRunning: true, myVpnPort: null, systemProxyEnabled: true, bootstrapConfigured: false, bootstrapRunning: false, bootstrapPort: null, bootstrapBypassed: false, tgProxyRunning: false, tgProxyPort: null, tgProxyLan: false, tgProxyLanIp: null, lastError: null },
      busy: false,
      toggling: false,
      onToggle: () => {},
    })
  );
  assert.equal(connHtml.includes('127.0.0.1:null'), false);
  assert.ok(connHtml.includes('Системный прокси включён'));

  const diagHtml = renderToStaticMarkup(
    React.createElement(VpnDiagnostics, {
      ready: true,
      busy: false,
      checking: false,
      report: { subscription: { ok: true }, nodes: [{ ip: '192.0.2.1', name: 'N1', ok: true, latencyMs: 12 }] },
      proxy: { ok: true },
      proxyRunning: true,
      onCheck: () => {},
    })
  );
  assert.equal(diagHtml.includes('undefined'), false);
  assert.ok(diagHtml.includes('Доступна'));
  assert.ok(diagHtml.includes('Ответ получен'));
});

test('vpnDiagnostics.ts isolates synchronous throws, missing securePath, and malformed responses', async () => {
  const { checkDirectVpn } = loadModule('src/renderer/src/vpnDiagnostics.ts');
  const baseState = {
    projectName: 'p',
    vlUUID: 'u',
    trPass: 't',
    securePath: 'sec',
    gcoreDomain: 'cdn.example.org',
    nodes: [['192.0.2.1', 'n1']],
  };

  // Synchronous throw in testSub must not prevent probeNodes from resolving
  const syncSubThrow = await checkDirectVpn(
    {
      testSub() { throw new Error('sync sub boom'); },
      probeNodes: async () => [{ ip: '192.0.2.1', name: 'n1', ok: true, latencyMs: 25 }],
    },
    baseState
  );
  assert.equal(syncSubThrow.subscription.ok, false);
  assert.equal(syncSubThrow.nodes.length, 1);

  // Synchronous throw in probeNodes must not prevent testSub from resolving
  const syncNodesThrow = await checkDirectVpn(
    {
      testSub: async () => ({ ok: true, latencyMs: 15 }),
      probeNodes() { throw new Error('sync probe boom'); },
    },
    baseState
  );
  assert.equal(syncNodesThrow.subscription.ok, true);
  assert.equal(syncNodesThrow.nodes, null);

  // Missing securePath skips testSub while still probing nodes
  let subCalled = false;
  const noSec = await checkDirectVpn(
    {
      testSub: async () => { subCalled = true; return { ok: true }; },
      probeNodes: async () => [{ ip: '192.0.2.1', name: 'n1', ok: true, latencyMs: 10 }],
    },
    { ...baseState, securePath: '' }
  );
  assert.equal(subCalled, false);
  assert.equal(noSec.subscription.ok, false);
  assert.equal(noSec.nodes.length, 1);

  // Malformed fulfilled values become safe error/null
  const malformed = await checkDirectVpn(
    {
      testSub: async () => null,
      probeNodes: async () => 'not-an-array',
    },
    baseState
  );
  assert.equal(malformed.subscription.ok, false);
  assert.equal(malformed.nodes, null);
});

test('gen-bootstrap.mjs validates BOOTSTRAP_PORT strictly, warns on invalid values, and avoids dotenv edge bugs', () => {
  const runGen = (env, dotEnv = '') => {
    const mem = createScriptFsMock();
    const envPath = path.join(ROOT, '.env');
    const outPath = path.join(ROOT, 'src', 'main', 'bootstrap.generated.ts');
    if (dotEnv) mem.fsMock.writeFileSync(envPath, dotEnv);
    const warnings = [];
    loadModule('scripts/gen-bootstrap.mjs', {
      loader: 'js',
      mocks: { 'node:fs': mem.fsMock },
      processOverrides: { env },
      globals: {
        console: {
          log() {},
          warn: (msg) => warnings.push(String(msg)),
          error() {},
        },
      },
    });
    const ts = mem.fsMock.readFileSync(outPath, 'utf8');
    const jsonMatch = ts.match(/export const BOOTSTRAP_CONFIG: BootstrapConfig = (\{[\s\S]*\});/);
    assert.ok(jsonMatch, 'BOOTSTRAP_CONFIG JSON missing');
    return { cfg: JSON.parse(jsonMatch[1]), warnings };
  };

  const baseEnv = {
    BOOTSTRAP_ALLOW_EMBEDDED: '1',
    BOOTSTRAP_SERVER: '192.0.2.1',
    BOOTSTRAP_UUID: '11111111-2222-4333-8444-555555555555',
    BOOTSTRAP_SNI: 'boot.example.org',
  };

  assert.equal(runGen({ ...baseEnv, BOOTSTRAP_PORT: '8443' }).cfg.port, 8443);
  assert.equal(runGen({ ...baseEnv, BOOTSTRAP_PORT: '1' }).cfg.port, 1);
  assert.equal(runGen({ ...baseEnv, BOOTSTRAP_PORT: '65535' }).cfg.port, 65535);

  for (const badPort of ['0', '65536', '99999', '-1', '443.5', '1e2', '0x50', 'abc']) {
    const { cfg, warnings } = runGen({ ...baseEnv, BOOTSTRAP_PORT: badPort });
    assert.equal(cfg.port, 443, `expected fallback 443 for BOOTSTRAP_PORT=${badPort}`);
    assert.ok(warnings.some((w) => w.includes('Invalid BOOTSTRAP_PORT')), `expected warning for BOOTSTRAP_PORT=${badPort}`);
  }

  // Prototype pollution key and lone quote in .env must not crash or pollute Object.prototype
  const { cfg } = runGen({}, '__proto__=polluted\nBOOTSTRAP_ALLOW_EMBEDDED="\nBOOTSTRAP_SERVER=192.0.2.2\n');
  assert.equal(({}).polluted, undefined);
  assert.equal(cfg.enabled, false);
});

test('fetch-singbox.mjs rejects prototype-key targets, anchors assetRe, and cleans tmpDir on failure', async () => {
  const src = readRel('scripts/fetch-singbox.mjs');
  assert.match(src, /const WIN_TAR = path\.join\(process\.env\.SystemRoot \|\| 'C:\\\\Windows', 'System32', 'tar\.exe'\);/);
  assert.match(src, /execFileSync\(WIN_TAR, \['-xf', path\.basename\((?:archivePath|zipPath)\)\], \{ cwd: tmpDir/);
  assert.equal(/Expand-Archive/.test(src), false);

  // 1. Prototype-key target must be rejected
  const errLogs = [];
  const exitCodes1 = [];
  const mem1 = createScriptFsMock();
  loadModule('scripts/fetch-singbox.mjs', {
    loader: 'js',
    mocks: {
      'node:fs': mem1.fsMock,
      './asset-integrity.mjs': {
        releaseAssets: async () => { throw new Error('should not fetch'); },
        verifyAsset() {},
        validCache: () => false,
        markCache() {},
      },
      'node:child_process': { execFileSync() {} },
    },
    processOverrides: { argv: ['node', 'fetch-singbox.mjs', '--target=toString'], exit: (c) => exitCodes1.push(c) },
    globals: {
      console: { log() {}, warn() {}, error: (...a) => errLogs.push(a.join(' ')) },
    },
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(exitCodes1, [1]);
  assert.ok(errLogs.some((l) => l.includes('Unknown sing-box target')));

  // 2. Path-traversal asset name must not match anchored assetRe
  const mem2 = createScriptFsMock();
  const errLogs2 = [];
  const exitCodes2 = [];
  loadModule('scripts/fetch-singbox.mjs', {
    loader: 'js',
    mocks: {
      'node:fs': mem2.fsMock,
      './asset-integrity.mjs': {
        releaseAssets: async () => ({
          tag_name: 'v1.14.9',
          assets: [{ name: '../evil-sing-box-1.14.9-windows-amd64.zip', browser_download_url: 'https://example.org/a.zip', digest: '0'.repeat(64) }],
        }),
        verifyAsset() {},
        validCache: () => false,
        markCache() {},
      },
      'node:child_process': { execFileSync() {} },
    },
    processOverrides: { platform: 'win32', argv: ['node', 'fetch-singbox.mjs', '--target=win-x64'], exit: (c) => exitCodes2.push(c) },
    globals: {
      console: { log() {}, warn() {}, error: (...a) => errLogs2.push(a.join(' ')) },
      fetch: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('x') }),
    },
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(exitCodes2, [1]);
  assert.ok(errLogs2.some((l) => l.includes('No asset matching')));

  // 3. tmpDir is removed in finally when extraction fails
  const mem3 = createScriptFsMock();
  const errLogs3 = [];
  const exitCodes3 = [];
  const tmpDir = path.join(ROOT, 'resources', 'bin', '_tmp_win-x64');
  loadModule('scripts/fetch-singbox.mjs', {
    loader: 'js',
    mocks: {
      'node:fs': mem3.fsMock,
      './asset-integrity.mjs': {
        releaseAssets: async () => ({
          tag_name: 'v1.14.9',
          assets: [{ name: 'sing-box-1.14.9-windows-amd64.zip', browser_download_url: 'https://example.org/ok.zip', digest: '0'.repeat(64) }],
        }),
        verifyAsset() {},
        validCache: () => false,
        markCache() {},
      },
      'node:child_process': {
        execFileSync() {
          throw new Error('extract boom');
        },
      },
    },
    processOverrides: { platform: 'win32', argv: ['node', 'fetch-singbox.mjs', '--target=win-x64'], exit: (c) => exitCodes3.push(c) },
    globals: {
      console: { log() {}, warn() {}, error: (...a) => errLogs3.push(a.join(' ')) },
      fetch: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('zip-bytes') }),
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(exitCodes3, [1]);
  assert.ok(errLogs3.some((l) => l.includes('extract boom')));
  assert.equal(mem3.dirs.has(tmpDir), false, 'tmpDir must be removed after extraction failure');
  assert.ok(mem3.rmCalls.filter((c) => c.p === tmpDir).length >= 2, 'tmpDir rmSync must run in finally');
});

test('fetch-worker.mjs warns on missing marker and cleans _tmp_worker when extraction throws', async () => {
  const src = readRel('scripts/fetch-worker.mjs');
  assert.match(src, /const WIN_TAR = path\.join\(process\.env\.SystemRoot \|\| 'C:\\\\Windows', 'System32', 'tar\.exe'\);/);
  assert.match(src, /execFileSync\(WIN_TAR, \['-xf', path\.basename\((?:archivePath|zipPath)\)\], \{ cwd: tmpDir/);
  assert.equal(/Expand-Archive/.test(src), false);

  const mem = createScriptFsMock();
  const warns = [];
  const errs = [];
  const exitCodes = [];
  const tmpDir = path.join(ROOT, 'resources', '_tmp_worker');
  const fakeDigest = crypto.createHash('sha256').update('no-marker-content').digest('hex');

  loadModule('scripts/fetch-worker.mjs', {
    loader: 'js',
    mocks: {
      'node:fs': mem.fsMock,
      './asset-integrity.mjs': {
        releaseAssets: async () => ({
          tag_name: 'v5.1.1',
          assets: [
            { name: 'worker.js', digest: fakeDigest },
            { name: 'worker.zip', digest: fakeDigest },
          ],
        }),
        verifyAsset() {},
        validCache: () => false,
        markCache() {},
      },
      'node:child_process': {
        execFileSync() {
          throw new Error('unzip boom');
        },
      },
    },
    processOverrides: { platform: 'win32', exit: (c) => exitCodes.push(c) },
    globals: {
      console: {
        log() {},
        warn: (...a) => warns.push(a.join(' ')),
        error: (...a) => errs.push(a.join(' ')),
      },
      fetch: async () => ({
        ok: true,
        arrayBuffer: async () => Buffer.from('no-marker-content'),
      }),
    },
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(exitCodes, [1]);
  assert.ok(warns.some((w) => w.includes('export{Bo as default};')), `expected missing-marker warning, got: ${JSON.stringify(warns)}`);
  assert.equal(mem.dirs.has(tmpDir), false, '_tmp_worker must be cleaned up after unzip failure');
  assert.ok(mem.rmCalls.filter((c) => c.p === tmpDir).length >= 2, '_tmp_worker rmSync must run in finally');
  assert.ok(errs.some((e) => e.includes('Could not obtain BPB')));
});

test('asset-integrity.mjs trims digest, validates release metadata, and skips reading target file on invalid cache meta', async () => {
  const mem = createScriptFsMock();
  let targetReads = 0;
  const wrappedFs = {
    ...mem.fsMock,
    readFileSync(p, enc) {
      if (p === 'bin.exe') targetReads++;
      return mem.fsMock.readFileSync(p, enc);
    },
  };
  let fetchedUrl = '';
  let mockRelease = { tag_name: 'v1.0.0', assets: 'not-array' };

  const mod = loadModule('scripts/asset-integrity.mjs', {
    loader: 'js',
    mocks: { 'node:fs': wrappedFs },
    globals: {
      fetch: async (url) => {
        fetchedUrl = String(url);
        return { ok: true, json: async () => mockRelease };
      },
    },
  });

  const payload = Buffer.from('hello-integrity');
  const digest = crypto.createHash('sha256').update(payload).digest('hex');
  mod.verifyAsset(payload, `  SHA256:${digest.toUpperCase()} \n`, 'test.bin');
  assert.throws(() => mod.verifyAsset(payload, 'bad', 'test.bin'), /Missing trusted SHA-256/);

  await assert.rejects(() => mod.releaseAssets('org/repo', 'v1.0.0'), /Unexpected release tag/);
  mockRelease = { tag_name: 'v1/test', assets: [] };
  const ok = await mod.releaseAssets('org/repo', 'v1/test');
  assert.equal(ok.tag_name, 'v1/test');
  assert.ok(fetchedUrl.endsWith('/tags/v1%2Ftest'));

  mem.fsMock.writeFileSync('bin.exe', payload);
  mem.fsMock.writeFileSync('bin.exe.integrity.json', 'null');
  assert.equal(mod.validCache('bin.exe', 'v1.0.0'), false);
  assert.equal(targetReads, 0, 'invalid cache meta must not read target binary');

  mem.fsMock.writeFileSync('bin.exe.integrity.json', JSON.stringify({ tag: 'v1.0.0', sha256: 'not-hex' }));
  assert.equal(mod.validCache('bin.exe', 'v1.0.0'), false);
  assert.equal(targetReads, 0);

  mod.markCache('bin.exe', 'v1.0.0');
  assert.equal(mod.validCache('bin.exe', 'v1.0.0'), true);
});
