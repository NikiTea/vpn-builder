const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./_loadTsModule.cjs');

function setup() {
  const account = 'test', project = 'demo', kvId = 'a'.repeat(32);
  const state = { projectName: project, mainDomain: 'demo.pages.dev', gcoreDomain: 'vpn-abc.gcorecdn.com', accId: account, kvNamespaceId: kvId };
  const receipts = {
    pages: { account, project, id: 'unique' },
    kv: { account, id: kvId, title: 'demo-kv' },
    cdn: { id: 8, group: 2, cname: state.gcoreDomain, origin: state.mainDomain },
  };
  const ctx = { cachedLocale: 'en', pendingCalls: 1, singbox: { bootstrap: { port: null }, personal: {} } };
  const flags = { accept: true, shared: false, replaced: false, failKV: false, gone: false };
  const removed = [];
  const { cleanupProfile } = loadTsModule('src/main/cleanupProfile.ts', { mocks: {
    electron: { dialog: { showMessageBox: async () => ({ response: flags.accept ? 1 : 0 }) } },
    './store': {
      createdResources: () => receipts, loadState: async () => state, getActiveProfileId: () => 'current',
      assertExclusiveResources: async () => { if (flags.shared) throw Error(); },
      recordResources: patch => Object.assign(receipts, patch),
    },
    './deploy': { ensureAccountInfo: async () => ({ accId: account, token: 'test' }) },
    './gcoreApi': { gcoreApi: async (_, method, path) => {
      if (method === 'DELETE') removed.push(path);
      return { ok: true, data: path.includes('origin_groups') ? { id: 2, name: 'vpn-origin-abc' } :
        [{ id: 8, originGroup: 2, cname: state.gcoreDomain }] };
    } },
    './cloudflare': {
      unwrapCf: r => r.data.result,
      cfRequest: async (_, url, opts) => {
        const pages = url.endsWith('/pages/projects/demo');
        if (opts.method === 'DELETE') {
          if (!pages && flags.failKV) return { ok: false };
          if (pages) flags.gone = true;
          removed.push(pages ? 'project' : 'kv');
          return { ok: true, data: { success: true } };
        }
        if (pages && flags.gone) return { ok: false, status: 404 };
        return { data: { result: pages ? { id: flags.replaced ? 'new' : 'unique', name: project,
          deployment_configs: { production: { kv_namespaces: { kv: { namespace_id: kvId } } } } } :
          { id: kvId, title: 'demo-kv' } } };
      },
    },
  } });
  return { flags, receipts, removed, ctx, run: (name, id = 'current') => cleanupProfile(ctx, id, name, 'test') };
}

test('preview never deletes and unknown resources are protected', async () => {
  const f = setup();
  assert.equal((await f.run()).items.length, 4);
  for (const k of Object.keys(f.receipts)) delete f.receipts[k];
  assert.equal((await f.run('demo')).ok, false);
  assert.deepEqual(f.removed, []);
});

test('wrong profile, wrong name, shared resources, replaced project, cancel or running VPN stop before deletion', async () => {
  const f = setup();
  assert.equal((await f.run('demo', 'another')).ok, false);
  assert.equal((await f.run('wrong')).ok, false);
  for (const key of ['shared', 'replaced', 'accept']) {
    f.flags[key] = !f.flags[key];
    assert.equal((await f.run('demo')).ok, false);
    f.flags[key] = !f.flags[key];
  }
  f.ctx.singbox.personal.isRunning = true;
  assert.equal((await f.run('demo')).ok, false);
  assert.deepEqual(f.removed, []);
});

test('partial failure retains the namespace receipt and retry only targets the remaining namespace', async () => {
  const f = setup();
  f.flags.failKV = true;
  assert.equal((await f.run('demo')).ok, false);
  assert.deepEqual(f.removed, ['/cdn/resources/8', '/cdn/origin_groups/2', 'project']);
  assert.equal(f.receipts.kv.detached, true);
  assert.equal(f.ctx.deploying, false);
  f.flags.failKV = false;
  assert.equal((await f.run('demo')).completed, true);
  assert.deepEqual(f.removed, ['/cdn/resources/8', '/cdn/origin_groups/2', 'project', 'kv']);
});
