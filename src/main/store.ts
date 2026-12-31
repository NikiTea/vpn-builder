import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import type { BuilderState, ProfileOverviewItem, ProfileSummary } from '../shared/types';
import { decryptPortableBackup, encryptPortableBackup, normalizeNameServers } from './cryptoBackup';
export { normalizeNameServers };

export const DEFAULT_GCORE_NODES: Array<[string, string]> = [
  ['92.223.84.84', '🇳🇱 Нидерланды (Амстердам)'],
  ['93.123.17.183', '🇳🇱 Нидерланды 2 (Амстердам)'],
  ['92.223.40.17', '🇩🇪 Германия (Франкфурт)'],
  ['92.223.124.32', '🇩🇪 Германия 2 (Франкфурт)'],
  ['217.195.193.13', '🇩🇪 Германия (Мюнхен)'],
  ['85.234.77.12', '🇬🇧 Великобритания (Манчестер)'],
  ['185.158.211.186', '🇵🇱 Польша (Варшава)'],
  ['185.48.136.150', '🇵🇱 Польша 2 (Варшава)'],
  ['82.158.113.5', '🇫🇷 Франция (Марсель)'],
  ['109.61.122.6', '🇮🇹 Италия (Рим)'],
  ['92.223.118.11', '🇺🇸 США (Вирджиния)'],
  ['85.234.75.17', '🇺🇸 США (Чикаго)'],
  ['92.223.107.152', '🇺🇸 США (Майами)'],
  ['202.78.171.11', '🇺🇸 США (Лос-Анджелес)'],
  ['92.223.116.244', '🇸🇬 Сингапур'],
  ['31.184.207.9', '🇯🇵 Япония (Осака)'],
  ['95.85.92.7', '🇧🇷 Бразилия (Рио)'],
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
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Повреждён список VPN-профилей. Файл сохранён без изменений.');
  }
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    !Array.isArray((data as ProfileIndex).ids) ||
    !(data as ProfileIndex).ids.every(validProfileId) ||
    !(data as ProfileIndex).ids.includes(LEGACY_PROFILE) ||
    new Set((data as ProfileIndex).ids).size !== (data as ProfileIndex).ids.length ||
    !(data as ProfileIndex).ids.includes((data as ProfileIndex).activeId)
  ) {
    throw new Error('Повреждён список VPN-профилей. Файл сохранён без изменений.');
  }
  return data as ProfileIndex;
}
function safeRemoveFile(filePath: string): void {
  try {
    if (typeof fs.rmSync === 'function') {
      fs.rmSync(filePath, { force: true });
    } else if (typeof fs.unlinkSync === 'function') {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort temp cleanup
  }
}

function makeUniqueTmpPath(filePath: string): string {
  return `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
}

const storeQueues = new Map<string, Promise<unknown>>();
function serializeStore<T>(profileId: string, action: () => Promise<T>): Promise<T> {
  const prev = storeQueues.get(profileId) ?? Promise.resolve();
  const result = prev.then(action, action);
  const tail = result.catch(() => {});
  storeQueues.set(profileId, tail);
  void tail.finally(() => {
    if (storeQueues.get(profileId) === tail) {
      storeQueues.delete(profileId);
    }
  });
  return result;
}

function writeProfileIndex(index: ProfileIndex): void {
  const file = profileIndexPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmpPath = makeUniqueTmpPath(file);
  let renamed = false;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(index, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, file);
    renamed = true;
  } finally {
    if (!renamed) safeRemoveFile(tmpPath);
  }
}
export function getActiveProfileId(): string { return readProfileIndex().activeId; }
export function getUserDataDir(id = getActiveProfileId()): string {
  if (!validProfileId(id)) throw new Error('Недопустимый профиль.');
  const root = app.getPath('userData');
  return id === LEGACY_PROFILE ? root : path.join(root, 'profiles', id);
}
export function getCfAuthDir(): string { return path.join(getUserDataDir(), 'cf-auth'); }
export function getStatePath(id = getActiveProfileId()): string { return path.join(getUserDataDir(id), 'state.json'); }
// The wizard needs an isolated workspace before sign-in. Generated secrets and
// default nodes alone do not turn that workspace into a saved VPN.
function isEmptyDraft(id: string, state: Partial<BuilderState> | null): boolean {
  if (!state) return !fs.existsSync(getStatePath(id));
  const auth = path.join(getUserDataDir(id), 'cf-auth');
  return !state.customDomain && !state.zoneId && !state.accEmail && !state.accId && !state.cfAccountId && !state.cfApiToken &&
    !state.mainDomain && !state.gcoreDomain && !state.pendingGcoreDomain && !state.kvNamespaceId &&
    !fs.existsSync(path.join(auth, 'oauth-vault.json')) &&
    !fs.existsSync(path.join(auth, '.wrangler', 'config', 'default.toml'));
}

export async function listProfiles(): Promise<ProfileSummary[]> {
  const index = readProfileIndex();
  const out: ProfileSummary[] = [];
  for (let i = 0; i < index.ids.length; i++) {
    const id = index.ids[i];
    try {
      const decoded = await decodeState(readDiskState(getStatePath(id)));
      const state = decoded.data as Partial<BuilderState> | null;
      if (isEmptyDraft(id, state)) continue;
      out.push({
        id,
        label: state?.accEmail || `VPN ${out.length + 1}`,
        projectName: state?.projectName,
        ready: Boolean(state?.mainDomain && state?.gcoreDomain && !state?.pendingGcoreDomain),
      });
    } catch {
      out.push({ id, label: `VPN ${i + 1} (недоступен)`, ready: false });
    }
  }
  return out;
}

export async function listProfilesDetailed(): Promise<ProfileOverviewItem[]> {
  const index = readProfileIndex();
  const out: ProfileOverviewItem[] = [];
  for (let i = 0; i < index.ids.length; i++) {
    const id = index.ids[i];
    try {
      const decoded = await decodeState(readDiskState(getStatePath(id)));
      const raw = decoded.data as Partial<BuilderState> | null;
      if (isEmptyDraft(id, raw)) continue;
      const gcoreDomain = typeof raw?.gcoreDomain === 'string' ? raw.gcoreDomain.trim() : '';
      const securePath = typeof raw?.securePath === 'string' ? raw.securePath.trim() : '';
      const mainDomain = typeof raw?.mainDomain === 'string' ? raw.mainDomain.trim() : '';
      const nodesCount = Array.isArray(raw?.nodes) ? raw.nodes.length : 0;
      const ready = Boolean(mainDomain && gcoreDomain && securePath && !raw?.pendingGcoreDomain && nodesCount > 0);
      out.push({
        id,
        label: raw?.accEmail || `VPN ${out.length + 1}`,
        accEmail: raw?.accEmail,
        projectName: raw?.projectName,
        gcoreDomain: gcoreDomain || undefined,
        mainDomain: mainDomain || undefined,
        nodesCount,
        ready,
        active: id === index.activeId,
        subscriptionUrl: ready ? `https://${gcoreDomain}/${securePath}/gcore` : undefined,
      });
    } catch {
      out.push({
        id,
        label: `VPN ${i + 1} (недоступен)`,
        nodesCount: 0,
        ready: false,
        active: id === index.activeId,
      });
    }
  }
  return out;
}

export async function loadAllReadyProfiles(): Promise<Array<{ id: string; label: string; state: BuilderState }>> {
  const index = readProfileIndex();
  const out: Array<{ id: string; label: string; state: BuilderState }> = [];
  for (let i = 0; i < index.ids.length; i++) {
    const id = index.ids[i];
    try {
      const filePath = getStatePath(id);
      if (!fs.existsSync(filePath)) continue;
      const decoded = await decodeState(readDiskState(filePath));
      if (!decoded.data || typeof decoded.data !== 'object' || Array.isArray(decoded.data)) continue;
      const { state } = normalizeBuilderState(decoded.data as Record<string, unknown>);
      const ready = Boolean(
        state.mainDomain &&
        state.gcoreDomain?.trim() &&
        state.securePath &&
        !state.pendingGcoreDomain &&
        Array.isArray(state.nodes) &&
        state.nodes.length > 0
      );
      if (ready) {
        out.push({ id, label: state.accEmail || `VPN ${i + 1}`, state });
      }
    } catch {
      // Skip unreadable profile
    }
  }
  return out;
}
export async function activateProfile(id: string): Promise<void> {
  const index = readProfileIndex();
  if (!index.ids.includes(id)) throw new Error('Профиль не найден.');
  // Validate target before changing the active pointer; never overwrite missing data.
  const file = getStatePath(id);
  if (!fs.existsSync(file)) throw new Error('Конфигурация профиля не найдена.');
  const { data: target } = await decodeState(readDiskState(file));
  if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error('Конфигурация профиля недоступна.');
  writeProfileIndex({ ...index, activeId: id });
}
export async function createProfile(): Promise<string> {
  const index = readProfileIndex();
  await loadState(); // Preserve / migrate the original profile before switching.
  for (const draftId of index.ids) {
    if (draftId === index.activeId || draftId === LEGACY_PROFILE || !fs.existsSync(getStatePath(draftId))) continue;
    try {
      const { data } = await decodeState(readDiskState(getStatePath(draftId)));
      if (!data || !isEmptyDraft(draftId, data as Partial<BuilderState>)) continue;
      await activateProfile(draftId);
      return draftId;
    } catch {
      // Never reuse an unreadable workspace.
    }
  }
  const id = crypto.randomUUID();
  await saveState(createInitialState(), id);
  writeProfileIndex({ activeId: id, ids: [...index.ids, id] });
  return id;
}

export async function deleteInactiveProfile(id: string): Promise<boolean> {
  if (!validProfileId(id)) throw new Error('Недопустимый профиль.');
  return serializeStore(id, async () => {
    const index = readProfileIndex();
    if (index.activeId === id || !index.ids.includes(id)) throw new Error('Проверьте выбранный профиль.');
    const root = app.getPath('userData');
    const dir = getUserDataDir(id);
    // The original profile shares its directory with Electron and all other profiles.
    const sources = id === LEGACY_PROFILE
      ? ['state.json', 'cf-auth', 'clean-browser-profile', 'created-resources.json'].map(name => path.join(root, name))
      : [dir];
    if (id !== LEGACY_PROFILE && fs.lstatSync(path.dirname(dir)).isSymbolicLink()) {
      throw new Error('Недопустимый каталог профилей.');
    }
    const staging = fs.mkdtempSync(path.join(root, '.delete-profile-'));
    const moved: Array<[string, string]> = [];
    try {
      for (const source of sources) {
        if (!fs.existsSync(source)) continue;
        const destination = path.join(staging, path.basename(source));
        fs.renameSync(source, destination);
        moved.push([source, destination]);
      }
      // Keep the legacy slot reserved so older app versions can read the index.
      if (id !== LEGACY_PROFILE) writeProfileIndex({ ...index, ids: index.ids.filter(key => key !== id) });
    } catch (error) {
      for (const [source, destination] of moved.reverse()) fs.renameSync(destination, source);
      fs.rmdirSync(staging);
      throw error;
    }
    // The index is committed. Never switch back to a partially erased profile.
    try {
      await fs.promises.rm(staging, { recursive: true, force: true, maxRetries: 3 });
      return true;
    } catch {
      return false;
    }
  });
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
    dnsUpstream: 'adguard',
    strictTls13: true,
    utlsFingerprint: 'chrome',
    tlsFragment: 'off',
    adBlock: true,
    splitMode: 'all',
    directDomains: [],
    vpnDomains: [],
    connectionMode: 'proxy',
    connectionModeConfirmed: false,
    showTelegramOnHome: false,
    minimizeToTray: true,
    autoStart: false,
    directApps: [],
    appsSplitMode: 'exclude',
    autoFailoverIp: true,
    autoFailoverProfile: false,
    killSwitch: false,
    notifications: true,
    hotkey: 'CommandOrControl+Shift+V',
    language: 'auto',
    theme: 'dark',
    backgroundWaves: 'auto',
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
    if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
      try {
        fs.chmodSync(backupPath, 0o600);
      } catch {
        // Best-effort permission hardening
      }
    }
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
export async function canEncryptState(): Promise<boolean> {
  if (typeof safeStorage?.isAsyncEncryptionAvailable !== 'function') return false;
  const available = await safeStorage.isAsyncEncryptionAvailable();
  if (!available) return false;
  if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
    return safeStorage.getSelectedStorageBackend() !== 'basic_text';
  }
  return true;
}
async function decodeState(value: unknown): Promise<{ data: unknown; shouldReEncrypt: boolean }> {
  if (!isEncryptedState(value)) return { data: value, shouldReEncrypt: false };
  try {
    if (!(await canEncryptState())) throw new Error('keyring unavailable');
    const decrypted = await safeStorage.decryptStringAsync(Buffer.from(value.data, 'base64'));
    return {
      data: JSON.parse(decrypted.result),
      shouldReEncrypt: Boolean(decrypted.shouldReEncrypt),
    };
  } catch {
    throw new StateDecryptionError('Не удалось расшифровать state.json. Проверьте системное хранилище ключей; исходный файл сохранён.');
  }
}
const OPTIONAL_STRING_FIELDS = [
  'kvNamespaceId',
  'guestWorkerVersion',
  'mainDomain',
  'customDomain',
  'zoneId',
  'gcoreDomain',
  'pendingGcoreDomain',
  'accEmail',
  'accId',
  'selectedNodeTag',
  'subscriptionTitle',
  'chainProxyUrl',
  'cfApiToken',
  'cfAccountId',
] as const;

const ALLOWED_STATE_KEYS = new Set<string>([
  'projectName',
  'vlUUID',
  'trPass',
  'securePath',
  'nodes',
  'autoReconnect',
  'protectSystemProxy',
  'tgProxyPort',
  'tgProxyLan',
  'tgProxyUser',
  'tgProxyPass',
  'dnsUpstream',
  'strictTls13',
  'utlsFingerprint',
  'tlsFragment',
  'adBlock',
  'splitMode',
  'directDomains',
  'vpnDomains',
  'connectionMode',
  'connectionModeConfirmed',
  'showTelegramOnHome',
  'lastUpdateCheck',
  'minimizeToTray',
  'autoStart',
  'directApps',
  'appsSplitMode',
  'autoFailoverIp',
  'autoFailoverProfile',
  'killSwitch',
  'notifications',
  'hotkey',
  'language',
  'theme',
  'backgroundWaves',
  'nameServers',
  ...OPTIONAL_STRING_FIELDS,
]);

const VALID_DNS_UPSTREAMS = new Set(['cloudflare', 'quad9', 'adguard']);
const VALID_UTLS_FINGERPRINTS = new Set(['chrome', 'firefox', 'safari', 'randomized']);
const VALID_TLS_FRAGMENTS = new Set(['off', 'fragment', 'record']);
const VALID_SPLIT_MODES = new Set(['all', 'foreign', 'sites']);
const VALID_APPS_SPLIT_MODES = new Set(['exclude', 'include']);
const VALID_CONNECTION_MODES = new Set(['proxy', 'tun']);
const VALID_LANGUAGES = new Set(['auto', 'ru', 'en']);
const VALID_THEMES = new Set(['dark', 'light', 'system']);
const VALID_BACKGROUND_WAVES = new Set(['auto', 'on', 'off']);
const DIRECT_DOMAIN_RE = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export function normalizeDirectApps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().replace(/[\r\n\0]+/g, '');
    if (!cleaned || cleaned.length > 260) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 100) break;
  }
  return out;
}

export function normalizeDirectDomains(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^\.+|\.+$/g, '').replace(/^\*\./, '');
    if (!cleaned || cleaned.length > 253 || !DIRECT_DOMAIN_RE.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 200) break;
  }
  return out;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return  Object.hasOwn(obj, key);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

function isValidNodeEntry(item: unknown): item is [string, string] {
  return (
    Array.isArray(item) &&
    item.length === 2 &&
    typeof item[0] === 'string' &&
    typeof item[1] === 'string' &&
    item[0].trim().length > 0 &&
    item[0].trim().length <= 253 &&
    !/[\r\n\0\s]/.test(item[0].trim()) &&
    !/[\r\n\0]/.test(item[1])
  );
}

function isValidNodeList(value: unknown): value is Array<[string, string]> {
  return Array.isArray(value) && value.every(isValidNodeEntry);
}

const VALID_PROJECT_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;
const VALID_DOMAIN_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function normalizeBuilderState(
  raw: Record<string, unknown>,
  initial: BuilderState = createInitialState()
): { state: BuilderState; migrated: boolean } {
  let migrated = Object.keys(raw).some((key) => !ALLOWED_STATE_KEYS.has(key));

  const pickRequiredString = (key: 'projectName' | 'vlUUID' | 'trPass' | 'securePath' | 'tgProxyUser' | 'tgProxyPass'): string => {
    const val = hasOwn(raw, key) ? raw[key] : undefined;
    if (isNonEmptyString(val)) {
      if (key === 'projectName' && !VALID_PROJECT_NAME_RE.test(val)) {
        migrated = true;
        return initial.projectName;
      }
      return val;
    }
    migrated = true;
    return initial[key]!;
  };

  const pickBoolean = (
    key:
      | 'autoReconnect'
      | 'protectSystemProxy'
      | 'tgProxyLan'
      | 'strictTls13'
      | 'adBlock'
      | 'minimizeToTray'
      | 'autoStart'
      | 'autoFailoverIp'
      | 'autoFailoverProfile'
      | 'killSwitch'
      | 'notifications'
      | 'showTelegramOnHome'
  ): boolean => {
    const val = hasOwn(raw, key) ? raw[key] : undefined;
    if (typeof val === 'boolean') return val;
    migrated = true;
    return initial[key]!;
  };

  const rawNodes = hasOwn(raw, 'nodes') ? raw.nodes : undefined;
  let normalizedNodes: Array<[string, string]>;
  if (Array.isArray(rawNodes)) {
    if (rawNodes.length === 0) {
      normalizedNodes = [];
    } else {
      const validEntries = rawNodes
        .filter(isValidNodeEntry)
        .map(([ip, name]) => [ip.trim(), name] as [string, string]);
      if (validEntries.length !== rawNodes.length) {
        migrated = true;
      }
      normalizedNodes = validEntries.length > 0 ? validEntries : initial.nodes;
    }
  } else {
    migrated = true;
    normalizedNodes = initial.nodes;
  }

  const rawPort = hasOwn(raw, 'tgProxyPort') ? raw.tgProxyPort : undefined;
  const validPort = isValidPort(rawPort);
  if (!validPort) migrated = true;

  const rawDns = hasOwn(raw, 'dnsUpstream') ? raw.dnsUpstream : undefined;
  const validDns = typeof rawDns === 'string' && VALID_DNS_UPSTREAMS.has(rawDns);
  if (!validDns) migrated = true;

  const rawUtls = hasOwn(raw, 'utlsFingerprint') ? raw.utlsFingerprint : undefined;
  const validUtls = typeof rawUtls === 'string' && VALID_UTLS_FINGERPRINTS.has(rawUtls);
  if (!validUtls) migrated = true;

  const rawFragment = hasOwn(raw, 'tlsFragment') ? raw.tlsFragment : undefined;
  const validFragment = typeof rawFragment === 'string' && VALID_TLS_FRAGMENTS.has(rawFragment);
  if (!validFragment) migrated = true;

  const rawSplit = hasOwn(raw, 'splitMode') ? raw.splitMode : undefined;
  const validSplit = typeof rawSplit === 'string' && VALID_SPLIT_MODES.has(rawSplit);
  if (!validSplit) migrated = true;

  const rawConnMode = hasOwn(raw, 'connectionMode') ? raw.connectionMode : undefined;
  const validConnMode = typeof rawConnMode === 'string' && VALID_CONNECTION_MODES.has(rawConnMode);
  if (!validConnMode) migrated = true;

  const rawConnModeConfirmed = hasOwn(raw, 'connectionModeConfirmed') ? raw.connectionModeConfirmed : undefined;
  let connectionModeConfirmed: boolean;
  if (typeof rawConnModeConfirmed === 'boolean') {
    connectionModeConfirmed = rawConnModeConfirmed;
  } else if (validConnMode) {
    // Legacy profile already has an explicit saved mode; keep it without prompting on first run.
    connectionModeConfirmed = true;
    migrated = true;
  } else {
    connectionModeConfirmed = false;
    migrated = true;
  }

  const rawDirect = hasOwn(raw, 'directDomains') ? raw.directDomains : undefined;
  const normalizedDirect = normalizeDirectDomains(rawDirect);
  if (!Array.isArray(rawDirect) || normalizedDirect.length !== rawDirect.length) migrated = true;

  const rawDirectApps = hasOwn(raw, 'directApps') ? raw.directApps : undefined;
  const normalizedDirectApps = normalizeDirectApps(rawDirectApps);
  if (!Array.isArray(rawDirectApps) || normalizedDirectApps.length !== rawDirectApps.length) migrated = true;

  const rawAppsSplit = hasOwn(raw, 'appsSplitMode') ? raw.appsSplitMode : undefined;
  const validAppsSplit = typeof rawAppsSplit === 'string' && VALID_APPS_SPLIT_MODES.has(rawAppsSplit);
  if (!validAppsSplit) migrated = true;

  const rawLanguage = hasOwn(raw, 'language') ? raw.language : undefined;
  const validLanguage = typeof rawLanguage === 'string' && VALID_LANGUAGES.has(rawLanguage);
  if (!validLanguage) migrated = true;

  const rawTheme = hasOwn(raw, 'theme') ? raw.theme : undefined;
  const validTheme = typeof rawTheme === 'string' && VALID_THEMES.has(rawTheme);
  if (!validTheme) migrated = true;

  const rawBackgroundWaves = hasOwn(raw, 'backgroundWaves') ? raw.backgroundWaves : undefined;
  const validBackgroundWaves = typeof rawBackgroundWaves === 'string' && VALID_BACKGROUND_WAVES.has(rawBackgroundWaves);
  if (!validBackgroundWaves) migrated = true;

  const rawHotkey = hasOwn(raw, 'hotkey') ? raw.hotkey : undefined;
  const validHotkey = typeof rawHotkey === 'string' && rawHotkey.length <= 64 && !/[\r\n\0]/.test(rawHotkey);
  if (!validHotkey) migrated = true;

  const state: BuilderState = {
    projectName: pickRequiredString('projectName'),
    vlUUID: pickRequiredString('vlUUID'),
    trPass: pickRequiredString('trPass'),
    securePath: pickRequiredString('securePath'),
    nodes: normalizedNodes,
    autoReconnect: pickBoolean('autoReconnect'),
    protectSystemProxy: pickBoolean('protectSystemProxy'),
    tgProxyPort: validPort ? rawPort : initial.tgProxyPort,
    tgProxyLan: pickBoolean('tgProxyLan'),
    tgProxyUser: pickRequiredString('tgProxyUser'),
    tgProxyPass: pickRequiredString('tgProxyPass'),
    dnsUpstream: validDns ? (rawDns as BuilderState['dnsUpstream']) : initial.dnsUpstream,
    strictTls13: pickBoolean('strictTls13'),
    utlsFingerprint: validUtls ? (rawUtls as BuilderState['utlsFingerprint']) : initial.utlsFingerprint,
    tlsFragment: validFragment ? (rawFragment as BuilderState['tlsFragment']) : initial.tlsFragment,
    adBlock: pickBoolean('adBlock'),
    splitMode: validSplit ? (rawSplit as BuilderState['splitMode']) : initial.splitMode,
    directDomains: Array.isArray(rawDirect) ? normalizedDirect : initial.directDomains,
    vpnDomains: normalizeDirectDomains(hasOwn(raw, 'vpnDomains') ? raw.vpnDomains : undefined),
    connectionMode: validConnMode ? (rawConnMode as BuilderState['connectionMode']) : initial.connectionMode,
    connectionModeConfirmed,
    showTelegramOnHome: pickBoolean('showTelegramOnHome'),
    minimizeToTray: pickBoolean('minimizeToTray'),
    autoStart: pickBoolean('autoStart'),
    directApps: Array.isArray(rawDirectApps) ? normalizedDirectApps : initial.directApps,
    appsSplitMode: validAppsSplit ? (rawAppsSplit as BuilderState['appsSplitMode']) : initial.appsSplitMode,
    autoFailoverIp: pickBoolean('autoFailoverIp'),
    autoFailoverProfile: pickBoolean('autoFailoverProfile'),
    killSwitch: pickBoolean('killSwitch'),
    notifications: pickBoolean('notifications'),
    hotkey: validHotkey ? rawHotkey.trim() : initial.hotkey,
    language: validLanguage ? (rawLanguage as BuilderState['language']) : initial.language,
    theme: validTheme ? (rawTheme as BuilderState['theme']) : initial.theme,
    backgroundWaves: validBackgroundWaves ? (rawBackgroundWaves as BuilderState['backgroundWaves']) : initial.backgroundWaves,
  };

  if (hasOwn(raw, 'lastUpdateCheck') && raw.lastUpdateCheck !== undefined) {
    const val = raw.lastUpdateCheck;
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      state.lastUpdateCheck = Math.floor(val);
    } else {
      migrated = true;
    }
  }

  for (const key of OPTIONAL_STRING_FIELDS) {
    if (!hasOwn(raw, key) || raw[key] === undefined) continue;
    const val = raw[key];
    if (typeof val === 'string') {
      if (key === 'gcoreDomain' || key === 'pendingGcoreDomain') {
        const trimmed = val.trim();
        if (trimmed === '') {
          state[key] = '';
          if (trimmed !== val) migrated = true;
        } else if (trimmed.length <= 253 && VALID_DOMAIN_HOST_RE.test(trimmed)) {
          state[key] = trimmed;
          if (trimmed !== val) migrated = true;
        } else {
          migrated = true;
        }
      } else if (key === 'cfAccountId') {
        const trimmed = val.trim();
        if (trimmed === '') {
          migrated = true;
        } else if (/^[a-z0-9_-]{1,128}$/i.test(trimmed)) {
          state[key] = trimmed;
          if (trimmed !== val) migrated = true;
        } else {
          migrated = true;
        }
      } else {
        state[key] = val;
      }
    } else {
      migrated = true;
    }
  }

  if (hasOwn(raw, 'nameServers') && raw.nameServers !== undefined) {
    const normalized = normalizeNameServers(raw.nameServers);
    if (normalized) {
      state.nameServers = normalized;
    } else {
      migrated = true;
    }
  }

  return { state, migrated };
}

function hasRequiredBackupFields(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  return (
    isNonEmptyString(hasOwn(raw, 'projectName') ? raw.projectName : undefined) &&
    isNonEmptyString(hasOwn(raw, 'vlUUID') ? raw.vlUUID : undefined) &&
    isNonEmptyString(hasOwn(raw, 'trPass') ? raw.trPass : undefined) &&
    isNonEmptyString(hasOwn(raw, 'securePath') ? raw.securePath : undefined) &&
    isValidNodeList(hasOwn(raw, 'nodes') ? raw.nodes : undefined)
  );
}

async function saveStateUnlocked(state: BuilderState, id: string): Promise<void> {
  const filePath = getStatePath(id);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = makeUniqueTmpPath(filePath);
  const canEncrypt = await canEncryptState();
  const payload = canEncrypt
    ? { encrypted: true, data: (await safeStorage.encryptStringAsync(JSON.stringify(state))).toString('base64') }
    : state;
  if (!canEncrypt && fs.existsSync(filePath)) {
    let existingRaw: string;
    try {
      existingRaw = fs.readFileSync(filePath, 'utf8');
    } catch {
      throw new StateDecryptionError('Не удалось проверить существующий state.json; запись в открытом виде отменена.');
    }
    let existingDisk: unknown = null;
    try {
      existingDisk = JSON.parse(existingRaw);
    } catch {
      existingDisk = null;
    }
    if (isEncryptedState(existingDisk)) {
      throw new StateDecryptionError('Защищённое хранилище недоступно; запись отменена.');
    }
  }
  let renamed = false;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    renamed = true;
  } finally {
    if (!renamed) safeRemoveFile(tmpPath);
  }
}

async function loadStateUnlocked(id: string): Promise<BuilderState> {
  const filePath = getStatePath(id);
  if (fs.existsSync(filePath)) {
    let rawText: string | null = null;
    try {
      rawText = fs.readFileSync(filePath, 'utf8');
    } catch (readErr) {
      const code = (readErr as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        // Transient or permission FS error (EBUSY/EPERM/EACCES): never treat as corrupt or wipe state.json.
        throw readErr;
      }
    }
    if (rawText !== null) {
      try {
        const disk = JSON.parse(rawText) as unknown;
        const { data: raw, shouldReEncrypt } = await decodeState(disk);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          if (isEncryptedState(disk)) throw new StateDecryptionError('Повреждена защищённая конфигурация; исходный файл сохранён.');
          throw new Error('Invalid state root object');
        }
        const { state: merged, migrated } = normalizeBuilderState(raw as Record<string, unknown>);
        const canEncrypt = await canEncryptState();
        if (migrated || shouldReEncrypt || (canEncrypt && !isEncryptedState(disk))) {
          try { await saveStateUnlocked(merged, id); } catch { throw new StateDecryptionError('Не удалось сохранить миграцию конфигурации. Исходный файл сохранён.'); }
        }
        return merged;
      } catch (error) {
        if (error instanceof StateDecryptionError) throw error;
        const backupPath = backupCorruptStateFile(filePath);
        if (!backupPath) {
          throw new StateDecryptionError('Обнаружен повреждённый state.json, но не удалось создать его резервную копию; перезапись отменена.');
        }
        lastCorruptBackupPath = backupPath;
      }
    }
  }
  const fresh = createInitialState();
  await saveStateUnlocked(fresh, id);
  return fresh;
}

export async function loadState(): Promise<BuilderState> {
  const id = getActiveProfileId();
  return serializeStore(id, () => loadStateUnlocked(id));
}

export async function saveState(state: BuilderState, id = getActiveProfileId()): Promise<void> {
  return serializeStore(id, () => saveStateUnlocked(state, id));
}

export async function updateState(patch: Partial<BuilderState>): Promise<BuilderState> {
  const id = getActiveProfileId();
  return serializeStore(id, async () => {
    const current = await loadStateUnlocked(id);
    const next: BuilderState = { ...current, ...patch };
    await saveStateUnlocked(next, id);
    return next;
  });
}

export async function rotateProfileSecrets(): Promise<BuilderState> {
  return updateState({
    vlUUID: crypto.randomUUID(),
    trPass: randomChars(
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@$&*_-+;:,.' ,
      24
    ),
    securePath: randomChars(
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
      20
    ),
    tgProxyUser: `tg${randomChars('abcdefghijklmnopqrstuvwxyz0123456789', 6)}`,
    tgProxyPass: randomChars('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 14),
  });
}

export async function exportPortableBackup(passphrase: string): Promise<string> {
  const state = await loadState();
  return encryptPortableBackup(state, passphrase);
}

export async function importPortableBackup(rawJson: string, passphrase: string): Promise<BuilderState> {
  const decrypted = decryptPortableBackup(rawJson, passphrase);
  if (!hasRequiredBackupFields(decrypted)) {
    throw new Error('Резервная копия повреждена: некорректная структура профиля.');
  }
  const { state: restored } = normalizeBuilderState(decrypted);
  const id = getActiveProfileId();
  return serializeStore(id, async () => {
    const current = await loadStateUnlocked(id);
    if (current.accId && restored.accId !== current.accId) {
      throw new Error('Копия принадлежит другому аккаунту Cloudflare. Восстановите её в отдельном профиле.');
    }
    await saveStateUnlocked(restored, id);
    return restored;
  });
}

// Same-account backup restore; validate before replacing the current file.
export async function restoreStateBackup(file: string): Promise<BuilderState> {
  const stat = fs.statSync(file);
  if (typeof stat.isFile === 'function' && !stat.isFile()) {
    throw new Error('Выбранный путь не является файлом резервной копии.');
  }
  if (stat.size > 1024 * 1024) throw new Error('Слишком большой файл резервной копии.');
  let disk: unknown;
  try {
    disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Некорректный формат файла резервной копии (ожидается JSON).');
  }
  if (!isEncryptedState(disk)) throw new Error('Ожидается зашифрованная резервная копия VPN Builder.');
  const { data: rawRestored } = await decodeState(disk);
  if (!hasRequiredBackupFields(rawRestored)) throw new Error('Некорректная резервная копия.');
  const { state: restored } = normalizeBuilderState(rawRestored);
  const id = getActiveProfileId();
  return serializeStore(id, async () => {
    const current = await loadStateUnlocked(id);
    if (current.accId && restored.accId !== current.accId) throw new Error('Копия принадлежит другому аккаунту Cloudflare. Восстановите её в отдельном профиле.');
    await saveStateUnlocked(restored, id);
    return restored;
  });
}

// Local creation receipts are never imported from portable backups or renderer state.
export interface OwnedResources {
  pages?: { account: string; project: string; id: string };
  kv?: { account: string; id: string; title: string; detached?: boolean };
  cdn?: { id: number; group: number; cname: string; origin: string };
}
export function createdResources(): OwnedResources {
  const file = path.join(getUserDataDir(), 'created-resources.json');
  if (!fs.existsSync(file)) return {};
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as OwnedResources) : {};
  } catch {
    // Corrupt receipts file: start fresh rather than breaking deploy/record flows.
    return {};
  }
}
export function recordResources(patch: Partial<OwnedResources>) {
  const file = path.join(getUserDataDir(), 'created-resources.json');
  const temp = makeUniqueTmpPath(file);
  try {
    fs.writeFileSync(temp, JSON.stringify({ ...createdResources(), ...patch }), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { safeRemoveFile(temp); }
}

export async function assertExclusiveResources(state: BuilderState) {
  const index = readProfileIndex();
  for (const id of index.ids) {
    if (id === index.activeId || !fs.existsSync(getStatePath(id))) continue;
    let otherData: unknown;
    try {
      otherData = (await decodeState(readDiskState(getStatePath(id)))).data;
    } catch {
      // Never leak keyring/decryption internals; an unreadable profile simply
      // cannot prove exclusivity.
      throw new Error('Профиль не читается или занят другим профилем.');
    }
    const other = otherData as Partial<BuilderState> | null;
    if (!other || typeof other !== 'object' ||
        (state.kvNamespaceId && other.kvNamespaceId === state.kvNamespaceId) ||
        (state.mainDomain && other.mainDomain === state.mainDomain) ||
        (other.projectName && other.projectName === state.projectName) ||
        (state.gcoreDomain && [other.gcoreDomain, other.pendingGcoreDomain].includes(state.gcoreDomain))) {
      throw new Error('Shared or unreadable profile');
    }
  }
}
