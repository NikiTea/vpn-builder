import { promises as dns } from 'node:dns';
import { NODE_CHECK_URLS, TUN_IPV4_ADDRESS, TUN_IPV4_DNS } from '../singbox/types';

export async function probeTunDns(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  const resolver = new dns.Resolver({ timeout: 1800, tries: 1 });
  const cancel = () => resolver.cancel();
  try {
    resolver.setLocalAddress(TUN_IPV4_ADDRESS);
    resolver.setServers([TUN_IPV4_DNS]);
    signal.addEventListener('abort', cancel, { once: true });
    for (const url of NODE_CHECK_URLS) {
      if (signal.aborted) break;
      const addresses = await resolver.resolve4(new URL(url).hostname).catch(() => []);
      if (addresses.length && !signal.aborted) return true;
    }
    return false;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
