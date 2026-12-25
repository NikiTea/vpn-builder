const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

function loadTsModule(relPath, extraRequires = {}) {
  const fullPath = path.join(process.cwd(), relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = esbuild.transformSync(source, {
    loader: 'ts',
    format: 'cjs',
    target: 'node20',
    sourcefile: fullPath,
  }).code;

  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    require: (id) => {
      if (Object.prototype.hasOwnProperty.call(extraRequires, id)) return extraRequires[id];
      return require(id);
    },
    console,
    process,
    Buffer,
    URL,
    setTimeout,
    clearTimeout,
    Uint32Array,
  };
  vm.runInNewContext(transpiled, sandbox, { filename: fullPath });
  return module.exports;
}

test('v1.3.2 updates: selectAssetForPlatform picks correct OS/arch asset and attaches sha256', () => {
  const updates = loadTsModule('src/main/updates.ts');
  const assets = [
    { name: 'VPN-Builder-Setup-1.3.2.exe', browser_download_url: 'https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-Setup-1.3.2.exe', size: 100 },
    { name: 'VPN-Builder-1.3.2-arm64.dmg', browser_download_url: 'https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-arm64.dmg', size: 200 },
    { name: 'VPN-Builder-1.3.2-x86_64.AppImage', browser_download_url: 'https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-x86_64.AppImage', size: 300 },
  ];
  const sha = 'a'.repeat(64);
  const sums = `${sha}  VPN-Builder-Setup-1.3.2.exe\n`;
  const win = updates.selectAssetForPlatform(assets, 'win32', 'x64', sums);
  assert.equal(win.name, 'VPN-Builder-Setup-1.3.2.exe');
  assert.equal(win.sha256, sha);
  assert.equal(updates.selectAssetForPlatform(assets, 'darwin', 'arm64')?.name, 'VPN-Builder-1.3.2-arm64.dmg');
  assert.equal(updates.selectAssetForPlatform(assets, 'linux', 'x64')?.name, 'VPN-Builder-1.3.2-x86_64.AppImage');
});

test('v1.3.2 killSwitch: builds safe platform rules and filters invalid IPs', () => {
  const ks = loadTsModule('src/main/killSwitch.ts');
  assert.deepEqual(Array.from(ks.sanitizeAllowIps(['185.158.211.186', 'bad-ip', '185.158.211.186', '[2001:db8::1]'])), [
    '185.158.211.186',
    '2001:db8::1',
  ]);
  const winEnable = ks.buildKillSwitchCommands('win32', 'enable', ['185.158.211.186']);
  assert.ok(winEnable.some((c) => c.args.includes('name=VPNBuilderKillSwitch_AllowNodes')));
  assert.ok(winEnable.some((c) => c.args.includes('action=block')));
  const macEnable = ks.buildKillSwitchCommands('darwin', 'enable', ['185.158.211.186']);
  assert.ok(macEnable[0].stdin.includes('block drop out all'));
  const linuxEnable = ks.buildKillSwitchCommands('linux', 'enable', ['185.158.211.186']);
  assert.ok(linuxEnable[1].stdin.includes('policy drop;'));
  const winDisable = ks.buildKillSwitchCommands('win32', 'disable');
  assert.equal(winDisable.length, 4);
});

test('v1.3.2 diagnostics: buildZipBuffer creates valid ZIP archive header and EOCD', () => {
  const diag = loadTsModule('src/main/diagnostics.ts');
  const buf = diag.buildZipBuffer([
    { name: 'summary.json', content: '{"ok":true}' },
    { name: 'logs.txt', content: 'hello world' },
  ]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  const eocdOffset = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocdOffset > 0);
  assert.equal(buf.readUInt16LE(eocdOffset + 10), 2);
});

test('v1.3.2 singbox: includes directApps process_name and process_path rules', () => {
  const singbox = loadTsModule('src/main/singbox.ts', {
    electron: { app: { isPackaged: false, getAppPath: () => process.cwd() } },
    './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false, server: '', uuid: '', sni: '', port: 443, host: '', path: '/vl/gcore' } },
  });
  const cfg = singbox.buildPersonalSingboxConfig(10809, {
    projectName: 'p',
    vlUUID: '00000000-0000-4000-8000-000000000000',
    trPass: 'pass',
    securePath: 'path',
    gcoreDomain: 'cdn.example.com',
    nodes: [['185.158.211.186', 'n1']],
    directApps: ['steam.exe', 'C:\\Games\\Game.exe'],
  });
  const rules = Array.from(cfg.route.rules);
  assert.ok(rules.some((r) => Array.isArray(r.process_name) && r.process_name.includes('steam.exe')));
  assert.ok(rules.some((r) => Array.isArray(r.process_path) && r.process_path.includes('C:\\Games\\Game.exe')));
});

test('v1.3.2 i18n: auto-detects device locale and respects explicit override', () => {
  const i18n = loadTsModule('src/renderer/src/lib/i18n.ts');
  assert.equal(i18n.resolveLocale('auto', 'ru-RU'), 'ru');
  assert.equal(i18n.resolveLocale('auto', 'en-US'), 'en');
  assert.equal(i18n.resolveLocale('auto', 'de-DE'), 'en');
  assert.equal(i18n.resolveLocale('ru', 'en-US'), 'ru');
  assert.equal(i18n.resolveLocale('en', 'ru-RU'), 'en');
});

test('v1.3.2 index.ts relaunchElevated releases lock before UAC, re-acquires on cancel, and uses PORTABLE_EXECUTABLE_FILE', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/main/index.ts'), 'utf8');
  assert.match(src, /PORTABLE_EXECUTABLE_FILE/);
  assert.match(src, /releaseSingleInstanceLock/);
  assert.match(src, /--auto-start-vpn/);
  const releaseIdx = src.indexOf('app.releaseSingleInstanceLock()');
  const execIdx = src.indexOf('execFile(', releaseIdx);
  const quitIdx = src.indexOf('app.quit()', execIdx);
  assert.ok(releaseIdx > 0 && execIdx > releaseIdx && quitIdx > execIdx);
});

test('v1.3.2 elevatedTun: real PowerShell helper starts real sing-box via stdin over authenticated localhost TCP and stops cleanly', async () => {
  if (process.platform !== 'win32') return;
  const singboxBin = path.join(process.cwd(), 'resources', 'bin', 'win-x64', 'sing-box.exe');
  if (!fs.existsSync(singboxBin)) return;

  const ks = loadTsModule('src/main/killSwitch.ts');
  const elev = loadTsModule('src/main/elevatedTun.ts', { './killSwitch': ks });
  const net = require('node:net');

  const freePort = await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });

  const cfg = {
    log: { level: 'warn' },
    inbounds: [{ type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: freePort }],
    outbounds: [{ type: 'direct', tag: 'direct' }],
  };

  const logs = [];
  const helper = new elev.ElevatedTunProcess();
  const startedPort = await helper.start({
    binPath: singboxBin,
    config: cfg,
    listenPort: freePort,
    killSwitchIps: [],
    runAsAdmin: false,
    onLog: (m) => logs.push(m),
    waitForListener: async (port, running) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && running()) {
        const ok = await new Promise((res) => {
          const s = net.createConnection({ host: '127.0.0.1', port });
          s.once('connect', () => { s.destroy(); res(true); });
          s.once('error', () => { s.destroy(); res(false); });
        });
        if (ok) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('listener timeout');
    },
  });

  assert.equal(startedPort, freePort);
  assert.equal(helper.isRunning, true);
  assert.equal(helper.hasActiveHelper, true);
  await helper.stop();
  assert.equal(helper.isRunning, false);
  // Helper stays alive across stop() so subsequent starts need no second UAC prompt
  assert.equal(helper.hasActiveHelper, true);
  const restartedPort = await helper.start({
    binPath: singboxBin,
    config: cfg,
    listenPort: freePort,
    killSwitchIps: [],
    runAsAdmin: false,
    onLog: (m) => logs.push(m),
    waitForListener: async (port, running) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && running()) {
        const ok = await new Promise((res) => {
          const s = net.createConnection({ host: '127.0.0.1', port });
          s.once('connect', () => { s.destroy(); res(true); });
          s.once('error', () => { s.destroy(); res(false); });
        });
        if (ok) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('listener timeout');
    },
  });
  assert.equal(restartedPort, freePort);
  assert.equal(helper.isRunning, true);
  await helper.dispose();
  assert.equal(helper.isRunning, false);
  assert.equal(helper.hasActiveHelper, false);
});
