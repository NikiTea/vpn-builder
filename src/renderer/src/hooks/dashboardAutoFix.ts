import type { AppLocale, BuilderState } from '../../../shared/types';
import { getGlobalGcoreNodes } from '../lib/validation';
import type { VpnProblemDefinition } from '../lib/vpnProblems';

export interface AutoFixContext {
  state: BuilderState;
  locale: AppLocale;
  setState: (state: BuilderState) => void;
  setTunPermissionDenied: (denied: boolean) => void;
}

export async function applyAutoFixProblem(
  problem: VpnProblemDefinition,
  ctx: AutoFixContext
): Promise<{ state: BuilderState; appliedSteps: string[] }> {
  let currentState = ctx.state;
  const appliedSteps: string[] = [];
  const { locale, setState, setTunPermissionDenied } = ctx;

  const rotateNode = async () => {
    if (!currentState.nodes || currentState.nodes.length < 2) {
      const curated = getGlobalGcoreNodes(locale);
      currentState = await window.vpnApi.updateState({ nodes: curated, selectedNodeTag: 'auto' });
      setState(currentState);
      appliedSteps.push(locale === 'en' ? 'Loaded curated Gcore servers (Auto)' : 'Загружен список серверов Gcore (Авто)');
      return;
    }
    const curTag = currentState.selectedNodeTag || 'auto';
    if (curTag !== 'auto' && curTag !== 'priority') {
      const match = /^node-(\d+)$/.exec(curTag);
      const curIdx = match ? Number(match[1]) - 1 : 0;
      const nextIdx = (curIdx + 1) % currentState.nodes.length;
      const nextTag = `node-${nextIdx + 1}`;
      const res = await window.vpnApi.selectMyVpnNode(nextTag);
      if (res.ok && res.state) {
        currentState = res.state;
        setState(currentState);
        appliedSteps.push(
          locale === 'en'
            ? `Switched server to ${currentState.nodes[nextIdx]?.[1] || nextTag}`
            : `Сервер сменён на ${currentState.nodes[nextIdx]?.[1] || nextTag}`
        );
      }
    } else {
      const [first, ...rest] = currentState.nodes;
      const rotated: Array<[string, string]> = [...rest, first];
      currentState = await window.vpnApi.updateState({ nodes: rotated, selectedNodeTag: 'auto' });
      setState(currentState);
      appliedSteps.push(
        locale === 'en'
          ? `Rotated server priority (${rotated[0]?.[1] || rotated[0]?.[0]} first, Auto failover active)`
          : `Обновлён порядок серверов (первый: ${rotated[0]?.[1] || rotated[0]?.[0]}, Авто-переключение активно)`
      );
    }
  };

  switch (problem.id) {
    case 'no-nodes-configured': {
      const curated = getGlobalGcoreNodes(locale);
      currentState = await window.vpnApi.updateState({ nodes: curated, selectedNodeTag: 'auto' });
      setState(currentState);
      appliedSteps.push(locale === 'en' ? 'Loaded Gcore servers' : 'Загружены серверы Gcore');
      break;
    }
    case 'pinned-node-dead': {
      const res = await window.vpnApi.selectMyVpnNode('auto');
      if (res.ok && res.state) {
        currentState = res.state;
        setState(currentState);
      }
      appliedSteps.push(locale === 'en' ? 'Switched server selection to Auto' : 'Выбор сервера переключён на «Авто»');
      break;
    }
    case 'tun-permission-denied':
    case 'tun-adapter-failed': {
      currentState = await window.vpnApi.updateSecuritySettings({
        connectionMode: 'proxy',
        connectionModeConfirmed: true,
      });
      setState(currentState);
      setTunPermissionDenied(false);
      appliedSteps.push(locale === 'en' ? 'Switched mode to System Proxy' : 'Режим переключён на «Прокси»');
      break;
    }
    case 'kill-switch-firewall-failed': {
      currentState = await window.vpnApi.updateState({ killSwitch: false });
      setState(currentState);
      appliedSteps.push(locale === 'en' ? 'Disabled Kill Switch' : 'Kill Switch временно отключён');
      break;
    }
    case 'port-busy-conflict': {
      appliedSteps.push(locale === 'en' ? 'Reconnecting on a free local port' : 'Переподключаемся на свободный порт');
      break;
    }
    case 'system-proxy-conflict': {
      currentState = await window.vpnApi.updateSecuritySettings({
        connectionMode: 'tun',
        connectionModeConfirmed: true,
      });
      setState(currentState);
      appliedSteps.push(
        locale === 'en'
          ? 'Switched mode to TUN to bypass Windows proxy conflict'
          : 'Режим переключён на TUN в обход конфликта системного прокси'
      );
      break;
    }
    case 'chain-proxy-failed': {
      currentState = await window.vpnApi.updateSecuritySettings({ chainProxyUrl: '' });
      setState(currentState);
      appliedSteps.push(locale === 'en' ? 'Cleared Chain Proxy' : 'Очищена цепочка прокси');
      break;
    }
    case 'dns-doh-x509':
    case 'dns-exchange-failed': {
      const nextDns =
        currentState.dnsUpstream === 'cloudflare'
          ? 'quad9'
          : currentState.dnsUpstream === 'quad9'
            ? 'adguard'
            : 'cloudflare';
      const nextFrag = currentState.tlsFragment && currentState.tlsFragment !== 'off' ? 'off' : currentState.tlsFragment;
      currentState = await window.vpnApi.updateSecuritySettings({
        dnsUpstream: nextDns,
        ...(nextFrag ? { tlsFragment: nextFrag } : {}),
      });
      setState(currentState);
      appliedSteps.push(locale === 'en' ? `Switched DNS to ${nextDns}` : `DNS переключён на ${nextDns}`);
      break;
    }
    case 'tls-handshake-failed': {
      const nextFrag = currentState.tlsFragment === 'record' ? 'off' : 'record';
      currentState = await window.vpnApi.updateSecuritySettings({
        strictTls13: false,
        tlsFragment: nextFrag,
      });
      setState(currentState);
      appliedSteps.push(
        locale === 'en'
          ? `Relaxed TLS 1.3 and set TLS Fragment: ${nextFrag}`
          : `Отключён строгий TLS 1.3, TLS Fragment: ${nextFrag}`
      );
      break;
    }
    case 'gcore-vhost-502-503':
    case 'node-unreachable-timeout': {
      if (currentState.tlsFragment === 'fragment') {
        currentState = await window.vpnApi.updateSecuritySettings({ tlsFragment: 'record' });
        setState(currentState);
        appliedSteps.push(
          locale === 'en'
            ? 'Switched TLS Fragment from TCP fragment to Record (TCP fragment hangs on Gcore)'
            : 'TLS Fragment переключён с «Fragment» на «Record» (TCP-фрагментация зависает на Gcore)'
        );
      }
      await rotateNode();
      break;
    }
    case 'upload-blocked-asymmetric':
    case 'dpi-stall-wsarecv':
    case 'vless-eof-reset':
    case 'unknown-transfer-failed':
    default: {
      // Avoid TCP-level 'fragment' in auto-fix because it hangs TLS handshakes against Gcore on Windows.
      const nextFrag = currentState.tlsFragment === 'record' ? 'off' : 'record';
      const nextUtls =
        currentState.utlsFingerprint === 'chrome'
          ? 'firefox'
          : currentState.utlsFingerprint === 'firefox'
            ? 'safari'
            : 'chrome';
      currentState = await window.vpnApi.updateSecuritySettings({
        tlsFragment: nextFrag,
        utlsFingerprint: nextUtls,
      });
      setState(currentState);
      appliedSteps.push(`TLS Fragment → ${nextFrag}, uTLS → ${nextUtls}`);
      await rotateNode();
      break;
    }
  }

  return { state: currentState, appliedSteps };
}
