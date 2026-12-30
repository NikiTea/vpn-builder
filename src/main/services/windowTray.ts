import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { getActiveProfileId, listProfiles, loadState } from '../store';
import { createWindowIcon, TrayController, type TrayVisualState } from '../tray';
import type { MainContext } from './context';
import { isAllowedDevRendererUrl } from './helpers';
import { getTrayVisualState } from './runtime';

let lastWindowIconState: TrayVisualState | null = null;

export function syncWindowIcon(ctx: MainContext, state?: TrayVisualState): void {
  const win = ctx.mainWindow;
  if (!win || win.isDestroyed() || typeof win.setIcon !== 'function' || typeof createWindowIcon !== 'function') return;
  const next = state ?? getTrayVisualState(ctx);
  if (lastWindowIconState === next) return;
  const icon = createWindowIcon(next);
  if (!icon) return;
  try {
    win.setIcon(icon);
    lastWindowIconState = next;
  } catch {
    // Ignore on platforms where dynamic window icon updates are unsupported
  }
}

export function showMainWindow(ctx: MainContext): void {
  if (!ctx.mainWindow || ctx.mainWindow.isDestroyed()) {
    createMainWindow(ctx, false);
    return;
  }
  if (ctx.mainWindow.isMinimized()) ctx.mainWindow.restore();
  ctx.mainWindow.show();
  ctx.mainWindow.focus();
}

export function createMainWindow(ctx: MainContext, startHidden = false): void {
  const initialState = getTrayVisualState(ctx);
  const initialIcon = typeof createWindowIcon === 'function' ? createWindowIcon(initialState) : undefined;
  lastWindowIconState = initialIcon ? initialState : null;
  ctx.mainWindow = new BrowserWindow({
    width: 960,
    height: 820,
    minWidth: 380,
    minHeight: 620,
    frame: false,
    maximizable: true,
    show: !startHidden,
    ...(initialIcon ? { icon: initialIcon } : {}),
    title: 'VPN Builder — Сборка личного VPN',
    backgroundColor: '#0d1112',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  ctx.mainWindow.setMenuBarVisibility(false);
  ctx.mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ctx.mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  ctx.mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  if (typeof ctx.mainWindow.webContents.session.setPermissionCheckHandler === 'function') {
    ctx.mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  }

  ctx.mainWindow.on('close', (event) => {
    if (!ctx.isQuitting && !ctx.cleanupPromise && !ctx.cleanupDone && ctx.cachedMinimizeToTray && ctx.trayController) {
      event.preventDefault();
      ctx.mainWindow?.hide();
    }
  });

  if (isAllowedDevRendererUrl(process.env.ELECTRON_RENDERER_URL)) {
    ctx.mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    ctx.mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  ctx.mainWindow.on('closed', () => {
    ctx.mainWindow = null;
  });
}

export async function toggleVpnFromSystem(ctx: MainContext, source: 'tray' | 'hotkey'): Promise<void> {
  if (ctx.singbox.personal.isRunning || ctx.sysProxy.enabled || ctx.reconnecting) {
    await ctx.stopMyVpnInternal();
    return;
  }
  const st = await loadState().catch(() => null);
  if (st && st.connectionModeConfirmed === false) {
    showMainWindow(ctx);
    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.webContents.send('ui:promptConnectionMode', { source });
    }
    return;
  }
  await ctx.startMyVpnInternal();
}

export async function initTrayController(ctx: MainContext): Promise<void> {
  try {
    ctx.trayController = new TrayController({
      onShow: () => showMainWindow(ctx),
      onToggleVpn: () => {
        void toggleVpnFromSystem(ctx, 'tray');
      },
      onSelectProfile: (id) => {
        void ctx.changeProfileInternal(id);
      },
      onQuit: () => {
        ctx.isQuitting = true;
        // Hide window and remove tray icon immediately so exit feels instant
        try {
          if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.hide();
        } catch {}
        ctx.trayController?.destroy();
        ctx.trayController = null;
        app.quit();
      },
    });
    ctx.cachedProfiles = await listProfiles();
    ctx.trayController.init({
      visualState: getTrayVisualState(ctx),
      vpnActive: Boolean(ctx.singbox.personal.isRunning || ctx.sysProxy.enabled || ctx.reconnecting),
      vpnReady: ctx.cachedVpnReady,
      profiles: ctx.cachedProfiles,
      activeProfileId: getActiveProfileId(),
      locale: ctx.cachedLocale,
    });
  } catch {
    ctx.trayController = null;
  }
}
