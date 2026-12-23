import fs from 'node:fs';
import { releaseAssets, verifyAsset, validCache, markCache } from './asset-integrity.mjs';
const BPB_TAG = 'v5.1.1';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_PATH = path.join(ROOT, 'resources', 'raw-worker.js');
const BPB_RELEASE_URL = 'https://github.com/bia-pain-bache/BPB-Worker-Panel/releases/download/v5.1.1/worker.js';
const BPB_ZIP_URL = 'https://github.com/bia-pain-bache/BPB-Worker-Panel/releases/download/v5.1.1/worker.zip';

async function downloadBuffer(url, digest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'vpn-builder-app' },
    redirect: 'follow',
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  verifyAsset(bytes, digest, url);
  return bytes;
}

async function main() {
  if (validCache(OUT_PATH, BPB_TAG)) {
    console.log('raw-worker.js already exists at', OUT_PATH);
    return;
  }
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const release = await releaseAssets('bia-pain-bache/BPB-Worker-Panel', BPB_TAG);
  const digest = name => release.assets.find(asset => asset.name === name)?.digest;

  try {
    console.log('Downloading BPB Worker Panel v5.1.1 worker.js...');
    const buf = await downloadBuffer(BPB_RELEASE_URL, process.env.BPB_WORKER_SHA256 || digest('worker.js'));
    if (buf.toString('utf8').includes('export{Bo as default};')) {
      fs.writeFileSync(OUT_PATH, buf);
      markCache(OUT_PATH, BPB_TAG);
      console.log('Saved raw-worker.js from GitHub release');
      return;
    }
    console.warn('Warning: downloaded worker.js does not contain expected marker export{Bo as default}; trying worker.zip...');
  } catch (err) {
    console.log('Direct worker.js download failed, trying worker.zip...', err.message);
  }

  const tmpDir = path.join(ROOT, 'resources', '_tmp_worker');
  try {
    const zipBuf = await downloadBuffer(BPB_ZIP_URL, process.env.BPB_ZIP_SHA256 || digest('worker.zip'));
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    const zipPath = path.join(tmpDir, 'worker.zip');
    fs.writeFileSync(zipPath, zipBuf);
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        ['-NoProfile', '-Command', 'Expand-Archive -Force -LiteralPath $env:VPN_ZIP_PATH -DestinationPath $env:VPN_ZIP_DEST'],
        { stdio: 'inherit', env: { ...process.env, VPN_ZIP_PATH: zipPath, VPN_ZIP_DEST: tmpDir } }
      );
    } else {
      execFileSync('unzip', ['-q', zipPath, '-d', tmpDir], { stdio: 'inherit' });
    }
    const candidate = path.join(tmpDir, 'worker.js');
    if (fs.existsSync(candidate)) {
      if (fs.readFileSync(candidate, 'utf8').includes('export{Bo as default};')) {
        fs.copyFileSync(candidate, OUT_PATH);
        markCache(OUT_PATH, BPB_TAG);
        console.log('Saved raw-worker.js from worker.zip');
        return;
      }
      console.warn('Warning: worker.js from worker.zip does not contain expected marker export{Bo as default};');
    } else {
      console.warn('Warning: worker.js was not found in worker.zip');
    }
  } catch (err) {
    console.log('worker.zip download failed:', err.message);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  throw new Error('Could not obtain BPB v5.1.1 worker.js');
}

main().catch((err) => {
  console.error('fetch-worker failed:', err?.message || err);
  process.exit(1);
});
