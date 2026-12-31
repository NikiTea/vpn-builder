const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadTsModule } = require('./_loadTsModule.cjs');

test('nodeReputation tracks healthy/stalled nodes, blacklists 16KB stalls, and sorts nodes by reputation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-rep-'));
  try {
    const rep = loadTsModule('src/main/nodeReputation.ts', {
      mocks: {
        electron: { app: { getPath: () => tmpDir } },
      },
    });
    rep.resetNodeReputationCacheForTests();

    rep.recordNodeStall('92.223.124.32');
    rep.recordNodeHealthy('92.223.40.17', 65);
    rep.recordNodeProbeResults([
      { ip: '185.158.211.186', ok: true, tcpMs: 40, tlsMs: 85, dpiStatus: 'ok', error: null },
      { ip: '92.223.124.32', ok: true, tcpMs: 30, tlsMs: 50, dpiStatus: 'ok', error: null }, // must keep active 16KB blacklist!
      { ip: '92.223.84.84', ok: false, tcpMs: 25, tlsMs: 30, dpiStatus: 'tls_alert', error: 'TLS alert 02:6d' },
    ]);

    assert.equal(rep.isNodeBlacklisted('92.223.124.32'), true);
    assert.equal(rep.isNodeBlacklisted('92.223.40.17'), false);
    assert.equal(rep.getNodeReputationMap()['92.223.84.84'].dpiStatus, 'unknown');

    const sorted = rep.sortNodesByReputation([
      ['92.223.124.32', 'Stalled Node'],
      ['185.158.211.186', 'Poland'],
      ['92.223.40.17', 'Germany Fast'],
    ]);
    assert.equal(sorted[0][0], '92.223.40.17');
    assert.equal(sorted[sorted.length - 1][0], '92.223.124.32');

    const cleared = rep.clearNodeBlacklist();
    assert.equal(cleared['92.223.124.32'].blacklistedUntil, undefined);
    assert.equal(rep.isNodeBlacklisted('92.223.124.32'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('rustProbe resolves native edge-probe binary and executes probe-nodes & leak-check cleanly when built', async () => {
  const probe = loadTsModule('src/main/rustProbe.ts', {
    mocks: {
      electron: { app: { getAppPath: () => process.cwd() } },
    },
  });
  const bin = probe.resolveEdgeProbeBinary();
  if (!bin) {
    // Graceful fallback when native binary is not built in CI unit-test stage
    const res = await probe.probeNodesWithRust(['127.0.0.1'], 'example.com', 500);
    assert.equal(res.engine, 'js-fallback');
    return;
  }
  const res = await probe.probeNodesWithRust(['127.0.0.1'], 'example.com', 600);
  assert.equal(res.ok, true);
  assert.equal(res.engine, 'rust');
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].ip, '127.0.0.1');
});
