import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import type { BuilderState, DnsUpstream, TlsFragmentMode, UtlsFingerprint, VpnNode } from '../shared/types';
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

async function allocateVpnPorts(preferredPort?: number): Promise<[number, number, number]> {
  const ports: number[] = preferredPort ? [preferredPort] : [];
  const listeners: net.Server[] = [];
  try {
    while (ports.length < 3) {
      const listener = net.createServer();
      listener.unref();
      await new Promise<void>((resolve, reject) => {
        listener.once('error', reject);
        listener.listen(0, '127.0.0.1', resolve);
      });
      listeners.push(listener);
      const address = listener.address();
      if (!address || typeof address === 'string') throw new Error('Не удалось выделить локальный порт.');
      if (!ports.includes(address.port)) ports.push(address.port);
      if (listeners.length > 6) throw new Error('Не удалось выделить разные локальные порты.');
    }
    return [ports[0], ports[1], ports[2]];
  } finally {
    await Promise.all(listeners.map(listener => new Promise<void>(resolve => listener.close(() => resolve()))));
  }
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
    vpnDomains?: string[];
    directDomains?: string[];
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
  if (opts?.directDomains?.length) {
    dnsRules.push({ domain_suffix: opts.directDomains, server: 'local' });
  }
  if (opts?.vpnDomains?.length) {
    dnsRules.push({ domain_suffix: opts.vpnDomains, server: 'remote' });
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

export function normalizeDirectDomain(raw: string): string | null {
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
    if (!/^\d+$/.test(value.slice(colonIdx + 1))) return null;
    value = value.slice(0, colonIdx);
  }
  value = value.replace(/^\*+\./, '').replace(/^\.+|\.+$/g, '');
  if (!value || value.includes('@') || net.isIP(value) !== 0) return null;
  try {
    const ascii = new URL(`http://${value}`).hostname.replace(/\.+$/, '');
    if (!ascii || ascii.length > 253 || net.isIP(ascii) !== 0 ||
        !ascii.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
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
  probe?: { port: number; password: string };
}

type ReadyProfile = { id: string; label: string; state: BuilderState };
type PoolNode = VpnNode & { profileId: string; host: string; uuid: string };
type ConfigOptions = { disableRemoteRuleSets?: boolean; cacheFilePath?: string };

export interface ActivePool {
  nodes: VpnNode[];
  probe: { port: number; password: string };
  mode: string;
}

export const NODE_CHECK_URLS = ['https://www.gstatic.com/generate_204', 'https://cp.cloudflare.com/generate_204'] as const;

function createPool(state: BuilderState, profiles?: ReadyProfile[]): PoolNode[] {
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

function selectionMode(state: BuilderState, pool: PoolNode[]): string {
  if (state.selectedNodeTag === 'priority') return 'priority';
  return pool.find(node => node.tag === state.selectedNodeTag)?.tag ?? 'auto';
}

function buildRouting(state: BuilderState, disableRemoteRuleSets = false) {
  const useRemoteRuleSets = !disableRemoteRuleSets;
  const adBlockEnabled = Boolean(state.adBlock);
  const splitForeign = state.splitMode === 'foreign';
  const tunEnabled = state.connectionMode === 'tun';
  const domains = (list?: string[]) => (list ?? []).map(normalizeDirectDomain).filter((d): d is string => Boolean(d));
  const customDirectDomains = domains(state.directDomains);
  const vpnDomains = domains(state.vpnDomains);
  const chainOutbound = state.chainProxyUrl ? parseChainProxyOutbound(state.chainProxyUrl) : null;
  const primaryOutbound = chainOutbound ? 'chain' : 'proxy';

  const customDirectApps = Array.isArray(state.directApps)
    ? state.directApps.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map((a) => a.trim())
    : [];
  const directProcessNames = customDirectApps.filter((a) => !a.includes('/') && !a.includes('\\'));
  const directProcessPaths = customDirectApps.filter((a) => a.includes('/') || a.includes('\\'));
  const isInverseSplit = appsOnly(state);
  const directByDefault = isInverseSplit || state.splitMode === 'sites';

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

  // Local networks and ad blocking take priority over explicit site and application rules.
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

  rules.push({ ip_is_private: true, action: 'route', outbound: 'direct' });
  if (customDirectDomains.length && (vpnDomains.length || isInverseSplit)) {
    rules.push({ domain_suffix: customDirectDomains, action: 'route', outbound: 'direct' });
  }
  if (vpnDomains.length) {
    if (chainOutbound?.type === 'http') {
      rules.push({ domain_suffix: vpnDomains, network: 'udp', action: 'route', outbound: 'proxy' });
    }
    rules.push({ domain_suffix: vpnDomains, action: 'route', outbound: primaryOutbound });
  }

  for (const [field, entries] of [['process_name', directProcessNames], ['process_path', directProcessPaths]] as const) {
    if (!entries.length) continue;
    if (isInverseSplit && chainOutbound?.type === 'http') {
      rules.push({ network: 'udp', [field]: entries, action: 'route', outbound: 'proxy' });
    }
    rules.push({ [field]: entries, action: 'route', outbound: isInverseSplit ? primaryOutbound : 'direct' });
  }
  if (!isInverseSplit) {
    const directSuffixes = Array.from(
      new Set([
        ...(splitForeign ? RU_DIRECT_DOMAIN_SUFFIXES : []),
        ...(vpnDomains.length ? [] : customDirectDomains),
      ])
    );
    if (directSuffixes.length > 0) {
      rules.push({ domain_suffix: directSuffixes, action: 'route', outbound: 'direct' });
    }
    if (useRemoteRuleSets && splitForeign) {
      rules.push({ rule_set: ['geoip-ru'], action: 'route', outbound: 'direct' });
    }
    if (!directByDefault && chainOutbound?.type === 'http') {
      // HTTP proxy outbounds do not support UDP; route UDP via first-hop proxy instead of blackholing
      rules.push({ network: 'udp', action: 'route', outbound: 'proxy' });
    }
  }

  const route = {
    default_domain_resolver: 'local',
    find_process: true,
    rules,
    final: directByDefault ? 'direct' : primaryOutbound,
    ...(tunEnabled ? { auto_detect_interface: true } : {}),
    ...(ruleSets.length ? { default_http_client: 'proxy-http', rule_set: ruleSets } : {}),
  };
  return { route, ruleSets, chainOutbound, primaryOutbound, tunEnabled, directProcessNames, directProcessPaths,
    isInverseSplit, directByDefault, vpnDomains, customDirectDomains, useRemoteRuleSets, adBlockEnabled };
}

export function previewRoute(state: BuilderState, rawDomain: string, application: string): string {
  const domain = normalizeDirectDomain(rawDomain);
  if (!domain) throw new Error('Укажите домен сайта.');
  const { route } = buildRouting(state);
  const name = application.split(/[\\/]/).pop();
  const result = (outbound: unknown, reason: string) => (outbound === 'direct' ? 'Напрямую' : 'Через VPN') + ' · ' + reason;
  for (const rule of route.rules) {
    if (rule.network || rule.action !== 'route') continue;
    const suffix = (rule.domain_suffix as string[] | undefined)?.find(d => domain === d || domain.endsWith('.' + d));
    if (suffix) return result(rule.outbound, 'домен ' + suffix);
    if ((rule.process_name as string[] | undefined)?.some(app => app === name) ||
        (rule.process_path as string[] | undefined)?.some(app => app === application)) {
      return result(rule.outbound, 'приложение ' + application);
    }
    if (rule.rule_set) return 'Зависит от IP сайта. Российские IP идут напрямую, остальные — через VPN.';
  }
  return result(route.final, 'маршрут по умолчанию');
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

function buildPoolConfig(
  listenPort: number, state: BuilderState, pool: PoolNode[], clashApi?: ClashApiConfig, opts?: ConfigOptions
): Record<string, unknown> {
  const tags = pool.map(node => node.tag);
  const vlessOutbounds = pool.map(({ tag, ip, uuid, host }) =>
    buildVlessOutbound(tag, ip, 443, uuid, host, host, '/vl/gcore', state)
  );
  const { route, ruleSets, chainOutbound, primaryOutbound, tunEnabled, directProcessNames, directProcessPaths,
    isInverseSplit, directByDefault, vpnDomains, customDirectDomains, useRemoteRuleSets, adBlockEnabled } = buildRouting(state, opts?.disableRemoteRuleSets);
  const inbounds: Array<Record<string, unknown>> = [
    {
      type: 'mixed',
      tag: 'mixed-in',
      listen: '127.0.0.1',
      listen_port: listenPort,
    },
  ];
  if (tunEnabled) {
    const excludeAddrs = pool.map(node => node.ip)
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

  const mode = selectionMode(state, pool);
  const defaultSelected = mode === 'priority' ? tags[0] : mode;
  const probeOutbounds: Record<string, unknown>[] = [];
  if (clashApi?.probe) {
    const { port, password } = clashApi.probe;
    if (!password || !Number.isInteger(port) || port < 1 || port > 65535 ||
        port === listenPort || port === clashApi.port) throw new Error('Некорректный порт проверки узлов.');
    inbounds.push({
      type: 'mixed', tag: 'health-in', listen: '127.0.0.1', listen_port: port,
      users: tags.map(username => ({ username, password })),
    });
    const checkHosts = [...NODE_CHECK_URLS.map(url => new URL(url).hostname),
      'i.ytimg.com', 'discord.com', 'api.openai.com', 'api.anthropic.com'];
    const checks = tags.map(tag => {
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
      adBlockRuleSet: useRemoteRuleSets && adBlockEnabled,
      vpnDomains: directByDefault ? vpnDomains : undefined,
      directDomains: isInverseSplit ? customDirectDomains : undefined,
      inverseSplit: directByDefault
        ? { processNames: isInverseSplit ? directProcessNames : [], processPaths: isInverseSplit ? directProcessPaths : [] }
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
        outbounds: tags,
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
      cache_id: crypto.createHash('sha256').update(JSON.stringify([
        state.projectName, mode, pool.map(n => [n.tag, n.profileId, n.ip, n.host, n.uuid]),
      ])).digest('hex'),
    };
  }
  if (clashApi) {
    if (!Number.isInteger(clashApi.port) || clashApi.port < 1 || clashApi.port > 65535 ||
        clashApi.port === listenPort || !clashApi.secret.trim()) throw new Error('Некорректные параметры Clash API.');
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

function appsOnly(state: BuilderState): boolean {
  return state.appsSplitMode === 'include' && Boolean(state.directApps?.some(app => app.trim()));
}

function hasRemoteRules(state: BuilderState): boolean {
  return Boolean(state.adBlock || (state.splitMode === 'foreign' && !appsOnly(state)));
}

export class SingboxManager {
  public readonly bootstrap: SingboxProcess;
  public readonly personal: SingboxProcess;
  public readonly telegram: SingboxProcess;
  public ruleStatus?: import('../shared/types').RuleStatus;

  private recordRules(state: BuilderState, fallback: boolean): void {
    const remote = fallback ? 'unavailable' : 'active';
    this.ruleStatus = {
      ads: state.adBlock ? remote : 'off',
      geoIp: state.splitMode === 'foreign' && !appsOnly(state) ? remote : 'off',
    };
  }

  public personalPool?: ActivePool;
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
    opts?: { useElevatedHelper?: boolean }
  ): Promise<number> {
    return this.startPool(state, undefined, preferredPort, opts);
  }

  async startCombined(
    profiles: ReadyProfile[],
    activeState: BuilderState,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean }
  ): Promise<number> {
    return this.startPool(activeState, profiles, preferredPort, opts);
  }

  private async startPool(
    state: BuilderState,
    profiles: ReadyProfile[] | undefined,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean }
  ): Promise<number> {
    this.clearPool();
    const pool = createPool(state, profiles);
    const elevated = opts?.useElevatedHelper && this.supportsElevatedTunHelper();
    const usesRemoteRules = hasRemoteRules(state);
    const cacheFilePath = path.join(app.getPath('userData'), 'singbox-cache.db');
    const preferred = !elevated && preferredPort && Number.isInteger(preferredPort) &&
      preferredPort >= 1024 && preferredPort <= 65535 ? preferredPort : undefined;
    const start = async (fallback: boolean, portHint?: number) => {
      const [port, clashPort, probePort] = await allocateVpnPorts(portHint);
      const secret = crypto.randomBytes(32).toString('hex');
      const probe = { port: probePort, password: crypto.randomBytes(32).toString('hex') };
      const config = buildPoolConfig(port, state, pool, { port: clashPort, secret, probe }, {
        cacheFilePath, disableRemoteRuleSets: fallback,
      });
      const timeout = usesRemoteRules && !fallback ? 12_000 : 4000;
      const started = elevated
        ? await this.personal.startElevated(config, port, state.killSwitch ? [...new Set(pool.map(node => node.ip))] : [], timeout)
        : await this.personal.start(config, port, timeout);
      this.personalClashPort = clashPort;
      this.personalClashSecret = secret;
      this.personalPool = {
        nodes: pool.map(({ tag, name, ip }) => ({ tag, name, ip })),
        mode: selectionMode(state, pool),
        probe,
      };
      this.recordRules(state, fallback);
      return started;
    };

    // Preserve the preferred-port retry and the existing remote rule fallback.
    for (let attempt = 0; ; attempt++) {
      try {
        return await start(false, attempt === 0 ? preferred : undefined);
      } catch (error) {
        if (error instanceof StartCancelledError ||
            (elevated && error instanceof Error && /прав администратора отмен/i.test(error.message))) throw error;
        if (attempt === 0 && !elevated && (preferred || !profiles)) continue;
        if (!usesRemoteRules) throw error;
        this.onLog('[personal] Не удалось загрузить rule_set — пробуем запуск без удалённых правил...', 'warn');
        return start(true);
      }
    }
  }

  private clearPool(): void {
    this.ruleStatus = undefined;
    this.personalPool = undefined;
    this.personalClashPort = null;
    this.personalClashSecret = null;
  }

  async stopPersonal(): Promise<void> {
    this.clearPool();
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
    this.clearPool();
    await Promise.all([this.bootstrap.dispose(), this.personal.dispose(), this.telegram.dispose()]);
  }

  async stopAll(): Promise<void> {
    this.clearPool();
    await Promise.all([this.bootstrap.stop(), this.personal.stop(), this.telegram.stop()]);
  }
}
