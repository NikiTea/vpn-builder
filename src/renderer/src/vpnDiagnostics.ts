import type { BuilderState, GcoreNodeTestResult, SubTestResult } from '../../shared/types';

export interface DirectVpnChecks {
  subscription: SubTestResult;
  nodes: GcoreNodeTestResult[] | null;
}

type VpnApi = Window['vpnApi'];

export type ProxyCheck = Awaited<ReturnType<VpnApi['diagnoseMyVpn']>>;

export async function checkDirectVpn(api: VpnApi, state: BuilderState): Promise<DirectVpnChecks> {
  const { gcoreDomain, securePath, nodes } = state;
  if (!gcoreDomain) return { subscription: { ok: false, error: 'Домен Gcore не задан.' }, nodes: [] };

  const [subscription, nodeResults] = await Promise.allSettled([
    securePath
      ? Promise.resolve().then(() => api.testSub(gcoreDomain, securePath))
      : Promise.resolve<SubTestResult>({ ok: false, error: 'Путь подписки не задан.' }),
    Promise.resolve().then(() => api.probeNodes(nodes, gcoreDomain)),
  ]);
  return {
    subscription: subscription.status === 'fulfilled' && subscription.value
      ? subscription.value
      : { ok: false, error: 'Не удалось выполнить проверку подписки.' },
    nodes: nodeResults.status === 'fulfilled' && Array.isArray(nodeResults.value) ? nodeResults.value : null,
  };
}
