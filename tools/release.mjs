import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const file = process.argv[2];
const source = file
  ? JSON.parse(await readFile(file, 'utf8'))
  : await fetch('https://api.github.com/repos/NikiTea/vpn-builder/releases/latest')
      .then(res => { assert.ok(res.ok); return res.json(); });
const release = Array.isArray(source) ? source[0] : source;
assert.ok(!release.draft && !release.prerelease);
const version = release.tag_name.slice(1);
assert.match(version, /^\d+\.\d+\.\d+$/);
const base = 'https://github.com/NikiTea/vpn-builder/releases/download/v' + version + '/';
// Release metadata is not an installer and cannot be selected in the picker.
const assets = release.assets.filter(file=>!['sbom.cdx.json','SHA256SUMS.txt'].includes(file.name)).map(({ name, size, digest, browser_download_url }) => {
  assert.equal(base + name, browser_download_url);
  assert.ok(size > 0);
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  return { name, size, sha: digest.slice(7) };
});
assert.equal(assets.length,15, 'Review new build formats and update the picker before publishing');
assert.equal(new Set(assets.map(a=>a.name)).size,assets.length);
await writeFile('lib/release.json', JSON.stringify({ version, assets }, null, 2) + '\n');
console.log(version, assets.length, 'assets with GitHub digests');
