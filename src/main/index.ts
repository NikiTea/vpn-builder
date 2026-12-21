import { app, BrowserWindow, clipboard, ipcMain, shell, session, dialog } from 'electron';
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
  cancelWranglerLogin,
  hasOAuthToken,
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
import { SingboxManager } from './singbox';
import { consumeCorruptStateBackup, loadState, updateState, getStatePath, canEncryptState, restoreStateBackup, listProfiles, getActiveProfileId, createProfile, activateProfile } from './store';
import { SystemProxyManager } from './systemProxy';

let mainWindow: BrowserWindow | null = null;
const bootstrapBypassed = false;
let lastError: string | null = null;
let lastOAuthUrl: string | null = null;
let deploying = false;
let bootstrapAutoStopTimer: ReturnType<typeof setTimeout> | null = null;
let bootstrapStartPromise: Promise<{ ok: boolean; error?: string; status: ProxyStatus }> | null = null;
let sysProxyRecoveredOnBoot = false;
let tgProxyLanEnabled = false;
let personalQueue: Promise<unknown> = Promise.resolve();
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
function cancelReconnect(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  reconnecting = false;
}
function scheduleReconnect(): void {
  if (!desiredPersonal || reconnectTimer || cleanupPromise || cleanupDone) return;
  if (reconnectAttempts >= 5) {
    reconnecting = false;
    desiredPersonal = false;
    lastError = 'Автопереподключение исчерпано (5 попыток). Запустите VPN вручную или восстановите системный прокси.';
    emitProxyStatus();
    return;
  }
  reconnecting = true;
  const delay = Math.min(30000, 2000 * 2 ** reconnectAttempts++);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void serializePersonal(async () => {
      if (!desiredPersonal || cleanupPromise || cleanupDone) return;
      try {
        const port = await singbox.startPersonal(loadState(), personalPort);
        if (!sysProxy.enabled) await sysProxy.enable(port);
        if (!singbox.personal.isRunning) throw new Error('Процесс остановился при запуске.');
        personalPort = port;
        reconnecting = false;
        lastError = null;
        emitLog('myvpn', 'Соединение с локальным прокси восстановлено.');
        emitProxyStatus();
      } catch {
        await singbox.stopPersonal().catch(() => {});
        scheduleReconnect();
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

function emitLog(
  source: AppLogEvent['source'],
  message: string,
  level: AppLogEvent['level'] = 'info'
): void {
  const payload: AppLogEvent = {
    time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
    source,
    message: message
      .replace(/https?:\/\/[^\s]+/gi, '[URL скрыт]')
      .replace(/\b(Bearer|APIKey)\s+[^\s]+/gi, '$1 [скрыто]')
      .replace(/\b(oauth_token|refresh_token|api_token|authorization|password)\s*[:=]\s*[^\s,;]+/gi, '$1=[скрыто]'),
    level,
  };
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

const singbox = new SingboxManager(
  (msg, level = 'info') => {
    const src = msg.startsWith('[personal]') || msg.startsWith('[telegram]') ? 'myvpn' : 'bootstrap';
    emitLog(src, msg, level);
  },
  (name, code, signal) => {
    const reason = code !== null ? `код ${code}` : signal ? `сигнал ${signal}` : 'неизвестная ошибка';
    if (name === 'personal') {
      lastError = `Личный VPN неожиданно остановился (${reason})`;
      emitLog('myvpn', lastError, 'error');
      void serializePersonal(async () => {
        if (!desiredPersonal || cleanupPromise || cleanupDone || singbox.personal.isRunning) return;
        const settings = loadState();
        if (!settings.protectSystemProxy) await sysProxy.disable().catch(reportRestoreFailure);
        if (settings.autoReconnect !== false) scheduleReconnect();
        else desiredPersonal = false;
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
  return {
    bootstrapConfigured: singbox.isBootstrapConfigured(),
    bootstrapRunning: singbox.bootstrap.isRunning,
    bootstrapPort: singbox.bootstrap.port,
    bootstrapBypassed,
    myVpnRunning: singbox.personal.isRunning && sysProxy.enabled,
    myVpnPort: singbox.personal.port,
    systemProxyEnabled: sysProxy.enabled,
    tgProxyRunning: singbox.telegram.isRunning,
    tgProxyPort: singbox.telegram.port,
    tgProxyLan: tgProxyLanEnabled,
    tgProxyLanIp: detectLanIpv4(),
    lastError,
    reconnecting,
    proxyProtectionActive: sysProxy.enabled && !singbox.personal.isRunning,
  };
}

function emitProxyStatus(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('proxy:status', getProxyStatus());
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 960,
    height: 820,
    minWidth: 780,
    minHeight: 640,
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

  if (process.env.ELECTRON_RENDERER_URL) {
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

function registerIpcHandlers(): void {
  // Prevent a deploy, OAuth or late IPC write from crossing profile boundaries.
  let pendingCalls = 0;
  let switching = false;
  let loginInProgress = false;
  const handle = (channel: string, handler: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => any) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (mainWindow && !mainWindow.isDestroyed() && event?.sender && event.sender !== mainWindow.webContents) {
        throw new Error('Недопустимый отправитель IPC.');
      }
      if (switching) throw new Error('Выполняется переключение VPN-профиля.');
      pendingCalls++;
      try { return await handler(event, ...args); } finally { pendingCalls--; }
    });
  };
  ipcMain.handle('profiles:change', async (event, id?: string) => {
    if (mainWindow && !mainWindow.isDestroyed() && event?.sender && event.sender !== mainWindow.webContents) {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    if (switching || pendingCalls || deploying || cleanupPromise || cleanupDone) return { ok: false, error: 'Дождитесь завершения текущей операции.' };
    if (id !== undefined && !listProfiles().some(profile => profile.id === id)) return { ok: false, error: 'Профиль не найден.' };
    if (id === getActiveProfileId()) return { ok: true };
    switching = true;
    try {
      desiredPersonal = false;
      cancelReconnect();
      await personalQueue;
      clearBootstrapAutoStop();
      await sysProxy.disable();
      await singbox.stopAll();
      stopWizardBrowserProxy();
      lastOAuthUrl = null;
      personalPort = undefined;
      tgProxyLanEnabled = false;
      reconnectAttempts = 0;
      lastError = null;
      if (id === undefined) createProfile(); else activateProfile(id);
      emitProxyStatus();
      // Main-process reload is allowed even with renderer navigation blocked.
      setTimeout(() => mainWindow?.webContents.reload(), 0);
      return { ok: true };
    } catch (error) {
      emitProxyStatus();
      return { ok: false, error: String(error) };
    } finally { switching = false; }
  });
  handle('app:init', async () => {
    const state = loadState();
    const corruptBackup = consumeCorruptStateBackup();
    if (corruptBackup) {
      emitLog(
        'app',
        `Обнаружен повреждённый state.json — старая копия сохранена в ${corruptBackup}. Создана новая конфигурация.`,
        'warn'
      );
    }
    if (!canEncryptState()) emitLog('app', 'Защищённое хранилище недоступно: настройки могут храниться в открытом виде.', 'warn');
    if (sysProxyRecoveredOnBoot) {
      sysProxyRecoveredOnBoot = false;
      emitLog(
        'myvpn',
        'Восстановлены настройки системного прокси ОС после прошлого аварийного завершения.',
        'warn'
      );
    }
    const detected = findChromiumBrowser();
    return {
      status: getProxyStatus(),
      state,
      stateEncrypted: canEncryptState(),
      profiles: listProfiles(),
      activeProfileId: getActiveProfileId(),
      oauthLoggedIn: hasOAuthToken(),
      browserName: detected.browserName,
    };
  });

  handle('bootstrap:start', async () => startBootstrapInternal());

  handle('bootstrap:stop', async () => {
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
    if (useProxy) {
      if (!singbox.bootstrap.isRunning || singbox.bootstrap.port === null) {
        if (!singbox.isBootstrapConfigured()) {
          return {
            ok: false,
            error: 'Временный прокси не настроен. Откройте сайт без прокси или включите свой VPN.',
          };
        }
        const started = await startBootstrapInternal();
        if (!started.ok || singbox.bootstrap.port === null) {
          return {
            ok: false,
            error: started.error || 'Не удалось запустить временный прокси.',
          };
        }
      }
      port = singbox.bootstrap.port;
    }
    return openInWizardBrowser(url, port, (msg, lvl = 'info') => emitLog('browser', msg, lvl));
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

  handle('cf:login', async (_e, useSystemDefault = false) => {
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
      return { ok: true, accEmail: info.accEmail, accId: info.accId, state: loadState() };
    } catch (err) {
      lastOAuthUrl = null;
      const error = err instanceof Error ? err.message : String(err);
      emitLog('cf', `Ошибка входа Cloudflare: ${error}`, 'error');
      return { ok: false, error };
    } finally { loginInProgress = false; }
  });

  handle('cf:deployBpb', async (_e, gcoreDomain?: string) => {
    if (gcoreDomain !== undefined && typeof gcoreDomain !== 'string') {
      return { ok: false, error: 'Некорректный домен Gcore', state: loadState() };
    }
    if (deploying || loginInProgress) return { ok: false, error: 'Деплой или вход уже выполняется.', state: loadState() };
    deploying = true;
    try {
      const state = await deployBpbPages(
        singbox.bootstrap.port,
        (msg, lvl = 'info') => emitLog('cf', msg, lvl),
        gcoreDomain
      );
      return { ok: true, state };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitLog('cf', `Ошибка деплоя BPB: ${error}`, 'error');
      return { ok: false, error, state: loadState() };
    } finally { deploying = false; }
  });

  handle('state:update', (_e, patch: Partial<BuilderState>) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Некорректные настройки.');
    const allowed: Partial<BuilderState> = {};
    if (patch.nodes !== undefined) {
      if (Array.isArray(patch.nodes) && patch.nodes.length === 0) throw new Error('Оставьте хотя бы один IP-адрес Gcore.');
      if (!Array.isArray(patch.nodes) || patch.nodes.length > 100 || patch.nodes.some(n => !Array.isArray(n) || n.length !== 2 || net.isIP(n[0]) !== 4 || typeof n[1] !== 'string' || n[1].length > 120)) throw new Error('Некорректный список IPv4.');
      allowed.nodes = patch.nodes;
    }
    if (typeof patch.autoReconnect === 'boolean') allowed.autoReconnect = patch.autoReconnect;
    if (typeof patch.protectSystemProxy === 'boolean') allowed.protectSystemProxy = patch.protectSystemProxy;
    return updateState(allowed);
  });

  handle('gcore:probeNodes', async (_e, nodes: Array<[string, string]>, sniHost: string) => {
    if (
      !Array.isArray(nodes) ||
      typeof sniHost !== 'string' ||
      nodes.some((n) => !Array.isArray(n) || n.length !== 2 || typeof n[0] !== 'string' || typeof n[1] !== 'string')
    ) {
      return [];
    }
    emitLog('app', `Пингуем ${nodes.length} IP-адресов Gcore напрямую (без прокси)...`, 'info');
    return probeGcoreNodes(nodes, sniHost);
  });

  handle('gcore:testSub', async (_e, gcoreDomain: string, securePath: string) => {
    if (typeof gcoreDomain !== 'string' || typeof securePath !== 'string') {
      return { ok: false, error: 'Некорректные параметры проверки подписки' };
    }
    emitLog('app', `Проверяем доступность подписки напрямую...`, 'info');
    return testDirectSubscription(gcoreDomain, securePath);
  });

  handle('gcore:autoSetup', async (_e, apiToken: string) => {
    if (typeof apiToken !== 'string') {
      return { ok: false, error: 'Некорректный API-токен Gcore.' };
    }
    const state = loadState();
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
    const result = await autoSetupGcoreCdn(apiToken, state.mainDomain, port, (msg, lvl = 'info') => emitLog('app', msg, lvl));
    if (result.ok && result.gcoreDomain) updateState({ pendingGcoreDomain: result.gcoreDomain });
    return result;
  });

  handle('myvpn:start', async () => serializePersonal(async () => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus() };
    }
    if (singbox.personal.isRunning && sysProxy.enabled) return { ok: true, status: getProxyStatus() };
    cancelReconnect();
    reconnectAttempts = 0;
    desiredPersonal = true;
    lastError = null;
    try {
      clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      await singbox.stopBootstrap();
      if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
      const state = loadState();
      const port = await singbox.startPersonal(state, sysProxy.enabled ? personalPort : undefined);
      if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
      personalPort = port;
      if (!sysProxy.enabled) await sysProxy.enable(port);
      if (cleanupPromise || cleanupDone) throw new Error('Приложение завершает работу.');
      if (!singbox.personal.isRunning) throw new Error('Личный VPN остановился при запуске.');
      emitLog('myvpn', `Личный VPN запущен и включён системный прокси (127.0.0.1:${port})`, 'info');
      emitProxyStatus();
      return { ok: true, status: getProxyStatus() };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      desiredPersonal = false;
      let protect = false;
      try { protect = !!loadState().protectSystemProxy; } catch { /* state unavailable */ }
      if (!protect) await sysProxy.disable().catch(reportRestoreFailure);
      await singbox.stopPersonal().catch(() => {});
      emitLog('myvpn', `Ошибка запуска личного VPN: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus() };
    }
  }));

  handle('myvpn:stop', async () => serializePersonal(async () => {
    desiredPersonal = false;
    cancelReconnect();
    lastError = null;
    try {
      await sysProxy.disable();
    } catch (error) {
      // Keep the listener alive while the OS may still be pointing at it.
      reportRestoreFailure(error);
      emitProxyStatus();
      return getProxyStatus();
    }
    await singbox.stopPersonal();
    personalPort = undefined;
    emitLog('myvpn', 'Личный VPN и системный прокси остановлены', 'info');
    emitProxyStatus();
    return getProxyStatus();
  }));

  handle('tgproxy:start', async (_e, lan = false) => {
    if (cleanupPromise || cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', status: getProxyStatus(), state: loadState() };
    }
    lastError = null;
    const desiredLan = Boolean(lan);
    try {
      const currentState = loadState();
      const port = await singbox.startTelegramProxy(currentState, desiredLan);
      if (cleanupPromise || cleanupDone) {
        await singbox.stopTelegramProxy().catch(() => {});
        throw new Error('Приложение завершает работу.');
      }
      tgProxyLanEnabled = desiredLan;
      const nextState = updateState({ tgProxyLan: desiredLan, tgProxyPort: port });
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
      return { ok: false, error: lastError, status: getProxyStatus(), state: loadState() };
    }
  });

  handle('tgproxy:stop', async () => {
    tgProxyLanEnabled = false;
    await singbox.stopTelegramProxy();
    emitLog('myvpn', 'Telegram SOCKS5-прокси остановлен', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });

  handle('myvpn:diagnose', async () => {
    const port = singbox.personal.port;
    if (!port || !singbox.personal.isRunning || !sysProxy.enabled) return { ok: false, error: 'Сначала запустите VPN.' };
    const probe = session.fromPartition('vpn-builder-diagnostics');
    const start = Date.now();
    try {
      await probe.setProxy({ mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${port}` });
      await probe.closeAllConnections();
      const res = await probe.fetch('https://www.gstatic.com/generate_204', { signal: AbortSignal.timeout(10000), cache: 'no-store', redirect: 'error' });
      return { ok: res.status === 204, latencyMs: Date.now() - start, error: res.status === 204 ? undefined : `HTTP ${res.status}` };
    } catch { return { ok: false, error: 'Не удалось получить ответ через локальный прокси.' }; }
  });
  handle('state:backup', async () => {
    if (!canEncryptState()) return { ok: false, error: 'Системное шифрование недоступно.' };
    const state = loadState();
    // Force migration before exporting; copy only encrypted state, never OAuth credentials.
    updateState({});
    const selected = await dialog.showSaveDialog({ title: 'Зашифрованная резервная копия', defaultPath: `${state.projectName}.vpnbackup`, filters: [{ name: 'VPN Builder', extensions: ['vpnbackup'] }] });
    if (selected.canceled || !selected.filePath) return { ok: false, canceled: true };
    const encrypted = fs.readFileSync(getStatePath());
    if (JSON.parse(encrypted.toString('utf8')).encrypted !== true) return { ok: false, error: 'Конфигурация не зашифрована; экспорт отменён.' };
    fs.writeFileSync(selected.filePath, encrypted, { mode: 0o600 });
    return { ok: true };
  });
  handle('state:restore', async () => {
    if (deploying || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) return { ok: false, error: 'Остановите прокси и дождитесь завершения деплоя.' };
    const selected = await dialog.showOpenDialog({ title: 'Восстановить конфигурацию', properties: ['openFile'], filters: [{ name: 'VPN Builder', extensions: ['vpnbackup'] }] });
    if (selected.canceled || !selected.filePaths[0]) return { ok: false, canceled: true };
    const confirm = await dialog.showMessageBox({ type: 'warning', buttons: ['Отмена', 'Заменить конфигурацию'], defaultId: 0, cancelId: 0, message: 'Текущая конфигурация будет заменена. Сначала сохраните её копию.' });
    if (confirm.response !== 1) return { ok: false, canceled: true };
    if (deploying || desiredPersonal || sysProxy.enabled || singbox.telegram.isRunning || singbox.bootstrap.isRunning) return { ok: false, error: 'Сначала остановите активные операции.' };
    try { return { ok: true, state: restoreStateBackup(selected.filePaths[0]) }; } catch (error) { return { ok: false, error: String(error) }; }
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
}

let cleanupPromise: Promise<void> | null = null;
let cleanupDone = false;
function cleanupAll(): Promise<void> {
  if (!cleanupPromise) {
    cleanupPromise = (async () => {
      desiredPersonal = false;
      cancelReconnect();
      await personalQueue;
      clearBootstrapAutoStop();
      cancelWranglerLogin();
      stopWizardBrowserProxy();
      await sysProxy.disable().catch(reportRestoreFailure);
      await singbox.stopAll().catch(() => {});
    })().finally(() => {
      cleanupDone = true;
    });
  }
  return cleanupPromise;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      sysProxyRecoveredOnBoot = await sysProxy.recoverIfDirty();
    } catch (error) {
      reportRestoreFailure(error);
    }
    registerIpcHandlers();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

app.on('before-quit', (e) => {
  if (cleanupDone) return;
  e.preventDefault();
  void cleanupAll().finally(() => {
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
