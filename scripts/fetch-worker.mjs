import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_PATH = path.join(ROOT, 'resources', 'raw-worker.js');
const LOCAL_FALLBACK = path.resolve(ROOT, '..', 'weather-notes-cf', 'raw-worker.js');
const BPB_RELEASE_URL = 'https://github.com/bia-pain-bache/BPB-Worker-Panel/releases/download/v5.1.1/worker.js';
const BPB_ZIP_URL = 'https://github.com/bia-pain-bache/BPB-Worker-Panel/releases/download/v5.1.1/worker.zip';

async function downloadBuffer(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'vpn-builder-app' },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  if (fs.existsSync(OUT_PATH) && fs.statSync(OUT_PATH).size > 100000) {
    console.log('raw-worker.js already exists at', OUT_PATH);
    return;
  }
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });

  try {
    console.log('Downloading BPB Worker Panel v5.1.1 worker.js...');
    const buf = await downloadBuffer(BPB_RELEASE_URL);
    if (buf.toString('utf8').includes('export{Bo as default};')) {
      fs.writeFileSync(OUT_PATH, buf);
      console.log('Saved raw-worker.js from GitHub release');
      return;
    }
  } catch (err) {
    console.log('Direct worker.js download failed, trying worker.zip...', err.message);
  }

  try {
    const zipBuf = await downloadBuffer(BPB_ZIP_URL);
    const tmpDir = path.join(ROOT, 'resources', '_tmp_worker');
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    const zipPath = path.join(tmpDir, 'worker.zip');
    fs.writeFileSync(zipPath, zipBuf);
    if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -Force -Path '${zipPath}' -DestinationPath '${tmpDir}'`],
        { stdio: 'inherit' }
      );
    } else {
      execFileSync('unzip', ['-q', zipPath, '-d', tmpDir], { stdio: 'inherit' });
    }
    const candidate = path.join(tmpDir, 'worker.js');
    if (fs.existsSync(candidate)) {
      fs.copyFileSync(candidate, OUT_PATH);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      console.log('Saved raw-worker.js from worker.zip');
      return;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch (err) {
    console.log('worker.zip download failed:', err.message);
  }

  if (fs.existsSync(LOCAL_FALLBACK)) {
    console.log('Using local raw-worker.js fallback from ../weather-notes-cf/raw-worker.js');
    fs.copyFileSync(LOCAL_FALLBACK, OUT_PATH);
    return;
  }

  throw new Error('Could not obtain BPB v5.1.1 worker.js');
}

main().catch((err) => {
  console.error('fetch-worker failed:', err?.message || err);
  process.exit(1);
});
