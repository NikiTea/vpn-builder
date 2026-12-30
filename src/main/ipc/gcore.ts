import { autoSetupGcoreCdn } from '../gcoreApi';
import { probeGcoreNodes, testDirectSubscription } from '../gcoreTest';
import { loadState, recordResources, updateState } from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';

export function registerGcoreIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  handle('gcore:probeNodes', async (_e, nodes: Array<[string, string]>, sniHost: string) => {
    if (
      !Array.isArray(nodes) ||
      typeof sniHost !== 'string' ||
      nodes.some((n) => !Array.isArray(n) || n.length !== 2 || typeof n[0] !== 'string' || typeof n[1] !== 'string')
    ) {
      return [];
    }
    const limitedNodes = nodes.slice(0, 100);
    ctx.emitLog('app', `Пингуем ${limitedNodes.length} IP-адресов Gcore напрямую (без прокси)...`, 'info');
    const results = await probeGcoreNodes(limitedNodes, sniHost);
    ctx.lastNodeTests = results;
    return results;
  });

  handle('gcore:testSub', async (_e, gcoreDomain: string, securePath: string) => {
    if (typeof gcoreDomain !== 'string' || typeof securePath !== 'string') {
      return { ok: false, error: 'Некорректные параметры проверки подписки' };
    }
    ctx.emitLog('app', 'Проверяем доступность подписки напрямую...', 'info');
    return testDirectSubscription(gcoreDomain, securePath);
  });

  handle('gcore:autoSetup', async (_e, apiToken: string) => {
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (typeof apiToken !== 'string' || !apiToken.trim()) {
      return { ok: false, error: 'Некорректный API-токен Gcore.' };
    }
    if (ctx.gcoreSetupInProgress) {
      return { ok: false, error: 'Настройка Gcore CDN уже выполняется.' };
    }
    ctx.gcoreSetupInProgress = true;
    try {
      const state = await loadState();
      if (!state.mainDomain) {
        return { ok: false, error: 'Сначала завершите Шаг 2 (установка Cloudflare Pages).' };
      }
      let port = ctx.singbox.bootstrap.port;
      if ((!ctx.singbox.bootstrap.isRunning || port === null) && ctx.singbox.isBootstrapConfigured()) {
        const started = await ctx.startBootstrapInternal();
        if (started.ok && ctx.singbox.bootstrap.port !== null) {
          port = ctx.singbox.bootstrap.port;
        }
      }
      if (port === null && ctx.singbox.personal.isRunning && !ctx.tunActive) {
        port = ctx.singbox.personal.port;
      }
      if (ctx.cleanupPromise || ctx.cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.' };
      }
      const result = await autoSetupGcoreCdn(apiToken, state.mainDomain, port, (msg, lvl = 'info') =>
        ctx.emitLog('app', msg, lvl)
      );
      if (result.ok && result.gcoreDomain) {
        if (result.created && result.resourceId && result.originGroupId) {
          recordResources({ cdn: { id: result.resourceId, group: result.originGroupId, cname: result.gcoreDomain, origin: state.mainDomain } });
        }
        const updated = await updateState({ pendingGcoreDomain: result.gcoreDomain });
        ctx.syncLogSecrets(updated);
      }
      return result;
    } finally {
      ctx.gcoreSetupInProgress = false;
    }
  });
}
