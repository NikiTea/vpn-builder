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
    api.testSub(gcoreDomain, securePath),
    api.probeNodes(nodes, gcoreDomain),
  ]);
  return {
    subscription: subscription.status === 'fulfilled'
      ? subscription.value
      : { ok: false, error: 'Не удалось выполнить проверку подписки.' },
    nodes: nodeResults.status === 'fulfilled' ? nodeResults.value : null,
  };
}
