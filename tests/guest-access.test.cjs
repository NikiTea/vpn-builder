const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { randomUUID } = require('node:crypto');
const { loadTsModule } = require('./_loadTsModule.cjs');

function manager() {
  const values = new Map();
  const ctx = { cachedLocale: 'ru', singbox: { bootstrap: { port: null }, personal: {} } };
  const state = {
    mainDomain: 'example.pages.dev', gcoreDomain: 'edge.example.org',
    accId: 'account', kvNamespaceId: 'ns', guestWorkerVersion: '1',
  };
  const prefix = '/accounts/account/storage/kv/namespaces/ns';
  const calls = [];
  const { guestAccess } = loadTsModule('src/main/guestAccess.ts', { mocks: {
    '../shared/guests': {},
    './store': { loadState: async () => state, getActiveProfileId: () => 'profile' },
    './deploy': { ensureAccountInfo: async () => ({ token: 'test', accId: 'account' }) },
    './cloudflare': {
      unwrapCf: res => res.data.result,
      cfRequest: async (_, url, opts) => {
        calls.push(url);
        assert.ok(url.startsWith(prefix));
        let result;
        let result_info;
        if (url.startsWith(prefix + '/keys?')) {
          const params = new URL('https://api.cloudflare.com' + url).searchParams;
          const keyPrefix = params.get('prefix') || '';
          const limit = Number(params.get('limit') || 1000);
          const start = Number(params.get('cursor') || 0);
          const matched = Array.from(values, ([name, entry]) => ({ name, metadata: entry.metadata }))
            .filter((row) => row.name.startsWith(keyPrefix));
          result = matched.slice(start, start + limit);
          if (start + limit < matched.length) result_info = { cursor: String(start + limit) };
        } else if (opts.method === 'POST' && url === prefix + '/bulk/delete') {
          for (const key of opts.body || []) values.delete(key);
          result = { successful_key_count: (opts.body || []).length, unsuccessful_keys: [] };
        } else if (opts.method === 'PUT' && url === prefix + '/bulk') {
          const [row] = opts.body;
          values.set(row.key, row);
          result = { successful_key_count: 1, unsuccessful_keys: [] };
        } else if (opts.method === 'DELETE') {
          assert.ok(values.delete(url.split('/').pop()));
        } else throw new Error('Unexpected request');
        return { ok: true, data: { success: true, result, result_info } };
      },
    },
  } });
  return { values, state, ctx, calls, perform: (action, profile = 'profile') => guestAccess(ctx, profile, action) };
}

const invite = { type: 'create', name: 'Test guest', minutes: 10, activity: true };

test('guest management scopes invitations to the active profile and rejects invalid IPC before network I/O', async () => {
  const m = manager();
  for (const action of [null, {}, { ...invite, name: ' ' }, { ...invite, minutes: -1 }, { ...invite, activity: 1 },
    { type: 'revoke', id: '../../invalid' }]) assert.equal((await m.perform(action)).ok, false);
  assert.equal((await m.perform(invite, 'other')).ok, false);
  m.state.guestWorkerVersion = undefined;
  assert.equal((await m.perform(invite)).ok, false);
  assert.equal(m.calls.length, 0);
  assert.equal(m.ctx.deploying, false);
});

test('two guests get independent server deadlines and credentials; revoke only removes one', async () => {
  const m = manager();
  const before = Date.now();
  const first = (await m.perform(invite)).created;
  const second = (await m.perform({ ...invite, activity: false })).created;
  assert.notEqual(first.id, second.id);
  const a = m.values.get('vb-guest-key-' + first.id);
  const b = m.values.get('vb-guest-key-' + second.id);
  assert.notEqual(JSON.parse(a.value).uuid, JSON.parse(b.value).uuid);
  assert.ok(first.expiresAt >= before + 600000 && first.expiresAt <= Date.now() + 600000);
  assert.equal(a.expiration, Math.ceil(first.expiresAt / 1000));
  assert.equal(JSON.parse(a.value).expiresAt, first.expiresAt);
  for (const guest of [first, second]) m.values.set('vb-guest-seen-' + guest.id, { metadata: { at: before, edge: 'AMS' } });
  const result = await m.perform({ type: 'list' });
  assert.equal(result.keys.find(k => k.id === first.id).edge, 'AMS');
  assert.equal(result.keys.find(k => k.id === second.id).lastSeen, undefined);
  const after = await m.perform({ type: 'revoke', id: first.id });
  assert.equal(after.keys.length, 1);
  assert.equal(after.keys[0].id, second.id);
  assert.equal(m.values.has('vb-guest-key-' + first.id), false);
});

function worker() {
  const { guestWorkerSource } = loadTsModule('src/main/guestWorker.ts');
  const owner = randomUUID();
  const guest = { uuid: randomUUID(), expiresAt: Date.now() + 600000, activity: true };
  const id = 'x'.repeat(32);
  let live = guest, paused = false, fail = false;
  let received, upstream, timer;
  const marks = [];
  class Socket {
    listeners = {};
    closed = false;
    sent = [];
    accept() {}
    addEventListener(type, cb) { this.listeners[type] = cb; }
    send(data) { this.sent.push(data); }
    close() { this.closed = true; }
  }
  const route = runInNewContext(guestWorkerSource + '\n__guestRequest;', {
    crypto: { randomUUID }, EMBEDED_SETTINGS: { vlUUID: owner }, TextEncoder, Uint8Array, URL, Request, Headers, btoa, atob,
    Response: class {
      constructor(body, init = {}) { this.body = body; Object.assign(this, init); this.status ??= 200; }
    },
    WebSocketPair: class { constructor() { return [new Socket(), received = new Socket()]; } },
    Bo: { async fetch(req) {
      assert.equal(new URL(req.url).pathname, '/vl/gcore');
      assert.equal(req.headers.has('sec-websocket-protocol'), false);
      return { status: 101, webSocket: upstream = new Socket() };
    } },
    setTimeout: fn => { timer = fn; return 1; }, clearTimeout: () => {},
  });
  const request = suffix => {
    const url = new URL('https://edge.example.org/guest/' + id + '/' + suffix);
    const headers = new Headers(suffix === 'ws' ? { upgrade: 'websocket' } : {});
    return route({ method: 'GET', headers, cf: { colo: 'AMS' } },
      { kv: { get: async key => key === 'vb-guest-key-' + id ? live : (key === 'vb-guest-pause-' + id && paused) ? '1' : null,
        list: async () => { if (fail) throw Error(); return { keys: [], list_complete: true }; }, put: async (...args) => marks.push(args) } },
      { waitUntil: () => {} }, url, url.hostname, [['192.0.2.1', 'DE 2'], ['192.0.2.2', 'NL'], ['192.0.2.3', 'UK']], 'chrome');
  };
  return {
    owner, guest, marks, request, pause: () => { paused = true; }, failMeter: () => { fail = true; }, tick: () => timer(), revoke: () => { live = null; },
    server: () => received, peer: () => upstream,
    connect(uuid) {
      const data = Buffer.alloc(32);
      Buffer.from(uuid.replaceAll('-', ''), 'hex').copy(data, 1);
      received.listeners.message({ data });
    },
  };
}

test('guest subscriptions omit owner credentials and expired keys cannot download or open a socket', async () => {
  const f = worker();
  const sub = await f.request('sub');
  const links = Buffer.from(sub.body, 'base64').toString();
  const lines = links.trim().split('\n');
  assert.equal(lines.length, 3, 'guest subscription should include all profile servers for failover');
  assert.ok(links.includes(f.guest.uuid) && !links.includes(f.owner) && !links.includes('warp://'));
  assert.ok(lines.every((line) => new URL(line).searchParams.get('path').endsWith('/ws')));
  f.guest.expiresAt = Date.now() - 1;
  assert.equal((await f.request('sub')).status, 403);
  assert.equal((await f.request('ws')).status, 403);
});

test('guest bridge fails closed, ends live sessions on revoke and records only optional edge activity', async () => {
  for (const activity of [true, false]) {
    const f = worker();
    f.guest.activity = activity;
    assert.equal((await f.request('ws')).status, 101);
    f.connect(randomUUID());
    assert.equal(f.server().closed, true);
    assert.equal(f.peer().sent.length, 0);
    await f.request('ws');
    f.connect(f.guest.uuid);
    assert.equal(f.peer().sent.length, 1);
    assert.equal(f.marks.length, 0);
    f.peer().listeners.message({ data: new Uint8Array([0, 0]) });
    assert.equal(f.marks.length, activity ? 1 : 0);
    if (activity) assert.deepEqual(Object.keys(f.marks[0][2].metadata).sort(), ['at', 'edge']);
    f.revoke();
    await f.tick();
    assert.ok(f.server().closed && f.peer().closed);
    assert.equal((await f.request('ws')).status, 403);
  }
});

test('permanent device, optional usage, pause and resume preserve the same grant', async () => {
  const m = manager();
  m.state.guestWorkerVersion = '2';
  const create = { ...invite, minutes: 0, metered: true, limit: 1048576 };
  assert.equal((await m.perform({ ...create, limit: -1 })).ok, false);
  const { created } = await m.perform(create);
  const row = m.values.get('vb-guest-key-' + created.id);
  assert.equal(row.expiration, undefined);
  assert.equal(JSON.parse(row.value).limit, 1048576);
  for (const [suffix, bytes] of [['one', 42], ['two', 10]]) {
    m.values.set('vb-guest-usage-' + created.id + '-' + suffix, { metadata: { bytes } });
  }
  for (const paused of [true, false]) {
    const result = await m.perform({ type: 'pause', id: created.id, paused });
    assert.equal(result.keys[0].paused, paused);
    assert.equal(result.keys[0].used, 52);
    assert.equal(m.values.get('vb-guest-key-' + created.id), row);
    assert.equal(m.values.has('vb-guest-pause-' + created.id), paused);
  }
  assert.equal((await m.perform({ type: 'pause', id: '../invalid', paused: true })).ok, false);
});

test('server counts both directions, enforces allowance, checks pause and denies on meter read failure', async () => {
  const f = worker();
  f.guest.metered = true;
  f.guest.limit = 40;
  f.guest.expiresAt = Number.MAX_SAFE_INTEGER;
  assert.equal((await f.request('ws')).status, 101);
  f.connect(f.guest.uuid);
  f.peer().listeners.message({ data: new Uint8Array(8) });
  assert.equal(f.server().sent.length, 1);
  f.peer().listeners.message({ data: new Uint8Array(1) });
  assert.equal(f.server().closed, true);
  assert.equal((await f.request('sub')).status, 403);
  const g = worker();
  g.pause();
  assert.equal((await g.request('sub')).status, 403);
  assert.equal((await g.request('ws')).status, 403);
  const h = worker();
  h.guest.metered = true;
  h.guest.limit = 1024;
  h.failMeter();
  assert.equal((await h.request('ws')).status, 503);
});

test('revoke succeeds even when KV has >10,000 entries and full listing hits the cap', async () => {
  const m = manager();
  m.state.guestWorkerVersion = '2';
  const { created } = await m.perform(invite);
  assert.ok(m.values.has('vb-guest-key-' + created.id));
  m.values.set('vb-guest-pause-' + created.id, { value: '1' });
  m.values.set('vb-guest-exhausted-' + created.id, { value: '1' });
  m.values.set('vb-guest-seen-' + created.id, { metadata: { at: Date.now(), edge: 'FRA' } });
  m.values.set('vb-guest-usage-' + created.id + '-a', { metadata: { bytes: 128 } });
  // Simulate >10,000 auxiliary entries in KV so full prefix=vb-guest- listing hits the 10,000 cap
  for (let i = 0; i < 10050; i++) {
    m.values.set('vb-guest-usage-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-' + i, { metadata: { bytes: 1 } });
  }
  const revoked = await m.perform({ type: 'revoke', id: created.id });
  assert.equal(revoked.ok, true);
  assert.equal(m.values.has('vb-guest-key-' + created.id), false);
  assert.equal(m.values.has('vb-guest-pause-' + created.id), false);
  assert.equal(m.values.has('vb-guest-exhausted-' + created.id), false);
  assert.equal(m.values.has('vb-guest-seen-' + created.id), false);
  assert.equal(m.values.has('vb-guest-usage-' + created.id + '-a'), false);
});

test('limit overshoot latches exhausted flag, flushes shard immediately and blocks reconnects across isolates', async () => {
  const { guestWorkerSource } = loadTsModule('src/main/guestWorker.ts');
  const owner = randomUUID();
  const id = 'y'.repeat(32);
  const grant = { uuid: randomUUID(), expiresAt: Number.MAX_SAFE_INTEGER, activity: false, metered: true, limit: 40 };
  const kvStore = new Map([['vb-guest-key-' + id, grant]]);
  const pending = [];
  class Socket {
    listeners = {};
    closed = false;
    sent = [];
    accept() {}
    addEventListener(type, cb) { this.listeners[type] = cb; }
    send(data) { this.sent.push(data); }
    close() { this.closed = true; }
  }
  const timers = [];
  const makeIsolate = () => {
    let received, upstream;
    const route = runInNewContext(guestWorkerSource + '\n__guestRequest;', {
      crypto: { randomUUID }, EMBEDED_SETTINGS: { vlUUID: owner }, TextEncoder, Uint8Array, URL, Request, Headers, btoa, atob,
      Response: class { constructor(body, init = {}) { this.body = body; Object.assign(this, init); this.status ??= 200; } },
      WebSocketPair: class { constructor() { return [new Socket(), received = new Socket()]; } },
      Bo: { async fetch() { return { status: 101, webSocket: upstream = new Socket() }; } },
      setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout: () => {},
    });
    const env = { kv: {
      get: async key => kvStore.has(key) ? kvStore.get(key) : null,
      list: async ({ prefix }) => ({
        keys: Array.from(kvStore, ([name, value]) => ({ name, metadata: value?.metadata })).filter(r => r.name.startsWith(prefix)),
        list_complete: true,
      }),
      put: async (key, value, opts) => { kvStore.set(key, { value, metadata: opts?.metadata }); },
    } };
    const ctx = { waitUntil: p => pending.push(p) };
    const request = suffix => {
      const url = new URL('https://edge.example.org/guest/' + id + '/' + suffix);
      return route({ method: 'GET', headers: new Headers(suffix === 'ws' ? { upgrade: 'websocket' } : {}), cf: { colo: 'FRA' } },
        env, ctx, url, url.hostname, [['192.0.2.1', 'DE']], 'chrome');
    };
    const connect = () => {
      const data = Buffer.alloc(32);
      Buffer.from(grant.uuid.replaceAll('-', ''), 'hex').copy(data, 1);
      received.listeners.message({ data });
    };
    return { request, connect, server: () => received, peer: () => upstream };
  };

  const isolateA = makeIsolate();
  assert.equal((await isolateA.request('ws')).status, 101);
  isolateA.connect(); // consumes 32 of 40 bytes (strictly < limit!)
  assert.equal(isolateA.peer().sent.length, 1);
  isolateA.peer().listeners.message({ data: new Uint8Array(16) }); // exceeds remaining 8 bytes
  assert.equal(isolateA.server().closed, true);
  while (timers.length) timers.shift()();
  await Promise.all(pending);

  assert.equal(kvStore.has('vb-guest-exhausted-' + id), true, 'exhausted marker must be persisted immediately');
  const shardKey = Array.from(kvStore.keys()).find(k => k.startsWith('vb-guest-usage-' + id + '-'));
  assert.ok(shardKey && kvStore.get(shardKey).metadata.bytes === 32, 'usage shard must flush immediately on trip');

  // Reconnect on the same isolate is denied
  assert.equal((await isolateA.request('ws')).status, 403);
  assert.equal((await isolateA.request('sub')).status, 403);

  // Reconnect on a brand-new isolate is ALSO denied even without scanning shards
  const isolateB = makeIsolate();
  assert.equal((await isolateB.request('ws')).status, 403);
  assert.equal((await isolateB.request('sub')).status, 403);
});
