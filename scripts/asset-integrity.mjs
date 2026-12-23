import { createHash } from 'node:crypto';
import fs from 'node:fs';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function verifyAsset(bytes, expected, name) {
  const digest = String(expected || '').trim().replace(/^sha256:/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error(`Missing trusted SHA-256 for ${name}`);
  if (sha256(bytes) !== digest) throw new Error(`SHA-256 mismatch for ${name}`);
}
export async function releaseAssets(repo, tag) {
  const headers = { 'User-Agent': 'vpn-builder-app', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Release metadata ${repo}/${tag}: HTTP ${response.status}`);
  const release = await response.json();
  if (!release || release.tag_name !== tag || !Array.isArray(release.assets)) throw new Error('Unexpected release tag');
  return release;
}
export function validCache(file, tag) {
  try {
    const meta = JSON.parse(fs.readFileSync(`${file}.integrity.json`, 'utf8'));
    if (!meta || typeof meta !== 'object' || meta.tag !== tag || typeof meta.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.sha256)) {
      return false;
    }
    return meta.sha256 === sha256(fs.readFileSync(file));
  } catch {
    return false;
  }
}
export function markCache(file, tag) {
  fs.writeFileSync(`${file}.integrity.json`, JSON.stringify({ tag, sha256: sha256(fs.readFileSync(file)) }) + '\n');
}
