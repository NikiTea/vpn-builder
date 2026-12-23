import crypto from 'node:crypto';
import type { BuilderState } from '../shared/types';

const BACKUP_FORMAT = 'vpn-builder-portable-backup' as const;
const BACKUP_VERSION = 1 as const;
const BACKUP_KDF = 'scrypt' as const;
const BACKUP_CIPHER = 'aes-256-gcm' as const;
const BACKUP_AAD = Buffer.from('vpn-builder-portable-backup:v1', 'utf8');

const MAX_INPUT_BYTES = 1024 * 1024; // 1 MiB
const MIN_PASSPHRASE_LENGTH = 8;

const SALT_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_LEN = 32;

const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

const MIN_SCRYPT_N = 16384;
const MAX_SCRYPT_N = 65536;
const MAX_SCRYPT_R = 16;
const MAX_SCRYPT_P = 4;
const MAX_SCRYPT_WORK_BYTES = 32 * 1024 * 1024; // 128 * N * r <= 32 MiB (safe under 64 MiB maxmem)
const MAX_SCRYPT_CPU_WORK_BYTES = 64 * 1024 * 1024; // 128 * N * r * p <= 64 MiB (CPU DoS guard)

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export interface PortableBackupKdfParams {
  N: number;
  r: number;
  p: number;
  keyLen: number;
}

export interface PortableBackupEnvelope {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  kdf: typeof BACKUP_KDF;
  kdfParams: PortableBackupKdfParams;
  cipher: typeof BACKUP_CIPHER;
  salt: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

function decodeBase64Field(value: unknown, expectedLength?: number): Buffer {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0 || !BASE64_RE.test(value)) {
    throw new Error('Некорректный формат переносной резервной копии.');
  }
  const buf = Buffer.from(value, 'base64');
  if (expectedLength !== undefined && buf.length !== expectedLength) {
    throw new Error('Некорректный формат переносной резервной копии.');
  }
  if (buf.length === 0 || buf.toString('base64') !== value) {
    throw new Error('Некорректный формат переносной резервной копии.');
  }
  return buf;
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function validateKdfParams(raw: unknown): PortableBackupKdfParams {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Некорректные параметры шифрования в резервной копии.');
  }
  const params = raw as Record<string, unknown>;
  const hasOwn = (k: string) => Object.prototype.hasOwnProperty.call(params, k);
  const N = hasOwn('N') ? params.N : undefined;
  const r = hasOwn('r') ? params.r : undefined;
  const p = hasOwn('p') ? params.p : undefined;
  const keyLen = hasOwn('keyLen') ? params.keyLen : undefined;

  if (
    typeof N !== 'number' ||
    !isPowerOfTwo(N) ||
    N < MIN_SCRYPT_N ||
    N > MAX_SCRYPT_N ||
    typeof r !== 'number' ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > MAX_SCRYPT_R ||
    typeof p !== 'number' ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > MAX_SCRYPT_P ||
    keyLen !== KEY_LEN ||
    128 * N * r > MAX_SCRYPT_WORK_BYTES ||
    128 * N * r * p > MAX_SCRYPT_CPU_WORK_BYTES
  ) {
    throw new Error('Недопустимые параметры KDF в резервной копии.');
  }

  return { N, r, p, keyLen };
}

function hasOwnProp(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isValidBuilderState(value: unknown): value is BuilderState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const s = value as Record<string, unknown>;
  const projectName = hasOwnProp(s, 'projectName') ? s.projectName : undefined;
  const vlUUID = hasOwnProp(s, 'vlUUID') ? s.vlUUID : undefined;
  const trPass = hasOwnProp(s, 'trPass') ? s.trPass : undefined;
  const securePath = hasOwnProp(s, 'securePath') ? s.securePath : undefined;
  const nodes = hasOwnProp(s, 'nodes') ? s.nodes : undefined;
  const dnsUpstream = hasOwnProp(s, 'dnsUpstream') ? s.dnsUpstream : undefined;
  const strictTls13 = hasOwnProp(s, 'strictTls13') ? s.strictTls13 : undefined;
  const utlsFingerprint = hasOwnProp(s, 'utlsFingerprint') ? s.utlsFingerprint : undefined;
  if (
    typeof projectName !== 'string' ||
    projectName.trim().length === 0 ||
    typeof vlUUID !== 'string' ||
    vlUUID.trim().length === 0 ||
    typeof trPass !== 'string' ||
    trPass.trim().length === 0 ||
    typeof securePath !== 'string' ||
    securePath.trim().length === 0 ||
    !Array.isArray(nodes) ||
    !nodes.every(
      (n) => Array.isArray(n) && n.length === 2 && typeof n[0] === 'string' && typeof n[1] === 'string'
    )
  ) {
    return false;
  }
  if (dnsUpstream !== undefined && dnsUpstream !== 'cloudflare' && dnsUpstream !== 'quad9') {
    return false;
  }
  if (strictTls13 !== undefined && typeof strictTls13 !== 'boolean') {
    return false;
  }
  if (
    utlsFingerprint !== undefined &&
    utlsFingerprint !== 'chrome' &&
    utlsFingerprint !== 'firefox' &&
    utlsFingerprint !== 'safari' &&
    utlsFingerprint !== 'randomized'
  ) {
    return false;
  }
  return true;
}

const OPTIONAL_STRING_KEYS = [
  'kvNamespaceId',
  'mainDomain',
  'customDomain',
  'zoneId',
  'gcoreDomain',
  'pendingGcoreDomain',
  'accEmail',
  'accId',
] as const;

function sanitizePortableState(raw: BuilderState): BuilderState {
  const s = raw as unknown as Record<string, unknown>;
  const clean: BuilderState = {
    projectName: s.projectName as string,
    vlUUID: s.vlUUID as string,
    trPass: s.trPass as string,
    securePath: s.securePath as string,
    nodes: (s.nodes as Array<[string, string]>).map(([ip, name]) => [ip, name]),
  };
  for (const key of OPTIONAL_STRING_KEYS) {
    if (hasOwnProp(s, key) && typeof s[key] === 'string') {
      clean[key] = s[key] as string;
    }
  }
  if (
    hasOwnProp(s, 'nameServers') &&
    Array.isArray(s.nameServers) &&
    s.nameServers.every((item) => typeof item === 'string')
  ) {
    clean.nameServers = (s.nameServers as string[]).slice();
  }
  if (
    hasOwnProp(s, 'tgProxyPort') &&
    typeof s.tgProxyPort === 'number' &&
    Number.isInteger(s.tgProxyPort) &&
    s.tgProxyPort >= 1 &&
    s.tgProxyPort <= 65535
  ) {
    clean.tgProxyPort = s.tgProxyPort;
  }
  if (hasOwnProp(s, 'tgProxyLan') && typeof s.tgProxyLan === 'boolean') {
    clean.tgProxyLan = s.tgProxyLan;
  }
  if (hasOwnProp(s, 'tgProxyUser') && typeof s.tgProxyUser === 'string' && s.tgProxyUser.trim().length > 0) {
    clean.tgProxyUser = s.tgProxyUser;
  }
  if (hasOwnProp(s, 'tgProxyPass') && typeof s.tgProxyPass === 'string' && s.tgProxyPass.trim().length > 0) {
    clean.tgProxyPass = s.tgProxyPass;
  }
  if (hasOwnProp(s, 'autoReconnect') && typeof s.autoReconnect === 'boolean') {
    clean.autoReconnect = s.autoReconnect;
  }
  if (hasOwnProp(s, 'protectSystemProxy') && typeof s.protectSystemProxy === 'boolean') {
    clean.protectSystemProxy = s.protectSystemProxy;
  }
  if (hasOwnProp(s, 'dnsUpstream') && (s.dnsUpstream === 'cloudflare' || s.dnsUpstream === 'quad9')) {
    clean.dnsUpstream = s.dnsUpstream;
  }
  if (hasOwnProp(s, 'strictTls13') && typeof s.strictTls13 === 'boolean') {
    clean.strictTls13 = s.strictTls13;
  }
  if (
    hasOwnProp(s, 'utlsFingerprint') &&
    (s.utlsFingerprint === 'chrome' ||
      s.utlsFingerprint === 'firefox' ||
      s.utlsFingerprint === 'safari' ||
      s.utlsFingerprint === 'randomized')
  ) {
    clean.utlsFingerprint = s.utlsFingerprint;
  }
  return clean;
}

export function encryptPortableBackup(state: BuilderState, passphrase: string): string {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error('Пароль для резервной копии должен содержать не менее 8 символов.');
  }

  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = crypto.scryptSync(passphrase, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });

  let plaintext: Buffer | null = null;
  try {
    const cipher = crypto.createCipheriv(BACKUP_CIPHER, key, iv, { authTagLength: AUTH_TAG_BYTES });
    cipher.setAAD(BACKUP_AAD);
    plaintext = Buffer.from(JSON.stringify(state), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const envelope: PortableBackupEnvelope = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      kdf: BACKUP_KDF,
      kdfParams: {
        N: SCRYPT_N,
        r: SCRYPT_R,
        p: SCRYPT_P,
        keyLen: KEY_LEN,
      },
      cipher: BACKUP_CIPHER,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };

    return JSON.stringify(envelope, null, 2) + '\n';
  } finally {
    plaintext?.fill(0);
    key.fill(0);
  }
}

export function decryptPortableBackup(rawJson: string, passphrase: string): BuilderState {
  if (typeof rawJson !== 'string' || Buffer.byteLength(rawJson, 'utf8') > MAX_INPUT_BYTES) {
    throw new Error('Слишком большой файл резервной копии (максимум 1 МБ).');
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('Введите пароль для расшифровки резервной копии.');
  }

  let parsedEnvelope: unknown;
  try {
    parsedEnvelope = JSON.parse(rawJson);
  } catch {
    throw new Error('Некорректный формат резервной копии (ожидается JSON).');
  }

  if (!parsedEnvelope || typeof parsedEnvelope !== 'object' || Array.isArray(parsedEnvelope)) {
    throw new Error('Некорректный формат переносной резервной копии.');
  }

  const env = parsedEnvelope as Record<string, unknown>;
  if (
    env.format !== BACKUP_FORMAT ||
    env.version !== BACKUP_VERSION ||
    env.kdf !== BACKUP_KDF ||
    env.cipher !== BACKUP_CIPHER
  ) {
    throw new Error('Неподдерживаемый формат или версия переносной резервной копии.');
  }

  const kdfParams = validateKdfParams(env.kdfParams);
  const salt = decodeBase64Field(env.salt, SALT_BYTES);
  const iv = decodeBase64Field(env.iv, IV_BYTES);
  const authTag = decodeBase64Field(env.authTag, AUTH_TAG_BYTES);
  const ciphertext = decodeBase64Field(env.ciphertext);

  const key = crypto.scryptSync(passphrase, salt, kdfParams.keyLen, {
    N: kdfParams.N,
    r: kdfParams.r,
    p: kdfParams.p,
    maxmem: SCRYPT_MAXMEM,
  });

  let plaintextBuf: Buffer | null = null;
  let part1: Buffer | null = null;
  let part2: Buffer | null = null;
  let plaintext: string;
  try {
    const decipher = crypto.createDecipheriv(BACKUP_CIPHER, key, iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(BACKUP_AAD);
    decipher.setAuthTag(authTag);
    part1 = decipher.update(ciphertext);
    part2 = decipher.final();
    plaintextBuf = Buffer.concat([part1, part2]);
    plaintext = plaintextBuf.toString('utf8');
  } catch {
    throw new Error('Неверный пароль или файл резервной копии был повреждён.');
  } finally {
    part1?.fill(0);
    part2?.fill(0);
    plaintextBuf?.fill(0);
    key.fill(0);
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(plaintext);
  } catch {
    throw new Error('Резервная копия повреждена: некорректные данные внутри.');
  }

  if (!isValidBuilderState(decoded)) {
    throw new Error('Резервная копия повреждена: некорректная структура профиля.');
  }

  return sanitizePortableState(decoded);
}
