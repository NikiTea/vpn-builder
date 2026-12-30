import { app, globalShortcut, Notification } from 'electron';
import type { AppLogEvent, BuilderState, ProxyStatus, UpdateInfo } from '../../shared/types';
import { cancelWranglerLogin } from '../cloudflare';
import { setWizardBrowserProxyUpstream, stopWizardBrowserProxy } from '../externalBrowser';
import { KillSwitchManager } from '../killSwitch';
import { TrafficMonitor } from '../netTests';
import { SingboxManager } from '../singbox';
import { getActiveProfileId, listProfiles, loadState, updateState } from '../store';
import { SystemProxyManager } from '../systemProxy';
import type { TrayVisualState } from '../tray';
import { checkForUpdates, UPDATE_CHECK_INTERVAL_MS } from '../updates';
import type { MainContext } from './context';
import {
  BOOTSTRAP_MAX_SESSION_MS,
  detectLanIpv4,
  formatBpsCompact,
  readPackageHomepage,
  redactLogMessage,
  resolveAppLocale,
} from './helpers';
import {
  changeProfileInternal,
  scheduleReconnect,
  startBootstrapInternal,
  startCombinedInternal,
  startMyVpnInternal,
  stopMyVpnInternal,
} from './vpnLifecycle';
import { showMainWindow, syncWindowIcon, toggleVpnFromSystem } from './windowTray';
import {
  attemptTunnelFailover,
  diagnoseConnection,
  handleSingboxLog,
  handleSingboxUnexpectedExit,
  recordRecovery,
  startMonitoring,
  stopNodeHealth,
  verifyRecovery,
  verifyTransferConnection,
} from './vpnMonitoring';

const MAX_LOG_BUFFER = 250;

export function getTrayVisualState(ctx: MainContext): TrayVisualState {
  if (ctx.reconnecting) return 'reconnecting';
  if (ctx.singbox.personal.isRunning && (ctx.sysProxy.enabled || ctx.tunActive)) return 'connected';
  return 'disconnected';
}

export function trayDetail(ctx: MainContext): string | undefined {
  if (!ctx.singbox.personal.isRunning || ctx.reconnecting) return undefined;
  const health = ctx.nodeHealth?.status;
  const ip = health?.active?.ip;
  const delay = health?.active && health.delays[health.active.tag];
  const text =
    health?.phase === 'offline'
      ? ctx.cachedLocale === 'en'
        ? 'Offline'
        : 'Нет сети'
      : health?.phase === 'unavailable'
        ? ctx.cachedLocale === 'en'
          ? 'Checking backups'
          : 'Ищем резерв'
        : delay
          ? `${delay} ms`
          : undefined;
  return [ip, text, ctx.cachedTrafficLine].filter(Boolean).join(' • ') || undefined;
}

export function createMainContext(): MainContext {
  let cachedSecretValues: string[] = [];
  let traySyncSeq = 0;

  const sysProxy = new SystemProxyManager();
  const killSwitch = new KillSwitchManager();

  const trafficMonitor = new TrafficMonitor((stats) => {
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.webContents.send('net:traffic', stats);
    }
    if (!ctx.nodeHealth?.checking && stats.active && (stats.upBps > 0 || stats.downBps > 0)) {
      ctx.lastTrafficAt = Date.now();
    }
    const nextLine = stats.active ? `↓ ${formatBpsCompact(stats.downBps)} ↑ ${formatBpsCompact(stats.upBps)}` : '';
    if (nextLine !== ctx.cachedTrafficLine) {
      ctx.cachedTrafficLine = nextLine;
      ctx.trayController?.setTooltipDetail?.(trayDetail(ctx));
    }
  });

  const singbox = new SingboxManager(
    (msg, level = 'info') => handleSingboxLog(ctx, msg, level),
    (name, code, signal) => handleSingboxUnexpectedExit(ctx, name, code, signal)
  );

  const ctx: MainContext = {
    singbox,
    sysProxy,
    killSwitch,
    trafficMonitor,
    logBuffer: [],
    failoverProfileTriedIds: new Set<string>(),
    bootstrapBypassed: false,

    mainWindow: null,
    trayController: null,
    isQuitting: false,
    cachedMinimizeToTray: true,
    cachedVpnReady: false,
    cachedNotifications: true,
    cachedAutoFailoverIp: true,
    cachedAutoFailoverProfile: false,
    cachedLocale: 'ru',
    cachedProfiles: [],
    nodeHealth: undefined,
    lastNodeNotification: 0,
    lastTrafficAt: 0,
    networkTimer: undefined,
    cachedTrafficLine: '',
    registeredHotkey: null,
    lastUpdateInfo: null,
    lastLeakTest: null,
    lastNodeTests: [],
    failoverInProgress: false,
    switching: false,
    personalSessionEpoch: 0,
    updateCheckTimer: null,
    updateCheckInFlight: null,
    updateDownloadInFlight: false,
    speedTestAbort: null,
    autoStartVpnOnBoot: process.argv.includes('--auto-start-vpn'),
    relaunchingElevated: false,
    tunActive: false,
    combinedActive: false,
    lastError: null,
    lastOAuthUrl: null,
    lastCombinedSubUrl: null,
    deploying: false,
    gcoreSetupInProgress: false,
    loginInProgress: false,
    pendingCalls: 0,
    bootstrapAutoStopTimer: null,
    bootstrapStartPromise: null,
    bootstrapEpoch: 0,
    sysProxyRecoveredOnBoot: false,
    appliedSysProxyPort: null,
    tgProxyLanEnabled: false,
    personalQueue: Promise.resolve(),
    telegramQueue: Promise.resolve(),
    diagnosePromise: null,
    transferCheckPromise: null,
    transferCheckAbort: null,
    desiredPersonal: false,
    personalPort: undefined,
    reconnectTimer: null,
    reconnectAttempts: 0,
    reconnecting: false,
    appInitialized: false,
    recovery: undefined,
    personalHandshakeErrors: { http: [], dnsTls: [], eof: [], stall: [] },
    autoStopTriggered: false,
    cleanupPromise: null,
    cleanupDone: false,

    emitLog(source: AppLogEvent['source'], message: string, level: AppLogEvent['level'] = 'info'): void {
      const payload: AppLogEvent = {
        time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
        source,
        message: redactLogMessage(message, ctx.getDynamicSecretValues()),
        level,
      };
      ctx.logBuffer.push(`[${payload.time}] [${payload.level.toUpperCase()}] [${payload.source}] ${payload.message}`);
      if (ctx.logBuffer.length > MAX_LOG_BUFFER) {
        ctx.logBuffer.splice(0, ctx.logBuffer.length - MAX_LOG_BUFFER);
      }
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
        ctx.mainWindow.webContents.send('app:log', payload);
      }
    },

    getProxyStatus(): ProxyStatus {
      const personalRunning = ctx.singbox.personal.isRunning;
      const activeTun = ctx.tunActive && personalRunning;
      return {
        bootstrapConfigured: ctx.singbox.isBootstrapConfigured(),
        bootstrapRunning: ctx.singbox.bootstrap.isRunning,
        bootstrapPort: ctx.singbox.bootstrap.port,
        bootstrapBypassed: ctx.bootstrapBypassed,
        myVpnRunning: activeTun ? true : personalRunning && ctx.sysProxy.enabled,
        myVpnPort: ctx.singbox.personal.port,
        systemProxyEnabled: ctx.sysProxy.enabled,
        tgProxyRunning: ctx.singbox.telegram.isRunning,
        tgProxyPort: ctx.singbox.telegram.port,
        tgProxyLan: ctx.tgProxyLanEnabled,
        tgProxyLanIp: detectLanIpv4(),
        lastError: ctx.lastError,
        reconnecting: ctx.reconnecting,
        proxyProtectionActive: ctx.sysProxy.enabled && !personalRunning,
        tunActive: activeTun,
        killSwitchActive: ctx.killSwitch.active || Boolean(ctx.singbox.personal.helperKillSwitchActive),
        combinedActive: ctx.combinedActive && personalRunning,
        rules: personalRunning ? ctx.singbox.ruleStatus : undefined,
        recovery: ctx.recovery?.session === ctx.personalSessionEpoch ? ctx.recovery : undefined,
        sessionStartedAt: personalRunning ? ctx.sessionStartedAt : undefined,
        sessionId: personalRunning ? ctx.personalSessionEpoch : undefined,
        nodeHealth: personalRunning && !ctx.reconnecting ? ctx.nodeHealth?.status : undefined,
      };
    },

    emitProxyStatus(refreshProfiles = true): void {
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
        ctx.mainWindow.webContents.send('proxy:status', ctx.getProxyStatus());
      }
      ctx.syncTray(refreshProfiles);
    },

    syncTray(refreshProfiles = true): void {
      const visualState = getTrayVisualState(ctx);
      syncWindowIcon(ctx, visualState);
      if (!ctx.trayController) return;
      const seq = refreshProfiles ? ++traySyncSeq : traySyncSeq;
      const readActiveId = (): string => {
        try {
          return getActiveProfileId();
        } catch {
          return 'default';
        }
      };
      const buildSnapshot = (profiles: typeof ctx.cachedProfiles) => ({
        visualState: getTrayVisualState(ctx),
        vpnActive: Boolean(ctx.singbox.personal.isRunning || ctx.sysProxy.enabled || ctx.reconnecting),
        vpnReady: ctx.cachedVpnReady,
        profiles,
        activeProfileId: readActiveId(),
        locale: ctx.cachedLocale,
        tooltipDetail: trayDetail(ctx),
      });
      ctx.trayController.update(buildSnapshot(ctx.cachedProfiles));
      if (!refreshProfiles) return;
      void Promise.resolve(listProfiles())
        .then((profiles) => {
          if (seq !== traySyncSeq) return;
          ctx.cachedProfiles = profiles;
          ctx.trayController?.update(buildSnapshot(profiles));
        })
        .catch(() => {});
    },

    syncLogSecrets(state: Partial<BuilderState> | null | undefined): void {
      if (!state || typeof state !== 'object') {
        cachedSecretValues = [];
        return;
      }
      cachedSecretValues = [
        state.vlUUID,
        state.trPass,
        state.securePath,
        state.tgProxyPass,
        state.cfApiToken,
        state.chainProxyUrl,
      ].filter((v): v is string => typeof v === 'string' && v.length >= 4);
      ctx.cachedMinimizeToTray = state.minimizeToTray !== false;
      ctx.cachedNotifications = state.notifications !== false;
      ctx.cachedAutoFailoverIp = state.autoFailoverIp !== false;
      ctx.cachedAutoFailoverProfile = Boolean(state.autoFailoverProfile);
      ctx.cachedLocale = resolveAppLocale(state.language);
      ctx.cachedVpnReady = Boolean(
        state.mainDomain &&
          state.gcoreDomain &&
          state.securePath &&
          !state.pendingGcoreDomain &&
          Array.isArray(state.nodes) &&
          state.nodes.length > 0
      );
    },

    invalidateLogSecretsCache(): void {
      cachedSecretValues = [];
    },

    getDynamicSecretValues(): string[] {
      const extra = [ctx.singbox.personalClashSecret, ctx.singbox.personalPool?.probe.password];
      return [...cachedSecretValues, ...extra.filter((value): value is string => Boolean(value))];
    },

    notifyUser(title: string, body: string, silent = false): void {
      if (!ctx.cachedNotifications) return;
      const canBalloon =
        process.platform === 'win32' && typeof ctx.trayController?.displayBalloon === 'function';
      if (canBalloon && !app.isPackaged) {
        ctx.trayController?.displayBalloon?.(title, body, 'warning');
        return;
      }
      try {
        if (typeof Notification?.isSupported === 'function' && Notification.isSupported()) {
          const n = new Notification({ title, body, silent });
          n.on('click', () => showMainWindow(ctx));
          n.show();
          return;
        }
      } catch {
        // Fall back to tray balloon below
      }
      if (canBalloon) {
        ctx.trayController?.displayBalloon?.(title, body, 'warning');
      }
    },

    registerVpnHotkey(hotkey?: string): void {
      if (typeof globalShortcut?.unregister !== 'function' || typeof globalShortcut?.register !== 'function') return;
      if (ctx.registeredHotkey) {
        try {
          globalShortcut.unregister(ctx.registeredHotkey);
        } catch {
          // ignore
        }
        ctx.registeredHotkey = null;
      }
      const accel = (hotkey ?? '').trim();
      if (!accel) return;
      try {
        const ok = globalShortcut.register(accel, () => {
          void toggleVpnFromSystem(ctx, 'hotkey');
        });
        if (ok) ctx.registeredHotkey = accel;
      } catch {
        // Invalid accelerator syntax — ignore safely
      }
    },

    reportRestoreFailure(error: unknown): void {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.lastError = `Не удалось восстановить системный прокси. Повторите отключение или перезапустите приложение. ${reason}`;
      ctx.emitLog('myvpn', ctx.lastError, 'error');
    },

    assertValidIpcSender(event: Electron.IpcMainInvokeEvent | undefined): void {
      if (app.isPackaged) {
        if (
          !event?.sender ||
          !ctx.mainWindow ||
          ctx.mainWindow.isDestroyed() ||
          event.sender !== ctx.mainWindow.webContents ||
          (event.senderFrame &&
            ctx.mainWindow.webContents?.mainFrame &&
            event.senderFrame !== ctx.mainWindow.webContents.mainFrame)
        ) {
          throw new Error('Недопустимый отправитель IPC.');
        }
        return;
      }
      if (
        ctx.mainWindow &&
        !ctx.mainWindow.isDestroyed() &&
        event?.sender &&
        event.sender !== ctx.mainWindow.webContents
      ) {
        throw new Error('Недопустимый отправитель IPC.');
      }
    },

    serializePersonal<T>(action: () => Promise<T>): Promise<T> {
      const result = ctx.personalQueue.then(action, action);
      ctx.personalQueue = result.catch(() => {});
      return result;
    },

    serializeTelegram<T>(action: () => Promise<T>): Promise<T> {
      const result = ctx.telegramQueue.then(action, action);
      ctx.telegramQueue = result.catch(() => {});
      return result;
    },

    cancelReconnect(): void {
      if (ctx.reconnectTimer) clearTimeout(ctx.reconnectTimer);
      ctx.reconnectTimer = null;
      ctx.reconnecting = false;
    },

    resetHandshakeErrors(): void {
      ctx.personalHandshakeErrors = { http: [], dnsTls: [], eof: [], stall: [] };
    },

    clearBootstrapAutoStop(): void {
      if (ctx.bootstrapAutoStopTimer) {
        clearTimeout(ctx.bootstrapAutoStopTimer);
        ctx.bootstrapAutoStopTimer = null;
      }
    },

    armBootstrapAutoStop(): void {
      ctx.clearBootstrapAutoStop();
      ctx.bootstrapAutoStopTimer = setTimeout(() => {
        ctx.bootstrapAutoStopTimer = null;
        if (ctx.singbox.bootstrap.isRunning) {
          setWizardBrowserProxyUpstream(null);
          void ctx.singbox.stopBootstrap().then(() => {
            ctx.emitLog('bootstrap', 'Временный прокси регистрации автоматически выключен (лимит сессии 30 мин).', 'warn');
            ctx.emitProxyStatus();
          });
        }
      }, BOOTSTRAP_MAX_SESSION_MS);
    },

    stopNodeHealth: () => stopNodeHealth(ctx),
    startMonitoring: () => startMonitoring(ctx),
    recordRecovery: (scenario, phase, mode, attempt) => recordRecovery(ctx, scenario, phase, mode, attempt),
    verifyRecovery: (scenario, attempt) => verifyRecovery(ctx, scenario, attempt),
    diagnoseConnection: () => diagnoseConnection(ctx),
    verifyTransfer: (autoDisconnect?: boolean) => verifyTransferConnection(ctx, autoDisconnect),
    attemptTunnelFailover: (codeHint, sessionEpoch) => attemptTunnelFailover(ctx, codeHint, sessionEpoch),
    scheduleReconnect: (combined) => scheduleReconnect(ctx, combined),
    startBootstrapInternal: () => startBootstrapInternal(ctx),
    startMyVpnInternal: (failoverEpoch) => startMyVpnInternal(ctx, failoverEpoch),
    stopMyVpnInternal: (expectedSession, reason) => stopMyVpnInternal(ctx, expectedSession, reason),
    startCombinedInternal: (failoverEpoch) => startCombinedInternal(ctx, failoverEpoch),
    changeProfileInternal: (id, fromFailover, removeActiveId) => changeProfileInternal(ctx, id, fromFailover, removeActiveId),

    async runUpdateCheck(force = false): Promise<UpdateInfo> {
      if (ctx.updateCheckInFlight) return ctx.updateCheckInFlight;
      const currentVersion = typeof app.getVersion === 'function' ? app.getVersion() : '0.0.0';
      if (!force) {
        try {
          const st = await loadState();
          ctx.syncLogSecrets(st);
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
      const proxyPort = ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : ctx.singbox.bootstrap.port;
      ctx.updateCheckInFlight = (async () => {
        const info = await checkForUpdates({
          proxyPort,
          currentVersion,
          homepage: readPackageHomepage(),
        });
        if (info.ok) {
          ctx.lastUpdateInfo = info;
          try {
            const updated = await updateState({ lastUpdateCheck: info.checkedAt });
            ctx.syncLogSecrets(updated);
          } catch {
            // Non-fatal
          }
          if (info.updateAvailable) {
            if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
              ctx.mainWindow.webContents.send('updates:available', info);
            }
            if (info.severity === 'critical') {
              ctx.notifyUser(
                ctx.cachedLocale === 'en' ? 'Critical VPN Builder update' : 'Критическое обновление VPN Builder',
                `v${info.latestVersion} — ${info.title || ''}`.trim()
              );
            }
          }
        }
        return info;
      })().finally(() => {
        ctx.updateCheckInFlight = null;
      });
      return ctx.updateCheckInFlight;
    },

    cleanupAll(): Promise<void> {
      if (!ctx.cleanupPromise) {
        ctx.cleanupPromise = (async () => {
          ctx.isQuitting = true;
          // Immediately hide window and remove tray icon so quitting from tray feels instantaneous
          try {
            if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.hide();
          } catch {}
          ctx.trayController?.destroy();
          ctx.trayController = null;
          if (ctx.registeredHotkey) {
            try {
              globalShortcut.unregister(ctx.registeredHotkey);
            } catch {
              // ignore
            }
            ctx.registeredHotkey = null;
          }
          if (ctx.updateCheckTimer) {
            clearTimeout(ctx.updateCheckTimer);
            ctx.updateCheckTimer = null;
          }
          ctx.desiredPersonal = false;
          ctx.personalSessionEpoch++;
          ctx.bootstrapEpoch++;
          ctx.cancelReconnect();
          ctx.speedTestAbort?.abort();
          ctx.stopNodeHealth();
          ctx.trafficMonitor.stop();
          ctx.tgProxyLanEnabled = false;
          ctx.clearBootstrapAutoStop();
          cancelWranglerLogin();
          stopWizardBrowserProxy();
          // Don't block exit indefinitely on queued operations
          await Promise.race([
            Promise.allSettled([ctx.personalQueue, ctx.telegramQueue]),
            new Promise((r) => setTimeout(r, 500)),
          ]);
          // Tear down system proxy, sing-box processes, and kill switch in parallel for fast exit
          const stopSingbox =
            typeof (ctx.singbox as unknown as { disposeAll?: () => Promise<void> }).disposeAll === 'function'
              ? (ctx.singbox as unknown as { disposeAll: () => Promise<void> }).disposeAll()
              : ctx.singbox.stopAll();
          await Promise.allSettled([
            ctx.sysProxy.disable().then(
              () => {
                ctx.appliedSysProxyPort = null;
              },
              (err) => ctx.reportRestoreFailure(err)
            ),
            stopSingbox.catch(() => {}),
            ctx.killSwitch.disable().catch(() => {}),
          ]);
          ctx.tgProxyLanEnabled = false;
        })().finally(() => {
          ctx.cleanupDone = true;
        });
      }
      return ctx.cleanupPromise;
    },
  };

  return ctx;
}
