import { app, net as electronNet, powerMonitor, BrowserWindow, clipboard, ipcMain, shell, session, dialog, globalShortcut, Notification } from 'electron';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {
  AppLogEvent,
  BuilderState,
  ProxyStatus,
} from '../shared/types';
import {
  CF_API_TOKEN_CREATION_URL,
  cancelWranglerLogin,
  hasOAuthToken,
  normalizeCfApiToken,
  startWranglerOAuthLogin,
} from './cloudflare';
import {
  deployBpbPages,
  ensureAccountInfo,
} from './deploy';
import {
  clearCleanBrowserProfile,
  findChromiumBrowser,
  openInWizardBrowser,
  setWizardBrowserProxyUpstream,
  stopWizardBrowserProxy,
} from './externalBrowser';
import { autoSetupGcoreCdn } from './gcoreApi';
import { probeGcoreNodes, testDirectSubscription } from './gcoreTest';
import { NODE_CHECK_URLS, normalizeDirectDomain, previewRoute, SingboxManager, buildPersonalSingboxConfig, parseChainProxyOutbound, redactSingboxConfigForPreview } from './singbox';
import { consumeCorruptStateBackup, loadState, updateState, getStatePath, canEncryptState, restoreStateBackup, listProfiles, listProfilesDetailed, loadAllReadyProfiles, getActiveProfileId, createProfile, activateProfile, rotateProfileSecrets, exportPortableBackup, importPortableBackup } from './store';
import { SystemProxyManager } from './systemProxy';
import { TrayController, type TrayVisualState } from './tray';
import { UPDATE_CHECK_INTERVAL_MS, checkForUpdates, downloadAndVerifyUpdate } from './updates';
import { TrafficMonitor, probeVpnNode, inspectConnections, checkPublicIp, runLeakTest, runSpeedTest, scanCleanIps } from './netTests';
import { KillSwitchManager } from './killSwitch';
import { upgradeBpbWorker } from './bpbUpdate';
import { buildZipBuffer } from './diagnostics';

let mainWindow: BrowserWindow | null = null;
let trayController: TrayController | null = null;
let isQuitting = false;
let cachedMinimizeToTray = true;
let cachedVpnReady = false;
let cachedNotifications = true;
let cachedAutoFailoverIp = true;
let cachedAutoFailoverProfile = false;
let cachedLocale: 'ru' | 'en' = 'ru';
let nodeHealth: import('./nodeHealth').NodeHealth | undefined;
let lastNodeNotification = 0;
let lastTrafficAt = 0;
let networkTimer: ReturnType<typeof setInterval> | undefined;
let cachedTrafficLine = '';
let registeredHotkey: string | null = null;
let lastUpdateInfo: import('../shared/types').UpdateInfo | null = null;
let lastLeakTest: import('../shared/types').LeakTestReport | null = null;
let lastNodeTests: import('../shared/types').GcoreNodeTestResult[] = [];
let failoverInProgress = false;
let failoverProfileTriedIds = new Set<string>();
let switching = false;
let personalSessionEpoch = 0;
const logBuffer: string[] = [];
const MAX_LOG_BUFFER = 250;
const killSwitch = new KillSwitchManager();
let updateCheckTimer: ReturnType<typeof setTimeout> | null = null;
let updateCheckInFlight: Promise<import('../shared/types').UpdateInfo> | null = null;
let updateDownloadInFlight = false;
let speedTestAbort: AbortController | null = null;
let autoStartVpnOnBoot = process.argv.includes('--auto-start-vpn');
let relaunchingElevated = false;
let tunActive = false;
let combinedActive = false;
let switchProfileFn: ((id?: string, fromFailover?: boolean) => Promise<{ ok: boolean; error?: string }>) | null = null;
let startMyVpnFn: ((failoverEpoch?: number) => Promise<{ ok: boolean; error?: string; status: ProxyStatus }>) | null = null;
let startCombinedFn: ((failoverEpoch?: number) => Promise<{ ok: boolean; error?: string; status: ProxyStatus; profilesUsed?: number }>) | null = null;
let stopMyVpnFn: ((expectedSession?: number, reason?: string) => Promise<ProxyStatus>) | null = null;
function formatBpsCompact(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 B/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}
const trafficMonitor = new TrafficMonitor((stats) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('net:traffic', stats);
  }
  if (!nodeHealth?.checking && stats.active && (stats.upBps > 0 || stats.downBps > 0)) lastTrafficAt = Date.now();
  const nextLine = stats.active ? `↓ ${formatBpsCompact(stats.downBps)} ↑ ${formatBpsCompact(stats.upBps)}` : '';
  if (nextLine !== cachedTrafficLine) {
    cachedTrafficLine = nextLine;
    trayController?.setTooltipDetail?.(trayDetail());
  }
});
const bootstrapBypassed = false;
let lastError: string | null = null;
let lastOAuthUrl: string | null = null;
let deploying = false;
let gcoreSetupInProgress = false;
let bootstrapAutoStopTimer: ReturnType<typeof setTimeout> | null = null;
let bootstrapStartPromise: Promise<{ ok: boolean; error?: string; status: ProxyStatus }> | null = null;
let bootstrapEpoch = 0;
let sysProxyRecoveredOnBoot = false;
let appliedSysProxyPort: number | null = null;
let tgProxyLanEnabled = false;
let telegramQueue: Promise<unknown> = Promise.resolve();
let personalQueue: Promise<unknown> = Promise.resolve();
let diagnosePromise: Promise<{ ok: boolean; latencyMs?: number; error?: string }> | null = null;
let desiredPersonal = false;
let personalPort: number | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
let reconnecting = false;
function serializePersonal<T>(action: () => Promise<T>): Promise<T> {
  const result = personalQueue.then(action, action);
  personalQueue = result.catch(() => {});
  return result;
}
function serializeTelegram<T>(action: () => Promise<T>): Promise<T> {
  const result = telegramQueue.then(action, action);
  telegramQueue = result.catch(() => {});
  return result;
}
function cancelReconnect(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  reconnecting = false;
}

async function startVpnEngine(
  state: BuilderState,
  useElevatedHelper: boolean,
  preferredPort?: number,
  profiles?: Awaited<ReturnType<typeof loadAllReadyProfiles>>
): Promise<number> {
  stopNodeHealth();
  const options = useElevatedHelper ? { useElevatedHelper } : undefined;
  const port = profiles
    ? await singbox.startCombined(profiles, state, preferredPort, options)
    : await singbox.startPersonal(state, preferredPort, options);
  if (state.killSwitch && !useElevatedHelper) {
    const pool = singbox.personalPool;
    if (!pool) throw new Error('Пул узлов недоступен для Kill Switch.');
    const killSwitchIps = [...new Set(pool.nodes.map(node => node.ip))];
    const active = await killSwitch.enable(killSwitchIps, isElevated(), (m, lvl) => emitLog('myvpn', m, lvl));
    if (!active) throw new Error('Не удалось включить системный Kill Switch. Проверьте права администратора и настройки фаервола.');
  }
  return port;
}

function networkSignature(): string {
  const addresses = Object.entries(os.networkInterfaces()).flatMap(([name, entries]) =>
    (entries ?? []).filter(entry => !entry.internal && !VIRTUAL_IFACE_RE.test(name))
      .map(entry => name + '/' + entry.address)
  );
  return [electronNet?.isOnline?.() ?? true, ...addresses.sort()].join('|');
}

function stopNodeHealth(): void {
  if (networkTimer) clearInterval(networkTimer);
  networkTimer = undefined;
  nodeHealth?.stop();
  nodeHealth = undefined;
  lastTrafficAt = 0;
}

async function startMonitoring(): Promise<void> {
  const { personalClashPort: clashPort, personalClashSecret: clashSecret, personalPool: pool } = singbox;
  if (!clashPort || !clashSecret) return;
  trafficMonitor.start(clashPort, clashSecret);
  if (!pool) return;
  const epoch = personalSessionEpoch;
  const current = () => epoch === personalSessionEpoch && desiredPersonal && !switching && !cleanupPromise &&
    !cleanupDone && singbox.personal.isRunning && singbox.personalPool === pool;
  const { NodeHealth } = await import('./nodeHealth');
  const { probeService } = await import('./serviceTest');
  if (!current()) return;
  lastTrafficAt = Date.now();
  let exhaustedSince: number | undefined;
  nodeHealth = new NodeHealth({
    pool, clashPort, clashSecret, urls: NODE_CHECK_URLS, probe: probeVpnNode, serviceProbe: probeService, current,
    online: () => electronNet?.isOnline?.() ?? true,
    busy: () => Date.now() - lastTrafficAt < 30_000,
    canFailover: () => cachedAutoFailoverIp,
    serialize: serializePersonal,
    publish: () => {
      emitProxyStatus(false);
      if (nodeHealth?.status.phase === 'ready') autoStopTriggered = false;
      if (!nodeHealth?.exhausted || nodeHealth.status.serviceGoal) {
        exhaustedSince = undefined;
        return;
      }
      exhaustedSince ??= Date.now();
      if (Date.now() - exhaustedSince >= 5000 && !failoverInProgress && !autoStopTriggered &&
          !killSwitch.active && !singbox.personal.helperKillSwitchActive) {
        autoStopTriggered = true;
        void attemptTunnelFailover('все узлы недоступны', epoch);
      }
    },
    switched: node => {
      resetHandshakeErrors();
      autoStopTriggered = false;
      if (current()) void verifyRecovery('backup-node');
      emitLog('myvpn', 'Резервный узел подтверждён: ' + node.ip);
      if (Date.now() - lastNodeNotification >= 30_000) {
        lastNodeNotification = Date.now();
        notifyUser(cachedLocale === 'en' ? 'Switched to a backup node' : 'Выбран резервный узел', node.ip, true);
      }
    },
  });
  let network = networkSignature();
  networkTimer = setInterval(() => {
    if (!current()) return;
    const next = networkSignature();
    if (next !== network) {
      network = next;
      nodeHealth?.refresh(true);
    }
  }, 5000);
  networkTimer.unref?.();
  nodeHealth.start();
}

type Recovery = import('../shared/types').VpnRecovery;
let recovery: Recovery | undefined;

function recordRecovery(scenario: Recovery['scenario'], phase: Recovery['phase'], mode: Recovery['mode'], attempt = 0) {
  recovery = { session: personalSessionEpoch, scenario, phase, mode, attempt, startedAt: Date.now(), elapsedMs: 0, version: app.getVersion?.() ?? '', language: cachedLocale };
  return recovery;
}

async function verifyRecovery(scenario: Recovery['scenario'], attempt = 0) {
  const previous = recovery;
  const entry = recordRecovery(scenario, 'checking', tunActive ? 'tun' : 'proxy', attempt);
  emitProxyStatus();
  if (scenario === 'process-exit' && previous?.phase === 'retrying') entry.startedAt = previous.startedAt;
  // An existing manual probe may belong to a previous connection.
  if (diagnosePromise) await diagnosePromise.catch(() => {});
  const current = () => recovery === entry && entry.session === personalSessionEpoch && desiredPersonal &&
    singbox.personal.isRunning && !switching && !cleanupPromise && !cleanupDone;
  if (!current()) return;
  const result = await diagnoseConnection().catch(() => ({ ok: false }));
  if (!current()) return;
  entry.elapsedMs = Date.now() - entry.startedAt;
  entry.phase = result.ok ? 'verified' : 'unconfirmed';
  emitProxyStatus();
}

async function diagnoseConnection() {
    const port = singbox.personal.port;
    if (tunActive && singbox.personal.isRunning) {
      const active = nodeHealth?.status.active;
      const pool = singbox.personalPool;
      if (!active || !pool) return { ok: false, error: 'Дождитесь проверки активного узла.' };
      try {
        const latencyMs = await probeVpnNode(pool.probe.port, active.tag, pool.probe.password, NODE_CHECK_URLS[0], AbortSignal.timeout(6000));
        return { ok: latencyMs !== null, latencyMs: latencyMs ?? undefined, error: latencyMs === null ? 'Туннель не вернул HTTP 204.' : undefined };
      } catch { return { ok: false, error: 'Не удалось получить ответ через туннель.' }; }
    }
    if (!port || !singbox.personal.isRunning || !sysProxy.enabled) return { ok: false, error: 'Сначала запустите VPN.' };
    if (diagnosePromise) return diagnosePromise;
    diagnosePromise = (async () => {
      const start = Date.now();
      try {
        const probe = session.fromPartition('vpn-builder-diagnostics');
        await probe.setProxy({ mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${port}` });
        await probe.closeAllConnections();
        const res = await probe.fetch('https://www.gstatic.com/generate_204', {
          signal: AbortSignal.timeout(10000),
          cache: 'no-store',
          redirect: 'error',
        });
        const status = res.status;
        try {
          await Promise.resolve(res.body?.cancel?.()).catch(() => {});
        } catch {
          // Ignore body cancel errors
        }
        return { ok: status === 204, latencyMs: Date.now() - start, error: status === 204 ? undefined : `HTTP ${status}` };
      } catch {
        return { ok: false, error: 'Не удалось получить ответ через локальный прокси.' };
      }
    })().finally(() => { diagnosePromise = null; });
    return diagnosePromise;
}

function scheduleReconnect(combined: boolean): void {
  if (!desiredPersonal || reconnectTimer || cleanupPromise || cleanupDone) return;
  if (recovery?.scenario === 'process-exit') {
    recovery.session = personalSessionEpoch;
    recovery.attempt = Math.min(5, reconnectAttempts + 1);
    recovery.phase = reconnectAttempts >= 5 ? 'stopped' : 'retrying';
  }
  if (reconnectAttempts >= 5) {
    reconnecting = false;
    desiredPersonal = false;
    lastError = 'Автопереподключение исчерпано (5 попыток). Запустите VPN вручную или восстановите системный прокси.';
    void killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
    emitProxyStatus();
    return;
  }
  reconnecting = true;
  const delay = Math.min(30000, 2000 * 2 ** reconnectAttempts++);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void serializePersonal(async () => {
      if (!desiredPersonal || switching || cleanupPromise || cleanupDone) return;
      try {
        const state = await loadState();
        syncLogSecrets(state);
        const wantTun = state.connectionMode === 'tun';
        const elevated = isElevated();
        const canUseElevatedHelper =
          wantTun &&
          !elevated &&
          typeof (singbox as unknown as { supportsElevatedTunHelper?: () => boolean }).supportsElevatedTunHelper === 'function' &&
          (singbox as unknown as { supportsElevatedTunHelper: () => boolean }).supportsElevatedTunHelper();
        if (wantTun && !elevated && !canUseElevatedHelper) {
          tunActive = false;
          desiredPersonal = false;
          if (recovery) recovery.phase = 'stopped';
          reconnecting = false;
          await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
          lastError = 'TUN-процесс остановился. Нажмите «Запустить мой VPN», чтобы снова включить TUN.';
          emitLog('myvpn', lastError, 'warn');
          emitProxyStatus();
          return;
        }
        const profiles = combined ? await loadAllReadyProfiles() : undefined;
        if (combined && (!profiles || profiles.length === 0)) {
          desiredPersonal = false;
          if (recovery) recovery.phase = 'stopped';
          reconnecting = false;
          tunActive = false;
          combinedActive = false;
          await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
          lastError = 'Нет готовых профилей для восстановления общего VPN.';
          emitLog('myvpn', lastError, 'warn');
          emitProxyStatus();
          return;
        }
        personalSessionEpoch++;
        const port = await startVpnEngine(state, canUseElevatedHelper, wantTun ? undefined : personalPort, profiles);
        if (!desiredPersonal || switching || cleanupPromise || cleanupDone) {
          tunActive = false;
          await singbox.stopPersonal().catch(() => {});
          return;
        }
        if (wantTun) {
          if (sysProxy.enabled) {
            await sysProxy.disable().then(() => {
              appliedSysProxyPort = null;
            }, reportRestoreFailure);
          }
          tunActive = true;
        } else {
          tunActive = false;
          if (!sysProxy.enabled || appliedSysProxyPort !== port) {
            await sysProxy.enable(port);
            appliedSysProxyPort = port;
          }
        }
        if (!desiredPersonal || switching || cleanupPromise || cleanupDone) {
          tunActive = false;
          await singbox.stopPersonal().catch(() => {});
          return;
        }
        if (!singbox.personal.isRunning) throw new Error('Процесс остановился при запуске.');
        personalPort = port;
        await startMonitoring();
        combinedActive = combined;
        const completedAttempt = reconnectAttempts;
        reconnectAttempts = 0;
        reconnecting = false;
        lastError = null;
        void verifyRecovery('process-exit', completedAttempt);
        emitLog('myvpn', 'Соединение с локальным прокси восстановлено.');
        emitProxyStatus();
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        emitLog('myvpn', lastError, 'warn');
        if (!sysProxy.enabled) appliedSysProxyPort = null;
        await singbox.stopPersonal().catch(() => {});
        scheduleReconnect(combined);
        emitProxyStatus();
      }
    });
  }, delay);
  emitProxyStatus();
}
const BOOTSTRAP_MAX_SESSION_MS = 30 * 60 * 1000;

const VIRTUAL_IFACE_RE =
  /vethernet|wsl|hyper-v|virtualbox|vbox|vmware|docker|tailscale|wireguard|zerotier|hamachi|radmin|loopback|^tun\d*$|^tap\d*$|^utun\d*$/i;

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'tg:';
  } catch {
    return false;
  }
}

function detectLanIpv4(): string | null {
  const nets = os.networkInterfaces();
  let fallback: string | null = null;
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs || VIRTUAL_IFACE_RE.test(name)) continue;
    for (const a of addrs) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      if (/\b(wi-?fi|ethernet|en0|en1|wlan)\b|беспровод|локальн/i.test(name)) {
        return a.address;
      }
      if (!fallback) fallback = a.address;
    }
  }
  return fallback;
}

function clearBootstrapAutoStop(): void {
  if (bootstrapAutoStopTimer) {
    clearTimeout(bootstrapAutoStopTimer);
    bootstrapAutoStopTimer = null;
  }
}

function armBootstrapAutoStop(): void {
  clearBootstrapAutoStop();
  bootstrapAutoStopTimer = setTimeout(() => {
    bootstrapAutoStopTimer = null;
    if (singbox.bootstrap.isRunning) {
      setWizardBrowserProxyUpstream(null);
      void singbox.stopBootstrap().then(() => {
        emitLog('bootstrap', 'Временный прокси регистрации автоматически выключен (лимит сессии 30 мин).', 'warn');
        emitProxyStatus();
      });
    }
  }, BOOTSTRAP_MAX_SESSION_MS);
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const PROXY_URL_RE = /\b(?:https?|socks5?|tg|vless|trojan|vmess|ss|hy2|hysteria2|tuic):\/\/[^\s]+/gi;
const SECRET_KV_RE =
  /\b(oauth_token|refresh_token|api_token|access_token|api_key|authorization|password|private_key|preshared_key|pre_shared_key|vlUUID|trPass|securePath|tgProxyPass)("?\s*[:=]\s*"?)([^\s,;'"}\]]+)/gi;

let appInitialized = false;
let cachedSecretValues: string[] = [];
let cachedSecretsAt = 0;

function resolveAppLocale(pref?: string): 'ru' | 'en' {
  if (pref === 'en') return 'en';
  if (pref === 'ru') return 'ru';
  try {
    const sys = typeof app.getLocale === 'function' ? app.getLocale() : 'ru';
    return sys.toLowerCase().startsWith('ru') ? 'ru' : 'en';
  } catch {
    return 'ru';
  }
}

function notifyUser(title: string, body: string, silent = false): void {
  if (!cachedNotifications) return;
  try {
    if (typeof Notification?.isSupported === 'function' && Notification.isSupported()) {
      new Notification({ title, body, silent }).show();
    }
  } catch {
    // Non-fatal in headless environments
  }
}

function registerVpnHotkey(hotkey?: string): void {
  if (typeof globalShortcut?.unregister !== 'function' || typeof globalShortcut?.register !== 'function') return;
  if (registeredHotkey) {
    try {
      globalShortcut.unregister(registeredHotkey);
    } catch {
      // ignore
    }
    registeredHotkey = null;
  }
  const accel = (hotkey ?? '').trim();
  if (!accel) return;
  try {
    const ok = globalShortcut.register(accel, () => {
      if (singbox.personal.isRunning || sysProxy.enabled || reconnecting) {
        void stopMyVpnFn?.();
      } else {
        void startMyVpnFn?.();
      }
    });
    if (ok) {
      registeredHotkey = accel;
    }
  } catch {
    // Invalid accelerator syntax — ignore safely
  }
}

function syncLogSecrets(state: Partial<BuilderState> | null | undefined): void {
  if (!state || typeof state !== 'object') {
    cachedSecretValues = [];
    cachedSecretsAt = 0;
    return;
  }
  cachedSecretValues = [state.vlUUID, state.trPass, state.securePath, state.tgProxyPass, state.cfApiToken, state.chainProxyUrl].filter(
    (v): v is string => typeof v === 'string' && v.length >= 4
  );
  cachedMinimizeToTray = state.minimizeToTray !== false;
  cachedNotifications = state.notifications !== false;
  cachedAutoFailoverIp = state.autoFailoverIp !== false;
  cachedAutoFailoverProfile = Boolean(state.autoFailoverProfile);
  cachedLocale = resolveAppLocale(state.language);
  cachedVpnReady = Boolean(state.mainDomain && state.gcoreDomain && state.securePath && !state.pendingGcoreDomain && Array.isArray(state.nodes) && state.nodes.length > 0);
  cachedSecretsAt = Date.now();
}

let cachedElevated: boolean | null = null;
export function isElevated(): boolean {
  if (cachedElevated !== null) return cachedElevated;
  if (process.platform === 'win32') {
    try {
      const res = spawnSync('net', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      if (res.status === 0) {
        cachedElevated = true;
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const res = spawnSync('fltmc', [], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      cachedElevated = res.status === 0;
      return cachedElevated;
    } catch {
      cachedElevated = false;
      return false;
    }
  }
  cachedElevated = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
  return cachedElevated;
}

function getTrayVisualState(): TrayVisualState {
  if (reconnecting) return 'reconnecting';
  if (singbox.personal.isRunning && (sysProxy.enabled || tunActive)) return 'connected';
  return 'disconnected';
}

let cachedProfiles: import('../shared/types').ProfileSummary[] = [];
let traySyncSeq = 0;
function trayDetail(): string | undefined {
  if (!singbox.personal.isRunning || reconnecting) return undefined;
  const health = nodeHealth?.status;
  const ip = health?.active?.ip;
  const delay = health?.active && health.delays[health.active.tag];
  const text = health?.phase === 'offline' ? (cachedLocale === 'en' ? 'Offline' : 'Нет сети')
    : health?.phase === 'unavailable' ? (cachedLocale === 'en' ? 'Checking backups' : 'Ищем резерв')
    : delay ? `${delay} ms` : undefined;
  return [ip, text, cachedTrafficLine].filter(Boolean).join(' • ') || undefined;
}

function syncTray(refreshProfiles = true): void {
  if (!trayController) return;
  const seq = refreshProfiles ? ++traySyncSeq : traySyncSeq;
  const readActiveId = (): string => {
    try {
      return getActiveProfileId();
    } catch {
      return 'default';
    }
  };
  const buildSnapshot = (profiles: import('../shared/types').ProfileSummary[]) => {
    const vpnActive = Boolean(singbox.personal.isRunning || sysProxy.enabled || reconnecting);
    const tooltipDetail = trayDetail();
    return {
      visualState: getTrayVisualState(),
      vpnActive,
      vpnReady: cachedVpnReady,
      profiles,
      activeProfileId: readActiveId(),
      locale: cachedLocale,
      tooltipDetail,
    };
  };
  trayController.update(buildSnapshot(cachedProfiles));
  if (!refreshProfiles) return;
  void Promise.resolve(listProfiles())
    .then((profiles) => {
      if (seq !== traySyncSeq) return;
      cachedProfiles = profiles;
      trayController?.update(buildSnapshot(profiles));
    })
    .catch(() => {});
}

function readPackageHomepage(): string | undefined {
  try {
    const pkgPath = path.join(app.getAppPath(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { homepage?: unknown };
      if (typeof pkg.homepage === 'string') return pkg.homepage;
    }
  } catch {
    // Fallback to default slug inside updates.ts
  }
  return undefined;
}

function applyAutoStartSetting(enabled: boolean): void {
  if (typeof app.setLoginItemSettings !== 'function') return;
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        args: ['--hidden'],
      });
    } catch {
      // Ignore unsupported environment errors
    }
  }
}

async function runUpdateCheck(force = false): Promise<import('../shared/types').UpdateInfo> {
  if (updateCheckInFlight) return updateCheckInFlight;
  const currentVersion = typeof app.getVersion === 'function' ? app.getVersion() : '0.0.0';
  if (!force) {
    try {
      const st = await loadState();
      syncLogSecrets(st);
      if (typeof st.lastUpdateCheck === 'number' && Date.now() - st.lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS) {
        return {
          ok: true,
          currentVersion,
          updateAvailable: false,
          severity: 'normal',
          checkedAt: st.lastUpdateCheck,
        };
      }
    } catch {
      // Proceed with check
    }
  }
  const proxyPort = singbox.personal.isRunning ? singbox.personal.port : singbox.bootstrap.port;
  updateCheckInFlight = (async () => {
    const info = await checkForUpdates({
      proxyPort,
      currentVersion,
      homepage: readPackageHomepage(),
    });
    if (info.ok) {
      lastUpdateInfo = info;
      try {
        const updated = await updateState({ lastUpdateCheck: info.checkedAt });
        syncLogSecrets(updated);
      } catch {
        // Non-fatal
      }
      if (info.updateAvailable) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('updates:available', info);
        }
        if (info.severity === 'critical') {
          notifyUser(
            cachedLocale === 'en' ? 'Critical VPN Builder update' : 'Критическое обновление VPN Builder',
            `v${info.latestVersion} — ${info.title || ''}`.trim()
          );
        }
      }
    }
    return info;
  })().finally(() => {
    updateCheckInFlight = null;
  });
  return updateCheckInFlight;
}

function invalidateLogSecretsCache(): void {
  cachedSecretsAt = 0;
  cachedSecretValues = [];
}

function getDynamicSecretValues(): string[] {
  const extra = [singbox.personalClashSecret, singbox.personalPool?.probe.password];
  return [...cachedSecretValues, ...extra.filter((value): value is string => Boolean(value))];
}

export function redactLogMessage(message: string, dynamicSecrets: string[] = []): string {
  let out = message
    .replace(PROXY_URL_RE, '[URL скрыт]')
    .replace(/\b(Bearer|APIKey)\s+[^\s]+/gi, '$1 [скрыто]')
    .replace(SECRET_KV_RE, '$1$2[скрыто]')
    .replace(UUID_RE, '[UUID скрыт]');
  const sortedSecrets = dynamicSecrets
    .filter((s): s is string => typeof s === 'string' && s.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const secret of sortedSecrets) {
    if (out.includes(secret)) {
      out = out.split(secret).join('[скрыто]');
    }
  }
  return out;
}

function isDisallowedNodeIpv4(ip: string): boolean {
  if (net.isIP(ip) !== 4) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function emitLog(
  source: AppLogEvent['source'],
  message: string,
  level: AppLogEvent['level'] = 'info'
): void {
  const payload: AppLogEvent = {
    time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
    source,
    message: redactLogMessage(message, getDynamicSecretValues()),
    level,
  };
  logBuffer.push(`[${payload.time}] [${payload.level.toUpperCase()}] [${payload.source}] ${payload.message}`);
  if (logBuffer.length > MAX_LOG_BUFFER) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_BUFFER);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:log', payload);
  }
}

const sysProxy = new SystemProxyManager();

function reportRestoreFailure(error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  lastError = `Не удалось восстановить системный прокси. Повторите отключение или перезапустите приложение. ${reason}`;
  emitLog('myvpn', lastError, 'error');
}

let personalHandshakeErrors: { http: number[]; dnsTls: number[]; eof: number[] } = {
  http: [],
  dnsTls: [],
  eof: [],
};
let autoStopTriggered = false;

function resetHandshakeErrors(): void {
  personalHandshakeErrors = { http: [], dnsTls: [], eof: [] };
}

async function attemptTunnelFailover(codeHint: string, sessionEpoch: number): Promise<void> {
  if (failoverInProgress || cleanupPromise || cleanupDone || switching) return;
  failoverInProgress = true;
  const wasCombined = combinedActive;
  const monitored = nodeHealth;
  let originProfileId = 'default';
  try {
    originProfileId = getActiveProfileId();
  } catch {
    // fallback
  }
  const isStale = (): boolean =>
    Boolean(monitored && (monitored !== nodeHealth || !monitored.exhausted || monitored.status.serviceGoal)) ||
    sessionEpoch !== personalSessionEpoch ||
    !desiredPersonal ||
    switching ||
    Boolean(cleanupPromise) ||
    cleanupDone ||
    (() => {
      try {
        return getActiveProfileId() !== originProfileId;
      } catch {
        return true;
      }
    })();

  try {
    const state = await loadState();
    if (isStale()) return;
    const sniHost = state.gcoreDomain?.trim() || '';
    if (state.killSwitch || killSwitch.active || singbox.personal.helperKillSwitchActive) return;
    if (!monitored && cachedAutoFailoverIp && sniHost) {
      emitLog('myvpn', 'Автоподбор Gcore IP: ищем рабочий узел…', 'info');
      const currentFirstIp = state.nodes[0]?.[0] || '';
      const scan = await scanCleanIps(sniHost, [], 20, 3000, { realHttpCheck: true, requestPath: '/' });
      if (isStale()) return;
      const liveAlt = scan.ok
        ? scan.results.find((r) => r.ok && r.ip !== currentFirstIp)
        : undefined;
      if (liveAlt) {
        const rest = state.nodes.filter(([ip]) => ip !== liveAlt.ip);
        const reordered: Array<[string, string]> = [[liveAlt.ip, liveAlt.name || liveAlt.ip], ...rest];
        const updated = await updateState({ nodes: reordered, selectedNodeTag: 'node-1' });
        syncLogSecrets(updated);
        if (isStale()) return;
        resetHandshakeErrors();
        autoStopTriggered = false;
        emitLog('myvpn', `Переключаемся на рабочий Gcore IP ${liveAlt.ip} (${liveAlt.latencyMs ?? 0} мс)…`, 'info');
        notifyUser(
          cachedLocale === 'en' ? 'VPN switched Gcore IP' : 'VPN переключился на другой IP',
          `${liveAlt.ip} (${liveAlt.latencyMs ?? 0} ms)`
        );
        await stopMyVpnFn?.().catch(() => {});
        if (cleanupPromise || cleanupDone || switching) return;
        if (wasCombined) {
          await startCombinedFn?.(sessionEpoch + 1).catch(() => {});
        } else {
          await startMyVpnFn?.(sessionEpoch + 1).catch(() => {});
        }
        return;
      }
    }

    if (cachedAutoFailoverProfile && !(monitored && wasCombined)) {
      if (isStale()) return;
      const currentId = getActiveProfileId();
      failoverProfileTriedIds.add(currentId);
      const profiles = await listProfiles();
      if (isStale()) return;
      const candidate = profiles.find((p) => p.ready && !failoverProfileTriedIds.has(p.id));
      if (candidate) {
        emitLog('myvpn', `Профиль недоступен — переключаемся на резервный «${candidate.label}»…`, 'warn');
        notifyUser(
          cachedLocale === 'en' ? 'Switching to backup profile' : 'Переключение на резервный профиль',
          candidate.label
        );
        const switched = await switchProfileFn?.(candidate.id, true);
        if (switched?.ok && !cleanupPromise && !cleanupDone) {
          await startMyVpnFn?.(sessionEpoch + 1);
        } else if (switched?.error) {
          lastError = switched.error;
          emitLog('myvpn', lastError, 'warn');
          resetHandshakeErrors();
          autoStopTriggered = false;
          emitProxyStatus();
        }
        return;
      }
    }

    if (isStale()) return;
    const reason = `Туннель не отвечает (${codeHint}). Автоотключение VPN. Проверьте доступность узлов и выберите рабочий IP.`;
    emitLog('myvpn', reason, 'error');
    await stopMyVpnFn?.(sessionEpoch, reason);
  } catch (error) {
    emitLog('myvpn', `Ошибка восстановления VPN: ${error instanceof Error ? error.message : String(error)}`, 'error');
  } finally {
    if (sessionEpoch === personalSessionEpoch) autoStopTriggered = false;
    failoverInProgress = false;
  }
}
const TUNNEL_FAIL_WINDOW_MS = 10_000;
const TUNNEL_FAIL_THRESHOLD = 6;
const TUNNEL_EOF_WINDOW_MS = 15_000;
const TUNNEL_EOF_THRESHOLD = 18;
const TUNNEL_HTTP_FAIL_RE = /unexpected HTTP response status:\s*(?:403|502|503)/i;
const TUNNEL_EOF_RE = /outbound\/(?:vless|trojan)[^\n]*:\s*EOF/i;
const TUNNEL_DNS_TLS_FAIL_RE = /dns:\s*exchange failed.*(?:x509:|client connection force closed|context deadline exceeded|i\/o timeout)|cannot validate certificate for/i;
const BENIGN_IPV6_DIRECT_RE = /outbound\/direct\[direct\]:\s*dial\s+(?:tcp|udp)\s+\[[^\]]+\]:\d+:.*(?:unreachable network|network is unreachable)/i;

const singbox = new SingboxManager(
  (msg, level = 'info') => {
    if (BENIGN_IPV6_DIRECT_RE.test(msg)) return;
    const src = msg.startsWith('[personal]') || msg.startsWith('[telegram]') ? 'myvpn' : 'bootstrap';
    emitLog(src, msg, level);
    const isHttpFail = TUNNEL_HTTP_FAIL_RE.test(msg);
    const isDnsTlsFail = !isHttpFail && TUNNEL_DNS_TLS_FAIL_RE.test(msg);
    const isEofFail = !isHttpFail && !isDnsTlsFail && TUNNEL_EOF_RE.test(msg);
    if (
      msg.startsWith('[personal]') &&
      desiredPersonal &&
      !cleanupPromise &&
      !cleanupDone &&
      !autoStopTriggered &&
      (isHttpFail || isDnsTlsFail || isEofFail)
    ) {
      if (nodeHealth) {
        // A log line may come from a reserve probe. Only a confirmed result can trigger recovery.
        nodeHealth.refresh();
        return;
      }
      const now = Date.now();
      const bucketKey: 'http' | 'dnsTls' | 'eof' = isHttpFail ? 'http' : isDnsTlsFail ? 'dnsTls' : 'eof';
      const windowMs = bucketKey === 'eof' ? TUNNEL_EOF_WINDOW_MS : TUNNEL_FAIL_WINDOW_MS;
      const threshold = bucketKey === 'eof' ? TUNNEL_EOF_THRESHOLD : TUNNEL_FAIL_THRESHOLD;
      const bucket = personalHandshakeErrors[bucketKey].filter((t) => now - t <= windowMs);
      bucket.push(now);
      personalHandshakeErrors[bucketKey] = bucket;
      if (bucket.length >= threshold) {
        autoStopTriggered = true;
        const codeHint = isDnsTlsFail ? 'ошибка DNS' : /503/.test(msg) ? '503' : /403/.test(msg) ? '403' : 'EOF';
        emitLog('myvpn', `Обнаружена деградация узла (${codeHint}).`, 'warn');
        notifyUser(
          cachedLocale === 'en' ? 'VPN node issue detected' : 'Обнаружен сбой узла VPN',
          cachedLocale === 'en'
            ? `Tunnel failure (${codeHint}). Attempting recovery…`
            : `Сбой туннеля (${codeHint}). Пробуем восстановить…`
        );
        void attemptTunnelFailover(codeHint, personalSessionEpoch);
      }
    }
  },
  (name, code, signal) => {
    const reason = code !== null ? `код ${code}` : signal ? `сигнал ${signal}` : 'неизвестная ошибка';
    if (name === 'personal') {
      const wasTun = tunActive;
      const wasCombined = combinedActive;
      tunActive = false;
      combinedActive = false;
      stopNodeHealth();
      trafficMonitor.stop();
      speedTestAbort?.abort();
      lastError = wasTun
        ? `TUN-режим неожиданно остановился (${reason}). Маршруты Kill Switch сняты — выполняется переподключение.`
        : `Личный VPN неожиданно остановился (${reason})`;
      emitLog('myvpn', lastError, 'error');
      void serializePersonal(async () => {
        if (!desiredPersonal || cleanupPromise || cleanupDone || singbox.personal.isRunning) return;
        let protect = false;
        let shouldReconnect = true;
        try {
          const settings = await loadState();
          syncLogSecrets(settings);
          protect = Boolean(settings.protectSystemProxy);
          shouldReconnect = settings.autoReconnect !== false;
        } catch {
          // Fail safe if state cannot be read.
          shouldReconnect = false;
        }
        if (!protect) {
          await sysProxy.disable().then(() => {
            appliedSysProxyPort = null;
          }, reportRestoreFailure);
        }
        recordRecovery('process-exit', 'stopped', wasTun ? 'tun' : 'proxy');
        if (shouldReconnect) {
          scheduleReconnect(wasCombined);
        } else {
          desiredPersonal = false;
          await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
        }
        emitProxyStatus();
      }).catch(reportRestoreFailure);
      return;
    }
    if (name === 'bootstrap') {
      clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      lastError = `Временный прокси регистрации неожиданно остановился (${reason})`;
      emitLog('bootstrap', lastError, 'error');
      emitProxyStatus();
      return;
    }
    if (name === 'telegram') {
      tgProxyLanEnabled = false;
      lastError = `Telegram SOCKS5-прокси неожиданно остановился (${reason})`;
      emitLog('myvpn', lastError, 'error');
      emitProxyStatus();
    }
  }
);

function getProxyStatus(): ProxyStatus {
  const personalRunning = singbox.personal.isRunning;
  const activeTun = tunActive && personalRunning;
  return {
    bootstrapConfigured: singbox.isBootstrapConfigured(),
    bootstrapRunning: singbox.bootstrap.isRunning,
    bootstrapPort: singbox.bootstrap.port,
    bootstrapBypassed,
    myVpnRunning: activeTun ? true : personalRunning && sysProxy.enabled,
    myVpnPort: singbox.personal.port,
    systemProxyEnabled: sysProxy.enabled,
    tgProxyRunning: singbox.telegram.isRunning,
    tgProxyPort: singbox.telegram.port,
    tgProxyLan: tgProxyLanEnabled,
    tgProxyLanIp: detectLanIpv4(),
    lastError,
    reconnecting,
    proxyProtectionActive: sysProxy.enabled && !personalRunning,
    tunActive: activeTun,
    killSwitchActive: killSwitch.active || Boolean(singbox.personal.helperKillSwitchActive),
    combinedActive: combinedActive && personalRunning,
    rules: personalRunning ? singbox.ruleStatus : undefined,
    recovery: recovery?.session === personalSessionEpoch ? recovery : undefined,
    sessionId: personalRunning ? personalSessionEpoch : undefined,
    nodeHealth: personalRunning && !reconnecting ? nodeHealth?.status : undefined,
  };
}

function emitProxyStatus(refreshProfiles = true): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('proxy:status', getProxyStatus());
  }
  syncTray(refreshProfiles);
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(false);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function isAllowedDevRendererUrl(raw?: string): raw is string {
  if (app.isPackaged || typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    return (
      u.protocol === 'http:' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

function createWindow(startHidden = false): void {
  mainWindow = new BrowserWindow({
    width: 960,
    height: 820,
    minWidth: 780,
    minHeight: 640,
    show: !startHidden,
    title: 'VPN Builder — Сборка личного VPN',
    backgroundColor: '#0f1419',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  if (typeof mainWindow.webContents.session.setPermissionCheckHandler === 'function') {
    mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  }

  mainWindow.on('close', (event) => {
    if (!isQuitting && !cleanupPromise && !cleanupDone && cachedMinimizeToTray && trayController) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  if (isAllowedDevRendererUrl(process.env.ELECTRON_RENDERER_URL)) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function startBootstrapInternal(): Promise<{
  ok: boolean;
  error?: string;
  status: ProxyStatus;
}> {
  if (cleanupPromise || cleanupDone) {
    return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus() };
  }
  if (singbox.bootstrap.isRunning && singbox.bootstrap.port !== null) {
    setWizardBrowserProxyUpstream(singbox.bootstrap.port);
    emitProxyStatus();
    return { ok: true, status: getProxyStatus() };
  }
  if (bootstrapStartPromise) {
    return bootstrapStartPromise;
  }
  const epoch = bootstrapEpoch;
  bootstrapStartPromise = (async () => {
    lastError = null;
    try {
      const port = await singbox.startBootstrap();
      if (cleanupPromise || cleanupDone) {
        clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        await singbox.stopBootstrap().catch(() => {});
        return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus() };
      }
      if (epoch !== bootstrapEpoch) {
        clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        await singbox.stopBootstrap().catch(() => {});
        return { ok: false, error: 'Запуск временного прокси отменён.', status: getProxyStatus() };
      }
      if (port === null) {
        clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        emitProxyStatus();
        return {
          ok: false,
          error: 'Временный ключ прокси не настроен.',
          status: getProxyStatus(),
        };
      }
      setWizardBrowserProxyUpstream(port);
      armBootstrapAutoStop();
      emitLog('browser', `Браузер мастера переключён на прокси регистрации (:${port})`, 'info');
      emitProxyStatus();
      return { ok: true, status: getProxyStatus() };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      emitLog('bootstrap', `Ошибка запуска прокси владельца: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus() };
    } finally {
      bootstrapStartPromise = null;
    }
  })();
  return bootstrapStartPromise;
}

function assertValidIpcSender(event: Electron.IpcMainInvokeEvent | undefined): void {
  if (app.isPackaged) {
    if (
      !event?.sender ||
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents ||
      (event.senderFrame &&
        mainWindow.webContents?.mainFrame &&
        event.senderFrame !== mainWindow.webContents.mainFrame)
    ) {
      throw new Error('Недопустимый отправитель IPC.');
    }
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed() && event?.sender && event.sender !== mainWindow.webContents) {
    throw new Error('Недопустимый отправитель IPC.');
  }
}

function registerIpcHandlers(): void {
  // Prevent a deploy, OAuth or late IPC write from crossing profile boundaries.
  let pendingCalls = 0;
  let loginInProgress = false;
  const handle = (channel: string, handler: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => any) => {
    ipcMain.handle(channel, async (event, ...args) => {
      assertValidIpcSender(event);
      if (switching) throw new Error('Выполняется переключение VPN-профиля.');
      pendingCalls++;
      try { return await handler(event, ...args); } finally { pendingCalls--; }
    });
  };
  const changeProfileInternal = async (id?: string, fromFailover = false): Promise<{ ok: boolean; error?: string }> => {
    if (
      switching ||
      pendingCalls ||
      deploying ||
      gcoreSetupInProgress ||
      loginInProgress ||
      (failoverInProgress && !fromFailover) ||
      updateDownloadInFlight ||
      relaunchingElevated ||
      cleanupPromise ||
      cleanupDone
    ) {
      return { ok: false, error: 'Дождитесь завершения текущей операции.' };
    }
    switching = true;
    try {
      try {
        if (id !== undefined && !(await listProfiles()).some(profile => profile.id === id)) return { ok: false, error: 'Профиль не найден.' };
        if (id === getActiveProfileId()) return { ok: true };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
      desiredPersonal = false;
      personalSessionEpoch++;
      bootstrapEpoch++;
      tunActive = false;
      combinedActive = false;
      resetHandshakeErrors();
      autoStopTriggered = false;
      if (!fromFailover) failoverProfileTriedIds.clear();
      cachedTrafficLine = '';
      lastLeakTest = null;
      lastNodeTests = [];
      cancelReconnect();
      speedTestAbort?.abort();
      stopNodeHealth();
      trafficMonitor.stop();
      await personalQueue;
      await telegramQueue;
      clearBootstrapAutoStop();
      await sysProxy.disable();
      appliedSysProxyPort = null;
      await singbox.stopAll();
      await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
      stopWizardBrowserProxy();
      lastOAuthUrl = null;
      personalPort = undefined;
      tgProxyLanEnabled = false;
      reconnectAttempts = 0;
      lastError = null;
      if (id === undefined) await createProfile(); else await activateProfile(id);
      appInitialized = false;
      invalidateLogSecretsCache();
      emitProxyStatus();
      // Main-process reload is allowed even with renderer navigation blocked.
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
      }, 0);
      return { ok: true };
    } catch (error) {
      emitProxyStatus();
      return { ok: false, error: String(error) };
    } finally { switching = false; }
  };
  switchProfileFn = changeProfileInternal;

  ipcMain.handle('profiles:change', async (event, id?: string) => {
    try {
      assertValidIpcSender(event);
    } catch {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    return changeProfileInternal(id);
  });
  handle('app:init', async () => {
    const state = await loadState();
    appInitialized = true;
    syncLogSecrets(state);
    const corruptBackup = consumeCorruptStateBackup();
    if (corruptBackup) {
      emitLog(
        'app',
        `Обнаружен повреждённый state.json — старая копия сохранена в ${corruptBackup}. Создана новая конфигурация.`,
        'warn'
      );
    }
    const stateEncrypted = await canEncryptState();
    if (!stateEncrypted) emitLog('app', 'Защищённое хранилище недоступно: настройки могут храниться в открытом виде.', 'warn');
    if (sysProxyRecoveredOnBoot) {
      sysProxyRecoveredOnBoot = false;
      emitLog(
        'myvpn',
        'Восстановлены настройки системного прокси ОС после прошлого аварийного завершения.',
        'warn'
      );
    }
    const detected = findChromiumBrowser();
    cachedProfiles = await listProfiles();
    const elevated = isElevated();
    if (autoStartVpnOnBoot && elevated && cachedVpnReady && !singbox.personal.isRunning) {
      autoStartVpnOnBoot = false;
      setTimeout(() => {
        void startMyVpnFn?.();
      }, 300);
    }
    return {
      status: getProxyStatus(),
      state,
      stateEncrypted,
      profiles: cachedProfiles,
      activeProfileId: getActiveProfileId(),
      oauthLoggedIn: hasOAuthToken() || Boolean(state.cfApiToken),
      browserName: detected.browserName,
      elevated,
    };
  });

  handle('bootstrap:start', async () => startBootstrapInternal());

  handle('bootstrap:stop', async () => {
    bootstrapEpoch++;
    clearBootstrapAutoStop();
    setWizardBrowserProxyUpstream(null);
    await singbox.stopBootstrap();
    emitLog('browser', 'Прокси выключен — браузер мастера теперь работает напрямую (без перезапуска)', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });

  handle('browser:openUrl', async (_e, url: string, useProxy = true) => {
    if (typeof url !== 'string' || !isAllowedExternalUrl(url)) {
      return { ok: false, error: 'Недопустимая схема URL' };
    }
    let port: number | null = null;
    let warning: string | undefined;
    if (useProxy) {
      if (singbox.bootstrap.isRunning && singbox.bootstrap.port !== null) {
        port = singbox.bootstrap.port;
      } else if (singbox.isBootstrapConfigured()) {
        const started = await startBootstrapInternal();
        if (started.ok && singbox.bootstrap.port !== null) {
          port = singbox.bootstrap.port;
        } else {
          warning = `${started.error || 'Не удалось запустить временный прокси.'} Страница открыта напрямую.`;
        }
      } else if (singbox.personal.isRunning) {
        // Свой VPN уже включён: используем его прокси (или системный TUN при tunActive) без предупреждения
        port = tunActive ? null : singbox.personal.port;
      } else {
        warning = 'Временный прокси не настроен — страница открыта напрямую. Если сайт не грузится, включите свой VPN.';
      }
    }
    const res = await openInWizardBrowser(url, port, (msg, lvl = 'info') => emitLog('browser', msg, lvl));
    return res.ok && warning ? { ...res, warning } : res;
  });

  handle('subscription:publishCombined', async () => {
    if (deploying || loginInProgress || switching || cleanupPromise || cleanupDone) return { ok: false, error: 'Дождитесь завершения операции.' };
    deploying = true;
    try {
      const profiles = await loadAllReadyProfiles();
      const { publishCombinedSubscription, validateGeneratedSubscription } = await import('./deploy');
      profiles.forEach(profile => validateGeneratedSubscription(profile.state));
      await deployBpbPages(singbox.bootstrap.port ?? (singbox.personal.isRunning ? singbox.personal.port : null),
        (message, level) => emitLog('cf', message, level));
      const url = await publishCombinedSubscription(profiles.map(profile => profile.state),
        singbox.bootstrap.port ?? (singbox.personal.isRunning ? singbox.personal.port : null),
        (message, level) => emitLog('cf', message, level));
      return { ok: true, url };
    } catch (error) {
      return { ok: false, error: redactLogMessage(String(error), getDynamicSecretValues()) };
    } finally { deploying = false; }
  });

  handle('subscription:openHiddify', async () => {
    const state = await loadState();
    const host = state.gcoreDomain;
    if (!host || !state.mainDomain || state.pendingGcoreDomain ||
        !/^[a-z0-9.-]+$/i.test(host) || !/^[a-z0-9_-]{4,128}$/i.test(state.securePath)) {
      return { ok: false, error: 'Проверьте адрес подписки в настройках Gcore.' };
    }
    try {
      const url = new URL('https://' + host);
      if (url.hostname !== host.toLowerCase() || !url.hostname.includes('.') || net.isIP(url.hostname)) throw new Error();
      await shell.openExternal('hiddify://import/' + url.origin + '/' + state.securePath + '/gcore#' + encodeURIComponent(state.subscriptionTitle || state.projectName));
      return { ok: true };
    } catch {
      return { ok: false, error: 'Не удалось открыть Hiddify. Проверьте установку приложения или скопируйте ссылку.' };
    }
  });

  handle('browser:openExternal', async (_e, url: string) => {
    if (typeof url !== 'string' || !isAllowedExternalUrl(url)) {
      emitLog('browser', `Заблокировано открытие небезопасной ссылки: ${String(url)}`, 'warn');
      return { ok: false, error: 'Недопустимая схема URL' };
    }
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitLog('browser', `Не удалось открыть ссылку: ${error}`, 'error');
      return { ok: false, error };
    }
  });

  handle('browser:clearCookies', async () => {
    return clearCleanBrowserProfile((msg, lvl = 'info') => emitLog('browser', msg, lvl));
  });

  handle('cf:reopenOAuth', async (_e, useCleanBrowser = true) => {
    if (!lastOAuthUrl) {
      return { ok: false, error: 'Сначала нажмите «Подключить Cloudflare (OAuth)».' };
    }
    if (useCleanBrowser) {
      if (singbox.isBootstrapConfigured() && (!singbox.bootstrap.isRunning || singbox.bootstrap.port === null)) {
        const started = await startBootstrapInternal();
        if (!started.ok || singbox.bootstrap.port === null) {
          return {
            ok: false,
            error: started.error || 'Не удалось запустить временный прокси.',
          };
        }
      }
      if (!lastOAuthUrl) return { ok: false, error: 'Вход завершён или отменён.' };
      return openInWizardBrowser(lastOAuthUrl, singbox.bootstrap.port, (msg, lvl = 'info') =>
        emitLog('browser', msg, lvl)
      );
    }
    try {
      await shell.openExternal(lastOAuthUrl);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitLog('browser', `Не удалось открыть OAuth-ссылку: ${error}`, 'error');
      return { ok: false, error };
    }
  });

  handle('cf:cancelLogin', async () => {
    cancelWranglerLogin();
    lastOAuthUrl = null;
    emitLog('cf', 'Ожидание OAuth отменено', 'info');
    return true;
  });

  handle('cf:tokenUrl', () => CF_API_TOKEN_CREATION_URL);

  handle('cf:loginWithToken', async (_e, rawToken: unknown) => {
    if (cleanupPromise || cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (loginInProgress || deploying) return { ok: false, error: 'Вход или деплой уже выполняется.' };
    loginInProgress = true;
    try {
      const token = normalizeCfApiToken(typeof rawToken === 'string' ? rawToken : '');
      const port = singbox.bootstrap.isRunning ? singbox.bootstrap.port : null;
      const info = await ensureAccountInfo(port, (msg, lvl = 'info') => emitLog('cf', msg, lvl), token);
      emitLog('cf', `Успешный вход Cloudflare по API-токену: ${info.accEmail}`, 'info');
      const state = await loadState();
      syncLogSecrets(state);
      return { ok: true, accEmail: info.accEmail, accId: info.accId, state };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitLog('cf', `Ошибка входа по API-токену Cloudflare: ${error}`, 'error');
      return { ok: false, error };
    } finally {
      loginInProgress = false;
    }
  });

  handle('cf:login', async (_e, useSystemDefault = false) => {
    if (cleanupPromise || cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (loginInProgress || deploying) return { ok: false, error: 'Вход или деплой уже выполняется.' };
    loginInProgress = true;
    try {
      let port = singbox.bootstrap.port;
      if (!useSystemDefault && (!singbox.bootstrap.isRunning || port === null)) {
        if (singbox.isBootstrapConfigured()) {
          const started = await startBootstrapInternal();
          if (!started.ok || singbox.bootstrap.port === null) return { ok: false, error: started.error || 'Не удалось запустить временный прокси.' };
          port = singbox.bootstrap.port;
        } else { port = null; }
      }
      lastOAuthUrl = null;
      emitLog('cf', 'Запуск Cloudflare OAuth — откроется браузер, нажмите «Allow»...', 'info');
      await startWranglerOAuthLogin(
        port,
        (oauthUrl) => {
          lastOAuthUrl = oauthUrl;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('cf:oauthUrl', oauthUrl);
          }
          if (useSystemDefault) {
            emitLog('cf', 'Открываем OAuth в вашем основном браузере...', 'info');
            void shell.openExternal(oauthUrl).catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              emitLog('browser', `Не удалось открыть OAuth-ссылку: ${msg}`, 'error');
            });
          } else {
            emitLog('cf', 'Открываем OAuth в изолированном браузере...', 'info');
            void openInWizardBrowser(oauthUrl, port, (msg, lvl = 'info') =>
              emitLog('browser', msg, lvl)
            );
          }
        },
        (msg, lvl = 'info') => emitLog('cf', msg, lvl)
      );
      lastOAuthUrl = null;
      const info = await ensureAccountInfo(port, (msg, lvl = 'info') => emitLog('cf', msg, lvl));
      emitLog('cf', `Успешный вход Cloudflare: ${info.accEmail}`, 'info');
      const state = await loadState();
      syncLogSecrets(state);
      return { ok: true, accEmail: info.accEmail, accId: info.accId, state };
    } catch (err) {
      lastOAuthUrl = null;
      const error = err instanceof Error ? err.message : String(err);
      emitLog('cf', `Ошибка входа Cloudflare: ${error}`, 'error');
      return { ok: false, error };
    } finally { loginInProgress = false; }
  });

  handle('cf:deployBpb', async (_e, gcoreDomain?: string) => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', state: await loadState() };
    }
    if (gcoreDomain !== undefined && typeof gcoreDomain !== 'string') {
      return { ok: false, error: 'Некорректный домен Gcore', state: await loadState() };
    }
    if (deploying || loginInProgress) return { ok: false, error: 'Деплой или вход уже выполняется.', state: await loadState() };
    deploying = true;
    try {
      const state = await deployBpbPages(
        singbox.bootstrap.port,
        (msg, lvl = 'info') => emitLog('cf', msg, lvl),
        gcoreDomain
      );
      syncLogSecrets(state);
      return { ok: true, state };
    } catch (err) {
      const rawError = err instanceof Error ? err.message : String(err);
      const error = redactLogMessage(rawError, getDynamicSecretValues());
      emitLog('cf', `Ошибка деплоя BPB: ${error}`, 'error');
      return { ok: false, error, state: await loadState() };
    } finally { deploying = false; }
  });

  handle('state:update', async (_e, patch: Partial<BuilderState>) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Некорректные настройки.');
    const allowed: Partial<BuilderState> = {};
    if (patch.subscriptionTitle !== undefined) {
      if (typeof patch.subscriptionTitle !== 'string' || patch.subscriptionTitle.length > 80 || /[\r\n\0]/.test(patch.subscriptionTitle)) throw new Error('Название подписки должно содержать до 80 символов.');
      allowed.subscriptionTitle = patch.subscriptionTitle.trim();
    }
    if (patch.nodes !== undefined) {
      if (Array.isArray(patch.nodes) && patch.nodes.length === 0) throw new Error('Оставьте хотя бы один IP-адрес Gcore.');
      if (!Array.isArray(patch.nodes) || patch.nodes.length > 100) throw new Error('Некорректный список IPv4.');
      const seenIps = new Set<string>();
      const normalizedNodes: Array<[string, string]> = [];
      for (const n of patch.nodes) {
        if (!Array.isArray(n) || n.length !== 2 || typeof n[0] !== 'string' || typeof n[1] !== 'string') {
          throw new Error('Некорректный список IPv4.');
        }
        const ip = n[0].trim();
        const label = n[1];
        if (label.length > 120 || net.isIP(ip) !== 4) {
          throw new Error('Некорректный список IPv4.');
        }
        if (isDisallowedNodeIpv4(ip)) {
          throw new Error(`Недопустимый приватный или зарезервированный IPv4: ${ip}`);
        }
        if (seenIps.has(ip)) {
          throw new Error(`Дублирующийся IPv4-адрес: ${ip}`);
        }
        seenIps.add(ip);
        normalizedNodes.push([ip, label]);
      }
      allowed.nodes = normalizedNodes;
      const current = await loadState();
      const selected = /^node-(\d+)$/.exec(current.selectedNodeTag ?? '');
      if (selected) {
        const ip = current.nodes[Number(selected[1]) - 1]?.[0];
        const newIndex = normalizedNodes.findIndex(([address]) => address === ip);
        allowed.selectedNodeTag = newIndex < 0 ? 'auto' : 'node-' + (newIndex + 1);
      }
    }
    if (typeof patch.autoReconnect === 'boolean') allowed.autoReconnect = patch.autoReconnect;
    if (typeof patch.protectSystemProxy === 'boolean') allowed.protectSystemProxy = patch.protectSystemProxy;
    if (typeof patch.minimizeToTray === 'boolean') allowed.minimizeToTray = patch.minimizeToTray;
    if (typeof patch.autoStart === 'boolean') {
      allowed.autoStart = patch.autoStart;
      applyAutoStartSetting(patch.autoStart);
    }
    if (typeof patch.autoFailoverIp === 'boolean') allowed.autoFailoverIp = patch.autoFailoverIp;
    if (typeof patch.autoFailoverProfile === 'boolean') allowed.autoFailoverProfile = patch.autoFailoverProfile;
    if (typeof patch.killSwitch === 'boolean') allowed.killSwitch = patch.killSwitch;
    if (typeof patch.notifications === 'boolean') allowed.notifications = patch.notifications;
    if (typeof patch.hotkey === 'string' && patch.hotkey.length <= 64 && !/[\r\n\0]/.test(patch.hotkey)) {
      allowed.hotkey = patch.hotkey.trim();
      registerVpnHotkey(allowed.hotkey);
    }
    if (patch.language === 'auto' || patch.language === 'ru' || patch.language === 'en') {
      allowed.language = patch.language;
    }
    if (patch.theme === 'dark' || patch.theme === 'light' || patch.theme === 'system') {
      allowed.theme = patch.theme;
    }
    const updated = await updateState(allowed);
    syncLogSecrets(updated);
    if (allowed.autoFailoverIp !== undefined) nodeHealth?.refresh();
    syncTray();
    return updated;
  });

  handle('gcore:probeNodes', async (_e, nodes: Array<[string, string]>, sniHost: string) => {
    if (
      !Array.isArray(nodes) ||
      typeof sniHost !== 'string' ||
      nodes.some((n) => !Array.isArray(n) || n.length !== 2 || typeof n[0] !== 'string' || typeof n[1] !== 'string')
    ) {
      return [];
    }
    const limitedNodes = nodes.slice(0, 100);
    emitLog('app', `Пингуем ${limitedNodes.length} IP-адресов Gcore напрямую (без прокси)...`, 'info');
    const results = await probeGcoreNodes(limitedNodes, sniHost);
    lastNodeTests = results;
    return results;
  });

  handle('gcore:testSub', async (_e, gcoreDomain: string, securePath: string) => {
    if (typeof gcoreDomain !== 'string' || typeof securePath !== 'string') {
      return { ok: false, error: 'Некорректные параметры проверки подписки' };
    }
    emitLog('app', `Проверяем доступность подписки напрямую...`, 'info');
    return testDirectSubscription(gcoreDomain, securePath);
  });

  handle('gcore:autoSetup', async (_e, apiToken: string) => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (typeof apiToken !== 'string' || !apiToken.trim()) {
      return { ok: false, error: 'Некорректный API-токен Gcore.' };
    }
    if (gcoreSetupInProgress) {
      return { ok: false, error: 'Настройка Gcore CDN уже выполняется.' };
    }
    gcoreSetupInProgress = true;
    try {
      const state = await loadState();
      if (!state.mainDomain) {
        return { ok: false, error: 'Сначала завершите Шаг 2 (установка Cloudflare Pages).' };
      }
      let port = singbox.bootstrap.port;
      if ((!singbox.bootstrap.isRunning || port === null) && singbox.isBootstrapConfigured()) {
        const started = await startBootstrapInternal();
        if (started.ok && singbox.bootstrap.port !== null) {
          port = singbox.bootstrap.port;
        }
      }
      if (port === null && singbox.personal.isRunning && !tunActive) {
        port = singbox.personal.port;
      }
      if (cleanupPromise || cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.' };
      }
      const result = await autoSetupGcoreCdn(apiToken, state.mainDomain, port, (msg, lvl = 'info') => emitLog('app', msg, lvl));
      if (result.ok && result.gcoreDomain) {
        const updated = await updateState({ pendingGcoreDomain: result.gcoreDomain });
        syncLogSecrets(updated);
      }
      return result;
    } finally {
      gcoreSetupInProgress = false;
    }
  });

  const startMyVpnInternal = async (failoverEpoch?: number) => serializePersonal(async () => {
    if (failoverEpoch !== undefined && personalSessionEpoch !== failoverEpoch) {
      return { ok: false, error: 'Состояние подключения изменилось.', status: getProxyStatus() };
    }
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus() };
    }
    if (switching) {
      return { ok: false, error: 'Выполняется переключение VPN-профиля.', status: getProxyStatus() };
    }
    if (singbox.personal.isRunning && (tunActive || (sysProxy.enabled && appliedSysProxyPort === singbox.personal.port))) {
      return { ok: true, status: getProxyStatus() };
    }
    cancelReconnect();
    reconnectAttempts = 0;
    personalSessionEpoch++;
    desiredPersonal = true;
    combinedActive = false;
    lastError = null;
    let startupMode: Recovery['mode'] = 'proxy';
    try {
      bootstrapEpoch++;
      clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      await singbox.stopBootstrap();
      if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
      const state = await loadState();
      syncLogSecrets(state);
      const wantTun = state.connectionMode === 'tun';
      startupMode = wantTun ? 'tun' : 'proxy';
      const elevated = isElevated();
      const canUseElevatedHelper =
        wantTun &&
        !elevated &&
        typeof (singbox as unknown as { supportsElevatedTunHelper?: () => boolean }).supportsElevatedTunHelper === 'function' &&
        (singbox as unknown as { supportsElevatedTunHelper: () => boolean }).supportsElevatedTunHelper();
      if (wantTun && !elevated && !canUseElevatedHelper) {
        const reverted = await updateState({ connectionMode: 'proxy' });
        syncLogSecrets(reverted);
        tunActive = false;
        desiredPersonal = false;
        lastError = 'Для режима TUN требуются права администратора. Режим возвращён на системный прокси.';
        emitLog('myvpn', lastError, 'warn');
        emitProxyStatus();
        return { ok: false, error: lastError, status: getProxyStatus(), state: reverted };
      }
      const port = await startVpnEngine(state, canUseElevatedHelper, !wantTun && sysProxy.enabled ? personalPort : undefined);
      resetHandshakeErrors();
      autoStopTriggered = false;
      if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
      personalPort = port;
      if (wantTun) {
        if (sysProxy.enabled) {
          await sysProxy.disable().then(() => {
            appliedSysProxyPort = null;
          }, reportRestoreFailure);
        }
        tunActive = true;
      } else {
        tunActive = false;
        if (!sysProxy.enabled || appliedSysProxyPort !== port) {
          await sysProxy.enable(port);
          appliedSysProxyPort = port;
        }
      }
      if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
      if (!singbox.personal.isRunning) throw new Error('Личный VPN остановился при запуске.');
      await startMonitoring();
      if (failoverEpoch === undefined) failoverProfileTriedIds.clear();
      else void verifyRecovery('backup-route');
      emitLog(
        'myvpn',
        wantTun
          ? `Личный VPN запущен в режиме TUN${state.killSwitch ? ' + Kill Switch' : ''} (локальный mixed :${port})`
          : `Личный VPN запущен и включён системный прокси (127.0.0.1:${port})`,
        'info'
      );
      emitProxyStatus();
      return { ok: true, status: getProxyStatus() };
    } catch (err) {
      tunActive = false;
      lastError = err instanceof Error ? err.message : String(err);
      desiredPersonal = false;
      let protect = false;
      try { protect = !!(await loadState()).protectSystemProxy; } catch { /* state unavailable */ }
      if (!protect) {
        await sysProxy.disable().then(() => {
          appliedSysProxyPort = null;
        }, reportRestoreFailure);
      } else if (!sysProxy.enabled) {
        appliedSysProxyPort = null;
      }
      await singbox.stopPersonal().catch(() => {});
      await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
      recordRecovery(/EADDRINUSE|address already in use/i.test(lastError ?? '') ? 'port-busy' : 'startup', 'stopped', startupMode);
      emitLog('myvpn', `Ошибка запуска личного VPN: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus() };
    }
  });
  startMyVpnFn = startMyVpnInternal;
  handle('myvpn:start', async () => startMyVpnInternal());

  const stopMyVpnInternal = async (expectedSession?: number, reason?: string) => serializePersonal(async () => {
    if (switching || (expectedSession !== undefined && expectedSession !== personalSessionEpoch)) return getProxyStatus();
    desiredPersonal = false;
    personalSessionEpoch++;
    tunActive = false;
    combinedActive = false;
    resetHandshakeErrors();
    autoStopTriggered = false;
    cancelReconnect();
    speedTestAbort?.abort();
    stopNodeHealth();
    trafficMonitor.stop();
    lastError = reason ?? null;
    try {
      await sysProxy.disable();
      appliedSysProxyPort = null;
    } catch (error) {
      // Keep the listener alive while the OS may still be pointing at it.
      reportRestoreFailure(error);
      emitProxyStatus();
      return getProxyStatus();
    }
    await singbox.stopPersonal();
    await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl));
    cachedTrafficLine = '';
    personalPort = undefined;
    emitLog('myvpn', 'Личный VPN и системный прокси остановлены', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });
  stopMyVpnFn = stopMyVpnInternal;
  handle('myvpn:stop', async () => stopMyVpnInternal());

  handle('profiles:listDetailed', async () => listProfilesDetailed());

  handle('profiles:buildCombinedSub', async () => {
    try {
      const ready = await loadAllReadyProfiles();
      if (ready.length === 0) {
        return { ok: false, error: 'Нет ни одного готового профиля для объединения.' };
      }
      const links: string[] = [];
      ready.forEach((p, pIdx) => {
        const host = p.state.gcoreDomain?.trim() || '';
        const fp = p.state.utlsFingerprint || 'chrome';
        const prefix = ready.length > 1 ? `[${pIdx + 1}] ` : '';
        const encodedUuid = encodeURIComponent(p.state.vlUUID);
        const encodedHost = encodeURIComponent(host);
        const encodedFp = encodeURIComponent(fp);
        for (const [ip, name] of p.state.nodes) {
          const cleanIp = ip.trim();
          if (!cleanIp) continue;
          const hostAddr = net.isIP(cleanIp) === 6 ? `[${cleanIp}]` : cleanIp;
          const label = `${prefix}${name || cleanIp}`;
          links.push(
            `vless://${encodedUuid}@${hostAddr}:443?encryption=none&security=tls&sni=${encodedHost}&fp=${encodedFp}&alpn=http%2F1.1&type=ws&host=${encodedHost}&eh=Sec-WebSocket-Protocol&ed=2560&path=%2Fvl%2Fgcore#${encodeURIComponent(label)}`
          );
        }
      });
      return {
        ok: true,
        linksText: links.join('\n'),
        totalLinks: links.length,
        profilesUsed: ready.length,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  const startCombinedInternal = async (failoverEpoch?: number) =>
    serializePersonal(async () => {
      if (failoverEpoch !== undefined && personalSessionEpoch !== failoverEpoch) {
        return { ok: false, error: 'Состояние подключения изменилось.', status: getProxyStatus() };
      }
      if (cleanupPromise || cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus() };
      }
      if (switching) {
        return { ok: false, error: 'Выполняется переключение VPN-профиля.', status: getProxyStatus() };
      }
      cancelReconnect();
      reconnectAttempts = 0;
      personalSessionEpoch++;
      desiredPersonal = true;
      lastError = null;
      try {
        bootstrapEpoch++;
        clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        await singbox.stopBootstrap();
        if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
        const readyProfiles = await loadAllReadyProfiles();
        if (readyProfiles.length === 0) {
          desiredPersonal = false;
          return { ok: false, error: 'Нет готовых профилей для запуска общего VPN.', status: getProxyStatus() };
        }
        const activeState = await loadState();
        syncLogSecrets(activeState);
        if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
        const wantTun = activeState.connectionMode === 'tun';
        const elevated = isElevated();
        const canUseElevatedHelper =
          wantTun &&
          !elevated &&
          typeof (singbox as unknown as { supportsElevatedTunHelper?: () => boolean }).supportsElevatedTunHelper === 'function' &&
          (singbox as unknown as { supportsElevatedTunHelper: () => boolean }).supportsElevatedTunHelper();
        if (wantTun && !elevated && !canUseElevatedHelper) {
          desiredPersonal = false;
          return { ok: false, error: 'Для режима TUN требуются права администратора.', status: getProxyStatus() };
        }
        const port = await startVpnEngine(activeState, canUseElevatedHelper, !wantTun && sysProxy.enabled ? personalPort : undefined, readyProfiles);
        resetHandshakeErrors();
        autoStopTriggered = false;
        if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
        personalPort = port;
        combinedActive = true;
        if (wantTun) {
          if (sysProxy.enabled) {
            await sysProxy.disable().then(() => {
              appliedSysProxyPort = null;
            }, reportRestoreFailure);
          }
          tunActive = true;
        } else {
          tunActive = false;
          if (!sysProxy.enabled || appliedSysProxyPort !== port) {
            await sysProxy.enable(port);
            appliedSysProxyPort = port;
          }
        }
        if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
        if (!singbox.personal.isRunning) throw new Error('Общий VPN остановился при запуске.');
        await startMonitoring();
        if (failoverEpoch === undefined) failoverProfileTriedIds.clear();
      else void verifyRecovery('backup-route');
        emitLog('myvpn', `Общий VPN запущен (объединено аккаунтов: ${readyProfiles.length}, порт :${port})`, 'info');
        emitProxyStatus();
        return { ok: true, status: getProxyStatus(), profilesUsed: readyProfiles.length };
      } catch (err) {
        tunActive = false;
        combinedActive = false;
        desiredPersonal = false;
        lastError = err instanceof Error ? err.message : String(err);
        let protect = false;
        try { protect = !!(await loadState()).protectSystemProxy; } catch { /* state unavailable */ }
        if (!protect) {
          await sysProxy.disable().then(() => {
            appliedSysProxyPort = null;
          }, reportRestoreFailure);
        } else if (!sysProxy.enabled) {
          appliedSysProxyPort = null;
        }
        await singbox.stopPersonal().catch(() => {});
        await killSwitch.disable((m, lvl) => emitLog('myvpn', m, lvl)).catch(() => {});
        emitLog('myvpn', `Ошибка запуска общего VPN: ${lastError}`, 'error');
        emitProxyStatus();
        return { ok: false, error: lastError, status: getProxyStatus() };
      }
    });
  startCombinedFn = startCombinedInternal;
  handle('myvpn:startCombined', async () => startCombinedInternal());
  handle('myvpn:retryRules', async (_event, sessionId: unknown) => {
    const current = getProxyStatus();
    if (!current.myVpnRunning || current.reconnecting || current.sessionId === undefined || current.sessionId !== sessionId ||
        !current.rules || !Object.values(current.rules).includes('unavailable')) {
      return { ok: false, status: current, error: 'Подключение изменилось. Проверьте состояние VPN.' };
    }
    const stopped = await stopMyVpnInternal(current.sessionId);
    if (stopped.myVpnRunning || stopped.systemProxyEnabled || stopped.lastError) {
      return { ok: false, status: stopped, error: stopped.lastError || 'Не удалось перезапустить VPN.' };
    }
    const epoch = current.sessionId + 1;
    return current.combinedActive ? startCombinedInternal(epoch) : startMyVpnInternal(epoch);
  });

  handle('tgproxy:start', async (_e, lan = false) => serializeTelegram(async () => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus(), state: await loadState() };
    }
    lastError = null;
    const desiredLan = Boolean(lan);
    try {
      const currentState = await loadState();
      syncLogSecrets(currentState);
      const port = await singbox.startTelegramProxy(currentState, desiredLan);
      if (cleanupPromise || cleanupDone) {
        await singbox.stopTelegramProxy().catch(() => {});
        throw new Error('Приложение завершает работу.');
      }
      if (!singbox.telegram.isRunning) {
        throw new Error('Telegram SOCKS5-прокси остановился при запуске.');
      }
      tgProxyLanEnabled = desiredLan;
      const nextState = await updateState({ tgProxyLan: desiredLan, tgProxyPort: port });
      syncLogSecrets(nextState);
      const hostInfo = tgProxyLanEnabled
        ? `0.0.0.0:${port} (LAN IP: ${detectLanIpv4() || '127.0.0.1'})`
        : `127.0.0.1:${port}`;
      emitLog('myvpn', `Telegram SOCKS5-прокси запущен на ${hostInfo} (системный прокси ОС НЕ включается)`, 'info');
      emitProxyStatus();
      return { ok: true, status: getProxyStatus(), state: nextState };
    } catch (err) {
      tgProxyLanEnabled = false;
      lastError = err instanceof Error ? err.message : String(err);
      await singbox.stopTelegramProxy().catch(() => {});
      emitLog('myvpn', `Ошибка запуска Telegram SOCKS5: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus(), state: await loadState() };
    }
  }));

  handle('tgproxy:stop', async () => serializeTelegram(async () => {
    tgProxyLanEnabled = false;
    await singbox.stopTelegramProxy();
    emitLog('myvpn', 'Telegram SOCKS5-прокси остановлен', 'info');
    emitProxyStatus();
    return getProxyStatus();
  }));

  handle('myvpn:diagnosePath', async () => {
    const epoch = personalSessionEpoch;
    const profile = getActiveProfileId();
    const { diagnoseConnectionPath } = await import('./gcoreTest');
    const steps = await diagnoseConnectionPath(await loadState());
    if (profile !== getActiveProfileId() || epoch !== personalSessionEpoch) throw new Error('Подключение изменилось. Повторите проверку.');
    return steps;
  });

  handle('myvpn:diagnose', diagnoseConnection);
  handle('state:backup', async () => {
    if (cleanupPromise || cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (!(await canEncryptState())) return { ok: false, error: 'Системное шифрование недоступно.' };
    try {
      const state = await loadState();
      // Force migration before exporting; copy only encrypted state, never OAuth credentials.
      const updated = await updateState({});
      syncLogSecrets(updated);
      const selected = await dialog.showSaveDialog({ title: 'Зашифрованная резервная копия', defaultPath: `${state.projectName}.vpnbackup`, filters: [{ name: 'VPN Builder', extensions: ['vpnbackup'] }] });
      if (selected.canceled || !selected.filePath) return { ok: false, canceled: true };
      const encrypted = fs.readFileSync(getStatePath());
      if (JSON.parse(encrypted.toString('utf8')).encrypted !== true) return { ok: false, error: 'Конфигурация не зашифрована; экспорт отменён.' };
      fs.writeFileSync(selected.filePath, encrypted, { mode: 0o600 });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  handle('state:restore', async () => {
    if (cleanupPromise || cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (deploying || loginInProgress || gcoreSetupInProgress || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) return { ok: false, error: 'Остановите прокси и дождитесь завершения деплоя.' };
    const selected = await dialog.showOpenDialog({ title: 'Восстановить конфигурацию', properties: ['openFile'], filters: [{ name: 'VPN Builder', extensions: ['vpnbackup'] }] });
    if (selected.canceled || !selected.filePaths[0]) return { ok: false, canceled: true };
    const confirm = await dialog.showMessageBox({ type: 'warning', buttons: ['Отмена', 'Заменить конфигурацию'], defaultId: 0, cancelId: 0, message: 'Текущая конфигурация будет заменена. Сначала сохраните её копию.' });
    if (confirm.response !== 1) return { ok: false, canceled: true };
    if (cleanupPromise || cleanupDone || deploying || loginInProgress || gcoreSetupInProgress || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) return { ok: false, error: 'Сначала остановите активные операции.' };
    try {
      const restored = await restoreStateBackup(selected.filePaths[0]);
      syncLogSecrets(restored);
      return { ok: true, state: restored };
    } catch (error) { return { ok: false, error: String(error) }; }
  });

  function parseDomains(input: unknown): string[] {
    if (!Array.isArray(input) || input.length > 200) throw new Error('В каждом списке допускается до 200 доменов.');
    const domains = new Set<string>();
    for (const value of input) {
      const domain = typeof value === 'string' ? normalizeDirectDomain(value) : null;
      if (!domain) throw new Error('Проверьте адреса сайтов. Укажите домены без IP-адресов и учётных данных.');
      domains.add(domain);
    }
    return [...domains];
  }

  handle('myvpn:previewRoute', async (_event, domain: unknown, application: unknown, draft: unknown) => {
    if (typeof domain !== 'string' || typeof application !== 'string' || application.length > 260 ||
        !draft || typeof draft !== 'object') throw new Error('Укажите сайт и приложение.');
    const state = await loadState();
    const raw = draft as Record<string, unknown>;
    return previewRoute({
      ...state,
      directDomains: parseDomains(raw.directDomains),
      vpnDomains: parseDomains(raw.vpnDomains),
    }, domain, application.trim());
  });

  handle('security:update-settings', async (event, patch: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw new Error('Недопустимый отправитель IPC.');
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('Некорректные настройки безопасности.');
    }
    const raw = patch as Record<string, unknown>;
    const allowed: Partial<BuilderState> = {};
    if (raw.dnsUpstream !== undefined) {
      if (raw.dnsUpstream !== 'cloudflare' && raw.dnsUpstream !== 'quad9' && raw.dnsUpstream !== 'adguard') {
        throw new Error('Недопустимый DoH DNS-провайдер.');
      }
      allowed.dnsUpstream = raw.dnsUpstream;
    }
    if (raw.strictTls13 !== undefined) {
      if (typeof raw.strictTls13 !== 'boolean') {
        throw new Error('Некорректное значение настройки строгого TLS 1.3.');
      }
      allowed.strictTls13 = raw.strictTls13;
    }
    if (raw.utlsFingerprint !== undefined) {
      if (
        raw.utlsFingerprint !== 'chrome' &&
        raw.utlsFingerprint !== 'firefox' &&
        raw.utlsFingerprint !== 'safari' &&
        raw.utlsFingerprint !== 'randomized'
      ) {
        throw new Error('Недопустимый отпечаток uTLS.');
      }
      allowed.utlsFingerprint = raw.utlsFingerprint;
    }
    if (raw.tlsFragment !== undefined) {
      if (raw.tlsFragment !== 'off' && raw.tlsFragment !== 'fragment' && raw.tlsFragment !== 'record') {
        throw new Error('Недопустимый режим TLS Fragment.');
      }
      allowed.tlsFragment = raw.tlsFragment;
    }
    if (raw.adBlock !== undefined) {
      if (typeof raw.adBlock !== 'boolean') {
        throw new Error('Некорректное значение блокировки рекламы.');
      }
      allowed.adBlock = raw.adBlock;
    }
    if (raw.splitMode !== undefined) {
      if (raw.splitMode !== 'all' && raw.splitMode !== 'foreign' && raw.splitMode !== 'sites') {
        throw new Error('Недопустимый режим раздельного туннелирования.');
      }
      allowed.splitMode = raw.splitMode;
    }
    if (raw.connectionMode !== undefined) {
      if (raw.connectionMode !== 'proxy' && raw.connectionMode !== 'tun') {
        throw new Error('Недопустимый режим подключения.');
      }
      allowed.connectionMode = raw.connectionMode;
    }
    for (const field of ['directDomains', 'vpnDomains'] as const) {
      if (raw[field] !== undefined) allowed[field] = parseDomains(raw[field]);
    }
    if (raw.directApps !== undefined) {
      if (!Array.isArray(raw.directApps) || raw.directApps.length > 100) {
        throw new Error('Некорректный список приложений-исключений (максимум 100).');
      }
      const seen = new Set<string>();
      const cleaned: string[] = [];
      for (const item of raw.directApps) {
        if (typeof item !== 'string') continue;
        const entry = item.trim().replace(/[\r\n\0]+/g, '');
        if (!entry || entry.length > 260) continue;
        const k = entry.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        cleaned.push(entry);
      }
      allowed.directApps = cleaned;
    }
    if (raw.appsSplitMode !== undefined) {
      if (raw.appsSplitMode !== 'exclude' && raw.appsSplitMode !== 'include') {
        throw new Error('Недопустимый режим фильтрации приложений.');
      }
      allowed.appsSplitMode = raw.appsSplitMode;
    }
    if (raw.chainProxyUrl !== undefined) {
      if (typeof raw.chainProxyUrl !== 'string') {
        throw new Error('Некорректная ссылка Chain Proxy.');
      }
      const trimmedChain = raw.chainProxyUrl.trim();
      if (!trimmedChain) {
        allowed.chainProxyUrl = '';
      } else {
        if (!parseChainProxyOutbound(trimmedChain)) {
          throw new Error('Некорректный формат Chain Proxy. Поддерживаются socks5://, http:// и https://.');
        }
        allowed.chainProxyUrl = trimmedChain;
      }
    }
    const updated = await updateState(allowed);
    syncLogSecrets(updated);
    if (singbox.personal.isRunning || singbox.telegram.isRunning) {
      emitLog(
        'myvpn',
        'Настройки шифрования обновлены. Перезапустите VPN или Telegram-прокси, чтобы применить изменения.',
        'info'
      );
    }
    return updated;
  });

  handle('security:rotate-keys', async (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      throw new Error('Недопустимый отправитель IPC.');
    }
    if (
      deploying ||
      loginInProgress ||
      gcoreSetupInProgress ||
      desiredPersonal ||
      sysProxy.enabled ||
      singbox.telegram.isRunning ||
      singbox.bootstrap.isRunning ||
      cleanupPromise ||
      cleanupDone
    ) {
      return {
        ok: false,
        error: 'Остановите прокси и дождитесь завершения активных операций перед ротацией ключей.',
      };
    }
    try {
      const state = await rotateProfileSecrets();
      syncLogSecrets(state);
      emitLog(
        'app',
        'Ключи профиля ротированы. Передеплойте BPB Worker и обновите подписку на устройствах.',
        'warn'
      );
      return { ok: true, state };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  });

  handle('security:export-portable-backup', async (event, passphrase: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (typeof passphrase !== 'string' || passphrase.length < 8) {
      return { ok: false, error: 'Пароль должен содержать не менее 8 символов.' };
    }
    try {
      const state = await loadState();
      const selected = await dialog.showSaveDialog({
        title: 'Экспорт портативной резервной копии',
        defaultPath: `${state.projectName}.vpnbak`,
        filters: [{ name: 'VPN Builder Portable Backup', extensions: ['vpnbak'] }],
      });
      if (selected.canceled || !selected.filePath) {
        return { ok: false, canceled: true };
      }
      if (cleanupPromise || cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.' };
      }
      const encryptedJson = await exportPortableBackup(passphrase);
      fs.writeFileSync(selected.filePath, encryptedJson, { mode: 0o600, encoding: 'utf8' });
      emitLog('app', 'Портативная зашифрованная резервная копия (.vpnbak) сохранена.', 'info');
      return { ok: true, path: selected.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  });

  handle('security:import-portable-backup', async (event, passphrase: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (typeof passphrase !== 'string' || passphrase.length < 8) {
      return { ok: false, error: 'Пароль должен содержать не менее 8 символов.' };
    }
    if (deploying || loginInProgress || gcoreSetupInProgress || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) {
      return { ok: false, error: 'Остановите прокси и дождитесь завершения деплоя.' };
    }
    try {
      const selected = await dialog.showOpenDialog({
        title: 'Импорт портативной резервной копии',
        properties: ['openFile'],
        filters: [{ name: 'VPN Builder Portable Backup', extensions: ['vpnbak'] }],
      });
      if (selected.canceled || !selected.filePaths[0]) {
        return { ok: false, canceled: true };
      }
      const confirm = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Отмена', 'Заменить конфигурацию'],
        defaultId: 0,
        cancelId: 0,
        message: 'Текущая конфигурация будет заменена данными из портативной резервной копии. Сначала сохраните её копию.',
      });
      if (confirm.response !== 1) {
        return { ok: false, canceled: true };
      }
      if (cleanupPromise || cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.' };
      }
      if (deploying || loginInProgress || gcoreSetupInProgress || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) {
        return { ok: false, error: 'Сначала остановите активные операции.' };
      }
      const filePath = selected.filePaths[0];
      const stat = fs.statSync(filePath);
      if (typeof stat.isFile === 'function' && !stat.isFile()) {
        return { ok: false, error: 'Выбранный путь не является файлом резервной копии.' };
      }
      if (stat.size > 1024 * 1024) {
        return { ok: false, error: 'Файл резервной копии слишком большой (максимум 1 МБ).' };
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      if (cleanupPromise || cleanupDone || deploying || loginInProgress || gcoreSetupInProgress || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) {
        return { ok: false, error: 'Сначала остановите активные операции.' };
      }
      const state = await importPortableBackup(raw, passphrase);
      syncLogSecrets(state);
      emitLog('app', 'Портативная резервная копия (.vpnbak) успешно импортирована.', 'info');
      return { ok: true, state };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  });
  handle('app:copyText', (_e, text: string) => {
    if (typeof text !== 'string') return false;
    clipboard.writeText(text);
    return true;
  });

  handle('app:readClipboard', () => {
    try {
      return clipboard.readText() || '';
    } catch {
      return '';
    }
  });

  handle('updates:check', async () => runUpdateCheck(true));

  handle('updates:download', async () => {
    if (updateDownloadInFlight) {
      return { ok: false, error: 'Скачивание обновления уже выполняется.' };
    }
    updateDownloadInFlight = true;
    try {
      const info = lastUpdateInfo && lastUpdateInfo.updateAvailable ? lastUpdateInfo : await runUpdateCheck(true);
      if (!info.ok || !info.updateAvailable || !info.downloadAsset) {
        return { ok: false, error: info.error || 'Нет доступного файла обновления для вашей ОС.' };
      }
      const destDir = path.join(app.getPath('userData'), 'updates');
      const proxyPort = singbox.personal.isRunning ? singbox.personal.port : singbox.bootstrap.port;
      emitLog('app', `Скачиваем обновление ${info.downloadAsset.name}…`, 'info');
      const res = await downloadAndVerifyUpdate(info.downloadAsset, destDir, 5, proxyPort, true, message => emitLog('app', message));
      if (!res.ok || !res.filePath) {
        emitLog('app', `Ошибка скачивания обновления: ${res.error}`, 'error');
        return res;
      }
      if (res.sha256Verified !== true) {
        const errMsg = 'Контрольная сумма SHA-256 не подтверждена. Запуск установщика отменён.';
        emitLog('app', errMsg, 'error');
        return { ok: false, error: errMsg };
      }
      emitLog(
        'app',
        `Обновление скачано и проверено (SHA-256 OK): ${path.basename(res.filePath)}`,
        'info'
      );
      let launched = false;
      try {
        const openErr = await shell.openPath(res.filePath);
        launched = openErr === '';
        if (!launched) {
          shell.showItemInFolder(res.filePath);
        }
      } catch {
        shell.showItemInFolder(res.filePath);
      }
      if (launched && process.platform === 'win32' && res.filePath.toLowerCase().endsWith('.exe')) {
        emitLog('app', 'Установщик запущен — закрываем VPN Builder для установки обновления…', 'info');
        isQuitting = true;
        const quitTimer = setTimeout(() => {
          void Promise.race([
            cleanupAll().catch(() => {}),
            new Promise<void>((r) => setTimeout(r, 4000)),
          ]).finally(() => {
            try {
              app.releaseSingleInstanceLock();
            } catch {
              // ignore
            }
            app.quit();
            const hardExitTimer = setTimeout(() => {
              app.exit(0);
            }, 2000);
            hardExitTimer.unref?.();
          });
        }, 300);
        quitTimer.unref?.();
      }
      return { ...res, launched };
    } finally {
      updateDownloadInFlight = false;
    }
  });

  handle('bpb:upgrade', async () => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (deploying || loginInProgress || gcoreSetupInProgress) {
      return { ok: false, error: 'Дождитесь завершения текущей операции.' };
    }
    deploying = true;
    try {
      return await upgradeBpbWorker({
        userDataDir: app.getPath('userData'),
        deployFn: async () => {
          const updated = await deployBpbPages(
            singbox.bootstrap.port,
            (msg, lvl = 'info') => emitLog('cf', msg, lvl)
          );
          syncLogSecrets(updated);
        },
        onLog: (msg, lvl = 'info') => emitLog('cf', msg, lvl),
      });
    } finally {
      deploying = false;
    }
  });

  handle('app:relaunchElevated', async () => {
    if (process.platform !== 'win32') {
      return { ok: false, error: 'Автоматический перезапуск с правами администратора поддерживается только на Windows.' };
    }
    if (isElevated()) {
      return { ok: true };
    }
    if (relaunchingElevated) {
      return { ok: false, error: 'Запрос прав администратора уже открыт.' };
    }
    relaunchingElevated = true;
    let lockReleased = false;
    try {
      const { execFile } = await import('node:child_process');
      const resolveValidatedPortableExe = (): string => {
        const portableExe = process.env.PORTABLE_EXECUTABLE_FILE?.trim();
        const portableDir = process.env.PORTABLE_EXECUTABLE_DIR?.trim();
        if (!app.isPackaged || !portableExe || !portableDir || !path.isAbsolute(portableExe) || !fs.existsSync(portableExe)) {
          return process.execPath;
        }
        try {
          const tmpReal = fs.realpathSync(os.tmpdir()).toLowerCase();
          const execReal = fs.realpathSync(process.execPath).toLowerCase();
          const tmpPrefix = tmpReal.endsWith(path.sep) ? tmpReal : `${tmpReal}${path.sep}`;
          if (!execReal.startsWith(tmpPrefix)) return process.execPath;
          const portableReal = fs.realpathSync(portableExe);
          const dirReal = fs.realpathSync(portableDir);
          if (path.dirname(portableReal).toLowerCase() !== dirReal.toLowerCase()) return process.execPath;
          if (!/^VPN[- ]Builder.*\.exe$/i.test(path.basename(portableReal))) return process.execPath;
          return portableReal;
        } catch {
          return process.execPath;
        }
      };
      const exePath = resolveValidatedPortableExe();
      const cwd = path.dirname(exePath);
      const sysRoot = process.env.SystemRoot || 'C:\\Windows';
      const psCandidate = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const psExe = fs.existsSync(psCandidate) ? psCandidate : 'powershell.exe';

      const appPath = !app.isPackaged ? app.getAppPath() : '';
      const psScript = app.isPackaged
        ? "$ErrorActionPreference='Stop'; Start-Process -FilePath $env:VPN_ELEV_EXE -ArgumentList '--auto-start-vpn' -WorkingDirectory $env:VPN_ELEV_CWD -Verb RunAs"
        : "$ErrorActionPreference='Stop'; $a = '\"' + $env:VPN_ELEV_ARG + '\" --auto-start-vpn'; Start-Process -FilePath $env:VPN_ELEV_EXE -ArgumentList $a -WorkingDirectory $env:VPN_ELEV_CWD -Verb RunAs";

      await cleanupAll();

      if (typeof app.releaseSingleInstanceLock === 'function') {
        app.releaseSingleInstanceLock();
        lockReleased = true;
      }

      emitLog('app', `Запрашиваем запуск с правами администратора: ${path.basename(exePath)}`, 'info');
      await new Promise<void>((resolve, reject) => {
        execFile(
          psExe,
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          {
            windowsHide: true,
            timeout: 120_000,
            env: {
              ...process.env,
              VPN_ELEV_EXE: exePath,
              VPN_ELEV_CWD: cwd,
              ...(appPath ? { VPN_ELEV_ARG: appPath } : {}),
            },
          },
          (err, _stdout, stderr) => {
            if (err) {
              const detail = (stderr || err.message || '').trim();
              reject(new Error(detail || 'Не удалось запустить с правами администратора.'));
            } else {
              resolve();
            }
          }
        );
      });

      emitLog('app', 'Права администратора получены — перезапускаем приложение…', 'info');
      isQuitting = true;
      setImmediate(() => {
        app.quit();
      });
      return { ok: true };
    } catch (err) {
      isQuitting = false;
      cleanupPromise = null;
      cleanupDone = false;
      if (lockReleased && typeof app.requestSingleInstanceLock === 'function') {
        app.requestSingleInstanceLock();
      }
      const raw = err instanceof Error ? err.message : String(err);
      const canceled = /canceled by the user|отменена пользователем|1223/i.test(raw);
      const msg = canceled
        ? 'Запрос прав администратора отменён пользователем.'
        : `Не удалось открыть с правами администратора: ${raw}`;
      emitLog('app', msg, canceled ? 'warn' : 'error');
      return { ok: false, canceled, error: msg };
    } finally {
      relaunchingElevated = false;
    }
  });

  handle('apps:pick', async () => {
    const filters =
      process.platform === 'win32'
        ? [{ name: 'Программы', extensions: ['exe'] }]
        : process.platform === 'darwin'
          ? [{ name: 'Приложения', extensions: ['app'] }]
          : [{ name: 'Все файлы', extensions: ['*'] }];
    const selected = await dialog.showOpenDialog({
      title: 'Выберите программу для исключения из VPN',
      properties: ['openFile'],
      filters,
    });
    if (selected.canceled || !selected.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    return { ok: true, name: path.basename(selected.filePaths[0]), filePath: selected.filePaths[0] };
  });

  handle('diagnostics:export', async () => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const selected = await dialog.showSaveDialog({
      title: 'Сохранить диагностический бандл',
      defaultPath: `vpn-builder-diagnostics-${stamp}.zip`,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (selected.canceled || !selected.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      const state = await loadState();
      const sanitizeIpText = (text: string): string =>
        text
          .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP скрыт]')
          .replace(/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}\b/gi, '[IPv6 скрыт]');
      const sanitizedLeakTest = lastLeakTest
        ? {
            ...lastLeakTest,
            directIp: lastLeakTest.directIp ? '[IP скрыт]' : undefined,
            proxyIp: lastLeakTest.proxyIp ? '[IP скрыт]' : undefined,
            items: Array.isArray(lastLeakTest.items)
              ? lastLeakTest.items.map((item) => ({
                  ...item,
                  detail: typeof item.detail === 'string' ? sanitizeIpText(item.detail) : item.detail,
                }))
              : [],
          }
        : null;
      const summary = {
        exportedAt: new Date().toISOString(),
        appVersion: typeof app.getVersion === 'function' ? app.getVersion() : 'unknown',
        electron: process.versions.electron,
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        mode: state.connectionMode || 'proxy',
        splitMode: state.splitMode || 'all',
        dnsUpstream: state.dnsUpstream || 'cloudflare',
        strictTls13: state.strictTls13 !== false,
        tlsFragment: state.tlsFragment || 'off',
        adBlock: Boolean(state.adBlock),
        killSwitch: Boolean(state.killSwitch),
        killSwitchActive: getProxyStatus().killSwitchActive,
        autoFailoverIp: state.autoFailoverIp !== false,
        autoFailoverProfile: Boolean(state.autoFailoverProfile),
        directDomainsCount: state.directDomains?.length ?? 0,
        vpnDomainsCount: state.vpnDomains?.length ?? 0,
        directAppsCount: state.directApps?.length ?? 0,
        nodesCount: state.nodes?.length ?? 0,
        tunActive,
        myVpnRunning: singbox.personal.isRunning,
        systemProxyEnabled: sysProxy.enabled,
        elevated: isElevated(),
        lastLeakTest: sanitizedLeakTest,
        lastNodeTests,
      };
      const redactedSummary = redactLogMessage(JSON.stringify(summary, null, 2), getDynamicSecretValues());
      const zipBuf = buildZipBuffer([
        { name: 'summary.json', content: redactedSummary },
        { name: 'logs.txt', content: logBuffer.join('\n') || '(no logs recorded)' },
      ]);
      fs.writeFileSync(selected.filePath, zipBuf, { mode: 0o600 });
      emitLog('app', `Диагностический бандл сохранён: ${path.basename(selected.filePath)}`, 'info');
      return { ok: true, path: selected.filePath };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  handle('net:get-traffic', () => trafficMonitor.getStats());

  handle('myvpn:serviceNode', async (_e, goal: unknown) => {
    if (goal !== 'youtube' && goal !== 'discord' && goal !== 'ai') return { ok: false, error: 'Неизвестный сервис.' };
    const health = nodeHealth;
    if (!health) return { ok: false, error: 'Сначала запустите VPN.' };
    try {
      const results = await health.selectService(goal);
      return { ok: results.some(result => result.ok), results,
        error: results.some(result => result.ok) ? undefined : 'Подходящий узел не найден. Текущий выбор сохранён.' };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Проверка не завершена.' };
    }
  });

  handle('myvpn:selectNode', async (_e, tag: unknown) => {
    if (typeof tag !== 'string' || !/^(?:auto|priority|node-\d+|p\d+-n\d+)$/.test(tag)) {
      return { ok: false, error: 'Недопустимый идентификатор узла' };
    }
    const epoch = personalSessionEpoch;
    return serializePersonal(async () => {
      const session = nodeHealth;
      const state = await loadState();
      if (epoch !== personalSessionEpoch || switching || cleanupPromise || cleanupDone) {
        return { ok: false, error: 'Подключение изменилось.' };
      }
      const node = session?.status.nodes.find(item => item.tag === tag);
      const manual = tag !== 'auto' && tag !== 'priority';
      if (manual && (session ? !node : !/^node-\d+$/.test(tag) || !state.nodes[Number(tag.slice(5)) - 1])) {
        return { ok: false, error: 'Узел отсутствует в текущем пуле.' };
      }
      if (singbox.personal.isRunning && !session) return { ok: false, error: 'Подключение ещё запускается.' };
      if (session) {
        try {
          await session.select(tag);
        } catch {
          return { ok: false, error: 'Не удалось подтвердить переключение узла.' };
        }
        if (epoch !== personalSessionEpoch || session !== nodeHealth || switching || cleanupPromise || cleanupDone) {
          return { ok: false, error: 'Подключение изменилось.' };
        }
      }
      // Combined tags belong to this session only. Never persist them in an individual profile.
      if (combinedActive) return { ok: true, selectedNodeTag: tag, appliedLive: true, state };
      const index = node ? state.nodes.findIndex(([ip]) => ip === node.ip) : -1;
      const selectedNodeTag = node ? (index < 0 ? 'auto' : 'node-' + (index + 1)) : tag;
      const updated = await updateState({ selectedNodeTag });
      syncLogSecrets(updated);
      return { ok: true, selectedNodeTag, appliedLive: Boolean(session), state: updated };
    });
  });

  handle('myvpn:connections', async (_event, sessionId: unknown, closeId?: unknown) => {
    const { personalClashPort: port, personalClashSecret: secret } = singbox;
    const current = () => sessionId === personalSessionEpoch && !reconnecting && singbox.personal.isRunning &&
      (tunActive || sysProxy.enabled) &&
      port === singbox.personalClashPort && secret === singbox.personalClashSecret;
    if (!port || !secret || !current() || (closeId !== undefined && typeof closeId !== 'string')) {
      return { error: 'Подключение изменилось. Обновите список.' };
    }
    try {
      const connections = await inspectConnections(port, secret, closeId);
      if (current()) return { connections };
    } catch {
      return { error: closeId ? 'Не удалось закрыть соединение. Обновите список.' : 'Не удалось получить список соединений.' };
    }
    return { error: 'Подключение изменилось. Обновите список.' };
  });

  handle('myvpn:getNodeDelays', async () => {
    const status = nodeHealth?.status;
    if (!status || !singbox.personal.isRunning) return { ok: false, error: 'VPN не запущен' };
    return { ok: true, now: status.active?.tag, delays: status.delays };
  });

  const ipCheckPromises = new Map<string, Promise<import('../shared/types').PublicIpInfo>>();
  const MAX_IPINFO_BYTES = 64 * 1024;
  handle('myvpn:checkPublicIp', async () => {
    const viaProxy = Boolean(singbox.personal.isRunning);
    const port = viaProxy && !tunActive ? singbox.personal.port : null;
    const key = `${personalSessionEpoch}:${port}:${nodeHealth?.status.active?.tag ?? ''}`;
    const existing = ipCheckPromises.get(key);
    if (existing) return existing;
    const promise = (async (): Promise<import('../shared/types').PublicIpInfo> => {
      const start = Date.now();
      try {
        const probe = session.fromPartition('vpn-builder-ipcheck');
        await probe.setProxy(
          port ? { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${port}` } : { mode: 'direct' }
        );
        await probe.closeAllConnections();
        const res = await probe.fetch('https://ipinfo.io/json', {
          signal: AbortSignal.timeout(7000),
          cache: 'no-store',
          redirect: 'error',
        });
        if (res.ok) {
          const contentLen = Number(res.headers?.get?.('content-length') ?? 0);
          if (Number.isFinite(contentLen) && contentLen > MAX_IPINFO_BYTES) {
            await Promise.resolve(res.body?.cancel?.()).catch(() => {});
            throw new Error('Ответ ipinfo.io превышает лимит 64 КБ.');
          }
          let bodyText = '';
          if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            const chunks: Uint8Array[] = [];
            let total = 0;
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                  total += value.byteLength;
                  if (total > MAX_IPINFO_BYTES) {
                    await reader.cancel().catch(() => {});
                    throw new Error('Ответ ipinfo.io превышает лимит 64 КБ.');
                  }
                  chunks.push(value);
                }
              }
            } finally {
              reader.releaseLock?.();
            }
            bodyText = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
          } else {
            bodyText = await res.text();
            if (Buffer.byteLength(bodyText, 'utf8') > MAX_IPINFO_BYTES) {
              throw new Error('Ответ ipinfo.io превышает лимит 64 КБ.');
            }
          }
          const parsed = JSON.parse(bodyText) as {
            ip?: string;
            country?: string;
            city?: string;
            org?: string;
          };
          if (typeof parsed.ip === 'string' && parsed.ip) {
            return {
              ok: true,
              ip: parsed.ip,
              country: typeof parsed.city === 'string' && parsed.city ? parsed.city : undefined,
              countryCode: typeof parsed.country === 'string' ? parsed.country.toUpperCase() : undefined,
              isp: typeof parsed.org === 'string' ? parsed.org : undefined,
              viaProxy,
              latencyMs: Date.now() - start,
            };
          }
        }
      } catch {
        // Fallback to netTests checkPublicIp below
      }
      return checkPublicIp(port);
    })().finally(() => {
      if (ipCheckPromises.get(key) === promise) {
        ipCheckPromises.delete(key);
      }
    });
    ipCheckPromises.set(key, promise);
    return promise;
  });

  handle('myvpn:getConfigPreview', async () => {
    try {
      const state = await loadState();
      const cfg = buildPersonalSingboxConfig(singbox.personal.port || 10809, state);
      const redacted = redactSingboxConfigForPreview(cfg);
      return { ok: true, configJson: JSON.stringify(redacted, null, 2) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  handle('net:leak-test', async () => {
    const port = singbox.personal.isRunning ? singbox.personal.port : null;
    const state = await loadState();
    const report = await runLeakTest({ proxyPort: port, state, tunActive } as Parameters<typeof runLeakTest>[0] & { tunActive?: boolean });
    lastLeakTest = report;
    return report;
  });

  handle('net:speed-test', async (_e, rawOptions: unknown) => {
    const port = singbox.personal.isRunning ? singbox.personal.port : null;
    if (!port) {
      return {
        ok: false,
        sizeMb: 5,
        direction: 'both',
        error: 'Сначала запустите VPN.',
      };
    }
    if (speedTestAbort) {
      return {
        ok: false,
        sizeMb: 5,
        direction: 'both',
        error: 'Тест скорости уже выполняется.',
      };
    }
    const optsObj = (rawOptions && typeof rawOptions === 'object' ? rawOptions : {}) as Record<string, unknown>;
    const sizeMb = ([1, 5, 10, 25].includes(Number(optsObj.sizeMb)) ? Number(optsObj.sizeMb) : 5) as 1 | 5 | 10 | 25;
    const direction =
      optsObj.direction === 'download' || optsObj.direction === 'upload' || optsObj.direction === 'both'
        ? optsObj.direction
        : 'both';
    const controller = new AbortController();
    speedTestAbort = controller;
    try {
      return await runSpeedTest(port, { sizeMb, direction }, controller.signal);
    } finally {
      if (speedTestAbort === controller) {
        speedTestAbort = null;
      }
    }
  });

  handle('net:speed-test-cancel', () => {
    if (speedTestAbort) {
      speedTestAbort.abort();
      return true;
    }
    return false;
  });

  handle('net:scan-clean-ips', async (_e, customIps: unknown) => {
    const state = await loadState();
    const sniHost = state.gcoreDomain?.trim() || '';
    if (!sniHost) {
      return {
        ok: false,
        results: [],
        skippedPrivate: 0,
        error: 'Сначала укажите домен Gcore CDN.',
      };
    }
    const list = Array.isArray(customIps)
      ? customIps.filter((item): item is string => typeof item === 'string').slice(0, 30)
      : [];
    emitLog('app', 'Запущено реальное сканирование Clean IP (TLS + HTTP проверка узлов)…', 'info');
    const requestPath = state.securePath ? `/${encodeURIComponent(state.securePath)}/gcore` : '/';
    return scanCleanIps(sniHost, list, 30, 3000, { realHttpCheck: true, requestPath });
  });
}

let cleanupPromise: Promise<void> | null = null;
let cleanupDone = false;
function cleanupAll(): Promise<void> {
  if (!cleanupPromise) {
    cleanupPromise = (async () => {
      isQuitting = true;
      if (updateCheckTimer) {
        clearTimeout(updateCheckTimer);
        updateCheckTimer = null;
      }
      desiredPersonal = false;
      personalSessionEpoch++;
      bootstrapEpoch++;
      cancelReconnect();
      speedTestAbort?.abort();
      stopNodeHealth();
      trafficMonitor.stop();
      await personalQueue;
      await telegramQueue;
      tgProxyLanEnabled = false;
      clearBootstrapAutoStop();
      cancelWranglerLogin();
      stopWizardBrowserProxy();
      await sysProxy.disable().then(() => {
        appliedSysProxyPort = null;
      }, reportRestoreFailure);
      await (typeof (singbox as unknown as { disposeAll?: () => Promise<void> }).disposeAll === 'function'
        ? (singbox as unknown as { disposeAll: () => Promise<void> }).disposeAll()
        : singbox.stopAll()
      ).catch(() => {});
      await killSwitch.disable().catch(() => {});
      if (registeredHotkey) {
        try {
          globalShortcut.unregister(registeredHotkey);
        } catch {
          // ignore
        }
        registeredHotkey = null;
      }
      tgProxyLanEnabled = false;
      trayController?.destroy();
      trayController = null;
    })().finally(() => {
      cleanupDone = true;
    });
  }
  return cleanupPromise;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  if (typeof app.exit === 'function') {
    app.exit(0);
  } else {
    app.quit();
  }
} else {
  app.on('web-contents-created', (_event, contents) => {
    if (typeof contents?.on === 'function') {
      contents.on('will-attach-webview', (e) => {
        e.preventDefault();
      });
    }
  });

  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(async () => {
    try {
      sysProxyRecoveredOnBoot = await sysProxy.recoverIfDirty();
    } catch (error) {
      reportRestoreFailure(error);
    }
    try {
      const bootState = await loadState();
      syncLogSecrets(bootState);
      if (typeof bootState.autoStart === 'boolean') {
        applyAutoStartSetting(bootState.autoStart);
      }
      if (bootState.hotkey) {
        registerVpnHotkey(bootState.hotkey);
      }
    } catch {
      // Safe fallback; UI will report decryption/corrupt errors on app:init
    }
    registerIpcHandlers();
    powerMonitor?.on('resume', () => nodeHealth?.refresh(true));
    const startHidden = process.argv.includes('--hidden');
    createWindow(startHidden);
    try {
      trayController = new TrayController({
        onShow: () => showMainWindow(),
        onToggleVpn: () => {
          if (singbox.personal.isRunning || sysProxy.enabled || reconnecting) {
            void stopMyVpnFn?.();
          } else {
            void startMyVpnFn?.();
          }
        },
        onSelectProfile: (id) => {
          void switchProfileFn?.(id);
        },
        onQuit: () => {
          isQuitting = true;
          app.quit();
        },
      });
      cachedProfiles = await listProfiles();
      trayController.init({
        visualState: getTrayVisualState(),
        vpnActive: Boolean(singbox.personal.isRunning || sysProxy.enabled || reconnecting),
        vpnReady: cachedVpnReady,
        profiles: cachedProfiles,
        activeProfileId: getActiveProfileId(),
        locale: cachedLocale,
      });
    } catch {
      trayController = null;
    }

    updateCheckTimer = setTimeout(() => {
      updateCheckTimer = null;
      void runUpdateCheck(false);
    }, 10_000);
    updateCheckTimer.unref?.();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow(false);
      } else {
        showMainWindow();
      }
    });
  }).catch((err) => {
    emitLog('app', `Ошибка инициализации приложения: ${err instanceof Error ? err.message : String(err)}`, 'error');
  });

  app.on('before-quit', (e) => {
    isQuitting = true;
    if (cleanupDone) return;
    e.preventDefault();
    void cleanupAll().finally(() => {
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!trayController || isQuitting || !cachedMinimizeToTray)) {
      app.quit();
    }
  });
}
