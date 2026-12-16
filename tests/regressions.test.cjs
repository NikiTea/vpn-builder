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
      process: { platform, env: {} },
      require(id) {
        if (id in mocks) return mocks[id];
        if (id in modules) return modules[id];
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

test('an intentionally empty node list survives a restart', () => {
  const { load } = fixture();
  const store = load('store');
  assert.ok(store.loadState().nodes.length);
  store.updateState({ nodes: [] });
  assert.equal(load('store').loadState().nodes.length, 0);
});

test('deploy commits domains only on success and preserves concurrent node edits', async () => {
  const { files, load } = fixture();
  const store = load('store');
  files.set(path.join('resources', 'raw-worker.js'), 'export{Bo as default};');
  let fail = true;
  const cloudflare = {
    readOAuthToken: () => '',
    unwrapCf: value => value,
    async cfRequest(_, url) {
      if (url === '/accounts') return [{ id: 'test' }];
      if (url === '/user') return { ok: true, data: { success: true, result: { email: 'demo@example.org' } } };
      if (url.includes('/storage/kv/')) return [{ id: 'test', title: store.loadState().projectName + '-kv' }];
      if (url.includes('/pages/projects')) {
        store.updateState({ nodes: [['192.0.2.1', 'edited']] });
        return { subdomain: 'project.example.org' };
      }
      throw new Error(url);
    },
    async runWranglerCommand() {
      if (fail) throw new Error('publish failed');
    },
  };
  const { deployBpbPages } = load('deploy', { './store': store, './cloudflare': cloudflare });
  const deploy = domain => deployBpbPages(null, () => {}, domain);
  await assert.rejects(deploy('first.example.org'), /publish failed/);
  assert.equal(store.loadState().mainDomain, undefined);
  assert.equal(store.loadState().gcoreDomain, undefined);
  assert.equal(store.loadState().nodes[0][1], 'edited');
  fail = false;
  const saved = await deploy('second.example.org');
  assert.equal(saved.mainDomain, 'project.example.org');
  assert.equal(saved.gcoreDomain, 'second.example.org');
  assert.ok(files.get(path.join('deploy-build', 'dist', '_worker.js')).includes('second.example.org'));
  fail = true;
  await assert.rejects(deploy('third.example.org'), /publish failed/);
  assert.equal(store.loadState().gcoreDomain, 'second.example.org');
});
