import { BUILD_ID } from '../../shared/buildId';
import { app, clipboard, dialog } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasOAuthToken } from '../cloudflare';
import { buildZipBuffer } from '../diagnostics';
import { findChromiumBrowser } from '../externalBrowser';
import {
  canEncryptState,
  consumeCorruptStateBackup,
  getActiveProfileId,
  listProfiles,
  loadState,
} from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';
import { isElevated, redactLogMessage } from '../services/helpers';

export function registerSystemIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  handle('app:windowControl', (event, action) => {
    const win = ctx.mainWindow;
    if (!win || win.isDestroyed() || win.webContents !== event.sender) return;
    if (action === 'minimize') win.minimize();
    if (action === 'close') win.close();
  });

  handle('app:init', async () => {
    const state = await loadState();
    ctx.appInitialized = true;
    ctx.syncLogSecrets(state);
    const corruptBackup = consumeCorruptStateBackup();
    if (corruptBackup) {
      ctx.emitLog(
        'app',
        `Обнаружен повреждённый state.json — старая копия сохранена в ${corruptBackup}. Создана новая конфигурация.`,
        'warn'
      );
    }
    const stateEncrypted = await canEncryptState();
    if (!stateEncrypted) {
      ctx.emitLog('app', 'Защищённое хранилище недоступно: настройки могут храниться в открытом виде.', 'warn');
    }
    if (ctx.sysProxyRecoveredOnBoot) {
      ctx.sysProxyRecoveredOnBoot = false;
      ctx.emitLog(
        'myvpn',
        'Восстановлены настройки системного прокси ОС после прошлого аварийного завершения.',
        'warn'
      );
    }
    const detected = findChromiumBrowser();
    ctx.cachedProfiles = await listProfiles();
    const elevated = isElevated();
    if (ctx.autoStartVpnOnBoot && elevated && ctx.cachedVpnReady && !ctx.singbox.personal.isRunning) {
      ctx.autoStartVpnOnBoot = false;
      setTimeout(() => {
        void ctx.startMyVpnInternal();
      }, 300);
    }
    return {
      status: ctx.getProxyStatus(),
      state,
      stateEncrypted,
      profiles: ctx.cachedProfiles,
      activeProfileId: getActiveProfileId(),
      oauthLoggedIn: hasOAuthToken() || Boolean(state.cfApiToken),
      browserName: detected.browserName,
      elevated,
      platform: process.platform,
      arch: process.arch,
    };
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

  handle('updates:check', async () => ctx.runUpdateCheck(true));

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
    if (ctx.cleanupPromise || ctx.cleanupDone) {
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
      const sanitizedLeakTest = ctx.lastLeakTest
        ? {
            ...ctx.lastLeakTest,
            directIp: ctx.lastLeakTest.directIp ? '[IP скрыт]' : undefined,
            proxyIp: ctx.lastLeakTest.proxyIp ? '[IP скрыт]' : undefined,
            items: Array.isArray(ctx.lastLeakTest.items)
              ? ctx.lastLeakTest.items.map((item) => ({
                  ...item,
                  detail: typeof item.detail === 'string' ? sanitizeIpText(item.detail) : item.detail,
                }))
              : [],
          }
        : null;
      const summary = {
        exportedAt: new Date().toISOString(),
        buildId: BUILD_ID,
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
        killSwitchActive: ctx.getProxyStatus().killSwitchActive,
        autoFailoverIp: state.autoFailoverIp !== false,
        autoFailoverProfile: Boolean(state.autoFailoverProfile),
        directDomainsCount: state.directDomains?.length ?? 0,
        vpnDomainsCount: state.vpnDomains?.length ?? 0,
        directAppsCount: state.directApps?.length ?? 0,
        nodesCount: state.nodes?.length ?? 0,
        tunActive: ctx.tunActive,
        myVpnRunning: ctx.singbox.personal.isRunning,
        systemProxyEnabled: ctx.sysProxy.enabled,
        elevated: isElevated(),
        lastLeakTest: sanitizedLeakTest,
        lastNodeTests: ctx.lastNodeTests,
      };
      const redactedSummary = redactLogMessage(JSON.stringify(summary, null, 2), ctx.getDynamicSecretValues());
      const zipBuf = buildZipBuffer([
        { name: 'summary.json', content: redactedSummary },
        { name: 'logs.txt', content: ctx.logBuffer.join('\n') || '(no logs recorded)' },
      ]);
      fs.writeFileSync(selected.filePath, zipBuf, { mode: 0o600 });
      ctx.emitLog('app', `Диагностический бандл сохранён: ${path.basename(selected.filePath)}`, 'info');
      return { ok: true, path: selected.filePath };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
