const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

function loadTsModule(relPath, { mocks = {} } = {}) {
  const fullPath = path.join(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const defaults = {
    'node:http': require('node:http'),
    'node:https': require('node:https'),
    'node:tls': require('node:tls'),
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    require(id) {
      if (id in mocks) return mocks[id];
      if (id in defaults) return defaults[id];
      if (id === 'node:crypto' || id === 'node:fs' || id === 'node:path') return require(id);
      throw new Error(`Missing mock for ${id} in ${relPath}`);
    },
    process,
    Buffer,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
  });
  return mod.exports;
}

test('updates.ts parses repo slug from package homepage with fallback', () => {
  const updates = loadTsModule('src/main/updates.ts');
  assert.equal(updates.parseRepoSlug('https://github.com/AcmeOrg/my-vpn'), 'AcmeOrg/my-vpn');
  assert.equal(updates.parseRepoSlug('https://github.com/AcmeOrg/my-vpn.git/'), 'AcmeOrg/my-vpn');
  assert.equal(updates.parseRepoSlug('https://evil.example/foo/bar'), 'NikiTea/vpn-builder');
  assert.equal(updates.parseRepoSlug(''), 'NikiTea/vpn-builder');
  assert.equal(updates.parseRepoSlug(undefined), 'NikiTea/vpn-builder');
});

test('updates.ts compares semver correctly including leading v and prereleases', () => {
  const updates = loadTsModule('src/main/updates.ts');
  assert.equal(updates.compareSemver('v1.2.3', '1.2.2'), 1);
  assert.equal(updates.compareSemver('1.2.2', 'v1.2.2'), 0);
  assert.equal(updates.compareSemver('1.2.10', '1.2.2'), 1);
  assert.equal(updates.compareSemver('1.2.2-beta.1', '1.2.2'), -1);
  assert.equal(updates.compareSemver('2.0.0', '1.99.99'), 1);
});

test('updates.ts parses severity markers, sanitizes changelog, and extracts SHA-256 sums', () => {
  const updates = loadTsModule('src/main/updates.ts');
  assert.equal(updates.parseUpdateSeverity('Release 1.3.0', '<!-- severity: critical -->\nFix'), 'critical');
  assert.equal(updates.parseUpdateSeverity('[IMPORTANT] Release 1.3.0', 'Notes'), 'important');
  assert.equal(updates.parseUpdateSeverity('[Critical] Hotfix', 'Notes'), 'critical');
  assert.equal(updates.parseUpdateSeverity('Release 1.3.0', 'Regular changes'), 'normal');

  const cleaned = updates.sanitizeChangelog('<!-- severity: important -->\n<b>Hello</b> <script>alert(1)</script>world\n\n\n\nLine 2');
  assert.equal(cleaned.includes('<script>'), false);
  assert.equal(cleaned.includes('severity:'), false);
  assert.equal(cleaned, 'Hello alert(1)world\n\nLine 2');

  const longText = 'x'.repeat(5000);
  assert.ok(updates.sanitizeChangelog(longText, 100).length <= 101);

  const hash = 'a'.repeat(64);
  const sums = updates.extractSha256Summary(`not a hash\n${hash}  VPN-Builder-Setup-1.3.0.exe\n`);
  assert.equal(sums, `${hash}  VPN-Builder-Setup-1.3.0.exe`);
});

test('updates.ts parseReleasePayload handles valid, older, and invalid payloads', () => {
  const updates = loadTsModule('src/main/updates.ts');
  const newer = updates.parseReleasePayload(
    {
      tag_name: 'v1.3.0',
      name: '[important] v1.3.0 Security Release',
      body: '<!-- severity: critical -->\n- Added Leak Test\n- Fixed <b>bug</b>',
      html_url: 'https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.0',
    },
    '1.2.2',
    `${'f'.repeat(64)}  VPN-Builder-Setup-1.3.0.exe`,
    12345
  );
  assert.equal(newer.ok, true);
  assert.equal(newer.updateAvailable, true);
  assert.equal(newer.latestVersion, '1.3.0');
  assert.equal(newer.severity, 'critical');
  assert.equal(newer.changelog, '- Added Leak Test\n- Fixed bug');
  assert.equal(newer.releaseUrl, 'https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.0');
  assert.ok(newer.sha256Summary.includes('VPN-Builder-Setup-1.3.0.exe'));

  const same = updates.parseReleasePayload(
    { tag_name: 'v1.2.2', html_url: 'https://evil.example/dl' },
    '1.2.2'
  );
  assert.equal(same.ok, true);
  assert.equal(same.updateAvailable, false);
  assert.equal(same.releaseUrl, undefined);

  const bad = updates.parseReleasePayload({ foo: 'bar' }, '1.2.2');
  assert.equal(bad.ok, false);
  assert.equal(bad.updateAvailable, false);
});

test('tray.ts creates valid 16x16 BGRA bitmaps with distinct colors per state', () => {
  const tray = loadTsModule('src/main/tray.ts', {
    mocks: {
      electron: { Menu: { buildFromTemplate: () => ({}) }, Tray: class {}, nativeImage: { createFromBitmap: () => ({}) } },
    },
  });
  const onBuf = tray.createTrayIconBitmap('connected', 16);
  const warnBuf = tray.createTrayIconBitmap('reconnecting', 16);
  const offBuf = tray.createTrayIconBitmap('disconnected', 16);
  assert.equal(onBuf.length, 16 * 16 * 4);
  assert.equal(warnBuf.length, 16 * 16 * 4);
  assert.equal(offBuf.length, 16 * 16 * 4);
  // Corner pixel transparent
  assert.equal(onBuf[3], 0);
  // Center pixel opaque and colored differently per state
  const centerOffset = (8 * 16 + 8) * 4;
  assert.equal(onBuf[centerOffset + 3], 255);
  assert.notEqual(Buffer.compare(onBuf, warnBuf), 0);
  assert.notEqual(Buffer.compare(onBuf, offBuf), 0);
  assert.notEqual(Buffer.compare(warnBuf, offBuf), 0);
});
