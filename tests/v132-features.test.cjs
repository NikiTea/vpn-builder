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

test('v1.3.2 killSwitch: builds safe complement CIDR rules on Windows and filters invalid IPs', () => {
  const ks = loadTsModule('src/main/killSwitch.ts');
  assert.deepEqual(Array.from(ks.sanitizeAllowIps(['185.158.211.186', 'bad-ip', '185.158.211.186', '[2001:db8::1]'])), [
    '185.158.211.186',
    '2001:db8::1',
  ]);

  const ipToNum = (ip) => ip.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
  const cidrContainsV4 = (cidr, ip) => {
    const [base, prefixStr] = cidr.split('/');
    const prefix = Number(prefixStr);
    const mask = prefix === 0 ? 0n : (~((1n << BigInt(32 - prefix)) - 1n)) & 0xffffffffn;
    return (ipToNum(ip) & mask) === (ipToNum(base) & mask);
  };

  const { v4, v6 } = ks.buildWindowsBlockCidrs(['185.158.211.186']);
  assert.ok(v4.length > 0 && v6.length > 0);
  for (const allowed of ['127.0.0.1', '10.0.0.5', '172.16.1.2', '192.168.1.10', '185.158.211.186']) {
    assert.equal(v4.some((c) => cidrContainsV4(c, allowed)), false, `allowed IP ${allowed} must not be blocked`);
  }
  for (const blocked of ['8.8.8.8', '1.1.1.1', '185.158.211.185', '185.158.211.187']) {
    assert.equal(v4.some((c) => cidrContainsV4(c, blocked)), true, `public IP ${blocked} must be blocked`);
  }

  const winEnable = ks.buildKillSwitchCommands('win32', 'enable', ['185.158.211.186']);
  assert.ok(winEnable.some((c) => c.args.includes('name=VPNBuilderKillSwitch_BlockOut_0')));
  assert.ok(winEnable.some((c) => c.args.includes('action=block')));
  assert.equal(winEnable.some((c) => c.args.includes('remoteip=0.0.0.0/0,::/0')), false);
  assert.equal(winEnable.some((c) => c.args.includes('action=allow')), false);

  const elevSrc = fs.readFileSync(path.join(process.cwd(), 'src/main/elevatedTun.ts'), 'utf8');
  assert.equal(elevSrc.includes("'-Token'"), false, 'token must not be passed in PowerShell CLI args');
  assert.ok(elevSrc.includes("'-TokenFile'"), 'helper should use ephemeral token file');

  const macEnable = ks.buildKillSwitchCommands('darwin', 'enable', ['185.158.211.186']);
  assert.ok(macEnable[0].stdin.includes('block drop out all'));
  const linuxEnable = ks.buildKillSwitchCommands('linux', 'enable', ['185.158.211.186']);
  assert.ok(linuxEnable[1].stdin.includes('policy drop;'));
  const winDisable = ks.buildKillSwitchCommands('win32', 'disable');
  assert.ok(winDisable.length >= 20);
  assert.ok(winDisable.every((c) => c.args.includes('delete')));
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

test('installer auto-closes running app and preserves userData configs', () => {
  const rootDir = path.join(__dirname, '..');
  const nsh = fs.readFileSync(path.join(rootDir, 'build', 'installer.nsh'), 'utf8');
  assert.match(nsh, /!macro customCheckAppRunning/);
  assert.match(nsh, /taskkill\.exe.*\/IM "\$\{APP_EXECUTABLE_FILENAME\}" \/T/);
  assert.match(nsh, /taskkill\.exe.*\/F \/IM "\$\{APP_EXECUTABLE_FILENAME\}" \/T/);
  assert.match(nsh, /nsProcess::_KillProcess "\$\{APP_EXECUTABLE_FILENAME\}"/);
  // Installer must never delete userData/AppData configs
  assert.doesNotMatch(nsh, /RMDir.*\$APPDATA|Delete.*\$APPDATA/i);

  const builderYml = fs.readFileSync(path.join(rootDir, 'electron-builder.yml'), 'utf8');
  assert.match(builderYml, /deleteAppDataOnUninstall:\s*false/);

  const mainSrc = fs.readFileSync(path.join(rootDir, 'src', 'main', 'index.ts'), 'utf8');
  assert.match(mainSrc, /updates:download[\s\S]*?downloadAndVerifyUpdate\([^)]*proxyPort\)/);
  assert.match(mainSrc, /updates:download[\s\S]*?isQuitting = true[\s\S]*?releaseSingleInstanceLock\(\)[\s\S]*?app\.quit\(\)/);
});

test('updates: downloadAndVerifyUpdate falls back to proxy on TLS socket disconnect', async () => {
  const { EventEmitter } = require('node:events');
  const os = require('node:os');
  const crypto = require('node:crypto');
  const payload = Buffer.from('mock-installer-binary');
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

  let directCalls = 0;
  let proxyConnectCalls = 0;
  let proxiedHttpsCalls = 0;

  const mockHttps = {
    request: (opts, cb) => {
      const req = new EventEmitter();
      req.setTimeout = () => {};
      req.destroy = () => {};
      req.end = () => {
        if (typeof opts.createConnection === 'function') {
          proxiedHttpsCalls++;
          const res = new EventEmitter();
          res.statusCode = 200;
          res.headers = {};
          res.complete = true;
          res.resume = () => {};
          res.pause = () => {};
          res.destroy = () => {};
          process.nextTick(() => {
            cb(res);
            res.emit('data', payload);
            res.emit('end');
          });
        } else {
          directCalls++;
          process.nextTick(() => {
            req.emit('error', new Error('Client network socket disconnected before secure TLS connection was established'));
          });
        }
      };
      return req;
    },
  };

  const mockHttp = {
    request: () => {
      const req = new EventEmitter();
      req.end = () => {
        proxyConnectCalls++;
        const fakeSock = new EventEmitter();
        fakeSock.destroy = () => {};
        process.nextTick(() => {
          req.emit('connect', { statusCode: 200 }, fakeSock);
        });
      };
      return req;
    },
  };

  const mockTls = {
    connect: () => {
      const sock = new EventEmitter();
      sock.destroy = () => {};
      return sock;
    },
  };

  const updates = loadTsModule('src/main/updates.ts', {
    'node:https': mockHttps,
    'node:http': mockHttp,
    'node:tls': mockTls,
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-upd-'));
  try {
    const res = await updates.downloadAndVerifyUpdate(
      {
        name: 'VPN-Builder-Setup-1.3.4.exe',
        url: 'https://github.com/NikiTea/vpn-builder/releases/download/v1.3.4/VPN-Builder-Setup-1.3.4.exe',
        size: payload.length,
        sha256: expectedSha,
      },
      tmpDir,
      5,
      10809
    );
    assert.equal(res.ok, true);
    assert.equal(res.sha256Verified, true);
    assert.equal(directCalls, 1);
    assert.equal(proxyConnectCalls, 1);
    assert.equal(proxiedHttpsCalls, 1);
    assert.equal(fs.readFileSync(res.filePath).toString(), payload.toString());
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
