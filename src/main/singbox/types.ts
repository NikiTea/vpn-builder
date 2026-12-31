import type { BuilderState, VpnNode } from '../../shared/types';

export type LogCallback = (msg: string, level?: 'info' | 'warn' | 'error') => void;
export type SingboxInstanceName = 'bootstrap' | 'personal' | 'telegram';
export type UnexpectedExitCallback = (
  name: SingboxInstanceName,
  code: number | null,
  signal: NodeJS.Signals | null
) => void;

export class StartCancelledError extends Error {
  constructor(name: SingboxInstanceName) {
    super(`Запуск sing-box (${name}) отменён`);
  }
}

export interface ClashApiConfig {
  port: number;
  secret: string;
  probe?: { port: number; password: string };
}

export type ReadyProfile = { id: string; label: string; state: BuilderState };
export type PoolNode = VpnNode & { profileId: string; host: string; uuid: string };
export type ConfigOptions = { disableRemoteRuleSets?: boolean; cacheFilePath?: string; excludedAutoIps?: ReadonlySet<string> };

export interface ActivePool {
  nodes: VpnNode[];
  probe: { port: number; password: string };
  mode: string;
}

export const TUN_IPV4_ADDRESS = '172.29.42.1';
// sing-box assigns the next address in the TUN subnet to its DNS listener.
export const TUN_IPV4_DNS = '172.29.42.2';

export const NODE_CHECK_URLS = [
  'https://www.gstatic.com/generate_204',
  'https://connectivitycheck.gstatic.com/generate_204',
] as const;
