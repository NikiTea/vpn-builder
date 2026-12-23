const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function createMemoryFs() {
  const files = new Map();
  return {
    files,
    fsMock: {
      existsSync: (f) => files.has(f),
      readFileSync: (f) => files.get(f),
      writeFileSync: (f, v) => files.set(f, String(v)),
      mkdirSync() {},
      renameSync(from, to) {
        files.set(to, files.get(from));
        files.delete(from);
      },
      copyFileSync: (from, to) => files.set(to, files.get(from)),
      statSync: (f) => ({ size: Buffer.byteLength(files.get(f) || ''), isFile: () => true }),
    },
  };
}

function loadStore(memFs, safeStorage) {
  const load = (relPath, mocks = {}) => {
    const fullPath = path.join(__dirname, '..', relPath);
    const { code } = transformSync(fs.readFileSync(fullPath, 'utf8'), { loader: 'ts', format: 'cjs' });
    const mod = { exports: {} };
    vm.runInNewContext(code, {
      module: mod,
      exports: mod.exports,
      __dirname: path.dirname(fullPath),
      __filename: fullPath,
      require(id) {
        if (id in mocks) return mocks[id];
        if (id === 'node:crypto') return require('node:crypto');
        if (id === 'node:path') return path;
        if (id === 'node:fs') return memFs.fsMock;
        throw new Error(`Missing mock for ${id}`);
      },
      process,
      Buffer,
      console,
    });
    return mod.exports;
  };
  const cryptoBackup = load('src/main/cryptoBackup.ts');
  return load('src/main/store.ts', {
    './cryptoBackup': cryptoBackup,
    electron: { app: { getPath: () => '.', getAppPath: () => '.' }, safeStorage },
  });
}

test('async safeStorage decrypts legacy sync-encrypted blob and re-encrypts when shouldReEncrypt is true', async () => {
  const memFs = createMemoryFs();
  const legacyKey = 0x33;
  const newKey = 0x77;

  // Legacy blob encrypted with sync encryptString (XOR 0x33)
  const legacyState = {
    projectName: 'legacy-sync-proj',
    vlUUID: '11111111-2222-4333-8444-555555555555',
    trPass: 'LegacyTrojanSecret123',
    securePath: 'LegacySecPath1234',
    nodes: [['92.223.84.84', 'NL']],
    autoReconnect: true,
    protectSystemProxy: false,
    tgProxyPort: 10808,
    tgProxyLan: false,
    tgProxyUser: 'tglegacy',
    tgProxyPass: 'tglegacypass12',
    dnsUpstream: 'cloudflare',
    strictTls13: true,
    utlsFingerprint: 'chrome',
    tlsFragment: 'off',
    adBlock: false,
    splitMode: 'all',
    directDomains: [],
    connectionMode: 'proxy',
    minimizeToTray: true,
    autoStart: false,
  };
  const syncEncrypted = Buffer.from(JSON.stringify(legacyState), 'utf8').map((b) => b ^ legacyKey);
  memFs.files.set('state.json', JSON.stringify({ encrypted: true, data: syncEncrypted.toString('base64') }));

  let encryptAsyncCalls = 0;
  let decryptAsyncCalls = 0;

  const safeStorage = {
    isEncryptionAvailable: () => { throw new Error('deprecated sync isEncryptionAvailable must not be called'); },
    encryptString: () => { throw new Error('deprecated sync encryptString must not be called'); },
    decryptString: () => { throw new Error('deprecated sync decryptString must not be called'); },
    isAsyncEncryptionAvailable: async () => true,
    decryptStringAsync: async (buf) => {
      decryptAsyncCalls++;
      // Detect key by trying legacy blob first (shouldReEncrypt = true)
      const tryLegacy = Buffer.from(buf).map((b) => b ^ legacyKey).toString('utf8');
      if (tryLegacy.startsWith('{')) {
        return { result: tryLegacy, shouldReEncrypt: true };
      }
      return { result: Buffer.from(buf).map((b) => b ^ newKey).toString('utf8'), shouldReEncrypt: false };
    },
    encryptStringAsync: async (text) => {
      encryptAsyncCalls++;
      return Buffer.from(text, 'utf8').map((b) => b ^ newKey);
    },
  };

  const store = loadStore(memFs, safeStorage);
  const loaded = await store.loadState();
  assert.equal(loaded.vlUUID, legacyState.vlUUID);
  assert.equal(loaded.projectName, legacyState.projectName);
  assert.equal(decryptAsyncCalls, 1);
  assert.equal(encryptAsyncCalls, 1, 'shouldReEncrypt=true must trigger re-encryption');

  // Second load reads the newly re-encrypted blob without re-encrypting again
  const reloaded = await store.loadState();
  assert.equal(reloaded.vlUUID, legacyState.vlUUID);
  assert.equal(decryptAsyncCalls, 2);
  assert.equal(encryptAsyncCalls, 1);
});
