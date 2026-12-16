import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BuilderState } from '../shared/types';

export const DEFAULT_GCORE_NODES: Array<[string, string]> = [
  ['92.223.84.84', '1. Gcore NL (92.223)'],
  ['185.158.211.186', '2. Gcore PL (185.158)'],
  ['212.47.156.36', '3. Gcore FI (212.47)'],
  ['130.193.165.50', '4. Gcore BG (130.193)'],
  ['185.48.136.150', '5. Gcore PL (185.48)'],
];

function randomChars(charset: string, length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[bytes[i] % charset.length];
  }
  return out;
}

export function getUserDataDir(): string {
  return app.getPath('userData');
}

export function getCfAuthDir(): string {
  return path.join(getUserDataDir(), 'cf-auth');
}

export function getStatePath(): string {
  return path.join(getUserDataDir(), 'state.json');
}

export function createInitialState(): BuilderState {
  return {
    projectName: `weather-notes-${randomChars('abcdefghijklmnopqrstuvwxyz0123456789', 6)}`,
    vlUUID: crypto.randomUUID(),
    trPass: randomChars(
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@$&*_-+;:,.' ,
      24
    ),
    securePath: randomChars(
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
      20
    ),
    nodes: DEFAULT_GCORE_NODES.map(([ip, name]) => [ip, name]),
    tgProxyPort: 10808,
    tgProxyLan: false,
    tgProxyUser: `tg${randomChars('abcdefghijklmnopqrstuvwxyz0123456789', 6)}`,
    tgProxyPass: randomChars('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 14),
  };
}

let lastCorruptBackupPath: string | null = null;

export function consumeCorruptStateBackup(): string | null {
  const backup = lastCorruptBackupPath;
  lastCorruptBackupPath = null;
  return backup;
}

function backupCorruptStateFile(filePath: string): string | null {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(path.dirname(filePath), `state.corrupt.${stamp}.json`);
    fs.copyFileSync(filePath, backupPath);
    return backupPath;
  } catch {
    return null;
  }
}

export function loadState(): BuilderState {
  const filePath = getStatePath();
  if (fs.existsSync(filePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Invalid state root object');
      }
      const parsed = raw as Partial<BuilderState>;
      const initial = createInitialState();
      const hasValidNodes =
        Array.isArray(parsed.nodes) &&
        parsed.nodes.length > 0 &&
        parsed.nodes.every(
          (item) => Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string'
        );
      const merged: BuilderState = {
        ...initial,
        ...parsed,
        nodes: hasValidNodes ? parsed.nodes! : initial.nodes,
      };
      const needsMigration =
        !hasValidNodes ||
        !parsed.projectName ||
        !parsed.vlUUID ||
        !parsed.trPass ||
        !parsed.securePath ||
        !parsed.tgProxyUser ||
        !parsed.tgProxyPass ||
        parsed.tgProxyPort === undefined;
      if (needsMigration) {
        saveState(merged);
      }
      return merged;
    } catch {
      lastCorruptBackupPath = backupCorruptStateFile(filePath);
    }
  }
  const fresh = createInitialState();
  saveState(fresh);
  return fresh;
}

export function saveState(state: BuilderState): void {
  const filePath = getStatePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function updateState(patch: Partial<BuilderState>): BuilderState {
  const current = loadState();
  const next: BuilderState = { ...current, ...patch };
  saveState(next);
  return next;
}
