import crypto from 'node:crypto';
import net from 'node:net';
import { app } from 'electron';
import type { BuilderState, DnsUpstream, TlsFragmentMode, UtlsFingerprint } from '../../shared/types';
import { BOOTSTRAP_CONFIG, type BootstrapConfig } from '../bootstrap.generated';
import { buildDnsConfig, buildRouting } from './routing';
import { NODE_CHECK_URLS, TUN_IPV4_ADDRESS, type ClashApiConfig, type ConfigOptions, type PoolNode, type ReadyProfile } from './types';

const TUN_LAN_EXCLUDE_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  'fe80::/10',
];

export function runtimeBootstrapConfig(): BootstrapConfig {
  // Packaged builds must only use the generated config; never trust ambient env vars.
  if (app.isPackaged) return BOOTSTRAP_CONFIG;
  const server = process.env.BOOTSTRAP_SERVER?.trim();
  const uuid = process.env.BOOTSTRAP_UUID?.trim();
  const sni = process.env.BOOTSTRAP_SNI?.trim();
  const port = Number(process.env.BOOTSTRAP_PORT || 443);
  if (server && uuid && sni && Number.isInteger(port) && port > 0 && port <= 65535) {
    return {
      enabled: true,
      server,
      uuid,
      sni,
      port,
      host: process.env.BOOTSTRAP_HOST?.trim() || sni,
      path: process.env.BOOTSTRAP_PATH?.trim() || '/vl/gcore',
    };
  }
  return BOOTSTRAP_CONFIG;
}

function buildVlessOutbound(
  tag: string,
  server: string,
  port: number,
  uuid: string,
  sni: string,
  host: string,
  wsPath: string,
  opts?: { strictTls13?: boolean; utlsFingerprint?: UtlsFingerprint; tlsFragment?: TlsFragmentMode }
): Record<string, unknown> {
  const tls: Record<string, unknown> = {
    enabled: true,
    server_name: sni,
    alpn: ['http/1.1'],
    utls: {
      enabled: true,
      fingerprint: opts?.utlsFingerprint || 'chrome',
    },
  };
  if (opts?.strictTls13 !== false) {
    tls.min_version = '1.3';
  }
  if (opts?.tlsFragment === 'fragment') {
    tls.fragment = true;
    tls.fragment_fallback_delay = '500ms';
  } else if (opts?.tlsFragment === 'record') {
    tls.record_fragment = true;
  }
  return {
    type: 'vless',
    tag,
    server,
    server_port: port,
    uuid,
    tls,
    transport: {
      type: 'ws',
      path: wsPath,
      headers: {
        Host: host,
      },
      max_early_data: 2560,
      early_data_header_name: 'Sec-WebSocket-Protocol',
    },
  };
}

function extractValidNodeIps(nodes: BuilderState['nodes']): string[] {
  const validIps = (Array.isArray(nodes) ? nodes : [])
    .map((entry) => (Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0].trim() : ''))
    .filter((ip) => ip.length > 0 && !/[\s\r\n\0]/.test(ip));
  if (validIps.length === 0) {
    throw new Error('Список Gcore IP пуст');
  }
  return validIps;
}

export function buildBootstrapSingboxConfig(
  listenPort: number,
  cfg: BootstrapConfig,
  opts?: { dnsUpstream?: DnsUpstream; strictTls13?: boolean; utlsFingerprint?: UtlsFingerprint }
): Record<string, unknown> {
  return {
    log: { level: 'warn', timestamp: false },
    dns: buildDnsConfig('bootstrap-proxy', opts?.dnsUpstream),
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: listenPort,
      },
    ],
    outbounds: [
      buildVlessOutbound(
        'bootstrap-proxy',
        cfg.server,
        cfg.port,
        cfg.uuid,
        cfg.sni,
        cfg.host,
        cfg.path,
        opts
      ),
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      default_domain_resolver: 'local',
      rules: [
        { action: 'sniff' },
        { ip_is_private: true, action: 'route', outbound: 'direct' },
      ],
      final: 'bootstrap-proxy',
    },
  };
}

export function createPool(state: BuilderState, profiles?: ReadyProfile[]): PoolNode[] {
  const pool: PoolNode[] = [];
  const sources = profiles ?? [{ id: state.projectName, state }];
  sources.forEach((profile, index) => {
    const host = profile.state.gcoreDomain?.trim();
    if (!host || !profile.state.vlUUID) return;
    const nodes = Array.isArray(profile.state.nodes) ? profile.state.nodes : [];
    nodes.forEach((entry, nodeIndex) => {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') return;
      const [address, name] = entry;
      const ip = address.trim();
      if (!ip || /[\s\r\n\0]/.test(ip)) return;
      const tag = profiles ? `p${index + 1}-n${nodeIndex + 1}` : `node-${pool.length + 1}`;
      pool.push({ tag, ip, name: name || ip, host, uuid: profile.state.vlUUID, profileId: profile.id });
    });
  });
  if (!pool.length) throw new Error(profiles ? 'Нет готовых узлов Gcore для подключения.' : 'Список Gcore IP пуст');
  return pool;
}

export function selectionMode(state: BuilderState, pool: PoolNode[]): string {
  if (state.selectedNodeTag === 'priority') return 'priority';
  return pool.find((node) => node.tag === state.selectedNodeTag)?.tag ?? 'auto';
}

export function buildPoolConfig(
  listenPort: number,
  state: BuilderState,
  pool: PoolNode[],
  clashApi?: ClashApiConfig,
  opts?: ConfigOptions
): Record<string, unknown> {
  const tags = pool.map((node) => node.tag);
  const autoTags = pool.filter(node => !opts?.excludedAutoIps?.has(node.ip)).map(node => node.tag);
  const vlessOutbounds = pool.map(({ tag, ip, uuid, host }) =>
    buildVlessOutbound(tag, ip, 443, uuid, host, host, '/vl/gcore', state)
  );
  const {
    route,
    ruleSets,
    chainOutbound,
    primaryOutbound,
    tunEnabled,
    directProcessNames,
    directProcessPaths,
    isInverseSplit,
    directByDefault,
    vpnDomains,
    customDirectDomains,
    useRemoteRuleSets,
    adBlockEnabled,
  } = buildRouting(state, opts?.disableRemoteRuleSets);
  const inbounds: Array<Record<string, unknown>> = [
    {
      type: 'mixed',
      tag: 'mixed-in',
      listen: '127.0.0.1',
      listen_port: listenPort,
    },
  ];
  if (tunEnabled) {
    const excludeAddrs = pool
      .map((node) => node.ip)
      .map((ip) => ip.replace(/^\[|\]$/g, ''))
      .map((bare) => (net.isIP(bare) === 4 ? `${bare}/32` : net.isIP(bare) === 6 ? `${bare}/128` : null))
      .filter((cidr): cidr is string => Boolean(cidr));
    const tunInbound: Record<string, unknown> = {
      type: 'tun',
      tag: 'tun-in',
      // macOS (Darwin) only accepts utun[0-9]* names; omitting interface_name lets the kernel allocate a free utunN
      ...(process.platform === 'darwin' ? {} : { interface_name: 'vpnb-tun' }),
      address: [TUN_IPV4_ADDRESS + '/30', 'fdfe:dcba:9876:42::1/126'],
      auto_route: true,
      strict_route: true,
      route_exclude_address: Array.from(new Set([...excludeAddrs, ...TUN_LAN_EXCLUDE_CIDRS])),
    };
    inbounds.push(tunInbound);
  }

  const mode = selectionMode(state, pool);
  const defaultSelected = mode === 'priority' ? tags[0] : mode;
  const probeOutbounds: Record<string, unknown>[] = [];
  if (clashApi?.probe) {
    const { port, password } = clashApi.probe;
    if (
      !password ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      port === listenPort ||
      port === clashApi.port
    ) {
      throw new Error('Некорректный порт проверки узлов.');
    }
    inbounds.push({
      type: 'mixed',
      tag: 'health-in',
      listen: '127.0.0.1',
      listen_port: port,
      users: tags.map((username) => ({ username, password })),
    });
    const checkHosts = [
      ...NODE_CHECK_URLS.map((url) => new URL(url).hostname),
      'ajax.googleapis.com',
      'speed.cloudflare.com',
      'i.ytimg.com',
      'discord.com',
      'api.openai.com',
      'api.anthropic.com',
    ];
    const checks = tags.map((tag) => {
      const outbound = chainOutbound ? 'health-' + tag : tag;
      if (chainOutbound) probeOutbounds.push({ ...chainOutbound, tag: outbound, detour: tag });
      return { inbound: 'health-in', auth_user: tag, domain: checkHosts, port: 443, action: 'route', outbound };
    });
    // Match before split tunneling. Unknown clients and targets must never reach the default route.
    route.rules.unshift(...checks, { inbound: 'health-in', action: 'reject' });
  }

  const config: Record<string, unknown> = {
    log: { level: 'warn', timestamp: false },
    dns: buildDnsConfig(primaryOutbound, state.dnsUpstream, {
      uncachedDomains: tunEnabled ? NODE_CHECK_URLS.map(url => new URL(url).hostname) : undefined,
      tunnelIPv4Only: tunEnabled,
      adBlockEnabled,
      adBlockRuleSet: useRemoteRuleSets && adBlockEnabled,
      vpnDomains: directByDefault ? vpnDomains : undefined,
      directDomains: isInverseSplit ? customDirectDomains : undefined,
      inverseSplit: directByDefault
        ? {
            processNames: isInverseSplit ? directProcessNames : [],
            processPaths: isInverseSplit ? directProcessPaths : [],
          }
        : undefined,
    }),
    inbounds,
    outbounds: [
      ...(chainOutbound ? [chainOutbound] : []),
      {
        type: 'selector',
        tag: 'proxy',
        outbounds: ['auto', ...tags],
        default: defaultSelected,
        interrupt_exist_connections: false,
      },
      {
        type: 'urltest',
        tag: 'auto',
        outbounds: autoTags.length ? autoTags : tags,
        url: NODE_CHECK_URLS[0],
        interval: '1m',
        tolerance: 50,
        interrupt_exist_connections: false,
      },
      ...vlessOutbounds,
      ...probeOutbounds,
      { type: 'direct', tag: 'direct' },
    ],
    route,
  };
  if (ruleSets.length > 0) {
    config.http_clients = [{ tag: 'proxy-http', detour: primaryOutbound, domain_resolver: 'remote' }];
  }
  const experimental: Record<string, unknown> = {};
  if (opts?.cacheFilePath) {
    experimental.cache_file = {
      enabled: true,
      path: opts.cacheFilePath,
      cache_id: crypto
        .createHash('sha256')
        .update(
          JSON.stringify([
            state.projectName,
            mode,
            autoTags,
            pool.map((n) => [n.tag, n.profileId, n.ip, n.host, n.uuid]),
          ])
        )
        .digest('hex'),
    };
  }
  if (clashApi) {
    if (
      !Number.isInteger(clashApi.port) ||
      clashApi.port < 1 ||
      clashApi.port > 65535 ||
      clashApi.port === listenPort ||
      !clashApi.secret.trim()
    ) {
      throw new Error('Некорректные параметры Clash API.');
    }
    experimental.clash_api = {
      external_controller: `127.0.0.1:${clashApi.port}`,
      secret: clashApi.secret,
    };
  }
  if (Object.keys(experimental).length > 0) {
    config.experimental = experimental;
  }
  return config;
}

export function buildPersonalSingboxConfig(
  listenPort: number,
  state: BuilderState,
  clashApi?: ClashApiConfig,
  opts?: ConfigOptions
): Record<string, unknown> {
  if (!state.gcoreDomain?.trim()) throw new Error('Gcore-домен не задан в настройках');
  return buildPoolConfig(listenPort, state, createPool(state), clashApi, opts);
}

export function buildCombinedSingboxConfig(
  listenPort: number,
  profiles: ReadyProfile[],
  activeState: BuilderState,
  clashApi?: ClashApiConfig,
  opts?: ConfigOptions
): Record<string, unknown> {
  return buildPoolConfig(listenPort, activeState, createPool(activeState, profiles), clashApi, opts);
}

export function buildTelegramSocksConfig(
  listenPort: number,
  state: BuilderState,
  lanEnabled: boolean
): Record<string, unknown> {
  const gcoreHost = state.gcoreDomain?.trim() || '';
  if (!gcoreHost) {
    throw new Error('Gcore-домен не задан в настройках');
  }
  const nodeIps = extractValidNodeIps(state.nodes);

  const tlsOpts = {
    strictTls13: state.strictTls13,
    utlsFingerprint: state.utlsFingerprint,
    tlsFragment: state.tlsFragment,
  };
  const vlessOutbounds = nodeIps.map((ip, idx) =>
    buildVlessOutbound(
      `node-${idx + 1}`,
      ip,
      443,
      state.vlUUID,
      gcoreHost,
      gcoreHost,
      '/vl/gcore',
      tlsOpts
    )
  );
  const tags = vlessOutbounds.map((o) => String(o.tag));

  if (lanEnabled && (!state.tgProxyUser?.trim() || !state.tgProxyPass?.trim())) {
    throw new Error('Для доступа из локальной сети обязательны логин и пароль.');
  }
  const inbound: Record<string, unknown> = {
    type: 'socks',
    tag: 'tg-socks-in',
    listen: lanEnabled ? '0.0.0.0' : '127.0.0.1',
    listen_port: listenPort,
  };
  if (state.tgProxyUser && state.tgProxyPass) {
    inbound.users = [
      {
        username: state.tgProxyUser,
        password: state.tgProxyPass,
      },
    ];
  }

  return {
    log: { level: 'warn', timestamp: false },
    dns: buildDnsConfig('auto', state.dnsUpstream),
    inbounds: [inbound],
    outbounds: [
      {
        type: 'urltest',
        tag: 'auto',
        outbounds: tags,
        url: 'https://www.gstatic.com/generate_204',
        interval: '1m',
        tolerance: 50,
      },
      ...vlessOutbounds,
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      default_domain_resolver: 'local',
      rules: [
        { action: 'sniff' },
        { ip_is_private: true, action: 'route', outbound: 'direct' },
      ],
      final: 'auto',
    },
  };
}
