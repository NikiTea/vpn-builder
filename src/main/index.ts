import { app, BrowserWindow, clipboard, ipcMain, shell } from 'electron';
import path from 'node:path';
import type {
  AppLogEvent,
  BrowserState,
  BuilderState,
  ProxyStatus,
} from '../shared/types';
import { WizardBrowserController } from './browser';
import {
  cancelWranglerLogin,
  clearOAuthSession,
  hasOAuthToken,
  startWranglerOAuthLogin,
} from './cloudflare';
import {
  deployBpbPages,
  ensureAccountInfo,
  ensureOrCreateZone,
  finalizeCustomDomainAndDns,
} from './deploy';
import { probeGcoreNodes, testDirectSubscription } from './gcoreTest';
import { SingboxManager } from './singbox';
import { loadState, updateState } from './store';
import { SystemProxyManager } from './systemProxy';

let mainWindow: BrowserWindow | null = null;
let browserCtrl: WizardBrowserController | null = null;
let bootstrapBypassed = false;
let lastError: string | null = null;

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
  const src = msg.startsWith('[personal]') ? 'myvpn' : 'bootstrap';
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
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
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

  browserCtrl = new WizardBrowserController(
    mainWindow,
    (bState: BrowserState) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('browser:state', bState);
      }
    },
    (msg, level = 'info') => emitLog('browser', msg, level)
  );

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    browserCtrl = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:init', async () => {
    const state = loadState();
    return {
      status: getProxyStatus(),
      state,
      oauthLoggedIn: hasOAuthToken(),
      browserState: browserCtrl?.getState() || {
        url: '',
        canGoBack: false,
        canGoForward: false,
        isLoading: false,
        blockedNotice: null,
      },
    };
  });

  ipcMain.handle('bootstrap:start', async () => {
    lastError = null;
    bootstrapBypassed = false;
    try {
      const port = await singbox.startBootstrap();
      await browserCtrl?.setBootstrapProxy(port);
      emitProxyStatus();
      return { ok: true, status: getProxyStatus() };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      emitLog('bootstrap', `Ошибка запуска прокси владельца: ${lastError}`, 'error');
      emitProxyStatus();
      return { ok: false, error: lastError, status: getProxyStatus() };
    }
  });

  ipcMain.handle('bootstrap:stop', async () => {
    await singbox.stopBootstrap();
    await browserCtrl?.setBootstrapProxy(null);
    emitProxyStatus();
    return getProxyStatus();
  });

  ipcMain.handle('bootstrap:skip', async () => {
    bootstrapBypassed = true;
    await singbox.stopBootstrap();
    await browserCtrl?.setBootstrapProxy(null);
    emitProxyStatus();
    return getProxyStatus();
  });

  ipcMain.handle(
    'browser:setVisible',
    (_e, visible: boolean, bounds?: { x: number; y: number; width: number; height: number }) => {
      browserCtrl?.setVisible(visible, bounds);
    }
  );

  ipcMain.handle(
    'browser:setBounds',
    (_e, bounds: { x: number; y: number; width: number; height: number }) => {
      browserCtrl?.updateBounds(bounds);
    }
  );

  ipcMain.handle('browser:loadUrl', async (_e, url: string) => {
    await browserCtrl?.loadURL(url);
  });

  ipcMain.handle('browser:back', () => browserCtrl?.goBack());
  ipcMain.handle('browser:forward', () => browserCtrl?.goForward());
  ipcMain.handle('browser:reload', () => browserCtrl?.reload());
  ipcMain.handle('browser:clearCookies', async () => {
    await browserCtrl?.clearCookies();
  });

  ipcMain.handle('cf:login', async (_e, useExternalBrowser = false) => {
    try {
      const port = singbox.bootstrap.port;
      emitLog(
        'cf',
        useExternalBrowser
          ? 'Запуск Cloudflare OAuth в системном браузере (нажмите Allow)...'
          : 'Запуск Cloudflare OAuth (откройте окно справа и нажмите Allow)...',
        'info'
      );
      await startWranglerOAuthLogin(
        port,
        (oauthUrl) => {
          if (useExternalBrowser) {
            emitLog('cf', 'Открываем ссылку авторизации в обычном браузере...', 'info');
            void shell.openExternal(oauthUrl);
          } else {
            emitLog('cf', 'Получена ссылка авторизации, открываем во встроенном браузере...', 'info');
            void browserCtrl?.loadURL(oauthUrl);
          }
        },
        (msg, lvl = 'info') => emitLog('cf', msg, lvl)
      );
      const info = await ensureAccountInfo(port, (msg, lvl = 'info') => emitLog('cf', msg, lvl));
      emitLog('cf', `Успешный вход Cloudflare: ${info.accEmail}`, 'info');
      return { ok: true, accEmail: info.accEmail, accId: info.accId, state: loadState() };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitLog('cf', `Ошибка входа Cloudflare: ${error}`, 'error');
      return { ok: false, error };
    }
  });

  ipcMain.handle('cf:logout', async () => {
    cancelWranglerLogin();
    clearOAuthSession();
    const state = updateState({ accEmail: undefined, accId: undefined });
    emitLog('cf', 'Сессия Cloudflare сброшена', 'info');
    return state;
  });

  ipcMain.handle('cf:ensureZone', async (_e, domain: string) => {
    const res = await ensureOrCreateZone(
      domain,
      singbox.bootstrap.port,
      (msg, lvl = 'info') => emitLog('cf', msg, lvl)
    );
    return { ...res, state: loadState() };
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

  ipcMain.handle('cf:finalizeDomain', async () => {
    const res = await finalizeCustomDomainAndDns(
      singbox.bootstrap.port,
      (msg, lvl = 'info') => emitLog('cf', msg, lvl)
    );
    return { ...res, state: loadState() };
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
      // Shut down owner bootstrap proxy strictly before starting user's own VPN
      await singbox.stopBootstrap();
      await browserCtrl?.setBootstrapProxy(null);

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

  ipcMain.handle('app:copyText', (_e, text: string) => {
    clipboard.writeText(text);
    return true;
  });
}

let isCleaningUp = false;
async function cleanupAll(): Promise<void> {
  if (isCleaningUp) return;
  isCleaningUp = true;
  cancelWranglerLogin();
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
