const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { transformSync } = require('esbuild');
const { setTimeout: delay } = require('node:timers/promises');

const source = readFileSync(join(__dirname, '../src/main/nodeHealth.ts'), 'utf8');
const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
const nodes = ['p1-n1', 'p2-n1', 'p2-n2'].map((tag, i) => ({ tag, name: tag, ip: '192.0.2.' + (i + 1) }));

function fixture(t, options = {}) {
  const module = { exports: {} };
  const writes = [];
  const notifications = [];
  const probes = [];
  let selected = 'auto';
  let published;
  const updated = new Promise(resolve => { published = resolve; });
  const fetch = async (url, request) => {
    assert.equal(request.headers.Authorization, 'Bearer control-secret');
    assert.equal(request.redirect, 'error');
    if (request.method === 'DELETE') {
      assert.equal(url, 'http://127.0.0.1:18090/connections');
      return { ok: true };
    }
    if (request.method === 'PUT') {
      assert.equal(url, 'http://127.0.0.1:18090/proxies/proxy');
      const { name } = JSON.parse(request.body);
      writes.push(name);
      if (!options.ignoreWrite) selected = name;
      return new Response(null, { status: 204 });
    }
    assert.equal(url, 'http://127.0.0.1:18090/proxies');
    return Response.json({ proxies: { proxy: { now: selected }, auto: { now: nodes[0].tag } } });
  };
  runInNewContext(code, {
    module, exports: module.exports, AbortController, AbortSignal, fetch,
    // Keep scheduled work alive while the test runner awaits a published result on Node 22.
    setTimeout: (...args) => {
      const timer = setTimeout(...args);
      timer.unref = () => timer;
      return timer;
    },
    clearTimeout,
    Date: { now: () => options.now ?? Date.now() },
  });
  const health = new module.exports.NodeHealth({
    pool: { nodes: nodes.slice(0, options.count ?? 2), mode: options.mode ?? 'auto', probe: { port: 18091, password: 'probe-secret' } },
    clashPort: 18090, clashSecret: 'control-secret', urls: ['first', 'second'],
    probe: async (port, tag, password, url, signal) => {
      assert.equal(port, 18091);
      assert.equal(password, 'probe-secret');
      probes.push([tag, url]);
      return options.probe ? options.probe(tag, url, signal) : tag === nodes[0].tag ? null : 42;
    },
    payloadProbe: options.payloadProbe,
    serviceProbe: options.serviceProbe,
    online: () => options.online !== false, busy: () => true, current: () => true,
    canFailover: () => options.enabled !== false,
    publish: () => published(health.status),
    serialize: async task => task(),
    switched: node => notifications.push(node.tag),
  });
  t.after(() => health.stop());
  health.start();
  return { health, writes, probes, notifications, updated };
}

test('a failed active node switches only to a confirmed healthy reserve, retaining auto mode', async t => {
  const f = fixture(t);
  const status = await f.updated;
  assert.equal(status.mode, 'auto');
  assert.equal(status.active.tag, 'p2-n1');
  assert.equal(status.delays['p2-n1'], 42);
  assert.equal(status.phase, 'ready');
  assert.deepEqual(f.writes, ['p2-n1']);
  assert.deepEqual(f.notifications, ['p2-n1']);
  assert.ok(!JSON.stringify(status).includes('secret'));
});

test('a failed test site does not cause a switch when the second endpoint responds', async t => {
  const f = fixture(t, { probe: (_tag, url) => url === 'first' ? null : 70 });
  const status = await f.updated;
  assert.equal(status.active.tag, 'p1-n1');
  assert.equal(status.reserves, 1);
  assert.equal(status.phase, 'ready');
  assert.deepEqual(f.writes, []);
});

test('auto returns after stabilization and two successes on the failed node', async t => {
  const options = { now: 100_000, probe: tag => tag === nodes[0].tag ? null : 42 };
  const f = fixture(t, options);
  await f.updated;
  options.probe = () => 50;
  for (const elapsed of [15_000, 60_000, 75_000]) {
    options.now = 100_000 + elapsed;
    f.health.refresh();
    for (let i = 0; i < 50 && f.health.status.checkedAt !== options.now; i++) await delay(5);
    assert.equal(f.health.status.checkedAt, options.now);
    assert.deepEqual(f.writes, elapsed < 75_000 ? ['p2-n1'] : ['p2-n1', 'auto']);
  }
  assert.deepEqual(f.notifications, ['p2-n1']);
});

test('manual selection, disabled failover, offline state and failed confirmation prevent automatic switches', async t => {
  for (const options of [{ mode: 'p1-n1' }, { enabled: false }, { online: false }, { ignoreWrite: true }]) {
    const f = fixture(t, options);
    const status = await f.updated;
    assert.deepEqual(f.notifications, []);
    if (options.online === false) assert.equal(f.probes.length, 0);
    if (options.ignoreWrite) assert.equal(status.phase, 'unknown');
    else assert.deepEqual(f.writes, options.mode ? [options.mode] : []);
    f.health.stop();
  }
});

test('an exhausted pool stays connected without switching to an unverified reserve', async t => {
  const f = fixture(t, { probe: () => null });
  const status = await f.updated;
  assert.equal(status.phase, 'unavailable');
  assert.equal(status.reserves, 0);
  assert.equal(f.health.exhausted, true);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.notifications, []);
});

test('a stopped session ignores late results and cancels both probes', { timeout: 3000 }, async t => {
  const pending = [];
  const f = fixture(t, { probe: (_tag, _url, signal) => new Promise(resolve => pending.push({ resolve, signal })) });
  while (pending.length < 2) await delay(5);
  f.health.stop();
  assert.ok(pending.every(p => p.signal.aborted));
  pending[0].resolve(null);
  pending[1].resolve(20);
  await delay(5);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.notifications, []);
});

test('priority mode advances past an unavailable reserve without restarting the pool', async t => {
  const f = fixture(t, { mode: 'priority', count: 3, probe: tag => tag === 'p2-n2' ? 45 : null });
  await f.updated;
  assert.equal(f.health.status.phase, 'unavailable');
  f.health.refresh();
  for (let i = 0; i < 50 && !f.notifications.length; i++) await delay(5);
  assert.deepEqual(f.writes, ['p1-n1', 'p2-n2']);
  assert.equal(f.health.status.active.tag, 'p2-n2');
});

test('service selection excludes a fast node when its service probe fails', async t => {
  const f = fixture(t, { probe: () => 10, serviceProbe: async (_port, tag) => tag === nodes[0].tag ? null : 90 });
  await f.updated;
  const results = await f.health.selectService('discord');
  assert.equal(results[0].ok, false);
  assert.equal(f.health.status.active.tag, nodes[1].tag);
  assert.equal(f.health.status.serviceGoal, 'discord');
  assert.equal(f.writes.at(-1), nodes[1].tag);
});

test('failed service search preserves the active selection and manual choice clears its goal', async t => {
  const f = fixture(t, { probe: () => 10, serviceProbe: async () => null });
  await f.updated;
  const results = await f.health.selectService('ai');
  assert.ok(results.every(result => !result.ok));
  assert.deepEqual(f.writes, []);
  assert.equal(f.health.status.serviceGoal, undefined);
  await f.health.select(nodes[0].tag);
  assert.equal(f.health.status.serviceGoal, undefined);
});

test('an offline session recovers automatically without restarting or changing a pinned node', { timeout: 5000 }, async t => {
  const options = { online: false, mode: nodes[0].tag, probe: () => 55 };
  const f = fixture(t, options);
  assert.equal((await f.updated).phase, 'offline');
  assert.equal(f.probes.length, 0);
  options.online = true;
  for (let i = 0; i < 80 && f.health.status.phase !== 'ready'; i++) await delay(50);
  assert.equal(f.health.status.phase, 'ready');
  assert.equal(f.health.status.active.tag, nodes[0].tag);
  assert.equal(f.health.status.delays[nodes[0].tag], 55);
  assert.deepEqual(f.notifications, []);
});

test('reportStall puts a 16KB-stalled node on cooldown and fails over to a healthy reserve', async t => {
  const f = fixture(t, { probe: async tag => (tag === 'node-1' ? 40 : 65) });
  await f.updated;
  assert.equal(f.health.status.phase, 'ready');
  assert.equal(f.health.status.active.tag, nodes[0].tag);

  f.health.reportStall(nodes[0].ip);
  for (let i = 0; i < 80 && f.health.status.active?.tag !== nodes[1].tag; i++) await delay(50);
  assert.equal(f.health.status.active.tag, nodes[1].tag);
  assert.equal(f.health.status.phase, 'ready');
  assert.deepEqual(f.notifications, [nodes[1].tag]);
  // Must stay on the healthy reserve and never auto-return to the 16KB-stalled node.
  f.health.refresh();
  await delay(60);
  assert.equal(f.health.status.active.tag, nodes[1].tag);
});

test('payloadProbe skips a fast 204 node that stalls >16KB and switches to a payload-verified reserve', async t => {
  const f = fixture(t, {
    probe: async tag => (tag === nodes[0].tag ? 35 : 120),
    payloadProbe: async (_port, tag) => tag !== nodes[0].tag,
  });
  for (let i = 0; i < 80 && f.health.status.active?.tag !== nodes[1].tag; i++) await delay(50);
  assert.equal(f.health.status.active.tag, nodes[1].tag);
  assert.equal(f.health.status.phase, 'ready');
  assert.deepEqual(f.notifications, [nodes[1].tag]);
});

test('vpnMonitoring resets 25s auto-stop timer when phase becomes degraded (backup node reachable)', async () => {
  const { loadTsModule } = require('./_loadTsModule.cjs');
  let now = 1_700_000_000_000;
  const FakeDate = new Proxy(Date, {
    get(target, prop) {
      return prop === 'now' ? () => now : Reflect.get(target, prop);
    },
  });
  let publishCb;
  let fakePhase = 'unavailable';
  let stopCalls = 0;
  const pool = { nodes: [{ tag: 'node-1', ip: '1.1.1.1', name: 'N1' }], probe: { port: 1, password: 'p' } };
  const ctx = {
    personalSessionEpoch: 1,
    desiredPersonal: true,
    switching: false,
    cleanupPromise: null,
    cleanupDone: false,
    trafficMonitor: { start: () => {} },
    singbox: {
      personal: { isRunning: true, helperKillSwitchActive: false },
      personalClashPort: 9090,
      personalClashSecret: 'sec',
      personalPool: pool,
    },
    lastTrafficAt: now,
    cachedAutoFailoverIp: true,
    cachedAutoFailoverProfile: false,
    combinedActive: false,
    failoverInProgress: false,
    autoStopTriggered: false,
    killSwitch: { active: false },
    cachedLocale: 'ru',
    tunActive: false,
    lastNodeNotification: 0,
    serializePersonal: async (fn) => fn(),
    emitProxyStatus: () => {},
    emitLog: () => {},
    notifyUser: () => {},
    resetHandshakeErrors: () => {},
    verifyRecovery: async () => {},
    recordRecovery: () => ({}),
    stopMyVpnInternal: async () => { stopCalls++; },
  };
  const { startMonitoring } = loadTsModule('src/main/services/vpnMonitoring.ts', {
    globals: { Date: FakeDate },
    mocks: {
      electron: { net: { isOnline: () => true } },
      '../nodeHealth': {
        NodeHealth: class {
          constructor(opts) { publishCb = opts.publish; }
          get status() { return { phase: fakePhase }; }
          get exhausted() { return false; }
          start() {}
        },
      },
      '../serviceTest': { probeService: async () => null },
      '../netTests': { probeVpnNode: async () => null, probeVpnNodePayload: async () => false },
      '../singbox': { NODE_CHECK_URLS: ['https://example.com'] },
    },
  });

  await startMonitoring(ctx);
  fakePhase = 'unavailable';
  publishCb();
  now += 20_000;
  fakePhase = 'degraded';
  publishCb();
  now += 10_000;
  publishCb();
  assert.equal(stopCalls, 0, 'VPN must not auto-stop when phase is degraded (backup reachable)');
  fakePhase = 'unavailable';
  publishCb();
  now += 15_000;
  publishCb();
  assert.equal(stopCalls, 0, 'Timer must restart fresh after degraded');
  now += 11_000;
  publishCb();
  assert.equal(stopCalls, 1, 'VPN should auto-stop after 25s of continuous unavailable');
});
