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
    'node:http': require('node:http'),
    'node:https': require('node:https'),
    'node:net': net,
    'node:tls': require('node:tls'),
    'node:dns': require('node:dns'),
    'node:crypto': require('node:crypto'),
    'node:fs': fs,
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

function loadNetTests() {
  const gcoreTest = loadTsModule('src/main/gcoreTest.ts');
  return loadTsModule('src/main/netTests.ts', {
    mocks: { './gcoreTest': gcoreTest },
  });
}

test('netTests parseTraceResponse, calculateMbps, and calculateMedian work accurately', () => {
  const nt = loadNetTests();
  const trace = nt.parseTraceResponse('fl=12f\nip=203.0.113.7\nloc=NL\ncolo=AMS\ntls=TLSv1.3\n');
  assert.equal(trace.ip, '203.0.113.7');
  assert.equal(trace.loc, 'NL');
  assert.equal(trace.colo, 'AMS');
  assert.equal(trace.tls, 'TLSv1.3');
  assert.deepEqual(JSON.parse(JSON.stringify(nt.parseTraceResponse(''))), {});

  // 5 MiB in 4 seconds = (5*1024*1024*8) / 4 / 1_000_000 = 10.48576 -> 10.49 Mbps
  assert.equal(nt.calculateMbps(5 * 1024 * 1024, 4000), 10.49);
  assert.equal(nt.calculateMbps(0, 1000), 0);
  assert.equal(nt.calculateMbps(1000, 0), 0);

  assert.equal(nt.calculateMedian([50, 10, 30, 20, 40]), 30);
  assert.equal(nt.calculateMedian([10, 30]), 20);
  assert.equal(nt.calculateMedian([]), undefined);
});

test('netTests collectScanCandidates filters private/reserved IPs and deduplicates with cap 30', () => {
  const nt = loadNetTests();
  const { candidates, skippedPrivate } = nt.collectScanCandidates([
    '127.0.0.1',
    '10.0.0.5',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    '192.0.2.10',
    '192.0.2.10', // duplicate
    '92.223.84.84', // already in defaults
  ]);
  assert.equal(skippedPrivate, 5);
  assert.ok(candidates.length <= 30);
  assert.equal(candidates[0][0], '192.0.2.10');
  assert.equal(candidates.filter(([ip]) => ip === '192.0.2.10').length, 1);
  assert.equal(candidates.filter(([ip]) => ip === '92.223.84.84').length, 1);
  assert.equal(candidates.some(([ip]) => ip === '127.0.0.1'), false);
});

test('netTests rankCleanIpResults puts ok nodes first sorted by latency ascending', () => {
  const nt = loadNetTests();
  const ranked = nt.rankCleanIpResults([
    { ip: '2.2.2.2', name: 'B', ok: false, latencyMs: null, error: 'timeout' },
    { ip: '3.3.3.3', name: 'C', ok: true, latencyMs: 120 },
    { ip: '1.1.1.1', name: 'A', ok: true, latencyMs: 45 },
    { ip: '4.4.4.4', name: 'D', ok: false, latencyMs: null, error: 'refused' },
  ]);
  assert.deepEqual(
    Array.from(ranked.map((r) => r.ip)),
    ['1.1.1.1', '3.3.3.3', '2.2.2.2', '4.4.4.4']
  );
});

test('real sing-box.exe validates personal config with experimental.clash_api', (t) => {
  const sb = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });
  const cfg = sb.buildPersonalSingboxConfig(
    18100,
    {
      projectName: 'test-proj',
      vlUUID: '11111111-2222-4333-8444-555555555555',
      trPass: 'pass',
      securePath: 'path1234',
      gcoreDomain: 'cdn.example.org',
      nodes: [['92.223.84.84', 'NL']],
      dnsUpstream: 'cloudflare',
      strictTls13: true,
      utlsFingerprint: 'chrome',
    },
    { port: 19090, secret: 'a'.repeat(64), probe: { port: 19091, password: 'b'.repeat(64) } },
    { cacheFilePath: 'test-cache.db' }
  );
  for (const tag of ['proxy', 'auto']) {
    assert.equal(cfg.outbounds.find(out => out.tag === tag).interrupt_exist_connections, false);
  }
  assert.equal(cfg.experimental.cache_file.cache_id.length, 64);
  const probe = cfg.inbounds.find(input => input.tag === 'health-in');
  assert.equal(probe.listen, '127.0.0.1');
  assert.equal(probe.listen_port, 19091);
  assert.equal(probe.users[0].password, 'b'.repeat(64));
  assert.equal(cfg.route.rules[0].auth_user, 'node-1');
  assert.equal(cfg.route.rules[0].outbound, 'node-1');
  assert.equal(cfg.route.rules[1].inbound, 'health-in');
  assert.equal(cfg.route.rules[1].action, 'reject');
  assert.equal(cfg.experimental.clash_api.external_controller, '127.0.0.1:19090');
  assert.equal(cfg.experimental.clash_api.secret, 'a'.repeat(64));

  const binPath = path.join(__dirname, '..', 'resources', 'bin', 'win-x64', 'sing-box.exe');
  if (process.env.CI && !fs.existsSync(binPath)) {
    t.skip('sing-box binary not fetched in CI test job');
    return;
  }
  const res = spawnSync(binPath, ['check', '-c', 'stdin'], {
    input: JSON.stringify(cfg),
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.status, 0, `sing-box check failed: ${res.stderr}`);
});
