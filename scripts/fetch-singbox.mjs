import fs from 'node:fs';
import { releaseAssets, verifyAsset, validCache, markCache } from './asset-integrity.mjs';
const SINGBOX_TAG = 'v1.14.9';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const BIN_ROOT = path.join(ROOT, 'resources', 'bin');

const TARGETS = {
  'win-x64': {
    assetRe: /^sing-box-[^-]+-windows-amd64\.zip$/,
    binName: 'sing-box.exe',
    archive: 'zip',
  },
  'mac-arm64': {
    assetRe: /^sing-box-[^-]+-darwin-arm64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
  'mac-x64': {
    assetRe: /^sing-box-[^-]+-darwin-amd64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
  'linux-x64': {
    assetRe: /^sing-box-[^-]+-linux-amd64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
  'linux-arm64': {
    assetRe: /^sing-box-[^-]+-linux-arm64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
};

function currentTargets() {
  const args = process.argv.slice(2);
  if (args.includes('--all')) {
    return Object.keys(TARGETS);
  }
  const targetArg = args.find((a) => a.startsWith('--target='));
  if (targetArg) {
    return targetArg.slice('--target='.length).split(',').map((t) => t.trim()).filter(Boolean);
  }
  if (process.platform === 'win32') return ['win-x64'];
  if (process.platform === 'darwin') return ['mac-arm64', 'mac-x64'];
  if (process.platform === 'linux') return ['linux-x64', 'linux-arm64'];
  return [];
}

function findFileRecursive(dir, filename) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.name === filename) {
      return full;
    }
  }
  return null;
}

async function downloadFile(url, dest, digest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'vpn-builder-app' },
    redirect: 'follow',
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  verifyAsset(buf, digest, path.basename(dest));
  fs.writeFileSync(dest, buf);
}

async function main() {
  const wanted = currentTargets();
  if (wanted.length === 0) {
    console.log('No sing-box targets selected for platform', process.platform);
    return;
  }

  if (wanted.some((t) => !Object.prototype.hasOwnProperty.call(TARGETS, t))) throw new Error('Unknown sing-box target');
  const missing = wanted.filter((t) => {
    const spec = TARGETS[t];
    return spec && !validCache(path.join(BIN_ROOT, t, spec.binName), SINGBOX_TAG);
  });

  if (missing.length === 0) {
    console.log('sing-box binaries already present:', wanted.join(', '));
    return;
  }

  console.log('Fetching pinned sing-box release metadata...');
  const release = await releaseAssets('SagerNet/sing-box', SINGBOX_TAG);
  console.log(`Pinned sing-box: ${release.tag_name}`);

  for (const target of missing) {
    const spec = TARGETS[target];
    const asset = release.assets.find((a) => spec.assetRe.test(a.name));
    if (!asset) {
      throw new Error(`No asset matching ${spec.assetRe} in ${release.tag_name}`);
    }

    const outDir = path.join(BIN_ROOT, target);
    const tmpDir = path.join(BIN_ROOT, `_tmp_${target}`);
    const destBin = path.join(outDir, spec.binName);
    const stagedBin = `${destBin}.tmp`;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.mkdirSync(outDir, { recursive: true });

      const archivePath = path.join(tmpDir, path.basename(asset.name));
      console.log(`Downloading ${asset.name}...`);
      await downloadFile(asset.browser_download_url, archivePath, asset.digest);

      if (spec.archive === 'zip') {
        if (process.platform === 'win32') {
          execFileSync(
            'powershell',
            ['-NoProfile', '-Command', 'Expand-Archive -Force -LiteralPath $env:VPN_ZIP_PATH -DestinationPath $env:VPN_ZIP_DEST'],
            { stdio: 'inherit', env: { ...process.env, VPN_ZIP_PATH: archivePath, VPN_ZIP_DEST: tmpDir } }
          );
        } else {
          execFileSync('unzip', ['-q', archivePath, '-d', tmpDir], { stdio: 'inherit' });
        }
      } else {
        execFileSync('tar', ['-xzf', archivePath, '-C', tmpDir], { stdio: 'inherit' });
      }

      const foundBin = findFileRecursive(tmpDir, spec.binName);
      if (!foundBin) {
        throw new Error(`Extracted archive did not contain ${spec.binName}`);
      }
      if (!fs.lstatSync(foundBin).isFile()) {
        throw new Error(`Extracted ${spec.binName} is not a regular file`);
      }
      const realTmpDir = fs.realpathSync(tmpDir);
      const realFoundBin = fs.realpathSync(foundBin);
      if (!realFoundBin.startsWith(realTmpDir + path.sep)) {
        throw new Error(`Extracted ${spec.binName} escapes temporary directory`);
      }
      fs.copyFileSync(realFoundBin, stagedBin);
      if (process.platform !== 'win32') {
        fs.chmodSync(stagedBin, 0o755);
      }
      fs.renameSync(stagedBin, destBin);
      markCache(destBin, SINGBOX_TAG);
      console.log(`Ready: ${destBin}`);
    } finally {
      fs.rmSync(stagedBin, { force: true });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('fetch-singbox failed:', err?.message || err);
  process.exit(1);
});
