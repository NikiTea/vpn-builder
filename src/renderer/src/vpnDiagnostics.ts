import type { AppLocale, BuilderState, GcoreNodeTestResult, SubTestResult } from '../../shared/types';

export interface DirectVpnChecks {
  steps?: import('../../shared/types').DiagnosticStep[];
  subscription: SubTestResult;
  nodes: GcoreNodeTestResult[] | null;
}

type VpnApi = Window['vpnApi'];

export type ProxyCheck = Awaited<ReturnType<VpnApi['diagnoseMyVpn']>>;

export async function checkDirectVpn(api: VpnApi, state: BuilderState, locale: AppLocale = 'ru'): Promise<DirectVpnChecks> {
  const en = locale === 'en';
  const { gcoreDomain, securePath, nodes } = state;
  if (!gcoreDomain) {
    return { subscription: { ok: false, error: en ? 'Gcore domain is not configured.' : 'Домен Gcore не задан.' }, nodes: [] };
  }

  const [subscription, nodeResults, steps] = await Promise.allSettled([
    securePath
      ? Promise.resolve().then(() => api.testSub(gcoreDomain, securePath))
      : Promise.resolve<SubTestResult>({ ok: false, error: en ? 'Subscription path is not configured.' : 'Путь подписки не задан.' }),
    Promise.resolve().then(() => api.probeNodes(nodes, gcoreDomain)),
    Promise.resolve().then(() => api.diagnosePath()),
  ]);
  return {
    steps: steps.status === 'fulfilled' ? steps.value : undefined,
    subscription: subscription.status === 'fulfilled' && subscription.value
      ? subscription.value
      : { ok: false, error: en ? 'Failed to run subscription check.' : 'Не удалось выполнить проверку подписки.' },
    nodes: nodeResults.status === 'fulfilled' && Array.isArray(nodeResults.value) ? nodeResults.value : null,
  };
}
