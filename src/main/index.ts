import { app, BrowserWindow, clipboard, ipcMain, shell } from 'electron';
import os from 'node:os';
import path from 'node:path';
import type {
  AppLogEvent,
  BuilderState,
  ProxyStatus,
} from '../shared/types';
import {
  cancelWranglerLogin,
  clearOAuthSession,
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
import { probeGcoreNodes, testDirectSubscription } from './gcoreTest';
import { SingboxManager } from './singbox';
import { loadState, updateState } from './store';
import { SystemProxyManager } from './systemProxy';

let mainWindow: BrowserWindow | null = null;
let bootstrapBypassed = false;
let lastError: string | null = null;
let lastOAuthUrl: string | null = null;
let bootstrapAutoStopTimer: ReturnType<typeof setTimeout> | null = null;
let tgProxyLanEnabled = false;
const BOOTSTRAP_MAX_SESSION_MS = 30 * 60 * 1000;

function detectLanIpv4(): string | null {
  const nets = os.networkInterfaces();
  let fallback: string | null = null;
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const a of addrs) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      if (/wi-?fi|ethernet|en0|en1|wlan|беспровод|локальн/i.test(name)) {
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
    message,
    level,
  };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:log', payload);
  }
}

const singbox = new SingboxManager((msg, level = 'info') => {
  const src = msg.startsWith('[personal]') || msg.startsWith('[telegram]') ? 'myvpn' : 'bootstrap';
  emitLog(src, msg, level);
});

const sysProxy = new SystemProxyManager();

function getProxyStatus(): ProxyStatus {
  return {
    bootstrapConfigured: singbox.isBootstrapConfigured(),
    bootstrapRunning: singbox.bootstrap.isRunning,
    bootstrapPort: singbox.bootstrap.port,
    bootstrapBypassed,
    myVpnRunning: singbox.personal.isRunning,
    myVpnPort: singbox.personal.port,
    systemProxyEnabled: sysProxy.enabled,
    tgProxyRunning: singbox.telegram.isRunning,
    tgProxyPort: singbox.telegram.port,
    tgProxyLan: tgProxyLanEnabled,
    tgProxyLanIp: detectLanIpv4(),
    lastError,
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
      sandbox: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:init', async () => {
    const state = loadState();
    const detected = findChromiumBrowser();
    return {
      status: getProxyStatus(),
      state,
      oauthLoggedIn: hasOAuthToken(),
      browserName: detected.browserName,
    };
  });

  ipcMain.handle('bootstrap:start', async () => {
    lastError = null;
    bootstrapBypassed = false;
    try {
      await singbox.startBootstrap();
      setWizardBrowserProxyUpstream(singbox.bootstrap.port);
      armBootstrapAutoStop();
      emitLog('browser', `Браузер мастера переключён на прокси регистрации (:${singbox.bootstrap.port})`, 'info');
      emitProxyStatus();
      return { ok: true, status: getProxyStatus() };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      emitLog('bootstrap', `Ошибка запуска прокси владельца: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus() };
    }
  });

  ipcMain.handle('bootstrap:stop', async () => {
    clearBootstrapAutoStop();
    setWizardBrowserProxyUpstream(null);
    await singbox.stopBootstrap();
    emitLog('browser', 'Прокси выключен — браузер мастера теперь работает напрямую (без перезапуска)', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });

  ipcMain.handle('bootstrap:skip', async () => {
    clearBootstrapAutoStop();
    bootstrapBypassed = true;
    setWizardBrowserProxyUpstream(null);
    await singbox.stopBootstrap();
    emitLog('browser', 'Прокси пропущен — браузер мастера работает напрямую', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });

  ipcMain.handle('browser:openUrl', async (_e, url: string, useProxy = true) => {
    const port = useProxy ? singbox.bootstrap.port : null;
    return openInWizardBrowser(url, port, (msg, lvl = 'info') => emitLog('browser', msg, lvl));
  });

  ipcMain.handle('browser:openExternal', async (_e, url: string) => {
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('browser:clearCookies', async () => {
    return clearCleanBrowserProfile((msg, lvl = 'info') => emitLog('browser', msg, lvl));
  });

  ipcMain.handle('cf:reopenOAuth', async (_e, useCleanBrowser = true) => {
    if (!lastOAuthUrl) {
      return { ok: false, error: 'Сначала нажмите «Подключить Cloudflare (OAuth)».' };
    }
    if (useCleanBrowser) {
      return openInWizardBrowser(lastOAuthUrl, singbox.bootstrap.port, (msg, lvl = 'info') =>
        emitLog('browser', msg, lvl)
      );
    }
    await shell.openExternal(lastOAuthUrl);
    return { ok: true };
  });

  ipcMain.handle('cf:cancelLogin', async () => {
    cancelWranglerLogin();
    lastOAuthUrl = null;
    emitLog('cf', 'Ожидание OAuth отменено', 'info');
    return true;
  });

  ipcMain.handle('cf:login', async (_e, useSystemDefault = false) => {
    try {
      const port = singbox.bootstrap.port;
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
            void shell.openExternal(oauthUrl);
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
    }
  });

  ipcMain.handle('cf:logout', async () => {
    cancelWranglerLogin();
    lastOAuthUrl = null;
    clearOAuthSession();
    const state = updateState({ accEmail: undefined, accId: undefined });
    emitLog('cf', 'Сессия Cloudflare сброшена', 'info');
    return state;
  });

  ipcMain.handle('cf:deployBpb', async () => {
    try {
      const state = await deployBpbPages(singbox.bootstrap.port, (msg, lvl = 'info') =>
        emitLog('cf', msg, lvl)
      );
      return { ok: true, state };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitLog('cf', `Ошибка деплоя BPB: ${error}`, 'error');
      return { ok: false, error, state: loadState() };
    }
  });

  ipcMain.handle('state:get', () => loadState());

  ipcMain.handle('state:update', (_e, patch: Partial<BuilderState>) => {
    return updateState(patch);
  });

  ipcMain.handle('gcore:probeNodes', async (_e, nodes: Array<[string, string]>, sniHost: string) => {
    emitLog('app', `Пингуем ${nodes.length} IP-адресов Gcore напрямую (без прокси)...`, 'info');
    return probeGcoreNodes(nodes, sniHost);
  });

  ipcMain.handle('gcore:testSub', async (_e, gcoreDomain: string, securePath: string) => {
    emitLog('app', `Проверяем подписку https://${gcoreDomain}/${securePath}/gcore напрямую...`, 'info');
    return testDirectSubscription(gcoreDomain, securePath);
  });

  ipcMain.handle('myvpn:start', async () => {
    lastError = null;
    try {
      setWizardBrowserProxyUpstream(null);
      await singbox.stopBootstrap();
      const state = loadState();
      const port = await singbox.startPersonal(state);
      await sysProxy.enable(port);
      emitLog('myvpn', `Личный VPN запущен и включён системный прокси (127.0.0.1:${port})`, 'info');
      emitProxyStatus();
      return { ok: true, status: getProxyStatus() };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      await sysProxy.disable().catch(() => {});
      await singbox.stopPersonal().catch(() => {});
      emitLog('myvpn', `Ошибка запуска личного VPN: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus() };
    }
  });

  ipcMain.handle('myvpn:stop', async () => {
    await sysProxy.disable().catch(() => {});
    await singbox.stopPersonal();
    emitLog('myvpn', 'Личный VPN и системный прокси остановлены', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });

  ipcMain.handle('tgproxy:start', async (_e, lan = false) => {
    lastError = null;
    try {
      const state = updateState({ tgProxyLan: Boolean(lan) });
      tgProxyLanEnabled = Boolean(lan);
      const port = await singbox.startTelegramProxy(state, tgProxyLanEnabled);
      if (state.tgProxyPort !== port) {
        updateState({ tgProxyPort: port });
      }
      const hostInfo = tgProxyLanEnabled
        ? `0.0.0.0:${port} (LAN IP: ${detectLanIpv4() || '127.0.0.1'})`
        : `127.0.0.1:${port}`;
      emitLog('myvpn', `Telegram SOCKS5-прокси запущен на ${hostInfo} (системный прокси ОС НЕ включается)`, 'info');
      emitProxyStatus();
      return { ok: true, status: getProxyStatus(), state: loadState() };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      await singbox.stopTelegramProxy().catch(() => {});
      emitLog('myvpn', `Ошибка запуска Telegram SOCKS5: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus(), state: loadState() };
    }
  });

  ipcMain.handle('tgproxy:stop', async () => {
    await singbox.stopTelegramProxy();
    emitLog('myvpn', 'Telegram SOCKS5-прокси остановлен', 'info');
    emitProxyStatus();
    return getProxyStatus();
  });

  ipcMain.handle('app:copyText', (_e, text: string) => {
    clipboard.writeText(text);
    return true;
  });
}

let isCleaningUp = false;
async function cleanupAll(): Promise<void> {
  if (isCleaningUp) return;
  isCleaningUp = true;
  clearBootstrapAutoStop();
  cancelWranglerLogin();
  stopWizardBrowserProxy();
  await sysProxy.disable().catch(() => {});
  await singbox.stopAll().catch(() => {});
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

  app.whenReady().then(() => {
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
  if (!isCleaningUp) {
    e.preventDefault();
    cleanupAll().finally(() => {
      app.quit();
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
