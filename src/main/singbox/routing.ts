import net from 'node:net';
import type { BuilderState, DnsUpstream } from '../../shared/types';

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

const ADS_RULESET_URL = 'https://raw.githubusercontent.com/lyc8503/sing-box-rules/rule-set-geosite/geosite-category-ads-all.srs';
const ADS_RULESET_TAG = 'geosite-ads-v2';
const GEOIP_RU_RULESET_URL = 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-ru.srs';

// Instant built-in ad/tracker suffixes active immediately even before geosite-ads finishes downloading
const BUILTIN_AD_BLOCK_DOMAINS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'pagead2.googlesyndication.com',
  'tpc.googlesyndication.com',
  'an.yandex.ru',
  'mc.yandex.ru',
  'yabs.yandex.ru',
  'ads.adfox.ru',
  'adfox.ru',
  'ads.vk.com',
  'top-fwz1.mail.ru',
  'ad.mail.ru',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'criteo.net',
  'adnxs.com',
  'amazon-adsystem.com',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'mgid.com',
  'propellerads.com',
  'popads.net',
  'exoclick.com',
  'trafficjunky.com',
  'unityads.unity3d.com',
  'applovin.com',
  'scorecardresearch.com',
  'quantserve.com',
  'hotjar.com',
  'mixpanel.com',
];

export function buildDnsConfig(
  detour: string,
  upstream?: DnsUpstream,
  opts?: {
    adBlockEnabled?: boolean;
    adBlockRuleSet?: boolean;
    vpnDomains?: string[];
    uncachedDomains?: string[];
    tunnelIPv4Only?: boolean;
    directDomains?: string[];
    inverseSplit?: { processNames: string[]; processPaths: string[] };
  }
): Record<string, unknown> {
  const { server, serverName } =
    upstream === 'cloudflare'
      ? { server: '1.1.1.1', serverName: 'cloudflare-dns.com' }
      : upstream === 'quad9'
        ? { server: '9.9.9.9', serverName: 'dns.quad9.net' }
        : { server: '94.140.14.14', serverName: 'dns.adguard-dns.com' };

  const dnsRules: Array<Record<string, unknown>> = [];
  if (opts?.uncachedDomains?.length) {
    dnsRules.push({ domain: opts.uncachedDomains, action: 'route-options', disable_cache: true });
  }
  if (opts?.adBlockEnabled) {
    dnsRules.push({ domain_suffix: BUILTIN_AD_BLOCK_DOMAINS, action: 'reject' });
  }
  if (opts?.adBlockRuleSet) {
    dnsRules.push({ rule_set: [ADS_RULESET_TAG], action: 'reject' });
  }
  if (opts?.directDomains?.length) {
    dnsRules.push({ domain_suffix: opts.directDomains, server: 'local' });
  }
  if (opts?.vpnDomains?.length) {
    dnsRules.push({ domain_suffix: opts.vpnDomains, server: 'remote', ...(opts.tunnelIPv4Only && { strategy: 'ipv4_only' }) });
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
    ...(opts?.tunnelIPv4Only && !opts.inverseSplit && { strategy: 'ipv4_only' }),
  };
  if (dnsRules.length > 0) {
    dns.rules = dnsRules;
  }
  return dns;
}

function isLoopbackOrUnspecifiedHost(host: string): boolean {
  const lower = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (lower === 'localhost' || lower.endsWith('.localhost')) return true;
  if (
    lower === '0.0.0.0' ||
    lower === '::' ||
    lower === '::1' ||
    lower === '0:0:0:0:0:0:0:1' ||
    lower === '0:0:0:0:0:0:0:0'
  ) {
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
    if (
      !ascii ||
      ascii.length > 253 ||
      net.isIP(ascii) !== 0 ||
      !ascii.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ) {
      return null;
    }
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

export function appsOnly(state: BuilderState): boolean {
  return state.appsSplitMode === 'include' && Boolean(state.directApps?.some((app) => app.trim()));
}

export function hasRemoteRules(state: BuilderState): boolean {
  return Boolean(state.adBlock || (state.splitMode === 'foreign' && !appsOnly(state)));
}

export function buildRouting(state: BuilderState, disableRemoteRuleSets = false) {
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
      tag: ADS_RULESET_TAG,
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
  if (adBlockEnabled) {
    rules.push({ domain_suffix: BUILTIN_AD_BLOCK_DOMAINS, action: 'reject' });
  }
  if (useRemoteRuleSets && adBlockEnabled) {
    rules.push({ rule_set: [ADS_RULESET_TAG], action: 'reject' });
  }

  rules.push({ ip_is_private: true, action: 'route', outbound: 'direct' });
  if (tunEnabled) {
    // VLESS over WebSocket is TCP-only: QUIC (UDP/443) from TUN clients would be
    // blackholed and Chrome stalls on ERR_QUIC_PROTOCOL_ERROR before falling back.
    // Reject UDP except DNS (hijacked above) so apps fail over to TCP immediately.
    rules.push({ network: 'udp', action: 'reject' });
  }
  if (customDirectDomains.length && (vpnDomains.length || isInverseSplit)) {
    rules.push({ domain_suffix: customDirectDomains, action: 'route', outbound: 'direct' });
  }
  if (vpnDomains.length) {
    if (chainOutbound?.type === 'http') {
      rules.push({ domain_suffix: vpnDomains, network: 'udp', action: 'route', outbound: 'proxy' });
    }
    rules.push({ domain_suffix: vpnDomains, action: 'route', outbound: primaryOutbound });
  }

  for (const [field, entries] of [
    ['process_name', directProcessNames],
    ['process_path', directProcessPaths],
  ] as const) {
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
  return {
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
  };
}

export function previewRoute(state: BuilderState, rawDomain: string, application: string): string {
  const domain = normalizeDirectDomain(rawDomain);
  if (!domain) throw new Error('Укажите домен сайта.');
  const { route } = buildRouting(state);
  const name = application.split(/[\\/]/).pop();
  const result = (outbound: unknown, reason: string) =>
    (outbound === 'direct' ? 'Напрямую' : 'Через VPN') + ' · ' + reason;
  for (const rule of route.rules) {
    // Surface ad/tracker rejects before generic route rules so the preview does
    // not claim a rejected domain would go direct or through the VPN.
    if (rule.action === 'reject' && Array.isArray(rule.domain_suffix)) {
      const rejected = (rule.domain_suffix as string[]).find((d) => domain === d || domain.endsWith('.' + d));
      if (rejected) return 'Заблокирован (ад-блок) · домен ' + rejected;
      continue;
    }
    if (rule.network || rule.action !== 'route') continue;
    const suffix = (rule.domain_suffix as string[] | undefined)?.find((d) => domain === d || domain.endsWith('.' + d));
    if (suffix) return result(rule.outbound, 'домен ' + suffix);
    if (
      (rule.process_name as string[] | undefined)?.some((app) => app === name) ||
      (rule.process_path as string[] | undefined)?.some((app) => app === application)
    ) {
      return result(rule.outbound, 'приложение ' + application);
    }
    if (rule.rule_set) return 'Зависит от IP сайта. Российские IP идут напрямую, остальные — через VPN.';
  }
  return result(route.final, 'маршрут по умолчанию');
}
