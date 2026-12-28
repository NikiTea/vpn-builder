import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import { getCfAuthDir } from './store';

export interface OAuthVaultPayload {
  version: 1;
  encrypted: true;
  data: string;
}

export interface TransientWranglerTomlHandle {
  cfAuthDir: string;
  materialized: boolean;
  released: boolean;
}

const VAULT_FILENAME = 'oauth-vault.json';
const activeWranglerSessions = new Map<string, number>();

export function getWranglerConfigTomlPath(cfAuthDir: string = getCfAuthDir()): string {
  return path.join(cfAuthDir, '.wrangler', 'config', 'default.toml');
}

export function getOAuthVaultPath(cfAuthDir: string = getCfAuthDir()): string {
  return path.join(cfAuthDir, VAULT_FILENAME);
}

export function isOAuthVaultEncryptionAvailable(): boolean {
  if (typeof safeStorage?.isEncryptionAvailable !== 'function') return false;
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
      return safeStorage.getSelectedStorageBackend() !== 'basic_text';
    }
    return true;
  } catch {
    return false;
  }
}

export function extractOAuthTokenFromToml(toml: string): string {
  const match = toml.match(/^\s*oauth_token\s*=\s*"([^"]+)"/m);
  if (!match?.[1].trim()) {
    throw new Error('Токен Cloudflare не найден в хранилище OAuth. Повторите вход.');
  }
  return match[1];
}

export function extractRefreshTokenFromToml(toml: string): string {
  const match = toml.match(/^\s*refresh_token\s*=\s*"([^"]+)"/m);
  if (!match?.[1].trim()) {
    throw new Error('Refresh-токен Cloudflare не найден. Повторите вход в Cloudflare.');
  }
  return match[1];
}

export function formatOAuthToml(tokens: {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
}): string {
  const safeAccess = tokens.accessToken.replace(/["\\\r\n]/g, '');
  if (!safeAccess) {
    throw new Error('Пустой access_token не может быть сохранён.');
  }
  const lines = [`oauth_token = "${safeAccess}"`];
  if (tokens.refreshToken) {
    const safeRefresh = tokens.refreshToken.replace(/["\\\r\n]/g, '');
    if (safeRefresh) {
      lines.push(`refresh_token = "${safeRefresh}"`);
    }
  }
  if (typeof tokens.expiresIn === 'number' && Number.isFinite(tokens.expiresIn) && tokens.expiresIn > 0) {
    const expIso = new Date(Date.now() + tokens.expiresIn * 1000).toISOString();
    lines.push(`expiration_time = "${expIso}"`);
  }
  return lines.join('\n') + '\n';
}

export function saveOAuthTokens(
  tokens: { accessToken: string; refreshToken?: string; expiresIn?: number },
  cfAuthDir: string = getCfAuthDir()
): void {
  const toml = formatOAuthToml(tokens);
  if (saveOAuthTomlToVault(toml, cfAuthDir)) {
    purgePlaintextWranglerToml(cfAuthDir);
    return;
  }
  const tomlPath = getWranglerConfigTomlPath(cfAuthDir);
  writeFileAtomic(tomlPath, toml, 0o600);
}

function tightenPermissions(filePath: string, mode: number): void {
  if (process.platform !== 'win32' && typeof fs.chmodSync === 'function') {
    try {
      fs.chmodSync(filePath, mode);
    } catch {
      // Best-effort permission tightening; do not break on restricted filesystems.
    }
  }
}

function safeRemoveFile(filePath: string): void {
  try {
    if (typeof fs.rmSync === 'function') {
      fs.rmSync(filePath, { force: true });
    } else if (typeof fs.unlinkSync === 'function') {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup.
  }
}

function writeFileAtomic(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  tightenPermissions(dir, 0o700);
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  let renamed = false;
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode });
    tightenPermissions(tmpPath, mode);
    fs.renameSync(tmpPath, filePath);
    renamed = true;
  } finally {
    if (!renamed) safeRemoveFile(tmpPath);
  }
}

function isOAuthVaultPayload(value: unknown): value is OAuthVaultPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.version === 1 &&
    obj.encrypted === true &&
    typeof obj.data === 'string' &&
    obj.data.length > 0
  );
}

/**
 * Overwrites and removes plaintext Wrangler default.toml so no OAuth/refresh tokens remain at rest.
 */
export function purgePlaintextWranglerToml(cfAuthDir: string = getCfAuthDir()): boolean {
  const tomlPath = getWranglerConfigTomlPath(cfAuthDir);
  if (!fs.existsSync(tomlPath)) return false;
  try {
    const size = typeof fs.statSync === 'function' ? Math.min(Math.max(fs.statSync(tomlPath).size || 0, 64), 65_536) : 64;
    fs.writeFileSync(tomlPath, Buffer.alloc(size, 0));
  } catch {
    // Best-effort overwrite before unlink.
  }
  safeRemoveFile(tomlPath);
  return true;
}

/**
 * Encrypts Wrangler OAuth TOML via Electron safeStorage and writes it atomically to oauth-vault.json.
 * Returns false if OS keyring encryption is unavailable.
 */
export function saveOAuthTomlToVault(toml: string, cfAuthDir: string = getCfAuthDir()): boolean {
  if (typeof toml !== 'string' || !toml.trim()) {
    throw new Error('Пустой конфиг wrangler OAuth не может быть сохранён в хранилище.');
  }
  if (!isOAuthVaultEncryptionAvailable()) {
    return false;
  }
  const encryptedBuf = safeStorage.encryptString(toml);
  const payload: OAuthVaultPayload = {
    version: 1,
    encrypted: true,
    data: encryptedBuf.toString('base64'),
  };
  const vaultPath = getOAuthVaultPath(cfAuthDir);
  writeFileAtomic(vaultPath, JSON.stringify(payload, null, 2) + '\n', 0o600);
  return true;
}

/**
 * Encrypts plaintext default.toml into the vault and purges the plaintext file.
 */
export function sealPlaintextTomlToVault(cfAuthDir: string = getCfAuthDir()): boolean {
  const tomlPath = getWranglerConfigTomlPath(cfAuthDir);
  if (!fs.existsSync(tomlPath)) return false;
  const toml = fs.readFileSync(tomlPath, 'utf8');
  extractOAuthTokenFromToml(toml);
  const saved = saveOAuthTomlToVault(toml, cfAuthDir);
  if (saved) {
    purgePlaintextWranglerToml(cfAuthDir);
  }
  return saved;
}

/**
 * Reads Wrangler OAuth TOML from the encrypted vault (preferred) or migrates a legacy plaintext
 * default.toml into the encrypted vault and removes plaintext immediately.
 */
export function readOAuthToml(cfAuthDir: string = getCfAuthDir()): string {
  const vaultPath = getOAuthVaultPath(cfAuthDir);
  const tomlPath = getWranglerConfigTomlPath(cfAuthDir);
  const hasActiveSession = (activeWranglerSessions.get(cfAuthDir) ?? 0) > 0;

  if (fs.existsSync(vaultPath)) {
    const raw = fs.readFileSync(vaultPath, 'utf8');
    const trimmed = raw.trimStart();
    if (trimmed.startsWith('{')) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error('Повреждён файл защищённого хранилища OAuth. Повторите вход в Cloudflare.');
      }
      if (!isOAuthVaultPayload(parsed)) {
        throw new Error('Некорректный формат защищённого хранилища OAuth. Повторите вход в Cloudflare.');
      }
      if (!isOAuthVaultEncryptionAvailable()) {
        throw new Error('Системное хранилище ключей недоступно для расшифровки токена Cloudflare OAuth.');
      }
      let decrypted: string;
      try {
        decrypted = safeStorage.decryptString(Buffer.from(parsed.data, 'base64'));
      } catch {
        throw new Error('Не удалось расшифровать токен Cloudflare OAuth. Повторите вход.');
      }
      if (!hasActiveSession && fs.existsSync(tomlPath)) {
        purgePlaintextWranglerToml(cfAuthDir);
      }
      return decrypted;
    }
  }

  if (!fs.existsSync(tomlPath)) {
    throw new Error('Вы ещё не авторизовались в Cloudflare. Нажмите «Подключить Cloudflare».');
  }
  tightenPermissions(tomlPath, 0o600);
  const toml = fs.readFileSync(tomlPath, 'utf8');
  if (!hasActiveSession && isOAuthVaultEncryptionAvailable()) {
    try {
      extractOAuthTokenFromToml(toml);
      if (saveOAuthTomlToVault(toml, cfAuthDir)) {
        purgePlaintextWranglerToml(cfAuthDir);
      }
    } catch {
      // Do not destroy an unreadable/incomplete legacy file; caller will report the parse error.
    }
  }
  return toml;
}

/**
 * Temporarily materializes decrypted default.toml for a Wrangler CLI invocation.
 * Reference-counted so concurrent Wrangler invocations do not delete each other's config.
 */
export function beginTransientWranglerToml(cfAuthDir: string = getCfAuthDir()): TransientWranglerTomlHandle {
  const prev = activeWranglerSessions.get(cfAuthDir) ?? 0;
  activeWranglerSessions.set(cfAuthDir, prev + 1);
  let materialized = false;
  try {
    const vaultPath = getOAuthVaultPath(cfAuthDir);
    const tomlPath = getWranglerConfigTomlPath(cfAuthDir);
    if (isOAuthVaultEncryptionAvailable() && fs.existsSync(vaultPath) && !fs.existsSync(tomlPath)) {
      const toml = readOAuthToml(cfAuthDir);
      writeFileAtomic(tomlPath, toml, 0o600);
      materialized = true;
    }
  } catch (err) {
    const next = (activeWranglerSessions.get(cfAuthDir) ?? 1) - 1;
    if (next <= 0) activeWranglerSessions.delete(cfAuthDir);
    else activeWranglerSessions.set(cfAuthDir, next);
    throw err;
  }
  return { cfAuthDir, materialized, released: false };
}

/**
 * Finishes a transient Wrangler CLI invocation: seals any updated default.toml back into the
 * encrypted vault and removes plaintext default.toml once the last active session finishes.
 */
export function endTransientWranglerToml(
  handle: TransientWranglerTomlHandle,
  opts: { captureUpdated?: boolean } = {}
): void {
  if (handle.released) return;
  handle.released = true;

  const dir = handle.cfAuthDir;
  const next = (activeWranglerSessions.get(dir) ?? 1) - 1;
  if (next > 0) {
    activeWranglerSessions.set(dir, next);
    return;
  }
  activeWranglerSessions.delete(dir);

  if (!isOAuthVaultEncryptionAvailable()) return;

  const tomlPath = getWranglerConfigTomlPath(dir);
  if (!fs.existsSync(tomlPath)) return;

  if (opts.captureUpdated !== false) {
    try {
      const toml = fs.readFileSync(tomlPath, 'utf8');
      extractOAuthTokenFromToml(toml);
      saveOAuthTomlToVault(toml, dir);
    } catch {
      // Keep existing vault intact if Wrangler did not write a valid OAuth token.
    }
  }
  purgePlaintextWranglerToml(dir);
}

/**
 * Runs an async Wrangler operation with transient plaintext TOML that is automatically sealed
 * and purged when the operation completes or throws.
 */
export async function withTransientWranglerToml<T>(
  action: () => Promise<T>,
  opts: { cfAuthDir?: string; captureUpdated?: boolean } = {}
): Promise<T> {
  const handle = beginTransientWranglerToml(opts.cfAuthDir ?? getCfAuthDir());
  let succeeded = false;
  try {
    const result = await action();
    succeeded = true;
    return result;
  } finally {
    endTransientWranglerToml(handle, {
      captureUpdated: opts.captureUpdated ?? succeeded,
    });
  }
}

export function clearOAuthVault(cfAuthDir: string = getCfAuthDir()): void {
  purgePlaintextWranglerToml(cfAuthDir);
  safeRemoveFile(getOAuthVaultPath(cfAuthDir));
  if (fs.existsSync(cfAuthDir)) {
    fs.rmSync(cfAuthDir, { recursive: true, force: true });
  }
}
