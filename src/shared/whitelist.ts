/**
 * Single source of truth for allowed domains through the owner's bootstrap VPN.
 * Used both by sing-box routing rules and Electron webRequest filtering.
 */
export const WHITELIST_DOMAIN_SUFFIXES: readonly string[] = [
  // Cloudflare
  'cloudflare.com',
  'cloudflare.net',
  'cloudflareinsights.com',
  'cloudflareaccess.com',
  'cloudflarestatus.com',
  'pages.dev',
  'workers.dev',
  // DigitalPlat
  'digitalplat.org',
  'dpdns.org',
  // Gcore
  'gcore.com',
  'gcorelabs.com',
  'gcore.lu',
  'gcorecdn.com',
  // GitHub & auth/captcha dependencies
  'github.com',
  'githubusercontent.com',
  'githubassets.com',
  'hcaptcha.com',
  'recaptcha.net',
  'google.com',
  'gstatic.com',
  'googleapis.com',
  'googleusercontent.com',
  'cloudflare-dns.com',
  // Email / CDN assets used during signup
  'stripe.com',
  'gravatar.com',
  'usaddressgenerator.net',
];

export function isHostWhitelisted(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return true;
  }
  return WHITELIST_DOMAIN_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith('.' + suffix)
  );
}

export function isUrlAllowedInWizard(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === 'about:' ||
      parsed.protocol === 'data:' ||
      parsed.protocol === 'blob:' ||
      parsed.protocol === 'devtools:'
    ) {
      return true;
    }
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'ws:' ||
      parsed.protocol === 'wss:'
    ) {
      return isHostWhitelisted(parsed.hostname);
    }
    return false;
  } catch {
    return false;
  }
}
