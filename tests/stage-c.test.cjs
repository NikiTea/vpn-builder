const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function loadTsModule(relPath, { mocks = {} } = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const defaults = {
    'node:crypto': require('node:crypto'),
    'node:fs': fs,
    'node:net': net,
    'node:path': path,
    'node:child_process': require('node:child_process'),
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      if (id in defaults) return defaults[id];
      throw new Error(`Missing mock for ${id} in ${relPath}`);
    },
    process,
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
  });
  return mod.exports;
}

function loadSingbox() {
  return loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });
}

function checkWithSingbox(cfg, label) {
  const binPath = path.join(__dirname, '..', 'resources', 'bin', 'win-x64', 'sing-box.exe');
  if (process.env.CI && !fs.existsSync(binPath)) return;
  const res = spawnSync(binPath, ['check', '-c', 'stdin'], {
    input: JSON.stringify(cfg),
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.status, 0, `sing-box check failed for ${label}: ${res.stderr}`);
}

test('real sing-box.exe validates full 3x2x2 matrix of tlsFragment x adBlock x splitMode', () => {
  const sb = loadSingbox();
  const fragments = ['off', 'fragment', 'record'];
  const adBlocks = [false, true];
  const splitModes = ['all', 'foreign'];

  for (const tlsFragment of fragments) {
    for (const adBlock of adBlocks) {
      for (const splitMode of splitModes) {
        const cfg = sb.buildPersonalSingboxConfig(
          18200,
          {
            projectName: 'matrix-test',
            vlUUID: '11111111-2222-4333-8444-555555555555',
            trPass: 'pass',
            securePath: 'path1234',
            gcoreDomain: 'cdn.example.org',
            nodes: [['92.223.84.84', 'NL']],
            dnsUpstream: adBlock ? 'adguard' : 'cloudflare',
            strictTls13: true,
            utlsFingerprint: 'chrome',
            tlsFragment,
            adBlock,
            splitMode,
            directDomains: ['example.ru', 'custom.local.org'],
          },
          { port: 19200, secret: 'b'.repeat(64) }
        );

        const label = `fragment=${tlsFragment},adBlock=${adBlock},split=${splitMode}`;
        checkWithSingbox(cfg, label);

        // Verify rule ordering: sniff -> hijack-dns -> reject (if ads) -> private -> domains -> geoip-ru -> final
        const rules = cfg.route.rules;
        assert.equal(rules[0].action, 'sniff');
        assert.equal(rules[1].action, 'hijack-dns');
        let idx = 2;
        if (adBlock) {
          assert.equal(rules[idx].action, 'reject');
          assert.deepEqual(Array.from(rules[idx].rule_set), ['geosite-ads']);
          idx++;
        }
        assert.equal(rules[idx].ip_is_private, true);
        assert.equal(rules[idx].outbound, 'direct');
        idx++;
        assert.ok(rules[idx].domain_suffix.includes('custom.local.org'));
        if (splitMode === 'foreign') {
          assert.ok(rules[idx].domain_suffix.includes('ru'));
          assert.ok(rules[idx].domain_suffix.includes('gosuslugi.ru'));
          idx++;
          assert.deepEqual(Array.from(rules[idx].rule_set), ['geoip-ru']);
        }
        assert.equal(cfg.route.final, 'proxy');

        // Verify AdGuard DNS and TLS fragment flags
        if (adBlock) {
          assert.equal(cfg.dns.servers[0].server, '94.140.14.14');
        }
        const vlessTls = cfg.outbounds.find((o) => o.type === 'vless').tls;
        if (tlsFragment === 'fragment') {
          assert.equal(vlessTls.fragment, true);
          assert.equal(vlessTls.fragment_fallback_delay, '500ms');
        } else if (tlsFragment === 'record') {
          assert.equal(vlessTls.record_fragment, true);
        } else {
          assert.equal(vlessTls.fragment, undefined);
          assert.equal(vlessTls.record_fragment, undefined);
        }

        // Verify sing-box 1.14 http_clients used (no deprecated download_detour)
        if (adBlock || splitMode === 'foreign') {
          assert.equal(cfg.route.default_http_client, 'proxy-http');
          assert.equal(cfg.http_clients[0].detour, 'proxy');
          for (const rs of cfg.route.rule_set) {
            assert.equal(rs.http_client, 'proxy-http');
            assert.equal('download_detour' in rs, false);
          }
        }
      }
    }
  }
});

test('site routing and preview agree on subdomains, app overrides and direct conflicts', () => {
  const sb = loadSingbox();
  const state = {
    gcoreDomain: 'example.gcorecdn.com', nodes: [['192.0.2.1', 'Example']],
    vlUUID: '11111111-2222-4333-8444-555555555555',
    splitMode: 'sites', vpnDomains: ['example.org'], directDomains: ['local.example.org'],
    directApps: ['browser.exe'], appsSplitMode: 'exclude',
  };
  const cfg = sb.buildPersonalSingboxConfig(10809, state);
  checkWithSingbox(cfg, 'sites');
  assert.equal(cfg.route.final, 'direct');
  assert.equal(cfg.dns.final, 'local');
  assert.equal(cfg.dns.rules[0].server, 'remote');
  const sites = cfg.route.rules.filter(r => r.domain_suffix);
  assert.equal(sites[0].outbound, 'direct');
  assert.equal(sites[1].outbound, 'proxy');
  assert.match(sb.previewRoute(state, 'news.example.org', 'browser.exe'), /^Через VPN/);
  assert.match(sb.previewRoute(state, 'local.example.org', 'browser.exe'), /^Напрямую/);
  assert.match(sb.previewRoute(state, 'otherexample.org', ''), /^Напрямую/);
  const inverse = { ...state, appsSplitMode: 'include' };
  const inverseConfig = sb.buildPersonalSingboxConfig(10809, inverse);
  checkWithSingbox(inverseConfig, 'sites and applications');
  assert.equal(inverseConfig.dns.rules[0].server, 'local');
  assert.match(sb.previewRoute(inverse, 'local.example.org', 'browser.exe'), /^Напрямую/);
  assert.match(sb.previewRoute(inverse, 'example.net', 'browser.exe'), /^Через VPN/);
});

test('disableRemoteRuleSets fallback produces valid config without rule_set or http_clients', () => {
  const sb = loadSingbox();
  const cfg = sb.buildPersonalSingboxConfig(
    18201,
    {
      projectName: 'fallback-test',
      vlUUID: '11111111-2222-4333-8444-555555555555',
      trPass: 'pass',
      securePath: 'path1234',
      gcoreDomain: 'cdn.example.org',
      nodes: [['92.223.84.84', 'NL']],
      dnsUpstream: 'adguard',
      adBlock: true,
      splitMode: 'foreign',
      directDomains: ['example.ru'],
    },
    undefined,
    { disableRemoteRuleSets: true }
  );
  assert.equal(cfg.route.rule_set, undefined);
  assert.equal(cfg.http_clients, undefined);
  assert.equal(cfg.dns.servers[0].server, '94.140.14.14');
  checkWithSingbox(cfg, 'offline-fallback');
});
