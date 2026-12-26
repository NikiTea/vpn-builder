import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import type { BuilderState, DnsUpstream, TlsFragmentMode, UtlsFingerprint } from '../shared/types';
import { BOOTSTRAP_CONFIG, type BootstrapConfig } from './bootstrap.generated';
import type { ElevatedTunProcess } from './elevatedTun';

function runtimeBootstrapConfig(): BootstrapConfig {
  const server = process.env.BOOTSTRAP_SERVER?.trim();
  const uuid = process.env.BOOTSTRAP_UUID?.trim();
  const sni = process.env.BOOTSTRAP_SNI?.trim();
  const port = Number(process.env.BOOTSTRAP_PORT || 443);
  if (server && uuid && sni && Number.isInteger(port) && port > 0 && port <= 65535) {
    return { enabled: true, server, uuid, sni, port, host: process.env.BOOTSTRAP_HOST?.trim() || sni, path: process.env.BOOTSTRAP_PATH?.trim() || '/vl/gcore' };
  }
  return BOOTSTRAP_CONFIG;
}

export type LogCallback = (msg: string, level?: 'info' | 'warn' | 'error') => void;
export type SingboxInstanceName = 'bootstrap' | 'personal' | 'telegram';
export type UnexpectedExitCallback = (
  name: SingboxInstanceName,
  code: number | null,
  signal: NodeJS.Signals | null
) => void;

class StartCancelledError extends Error {
  constructor(name: SingboxInstanceName) {
    super(`Запуск sing-box (${name}) отменён`);
  }
}

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      if (!port) {
        srv.close(() => reject(new Error('Не удалось получить свободный порт')));
        return;
      }
      srv.close(() => resolve(port));
    });
  });
}

async function getDistinctFreePort(excludePort: number): Promise<number> {
  let candidate = await getFreePort();
  for (let attempts = 0; attempts < 5 && candidate === excludePort; attempts++) {
    candidate = await getFreePort();
  }
  return candidate;
}

async function getDistinctFreePorts(excludePort?: number): Promise<[number, number]> {
  const servers: net.Server[] = [];
  const ports: number[] = [];
  const closeAll = () =>
    Promise.all(
      servers.map(
        (s) =>
          new Promise<void>((res) => {
            try {
              s.close(() => res());
            } catch {
              res();
            }
          })
      )
    );
  try {
    for (let attempts = 0; attempts < 6 && ports.length < 2; attempts++) {
      const { srv, port } = await new Promise<{ srv: net.Server; port: number }>((resolve, reject) => {
        const s = net.createServer();
        s.unref();
        s.on('error', reject);
        s.listen(0, '127.0.0.1', () => {
          const addr = s.address();
          const p = typeof addr === 'object' && addr ? addr.port : 0;
          if (!p) {
            s.close(() => reject(new Error('Не удалось получить свободный порт')));
            return;
          }
          resolve({ srv: s, port: p });
        });
      });
      servers.push(srv);
      if (port !== excludePort && !ports.includes(port)) {
        ports.push(port);
      }
    }
  } finally {
    await closeAll();
  }
  if (ports.length >= 2) {
    return [ports[0], ports[1]];
  }
  // Fallback for mocked net.createServer environments that always return a single port
  const first = ports[0] ?? (await getFreePort());
  const second = await getDistinctFreePort(first);
  return [first, second];
}

async function waitForListener(port: number, running: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && running()) {
    const ready = await new Promise<boolean>((resolve) => {
      let done = false;
      const socket = net.createConnection({ host: '127.0.0.1', port });
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        socket.destroy();
        resolve(ok);
      };
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.setTimeout(300, () => finish(false));
    });
    if (ready && running()) return;
    if (!running()) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Локальный порт sing-box не начал принимать соединения.');
}

export function getSingboxBinaryPath(): string {
  const binName = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin', binName);
  }
  const subDir =
    process.platform === 'win32'
      ? 'win-x64'
      : process.platform === 'darwin'
        ? process.arch === 'arm64'
          ? 'mac-arm64'
          : 'mac-x64'
        : process.arch === 'arm64'
          ? 'linux-arm64'
          : 'linux-x64';
  return path.join(app.getAppPath(), 'resources', 'bin', subDir, binName);
}

export const RU_DIRECT_DOMAIN_SUFFIXES: string[] = [
  'ru',
  'xn--p1ai',
  'su',
  'gosuslugi.ru',
  'sberbank.ru',
  'tbank.ru',
  'vtb.ru',
  'alfabank.ru',
  'gazprombank.ru',
  'raiffeisen.ru',
  'nalog.gov.ru',
  'mos.ru',
  'emias.info',
  'yandex.ru',
  'vk.com',
  'mail.ru',
  'ozon.ru',
  'wildberries.ru',
  'avito.ru',
];

const ADS_RULESET_URL = 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ads-all.srs';
const GEOIP_RU_RULESET_URL = 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-ru.srs';

function buildDnsConfig(
  detour: string,
  upstream?: DnsUpstream,
  opts?: {
    adBlockRuleSet?: boolean;
    inverseSplit?: { processNames: string[]; processPaths: string[] };
  }
): Record<string, unknown> {
  const { server, serverName } =
    upstream === 'quad9'
      ? { server: '9.9.9.9', serverName: 'dns.quad9.net' }
      : upstream === 'adguard'
        ? { server: '94.140.14.14', serverName: 'dns.adguard-dns.com' }
        : { server: '1.1.1.1', serverName: 'cloudflare-dns.com' };

  const dnsRules: Array<Record<string, unknown>> = [];
  if (opts?.adBlockRuleSet) {
    dnsRules.push({ rule_set: ['geosite-ads'], action: 'reject' });
  }
  if (opts?.inverseSplit) {
    if (opts.inverseSplit.processNames.length > 0) {
      dnsRules.push({ process_name: opts.inverseSplit.processNames, server: 'remote' });
    }
    if (opts.inverseSplit.processPaths.length > 0) {
      dnsRules.push({ process_path: opts.inverseSplit.processPaths, server: 'remote' });
    }
  }

  const dns: Record<string, unknown> = {
    servers: [
      {
        type: 'https',
        tag: 'remote',
        server,
        path: '/dns-query',
        tls: {
          enabled: true,
          server_name: serverName,
        },
        detour,
      },
      { type: 'local', tag: 'local' },
    ],
    final: opts?.inverseSplit ? 'local' : 'remote',
  };
  if (dnsRules.length > 0) {
    dns.rules = dnsRules;
  }
  return dns;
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

function extractValidNodeIps(nodes: BuilderState['nodes']): string[] {
  const validIps = (Array.isArray(nodes) ? nodes : [])
    .map((entry) => (Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0].trim() : ''))
    .filter((ip) => ip.length > 0 && !/[\s\r\n\0]/.test(ip));
  if (validIps.length === 0) {
    throw new Error('Список Gcore IP пуст');
  }
  return validIps;
}

const TUN_LAN_EXCLUDE_CIDRS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  'fe80::/10',
];

function isLoopbackOrUnspecifiedHost(host: string): boolean {
  const lower = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (lower === 'localhost' || lower.endsWith('.localhost')) return true;
  if (lower === '0.0.0.0' || lower === '::' || lower === '::1' || lower === '0:0:0:0:0:0:0:1' || lower === '0:0:0:0:0:0:0:0') {
    return true;
  }
  const ipKind = net.isIP(lower);
  if (ipKind === 4) {
    return lower.startsWith('127.') || lower.startsWith('0.');
  }
  if (ipKind === 6) {
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return mapped.startsWith('127.') || mapped.startsWith('0.');
    }
  }
  return false;
}

function normalizeDirectDomain(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim().toLowerCase();
  if (!value || /[\r\n\0\s]/.test(value)) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const slashIdx = value.indexOf('/');
  if (slashIdx !== -1) value = value.slice(0, slashIdx);
  const queryIdx = value.indexOf('?');
  if (queryIdx !== -1) value = value.slice(0, queryIdx);
  const hashIdx = value.indexOf('#');
  if (hashIdx !== -1) value = value.slice(0, hashIdx);
  const colonIdx = value.lastIndexOf(':');
  if (colonIdx !== -1 && !value.includes(']')) {
    value = value.slice(0, colonIdx);
  }
  value = value.replace(/^\*+\./, '').replace(/^\.+|\.+$/g, '');
  if (!value || net.isIP(value) !== 0) return null;
  try {
    const ascii = new URL(`http://${value}`).hostname.replace(/\.+$/, '');
    if (!ascii || /[\s\r\n\0/?#]/.test(ascii) || net.isIP(ascii) !== 0) return null;
    return ascii;
  } catch {
    return null;
  }
}

export function parseChainProxyOutbound(rawUrl: string): Record<string, unknown> | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\0\s]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const proto = parsed.protocol.toLowerCase();
  if (proto !== 'socks5:' && proto !== 'socks:' && proto !== 'http:' && proto !== 'https:') {
    return null;
  }
  const server = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!server || isLoopbackOrUnspecifiedHost(server)) return null;
  const defaultPort = proto === 'https:' ? 443 : proto === 'http:' ? 8080 : 1080;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

  const out: Record<string, unknown> = {
    type: proto === 'socks5:' || proto === 'socks:' ? 'socks' : 'http',
    tag: 'chain',
    server,
    server_port: port,
    detour: 'proxy',
    domain_resolver: 'remote',
  };
  if (proto === 'socks5:' || proto === 'socks:') {
    out.version = '5';
  }
  if (proto === 'https:') {
    out.tls = net.isIP(server) === 0 ? { enabled: true, server_name: server } : { enabled: true };
  }
  try {
    if (parsed.username) {
      out.username = decodeURIComponent(parsed.username);
    }
    if (parsed.password) {
      out.password = decodeURIComponent(parsed.password);
    }
  } catch {
    return null;
  }
  return out;
}

export function redactSingboxConfigForPreview(config: Record<string, unknown>): Record<string, unknown> {
  const SECRET_KEYS = new Set(['uuid', 'password', 'username', 'secret']);
  const walk = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = SECRET_KEYS.has(k.toLowerCase()) && typeof v === 'string' && v.length > 0 ? '***' : walk(v);
      }
      return out;
    }
    return val;
  };
  return walk(config) as Record<string, unknown>;
}

export interface ClashApiConfig {
  port: number;
  secret: string;
}

export function buildPersonalSingboxConfig(
  listenPort: number,
  state: BuilderState,
  clashApi?: ClashApiConfig,
  opts?: { disableRemoteRuleSets?: boolean; cacheFilePath?: string }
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

  const useRemoteRuleSets = !opts?.disableRemoteRuleSets;
  const adBlockEnabled = Boolean(state.adBlock);
  const splitForeign = state.splitMode === 'foreign';
  const tunEnabled = state.connectionMode === 'tun';
  const customDirectDomains = Array.isArray(state.directDomains)
    ? state.directDomains
        .map((d) => (typeof d === 'string' ? normalizeDirectDomain(d) : null))
        .filter((d): d is string => Boolean(d))
    : [];

  const chainOutbound = state.chainProxyUrl ? parseChainProxyOutbound(state.chainProxyUrl) : null;
  const primaryOutbound = chainOutbound ? 'chain' : 'proxy';
  const appsIncludeOnly = state.appsSplitMode === 'include';

  const customDirectApps = Array.isArray(state.directApps)
    ? state.directApps.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map((a) => a.trim())
    : [];
  const directProcessNames = customDirectApps.filter((a) => !a.includes('/') && !a.includes('\\'));
  const directProcessPaths = customDirectApps.filter((a) => a.includes('/') || a.includes('\\'));
  const hasAppList = directProcessNames.length > 0 || directProcessPaths.length > 0;
  const isInverseSplit = appsIncludeOnly && hasAppList;

  const ruleSets: Array<Record<string, unknown>> = [];
  if (useRemoteRuleSets && adBlockEnabled) {
    ruleSets.push({
      type: 'remote',
      tag: 'geosite-ads',
      format: 'binary',
      url: ADS_RULESET_URL,
      http_client: 'proxy-http',
      update_interval: '24h',
    });
  }
  if (useRemoteRuleSets && splitForeign && !isInverseSplit) {
    ruleSets.push({
      type: 'remote',
      tag: 'geoip-ru',
      format: 'binary',
      url: GEOIP_RU_RULESET_URL,
      http_client: 'proxy-http',
      update_interval: '24h',
    });
  }

  // Strict rule order: sniff -> hijack-dns -> (tun: sing-box direct) -> reject (ads) -> private/direct -> ru/direct -> final auto
  const rules: Array<Record<string, unknown>> = [
    { action: 'sniff' },
    { protocol: 'dns', action: 'hijack-dns' },
  ];
  if (tunEnabled) {
    rules.push({ process_name: ['sing-box.exe', 'sing-box'], action: 'route', outbound: 'direct' });
  }
  if (useRemoteRuleSets && adBlockEnabled) {
    rules.push({ rule_set: ['geosite-ads'], action: 'reject' });
  }

  if (isInverseSplit) {
    // Inverse Split Tunneling: private LAN stays direct, ONLY listed apps go through VPN, everything else goes direct.
    rules.push({ ip_is_private: true, action: 'route', outbound: 'direct' });
    if (chainOutbound?.type === 'http') {
      if (directProcessNames.length > 0) {
        rules.push({ network: 'udp', process_name: directProcessNames, action: 'route', outbound: 'proxy' });
      }
      if (directProcessPaths.length > 0) {
        rules.push({ network: 'udp', process_path: directProcessPaths, action: 'route', outbound: 'proxy' });
      }
    }
    if (directProcessNames.length > 0) {
      rules.push({ process_name: directProcessNames, action: 'route', outbound: primaryOutbound });
    }
    if (directProcessPaths.length > 0) {
      rules.push({ process_path: directProcessPaths, action: 'route', outbound: primaryOutbound });
    }
  } else {
    if (directProcessNames.length > 0) {
      rules.push({ process_name: directProcessNames, action: 'route', outbound: 'direct' });
    }
    if (directProcessPaths.length > 0) {
      rules.push({ process_path: directProcessPaths, action: 'route', outbound: 'direct' });
    }
    rules.push({ ip_is_private: true, action: 'route', outbound: 'direct' });
    const directSuffixes = Array.from(
      new Set([
        ...(splitForeign ? RU_DIRECT_DOMAIN_SUFFIXES : []),
        ...customDirectDomains,
      ])
    );
    if (directSuffixes.length > 0) {
      rules.push({ domain_suffix: directSuffixes, action: 'route', outbound: 'direct' });
    }
    if (useRemoteRuleSets && splitForeign) {
      rules.push({ rule_set: ['geoip-ru'], action: 'route', outbound: 'direct' });
    }
    if (chainOutbound?.type === 'http') {
      // HTTP proxy outbounds do not support UDP; route UDP via first-hop proxy instead of blackholing
      rules.push({ network: 'udp', action: 'route', outbound: 'proxy' });
    }
  }

  const route: Record<string, unknown> = {
    default_domain_resolver: 'local',
    rules,
    final: isInverseSplit ? 'direct' : primaryOutbound,
  };
  if (tunEnabled) {
    route.auto_detect_interface = true;
  }
  if (ruleSets.length > 0) {
    route.default_http_client = 'proxy-http';
    route.rule_set = ruleSets;
  }

  const inbounds: Array<Record<string, unknown>> = [
    {
      type: 'mixed',
      tag: 'mixed-in',
      listen: '127.0.0.1',
      listen_port: listenPort,
    },
  ];
  if (tunEnabled) {
    const excludeAddrs = nodeIps
      .map((ip) => ip.replace(/^\[|\]$/g, ''))
      .map((bare) => (net.isIP(bare) === 4 ? `${bare}/32` : net.isIP(bare) === 6 ? `${bare}/128` : null))
      .filter((cidr): cidr is string => Boolean(cidr));
    const tunInbound: Record<string, unknown> = {
      type: 'tun',
      tag: 'tun-in',
      // macOS (Darwin) only accepts utun[0-9]* names; omitting interface_name lets the kernel allocate a free utunN
      ...(process.platform === 'darwin' ? {} : { interface_name: 'vpnb-tun' }),
      address: ['172.29.42.1/30', 'fdfe:dcba:9876:42::1/126'],
      auto_route: true,
      strict_route: true,
      route_exclude_address: Array.from(new Set([...excludeAddrs, ...TUN_LAN_EXCLUDE_CIDRS])),
    };
    inbounds.push(tunInbound);
  }

  const defaultSelected =
    state.selectedNodeTag && tags.includes(state.selectedNodeTag)
      ? state.selectedNodeTag
      : 'auto';

  const config: Record<string, unknown> = {
    log: { level: 'warn', timestamp: false },
    dns: buildDnsConfig(primaryOutbound, state.dnsUpstream, {
      adBlockRuleSet: useRemoteRuleSets && adBlockEnabled,
      inverseSplit: isInverseSplit
        ? { processNames: directProcessNames, processPaths: directProcessPaths }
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
        interrupt_exist_connections: true,
      },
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
    };
  }
  if (clashApi && Number.isInteger(clashApi.port) && clashApi.port > 0 && clashApi.port <= 65535 && clashApi.secret) {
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

export function buildCombinedSingboxConfig(
  listenPort: number,
  profiles: Array<{ id: string; label: string; state: BuilderState }>,
  activeState: BuilderState,
  clashApi?: ClashApiConfig,
  opts?: { disableRemoteRuleSets?: boolean; cacheFilePath?: string }
): Record<string, unknown> {
  if (!Array.isArray(profiles) || profiles.length === 0) {
    throw new Error('Нет ни одного готового профиля VPN для объединения.');
  }
  const vlessOutbounds: Array<Record<string, unknown>> = [];
  const allNodeIps: string[] = [];
  const tlsOpts = {
    strictTls13: activeState.strictTls13,
    utlsFingerprint: activeState.utlsFingerprint,
    tlsFragment: activeState.tlsFragment,
  };

  let firstValidProfile: { gcoreDomain: string; vlUUID: string } | null = null;
  profiles.forEach((prof, pIdx) => {
    const host = prof.state.gcoreDomain?.trim() || '';
    if (!host || !prof.state.vlUUID) return;
    const ips = (Array.isArray(prof.state.nodes) ? prof.state.nodes : [])
      .map((entry) => (Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0].trim() : ''))
      .filter((ip) => ip.length > 0 && !/[\s\r\n\0]/.test(ip));
    if (ips.length > 0 && !firstValidProfile) {
      firstValidProfile = { gcoreDomain: host, vlUUID: prof.state.vlUUID };
    }
    ips.forEach((ip, nIdx) => {
      allNodeIps.push(ip);
      vlessOutbounds.push(
        buildVlessOutbound(
          `p${pIdx + 1}-n${nIdx + 1}`,
          ip,
          443,
          prof.state.vlUUID,
          host,
          host,
          '/vl/gcore',
          tlsOpts
        )
      );
    });
  });

  if (vlessOutbounds.length === 0 || !firstValidProfile) {
    throw new Error('В готовых профилях не найдено ни одного рабочего узла Gcore.');
  }

  const seedProfile = firstValidProfile as { gcoreDomain: string; vlUUID: string };
  // Reuse activeState routing/DNS/TUN/Chain settings via buildPersonalSingboxConfig, then swap outbounds
  const base = buildPersonalSingboxConfig(
    listenPort,
    {
      ...activeState,
      gcoreDomain: seedProfile.gcoreDomain,
      vlUUID: seedProfile.vlUUID,
      nodes: allNodeIps.map((ip, i) => [ip, `node-${i + 1}`] as [string, string]),
      selectedNodeTag: 'auto',
    },
    clashApi,
    opts
  );
  const tags = vlessOutbounds.map((o) => String(o.tag));
  const chainOutbound = activeState.chainProxyUrl ? parseChainProxyOutbound(activeState.chainProxyUrl) : null;
  base.outbounds = [
    ...(chainOutbound ? [chainOutbound] : []),
    {
      type: 'selector',
      tag: 'proxy',
      outbounds: ['auto', ...tags],
      default: 'auto',
      interrupt_exist_connections: true,
    },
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
  ];
  return base;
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

class SingboxProcess {
  private proc: ChildProcess | null = null;
  private elevatedProc: ElevatedTunProcess | null = null;
  private generation = 0;
  private readonly stoppedChildren = new WeakSet<ChildProcess>();
  public port: number | null = null;

  constructor(
    private readonly name: SingboxInstanceName,
    private readonly onLog: LogCallback,
    private readonly onUnexpectedExit?: UnexpectedExitCallback
  ) {}

  get isRunning(): boolean {
    if (this.elevatedProc?.isRunning) return true;
    return this.proc !== null && !this.proc.killed && this.proc.exitCode === null && this.proc.signalCode === null;
  }

  get helperKillSwitchActive(): boolean {
    return this.elevatedProc?.killSwitchActive === true;
  }

  private async terminateChild(child: ChildProcess): Promise<void> {
    this.stoppedChildren.add(child);
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    await new Promise<void>((resolve) => {
      let done = false;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (!done) {
          done = true;
          if (killTimer) clearTimeout(killTimer);
          child.removeListener('exit', finish);
          resolve();
        }
      };
      child.once('exit', finish);
      try {
        child.kill();
      } catch {
        finish();
        return;
      }
      killTimer = setTimeout(() => {
        try {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
        finish();
      }, 1500);
    });
  }

  async start(config: Record<string, unknown>, port: number, listenerTimeoutMs = 4000): Promise<number> {
    const myGen = ++this.generation;
    const prevChild = this.proc;
    this.proc = null;
    this.port = null;
    if (prevChild) {
      await this.terminateChild(prevChild);
    }
    if (myGen !== this.generation) {
      throw new StartCancelledError(this.name);
    }

    const binPath = getSingboxBinaryPath();
    if (!fs.existsSync(binPath)) {
      throw new Error(
        `Не найден бинарник sing-box: ${binPath}. Выполните "node scripts/fetch-singbox.mjs".`
      );
    }

    const configJson = JSON.stringify(config);
    const child = spawn(binPath, ['run', '-c', 'stdin'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let lastStderr = '';
    let started = false;
    let exitReported = false;
    const startState: { failure: Error | null } = { failure: null };

    const reportUnexpectedExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (exitReported || !started || this.stoppedChildren.has(child)) return;
      exitReported = true;
      this.onUnexpectedExit?.(this.name, code, signal);
    };

    const formatStderrDetail = () => {
      const line = lastStderr.split(/\r?\n/).filter(Boolean).pop();
      return line ? `: ${line}` : '';
    };

    child.stdin?.on('error', () => {});
    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.stdout?.on('data', (d: Buffer) => {
      const txt = d.toString('utf8').trim();
      if (txt) this.onLog(`[${this.name}] ${txt}`, 'info');
    });
    child.stderr?.on('data', (d: Buffer) => {
      const txt = d.toString('utf8').trim();
      if (txt) {
        lastStderr = txt;
        this.onLog(`[${this.name}] ${txt}`, txt.includes('FATAL') || txt.includes('ERROR') ? 'error' : 'warn');
      }
    });

    if (myGen !== this.generation) {
      child.on('error', () => {});
      await this.terminateChild(child);
      throw new StartCancelledError(this.name);
    }

    this.proc = child;
    this.port = port;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve();
        }
      }, 650);

      child.once('error', (err) => {
        clearTimeout(timer);
        if (!started && !startState.failure) {
          startState.failure = err;
        }
        if (this.proc === child) {
          this.proc = null;
          this.port = null;
        }
        if (!settled) {
          settled = true;
          reject(
            myGen !== this.generation || this.stoppedChildren.has(child)
              ? new StartCancelledError(this.name)
              : err
          );
        } else if (started && !this.stoppedChildren.has(child)) {
          this.onLog(`[${this.name}] ошибка процесса: ${err.message}`, 'error');
          reportUnexpectedExit(null, null);
        }
      });

      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        const exitErr = new Error(
          `sing-box (${this.name}) завершился сразу с кодом ${code ?? signal ?? 'unknown'}${formatStderrDetail()}`
        );
        if (!started && !startState.failure) {
          startState.failure = exitErr;
        }
        if (this.proc === child) {
          this.proc = null;
          this.port = null;
        }
        if (!settled) {
          settled = true;
          reject(
            myGen !== this.generation || this.stoppedChildren.has(child)
              ? new StartCancelledError(this.name)
              : exitErr
          );
        } else if (started && !this.stoppedChildren.has(child)) {
          this.onLog(
            `[${this.name}] неожиданно завершился (код ${code ?? signal ?? 'unknown'})`,
            'error'
          );
          reportUnexpectedExit(code, signal);
        } else if (this.stoppedChildren.has(child)) {
          this.onLog(`[${this.name}] остановлен (код ${code ?? signal ?? 0})`, 'info');
        }
      });

      try {
        if (child.stdin && !child.stdin.destroyed) {
          child.stdin.write(configJson, 'utf8');
          child.stdin.end();
        }
      } catch {
        // handled by child error/exit listeners
      }
    });

    if (myGen !== this.generation) {
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
      }
      await this.terminateChild(child);
      throw new StartCancelledError(this.name);
    }

    try {
      await waitForListener(
        port,
        () => myGen === this.generation && this.proc === child && this.isRunning,
        listenerTimeoutMs
      );
    } catch (error) {
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
      }
      await this.terminateChild(child);
      if (myGen !== this.generation) {
        throw new StartCancelledError(this.name);
      }
      if (startState.failure) {
        throw startState.failure;
      }
      const detail = formatStderrDetail();
      if (detail && error instanceof Error) {
        throw new Error(`${error.message}${detail}`);
      }
      throw error;
    }

    if (myGen !== this.generation || this.proc !== child || !this.isRunning) {
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
      }
      await this.terminateChild(child);
      if (myGen !== this.generation) {
        throw new StartCancelledError(this.name);
      }
      throw startState.failure ?? new Error(`sing-box (${this.name}) завершился во время запуска${formatStderrDetail()}`);
    }

    started = true;
    const inbounds = Array.isArray(config.inbounds) ? config.inbounds : [];
    const firstInbound = inbounds[0] as Record<string, unknown> | undefined;
    const bindHost = firstInbound?.listen === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
    this.onLog(`[${this.name}] запущен на ${bindHost}:${port}`, 'info');
    return port;
  }

  async startElevated(
    config: Record<string, unknown>,
    port: number,
    killSwitchIps: string[] = [],
    listenerTimeoutMs = 4000
  ): Promise<number> {
    const myGen = ++this.generation;
    const prevChild = this.proc;
    this.proc = null;
    this.port = null;
    if (prevChild) await this.terminateChild(prevChild);
    if (myGen !== this.generation) {
      throw new StartCancelledError(this.name);
    }

    const binPath = getSingboxBinaryPath();
    if (!fs.existsSync(binPath)) {
      throw new Error(
        `Не найден бинарник sing-box: ${binPath}. Выполните "node scripts/fetch-singbox.mjs".`
      );
    }

    let helper = this.elevatedProc;
    if (!helper || !helper.hasActiveHelper) {
      if (helper) await helper.dispose().catch(() => {});
      const { ElevatedTunProcess } = await import('./elevatedTun');
      helper = new ElevatedTunProcess();
      this.elevatedProc = helper;
    }
    try {
      const startedPort = await helper.start({
        binPath,
        config,
        listenPort: port,
        killSwitchIps,
        onLog: this.onLog,
        onUnexpectedExit: (code) => {
          if (this.elevatedProc === helper) {
            this.port = null;
            this.onUnexpectedExit?.(this.name, code, null);
          }
        },
        waitForListener: (p, running) =>
          waitForListener(p, () => myGen === this.generation && running(), listenerTimeoutMs),
      });
      if (myGen !== this.generation) {
        await helper.stop();
        if (this.elevatedProc === helper) {
          this.port = null;
        }
        throw new StartCancelledError(this.name);
      }
      this.port = startedPort;
      return startedPort;
    } catch (err) {
      if (this.elevatedProc === helper && !helper.hasActiveHelper) {
        this.elevatedProc = null;
      }
      this.port = null;
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.generation++;
    const child = this.proc;
    const elev = this.elevatedProc;
    this.proc = null;
    this.port = null;
    if (child) await this.terminateChild(child);
    if (elev) await elev.stop();
  }

  async dispose(): Promise<void> {
    this.generation++;
    const child = this.proc;
    const elev = this.elevatedProc;
    this.proc = null;
    this.elevatedProc = null;
    this.port = null;
    if (child) await this.terminateChild(child);
    if (elev) await elev.dispose();
  }
}

export class SingboxManager {
  public readonly bootstrap: SingboxProcess;
  public readonly personal: SingboxProcess;
  public readonly telegram: SingboxProcess;
  public personalClashPort: number | null = null;
  public personalClashSecret: string | null = null;

  constructor(
    private readonly onLog: LogCallback,
    onUnexpectedExit?: UnexpectedExitCallback
  ) {
    this.bootstrap = new SingboxProcess('bootstrap', onLog, onUnexpectedExit);
    this.personal = new SingboxProcess('personal', onLog, onUnexpectedExit);
    this.telegram = new SingboxProcess('telegram', onLog, onUnexpectedExit);
  }

  isBootstrapConfigured(): boolean {
    return runtimeBootstrapConfig().enabled;
  }

  async startBootstrap(): Promise<number | null> {
    const bootstrapConfig = runtimeBootstrapConfig();
    if (!bootstrapConfig.enabled) {
      this.onLog('Временный ключ регистрации не настроен — режим прямого подключения', 'warn');
      return null;
    }
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const port = await getFreePort();
      const cfg = buildBootstrapSingboxConfig(port, bootstrapConfig);
      try {
        return await this.bootstrap.start(cfg, port);
      } catch (err) {
        if (err instanceof StartCancelledError) throw err;
        lastErr = err;
      }
    }
    throw lastErr;
  }

  async stopBootstrap(): Promise<void> {
    await this.bootstrap.stop();
  }

  supportsElevatedTunHelper(): boolean {
    return process.platform === 'win32';
  }

  async startPersonal(
    state: BuilderState,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean; killSwitchIps?: string[] }
  ): Promise<number> {
    const usesRemoteRules = Boolean(state.adBlock || state.splitMode === 'foreign');
    const listenerTimeoutMs = usesRemoteRules ? 12_000 : 4000;
    const cacheFilePath = path.join(app.getPath('userData'), 'singbox-cache.db');
    if (opts?.useElevatedHelper && this.supportsElevatedTunHelper()) {
      const [port, clashPort] = await getDistinctFreePorts();
      const clashSecret = crypto.randomBytes(32).toString('hex');
      const cfg = buildPersonalSingboxConfig(
        port,
        state,
        { port: clashPort, secret: clashSecret },
        { cacheFilePath }
      );
      try {
        const startedPort = await this.personal.startElevated(
          cfg,
          port,
          opts.killSwitchIps || [],
          listenerTimeoutMs
        );
        this.personalClashPort = clashPort;
        this.personalClashSecret = clashSecret;
        return startedPort;
      } catch (err) {
        this.personalClashPort = null;
        this.personalClashSecret = null;
        if (err instanceof StartCancelledError) throw err;
        const uacCancelled = err instanceof Error && /прав администратора отмен/i.test(err.message);
        if (usesRemoteRules && !uacCancelled) {
          this.onLog(
            '[personal] Не удалось загрузить удалённые списки правил (rule_set) в TUN-режиме — запускаем без них (AdGuard DoH и списки доменов сохраняются).',
            'warn'
          );
          const [fallbackPort, fallbackClashPort] = await getDistinctFreePorts();
          const fallbackClashSecret = crypto.randomBytes(32).toString('hex');
          const fallbackCfg = buildPersonalSingboxConfig(
            fallbackPort,
            state,
            { port: fallbackClashPort, secret: fallbackClashSecret },
            { disableRemoteRuleSets: true, cacheFilePath }
          );
          try {
            const startedPort = await this.personal.startElevated(
              fallbackCfg,
              fallbackPort,
              opts.killSwitchIps || [],
              4000
            );
            this.personalClashPort = fallbackClashPort;
            this.personalClashSecret = fallbackClashSecret;
            return startedPort;
          } catch (fbErr) {
            this.personalClashPort = null;
            this.personalClashSecret = null;
            throw fbErr;
          }
        }
        throw err;
      }
    }
    const hasValidPreferred =
      typeof preferredPort === 'number' &&
      Number.isInteger(preferredPort) &&
      preferredPort > 0 &&
      preferredPort <= 65535;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      let port: number;
      let clashPort: number;
      if (attempt === 0 && hasValidPreferred) {
        port = preferredPort!;
        const [candidateClash] = await getDistinctFreePorts(port);
        clashPort = candidateClash;
      } else {
        [port, clashPort] = await getDistinctFreePorts();
      }
      const clashSecret = crypto.randomBytes(32).toString('hex');
      const cfg = buildPersonalSingboxConfig(
        port,
        state,
        { port: clashPort, secret: clashSecret },
        { cacheFilePath }
      );
      try {
        const startedPort = await this.personal.start(cfg, port, listenerTimeoutMs);
        this.personalClashPort = clashPort;
        this.personalClashSecret = clashSecret;
        return startedPort;
      } catch (err) {
        this.personalClashPort = null;
        this.personalClashSecret = null;
        if (err instanceof StartCancelledError) throw err;
        lastErr = err;
        if (attempt === 1 && usesRemoteRules) {
          this.onLog(
            '[personal] Не удалось загрузить удалённые списки правил (rule_set) — запускаем без них (AdGuard DoH сохраняется, если выбран).',
            'warn'
          );
          const [fallbackPort, fallbackClashPort] = await getDistinctFreePorts();
          const fallbackClashSecret = crypto.randomBytes(32).toString('hex');
          const fallbackCfg = buildPersonalSingboxConfig(
            fallbackPort,
            state,
            { port: fallbackClashPort, secret: fallbackClashSecret },
            { disableRemoteRuleSets: true, cacheFilePath }
          );
          try {
            const startedPort = await this.personal.start(fallbackCfg, fallbackPort, 4000);
            this.personalClashPort = fallbackClashPort;
            this.personalClashSecret = fallbackClashSecret;
            return startedPort;
          } catch (fbErr) {
            this.personalClashPort = null;
            this.personalClashSecret = null;
            if (fbErr instanceof StartCancelledError) throw fbErr;
            lastErr = fbErr;
          }
        }
      }
    }
    throw lastErr;
  }

  async startCombined(
    profiles: Array<{ id: string; label: string; state: BuilderState }>,
    activeState: BuilderState,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean; killSwitchIps?: string[] }
  ): Promise<number> {
    const usesRemoteRules = Boolean(activeState.adBlock || activeState.splitMode === 'foreign');
    const listenerTimeoutMs = usesRemoteRules ? 12_000 : 4000;
    const cacheFilePath = path.join(app.getPath('userData'), 'singbox-cache.db');
    if (opts?.useElevatedHelper && this.supportsElevatedTunHelper()) {
      const [port, clashPort] = await getDistinctFreePorts();
      const clashSecret = crypto.randomBytes(32).toString('hex');
      const cfg = buildCombinedSingboxConfig(
        port,
        profiles,
        activeState,
        { port: clashPort, secret: clashSecret },
        { cacheFilePath }
      );
      try {
        const startedPort = await this.personal.startElevated(
          cfg,
          port,
          opts.killSwitchIps || [],
          listenerTimeoutMs
        );
        this.personalClashPort = clashPort;
        this.personalClashSecret = clashSecret;
        return startedPort;
      } catch (err) {
        this.personalClashPort = null;
        this.personalClashSecret = null;
        if (err instanceof StartCancelledError) throw err;
        const uacCancelled = err instanceof Error && /прав администратора отмен/i.test(err.message);
        if (usesRemoteRules && !uacCancelled) {
          this.onLog('Общий VPN: не удалось загрузить rule_set в TUN-режиме — пробуем запуск без удалённых правил...', 'warn');
          const [fallbackPort, fallbackClashPort] = await getDistinctFreePorts();
          const fallbackClashSecret = crypto.randomBytes(32).toString('hex');
          const fallbackCfg = buildCombinedSingboxConfig(
            fallbackPort,
            profiles,
            activeState,
            { port: fallbackClashPort, secret: fallbackClashSecret },
            { disableRemoteRuleSets: true, cacheFilePath }
          );
          try {
            const startedPort = await this.personal.startElevated(
              fallbackCfg,
              fallbackPort,
              opts.killSwitchIps || [],
              4000
            );
            this.personalClashPort = fallbackClashPort;
            this.personalClashSecret = fallbackClashSecret;
            return startedPort;
          } catch (fbErr) {
            this.personalClashPort = null;
            this.personalClashSecret = null;
            throw fbErr;
          }
        }
        throw err;
      }
    }

    const hasValidPreferred =
      typeof preferredPort === 'number' &&
      Number.isInteger(preferredPort) &&
      preferredPort > 0 &&
      preferredPort <= 65535;
    const startWith = async (disableRemoteRuleSets: boolean, usePreferred: boolean): Promise<number> => {
      let port: number;
      let clashPort: number;
      if (usePreferred && hasValidPreferred) {
        port = preferredPort!;
        const [candidateClash] = await getDistinctFreePorts(port);
        clashPort = candidateClash;
      } else {
        [port, clashPort] = await getDistinctFreePorts();
      }
      const clashSecret = crypto.randomBytes(32).toString('hex');
      const cfg = buildCombinedSingboxConfig(
        port,
        profiles,
        activeState,
        { port: clashPort, secret: clashSecret },
        { disableRemoteRuleSets, cacheFilePath }
      );
      try {
        const started = await this.personal.start(cfg, port, disableRemoteRuleSets ? 4000 : listenerTimeoutMs);
        this.personalClashPort = clashPort;
        this.personalClashSecret = clashSecret;
        return started;
      } catch (err) {
        this.personalClashPort = null;
        this.personalClashSecret = null;
        throw err;
      }
    };

    try {
      return await startWith(false, true);
    } catch (err) {
      if (err instanceof StartCancelledError) throw err;
      if (hasValidPreferred) {
        try {
          return await startWith(false, false);
        } catch (retryErr) {
          if (retryErr instanceof StartCancelledError) throw retryErr;
          if (usesRemoteRules) {
            this.onLog('Общий VPN: не удалось загрузить rule_set — пробуем запуск без удалённых правил...', 'warn');
            return await startWith(true, false);
          }
          throw retryErr;
        }
      }
      if (usesRemoteRules) {
        this.onLog('Общий VPN: не удалось загрузить rule_set — пробуем запуск без удалённых правил...', 'warn');
        return await startWith(true, false);
      }
      throw err;
    }
  }

  async stopPersonal(): Promise<void> {
    this.personalClashPort = null;
    this.personalClashSecret = null;
    await this.personal.stop();
  }

  async startTelegramProxy(state: BuilderState, lanEnabled: boolean): Promise<number> {
    const preferredPort =
      state.tgProxyPort &&
      Number.isInteger(state.tgProxyPort) &&
      state.tgProxyPort >= 1024 &&
      state.tgProxyPort <= 65535
        ? state.tgProxyPort
        : 10808;
    const cfg = buildTelegramSocksConfig(preferredPort, state, lanEnabled);
    try {
      return await this.telegram.start(cfg, preferredPort);
    } catch (err) {
      if (err instanceof StartCancelledError) throw err;
      const fallbackPort = await getFreePort();
      const fallbackCfg = buildTelegramSocksConfig(fallbackPort, state, lanEnabled);
      return this.telegram.start(fallbackCfg, fallbackPort);
    }
  }

  async stopTelegramProxy(): Promise<void> {
    await this.telegram.stop();
  }

  async disposeAll(): Promise<void> {
    this.personalClashPort = null;
    this.personalClashSecret = null;
    await Promise.all([this.bootstrap.dispose(), this.personal.dispose(), this.telegram.dispose()]);
  }

  async stopAll(): Promise<void> {
    await Promise.all([this.bootstrap.stop(), this.personal.stop(), this.telegram.stop()]);
  }
}
