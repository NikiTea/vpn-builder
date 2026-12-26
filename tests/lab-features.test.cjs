const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const vm = require('node:vm');

function loadTsModule(relPath, customMocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = esbuild.transformSync(src, {
    loader: 'ts',
    format: 'cjs',
    target: 'node20',
    sourcefile: fullPath,
  }).code;
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(customMocks, spec)) return customMocks[spec];
    return require(spec);
  };
  const fn = vm.runInNewContext(`(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`, {
    console,
    process,
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    AbortSignal,
    fetch: global.fetch,
  });
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const singboxBin = path.resolve(__dirname, '..', 'resources', 'bin', 'win-x64', 'sing-box.exe');

test('lab: normalizeCfApiToken parses clean tokens, curl Bearer strings, and rejects Global API Key', () => {
  const cf = loadTsModule('src/main/cloudflare.ts', {
    electron: { app: { getPath: () => __dirname, getAppPath: () => path.resolve(__dirname, '..') } },
    './store': { getCfAuthDir: () => __dirname },
  });

  const sample = 'cfut_AbCdEf0123456789_xyz9876543210';
  assert.equal(cf.normalizeCfApiToken(sample), sample);
  assert.equal(
    cf.normalizeCfApiToken(`curl -X GET "https://api.cloudflare.com/client/v4/user/tokens/verify" -H "Authorization: Bearer ${sample}"`),
    sample
  );
  assert.equal(cf.normalizeCfApiToken(`  "${sample.slice(0, 12)}\n${sample.slice(12)}"  `), sample);
  assert.throws(() => cf.normalizeCfApiToken('0123456789abcdef0123456789abcdef01234'), /Global API Key/);
  assert.throws(() => cf.normalizeCfApiToken('short'), /Некорректный формат/);
  assert.ok(cf.CF_API_TOKEN_CREATION_URL.startsWith('https://dash.cloudflare.com/profile/api-tokens?'));
});

test('lab: sing-box validates inverse Split Tunneling (appsSplitMode=include) and Chain Proxy via real sing-box.exe', () => {
  const sb = loadTsModule('src/main/singbox.ts', {
    electron: { app: { isPackaged: false, getAppPath: () => path.resolve(__dirname, '..'), getPath: () => __dirname } },
    './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false, server: '', uuid: '', sni: '', port: 443, host: '', path: '' } },
  });

  const baseState = {
    projectName: 'lab-proj',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'secret-trojan-pass',
    securePath: 'secpath1234567890',
    gcoreDomain: 'demo.gcorecdn.com',
    nodes: [['185.158.211.186', 'Gcore PL']],
    dnsUpstream: 'cloudflare',
    strictTls13: true,
    utlsFingerprint: 'chrome',
    tlsFragment: 'off',
    adBlock: false,
    splitMode: 'all',
    directDomains: [],
    directApps: ['chrome.exe', 'discord.exe'],
    appsSplitMode: 'include',
    chainProxyUrl: 'socks5://alice:topsecret@203.0.113.10:1080',
    connectionMode: 'proxy',
  };

  const cfg = sb.buildPersonalSingboxConfig(10809, baseState);
  assert.equal(cfg.route.final, 'direct');
  assert.ok(cfg.outbounds.some((o) => o.tag === 'chain' && o.type === 'socks' && o.detour === 'proxy'));
  assert.ok(
    cfg.route.rules.some(
      (r) => Array.isArray(r.process_name) && r.process_name.includes('chrome.exe') && r.outbound === 'chain'
    )
  );

  // Redaction check
  const preview = sb.redactSingboxConfigForPreview(cfg);
  const previewStr = JSON.stringify(preview);
  assert.ok(!previewStr.includes('11111111-2222-4333-8444-555555555555'));
  assert.ok(!previewStr.includes('topsecret'));
  assert.ok(!previewStr.includes('alice'));
  assert.ok(previewStr.includes('***'));

  // Validate with real sing-box binary if present on Windows
  if (fs.existsSync(singboxBin)) {
    const res = spawnSync(singboxBin, ['check', '-c', 'stdin'], {
      input: JSON.stringify(cfg),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `sing-box check failed: ${res.stderr}`);
  }
});

test('lab: probeGcoreIpReal rejects private IPs and invalid SNI safely', async () => {
  const gt = loadTsModule('src/main/gcoreTest.ts');
  const r1 = await gt.probeGcoreIpReal('127.0.0.1', 'Local', 'demo.gcorecdn.com');
  assert.equal(r1.ok, false);
  const r2 = await gt.probeGcoreIpReal('185.158.211.186', 'BadSNI', 'localhost');
  assert.equal(r2.ok, false);
});

test('lab: buildCombinedSingboxConfig merges multiple profiles with distinct UUIDs/domains and passes real sing-box check', () => {
  const sb = loadTsModule('src/main/singbox.ts', {
    electron: { app: { isPackaged: false, getAppPath: () => path.resolve(__dirname, '..'), getPath: () => __dirname } },
    './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false, server: '', uuid: '', sni: '', port: 443, host: '', path: '' } },
  });

  const p1 = {
    id: 'default',
    label: 'acc1@example.com',
    state: {
      projectName: 'p1',
      vlUUID: '11111111-1111-4111-8111-111111111111',
      trPass: 'tr1',
      securePath: 'sec111111',
      gcoreDomain: 'one.gcorecdn.com',
      nodes: [['92.223.84.84', 'NL'], ['92.223.40.17', 'DE']],
    },
  };
  const p2 = {
    id: '00000000-0000-4000-8000-000000000002',
    label: 'acc2@example.com',
    state: {
      projectName: 'p2',
      vlUUID: '22222222-2222-4222-8222-222222222222',
      trPass: 'tr2',
      securePath: 'sec222222',
      gcoreDomain: 'two.gcorecdn.com',
      nodes: [['185.158.211.186', 'PL']],
    },
  };
  const activeState = {
    ...p1.state,
    dnsUpstream: 'cloudflare',
    strictTls13: true,
    utlsFingerprint: 'chrome',
    tlsFragment: 'off',
    adBlock: false,
    splitMode: 'all',
    directDomains: [],
    directApps: [],
    connectionMode: 'proxy',
  };

  const cfg = sb.buildCombinedSingboxConfig(10809, [p1, p2], activeState);
  const vlessOuts = cfg.outbounds.filter((o) => o.type === 'vless');
  assert.equal(vlessOuts.length, 3);
  assert.equal(vlessOuts[0].tag, 'p1-n1');
  assert.equal(vlessOuts[0].uuid, p1.state.vlUUID);
  assert.equal(vlessOuts[2].tag, 'p2-n1');
  assert.equal(vlessOuts[2].uuid, p2.state.vlUUID);
  assert.equal(vlessOuts[2].tls.server_name, 'two.gcorecdn.com');

  if (fs.existsSync(singboxBin)) {
    const res = spawnSync(singboxBin, ['check', '-c', 'stdin'], {
      input: JSON.stringify(cfg),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `sing-box check failed: ${res.stderr}`);
  }
});
