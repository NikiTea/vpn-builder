import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import type { BuilderState, ProfileSummary } from '../shared/types';

export const DEFAULT_GCORE_NODES: Array<[string, string]> = [
  ['92.223.84.84', '1. Gcore NL (92.223)'],
  ['185.158.211.186', '2. Gcore PL (185.158)'],
  ['212.47.156.36', '3. Gcore FI (212.47)'],
  ['130.193.165.50', '4. Gcore BG (130.193)'],
  ['185.48.136.150', '5. Gcore PL (185.48)'],
];

function randomChars(charset: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[crypto.randomInt(charset.length)];
  }
  return out;
}

const LEGACY_PROFILE = 'default';
type ProfileIndex = { activeId: string; ids: string[] };
const validProfileId = (id: unknown): id is string => typeof id === 'string' && (id === LEGACY_PROFILE || /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id));
function profileIndexPath(): string { return path.join(app.getPath('userData'), 'profiles.json'); }
function readProfileIndex(): ProfileIndex {
  const file = profileIndexPath();
  if (!fs.existsSync(file)) return { activeId: LEGACY_PROFILE, ids: [LEGACY_PROFILE] };
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as ProfileIndex;
  if (!Array.isArray(data.ids) || !data.ids.every(validProfileId) || !data.ids.includes(LEGACY_PROFILE) || new Set(data.ids).size !== data.ids.length || !data.ids.includes(data.activeId)) throw new Error('Повреждён список VPN-профилей. Файл сохранён без изменений.');
  return data;
}
function writeProfileIndex(index: ProfileIndex): void {
  const file = profileIndexPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(index, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}
export function getActiveProfileId(): string { return readProfileIndex().activeId; }
export function getUserDataDir(id = getActiveProfileId()): string {
  if (!validProfileId(id)) throw new Error('Недопустимый профиль.');
  const root = app.getPath('userData');
  return id === LEGACY_PROFILE ? root : path.join(root, 'profiles', id);
}
export function getCfAuthDir(): string { return path.join(getUserDataDir(), 'cf-auth'); }
export function getStatePath(id = getActiveProfileId()): string { return path.join(getUserDataDir(id), 'state.json'); }
export function listProfiles(): ProfileSummary[] {
  const index = readProfileIndex();
  return index.ids.map((id, i) => {
    try {
      const state = decodeState(readDiskState(getStatePath(id))) as Partial<BuilderState> | null;
      return { id, label: state?.accEmail || `VPN ${i + 1}`, projectName: state?.projectName, ready: Boolean(state?.mainDomain && state?.gcoreDomain && !state?.pendingGcoreDomain) };
    } catch { return { id, label: `VPN ${i + 1} (недоступен)`, ready: false }; }
  });
}
export function activateProfile(id: string): void {
  const index = readProfileIndex();
  if (!index.ids.includes(id)) throw new Error('Профиль не найден.');
  // Validate target before changing the active pointer; never overwrite missing data.
  const file = getStatePath(id);
  if (!fs.existsSync(file)) throw new Error('Конфигурация профиля не найдена.');
  const target = decodeState(readDiskState(file));
  if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error('Конфигурация профиля недоступна.');
  writeProfileIndex({ ...index, activeId: id });
}
export function createProfile(): string {
  const index = readProfileIndex();
  loadState(); // Preserve / migrate the original profile before switching.
  const id = crypto.randomUUID();
  saveState(createInitialState(), id);
  writeProfileIndex({ activeId: id, ids: [...index.ids, id] });
  return id;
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
    autoReconnect: true,
    protectSystemProxy: false,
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

class StateDecryptionError extends Error {}

function readDiskState(filePath: string): unknown {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
}
function isEncryptedState(value: unknown): value is { encrypted: true; data: string } {
  return !!value && typeof value === 'object' && 'encrypted' in value && value.encrypted === true;
}
export function canEncryptState(): boolean {
  return Boolean(safeStorage?.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'));
}
function decodeState(value: unknown): unknown {
  if (!isEncryptedState(value)) return value;
  try {
    if (!canEncryptState()) throw new Error('keyring unavailable');
    return JSON.parse(safeStorage.decryptString(Buffer.from(value.data, 'base64')));
  } catch {
    throw new StateDecryptionError('Не удалось расшифровать state.json. Проверьте системное хранилище ключей; исходный файл сохранён.');
  }
}
export function loadState(): BuilderState {
  const filePath = getStatePath();
  if (fs.existsSync(filePath)) {
    try {
      const disk = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
      const raw = decodeState(disk);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        if (isEncryptedState(disk)) throw new StateDecryptionError('Повреждена защищённая конфигурация; исходный файл сохранён.');
        throw new Error('Invalid state root object');
      }
      const parsed = raw as Partial<BuilderState>;
      const initial = createInitialState();
      const hasValidNodes =
        Array.isArray(parsed.nodes) &&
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
      if (needsMigration || (canEncryptState() && !isEncryptedState(disk))) {
        try { saveState(merged); } catch { throw new StateDecryptionError('Не удалось сохранить миграцию конфигурации. Исходный файл сохранён.'); }
      }
      return merged;
    } catch (error) {
      if (error instanceof StateDecryptionError) throw error;
      lastCorruptBackupPath = backupCorruptStateFile(filePath);
    }
  }
  const fresh = createInitialState();
  saveState(fresh);
  return fresh;
}

export function saveState(state: BuilderState, id = getActiveProfileId()): void {
  const filePath = getStatePath(id);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  const payload = canEncryptState() ? { encrypted: true, data: safeStorage.encryptString(JSON.stringify(state)).toString('base64') } : state;
  if (!canEncryptState() && fs.existsSync(filePath) && isEncryptedState(readDiskState(filePath))) {
    throw new StateDecryptionError('Защищённое хранилище недоступно; запись отменена.');
  }
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

export function updateState(patch: Partial<BuilderState>): BuilderState {
  const current = loadState();
  const next: BuilderState = { ...current, ...patch };
  saveState(next);
  return next;
}

// Same-account backup restore; validate before replacing the current file.
export function restoreStateBackup(file: string): BuilderState {
  if (fs.statSync(file).size > 1024 * 1024) throw new Error('Слишком большой файл резервной копии.');
  const disk: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isEncryptedState(disk)) throw new Error('Ожидается зашифрованная резервная копия VPN Builder.');
  const restored = decodeState(disk) as BuilderState;
  if (!restored || typeof restored.projectName !== 'string' || typeof restored.vlUUID !== 'string' || typeof restored.trPass !== 'string' || typeof restored.securePath !== 'string' || !Array.isArray(restored.nodes) || !restored.nodes.every(n => Array.isArray(n) && typeof n[0] === 'string' && typeof n[1] === 'string')) throw new Error('Некорректная резервная копия.');
  const current = loadState();
  if (current.accId && restored.accId !== current.accId) throw new Error('Копия принадлежит другому аккаунту Cloudflare. Восстановите её в отдельном профиле.');
  saveState(restored);
  return restored;
}
