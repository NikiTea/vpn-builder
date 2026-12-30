import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const manifestPath = path.join(root, 'native', 'edge-probe', 'Cargo.toml');

function hasTool(cmd) {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function defaultTargetKey() {
  const osKey = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
  const archKey = process.arch === 'arm64' ? 'arm64' : 'x64';
  return `${osKey}-${archKey}`;
}

const RUST_TRIPLE = {
  'win-x64': 'x86_64-pc-windows-msvc',
  'mac-x64': 'x86_64-apple-darwin',
  'mac-arm64': 'aarch64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
};

function buildTarget(targetKey) {
  const isWin = targetKey.startsWith('win-');
  const binName = isWin ? 'edge-probe.exe' : 'edge-probe';
  const hostKey = defaultTargetKey();
  const triple = RUST_TRIPLE[targetKey];
  const cross = targetKey !== hostKey && Boolean(triple);

  if (cross) {
    if (!hasTool('rustup')) {
      console.warn(`[rust-probe] rustup unavailable for cross-target ${targetKey}; skipping.`);
      return;
    }
    execFileSync('rustup', ['target', 'add', triple], { stdio: 'inherit', windowsHide: true });
  }

  const args = ['build', '--release', '--manifest-path', manifestPath];
  if (cross && triple) {
    args.push('--target', triple);
  }
  console.log(`[rust-probe] Building edge-probe for ${targetKey}${cross ? ` (${triple})` : ''}...`);
  execFileSync('cargo', args, { stdio: 'inherit', windowsHide: true });

  const builtPath = cross && triple
    ? path.join(root, 'native', 'edge-probe', 'target', triple, 'release', binName)
    : path.join(root, 'native', 'edge-probe', 'target', 'release', binName);

  const destDir = path.join(root, 'resources', 'bin', targetKey);
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, binName);
  fs.copyFileSync(builtPath, destPath);
  if (!isWin) {
    try {
      fs.chmodSync(destPath, 0o755);
    } catch {}
  }
  const sizeKb = (fs.statSync(destPath).size / 1024).toFixed(1);
  console.log(`[rust-probe] Copied ${destPath} (${sizeKb} KB)`);
}

function main() {
  if (!fs.existsSync(manifestPath)) {
    console.warn('[rust-probe] Cargo.toml not found, skipping.');
    return;
  }
  if (!hasTool('cargo')) {
    console.warn('[rust-probe] cargo not found on PATH — skipping native edge-probe build (JS fallback will be used).');
    return;
  }
  const rawTargets = (process.env.SINGBOX_TARGETS || '').trim();
  const targets = rawTargets
    ? rawTargets.split(',').map((t) => t.trim()).filter(Boolean)
    : [defaultTargetKey()];

  for (const targetKey of targets) {
    try {
      buildTarget(targetKey);
    } catch (err) {
      console.warn(`[rust-probe] Failed to build for ${targetKey}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

main();
