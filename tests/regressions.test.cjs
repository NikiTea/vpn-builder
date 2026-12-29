const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

// Each scenario has a separate in-memory userData directory and no real Electron or OS calls.
function fixture(platform = 'win32', execFile) {
  const files = new Map();
  const modules = {
    'node:fs': {
      existsSync: file => files.has(file),
      readFileSync: file => files.get(file),
      writeFileSync: (file, value) => files.set(file, value),
      mkdirSync() {},
      renameSync(from, to) {
        files.set(to, files.get(from));
        files.delete(from);
      },
      unlinkSync: file => files.delete(file),
      statSync: file => ({ size: Buffer.byteLength(files.get(file)) }),
      copyFileSync: (from, to) => files.set(to, files.get(from)),
    },
    'node:path': path,
    'node:crypto': require('node:crypto'),
    'node:child_process': { execFile },
    'node:util': { promisify: fn => fn },
    electron: { app: { getPath: () => '.', getAppPath: () => '.' } },
  };
  function load(name, mocks = {}) {
    const source = fs.readFileSync(path.join(__dirname, '../src/main', name + '.ts'), 'utf8');
    const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
    const module = { exports: {} };
    vm.runInNewContext(code, {
      module,
      Buffer, URL, URLSearchParams,
      process: { platform, env: {} },
      require(id) {
        if (id in mocks) return mocks[id];
        if (id in modules) return modules[id];
        if (id === './guestWorker') return load('guestWorker');
        if (id === './cryptoBackup') return load('cryptoBackup');
        throw new Error('Missing mock for ' + id);
      },
    });
    return module.exports;
  }
  return { files, load };
}

function windows(server) {
  const registry = { ProxyEnable: server ? '1' : '0' };
  if (server) registry.ProxyServer = server;
  let fail = false;
  const { files, load } = fixture('win32', async (command, args) => {
    if (command === 'powershell') return;
    assert.equal(command, 'reg');
    if (args[0] === 'query') {
      return { stdout: '    ProxyEnable    REG_DWORD    0x' + registry.ProxyEnable + '\r\n' +
        (registry.ProxyServer ? '    ProxyServer    REG_SZ    ' + registry.ProxyServer : '') };
    }
    if (fail) throw new Error('registry write failed');
    if (args[0] === 'delete') delete registry[args[3]];
    else registry[args[3]] = args[7];
  });
  const { SystemProxyManager } = load('systemProxy');
  return { files, registry, manager: () => new SystemProxyManager(), setFailure: value => { fail = value; } };
}

test('Windows restores a missing proxy address after normal shutdown', async () => {
  const win = windows();
  const proxy = win.manager();
  await proxy.enable(12345);
  assert.equal(win.registry.ProxyServer, '127.0.0.1:12345');
  await proxy.disable();
  assert.deepEqual(win.registry, { ProxyEnable: '0' });
  assert.equal(win.files.size, 0);
});

test('a stop requested during setup waits for the pending Windows changes', async () => {
  const win = windows();
  const proxy = win.manager();
  await Promise.all([proxy.enable(12345), proxy.disable()]);
  assert.equal(proxy.enabled, false);
  assert.deepEqual(win.registry, { ProxyEnable: '0' });
  assert.equal(win.files.size, 0);
});

test('Windows can retry a failed restore across multiple restarts', async () => {
  const win = windows('original.example:8000');
  const proxy = win.manager();
  await proxy.enable(12345);
  const marker = win.files.get('sysproxy-backup.json');
  assert.ok(marker);
  win.setFailure(true);
  await assert.rejects(proxy.disable(), /registry write failed/);
  await assert.rejects(win.manager().recoverIfDirty(), /registry write failed/);
  assert.equal(win.files.get('sysproxy-backup.json'), marker);
  win.setFailure(false);
  assert.equal(await win.manager().recoverIfDirty(), true);
  assert.deepEqual(win.registry, { ProxyEnable: '1', ProxyServer: 'original.example:8000' });
  assert.equal(win.files.size, 0);
});

for (const mode of ['failure', 'ignored', 'success']) {
  test('macOS checks proxy changes and rolls back partial changes: ' + mode, async () => {
    const active = new Set();
    const { load, files } = fixture('darwin', async (_, [flag, service, value]) => {
      if (flag === '-listallnetworkservices') return { stdout: 'Wi-Fi\n' };
      assert.equal(service, 'Wi-Fi');
      const kind = flag.slice(4).replace(/state$/, '');
      if (flag.startsWith('-get')) {
        return { stdout: active.has(kind)
          ? 'Enabled: Yes\nServer: 127.0.0.1\nPort: 12345'
          : 'Enabled: No\nServer: \nPort: 0' };
      }
      if (value === 'off') active.delete(kind);
      else if (kind === 'securewebproxy' && mode === 'failure') throw new Error('denied');
      else if (kind !== 'securewebproxy' || mode !== 'ignored') active.add(kind);
    });
    const proxy = new (load('systemProxy').SystemProxyManager)();
    if (mode === 'success') {
      await proxy.enable(12345);
      assert.equal(active.size, 3);
      assert.equal(proxy.enabled, true);
      await proxy.disable();
    } else {
      await assert.rejects(proxy.enable(12345), /denied|macOS/);
    }
    assert.equal(proxy.enabled, false);
    assert.equal(active.size, 0);
    assert.equal(files.size, 0);
  });
}

test('an intentionally empty node list survives a restart', async () => {
  const { load } = fixture();
  const store = load('store');
  assert.ok((await store.loadState()).nodes.length);
  await store.updateState({ nodes: [] });
  assert.equal((await load('store').loadState()).nodes.length, 0);
});

test('deploy commits domains only on success and preserves concurrent node edits', async () => {
  const { files, load } = fixture();
  const store = load('store');
  files.set(path.join('resources', 'raw-worker.js'), 'export{Bo as default};');
  let fail = true;
  let lastWorkerSource = '';
  const cloudflare = {
    readOAuthToken: () => '',
    unwrapCf: value => value,
    buildMultipartFormData(parts) {
      const workerPart = parts.find(p => p.name === '_worker.js');
      const payload = Buffer.isBuffer(workerPart?.value) ? workerPart.value : Buffer.from(String(workerPart?.value || ''), 'utf8');
      return { contentType: 'multipart/form-data; boundary=test', payload };
    },
    async cfRequest(_, url, opts) {
      if (url === '/accounts') return [{ id: 'test' }];
      if (url === '/user') return { ok: true, data: { success: true, result: { email: 'demo@example.org' } } };
      if (url.includes('/storage/kv/')) return [{ id: 'test', title: (await store.loadState()).projectName + '-kv' }];
      if (url.endsWith('/deployments')) {
        lastWorkerSource = Buffer.isBuffer(opts?.rawBody) ? opts.rawBody.toString('utf8') : '';
        if (fail) throw new Error('publish failed');
        return { id: 'dep-1', latest_stage: { name: 'deploy', status: 'success' } };
      }
      if (url.includes('/pages/projects')) {
        await store.updateState({ nodes: [['192.0.2.1', 'edited']] });
        return { subdomain: 'project.example.org' };
      }
      throw new Error(url);
    },
  };
  const { deployBpbPages } = load('deploy', { './store': store, './cloudflare': cloudflare });
  const deploy = domain => deployBpbPages(null, () => {}, domain);
  await assert.rejects(deploy('first.example.org'), /publish failed/);
  assert.equal((await store.loadState()).mainDomain, undefined);
  assert.equal((await store.loadState()).gcoreDomain, undefined);
  assert.equal((await store.loadState()).nodes[0][1], 'edited');
  fail = false;
  const saved = await deploy('second.example.org');
  assert.equal(saved.mainDomain, 'project.example.org');
  assert.equal(saved.gcoreDomain, 'second.example.org');
  assert.ok(lastWorkerSource.includes('second.example.org'));
  fail = true;
  await assert.rejects(deploy('third.example.org'), /publish failed/);
  assert.equal((await store.loadState()).gcoreDomain, 'second.example.org');
});


test('safeStorage migration keeps UUID and encrypts the stored state', async () => {
  const { load, files } = fixture();
  const before = await load('store').loadState();
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from(text).map(b => b ^ 0x4a),
    decryptString: bytes => Buffer.from(bytes).map(b => b ^ 0x4a).toString(),
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async text => Buffer.from(text).map(b => b ^ 0x4a),
    decryptStringAsync: async bytes => ({ result: Buffer.from(bytes).map(b => b ^ 0x4a).toString(), shouldReEncrypt: false }),
  };
  const store = load('store', { electron: { app: { getPath: () => '.' }, safeStorage } });
  assert.equal((await store.loadState()).vlUUID, before.vlUUID);
  assert.equal(JSON.parse(files.get('state.json')).encrypted, true);
  assert.ok(!files.get('state.json').includes(before.vlUUID));
  const saved = files.get('state.json');
  await assert.rejects(() => load('store').loadState(), /расшифровать/);
  assert.equal(files.get('state.json'), saved);
  files.set('copy.vpnbackup', saved);
  await store.updateState({ autoReconnect: false });
  assert.equal((await store.restoreStateBackup('copy.vpnbackup')).vlUUID, before.vlUUID);
  assert.equal((await store.loadState()).autoReconnect, true);
});

test('Linux basic_text backend does not pretend to encrypt data', async () => {
  const { load, files } = fixture('linux');
  const safeStorage = {
    isEncryptionAvailable: () => true,
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: () => { throw new Error('unexpected'); },
    encryptStringAsync: async () => { throw new Error('unexpected'); },
  };
  const store = load('store', { electron: { app: { getPath: () => '.' }, safeStorage } });
  assert.equal(await store.canEncryptState(), false);
  assert.ok((await store.loadState()).vlUUID);
  assert.equal(JSON.parse(files.get('state.json')).encrypted, undefined);
});

test('asset checksum rejects changed bytes and missing digest', async () => {
  const { sha256, verifyAsset } = await import('../scripts/asset-integrity.mjs');
  const data = Buffer.from('asset');
  verifyAsset(data, 'sha256:' + sha256(data), 'test');
  assert.throws(() => verifyAsset(Buffer.from('other'), sha256(data), 'test'), /mismatch/);
  assert.throws(() => verifyAsset(data, undefined, 'test'), /Missing/);
});


test('new VPN preserves legacy state, uses separate keys and auth directory, and survives restart', async () => {
  const { load, files } = fixture();
  const store = load('store');
  const old = await store.updateState({ accId: 'old-account', accEmail: 'old@example.org', mainDomain: 'old.pages.dev', gcoreDomain: 'old.gcorecdn.com' });
  const oldAuth = store.getCfAuthDir();
  const id = await store.createProfile();
  const fresh = await store.loadState();
  assert.notEqual(fresh.vlUUID, old.vlUUID);
  assert.notEqual(fresh.securePath, old.securePath);
  assert.equal(fresh.accId, undefined);
  assert.equal(fresh.gcoreDomain, undefined);
  assert.notEqual(store.getCfAuthDir(), oldAuth);
  assert.equal(store.getActiveProfileId(), id);
  await store.updateState({ accId: 'new-account', accEmail: 'new@example.org', gcoreDomain: 'new.gcorecdn.com' });
  const restarted = load('store');
  assert.equal(restarted.getActiveProfileId(), id);
  assert.equal((await restarted.loadState()).accId, 'new-account');
  await restarted.activateProfile('default');
  assert.equal((await restarted.loadState()).vlUUID, old.vlUUID);
  assert.equal((await restarted.loadState()).gcoreDomain, old.gcoreDomain);
  assert.equal(restarted.getCfAuthDir(), oldAuth);
  assert.equal((await restarted.listProfiles()).length, 2);
  await assert.rejects(() => restarted.activateProfile('../escape'), /не найден/);
  assert.throws(() => restarted.getStatePath('../escape'), /Недопустимый/);
  const snapshot = files.get('profiles.json');
  files.delete(restarted.getStatePath(id));
  await assert.rejects(() => restarted.activateProfile(id), /не найдена/);
  assert.equal(files.get('profiles.json'), snapshot);
  assert.equal(restarted.getActiveProfileId(), 'default');
});

test('broken profile index is not silently reset', async () => {
  const { load, files } = fixture();
  const store = load('store');
  await store.loadState();
  files.set('profiles.json', JSON.stringify({ activeId: '../escape', ids: ['default', '../escape'] }));
  await assert.rejects(() => store.loadState(), /Повреждён/);
  assert.ok(files.get('profiles.json').includes('../escape'));
});

test('deploy refuses OAuth account mismatch instead of selecting another account', async () => {
  const { load } = fixture();
  const store = load('store');
  await store.updateState({ accId: 'expected' });
  const { ensureAccountInfo } = load('deploy', { './store': store, './cloudflare': {
    readOAuthToken: () => 'token', cfRequest: async () => ({}), unwrapCf: () => [{ id: 'wrong', name: 'Wrong' }]
  } });
  await assert.rejects(ensureAccountInfo(null, () => {}), /не имеет доступа/);
  assert.equal((await store.loadState()).accId, 'expected');
});
