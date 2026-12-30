import { app, BrowserWindow, ipcMain, powerMonitor, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IpcArgs, IpcChannelName, IpcResult } from '../shared/ipc';
import { registerBrowserIpc } from './ipc/browser';
import { registerCloudflareIpc } from './ipc/cloudflare';
import { registerGcoreIpc } from './ipc/gcore';
import { registerNetworkIpc } from './ipc/network';
import { cleanupProfile } from './cleanupProfile';
import { registerProfilesIpc } from './ipc/profiles';
import { registerStateSecurityIpc } from './ipc/stateSecurity';
import { registerSystemIpc } from './ipc/system';
import { registerVpnIpc } from './ipc/vpn';
import type { TypedIpcHandle } from './services/context';
import { applyAutoStartSetting, isElevated } from './services/helpers';
import { createMainContext } from './services/runtime';
import { createMainWindow, initTrayController, showMainWindow } from './services/windowTray';
import { loadState } from './store';
import { downloadAndVerifyUpdate } from './updates';

export { isElevated, redactLogMessage } from './services/helpers';

const ctx = createMainContext();

function registerIpcHandlers(): void {
  const handle: TypedIpcHandle = <C extends IpcChannelName>(
    channel: C,
    handler: (event: Electron.IpcMainInvokeEvent, ...args: IpcArgs<C>) => Promise<IpcResult<C>> | IpcResult<C>
  ) => {
    ipcMain.handle(channel, async (event, ...args) => {
      ctx.assertValidIpcSender(event);
      if (ctx.switching) throw new Error('Выполняется переключение VPN-профиля.');
      ctx.pendingCalls++;
      try {
        return await handler(event, ...(args as IpcArgs<C>));
      } finally {
        ctx.pendingCalls--;
      }
    });
  };

  registerProfilesIpc(handle, ctx);
  handle('profiles:cleanup', (_e, id, confirmation, token) => cleanupProfile(ctx, id, confirmation, token));
  registerBrowserIpc(handle, ctx);
  registerCloudflareIpc(handle, ctx);
  registerGcoreIpc(handle, ctx);
  registerVpnIpc(handle, ctx);
  registerStateSecurityIpc(handle, ctx);
  registerNetworkIpc(handle, ctx);
  registerSystemIpc(handle, ctx);

  handle('updates:download', async () => {
    if (ctx.updateDownloadInFlight) {
      return { ok: false, error: 'Скачивание обновления уже выполняется.' };
    }
    ctx.updateDownloadInFlight = true;
    try {
      const info = ctx.lastUpdateInfo?.updateAvailable ? ctx.lastUpdateInfo : await ctx.runUpdateCheck(true);
      if (!info.ok || !info.updateAvailable || !info.downloadAsset) {
        return { ok: false, error: info.error || 'Нет доступного файла обновления для вашей ОС.' };
      }
      const destDir = path.join(app.getPath('userData'), 'updates');
      const proxyPort = ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : ctx.singbox.bootstrap.port;
      ctx.emitLog('app', `Скачиваем обновление ${info.downloadAsset.name}…`, 'info');
      const res = await downloadAndVerifyUpdate(info.downloadAsset, destDir, 5, proxyPort, true, (message) =>
        ctx.emitLog('app', message)
      );
      if (!res.ok || !res.filePath) {
        ctx.emitLog('app', `Ошибка скачивания обновления: ${res.error}`, 'error');
        return res;
      }
      if (res.sha256Verified !== true) {
        const errMsg = 'Контрольная сумма SHA-256 не подтверждена. Запуск установщика отменён.';
        ctx.emitLog('app', errMsg, 'error');
        return { ok: false, error: errMsg };
      }
      ctx.emitLog('app', `Обновление скачано и проверено (SHA-256 OK): ${path.basename(res.filePath)}`, 'info');
      let launched = false;
      try {
        const openErr = await shell.openPath(res.filePath);
        launched = openErr === '';
        if (!launched) shell.showItemInFolder(res.filePath);
      } catch {
        shell.showItemInFolder(res.filePath);
      }
      if (launched && process.platform === 'win32' && res.filePath.toLowerCase().endsWith('.exe')) {
        ctx.emitLog('app', 'Установщик запущен — закрываем VPN Builder для установки обновления…', 'info');
        ctx.isQuitting = true;
        const quitTimer = setTimeout(() => {
          void Promise.race([
            ctx.cleanupAll().catch(() => {}),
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
      ctx.updateDownloadInFlight = false;
    }
  });

  handle('app:relaunchElevated', async () => {
    if (process.platform !== 'win32') {
      return { ok: false, error: 'Автоматический перезапуск с правами администратора поддерживается только на Windows.' };
    }
    if (isElevated()) return { ok: true };
    if (ctx.relaunchingElevated) {
      return { ok: false, error: 'Запрос прав администратора уже открыт.' };
    }
    ctx.relaunchingElevated = true;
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

      await ctx.cleanupAll();

      if (typeof app.releaseSingleInstanceLock === 'function') {
        app.releaseSingleInstanceLock();
        lockReleased = true;
      }

      ctx.emitLog('app', `Запрашиваем запуск с правами администратора: ${path.basename(exePath)}`, 'info');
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

      ctx.emitLog('app', 'Права администратора получены — перезапускаем приложение…', 'info');
      ctx.isQuitting = true;
      setImmediate(() => {
        app.quit();
      });
      return { ok: true };
    } catch (err) {
      ctx.isQuitting = false;
      ctx.cleanupPromise = null;
      ctx.cleanupDone = false;
      if (lockReleased && typeof app.requestSingleInstanceLock === 'function') {
        app.requestSingleInstanceLock();
      }
      const raw = err instanceof Error ? err.message : String(err);
      const canceled = /canceled by the user|отменена пользователем|1223/i.test(raw);
      const msg = canceled
        ? 'Запрос прав администратора отменён пользователем.'
        : `Не удалось открыть с правами администратора: ${raw}`;
      ctx.emitLog('app', msg, canceled ? 'warn' : 'error');
      return { ok: false, canceled, error: msg };
    } finally {
      ctx.relaunchingElevated = false;
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId('com.nikitea.vpnbuilder');
}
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
    showMainWindow(ctx);
  });

  app
    .whenReady()
    .then(async () => {
      // Register IPC and open the main window immediately so the UI starts rendering without waiting for disk/registry I/O
      registerIpcHandlers();
      powerMonitor?.on('resume', () => ctx.nodeHealth?.refresh(true));
      createMainWindow(ctx, process.argv.includes('--hidden'));

      // Run proxy recovery, saved state hydration, and tray initialization in parallel
      await Promise.allSettled([
        ctx.sysProxy
          .recoverIfDirty()
          .then((recovered) => {
            ctx.sysProxyRecoveredOnBoot = recovered;
          })
          .catch((error) => {
            ctx.reportRestoreFailure(error);
          }),
        loadState()
          .then((bootState) => {
            ctx.syncLogSecrets(bootState);
            if (typeof bootState.autoStart === 'boolean') {
              applyAutoStartSetting(bootState.autoStart);
            }
            if (bootState.hotkey) {
              ctx.registerVpnHotkey(bootState.hotkey);
            }
          })
          .catch(() => {
            // Safe fallback; UI will report decryption/corrupt errors on app:init
          }),
        initTrayController(ctx),
      ]);

      ctx.updateCheckTimer = setTimeout(() => {
        ctx.updateCheckTimer = null;
        void ctx.runUpdateCheck(false);
      }, 10_000);
      ctx.updateCheckTimer.unref?.();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createMainWindow(ctx, false);
        } else {
          showMainWindow(ctx);
        }
      });
    })
    .catch((err) => {
      ctx.emitLog('app', `Ошибка инициализации приложения: ${err instanceof Error ? err.message : String(err)}`, 'error');
    });

  app.on('before-quit', (e) => {
    ctx.isQuitting = true;
    if (ctx.cleanupDone) return;
    e.preventDefault();
    void ctx.cleanupAll().finally(() => {
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!ctx.trayController || ctx.isQuitting || !ctx.cachedMinimizeToTray)) {
      app.quit();
    }
  });
}
