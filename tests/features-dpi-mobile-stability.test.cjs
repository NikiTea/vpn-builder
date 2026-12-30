const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./_loadTsModule.cjs');

test('mobileClients generates valid deep links for all 5 clients and parses direct target', () => {
  const mod = loadTsModule('src/renderer/src/lib/mobileClients.ts');
  assert.equal(mod.MOBILE_CLIENT_PRESETS.length, 5);
  const subUrl = 'https://cdn.example.com/my-secret/gcore';

  assert.equal(
    mod.getMobileClientPreset('hiddify').buildDeepLink(subUrl),
    'hiddify://import/https://cdn.example.com/my-secret/gcore#VPN%20Builder'
  );
  assert.equal(
    mod.getMobileClientPreset('happ').buildDeepLink(subUrl),
    'happ://add/https://cdn.example.com/my-secret/gcore'
  );
  assert.ok(
    mod.getMobileClientPreset('v2rayng').buildDeepLink(subUrl).startsWith('v2rayng://install-config?url=')
  );
  assert.ok(
    mod.getMobileClientPreset('streisand').buildDeepLink(subUrl).startsWith('streisand://import/')
  );
  assert.ok(
    mod.getMobileClientPreset('singbox').buildDeepLink(subUrl).startsWith('sing-box://import-remote-profile?url=')
  );

  const parsed = mod.parseSubscriptionDirectTarget(subUrl);
  assert.equal(parsed?.gcoreDomain, 'cdn.example.com');
  assert.equal(parsed?.securePath, 'my-secret');
  assert.equal(mod.parseSubscriptionDirectTarget('http://insecure.example.com/a/gcore'), null);
  assert.equal(mod.parseSubscriptionDirectTarget('not-a-url'), null);
});

test('NodeHealth records stability events on 16KB DPI stall and exposes history/events in status', () => {
  const { NodeHealth } = loadTsModule('src/main/nodeHealth.ts');
  const pool = {
    mode: 'auto',
    probe: { port: 10811, password: 'secret' },
    nodes: [
      { tag: 'node-1', ip: '185.158.211.186', name: 'Poland' },
      { tag: 'node-2', ip: '130.193.165.50', name: 'Germany' },
    ],
  };
  let published = 0;
  const nh = new NodeHealth({
    pool,
    clashPort: 19090,
    clashSecret: 'clash-secret',
    urls: ['https://www.gstatic.com/generate_204'],
    probe: async () => 50,
    online: () => true,
    busy: () => false,
    canFailover: () => true,
    current: () => true,
    serialize: async (fn) => fn(),
    publish: () => { published += 1; },
    switched: () => {},
  });

  // Simulate active selection then report 16KB stall
  nh.selection = { selected: 'auto', active: pool.nodes[0] };
  nh.reportStall('185.158.211.186');
  const st = nh.status;
  assert.ok(published >= 1);
  assert.equal(st.phase, 'degraded');
  assert.ok(Array.isArray(st.history));
  assert.ok(Array.isArray(st.events));
  assert.equal(st.events.length, 1);
  assert.equal(st.events[0].kind, 'stall');
  assert.equal(st.events[0].fromTag, 'node-1');
  assert.match(st.events[0].reason, /16KB DPI stall/);
  nh.stop();
});

test('electron-builder.yml enables asar and GcoreStep uses WebP guide assets', () => {
  const builderYml = fs.readFileSync(path.resolve('electron-builder.yml'), 'utf8');
  assert.match(builderYml, /^asar:\s*true$/m);

  const gcoreStep = fs.readFileSync(path.resolve('src/renderer/src/steps/GcoreStep.tsx'), 'utf8');
  assert.ok(gcoreStep.includes('.webp'));
  assert.ok(!gcoreStep.includes('../assets/guides/gcore-start-free.jpg'));
  assert.ok(!gcoreStep.includes('../assets/guides/gcore-create-resource.png'));
});

test('evaluateProfileAutoDiag detects fastest server, WAAP 403 block, and DPI hints', () => {
  const { evaluateProfileAutoDiag } = loadTsModule('src/renderer/src/lib/autoDiag.ts');
  const nodes = [
    ['185.158.211.186', 'Poland'],
    ['130.193.165.50', 'Germany'],
  ];

  // Clean healthy case
  const ok = evaluateProfileAutoDiag({
    subResult: { ok: true, status: 200, latencyMs: 110 },
    nodeResults: [
      { ip: '185.158.211.186', name: 'Poland', ok: true, latencyMs: 85 },
      { ip: '130.193.165.50', name: 'Germany', ok: true, latencyMs: 42 },
    ],
    nodes,
    tlsFragment: 'record',
    locale: 'ru',
  });
  assert.equal(ok.allOk, true);
  assert.equal(ok.suggestDpiTune, false);
  assert.equal(ok.bestNode?.ip, '130.193.165.50');
  assert.equal(ok.bestNode?.tag, 'node-2');

  // WAAP 403 + 0 alive nodes -> suggests DPI tune
  const blocked = evaluateProfileAutoDiag({
    subResult: { ok: false, status: 403 },
    nodeResults: [
      { ip: '185.158.211.186', name: 'Poland', ok: false, latencyMs: null },
      { ip: '130.193.165.50', name: 'Germany', ok: false, latencyMs: null },
    ],
    nodes,
    tlsFragment: 'off',
    locale: 'en',
  });
  assert.equal(blocked.allOk, false);
  assert.equal(blocked.suggestDpiTune, true);
  assert.equal(blocked.rows[0].level, 'fail');
  assert.match(blocked.rows[0].detail, /WAAP/i);
});

test('classifyCfHealthError distinguishes banned/suspended, expired token, and generic API errors', () => {
  const { classifyCfHealthError } = loadTsModule('src/main/cloudflare.ts', {
    mocks: { electron: { app: { getPath: () => '.' } } },
  });

  const banned = classifyCfHealthError(403, [{ code: 10014, message: 'Account has been suspended for abuse' }]);
  assert.equal(banned.status, 'banned');
  assert.equal(banned.code, 10014);

  const expired = classifyCfHealthError(401, [{ code: 9109, message: 'Invalid access token' }]);
  assert.equal(expired.status, 'token-expired');

  const generic = classifyCfHealthError(500, [{ code: 5000, message: 'Internal error' }]);
  assert.equal(generic.status, 'error');
});
