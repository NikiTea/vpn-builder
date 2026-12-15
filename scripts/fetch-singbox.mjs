import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const BIN_ROOT = path.join(ROOT, 'resources', 'bin');

const TARGETS = {
  'win-x64': {
    assetRe: /sing-box-[^-]+-windows-amd64\.zip$/,
    binName: 'sing-box.exe',
    archive: 'zip',
  },
  'mac-arm64': {
    assetRe: /sing-box-[^-]+-darwin-arm64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
  'mac-x64': {
    assetRe: /sing-box-[^-]+-darwin-amd64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
  'linux-x64': {
    assetRe: /sing-box-[^-]+-linux-amd64\.tar\.gz$/,
    binName: 'sing-box',
    archive: 'tar.gz',
  },
  'linux-arm64': {
    assetRe: /sing-box-[^-]+-linux-arm64\.tar\.gz$/,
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
    return targetArg.replace('--target=', '').split(',').filter(Boolean);
  }
  if (process.platform === 'win32') return ['win-x64'];
  if (process.platform === 'darwin') return ['mac-arm64', 'mac-x64'];
  if (process.platform === 'linux') return ['linux-x64', 'linux-arm64'];
  return [];
}

function findFileRecursive(dir, filename) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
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

async function downloadFile(url, dest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'vpn-builder-app' },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

async function fetchLatestRelease() {
  const headers = { 'User-Agent': 'vpn-builder-app' };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const relRes = await fetch('https://api.github.com/repos/SagerNet/sing-box/releases/latest', {
    headers,
  });
  if (relRes.ok) {
    return await relRes.json();
  }

  // Fallback without api.github.com (avoids unauthenticated IP rate limits on CI runners)
  console.log(`GitHub API returned HTTP ${relRes.status}, falling back to releases/latest redirect...`);
  const htmlRes = await fetch('https://github.com/SagerNet/sing-box/releases/latest', {
    headers: { 'User-Agent': 'vpn-builder-app' },
    redirect: 'follow',
  });
  if (!htmlRes.ok) {
    throw new Error(`Failed to fetch sing-box release: API HTTP ${relRes.status}, web HTTP ${htmlRes.status}`);
  }
  const match = htmlRes.url.match(/\/releases\/tag\/(v?([0-9]+\.[0-9]+\.[0-9]+[^\s/]*))$/);
  if (!match) {
    throw new Error(`Could not parse sing-box version from ${htmlRes.url}`);
  }
  const tag = match[1];
  const ver = match[2];
  return {
    tag_name: tag,
    assets: [
      {
        name: `sing-box-${ver}-windows-amd64.zip`,
        browser_download_url: `https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-windows-amd64.zip`,
      },
      {
        name: `sing-box-${ver}-darwin-arm64.tar.gz`,
        browser_download_url: `https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-darwin-arm64.tar.gz`,
      },
      {
        name: `sing-box-${ver}-darwin-amd64.tar.gz`,
        browser_download_url: `https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-darwin-amd64.tar.gz`,
      },
      {
        name: `sing-box-${ver}-linux-amd64.tar.gz`,
        browser_download_url: `https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-linux-amd64.tar.gz`,
      },
      {
        name: `sing-box-${ver}-linux-arm64.tar.gz`,
        browser_download_url: `https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-linux-arm64.tar.gz`,
      },
    ],
  };
}

async function main() {
  const wanted = currentTargets();
  if (wanted.length === 0) {
    console.log('No sing-box targets selected for platform', process.platform);
    return;
  }

  const missing = wanted.filter((t) => {
    const spec = TARGETS[t];
    return spec && !fs.existsSync(path.join(BIN_ROOT, t, spec.binName));
  });

  if (missing.length === 0) {
    console.log('sing-box binaries already present:', wanted.join(', '));
    return;
  }

  console.log('Fetching latest sing-box release metadata...');
  const release = await fetchLatestRelease();
  console.log(`Latest sing-box: ${release.tag_name}`);

  for (const target of missing) {
    const spec = TARGETS[target];
    const asset = release.assets.find((a) => spec.assetRe.test(a.name));
    if (!asset) {
      throw new Error(`No asset matching ${spec.assetRe} in ${release.tag_name}`);
    }

    const outDir = path.join(BIN_ROOT, target);
    const tmpDir = path.join(BIN_ROOT, `_tmp_${target}`);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });

    const archivePath = path.join(tmpDir, asset.name);
    console.log(`Downloading ${asset.name}...`);
    await downloadFile(asset.browser_download_url, archivePath);

    if (spec.archive === 'zip') {
      if (process.platform === 'win32') {
        execFileSync(
          'powershell',
          ['-NoProfile', '-Command', `Expand-Archive -Force -Path '${archivePath}' -DestinationPath '${tmpDir}'`],
          { stdio: 'inherit' }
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
    const destBin = path.join(outDir, spec.binName);
    fs.copyFileSync(foundBin, destBin);
    if (process.platform !== 'win32') {
      fs.chmodSync(destBin, 0o755);
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log(`Ready: ${destBin}`);
  }
}

main().catch((err) => {
  console.error('fetch-singbox failed:', err?.message || err);
  process.exit(1);
});
