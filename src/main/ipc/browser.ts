import { shell } from 'electron';
import net from 'node:net';
import {
  clearCleanBrowserProfile,
  openInWizardBrowser,
  setWizardBrowserProxyUpstream,
} from '../externalBrowser';
import { loadState } from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';
import { isAllowedExternalUrl } from '../services/helpers';

export function registerBrowserIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  handle('bootstrap:start', async () => ctx.startBootstrapInternal());

  handle('bootstrap:stop', async () => {
    ctx.bootstrapEpoch++;
    ctx.clearBootstrapAutoStop();
    setWizardBrowserProxyUpstream(null);
    await ctx.singbox.stopBootstrap();
    ctx.emitLog('browser', 'Прокси выключен — браузер мастера теперь работает напрямую (без перезапуска)', 'info');
    ctx.emitProxyStatus();
    return ctx.getProxyStatus();
  });

  handle('browser:openUrl', async (_e, url: string, useProxy = true) => {
    if (typeof url !== 'string' || !isAllowedExternalUrl(url)) {
      return { ok: false, error: 'Недопустимая схема URL' };
    }
    let port: number | null = null;
    let warning: string | undefined;
    if (useProxy) {
      if (ctx.singbox.bootstrap.isRunning && ctx.singbox.bootstrap.port !== null) {
        port = ctx.singbox.bootstrap.port;
      } else if (ctx.singbox.isBootstrapConfigured()) {
        const started = await ctx.startBootstrapInternal();
        if (started.ok && ctx.singbox.bootstrap.port !== null) {
          port = ctx.singbox.bootstrap.port;
        } else {
          warning = `${started.error || 'Не удалось запустить временный прокси.'} Страница открыта напрямую.`;
        }
      } else if (ctx.singbox.personal.isRunning) {
        // Свой VPN уже включён: используем его прокси (или системный TUN при tunActive) без предупреждения
        port = ctx.tunActive ? null : ctx.singbox.personal.port;
      } else {
        warning = 'Временный прокси не настроен — страница открыта напрямую. Если сайт не грузится, включите свой VPN.';
      }
    }
    const res = await openInWizardBrowser(url, port, (msg, lvl = 'info') => ctx.emitLog('browser', msg, lvl));
    return res.ok && warning ? { ...res, warning } : res;
  });

  handle('subscription:openHiddify', async (_e, target?: unknown) => {
    if (target === 'combined') {
      const combinedUrl = ctx.lastCombinedSubUrl;
      if (!combinedUrl) {
        return { ok: false, error: 'Сначала опубликуйте общую ссылку подписки.' };
      }
      try {
        const url = new URL(combinedUrl);
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          !url.hostname.includes('.') ||
          net.isIP(url.hostname.replace(/^\[|\]$/g, ''))
        ) {
          throw new Error('invalid combined url');
        }
        await shell.openExternal(
          'hiddify://import/' + url.origin + url.pathname + url.search + '#' + encodeURIComponent('Общий VPN')
        );
        return { ok: true };
      } catch {
        return { ok: false, error: 'Не удалось открыть Hiddify. Проверьте установку приложения или скопируйте ссылку.' };
      }
    }
    const state = await loadState();
    const host = state.gcoreDomain;
    if (
      !host ||
      !state.mainDomain ||
      state.pendingGcoreDomain ||
      !/^[a-z0-9.-]+$/i.test(host) ||
      !/^[a-z0-9_-]{4,128}$/i.test(state.securePath)
    ) {
      return { ok: false, error: 'Проверьте адрес подписки в настройках Gcore.' };
    }
    try {
      const url = new URL('https://' + host);
      if (url.hostname !== host.toLowerCase() || !url.hostname.includes('.') || net.isIP(url.hostname)) {
        throw new Error();
      }
      await shell.openExternal(
        'hiddify://import/' +
          url.origin +
          '/' +
          state.securePath +
          '/gcore#' +
          encodeURIComponent(state.subscriptionTitle || state.projectName)
      );
      return { ok: true };
    } catch {
      return { ok: false, error: 'Не удалось открыть Hiddify. Проверьте установку приложения или скопируйте ссылку.' };
    }
  });

  handle('browser:openExternal', async (_e, url: string) => {
    if (typeof url !== 'string' || !isAllowedExternalUrl(url)) {
      ctx.emitLog('browser', `Заблокировано открытие небезопасной ссылки: ${String(url)}`, 'warn');
      return { ok: false, error: 'Недопустимая схема URL' };
    }
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      ctx.emitLog('browser', `Не удалось открыть ссылку: ${error}`, 'error');
      return { ok: false, error };
    }
  });

  handle('browser:clearCookies', async () => {
    return clearCleanBrowserProfile((msg, lvl = 'info') => ctx.emitLog('browser', msg, lvl));
  });
}
