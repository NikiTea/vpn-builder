import { app, shell } from 'electron';
import type { IpcEvents } from '../../shared/ipc';
import { guestAccess } from '../guestAccess';
import { upgradeBpbWorker } from '../bpbUpdate';
import {
  CF_API_TOKEN_CREATION_URL,
  cancelWranglerLogin,
  checkCloudflareAccountHealth,
  listCloudflareAccounts,
  normalizeCfApiToken,
  selectCloudflareAccount,
  startWranglerOAuthLogin,
} from '../cloudflare';
import {
  deployBpbPages,
  ensureAccountInfo,
  publishCombinedSubscription,
  validateGeneratedSubscription,
} from '../deploy';
import { openInWizardBrowser } from '../externalBrowser';
import { getActiveProfileId, loadAllReadyProfiles, loadState, updateState } from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';
import { redactLogMessage } from '../services/helpers';

export function registerCloudflareIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  function openOAuth(port: number | null, useSystemDefault: boolean, validate?: (token: string) => Promise<void>) {
    ctx.lastOAuthUrl = null;
    ctx.emitLog('cf', 'Запуск Cloudflare OAuth — откроется браузер, нажмите «Allow»...', 'info');
    return startWranglerOAuthLogin(
      port,
      (oauthUrl) => {
        ctx.lastOAuthUrl = oauthUrl;
        if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
          ctx.mainWindow.webContents.send('cf:oauthUrl', oauthUrl);
        }
        if (useSystemDefault) {
          ctx.emitLog('cf', 'Открываем OAuth в вашем основном браузере...', 'info');
          void shell.openExternal(oauthUrl).catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.emitLog('browser', `Не удалось открыть OAuth-ссылку: ${msg}`, 'error');
            if (validate && ctx.lastOAuthUrl === oauthUrl) cancelWranglerLogin();
          });
        } else {
          ctx.emitLog('cf', 'Открываем OAuth в изолированном браузере...', 'info');
          void openInWizardBrowser(oauthUrl, port, (msg, lvl = 'info') => ctx.emitLog('browser', msg, lvl))
            .then(result => {
              if (!result.ok && validate && ctx.lastOAuthUrl === oauthUrl) cancelWranglerLogin();
            }).catch(() => {
              if (ctx.lastOAuthUrl === oauthUrl) cancelWranglerLogin();
            });
        }
      },
      (msg, lvl = 'info') => ctx.emitLog('cf', msg, lvl),
      validate
    );
  }

  // Only an interactive operation can request sign-in. Background account checks stay silent.
  let answer: ((accept: boolean) => void) | undefined;
  let cancelled = false;
  let reconnecting = false;
  handle('cf:reconnect', (_event, accept) => {
    if (typeof accept !== 'boolean') return false;
    if (answer) answer(accept);
    else if (!accept && reconnecting) {
      cancelled = true;
      cancelWranglerLogin();
    } else return false;
    return true;
  });

  async function reconnect(): Promise<string> {
    const win = ctx.mainWindow;
    if (!win || win.isDestroyed() || ctx.loginInProgress || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
      throw new Error('Вход в Cloudflare недоступен.');
    }
    const profileId = getActiveProfileId();
    const send = (stage: IpcEvents['cf:reconnectState']) => {
      if (!win.isDestroyed()) win.webContents.send('cf:reconnectState', stage);
    };
    ctx.loginInProgress = true;
    cancelled = false;
    reconnecting = true;
    try {
      const current = await loadState();
      const expected = current.accId || current.cfAccountId;
      const port = ctx.singbox.bootstrap.port ?? (ctx.singbox.personal.isRunning && !ctx.tunActive ? ctx.singbox.personal.port : null);
      let stage: IpcEvents['cf:reconnectState'] = 'expired';
      while (!cancelled && !win.isDestroyed() && !ctx.cleanupPromise && profileId === getActiveProfileId()) {
        const accepted = await new Promise<boolean>(resolve => {
          const timer = setTimeout(() => answer?.(false), 180_000);
          answer = value => {
            clearTimeout(timer);
            answer = undefined;
            resolve(value);
          };
          send(stage);
        });
        if (!accepted || win.isDestroyed() || ctx.cleanupPromise || profileId !== getActiveProfileId()) break;
        send('waiting');
        stage = 'failed';
        try {
          return await openOAuth(port, profileId === 'default', async token => {
            const accounts = await listCloudflareAccounts({ token, useExplicitToken: true, bootstrapPort: port });
            if (expected && !accounts.some(account => account.id === expected)) {
              stage = 'wrongAccount';
              throw new Error('Другой аккаунт Cloudflare.');
            }
            if (!accounts.length || cancelled || win.isDestroyed() || ctx.cleanupPromise || profileId !== getActiveProfileId()) {
              throw new Error('Вход в Cloudflare прерван.');
            }
          });
        } catch {
          ctx.lastOAuthUrl = null;
        }
      }
      const error = new Error(ctx.cachedLocale === 'en' ? 'Cloudflare sign-in cancelled.' : 'Вход в Cloudflare отменён.');
      error.name = 'CloudflareLoginCancelled';
      throw error;
    } finally {
      answer = undefined;
      reconnecting = false;
      ctx.lastOAuthUrl = null;
      ctx.loginInProgress = false;
      send('closed');
    }
  }

  handle('guests:manage', (_event, profileId, action) => guestAccess(ctx, profileId, action, reconnect));

  handle('subscription:reissue', async (_event, target, profileId) => {
    if ((target !== 'personal' && target !== 'combined') || profileId !== getActiveProfileId()) {
      return { ok: false, error: 'Проверьте выбранный профиль.' };
    }
    if (ctx.deploying || ctx.loginInProgress || ctx.gcoreSetupInProgress || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Дождитесь завершения операции.' };
    }
    ctx.deploying = true;
    try {
      const port = ctx.singbox.bootstrap.port ?? (ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : null);
      const combinedProfiles = target === 'combined' ? (await loadAllReadyProfiles()).map(p => p.state) : undefined;
      const state = await deployBpbPages(port, (message, level) => ctx.emitLog('cf', message, level),
        undefined, { combinedProfiles }, reconnect);
      ctx.syncLogSecrets(state);
      ctx.lastCombinedSubUrl = combinedProfiles ? `https://${state.gcoreDomain}/${state.securePath}/combined` : null;
      return { ok: true, state, combinedUrl: ctx.lastCombinedSubUrl ?? undefined };
    } catch (error) {
      if (error instanceof Error && error.name === 'CloudflareLoginCancelled') return { ok: false, error: error.message };
      // Provider errors can contain the new path, which is not yet in the redactor.
      return { ok: false, error: ctx.cachedLocale === 'en'
        ? 'Could not confirm the new link. Check Cloudflare access and retry before sharing a link.'
        : 'Не удалось подтвердить новую ссылку. Проверьте доступ к Cloudflare и повторите попытку перед отправкой ссылки.' };
    } finally {
      ctx.deploying = false;
    }
  });

  handle('subscription:publishCombined', async () => {
    if (ctx.deploying || ctx.loginInProgress || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Дождитесь завершения операции.' };
    }
    ctx.deploying = true;
    try {
      const profiles = await loadAllReadyProfiles();
      for (const profile of profiles) {
        validateGeneratedSubscription(profile.state);
      }
      const port = ctx.singbox.bootstrap.port ?? (ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : null);
      await deployBpbPages(port, (message, level) => ctx.emitLog('cf', message, level), undefined, undefined, reconnect);
      const url = await publishCombinedSubscription(
        profiles.map((profile) => profile.state),
        port,
        (message, level) => ctx.emitLog('cf', message, level), reconnect
      );
      ctx.lastCombinedSubUrl = url;
      return { ok: true, url };
    } catch (error) {
      return { ok: false, error: redactLogMessage(String(error), ctx.getDynamicSecretValues()) };
    } finally {
      ctx.deploying = false;
    }
  });

  handle('cf:reopenOAuth', async (_e, useCleanBrowser = true) => {
    if (!ctx.lastOAuthUrl) {
      return { ok: false, error: 'Сначала нажмите «Подключить Cloudflare (OAuth)».' };
    }
    if (useCleanBrowser) {
      if (
        ctx.singbox.isBootstrapConfigured() &&
        (!ctx.singbox.bootstrap.isRunning || ctx.singbox.bootstrap.port === null)
      ) {
        const started = await ctx.startBootstrapInternal();
        if (!started.ok || ctx.singbox.bootstrap.port === null) {
          return {
            ok: false,
            error: started.error || 'Не удалось запустить временный прокси.',
          };
        }
      }
      if (!ctx.lastOAuthUrl) return { ok: false, error: 'Вход завершён или отменён.' };
      return openInWizardBrowser(ctx.lastOAuthUrl, ctx.singbox.bootstrap.port, (msg, lvl = 'info') =>
        ctx.emitLog('browser', msg, lvl)
      );
    }
    try {
      await shell.openExternal(ctx.lastOAuthUrl);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      ctx.emitLog('browser', `Не удалось открыть OAuth-ссылку: ${error}`, 'error');
      return { ok: false, error };
    }
  });

  handle('cf:cancelLogin', async () => {
    cancelWranglerLogin();
    ctx.lastOAuthUrl = null;
    ctx.emitLog('cf', 'Ожидание OAuth отменено', 'info');
    return true;
  });

  handle('cf:tokenUrl', () => CF_API_TOKEN_CREATION_URL);

  handle('cf:loginWithToken', async (_e, rawToken: unknown) => {
    if (ctx.cleanupPromise || ctx.cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (ctx.loginInProgress || ctx.deploying) return { ok: false, error: 'Вход или деплой уже выполняется.' };
    ctx.loginInProgress = true;
    try {
      const token = normalizeCfApiToken(typeof rawToken === 'string' ? rawToken : '');
      const port = ctx.singbox.bootstrap.isRunning ? ctx.singbox.bootstrap.port : null;
      const info = await ensureAccountInfo(port, (msg, lvl = 'info') => ctx.emitLog('cf', msg, lvl), token);
      ctx.emitLog('cf', `Успешный вход Cloudflare по API-токену: ${info.accEmail}`, 'info');
      const state = await loadState();
      ctx.syncLogSecrets(state);
      return { ok: true, accEmail: info.accEmail, accId: info.accId, state };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      ctx.emitLog('cf', `Ошибка входа по API-токену Cloudflare: ${error}`, 'error');
      return { ok: false, error };
    } finally {
      ctx.loginInProgress = false;
    }
  });

  handle('cf:login', async (_e, useSystemDefault = false) => {
    if (ctx.cleanupPromise || ctx.cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (ctx.loginInProgress || ctx.deploying) return { ok: false, error: 'Вход или деплой уже выполняется.' };
    ctx.loginInProgress = true;
    try {
      let port = ctx.singbox.bootstrap.port;
      if (!useSystemDefault && (!ctx.singbox.bootstrap.isRunning || port === null)) {
        if (ctx.singbox.isBootstrapConfigured()) {
          const started = await ctx.startBootstrapInternal();
          if (!started.ok || ctx.singbox.bootstrap.port === null) {
            return { ok: false, error: started.error || 'Не удалось запустить временный прокси.' };
          }
          port = ctx.singbox.bootstrap.port;
        } else {
          port = null;
        }
      }
      await openOAuth(port, useSystemDefault);
      ctx.lastOAuthUrl = null;
      const info = await ensureAccountInfo(port, (msg, lvl = 'info') => ctx.emitLog('cf', msg, lvl));
      ctx.emitLog('cf', `Успешный вход Cloudflare: ${info.accEmail}`, 'info');
      const state = await loadState();
      ctx.syncLogSecrets(state);
      return { ok: true, accEmail: info.accEmail, accId: info.accId, state };
    } catch (err) {
      ctx.lastOAuthUrl = null;
      const error = err instanceof Error ? err.message : String(err);
      ctx.emitLog('cf', `Ошибка входа Cloudflare: ${error}`, 'error');
      return { ok: false, error };
    } finally {
      ctx.loginInProgress = false;
    }
  });

  handle('cf:deployBpb', async (_e, gcoreDomain?: string) => {
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', state: await loadState() };
    }
    if (gcoreDomain !== undefined && typeof gcoreDomain !== 'string') {
      return { ok: false, error: 'Некорректный домен Gcore', state: await loadState() };
    }
    if (ctx.deploying || ctx.loginInProgress) {
      return { ok: false, error: 'Деплой или вход уже выполняется.', state: await loadState() };
    }
    ctx.deploying = true;
    try {
      const state = await deployBpbPages(
        ctx.singbox.bootstrap.port,
        (msg, lvl = 'info') => ctx.emitLog('cf', msg, lvl),
        gcoreDomain, undefined, reconnect
      );
      ctx.syncLogSecrets(state);
      return { ok: true, state };
    } catch (err) {
      const rawError = err instanceof Error ? err.message : String(err);
      const error = redactLogMessage(rawError, ctx.getDynamicSecretValues());
      if (err instanceof Error && err.name === 'CloudflareLoginCancelled') {
        return { ok: false, cancelled: true, error, state: await loadState() };
      }
      ctx.emitLog('cf', `Ошибка деплоя BPB: ${error}`, 'error');
      return { ok: false, error, state: await loadState() };
    } finally {
      ctx.deploying = false;
    }
  });

  handle('cf:listAccounts', async () => {
    if (ctx.cleanupPromise || ctx.cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    try {
      const state = await loadState();
      const port = ctx.singbox.bootstrap.isRunning
        ? ctx.singbox.bootstrap.port
        : ctx.singbox.personal.isRunning && !ctx.tunActive
          ? ctx.singbox.personal.port
          : null;
      const accounts = await listCloudflareAccounts({
        token: state.cfApiToken,
        bootstrapPort: port,
        useExplicitToken: Boolean(state.cfApiToken),
      });
      const selectedAccountId = state.cfAccountId || state.accId || accounts[0]?.id;
      return { ok: true, accounts, selectedAccountId };
    } catch (err) {
      const error = redactLogMessage(err instanceof Error ? err.message : String(err), ctx.getDynamicSecretValues());
      return { ok: false, error };
    }
  });

  handle('cf:selectAccount', async (_e, rawAccountId: unknown) => {
    if (ctx.cleanupPromise || ctx.cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (ctx.deploying || ctx.loginInProgress) return { ok: false, error: 'Дождитесь завершения операции.' };
    if (typeof rawAccountId !== 'string' || !rawAccountId.trim()) {
      return { ok: false, error: 'Некорректный идентификатор аккаунта Cloudflare.' };
    }
    try {
      const state = await loadState();
      const port = ctx.singbox.bootstrap.isRunning
        ? ctx.singbox.bootstrap.port
        : ctx.singbox.personal.isRunning && !ctx.tunActive
          ? ctx.singbox.personal.port
          : null;
      const accounts = await listCloudflareAccounts({
        token: state.cfApiToken,
        reconnect,
        bootstrapPort: port,
        useExplicitToken: Boolean(state.cfApiToken),
      });
      const picked = selectCloudflareAccount(accounts, rawAccountId.trim());
      const updated = await updateState({ cfAccountId: picked.id, accId: picked.id });
      ctx.syncLogSecrets(updated);
      ctx.emitLog('cf', `Выбран аккаунт Cloudflare: ${picked.name} (${picked.id})`, 'info');
      return { ok: true, accountId: picked.id, accountName: picked.name };
    } catch (err) {
      const error = redactLogMessage(err instanceof Error ? err.message : String(err), ctx.getDynamicSecretValues());
      return { ok: false, error };
    }
  });

  handle('cf:checkAccountHealth', async () => {
    try {
      const state = await loadState();
      const port =
        ctx.singbox.bootstrap.port ??
        (ctx.singbox.personal.isRunning && !ctx.tunActive ? ctx.singbox.personal.port : null);
      const res = await checkCloudflareAccountHealth({
        token: state.cfApiToken,
        accountId: state.accId || state.cfAccountId,
        projectName: state.projectName,
        bootstrapPort: port,
        onLog: (msg, lvl = 'info') => ctx.emitLog('cf', msg, lvl),
      });
      return {
        ...res,
        detail: redactLogMessage(res.detail, ctx.getDynamicSecretValues()),
      };
    } catch (err) {
      const detail = redactLogMessage(err instanceof Error ? err.message : String(err), ctx.getDynamicSecretValues());
      return { ok: false, status: 'error' as const, detail };
    }
  });

  handle('bpb:upgrade', async () => {
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (ctx.deploying || ctx.loginInProgress || ctx.gcoreSetupInProgress) {
      return { ok: false, error: 'Дождитесь завершения текущей операции.' };
    }
    ctx.deploying = true;
    try {
      return await upgradeBpbWorker({
        userDataDir: app.getPath('userData'),
        deployFn: async () => {
          const updated = await deployBpbPages(ctx.singbox.bootstrap.port, (msg, lvl = 'info') =>
            ctx.emitLog('cf', msg, lvl), undefined, undefined, reconnect
          );
          ctx.syncLogSecrets(updated);
        },
        onLog: (msg, lvl = 'info') => ctx.emitLog('cf', msg, lvl),
      });
    } finally {
      ctx.deploying = false;
    }
  });
}
