const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const ROOT_DIR = path.resolve(__dirname, '..');

function resolveLocalTsFile(fromFile, reqId) {
  const base = path.resolve(path.dirname(fromFile), reqId);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.cjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function loadTsModule(relPath, { mocks = {}, platform = process.platform } = {}) {
  const cache = new Map();
  const defaults = {
    'node:child_process': require('node:child_process'),
    'node:crypto': require('node:crypto'),
    'node:events': require('node:events'),
    'node:fs': fs,
    'node:net': net,
    'node:os': require('node:os'),
    'node:path': path,
    'node:util': require('node:util'),
  };

  function loadFile(fullPath) {
    if (cache.has(fullPath)) return cache.get(fullPath).exports;
    const source = fs.readFileSync(fullPath, 'utf8');
    const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
    const mod = { exports: {} };
    cache.set(fullPath, mod);

    vm.runInNewContext(code, {
      module: mod,
      exports: mod.exports,
      __dirname: path.dirname(fullPath),
      __filename: fullPath,
      require(id) {
        if (id in mocks) return mocks[id];
        if (id in defaults) return defaults[id];
        if (id.startsWith('.')) {
          const resolved = resolveLocalTsFile(fullPath, id);
          if (resolved) return loadFile(resolved);
        }
        throw new Error(`Missing mock for ${id} in ${path.relative(ROOT_DIR, fullPath)}`);
      },
      process: { ...process, platform, env: {} },
      Buffer,
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      console,
      AbortSignal,
    });
    return mod.exports;
  }

  return loadFile(path.join(ROOT_DIR, relPath));
}

function findSingboxBinary() {
  const candidates = [
    path.join(ROOT_DIR, 'resources', 'bin', 'sing-box.exe'),
    path.join(ROOT_DIR, 'resources', 'bin', 'sing-box'),
    path.join(ROOT_DIR, 'resources', 'bin', 'win-x64', 'sing-box.exe'),
    path.join(ROOT_DIR, 'resources', 'bin', 'mac-arm64', 'sing-box'),
    path.join(ROOT_DIR, 'resources', 'bin', 'mac-x64', 'sing-box'),
    path.join(ROOT_DIR, 'resources', 'bin', 'linux-x64', 'sing-box'),
    path.join(ROOT_DIR, 'resources', 'bin', 'linux-arm64', 'sing-box'),
  ];
  for (const binPath of candidates) {
    if (fs.existsSync(binPath)) return binPath;
  }
  return null;
}

function runSingboxCheck(binPath, cfg, label) {
  const res = spawnSync(binPath, ['check', '-c', 'stdin'], {
    input: JSON.stringify(cfg),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15_000,
  });
  assert.equal(
    res.status,
    0,
    `sing-box check failed for ${label} (status=${res.status}): ${res.stderr || res.stdout}`
  );
}

const SINGBOX_MOCKS = {
  electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
  './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
  '../bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
};

test('CI dry-run: sing-box binary validates personal, TUN, combined and telegram configs', (t) => {
  const binPath = findSingboxBinary();
  if (!binPath) {
    t.skip('sing-box binary not found under resources/bin — skipping real dry-run check');
    return;
  }

  const baseState = {
    projectName: 'ci-dry-run',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'ci-test-trojan-pass',
    securePath: 'ci-secure-path',
    gcoreDomain: 'cdn.example.org',
    nodes: [
      ['185.158.211.186', 'PL'],
      ['185.48.136.150', 'NL'],
    ],
    dnsUpstream: 'cloudflare',
    strictTls13: true,
    utlsFingerprint: 'chrome',
    tlsFragment: 'off',
    adBlock: true,
    splitMode: 'foreign',
    directDomains: ['example.local', 'intranet.corp'],
    directApps: ['steam.exe', 'discord.exe'],
  };

  // 1. Personal proxy config
  const sbWin = loadTsModule('src/main/singbox.ts', { mocks: SINGBOX_MOCKS, platform: 'win32' });
  const proxyCfg = sbWin.buildPersonalSingboxConfig(18400, { ...baseState, connectionMode: 'proxy' });
  runSingboxCheck(binPath, proxyCfg, 'personal-proxy-win32');

  // 2. Personal TUN config across Windows, macOS, Linux
  for (const plat of ['win32', 'darwin', 'linux']) {
    const sbPlat = loadTsModule('src/main/singbox.ts', { mocks: SINGBOX_MOCKS, platform: plat });
    const tunCfg = sbPlat.buildPersonalSingboxConfig(18401, {
      ...baseState,
      connectionMode: 'tun',
      dnsUpstream: 'adguard',
      tlsFragment: 'record',
    });
    const tunInbound = tunCfg.inbounds.find((i) => i.type === 'tun');
    assert.ok(tunInbound, `expected tun inbound for ${plat}`);
    if (plat === 'darwin') {
      assert.equal(tunInbound.interface_name, undefined, 'macOS must omit interface_name for utunN auto-allocation');
    } else {
      assert.equal(tunInbound.interface_name, 'vpnb-tun', `${plat} must set interface_name=vpnb-tun`);
    }
    runSingboxCheck(binPath, tunCfg, `personal-tun-${plat}`);
  }

  // 3. Combined multi-profile config (if exported)
  if (typeof sbWin.buildCombinedSingboxConfig === 'function') {
    const combinedCfg = sbWin.buildCombinedSingboxConfig(
      18402,
      [
        {
          id: 'p1',
          name: 'Profile One',
          state: { ...baseState, projectName: 'p1-proj', gcoreDomain: 'p1.example.org' },
        },
        {
          id: 'p2',
          name: 'Profile Two',
          state: {
            ...baseState,
            projectName: 'p2-proj',
            gcoreDomain: 'p2.example.org',
            nodes: [['130.193.165.50', 'DE']],
          },
        },
      ],
      { ...baseState, connectionMode: 'proxy' }
    );
    runSingboxCheck(binPath, combinedCfg, 'combined-proxy');
  }

  // 4. Telegram SOCKS5 config (if exported)
  if (typeof sbWin.buildTelegramSocksConfig === 'function') {
    const tgCfg = sbWin.buildTelegramSocksConfig(10808, {
      ...baseState,
      tgProxyUser: 'tguser',
      tgProxyPass: 'tgpass1234',
      tgProxyLanEnabled: false,
    });
    runSingboxCheck(binPath, tgCfg, 'telegram-socks');
  }
});

test('CI dry-run: killSwitch generates valid non-privileged commands for Windows, macOS and Linux', async () => {
  const allowIps = ['185.158.211.186', '2001:db8::1', 'not-an-ip', '127.0.0.1; rm -rf /', '[185.48.136.150]'];
  const ks = loadTsModule('src/main/killSwitch.ts', { platform: 'win32' });

  // Sanitization strips invalid/injection inputs and normalizes bracketed IP
  const safe = Array.from(ks.sanitizeAllowIps(allowIps));
  assert.deepEqual(safe, ['185.158.211.186', '2001:db8::1', '185.48.136.150']);

  // --- Windows (win32) ---
  const winEnable = ks.buildKillSwitchCommands('win32', 'enable', allowIps);
  const winAdds = winEnable.filter((c) => c.bin === 'netsh' && c.args.includes('add'));
  const winDeletes = winEnable.filter((c) => c.bin === 'netsh' && c.args.includes('delete'));
  assert.ok(winDeletes.length >= 16, 'Windows enable must clean up prior rule slots first');
  assert.ok(winAdds.length >= 2, 'Windows enable must emit scoped IPv4 + IPv6 block rules');
  for (const cmd of winAdds) {
    assert.ok(cmd.args.includes('dir=out'));
    assert.ok(cmd.args.includes('action=block'));
    const localArg = cmd.args.find((a) => a.startsWith('localip='));
    const remoteArg = cmd.args.find((a) => a.startsWith('remoteip='));
    assert.ok(localArg && !localArg.includes('172.29.42.0/30'), 'Windows localip must exclude IPv4 TUN subnet');
    assert.ok(remoteArg && !remoteArg.includes('185.158.211.186/32'), 'Windows remoteip must exclude allowed node IP');
  }
  const winDisable = ks.buildKillSwitchCommands('win32', 'disable', []);
  assert.ok(winDisable.every((c) => c.bin === 'netsh' && c.args.includes('delete')));

  // --- macOS (darwin) ---
  const macEnable = ks.buildKillSwitchCommands('darwin', 'enable', allowIps);
  assert.equal(macEnable.length, 3);
  assert.equal(macEnable[0].bin, 'pfctl');
  assert.ok(macEnable[0].stdin.includes('pass out quick on lo0 all'));
  assert.ok(macEnable[0].stdin.includes('pass out quick inet to 185.158.211.186'));
  assert.ok(macEnable[0].stdin.includes('pass out quick inet6 to 2001:db8::1'));
  assert.ok(macEnable[0].stdin.includes('pass out quick from { 172.29.42.0/30, fdfe:dcba:9876:42::/126 } all'));
  assert.ok(macEnable[0].stdin.includes('block drop out all'));
  assert.ok(macEnable[1].stdin.includes('anchor "com.vpnbuilder.killswitch"'));
  assert.deepEqual(Array.from(macEnable[2].args), ['-E']);

  const macDisable = ks.buildKillSwitchCommands('darwin', 'disable', []);
  assert.equal(macDisable.length, 2);
  assert.ok(macDisable[0].args.includes('-F'));
  assert.ok(macDisable[1].args.includes('/etc/pf.conf'));

  // --- Linux (linux) ---
  const linuxEnable = ks.buildKillSwitchCommands('linux', 'enable', allowIps);
  assert.equal(linuxEnable.length, 2);
  assert.equal(linuxEnable[0].bin, 'nft');
  assert.deepEqual(Array.from(linuxEnable[0].args), ['delete', 'table', 'inet', 'vpnbuilder_ks']);
  assert.equal(linuxEnable[1].bin, 'nft');
  assert.ok(linuxEnable[1].stdin.includes('policy drop;'));
  assert.ok(linuxEnable[1].stdin.includes('oifname "lo" accept'));
  assert.ok(linuxEnable[1].stdin.includes('185.158.211.186, 185.48.136.150'));
  assert.ok(linuxEnable[1].stdin.includes('2001:db8::1'));
  assert.ok(linuxEnable[1].stdin.includes('oifname { "tun*", "vpnb-tun" } accept'));

  const linuxDisable = ks.buildKillSwitchCommands('linux', 'disable', []);
  assert.equal(linuxDisable.length, 1);
  assert.deepEqual(Array.from(linuxDisable[0].args), ['delete', 'table', 'inet', 'vpnbuilder_ks']);

  // --- Non-admin dry-run guard ---
  const mgr = new ks.KillSwitchManager();
  const logs = [];
  const applied = await mgr.enable(allowIps, false, (msg, level) => logs.push({ msg, level }));
  assert.equal(applied, false, 'KillSwitchManager.enable must return false when not elevated');
  assert.equal(mgr.active, false);
  assert.ok(logs.some((l) => l.level === 'warn'));
});
