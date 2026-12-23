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
    'node:dns': require('node:dns'),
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
    process: { ...process, platform, env: { ...env } },
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setImmediate,
    console,
    AbortSignal,
    ...globals,
  });
  return mod.exports;
}

function createMemoryFs() {
  const files = new Map();
  return {
    files,
    fsMock: {
      existsSync: (file) => files.has(file),
      readFileSync: (file) => files.get(file),
      writeFileSync: (file, value) => files.set(file, String(value)),
      mkdirSync() {},
      renameSync(from, to) {
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync: (file) => files.delete(file),
      rmSync: (file) => files.delete(file),
    },
  };
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve(server.address().port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function getUnusedPort() {
  const srv = net.createServer();
  const port = await listenServer(srv);
  await closeServer(srv);
  return port;
}

function sendRawConnect(port, requestText) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    let buf = '';
    sock.once('connect', () => sock.write(requestText));
    sock.on('data', (chunk) => {
      buf += chunk.toString('latin1');
    });
    sock.once('end', () => resolve(buf));
    sock.once('close', () => resolve(buf));
    sock.on('error', reject);
    setTimeout(() => {
      sock.destroy();
      reject(new Error('timeout waiting for proxy response'));
    }, 3000);
  });
}

function sendRawHttp(port, requestText) {
  return sendRawConnect(port, requestText);
}

// ---------- gcoreTest.ts ----------

test('gcoreTest isPrivateOrReservedIp blocks expanded/non-canonical IPv6 SSRF forms and keeps TEST-NET-1 allowed', () => {
  const { isPrivateOrReservedIp } = loadTsModule('src/main/gcoreTest.ts');

  const blocked = [
    '0:0:0:0:0:0:0:0',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    '0:0:0:0:0:0:0:1%eth0',
    '::0',
    '::0.0.0.0',
    '::0.0.0.1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0:0:0:0:0:ffff:7f00:0001',
    '0000:0000:0000:0000:0000:ffff:a9fe:a9fe',
    '::ffff:0:127.0.0.1',
    '0:0:0:0:ffff:0:7f00:1',
    '0:0:0:0:0:0:127.0.0.1',
    '0:0:0:0:0:0:7f00:1',
    '::127.0.0.1',
    '64:ff9b::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b::92.223.84.84',
    '64:ff9b:1::1',
    '100::1',
    '2001:db8::1',
    '2001:0db8:85a3::8a2e:370:7334',
    '2002:7f00:0001::1',
    'fc00::1',
    'fdff::1',
    'fe80::1',
    'febf::1',
    'fec0::1',
    'ff00::1',
    '92.223.84.84%eth0',
    null,
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIp(ip), true, `expected ${String(ip)} to be blocked`);
  }

  const allowed = [
    '192.0.2.1',
    '192.0.2.254',
    '92.223.84.84',
    '1.1.1.1',
    '2606:4700:4700::1111',
    '::ffff:92.223.84.84',
    '::92.223.84.84',
    '2002:5cdf:5454::1',
    '100:1::1',
  ];
  for (const ip of allowed) {
    assert.equal(isPrivateOrReservedIp(ip), false, `expected ${ip} to be allowed`);
  }
});

test('gcoreTest probeGcoreIp destroys TLS socket on error and settles once', async () => {
  let destroyed = false;
  let fakeSocket;
  const { probeGcoreIp } = loadTsModule('src/main/gcoreTest.ts', {
    mocks: {
      'node:tls': {
        connect() {
          fakeSocket = new EventEmitter();
          fakeSocket.destroy = () => {
            destroyed = true;
          };
          fakeSocket.end = () => {};
          process.nextTick(() => fakeSocket.emit('error', new Error('ECONNRESET')));
          return fakeSocket;
        },
        checkServerIdentity: () => undefined,
      },
    },
  });

  const res = await probeGcoreIp('92.223.84.84', 'NL', 'cdn.example.org');
  assert.equal(res.ok, false);
  assert.equal(res.error, 'ECONNRESET');
  assert.equal(destroyed, true, 'TLS socket must be destroyed on error');
});

test('gcoreTest testDirectSubscription prioritizes IPv4, falls back across verified records, rejects premature close, and decodes base64url', async () => {
  const attemptedHosts = [];
  let mode = 'fallback-ok';

  const mod = loadTsModule('src/main/gcoreTest.ts', {
    mocks: {
      'node:dns': {
        promises: {
          lookup: async () => [
            { address: '2606:4700:4700::1111', family: 6 },
            { address: '92.223.84.84', family: 4 },
            { address: '185.158.211.186', family: 4 },
          ],
        },
      },
      'node:https': {
        request(opts, cb) {
          attemptedHosts.push({ host: opts.host, family: opts.family });
          const req = new EventEmitter();
          req.destroyed = false;
          req.setTimeout = () => {};
          req.destroy = () => {
            req.destroyed = true;
          };
          req.end = () => {
            process.nextTick(() => {
              if (mode === 'fallback-ok' && opts.host === '92.223.84.84') {
                const err = new Error('connect ENETUNREACH');
                err.code = 'ENETUNREACH';
                req.emit('error', err);
                return;
              }
              const res = new EventEmitter();
              res.statusCode = mode === 'redirect' ? 302 : 200;
              res.complete = false;
              res.resume = () => {};
              res.destroy = () => {};
              cb(res);
              if (mode === 'premature-close') {
                res.emit('data', Buffer.from('vless://partial'));
                res.emit('close');
              } else if (mode === 'fallback-ok') {
                // Produce base64url containing '-' and '_' characters (no padding)
                const rawPayload = 'vless://11111111-2222-4333-8444-555555555555@92.223.84.84:443?type=ws#node??>>';
                const b64url = Buffer.from(rawPayload, 'utf8')
                  .toString('base64')
                  .replace(/\+/g, '-')
                  .replace(/\//g, '_')
                  .replace(/=+$/, '');
                assert.ok(b64url.includes('-') || b64url.includes('_'), 'fixture should exercise base64url chars');
                res.emit('data', Buffer.from(b64url));
                res.complete = true;
                res.emit('end');
              }
            });
          };
          return req;
        },
      },
    },
  });

  // 1. Prefers IPv4 over IPv6, falls back from dead IPv4 to next verified IPv4, decodes base64url
  const okRes = await mod.testDirectSubscription('cdn.example.org', 'Valid_Path-123456');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.lineCount, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(attemptedHosts)),
    [
      { host: '92.223.84.84', family: 4 },
      { host: '185.158.211.186', family: 4 },
    ]
  );

  // 2. Non-retryable 302 redirect stops immediately without fallback
  attemptedHosts.length = 0;
  mode = 'redirect';
  const redirRes = await mod.testDirectSubscription('cdn.example.org', 'Valid_Path-123456');
  assert.equal(redirRes.ok, false);
  assert.match(redirRes.error, /Перенаправление/);
  assert.equal(attemptedHosts.length, 1, 'redirect must not retry other IPs');

  // 3. Premature res close rejects cleanly instead of hanging
  attemptedHosts.length = 0;
  mode = 'premature-close';
  const closeRes = await mod.testDirectSubscription('cdn.example.org', 'Valid_Path-123456');
  assert.equal(closeRes.ok, false);
  assert.match(closeRes.error, /прервано/);
});

test('gcoreTest testDirectSubscription blocks expanded IPv6 rebinding before any HTTPS request', async () => {
  let requests = 0;
  const mod = loadTsModule('src/main/gcoreTest.ts', {
    mocks: {
      'node:dns': {
        promises: {
          lookup: async () => [
            { address: '92.223.84.84', family: 4 },
            { address: '0:0:0:0:0:ffff:7f00:0001', family: 6 },
          ],
        },
      },
      'node:https': {
        request() {
          requests++;
          throw new Error('must not be called');
        },
      },
    },
  });

  const res = await mod.testDirectSubscription('cdn.example.org', 'Valid_Path-123456');
  assert.equal(res.ok, false);
  assert.match(res.error, /Заблокировано/);
  assert.equal(requests, 0);
});

// ---------- externalBrowser.ts ----------

test('externalBrowser rejects out-of-range/fractional ports, non-HTTP schemes, and normalizes IPv6 CONNECT authority', async () => {
  const seenUpstreamRequests = [];
  const upstream = net.createServer((socket) => {
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('latin1');
      if (!buf.includes('\r\n\r\n')) return;
      seenUpstreamRequests.push(buf.split('\r\n\r\n')[0]);
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    socket.on('error', () => {});
  });
  const upstreamPort = await listenServer(upstream);

  const memFs = createMemoryFs();
  const ext = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });

  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('uncaughtException', onUnhandled);
  process.on('unhandledRejection', onUnhandled);

  try {
    ext.setWizardBrowserProxyUpstream(upstreamPort);
    const routerPort = await ext.ensureWizardBrowserProxy();

    for (const badAuth of [
      'example.com:99999',
      'example.com:443.5',
      'example.com:0',
      'example.com:1e2',
      '[::1]extra',
      '[::1]:99999',
      'not-ipv6:443:80',
    ]) {
      const resp = await sendRawConnect(
        routerPort,
        `CONNECT ${badAuth} HTTP/1.1\r\nHost: ${badAuth}\r\n\r\n`
      );
      assert.ok(resp.startsWith('HTTP/1.1 400 Bad Request'), `expected 400 for ${badAuth}, got: ${resp}`);
    }

    // Non-HTTP absolute URI rejected with 400
    const httpsHttpResp = await sendRawHttp(
      routerPort,
      'GET https://example.com/test HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n'
    );
    assert.ok(httpsHttpResp.startsWith('HTTP/1.1 400'), `expected 400 for https:// proxy request, got: ${httpsHttpResp}`);

    const ftpHttpResp = await sendRawHttp(
      routerPort,
      'GET ftp://example.com/file HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n'
    );
    assert.ok(ftpHttpResp.startsWith('HTTP/1.1 400'), `expected 400 for ftp:// proxy request, got: ${ftpHttpResp}`);

    // IPv6 CONNECT authority normalized as [host]:port (leading zeros stripped)
    await sendRawConnect(
      routerPort,
      'CONNECT [2606:4700:4700::1111]:0443 HTTP/1.1\r\nHost: [2606:4700:4700::1111]:0443\r\n\r\n'
    );
    assert.ok(
      seenUpstreamRequests.some((r) => r.startsWith('CONNECT [2606:4700:4700::1111]:443 HTTP/1.1')),
      `expected normalized IPv6 CONNECT authority, got: ${JSON.stringify(seenUpstreamRequests)}`
    );

    // 127.0.0.2 bypasses upstream (goes direct). On macOS lo0 only binds 127.0.0.1 by default
    // (127.0.0.2 raises EADDRNOTAVAIL), so handle EADDRNOTAVAIL cleanly without hanging.
    const loopbackSrv = net.createServer((sock) => {
      sock.once('data', () => sock.end('LOOPBACK_OK'));
    });
    const loopbackBind = await new Promise((resolve, reject) => {
      const onErr = (err) => {
        if (err && err.code === 'EADDRNOTAVAIL') resolve({ host: null, port: null });
        else reject(err);
      };
      loopbackSrv.once('error', onErr);
      loopbackSrv.listen(0, '127.0.0.2', () => {
        loopbackSrv.off('error', onErr);
        resolve({ host: '127.0.0.2', port: loopbackSrv.address().port });
      });
    });
    try {
      const prevCount = seenUpstreamRequests.length;
      if (loopbackBind.host) {
        const loopbackResp = await sendRawConnect(
          routerPort,
          `CONNECT 127.0.0.2:${loopbackBind.port} HTTP/1.1\r\nHost: 127.0.0.2:${loopbackBind.port}\r\n\r\nPING`
        );
        assert.ok(loopbackResp.includes('200 Connection Established'));
        assert.ok(loopbackResp.includes('LOOPBACK_OK'));
        assert.equal(seenUpstreamRequests.length, prevCount, '127.0.0.2 must bypass upstream proxy');
      } else {
        // Verify 127.0.0.2 still bypasses upstream (fails direct instead of hitting upstream)
        await sendRawConnect(
          routerPort,
          'CONNECT 127.0.0.2:1 HTTP/1.1\r\nHost: 127.0.0.2:1\r\n\r\n'
        );
        assert.equal(seenUpstreamRequests.length, prevCount, '127.0.0.2 must bypass upstream proxy on macOS');
        // Also verify full direct loopback tunnel on 127.0.0.1
        const v4Port = await new Promise((resolve, reject) => {
          loopbackSrv.once('error', reject);
          loopbackSrv.listen(0, '127.0.0.1', () => resolve(loopbackSrv.address().port));
        });
        const v4Resp = await sendRawConnect(
          routerPort,
          `CONNECT 127.0.0.1:${v4Port} HTTP/1.1\r\nHost: 127.0.0.1:${v4Port}\r\n\r\nPING`
        );
        assert.ok(v4Resp.includes('200 Connection Established'));
        assert.ok(v4Resp.includes('LOOPBACK_OK'));
        assert.equal(seenUpstreamRequests.length, prevCount, '127.0.0.1 must bypass upstream proxy');
      }
    } finally {
      if (loopbackSrv.listening) await closeServer(loopbackSrv);
    }

    assert.equal(unhandled.length, 0);
  } finally {
    process.off('uncaughtException', onUnhandled);
    process.off('unhandledRejection', onUnhandled);
    ext.stopWizardBrowserProxy();
    await closeServer(upstream);
  }
});

test('externalBrowser handles synchronous net.connect/http.request exceptions and invalid upstream port safely', async () => {
  const memFs = createMemoryFs();
  const ext = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      'node:net': {
        ...net,
        connect() {
          throw new RangeError('ERR_SOCKET_BAD_PORT');
        },
      },
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });

  try {
    ext.setWizardBrowserProxyUpstream(99999); // sanitized to null
    const routerPort = await ext.ensureWizardBrowserProxy();
    const resp = await sendRawConnect(
      routerPort,
      'CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\n'
    );
    assert.ok(resp.startsWith('HTTP/1.1 400 Bad Request'), `expected 400 on RangeError, got: ${resp}`);
  } finally {
    ext.stopWizardBrowserProxy();
  }

  // Verify synchronous http.request throw returns 502 instead of crashing
  const extHttp = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:fs': memFs.fsMock,
      'node:http': {
        ...http,
        request() {
          throw new Error('sync http.request failure');
        },
      },
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });
  try {
    const routerPort = await extHttp.ensureWizardBrowserProxy();
    const resp = await sendRawHttp(
      routerPort,
      'GET http://example.org/hello HTTP/1.1\r\nHost: example.org\r\nConnection: close\r\n\r\n'
    );
    assert.ok(resp.startsWith('HTTP/1.1 502'), `expected 502 on sync http.request throw, got: ${resp}`);
  } finally {
    extHttp.stopWizardBrowserProxy();
  }
});

test('externalBrowser stopWizardBrowserProxy cancels pending ensureWizardBrowserProxy without leaking server', async () => {
  let closeCalled = false;
  let capturedListenCb = null;
  const fakeServer = new EventEmitter();
  fakeServer.listen = (_port, _host, cb) => {
    capturedListenCb = cb;
  };
  fakeServer.address = () => ({ port: 54321 });
  fakeServer.closeAllConnections = () => {};
  fakeServer.close = () => {
    closeCalled = true;
  };

  let callCount = 0;
  const realServer = http.createServer();
  const ext = loadTsModule('src/main/externalBrowser.ts', {
    mocks: {
      'node:http': {
        ...http,
        createServer: (...args) => {
          callCount++;
          if (callCount === 1) return fakeServer;
          return http.createServer(...args);
        },
      },
      'node:fs': createMemoryFs().fsMock,
      './store': { getUserDataDir: () => '.' },
      electron: { app: { getPath: () => '.' }, shell: { openExternal: async () => {} } },
    },
  });

  const p1 = ext.ensureWizardBrowserProxy();
  ext.stopWizardBrowserProxy();
  await assert.rejects(p1, /остановлен/);
  assert.equal(closeCalled, true, 'pending server must be closed by stopWizardBrowserProxy');

  // Late listen callback must not re-register the cancelled server
  capturedListenCb?.();

  // Subsequent start creates a fresh working server
  const p2 = ext.ensureWizardBrowserProxy();
  const port2 = await p2;
  assert.ok(port2 > 0 && port2 !== 54321);
  ext.stopWizardBrowserProxy();
  realServer.close();
});

test('externalBrowser openInWizardBrowser catches spawn error events cleanly', async () => {
  const memFs = createMemoryFs();
  memFs.files.set('/usr/bin/google-chrome', 'stub');
  const logs = [];

  const ext = loadTsModule('src/main/externalBrowser.ts', {
    platform: 'linux',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': {
        spawn() {
          const child = new EventEmitter();
          child.unref = () => {};
          process.nextTick(() => child.emit('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })));
          return child;
        },
      },
      './store': { getUserDataDir: () => '/tmp/vpnb-test' },
      electron: { app: { getPath: () => '/tmp/vpnb-test' }, shell: { openExternal: async () => {} } },
    },
  });

  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('uncaughtException', onUnhandled);
  try {
    const res = await ext.openInWizardBrowser('https://example.org', null, (msg, level) =>
      logs.push({ msg, level })
    );
    assert.equal(res.ok, false);
    assert.equal(res.browserName, 'Google Chrome');
    assert.match(res.error, /EACCES/);
    assert.ok(logs.some((l) => l.level === 'error' && l.msg.includes('EACCES')));
    assert.equal(unhandled.length, 0);
  } finally {
    process.off('uncaughtException', onUnhandled);
    ext.stopWizardBrowserProxy();
  }
});

// ---------- singbox.ts ----------

test('singbox trims node IPs, filters blank entries, and has no dead configPath', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/main/singbox.ts'), 'utf8');
  assert.equal(src.includes('configPath'), false, 'dead configPath field should be removed');

  const sb = loadTsModule('src/main/singbox.ts', {
    mocks: {
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  const state = {
    gcoreDomain: 'cdn.example.org',
    vlUUID: '00000000-0000-0000-0000-000000000001',
    nodes: [
      ['  92.223.84.84  ', 'NL'],
      ['   ', 'Blank'],
      ['', 'Empty'],
      ['bad ip', 'Spaces'],
      ['\t185.158.211.186\n', 'PL'],
    ],
    tgProxyUser: 'u',
    tgProxyPass: 'p',
  };

  const personal = sb.buildPersonalSingboxConfig(10809, state);
  const personalVless = personal.outbounds.filter((o) => o.type === 'vless');
  assert.deepEqual(
    JSON.parse(JSON.stringify(personalVless.map((o) => o.server))),
    ['92.223.84.84', '185.158.211.186']
  );

  const tg = sb.buildTelegramSocksConfig(10808, state, true);
  const tgVless = tg.outbounds.filter((o) => o.type === 'vless');
  assert.deepEqual(
    JSON.parse(JSON.stringify(tgVless.map((o) => o.server))),
    ['92.223.84.84', '185.158.211.186']
  );

  assert.throws(
    () => sb.buildPersonalSingboxConfig(10809, { ...state, nodes: [['   ', 'Blank']] }),
    /Список Gcore IP пуст/
  );
  assert.throws(
    () => sb.buildTelegramSocksConfig(10808, { ...state, tgProxyUser: '   ', tgProxyPass: 'p' }, true),
    /обязательны логин и пароль/
  );
});

test('singbox does not emit onUnexpectedExit when crashing during waitForListener and includes lastStderr', async () => {
  const memFs = createMemoryFs();
  memFs.files.set(path.join('resources', 'bin', 'win-x64', 'sing-box.exe'), 'stub');
  const closedPort = await getUnusedPort();
  const unexpectedCalls = [];

  const sb = loadTsModule('src/main/singbox.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': {
        spawn() {
          const child = new EventEmitter();
          child.stdin = Object.assign(new EventEmitter(), { write() {}, end() {} });
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.killed = false;
          child.exitCode = null;
          child.signalCode = null;
          child.kill = () => {
            child.killed = true;
            if (child.exitCode === null) {
              child.exitCode = 1;
              process.nextTick(() => child.emit('exit', 1, null));
            }
          };
          // Crash AFTER the 650ms initial timer, while waitForListener() is active
          setTimeout(() => {
            child.stderr.emit('data', Buffer.from('FATAL listen tcp 127.0.0.1: address already in use'));
            child.exitCode = 1;
            child.emit('exit', 1, null);
          }, 720);
          return child;
        },
      },
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  const mgr = new sb.SingboxManager(() => {}, (name, code) => unexpectedCalls.push({ name, code }));
  await assert.rejects(
    mgr.personal.start({ inbounds: [{ listen: '127.0.0.1' }] }, closedPort),
    /address already in use/
  );
  assert.equal(unexpectedCalls.length, 0, 'must not trigger onUnexpectedExit before waitForListener succeeds');
});

test('singbox start/stop race kills stale child and does not retry after cancellation', async () => {
  const memFs = createMemoryFs();
  memFs.files.set(path.join('resources', 'bin', 'win-x64', 'sing-box.exe'), 'stub');
  const listener = net.createServer((s) => s.end());
  const listenPort = await listenServer(listener);
  const spawnedChildren = [];

  const sb = loadTsModule('src/main/singbox.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:child_process': {
        spawn() {
          const child = new EventEmitter();
          child.stdin = Object.assign(new EventEmitter(), { write() {}, end() {} });
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.killed = false;
          child.exitCode = null;
          child.signalCode = null;
          child.kill = () => {
            child.killed = true;
            child.exitCode = 0;
            process.nextTick(() => child.emit('exit', 0, null));
          };
          spawnedChildren.push(child);
          return child;
        },
      },
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  const unexpectedCalls = [];
  const mgr = new sb.SingboxManager(() => {}, (name) => unexpectedCalls.push(name));
  const state = {
    gcoreDomain: 'cdn.example.org',
    vlUUID: '00000000-0000-0000-0000-000000000001',
    nodes: [['192.0.2.1', 'NL']],
    tgProxyUser: 'u',
    tgProxyPass: 'p',
  };

  try {
    const startPromise = mgr.startPersonal(state, listenPort);
    await new Promise((r) => setTimeout(r, 50));
    await mgr.stopPersonal();

    await assert.rejects(startPromise, /отменён/);
    assert.equal(spawnedChildren.length, 1, 'cancelled startPersonal must not retry on attempt 2');
    assert.equal(spawnedChildren[0].killed, true, 'stale child must be killed');
    assert.equal(mgr.personal.isRunning, false);
    assert.equal(unexpectedCalls.length, 0);
  } finally {
    await closeServer(listener);
  }
});

test('singbox startPersonal falls back to getFreePort on second attempt when preferredPort fails', async () => {
  const memFs = createMemoryFs();
  memFs.files.set(path.join('resources', 'bin', 'win-x64', 'sing-box.exe'), 'stub');
  const listener = net.createServer((s) => s.end());
  const freePort = await listenServer(listener);
  const triedPorts = [];
  let attempt = 0;

  const sb = loadTsModule('src/main/singbox.ts', {
    platform: 'win32',
    mocks: {
      'node:fs': memFs.fsMock,
      'node:net': {
        ...net,
        createServer: (...args) => {
          const srv = net.createServer(...args);
          const origAddress = srv.address.bind(srv);
          srv.address = () => {
            const addr = origAddress();
            return addr ? { ...addr, port: freePort } : null;
          };
          return srv;
        },
      },
      'node:child_process': {
        spawn() {
          attempt++;
          const child = new EventEmitter();
          child.stdin = Object.assign(new EventEmitter(), {
            write(chunk) {
              const parsed = JSON.parse(String(chunk));
              triedPorts.push(parsed.inbounds[0].listen_port);
            },
            end() {},
          });
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.killed = false;
          child.exitCode = null;
          child.signalCode = null;
          child.kill = () => {
            child.killed = true;
            child.exitCode = 0;
            process.nextTick(() => child.emit('exit', 0, null));
          };
          if (attempt === 1) {
            process.nextTick(() => {
              child.exitCode = 1;
              child.emit('exit', 1, null);
            });
          }
          return child;
        },
      },
      electron: { app: { isPackaged: false, getPath: () => '.', getAppPath: () => '.' } },
      './bootstrap.generated': { BOOTSTRAP_CONFIG: { enabled: false } },
    },
  });

  const mgr = new sb.SingboxManager(() => {});
  const state = {
    gcoreDomain: 'cdn.example.org',
    vlUUID: '00000000-0000-0000-0000-000000000001',
    nodes: [['192.0.2.1', 'NL']],
  };

  try {
    const preferred = 19991;
    const usedPort = await mgr.startPersonal(state, preferred);
    assert.equal(usedPort, freePort);
    assert.deepEqual(triedPorts, [preferred, freePort]);
    await mgr.stopPersonal();
  } finally {
    await closeServer(listener);
  }
});

// ---------- gcoreApi.ts ----------

test('gcoreApi handles case-insensitive .gcorecdn.com, distinguishes 403 causes, enforces 5MB limit, and rejects premature res close', async () => {
  let mockStatus = 200;
  let mockBody = '[]';
  let mockPrematureClose = false;
  let capturedPatchPath = null;

  const mod = loadTsModule('src/main/gcoreApi.ts', {
    mocks: {
      'node:https': {
        request(opts, cb) {
          if (opts.method === 'PATCH') capturedPatchPath = opts.path;
          const req = new EventEmitter();
          req.destroyed = false;
          req.setTimeout = () => {};
          req.write = () => {};
          req.destroy = () => {
            req.destroyed = true;
          };
          req.end = () => {
            process.nextTick(() => {
              const res = new EventEmitter();
              res.statusCode = mockStatus;
              res.complete = false;
              res.destroy = () => {};
              cb(res);
              if (mockPrematureClose) {
                res.emit('data', Buffer.from('{"partial":'));
                res.emit('close');
              } else {
                res.emit('data', Buffer.from(mockBody));
                res.complete = true;
                res.emit('end');
              }
            });
          };
          return req;
        },
      },
    },
  });

  // 1. Case-insensitive .gcorecdn.com match
  mockStatus = 200;
  mockBody = JSON.stringify([
    {
      id: 42,
      cname: 'VPN-ABC.GCORECDN.COM',
      options: { hostHeader: { value: 'Origin.Example.Org' } },
    },
  ]);
  const found = await mod.autoSetupGcoreCdn('tok', 'origin.example.org', null);
  assert.equal(found.ok, true);
  assert.equal(found.gcoreDomain, 'VPN-ABC.GCORECDN.COM');
  assert.equal(capturedPatchPath, '/cdn/resources/42');

  // 2. 403 with "not activated" mentions CDN activation
  mockStatus = 403;
  mockBody = JSON.stringify({ message: 'CDN service is not activated for this client' });
  const notActivated = await mod.autoSetupGcoreCdn('tok', 'origin.example.org', null);
  assert.equal(notActivated.ok, false);
  assert.match(notActivated.error, /ещё не активирован/);

  // 3. 403 without activation keywords mentions BOTH activation and API token permissions
  mockStatus = 403;
  mockBody = JSON.stringify({ message: 'Forbidden' });
  const forbidden = await mod.autoSetupGcoreCdn('tok', 'origin.example.org', null);
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.error, /активирован/);
  assert.match(forbidden.error, /права/);

  // 4. Token with CRLF rejected before header injection
  const badToken = await mod.autoSetupGcoreCdn('tok\r\nX-Injected: 1', 'origin.example.org', null);
  assert.equal(badToken.ok, false);
  assert.match(badToken.error, /недопустимые символы/);

  // 5. Response > 5 MB rejected
  mockStatus = 200;
  mockBody = 'x'.repeat(5 * 1024 * 1024 + 10);
  const oversized = await mod.autoSetupGcoreCdn('tok', 'origin.example.org', null);
  assert.equal(oversized.ok, false);
  assert.match(oversized.error, /5 МБ/);

  // 6. Premature res close rejected
  mockBody = '';
  mockPrematureClose = true;
  const aborted = await mod.autoSetupGcoreCdn('tok', 'origin.example.org', null);
  assert.equal(aborted.ok, false);
  assert.match(aborted.error, /прервано/);
});
