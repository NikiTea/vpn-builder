const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadTsModule } = require('./_loadTsModule.cjs');

// ---------------------------------------------------------------------------
// 1.5.3 audit fixes: portable backup nameServers validation, corrupt receipts
// recovery, shared-profile error message, exclusive-resource checks.
// ---------------------------------------------------------------------------

function createTempUserData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpn-builder-153-'));
  return dir;
}

function loadStore(userDataDir) {
  return loadTsModule('src/main/store.ts', {
    mocks: {
      electron: {
        app: { getPath: () => userDataDir, getAppPath: () => userDataDir },
        safeStorage: {
          isAsyncEncryptionAvailable: async () => false,
          encryptStringAsync: async (s) => Buffer.from(s, 'utf8'),
          decryptStringAsync: async (b) => ({ result: b.toString('utf8') }),
        },
      },
    },
  });
}

test('normalizeNameServers accepts valid entries and rejects malformed ones', () => {
  const store = loadTsModule('src/main/store.ts', {
    mocks: { electron: { app: { getPath: () => '.', getAppPath: () => '.' } } },
  });
  // Valid: trimmed, deduped
  assert.equal(JSON.stringify(store.normalizeNameServers([' dns1.example ', 'dns1.example', '9.9.9.9'])), JSON.stringify(['dns1.example', '9.9.9.9']));
  // Rejections
  assert.equal(store.normalizeNameServers('not-an-array'), null);
  assert.equal(JSON.stringify(store.normalizeNameServers([])), '[]');
  assert.equal(store.normalizeNameServers(Array.from({ length: 11 }, (_, i) => `s${i}.example`)), null);
  assert.equal(store.normalizeNameServers(['ok.example', 42]), null);
  assert.equal(store.normalizeNameServers(['']), null);
  assert.equal(store.normalizeNameServers(['x'.repeat(254)]), null);
  assert.equal(store.normalizeNameServers(['bad\r\n\u0000.example']), null);
});

test('createdResources() survives a corrupt receipts file and recordResources recovers', () => {
  const dir = createTempUserData();
  const store = loadStore(dir);
  const file = path.join(dir, 'created-resources.json');
  try {
    fs.writeFileSync(file, '{ not valid json', 'utf8');
    assert.equal(JSON.stringify(store.createdResources()), '{}');
    // Recovery write must replace the corrupt file without throwing.
    store.recordResources({ pages: { account: 'acc', project: 'proj', id: 'pid' } });
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.pages.id, 'pid');
    assert.equal(JSON.stringify(store.createdResources()), JSON.stringify(written));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('assertExclusiveResources() reports unreadable profiles without leaking keyring errors', async () => {
  const dir = createTempUserData();
  const store = loadStore(dir);
  try {
    // Active profile
    await store.saveState({
      projectName: 'active-proj',
      vlUUID: '11111111-2222-4333-8444-555555555555',
      trPass: 'pass',
      securePath: 'path',
      nodes: [['92.223.84.84', 'NL']],
    });
    // Second, unreadable profile: registered but state is encrypted garbage
    // that cannot be decrypted (safeStorage mock decrypts to non-JSON).
    const secondDir = path.join(dir, 'profiles', '22222222-3333-4444-8555-666666666666');
    fs.mkdirSync(secondDir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'profiles.json'),
      JSON.stringify({
        activeId: 'default',
        ids: ['default', '22222222-3333-4444-8555-666666666666'],
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(secondDir, 'state.json'),
      JSON.stringify({ encrypted: true, data: Buffer.from('not json after decrypt').toString('base64') }),
      'utf8'
    );
    await assert.rejects(
      store.assertExclusiveResources({
        projectName: 'active-proj',
        vlUUID: '11111111-2222-4333-8444-555555555555',
        trPass: 'pass',
        securePath: 'path',
        nodes: [['92.223.84.84', 'NL']],
      }),
      (err) => {
        assert.equal(typeof err.message, 'string');
        assert.doesNotMatch(err.message, /keyring|safeStorage|decrypt/i);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('previewRoute surfaces ad-block rejects instead of routing claims', () => {
  const routing = loadTsModule('src/main/singbox/routing.ts', {
    mocks: { electron: { app: { isPackaged: false } } },
  });
  const state = {
    adBlock: true,
    splitMode: 'all',
    directDomains: [],
    vpnDomains: [],
    directApps: [],
    appsSplitMode: 'exclude',
  };
  const preview = routing.previewRoute(state, 'pagead2.googlesyndication.com', 'browser.exe');
  assert.match(preview, /Заблокирован/);
  // A normal domain still resolves to a routing answer.
  assert.match(routing.previewRoute(state, 'example.org', 'browser.exe'), /Через VPN|Напрамую/);
});
