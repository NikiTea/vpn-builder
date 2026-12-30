import type { BuilderState, LeakCheckItem, LeakTestReport, PublicIpInfo } from '../../shared/types';
import { parseTraceResponse, requestHttps } from './httpClient';

export async function runLeakTest(options: {
  proxyPort: number | null;
  state: BuilderState;
  timeoutMs?: number;
  tunActive?: boolean;
}): Promise<LeakTestReport> {
  const checkedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 8000;
  const tunActive = Boolean(options.tunActive || options.state.connectionMode === 'tun');
  const items: LeakCheckItem[] = [];

  if (!options.proxyPort) {
    return {
      ok: false,
      checkedAt,
      items: [
        {
          id: 'proxy-ip',
          label: 'Внешний IPv4 через туннель',
          status: 'fail',
          detail: 'Запустите личный VPN перед проверкой утечек.',
        },
      ],
      error: 'Сначала запустите VPN.',
    };
  }

  const [directV4Res, proxyV4Res, directV6Res, dnsRes] = await Promise.allSettled([
    requestHttps({ url: 'https://1.1.1.1/cdn-cgi/trace', proxyPort: null, timeoutMs, maxBodyBytes: 64 * 1024 }),
    requestHttps({ url: 'https://1.1.1.1/cdn-cgi/trace', proxyPort: options.proxyPort, timeoutMs, maxBodyBytes: 64 * 1024 }),
    requestHttps({ url: 'https://[2606:4700:4700::1111]/cdn-cgi/trace', proxyPort: null, timeoutMs: 4000, maxBodyBytes: 64 * 1024 }),
    requestHttps({ url: 'https://cloudflare-dns.com/cdn-cgi/trace', proxyPort: options.proxyPort, timeoutMs, maxBodyBytes: 64 * 1024 }),
  ]);

  const directIp = directV4Res.status === 'fulfilled' ? parseTraceResponse(directV4Res.value.body).ip : undefined;
  const proxyTrace = proxyV4Res.status === 'fulfilled' ? parseTraceResponse(proxyV4Res.value.body) : {};
  const proxyIp = proxyTrace.ip;

  if (!proxyIp) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'fail',
      detail: 'Не удалось определить внешний IPv4 через локальный прокси.',
    });
  } else if (tunActive) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'ok',
      detail: `TUN активен · выходной IP: ${proxyIp}${proxyTrace.loc ? ` (${proxyTrace.loc})` : ''} (системный трафик идёт через туннель).`,
    });
  } else if (!directIp) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'ok',
      detail: `VPN IP: ${proxyIp}${proxyTrace.loc ? ` (${proxyTrace.loc})` : ''}. Прямой IPv4 недоступен.`,
    });
  } else if (directIp === proxyIp) {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'fail',
      detail: `Внимание: IP через прокси (${proxyIp}) совпадает с прямым IP (${directIp}).`,
    });
  } else {
    items.push({
      id: 'ipv4-leak',
      label: 'IPv4 через VPN',
      status: 'ok',
      detail: `Скрыт: ${proxyIp}${proxyTrace.loc ? ` (${proxyTrace.loc})` : ''} вместо ${directIp}`,
    });
  }

  let ipv6Direct = false;
  if (directV6Res.status === 'fulfilled') {
    const v6 = parseTraceResponse(directV6Res.value.body);
    if (v6.ip) {
      if (tunActive) {
        items.push({
          id: 'ipv6-leak',
          label: 'Утечка IPv6',
          status: 'ok',
          detail: `IPv6 маршрутизируется через TUN (${v6.ip}) — утечка IPv6 в обход туннеля не обнаружена.`,
        });
      } else {
        ipv6Direct = true;
        items.push({
          id: 'ipv6-leak',
          label: 'Утечка IPv6',
          status: 'warn',
          detail: `IPv6 отвечает напрямую (${v6.ip}). Приложения с IPv6 могут обходить системный прокси — используйте TUN или отключите IPv6.`,
        });
      }
    }
  }
  if (!ipv6Direct && !items.some((i) => i.id === 'ipv6-leak')) {
    items.push({
      id: 'ipv6-leak',
      label: 'Утечка IPv6',
      status: 'ok',
      detail: 'Прямой IPv6 недоступен — утечка IPv6 не обнаружена.',
    });
  }

  const dnsName =
    options.state.dnsUpstream === 'quad9'
      ? 'Quad9 DoH (9.9.9.9)'
      : options.state.dnsUpstream === 'adguard'
        ? 'AdGuard DoH (94.140.14.14)'
        : 'Cloudflare DoH (1.1.1.1)';
  if (dnsRes.status === 'fulfilled' && dnsRes.value.status >= 200 && dnsRes.value.status < 300) {
    const dTrace = parseTraceResponse(dnsRes.value.body);
    if (directIp && dTrace.ip && dTrace.ip === directIp) {
      items.push({
        id: 'dns-tunnel',
        label: 'DNS через туннель',
        status: 'fail',
        detail: `Выбран ${dnsName}, но запрос к тестовому домену ушёл с прямым IP (${dTrace.ip}).`,
      });
    } else {
      items.push({
        id: 'dns-tunnel',
        label: 'DNS через туннель',
        status: 'warn',
        detail: `Выбран ${dnsName}. Тестовый домен через туннель доступен${dTrace.colo ? ` (узел ${dTrace.colo})` : ''}, но фактический DNS-резолвер этим тестом не определяется.`,
      });
    }
  } else {
    items.push({
      id: 'dns-tunnel',
      label: 'DNS через туннель',
      status: 'warn',
      detail: `${dnsName} · не удалось проверить домен через туннель.`,
    });
  }

  const strictTls = options.state.strictTls13 !== false;
  const utls = options.state.utlsFingerprint || 'chrome';
  items.push({
    id: 'tls-status',
    label: 'TLS и uTLS',
    status: strictTls ? 'ok' : 'warn',
    detail: strictTls
      ? `Строгий TLS 1.3 включён · uTLS: ${utls}`
      : `TLS 1.3 не принудителен (допускается 1.2) · uTLS: ${utls}`,
  });

  return {
    ok: items.every((i) => i.status !== 'fail'),
    checkedAt,
    directIp,
    proxyIp,
    ipv6Direct,
    items,
  };
}

export async function checkPublicIp(
  proxyPort: number | null,
  timeoutMs = 7000
): Promise<PublicIpInfo> {
  const viaProxy = typeof proxyPort === 'number' && proxyPort > 0;
  const start = Date.now();
  try {
    const res = await requestHttps({
      url: 'https://ipinfo.io/json',
      proxyPort: viaProxy ? proxyPort : null,
      timeoutMs,
      maxBodyBytes: 64 * 1024,
    });
    if (res.status >= 200 && res.status < 300) {
      const parsed = JSON.parse(res.body) as {
        ip?: string;
        country?: string;
        city?: string;
        org?: string;
      };
      if (typeof parsed.ip === 'string' && parsed.ip) {
        return {
          ok: true,
          ip: parsed.ip,
          country: typeof parsed.country === 'string' && parsed.country ? parsed.country.toUpperCase() : undefined,
          city: typeof parsed.city === 'string' ? parsed.city.trim() || undefined : undefined,
          countryCode: typeof parsed.country === 'string' ? parsed.country.toUpperCase() : undefined,
          isp: typeof parsed.org === 'string' ? parsed.org : undefined,
          viaProxy,
          latencyMs: Date.now() - start,
        };
      }
    }
  } catch {
    // Fallback to ipwho.is below
  }

  try {
    const res = await requestHttps({
      url: 'https://ipwho.is/',
      proxyPort: viaProxy ? proxyPort : null,
      timeoutMs,
      maxBodyBytes: 64 * 1024,
    });
    if (res.status >= 200 && res.status < 300) {
      const parsed = JSON.parse(res.body) as {
        success?: boolean;
        ip?: string;
        country?: string;
        country_code?: string;
        city?: string;
        connection?: { isp?: string; org?: string };
      };
      if (parsed.success !== false && typeof parsed.ip === 'string' && parsed.ip) {
        return {
          ok: true,
          ip: parsed.ip,
          country: typeof parsed.country === 'string' ? parsed.country : undefined,
          city: typeof parsed.city === 'string' ? parsed.city.trim() || undefined : undefined,
          countryCode: typeof parsed.country_code === 'string' ? parsed.country_code.toUpperCase() : undefined,
          isp: parsed.connection?.isp || parsed.connection?.org || undefined,
          viaProxy,
          latencyMs: Date.now() - start,
        };
      }
    }
  } catch {
    // Fallback to 1.1.1.1/cdn-cgi/trace below
  }

  try {
    const traceRes = await requestHttps({
      url: 'https://1.1.1.1/cdn-cgi/trace',
      proxyPort: viaProxy ? proxyPort : null,
      timeoutMs,
      maxBodyBytes: 32 * 1024,
    });
    const trace = parseTraceResponse(traceRes.body);
    if (trace.ip) {
      return {
        ok: true,
        ip: trace.ip,
        countryCode: trace.loc ? trace.loc.toUpperCase() : undefined,
        isp: trace.colo ? `Cloudflare (${trace.colo})` : undefined,
        viaProxy,
        latencyMs: Date.now() - start,
      };
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const isTlsCertErr =
      /UNABLE_TO_VERIFY_LEAF_SIGNATURE|unable to verify the first certificate|--use-system-ca|CERT_|SELF_SIGNED_CERT/i.test(
        rawMsg
      );
    return {
      ok: false,
      viaProxy,
      error: isTlsCertErr
        ? 'Ошибка проверки TLS-сертификата при запросе внешнего IP (попробуйте повторить или сменить узел).'
        : rawMsg || 'Не удалось определить внешний IP.',
    };
  }
  return { ok: false, viaProxy, error: 'Не удалось определить внешний IP.' };
}
