const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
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
    'node:http': require('node:http'),
    'node:https': require('node:https'),
    'node:net': require('node:net'),
    'node:tls': require('node:tls'),
    'node:os': os,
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
    ...globals,
  });
  return mod.exports;
}

function createFakeSafeStorage({ available = true, backend = 'gnome_libsecret' } = {}) {
  const prefix = 'ENC_V1:';
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString(plain) {
      return Buffer.from(prefix + Buffer.from(plain, 'utf8').toString('hex'), 'utf8');
    },
    decryptString(buf) {
      const text = Buffer.from(buf).toString('utf8');
      if (!text.startsWith(prefix)) throw new Error('Bad ciphertext');
      return Buffer.from(text.slice(prefix.length), 'hex').toString('utf8');
    },
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (plain) => Buffer.from(prefix + Buffer.from(plain, 'utf8').toString('hex'), 'utf8'),
    decryptStringAsync: async (buf) => {
      const text = Buffer.from(buf).toString('utf8');
      if (!text.startsWith(prefix)) throw new Error('Bad ciphertext');
      return { result: Buffer.from(text.slice(prefix.length), 'hex').toString('utf8'), shouldReEncrypt: false };
    },
  };
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vpn-builder-oauth-vault-'));
}

function makeFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
  };
  return child;
}

function createVaultFixture({ platform = 'win32', safeStorageOpts = {}, spawnImpl, fetchImpl } = {}) {
  const tmpRoot = makeTempDir();
  const cfAuthDir = path.join(tmpRoot, 'cf-auth');
  const safeStorage = createFakeSafeStorage(safeStorageOpts);
  const electronMock = {
    app: { getPath: () => tmpRoot, getAppPath: () => tmpRoot },
    safeStorage,
  };
  const storeMock = { getCfAuthDir: () => cfAuthDir };
  const oauthVault = loadTsModule('src/main/oauthVault.ts', {
    platform,
    mocks: {
      electron: electronMock,
      './store': storeMock,
    },
  });
  const cloudflare = loadTsModule('src/main/cloudflare.ts', {
    platform,
    globals: fetchImpl ? { fetch: fetchImpl } : {},
    mocks: {
      electron: electronMock,
      './store': storeMock,
      './oauthVault': oauthVault,
      ...(spawnImpl ? { 'node:child_process': { spawn: spawnImpl } } : {}),
    },
  });

  // Ensure wrangler CLI path resolves inside tmpRoot
  const fakeCli = path.join(tmpRoot, 'node_modules', 'wrangler', 'wrangler-dist', 'cli.js');
  fs.mkdirSync(path.dirname(fakeCli), { recursive: true });
  fs.writeFileSync(fakeCli, '// fake cli\n', 'utf8');

  return {
    tmpRoot,
    cfAuthDir,
    oauthVault,
    cloudflare,
    cleanup() {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    },
  };
}

test('oauthVault encrypts TOML atomically with zero plaintext at rest and decrypts accurately', () => {
  const fx = createVaultFixture();
  try {
    const sampleToml = 'oauth_token = "cf_secret_oauth_123"\nrefresh_token = "cf_refresh_456"\n';
    const saved = fx.oauthVault.saveOAuthTomlToVault(sampleToml);
    assert.equal(saved, true);

    const vaultPath = fx.oauthVault.getOAuthVaultPath();
    const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();
    assert.equal(fs.existsSync(vaultPath), true);
    assert.equal(fs.existsSync(tomlPath), false, 'no plaintext default.toml should exist');

    const rawVault = fs.readFileSync(vaultPath, 'utf8');
    assert.equal(rawVault.includes('cf_secret_oauth_123'), false, 'vault must not contain plaintext oauth_token');
    assert.equal(rawVault.includes('cf_refresh_456'), false, 'vault must not contain plaintext refresh_token');
    const parsed = JSON.parse(rawVault);
    assert.equal(parsed.version, 1);
    assert.equal(parsed.encrypted, true);

    // No leftover .tmp files
    const entries = fs.readdirSync(fx.cfAuthDir);
    assert.equal(entries.some((name) => name.endsWith('.tmp')), false);

    assert.equal(fx.oauthVault.readOAuthToml(), sampleToml);
    assert.equal(fx.cloudflare.hasOAuthToken(), true);
    assert.equal(fx.cloudflare.readOAuthToken(), 'cf_secret_oauth_123');
    assert.equal(fs.existsSync(tomlPath), false, 'reading token must not materialize plaintext TOML');
  } finally {
    fx.cleanup();
  }
});

test('oauthVault migrates legacy plaintext default.toml into encrypted vault and purges plaintext', () => {
  const fx = createVaultFixture();
  try {
    const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();
    fs.mkdirSync(path.dirname(tomlPath), { recursive: true });
    fs.writeFileSync(tomlPath, 'oauth_token = "legacy_tok_789"\nrefresh_token = "legacy_ref"\n', 'utf8');

    const token = fx.cloudflare.readOAuthToken();
    assert.equal(token, 'legacy_tok_789');
    assert.equal(fs.existsSync(fx.oauthVault.getOAuthVaultPath()), true, 'encrypted vault should be created');
    assert.equal(fs.existsSync(tomlPath), false, 'legacy plaintext default.toml must be deleted');
  } finally {
    fx.cleanup();
  }
});

test('runWranglerCommand transiently materializes TOML, captures refreshed token, and purges plaintext after exit', async () => {
  let seenDuringRun = null;
  let fx;
  fx = createVaultFixture({
    spawnImpl() {
      const child = makeFakeChild();
      process.nextTick(() => {
        const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();
        seenDuringRun = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : null;
        // Simulate wrangler refreshing the OAuth token in default.toml
        fs.writeFileSync(tomlPath, 'oauth_token = "refreshed_tok_999"\nrefresh_token = "ref_new"\n', 'utf8');
        child.emit('exit', 0);
      });
      return child;
    },
  });

  try {
    fx.oauthVault.saveOAuthTomlToVault('oauth_token = "initial_tok_111"\nrefresh_token = "ref_old"\n');
    const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();
    assert.equal(fs.existsSync(tomlPath), false);

    await fx.cloudflare.runWranglerCommand(['whoami'], null, fx.tmpRoot);

    assert.ok(seenDuringRun?.includes('initial_tok_111'), 'wrangler must see decrypted TOML during run');
    assert.equal(fs.existsSync(tomlPath), false, 'plaintext TOML must be purged after wrangler exits');
    assert.equal(fx.cloudflare.readOAuthToken(), 'refreshed_tok_999', 'refreshed token must be sealed back into vault');
  } finally {
    fx.cleanup();
  }
});

test('runWranglerCommand purges plaintext and preserves existing vault on failure', async () => {
  let fx;
  fx = createVaultFixture({
    spawnImpl() {
      const child = makeFakeChild();
      process.nextTick(() => {
        const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();
        // Simulate partial/broken write before failure
        fs.writeFileSync(tomlPath, 'corrupt partial', 'utf8');
        child.stderr.emit('data', Buffer.from('auth failure'));
        child.emit('exit', 1);
      });
      return child;
    },
  });

  try {
    fx.oauthVault.saveOAuthTomlToVault('oauth_token = "good_tok_preserved"\n');
    const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();

    await assert.rejects(fx.cloudflare.runWranglerCommand(['whoami'], null, fx.tmpRoot), /код/);

    assert.equal(fs.existsSync(tomlPath), false, 'plaintext TOML must be purged even on error');
    assert.equal(fx.cloudflare.readOAuthToken(), 'good_tok_preserved', 'existing vault must remain intact');
  } finally {
    fx.cleanup();
  }
});

test('concurrent withTransientWranglerToml sessions are ref-counted and purge only after last exits', async () => {
  const fx = createVaultFixture();
  try {
    fx.oauthVault.saveOAuthTomlToVault('oauth_token = "concurrent_tok"\n');
    const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();

    let releaseFirst;
    let releaseSecond;
    const firstDone = new Promise((r) => { releaseFirst = r; });
    const secondDone = new Promise((r) => { releaseSecond = r; });

    const p1 = fx.oauthVault.withTransientWranglerToml(async () => {
      assert.equal(fs.existsSync(tomlPath), true);
      await firstDone;
    });
    const p2 = fx.oauthVault.withTransientWranglerToml(async () => {
      assert.equal(fs.existsSync(tomlPath), true);
      await secondDone;
      assert.equal(fs.existsSync(tomlPath), true, 'TOML must remain while second session is still active');
    });

    releaseFirst();
    await p1;
    assert.equal(fs.existsSync(tomlPath), true, 'first exit must not purge TOML while second is active');

    releaseSecond();
    await p2;
    assert.equal(fs.existsSync(tomlPath), false, 'TOML must be purged once last session finishes');
  } finally {
    fx.cleanup();
  }
});

test('startWranglerOAuthLogin seals newly written default.toml and removes plaintext', async () => {
  let fx;
  fx = createVaultFixture({
    spawnImpl() {
      const child = makeFakeChild();
      process.nextTick(() => {
        const tomlPath = fx.oauthVault.getWranglerConfigTomlPath();
        fs.mkdirSync(path.dirname(tomlPath), { recursive: true });
        fs.writeFileSync(tomlPath, 'oauth_token = "fresh_login_tok"\nrefresh_token = "fresh_ref"\n', 'utf8');
        child.emit('exit', 0);
      });
      return child;
    },
  });

  try {
    const tok = await fx.cloudflare.startWranglerOAuthLogin(null, () => {}, () => {});
    assert.equal(tok, 'fresh_login_tok');
    assert.equal(fs.existsSync(fx.oauthVault.getOAuthVaultPath()), true);
    assert.equal(fs.existsSync(fx.oauthVault.getWranglerConfigTomlPath()), false);

    fx.cloudflare.clearOAuthSession();
    assert.equal(fs.existsSync(fx.oauthVault.getOAuthVaultPath()), false);
    assert.equal(fx.cloudflare.hasOAuthToken(), false);
  } finally {
    fx.cleanup();
  }
});

test('oauthVault rejects Linux basic_text backend and errors cleanly when encrypted vault cannot be decrypted', () => {
  const fx = createVaultFixture({ platform: 'linux', safeStorageOpts: { available: true, backend: 'basic_text' } });
  try {
    assert.equal(fx.oauthVault.isOAuthVaultEncryptionAvailable(), false);
    assert.equal(fx.oauthVault.saveOAuthTomlToVault('oauth_token = "x"\n'), false);

    // Manually plant an encrypted vault file and verify readOAuthToml throws when keyring is unavailable
    const vaultPath = fx.oauthVault.getOAuthVaultPath();
    fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
    fs.writeFileSync(vaultPath, JSON.stringify({ version: 1, encrypted: true, data: 'AAAA' }), 'utf8');
    assert.throws(() => fx.oauthVault.readOAuthToml(), /недоступно/);
  } finally {
    fx.cleanup();
  }
});

test('listCloudflareAccounts paginates, deduplicates, and selectCloudflareAccount/resolveCloudflareAccount honor cfAccountId', async () => {
  const seenUrls = [];
  const fx = createVaultFixture({
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      if (String(url).includes('page=1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            result: [
              { id: 'acc-1', name: 'Personal Account', type: 'standard' },
              { id: 'acc-2', name: 'Work Account', type: 'enterprise' },
            ],
            result_info: { page: 1, per_page: 50, total_pages: 2 },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          result: [
            { id: 'acc-2', name: 'Work Account Duplicate', type: 'enterprise' },
            { id: 'acc-3', name: 'Team Account' },
          ],
          result_info: { page: 2, per_page: 50, total_pages: 2 },
        }),
      };
    },
  });

  try {
    fx.oauthVault.saveOAuthTomlToVault('oauth_token = "multi_acc_tok"\n');

    const accounts = await fx.cloudflare.listCloudflareAccounts();
    assert.equal(seenUrls.length, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(accounts)), [
      { id: 'acc-1', name: 'Personal Account', type: 'standard' },
      { id: 'acc-2', name: 'Work Account', type: 'enterprise' },
      { id: 'acc-3', name: 'Team Account' },
    ]);

    // Default selection without preferredAccountId picks first
    const resolvedDefault = await fx.cloudflare.resolveCloudflareAccount();
    assert.equal(resolvedDefault.multiple, true);
    assert.equal(resolvedDefault.account.id, 'acc-1');

    // Explicit preferredAccountId selects matching account
    const resolvedPreferred = await fx.cloudflare.resolveCloudflareAccount({ preferredAccountId: 'acc-3' });
    assert.equal(resolvedPreferred.multiple, true);
    assert.equal(resolvedPreferred.account.id, 'acc-3');
    assert.equal(resolvedPreferred.account.name, 'Team Account');

    // Missing preferredAccountId throws descriptive error
    assert.throws(
      () => fx.cloudflare.selectCloudflareAccount(accounts, 'acc-nonexistent'),
      /acc-nonexistent/
    );
    assert.throws(() => fx.cloudflare.selectCloudflareAccount([]), /Не найдено ни одного аккаунта/);
  } finally {
    fx.cleanup();
  }
});

test('store.ts whitelists, trims, and validates cfAccountId across persistence', async () => {
  const tmpRoot = makeTempDir();
  try {
    const safeStorage = createFakeSafeStorage();
    const cryptoBackup = loadTsModule('src/main/cryptoBackup.ts');
    const store = loadTsModule('src/main/store.ts', {
      mocks: {
        electron: { app: { getPath: () => tmpRoot, getAppPath: () => tmpRoot }, safeStorage },
        './cryptoBackup': cryptoBackup,
      },
    });

    await store.updateState({ cfAccountId: '  0123456789abcdef0123456789abcdef  ' });
    const loaded = await store.loadState();
    assert.equal(loaded.cfAccountId, '0123456789abcdef0123456789abcdef');

    // Invalid value with spaces/newlines is dropped by normalization
    await store.updateState({ cfAccountId: 'bad account\nid' });
    const afterInvalid = await store.loadState();
    assert.equal(afterInvalid.cfAccountId, undefined);

    // Valid custom id works and empty string clears it
    await store.updateState({ cfAccountId: 'acc-team_2' });
    assert.equal((await store.loadState()).cfAccountId, 'acc-team_2');
    await store.updateState({ cfAccountId: '   ' });
    assert.equal((await store.loadState()).cfAccountId, undefined);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('deploy.ts ensureAccountInfo honors state.cfAccountId via resolveCloudflareAccount and falls back cleanly when unset or missing', async () => {
  const fx = createVaultFixture({
    fetchImpl: async (url) => {
      const s = String(url);
      if (s.includes('/accounts')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            result: [
              { id: 'acc-1', name: 'Personal', type: 'standard' },
              { id: 'acc-2', name: 'Work Team', type: 'enterprise' },
            ],
            result_info: { page: 1, per_page: 50, total_pages: 1 },
          }),
        };
      }
      if (s.endsWith('/user')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, result: { email: 'multi@example.org' } }),
        };
      }
      throw new Error(`Unexpected fetch URL: ${s}`);
    },
  });

  try {
    fx.oauthVault.saveOAuthTomlToVault('oauth_token = "deploy_multi_tok"\n');
    const safeStorage = createFakeSafeStorage();
    const cryptoBackup = loadTsModule('src/main/cryptoBackup.ts');
    const electronMock = {
      app: { isPackaged: false, getPath: () => fx.tmpRoot, getAppPath: () => fx.tmpRoot },
      safeStorage,
    };
    const store = loadTsModule('src/main/store.ts', {
      mocks: {
        electron: electronMock,
        './cryptoBackup': cryptoBackup,
      },
    });
    const deploy = loadTsModule('src/main/deploy.ts', {
      mocks: {
        electron: electronMock,
        './store': store,
        './cloudflare': fx.cloudflare,
      },
    });

    // 1. Explicit state.cfAccountId selects the second account
    await store.updateState({ cfAccountId: 'acc-2' });
    const logs = [];
    const infoSelected = await deploy.ensureAccountInfo(null, (msg) => logs.push(msg));
    assert.equal(infoSelected.accId, 'acc-2');
    assert.equal(infoSelected.accEmail, 'multi@example.org');
    assert.equal((await store.loadState()).accId, 'acc-2');
    assert.ok(logs.some((l) => l.includes('Work Team') && l.includes('acc-2')));

    // 2. Stale/missing state.cfAccountId falls back cleanly to the first account
    await store.updateState({ cfAccountId: 'acc-deleted', accId: undefined });
    const fallbackLogs = [];
    const infoFallback = await deploy.ensureAccountInfo(null, (msg) => fallbackLogs.push(msg));
    assert.equal(infoFallback.accId, 'acc-1');
    assert.ok(fallbackLogs.some((l) => l.includes('acc-deleted') && l.includes('acc-1')));

    // 3. Unset state.cfAccountId and accId defaults cleanly to the first account
    await store.updateState({ cfAccountId: undefined, accId: undefined });
    const infoDefault = await deploy.ensureAccountInfo(null, () => {});
    assert.equal(infoDefault.accId, 'acc-1');
  } finally {
    fx.cleanup();
  }
});
