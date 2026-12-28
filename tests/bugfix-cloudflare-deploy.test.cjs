const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function loadTsModule(relPath, { platform = 'win32', env = {}, mocks = {}, globals = {} } = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const defaultModules = {
    'node:path': path,
    'node:crypto': require('node:crypto'),
    'node:util': require('node:util'),
    'node:http': http,
    'node:https': require('node:https'),
    'node:net': net,
    'node:tls': require('node:tls'),
    'node:os': require('node:os'),
    'node:fs': fs,
    'node:child_process': require('node:child_process'),
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      if (id in defaultModules) return defaultModules[id];
      throw new Error(`Missing mock for ${id} in ${relPath}`);
    },
    process: { ...process, platform, env: { ...env }, resourcesPath: undefined },
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
    AbortSignal,
    btoa: (s) => Buffer.from(s, 'latin1').toString('base64'), encodeURIComponent, unescape,
    atob: (s) => Buffer.from(s, 'base64').toString('latin1'),
    ...globals,
  });
  return mod.exports;
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    timers,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = timers.get(id);
      if (entry) {
        entry.cleared = true;
        timers.delete(id);
      }
    },
    fireAll() {
      const entries = [...timers.values()];
      timers.clear();
      for (const entry of entries) {
        if (!entry.cleared) entry.fn();
      }
    },
    fireLast() {
      const lastKey = [...timers.keys()].pop();
      if (lastKey === undefined) return false;
      const entry = timers.get(lastKey);
      timers.delete(lastKey);
      if (entry && !entry.cleared) entry.fn();
      return true;
    },
    fireFirst() {
      const firstKey = timers.keys().next().value;
      if (firstKey === undefined) return false;
      const entry = timers.get(firstKey);
      timers.delete(firstKey);
      if (entry && !entry.cleared) entry.fn();
      return true;
    },
  };
}

function createMemoryFs() {
  const files = new Map();
  const rmCalls = [];
  return {
    files,
    rmCalls,
    fsMock: {
      existsSync: (file) => files.has(file),
      readFileSync: (file) => files.get(file),
      writeFileSync: (file, value) => files.set(file, String(value)),
      mkdirSync() {},
      chmodSync() {},
      renameSync(from, to) {
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync: (file) => files.delete(file),
      rmSync(file, opts) {
        rmCalls.push({ file, opts });
        files.delete(file);
      },
      statSync: (file) => ({ size: Buffer.byteLength(files.get(file) || '') }),
      copyFileSync: (from, to) => files.set(to, files.get(from)),
    },
  };
}

function makeFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.killCalls = 0;
  child.kill = () => {
    child.killCalls++;
    child.killed = true;
  };
  return child;
}

function createBaseCloudflareMocks(overrides = {}, platform = 'win32') {
  const base = {
    electron: { app: { getPath: () => '/user-data', getAppPath: () => '/app' } },
    './store': { getCfAuthDir: () => '/cf-auth' },
    'node:fs': {
      existsSync: () => true,
      readFileSync: () => 'oauth_token = "tok-default"',
      writeFileSync() {},
      mkdirSync() {},
      chmodSync() {},
    },
    ...overrides,
  };
  if (!('./oauthVault' in base)) {
    base['./oauthVault'] = loadTsModule('src/main/oauthVault.ts', {
      platform,
      mocks: {
        electron: base.electron,
        './store': base['./store'],
        'node:fs': base['node:fs'],
      },
    });
  }
  return base;
}

function createDeployFixture({
  stateOverrides = {},
  kvPages = null,
  accEmail = 'dev@example.org',
  failWriteWorker = false,
  rawWorker = 'const Bo = { async fetch() { return new Response("ok"); } };export{Bo as default};',
} = {}) {
  const memFs = createMemoryFs();
  const baseWrite = memFs.fsMock.writeFileSync;
  if (failWriteWorker) {
    memFs.fsMock.writeFileSync = (file, value) => {
      if (String(file).endsWith('_worker.js')) {
        memFs.files.set(file, 'PARTIAL_SECRET');
        throw new Error('ENOSPC: disk full');
      }
      baseWrite(file, value);
    };
  }
  const cryptoBackup = loadTsModule('src/main/cryptoBackup.ts');
  const store = loadTsModule('src/main/store.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      electron: { app: { getPath: () => '/user-data', getAppPath: () => '/app' } },
      './cryptoBackup': cryptoBackup,
    },
  });
  let seedPromise = Promise.resolve();
  if (Object.keys(stateOverrides).length > 0) {
    seedPromise = store.updateState(stateOverrides);
  }
  const deployStore =
    typeof stateOverrides.projectName === 'string'
      ? {
          ...store,
          loadState: async () => ({
            ...(await store.loadState()),
            projectName: stateOverrides.projectName,
          }),
        }
      : store;

  const rawWorkerPath = path.join('/app', 'resources', 'raw-worker.js');
  memFs.files.set(rawWorkerPath, rawWorker);

  const cfRequests = [];
  const wranglerCalls = [];
  let capturedWorkerSource = '';

  const cloudflare = {
    readOAuthToken: () => 'fresh-oauth-tok',
    unwrapCf(resp) {
      if (Array.isArray(resp)) return resp;
      if (resp && resp.ok && resp.data && resp.data.success) return resp.data.result;
      throw new Error(`unwrapCf failed: ${JSON.stringify(resp)}`);
    },
    async cfRequest(_tok, url, opts) {
      cfRequests.push({ url, opts });
      if (url === '/accounts') {
        return { ok: true, status: 200, data: { success: true, result: [{ id: 'acc-1', name: 'Main' }] } };
      }
      if (url === '/user') {
        return { ok: true, status: 200, data: { success: true, result: { email: accEmail } } };
      }
      if (url.includes('/storage/kv/namespaces?')) {
        const pageMatch = url.match(/[?&]page=(\d+)/);
        const page = pageMatch ? Number(pageMatch[1]) : 1;
        if (kvPages) {
          const items = kvPages[page - 1] || [];
          return {
            ok: true,
            status: 200,
            data: {
              success: true,
              result: items,
              result_info: { page, per_page: 100, total_pages: kvPages.length },
            },
          };
        }
        return {
          ok: true,
          status: 200,
          data: {
            success: true,
            result: [{ id: 'kv-1', title: `${(await store.loadState()).projectName}-kv` }],
            result_info: { page: 1, per_page: 100, total_pages: 1 },
          },
        };
      }
      if (url.endsWith('/storage/kv/namespaces') && opts?.method === 'POST') {
        return { ok: true, status: 200, data: { success: true, result: { id: 'kv-new', title: opts.body.title } } };
      }
      if (url.includes('/pages/projects')) {
        return { ok: true, status: 200, data: { success: true, result: { subdomain: 'demo.pages.dev' } } };
      }
      throw new Error(`Unexpected cfRequest: ${url}`);
    },
    async runWranglerCommand(args, bootstrapPort, cwd, _onLog, extraEnv) {
      const workerPath = path.join('/user-data', 'deploy-build', 'dist', '_worker.js');
      capturedWorkerSource = memFs.files.get(workerPath) || '';
      wranglerCalls.push({ args, bootstrapPort, cwd, extraEnv });
      return { stdout: '', stderr: '' };
    },
  };

  const deploy = loadTsModule('src/main/deploy.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      electron: { app: { isPackaged: false, getPath: () => '/user-data', getAppPath: () => '/app' } },
      './store': deployStore,
      './cloudflare': cloudflare,
    },
  });

  return {
    memFs,
    store,
    deploy: {
      ...deploy,
      ensureAccountInfo: async (...args) => { await seedPromise; return deploy.ensureAccountInfo(...args); },
      deployBpbPages: async (...args) => { await seedPromise; return deploy.deployBpbPages(...args); },
    },
    cfRequests,
    wranglerCalls,
    getWorkerSource: () => capturedWorkerSource,
  };
}

function executeWorkerGcore(workerSource, securePath, suffix = 'gcore', saved = null) {
  // Replace ES module export so we can evaluate the generated worker in vm.
  const runnable = workerSource.replace(
    /export\s*\{\s*__gcoreSubWrapper\s+as\s+default\s*\}\s*;/,
    'module.exports = __gcoreSubWrapper;'
  );
  const mod = { exports: {} };
  vm.runInNewContext(runnable, {
    module: mod,
    URL,
    Response: class {
      constructor(body, init) {
        this.body = body;
        this.status = init.status ?? 200;
        this.headers = init.headers;
      }
    },
    btoa: (s) => Buffer.from(s, 'latin1').toString('base64'), encodeURIComponent, unescape,
  });
  return mod.exports.fetch({ url: `https://demo.pages.dev/${securePath}/${suffix}` }, { kv: { get: async () => saved } }, {});
}

// --- cloudflare.ts tests ---

test('buildWranglerEnv strips inherited secrets first, preserves explicit extraEnv, and forces isolation vars', async () => {
  const capturedEnvs = [];
  let spawnCount = 0;
  const mod = loadTsModule('src/main/cloudflare.ts', {
    env: {
      CI: 'true',
      CLOUDFLARE_API_TOKEN: 'inherited-token',
      Cloudflare_Api_Token: 'inherited-mixed-case-token',
      CF_API_TOKEN: 'inherited-cf-token',
      CLOUDFLARE_API_KEY: 'inherited-key',
      CF_API_KEY: 'inherited-cf-key',
      CLOUDFLARE_EMAIL: 'inherited@example.com',
      CF_EMAIL: 'inherited-cf@example.com',
      CLOUDFLARE_ACCOUNT_ID: 'inherited-acc',
      CF_ACCOUNT_ID: 'inherited-cf-acc',
      WRANGLER_HOME: '/bad/home',
      PATH: '/usr/bin',
    },
    mocks: createBaseCloudflareMocks({
      'node:child_process': {
        spawn(_cmd, _args, opts) {
          spawnCount++;
          capturedEnvs.push(opts.env);
          const child = makeFakeChild();
          const currentCall = spawnCount;
          process.nextTick(() => {
            if (currentCall === 1) {
              child.stderr.emit('data', Buffer.from('fetch failed'));
              child.emit('exit', 1);
            } else {
              child.emit('exit', 0);
            }
          });
          return child;
        },
      },
    }),
  });

  // Case 1: explicit extraEnv must survive credential scrubbing, while inherited vars are dropped.
  await mod.runWranglerCommand(['pages', 'deploy', 'dist'], 10809, '/work', undefined, {
    CLOUDFLARE_API_TOKEN: 'explicit-oauth-token',
    CLOUDFLARE_ACCOUNT_ID: 'explicit-acc-id',
    ELECTRON_RUN_AS_NODE: '0',
    XDG_CONFIG_HOME: '/evil',
    NO_PROXY: '*',
  });

  assert.equal(capturedEnvs.length, 2, 'should try direct then fallback via bootstrapPort');
  for (const [idx, env] of capturedEnvs.entries()) {
    assert.equal(env.CLOUDFLARE_API_TOKEN, 'explicit-oauth-token', `attempt ${idx}: explicit token preserved`);
    assert.equal(env.CLOUDFLARE_ACCOUNT_ID, 'explicit-acc-id', `attempt ${idx}: explicit accId preserved`);
    assert.equal('CI' in env, false);
    assert.equal('Cloudflare_Api_Token' in env, false);
    assert.equal('CF_API_TOKEN' in env, false);
    assert.equal('CLOUDFLARE_API_KEY' in env, false);
    assert.equal('CF_API_KEY' in env, false);
    assert.equal('CLOUDFLARE_EMAIL' in env, false);
    assert.equal('CF_EMAIL' in env, false);
    assert.equal('CF_ACCOUNT_ID' in env, false);
    assert.equal('WRANGLER_HOME' in env, false);
    assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(env.XDG_CONFIG_HOME, '/cf-auth');
    assert.equal(env.HOME, '/cf-auth');
    assert.equal(env.USERPROFILE, '/cf-auth');
    assert.equal(env.NO_PROXY, 'localhost,127.0.0.1');
    assert.equal(env.no_proxy, 'localhost,127.0.0.1');
    assert.equal(env.PATH, '/usr/bin');
  }
  assert.equal(capturedEnvs[0].HTTPS_PROXY, undefined);
  assert.equal(capturedEnvs[1].HTTPS_PROXY, 'http://127.0.0.1:10809');
  assert.equal(capturedEnvs[1].HTTP_PROXY, 'http://127.0.0.1:10809');
  assert.equal(capturedEnvs[1].https_proxy, 'http://127.0.0.1:10809');
  assert.equal(capturedEnvs[1].http_proxy, 'http://127.0.0.1:10809');

  // Case 2: without extraEnv, inherited CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID stay stripped.
  capturedEnvs.length = 0;
  await mod.runWranglerCommand(['whoami'], null, '/work');
  assert.equal(capturedEnvs.length, 1);
  assert.equal('CLOUDFLARE_API_TOKEN' in capturedEnvs[0], false);
  assert.equal('CLOUDFLARE_ACCOUNT_ID' in capturedEnvs[0], false);
});

test('runWranglerOnce enforces 180s timeout, settled guard, stdio error listeners, and output buffer cap', async () => {
  const fakeTimers = createFakeTimers();
  const spawned = [];
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('uncaughtException', onUnhandled);

  try {
    const mod = loadTsModule('src/main/cloudflare.ts', {
      globals: { setTimeout: fakeTimers.setTimeout, clearTimeout: fakeTimers.clearTimeout },
      mocks: createBaseCloudflareMocks({
        'node:child_process': {
          spawn() {
            const child = makeFakeChild();
            spawned.push(child);
            return child;
          },
        },
      }),
    });

    // Timeout path
    const pTimeout = mod.runWranglerCommand(['whoami'], null, '/work');
    const c1 = spawned[0];
    assert.deepEqual([...fakeTimers.timers.values()].map(timer => timer.ms), [60_000, 180_000]);
    // Stdio errors must not crash process.
    c1.stdout.emit('error', new Error('EPIPE stdout'));
    c1.stderr.emit('error', new Error('EPIPE stderr'));
    fakeTimers.fireFirst();
    await assert.rejects(pTimeout, /60 секунд/);
    assert.equal(c1.killCalls, 1);
    // Late exit/error after timeout must be ignored cleanly.
    c1.emit('error', new Error('late error'));
    c1.emit('exit', 0);

    // Normal exit with >1MB stdout capped + error-before-exit settled guard
    const pCap = mod.runWranglerCommand(['whoami'], null, '/work');
    const c2 = spawned[1];
    c2.stdout.emit('data', Buffer.from('A'.repeat(1_100_000) + 'TAIL_MARKER'));
    c2.emit('exit', 0);
    const out = await pCap;
    assert.ok(out.stdout.length <= 1024 * 1024, `stdout should be capped, got ${out.stdout.length}`);
    assert.ok(out.stdout.endsWith('TAIL_MARKER'));
    assert.equal(fakeTimers.timers.size, 0, 'timer must be cleared on exit');

    const pErr = mod.runWranglerCommand(['whoami'], null, '/work');
    const c3 = spawned[2];
    c3.emit('error', new Error('ENOENT spawn'));
    c3.emit('exit', 1);
    await assert.rejects(pErr, /ENOENT spawn/);
    assert.equal(fakeTimers.timers.size, 0, 'timer must be cleared on error');

    assert.equal(unhandled.length, 0);
  } finally {
    process.off('uncaughtException', onUnhandled);
  }
});

test('startWranglerOAuthLogin handles stdio errors, scopes timeout kill to local child, and preserves код null error text', async () => {
  const fakeTimers = createFakeTimers();
  const spawned = [];
  const logs = [];
  const authUrls = [];
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('uncaughtException', onUnhandled);

  try {
    const mod = loadTsModule('src/main/cloudflare.ts', {
      globals: { setTimeout: fakeTimers.setTimeout, clearTimeout: fakeTimers.clearTimeout },
      mocks: createBaseCloudflareMocks({
        'node:child_process': {
          spawn() {
            const child = makeFakeChild();
            spawned.push(child);
            return child;
          },
        },
      }),
    });

    // First login hangs (simulate SIGTERM ignored so exit never fires before second login starts).
    const p1 = mod.startWranglerOAuthLogin(null, (u) => authUrls.push(u), (m) => logs.push(m));
    const child1 = spawned[0];
    child1.stdout.emit('error', new Error('stdout broken'));
    child1.stderr.emit('error', new Error('stderr broken'));
    child1.stdout.emit('data', Buffer.from('Visit https://dash.cloudflare.com/oauth2/'));
    child1.stdout.emit('data', Buffer.from('auth?state=secret123\n'));
    assert.deepEqual(authUrls, ['https://dash.cloudflare.com/oauth2/auth?state=secret123']);
    assert.equal(logs.length, 0, 'OAuth URL lines must not be logged');

    // Start second login while first child has NOT yet emitted exit.
    const p2 = mod.startWranglerOAuthLogin(null, () => {}, () => {});
    const child2 = spawned[1];
    assert.equal(child1.killCalls, 1);

    // Fire FIRST timer (belonging to child1); child2 must NOT be killed or cleared!
    fakeTimers.fireFirst();
    await assert.rejects(p1, /Таймаут ожидания входа через Cloudflare OAuth/);
    assert.equal(child2.killCalls, 0, 'stale timer from login #1 must not kill login #2');

    // Cancel login #2 safely even if kill throws, and exit with null -> exact Russian message.
    child2.kill = () => {
      throw new Error('kill denied');
    };
    mod.cancelWranglerLogin();
    child2.emit('exit', null);
    await assert.rejects(p2, /^Error: wrangler login завершился с кодом null$/);
    assert.equal(unhandled.length, 0);
  } finally {
    process.off('uncaughtException', onUnhandled);
  }
});

test('readOAuthToken and hasOAuthToken ignore chmodSync errors on non-win32 and reject blank tokens', () => {
  const modOk = loadTsModule('src/main/cloudflare.ts', {
    platform: 'linux',
    mocks: createBaseCloudflareMocks({
      'node:fs': {
        existsSync: () => true,
        readFileSync: () => 'oauth_token = "valid-linux-tok"',
        chmodSync() {
          throw new Error('EROFS: read-only file system');
        },
        writeFileSync() {},
        mkdirSync() {},
      },
    }, 'linux'),
  });
  assert.equal(modOk.hasOAuthToken(), true);
  assert.equal(modOk.readOAuthToken(), 'valid-linux-tok');

  const modBlank = loadTsModule('src/main/cloudflare.ts', {
    platform: 'linux',
    mocks: createBaseCloudflareMocks({
      'node:fs': {
        existsSync: () => true,
        readFileSync: () => 'oauth_token = "   "',
        chmodSync() {},
        writeFileSync() {},
        mkdirSync() {},
      },
    }),
  });
  assert.equal(modBlank.hasOAuthToken(), false);
  assert.throws(() => modBlank.readOAuthToken(), /не найден/);
});

test('httpsOverHttpProxy cleans up connectReq, ignores late connect, handles incomplete close, and caps body at 10MB', async () => {
  function makeProxyScenario(mode) {
    const state = {
      connectReqDestroyed: false,
      activeReqDestroyed: false,
      rawSocketDestroyed: false,
      tlsSockDestroyed: false,
      tlsConnectCalls: 0,
      httpsReqCalls: 0,
      lateSocketDestroyed: false,
    };

    const fakeHttp = {
      request() {
        const req = new EventEmitter();
        req.destroyed = false;
        req.setTimeout = () => {};
        req.destroy = (err) => {
          req.destroyed = true;
          state.connectReqDestroyed = true;
          if (err) process.nextTick(() => req.emit('error', err));
        };
        req.end = () => {
          process.nextTick(() => {
            if (mode === 'late-connect') {
              // Fail before connect fires, then emit a late connect event.
              req.emit('error', new Error('early connect abort'));
              const lateSock = new EventEmitter();
              lateSock.destroyed = false;
              lateSock.destroy = () => {
                lateSock.destroyed = true;
                state.lateSocketDestroyed = true;
              };
              req.emit('connect', { statusCode: 200 }, lateSock);
              return;
            }
            if (mode === 'connect-close') {
              req.emit('close');
              return;
            }
            const sock = new EventEmitter();
            sock.destroyed = false;
            sock.destroy = () => {
              sock.destroyed = true;
              state.rawSocketDestroyed = true;
            };
            req.emit('connect', { statusCode: 200 }, sock);
          });
        };
        return req;
      },
    };

    const fakeTls = {
      connect() {
        state.tlsConnectCalls++;
        const s = new EventEmitter();
        s.destroyed = false;
        s.destroy = () => {
          s.destroyed = true;
          state.tlsSockDestroyed = true;
        };
        process.nextTick(() => s.emit('secureConnect'));
        return s;
      },
    };

    const fakeHttps = {
      request(_opts, cb) {
        state.httpsReqCalls++;
        const req = new EventEmitter();
        req.destroyed = false;
        req.write = () => {};
        req.destroy = (err) => {
          req.destroyed = true;
          state.activeReqDestroyed = true;
          if (err) process.nextTick(() => req.emit('error', err));
        };
        req.end = () => {
          process.nextTick(() => {
            const resp = new EventEmitter();
            resp.statusCode = 200;
            resp.complete = false;
            cb(resp);
            if (mode === 'truncated-close') {
              resp.emit('data', Buffer.from('{"success":tr'));
              resp.emit('close');
            } else if (mode === 'oversized') {
              resp.emit('data', Buffer.alloc(6 * 1024 * 1024, 0x41));
              resp.emit('data', Buffer.alloc(5 * 1024 * 1024, 0x42));
            } else {
              resp.complete = true;
              resp.emit('data', Buffer.from('{"success":true,"result":{"ok":1}}'));
              resp.emit('end');
            }
          });
        };
        return req;
      },
    };

    const mod = loadTsModule('src/main/cloudflare.ts', {
      globals: {
        fetch: async () => {
          throw new Error('direct network blocked');
        },
      },
      mocks: createBaseCloudflareMocks({
        'node:http': fakeHttp,
        'node:https': fakeHttps,
        'node:tls': fakeTls,
      }),
    });

    return { state, mod };
  }

  // Late connect after settled destroys socket immediately without starting TLS/HTTPS.
  const late = makeProxyScenario('late-connect');
  await assert.rejects(
    late.mod.cfRequest('tok', '/accounts', { bootstrapPort: 10809 }),
    /early connect abort/
  );
  assert.equal(late.state.lateSocketDestroyed, true);
  assert.equal(late.state.tlsConnectCalls, 0);
  assert.equal(late.state.httpsReqCalls, 0);

  // Proxy closes before CONNECT response -> clean rejection.
  const closed = makeProxyScenario('connect-close');
  await assert.rejects(
    closed.mod.cfRequest('tok', '/accounts', { bootstrapPort: 10809 }),
    /Соединение с прокси было прервано/
  );
  assert.equal(closed.state.connectReqDestroyed, true);

  // Incomplete HTTP response close -> clean rejection + full socket cleanup including connectReq.
  const trunc = makeProxyScenario('truncated-close');
  await assert.rejects(
    trunc.mod.cfRequest('tok', '/accounts', { bootstrapPort: 10809 }),
    /Соединение с Cloudflare API было прервано/
  );
  assert.equal(trunc.state.connectReqDestroyed, true);
  assert.equal(trunc.state.activeReqDestroyed, true);
  assert.equal(trunc.state.tlsSockDestroyed, true);
  assert.equal(trunc.state.rawSocketDestroyed, true);

  // Oversized response > 10 MB -> rejected + sockets destroyed.
  const big = makeProxyScenario('oversized');
  await assert.rejects(
    big.mod.cfRequest('tok', '/accounts', { bootstrapPort: 10809 }),
    /10 МБ/
  );
  assert.equal(big.state.connectReqDestroyed, true);
  assert.equal(big.state.activeReqDestroyed, true);
  assert.equal(big.state.tlsSockDestroyed, true);
  assert.equal(big.state.rawSocketDestroyed, true);

  // Normal response succeeds and cleans up connectReq and sockets.
  const ok = makeProxyScenario('ok');
  const res = await ok.mod.cfRequest('tok', '/accounts', { bootstrapPort: 10809 });
  assert.equal(res.ok, true);
  assert.equal(res.data.result.ok, 1);
  assert.equal(ok.state.connectReqDestroyed, true);
});

test('unwrapCf tolerates non-array errors and sendCfRequestOnce skips unserializable body', async () => {
  let seenHeaders = null;
  const mod = loadTsModule('src/main/cloudflare.ts', {
    globals: {
      fetch: async (_url, init) => {
        seenHeaders = init.headers;
        return { ok: true, status: 200, json: async () => ({ success: true, result: 'ok' }) };
      },
    },
    mocks: createBaseCloudflareMocks(),
  });

  assert.throws(
    () => mod.unwrapCf({ ok: false, status: 502, data: { success: false, errors: 'not-an-array' } }, 'Test'),
    /Test: HTTP 502/
  );

  const resp = await mod.cfRequest('tok', '/test', { method: 'POST', body: () => {} });
  assert.equal(resp.ok, true);
  assert.equal(seenHeaders['Content-Type'], undefined);
  assert.equal(seenHeaders['Content-Length'], undefined);
});

// --- deploy.ts tests ---

test('deploy.ts safely injects node names with $&/$\'/$`/$$/$1, respects utlsFingerprint allowlist, and normalizes IPv6/whitespace', async () => {
  const trickyName = "Edge $& $' $` $$ $1";
  const fx = createDeployFixture({
    stateOverrides: {
      utlsFingerprint: 'firefox',
      nodes: [
        ['  92.223.84.84  ', trickyName],
        ['2606:4700::1', 'IPv6 Bare'],
        ['  [2606:4700::2]  ', 'IPv6 Bracketed'],
        ['   ', 'Empty Should Drop'],
      ],
    },
  });

  await fx.deploy.deployBpbPages(null, () => {}, 'https://CDN.Example.ORG/some/path?x=1#frag');
  const src = fx.getWorkerSource();
  assert.equal(src.includes('export{Bo as default};'), false);

  const resp = await executeWorkerGcore(src, (await fx.store.loadState()).securePath);
  assert.equal(resp.status, 200);
  assert.equal(resp.headers['x-content-type-options'], 'nosniff');
  assert.equal(resp.headers['referrer-policy'], 'no-referrer');
  const decoded = Buffer.from(resp.body, 'base64').toString('utf8').split('\n');
  // Line 0 is WARP MASQUE; lines 1..3 are the 3 non-empty nodes.
  assert.equal(decoded.length, 4);
  assert.ok(decoded[1].includes('@92.223.84.84:443?'));
  assert.ok(decoded[1].includes('sni=cdn.example.org&fp=firefox&'));
  assert.ok(decoded[1].includes('host=cdn.example.org&'));
  assert.equal(decodeURIComponent(decoded[1].split('#')[1]), trickyName);
  assert.ok(decoded[2].includes('@[2606:4700::1]:443?'));
  assert.ok(decoded[3].includes('@[2606:4700::2]:443?'));
  assert.equal(decoded[3].includes('[['), false);
  assert.equal((await fx.store.loadState()).gcoreDomain, 'cdn.example.org');

  // Verify invalid utlsFingerprint falls back to chrome.
  await fx.store.updateState({ utlsFingerprint: 'invalid&x=1' });
  await fx.deploy.deployBpbPages(null, () => {}, 'cdn.example.org.');
  const respFallback = await executeWorkerGcore(fx.getWorkerSource(), (await fx.store.loadState()).securePath);
  const decodedFallback = Buffer.from(respFallback.body, 'base64').toString('utf8');
  assert.ok(decodedFallback.includes('&fp=chrome&'));
  assert.equal(decodedFallback.includes('invalid&x=1'), false);
  assert.equal((await fx.store.loadState()).gcoreDomain, 'cdn.example.org');
});

test('deploy.ts normalizes gcoreDomain, keeps undefined on Step 2, and rejects invalid domains before API calls', async () => {
  // Step 2: no gcoreDomain argument and no state.gcoreDomain -> stays undefined.
  const fxStep2 = createDeployFixture();
  const saved = await fxStep2.deploy.deployBpbPages(null, () => {});
  assert.equal(saved.gcoreDomain, undefined);
  assert.equal((await fxStep2.store.loadState()).gcoreDomain, undefined);
  assert.ok(fxStep2.getWorkerSource().includes('"your-resource.gcorecdn.com"'));

  // Port and trailing dot stripped cleanly.
  const fxPort = createDeployFixture();
  await fxPort.deploy.deployBpbPages(null, () => {}, 'http://Edge.Example.Org:8443/sub/path');
  assert.equal((await fxPort.store.loadState()).gcoreDomain, 'edge.example.org');

  // Invalid domains rejected before calling Cloudflare API.
  for (const bad of ['https://', 'https:///path', 'evil.com";alert(1)//', 'foo..bar.org', '-bad.org', 'ftp://cdn.org']) {
    const fxBad = createDeployFixture();
    await assert.rejects(fxBad.deploy.deployBpbPages(null, () => {}, bad), /Некорректный домен Gcore CDN/);
    assert.equal(fxBad.cfRequests.length, 0, `must fail fast before API calls for "${bad}"`);
  }
});

test('deploy.ts encodes projectName in Pages URLs, sanitizes accEmail comment, paginates KV, and removes _worker.js on write failure', async () => {
  const specialProject = 'my project/1?a=b';
  const fx = createDeployFixture({
    stateOverrides: { projectName: specialProject },
    accEmail: 'evil@example.org\r\nglobalThis.PWNED=1;\u2028//end',
    kvPages: [
      [{ id: 'kv-other', title: 'other-kv' }],
      [{ id: 'kv-page2', title: `${specialProject}-kv` }],
    ],
  });

  await fx.deploy.deployBpbPages(null, () => {}, 'cdn.example.org');

  // KV pagination fetched page 2 and reused kv-page2 instead of POSTing a new namespace.
  assert.equal((await fx.store.loadState()).kvNamespaceId, 'kv-page2');
  assert.equal(
    fx.cfRequests.some((r) => r.url.endsWith('/storage/kv/namespaces') && r.opts?.method === 'POST'),
    false
  );
  assert.ok(fx.cfRequests.some((r) => r.url.includes('page=2')));

  // Pages API URLs encode projectName.
  const encoded = encodeURIComponent(specialProject);
  const pagesUrls = fx.cfRequests.filter((r) => r.url.includes('/pages/projects/')).map((r) => r.url);
  assert.equal(pagesUrls.length, 2, 'expected GET and PATCH Pages requests');
  for (const u of pagesUrls) {
    assert.ok(u.endsWith(`/pages/projects/${encoded}`), `expected encoded projectName in ${u}`);
  }

  // First line comment must not break onto a new line with executable code.
  const src = fx.getWorkerSource();
  const lines = src.split('\n');
  assert.ok(lines[0].startsWith('// '));
  assert.equal(/[\r\u2028\u2029]/.test(lines[0]), false);
  assert.equal(lines[1].startsWith('// '), true, 'line 2 must still be ISO timestamp comment');

  // Explicit credentials passed through to wrangler deploy.
  assert.equal(fx.wranglerCalls.length, 1);
  assert.equal(fx.wranglerCalls[0].extraEnv.CLOUDFLARE_API_TOKEN, 'fresh-oauth-tok');
  assert.equal(fx.wranglerCalls[0].extraEnv.CLOUDFLARE_ACCOUNT_ID, 'acc-1');
  assert.equal(fx.wranglerCalls[0].cwd, path.join('/user-data', 'deploy-build'));

  // Even if writing _worker.js fails mid-way, finally removes it via rmSync.
  const fxWriteFail = createDeployFixture({ failWriteWorker: true });
  await assert.rejects(fxWriteFail.deploy.deployBpbPages(null, () => {}, 'cdn.example.org'), /ENOSPC/);
  const workerPath = path.join('/user-data', 'deploy-build', 'dist', '_worker.js');
  assert.equal(fxWriteFail.memFs.files.has(workerPath), false);
  assert.ok(fxWriteFail.memFs.rmCalls.some((c) => c.file === workerPath && c.opts?.force === true));
});

test('subscription metadata is UTF-8 safe and rejected drafts never reach Cloudflare', async () => {
  const fx = createDeployFixture({ stateOverrides: { subscriptionTitle: 'Семейный VPN' } });
  await fx.deploy.deployBpbPages(null, () => {}, 'cdn.example.org');
  const state = await fx.store.loadState();
  const response = await executeWorkerGcore(fx.getWorkerSource(), state.securePath);
  assert.equal(response.headers['profile-update-interval'], '12');
  assert.equal(Buffer.from(response.headers['profile-title'].slice(7), 'base64').toString('utf8'), 'Семейный VPN');
  const calls = fx.cfRequests.length;
  assert.throws(() => fx.deploy.validateGeneratedSubscription({ ...state, vlUUID: 'broken' }), /UUID/);
  assert.throws(() => fx.deploy.validateGeneratedSubscription({ ...state, nodes: [] }), /100/);
  assert.equal(fx.cfRequests.length, calls);
  const links = fx.deploy.validateGeneratedSubscription(state);
  const combined = await executeWorkerGcore(fx.getWorkerSource(), state.securePath, 'combined', { links, title: 'Все аккаунты' });
  assert.equal(combined.status, 200);
  assert.equal(Buffer.from(combined.body, 'base64').toString('utf8'), links.join('\n'));
  const invalid = await executeWorkerGcore(fx.getWorkerSource(), state.securePath, 'combined', { links: [] });
  assert.equal(invalid.status, 503);
});
