import { dialog } from 'electron';
import { cfRequest, unwrapCf } from './cloudflare';
import { ensureAccountInfo } from './deploy';
import { gcoreApi } from './gcoreApi';
import { assertExclusiveResources, createdResources, getActiveProfileId, loadState, recordResources } from './store';
import type { MainContext } from './services/context';
import type { IpcResult } from '../shared/ipc';

type Plan = IpcResult<'profiles:cleanup'>;
interface Project {
  id: string;
  name: string;
  deployment_configs?: { production?: { kv_namespaces?: { kv?: { namespace_id?: string } } } };
}

export async function cleanupProfile(ctx: MainContext, id: string, confirmation?: string, token = ''): Promise<Plan> {
  const en = ctx.cachedLocale === 'en';
  const plan: Plan = { ok: false, items: [], skipped: [], needsToken: false };
  const failed = (error: string) => ({ ...plan, ok: false, error });
  if (typeof id !== 'string' || id !== getActiveProfileId() || ctx.pendingCalls > 1 || ctx.deploying ||
      ctx.gcoreSetupInProgress || ctx.loginInProgress || ctx.switching || ctx.cleanupDone || ctx.cleanupPromise ||
      ctx.combinedActive || ctx.tunActive || ctx.singbox.personal.isRunning || ctx.failoverInProgress) {
    return failed(en ? 'Disconnect and wait for current operations.' : 'Отключите VPN и дождитесь завершения операций.');
  }
  ctx.deploying = true;
  let stage = en ? 'Profile' : 'Профиль';
  const completed: string[] = [];
  try {
    const s = await loadState();
    await assertExclusiveResources(s);
    const { pages, kv, cdn } = createdResources();
    const host = s.pendingGcoreDomain || s.gcoreDomain;
    const valid = (n: number) => Number.isSafeInteger(n) && n > 0;
    const ownPages = pages && pages.account === s.accId && pages.project === s.projectName &&
      /^[a-z0-9-]+$/.test(pages.project) && pages.id ? pages : null;
    const ownKV = kv && kv.account === s.accId && kv.id === s.kvNamespaceId &&
      /^[a-f0-9]{32}$/i.test(kv.id) && kv.title === s.projectName + '-kv' ? kv : null;
    const ownCDN = cdn && cdn.cname === host && cdn.origin === s.mainDomain && valid(cdn.id) && valid(cdn.group) ? cdn : null;

    if (ownCDN) {
      plan.needsToken = true;
      plan.items.push('Gcore CDN · ' + ownCDN.cname + ' (#' + ownCDN.id + ')', 'Gcore Origin Group #' + ownCDN.group);
    } else if (host) plan.skipped.push('Gcore · ' + host);
    if (ownPages) plan.items.push('Cloudflare Pages · ' + ownPages.project);
    else if (s.mainDomain) plan.skipped.push('Pages · ' + s.mainDomain);
    if (ownKV && (ownPages || ownKV.detached)) plan.items.push('KV · ' + ownKV.title + (en ? ' (all keys)' : ' (все ключи)'));
    else if (s.kvNamespaceId) plan.skipped.push('Cloudflare KV');
    if (!plan.items.length) return failed(en ? 'No matching creation records. Cloud resources are protected.' :
      'Нет подтверждений создания этих ресурсов. Автоудаление недоступно.');
    if (confirmation === undefined) return { ...plan, ok: true };
    if (confirmation !== s.projectName || !confirmation || typeof token !== 'string' ||
        (ownCDN && (!token.trim() || /[\r\n]/.test(token)))) return failed(en ? 'Check confirmation and token.' : 'Проверьте имя проекта и токен.');

    const port = ctx.singbox.bootstrap.port;
    const jobs: Array<[string, () => Promise<void>]> = [];
    if (ownCDN) {
      stage = 'Gcore';
      const url = '/cdn/resources/' + ownCDN.id;
      const group = '/cdn/origin_groups/' + ownCDN.group;
      const resources = await gcoreApi<Array<{ id: number; originGroup: number; cname: string }>>(token, 'GET', '/cdn/resources', port);
      const origin = await gcoreApi<{ id: number; name: string }>(token, 'GET', group, port);
      if (!resources.ok || !Array.isArray(resources.data) ||
          resources.data.some(r => r.originGroup === ownCDN.group && r.id !== ownCDN.id)) throw Error();
      const resource = resources.data.find(r => r.id === ownCDN.id);
      if (resource && (resource.cname !== ownCDN.cname || resource.originGroup !== ownCDN.group)) throw Error();
      if (!origin.ok || origin.data?.id !== ownCDN.group ||
          origin.data.name !== 'vpn-origin-' + ownCDN.cname.split('.')[0].slice(4)) throw Error();
      if (resource) jobs.push(['Gcore CDN', async () => {
        if (!(await gcoreApi(token, 'DELETE', url, port)).ok) throw Error();
      }]);
      jobs.push(['Gcore Origin Group', async () => {
        if (!(await gcoreApi(token, 'DELETE', group, port)).ok) throw Error();
        recordResources({ cdn: undefined });
      }]);
    }
    if (ownPages || ownKV?.detached) {
      stage = 'Cloudflare';
      const auth = await ensureAccountInfo(port, () => {}, undefined, s.accId);
      if (!s.accId || auth.accId !== s.accId) throw Error();
      const base = '/accounts/' + encodeURIComponent(s.accId);
      const projectURL = base + '/pages/projects/' + encodeURIComponent(s.projectName);
      const options = { bootstrapPort: port, useExplicitToken: !!s.cfApiToken?.trim() };
      const project = await cfRequest<Project>(auth.token, projectURL, options);
      const current = ownPages ? unwrapCf(project, 'Pages') : undefined;
      if (ownPages ? (current?.id !== ownPages.id || current?.name !== ownPages.project) : project.status !== 404) throw Error();
      const remove = async (path: string) => {
        const res = await cfRequest(auth.token, path, { ...options, method: 'DELETE' });
        if (!res.ok || !res.data?.success) throw Error();
      };
      if (ownKV) {
        const path = base + '/storage/kv/namespaces/' + ownKV.id;
        const ns = unwrapCf(await cfRequest<{ id: string; title: string }>(auth.token, path, options), 'KV');
        if (ns.id !== ownKV.id || ns.title !== ownKV.title ||
            (ownPages && current?.deployment_configs?.production?.kv_namespaces?.kv?.namespace_id !== ownKV.id)) throw Error();
        jobs.push(['Cloudflare KV', async () => {
          await remove(path);
          recordResources({ kv: undefined });
        }]);
      }
      if (ownPages) jobs.splice(ownKV ? jobs.length - 1 : jobs.length, 0, ['Cloudflare Pages', async () => {
        const again = unwrapCf(await cfRequest<Project>(auth.token, projectURL, options), 'Pages');
        if (again.id !== ownPages.id) throw Error();
        await remove(projectURL);
        recordResources({ pages: undefined, ...(ownKV ? { kv: { ...ownKV, detached: true } } : {}) });
      }]);
    }
    const answer = await dialog.showMessageBox({
      type: 'warning', title: 'VPN Builder', defaultId: 0, cancelId: 0,
      buttons: en ? ['Cancel', 'Delete permanently'] : ['Отмена', 'Удалить навсегда'],
      message: en ? 'Delete these cloud resources and the local profile?' : 'Удалить эти облачные ресурсы и локальный профиль?',
      detail: plan.items.join('\n') + '\n\n' + (en ? 'All linked clients may lose access. This cannot be undone.' :
        'Связанные устройства могут потерять доступ. Вернуть ресурсы нельзя.'),
    });
    if (answer.response !== 1) return failed(en ? 'Cancelled.' : 'Отменено.');
    for (const [label, remove] of jobs) {
      stage = label;
      if (id !== getActiveProfileId() || ctx.cleanupPromise || ctx.cleanupDone || ctx.singbox.personal.isRunning) throw Error();
      await remove();
      completed.push(label);
    }
    return { ...plan, ok: true, completed: true };
  } catch {
    return failed((en ? 'Stopped at ' : 'Остановка на этапе ') + stage +
      (en ? '. Check ownership, permissions and shared resources. Local profile retained.' : '. Проверьте владельца, права и общие ресурсы. Локальный профиль сохранён.') +
      (completed.length ? (en ? ' Removed: ' : ' Удалено: ') + completed.join(', ') : ''));
  } finally { ctx.deploying = false; }
}
