import type { VpnBuilderApi } from './index';

declare global {
  interface Window {
    vpnApi: VpnBuilderApi;
  }
}

export {};
