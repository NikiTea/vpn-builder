export interface ProfileSummary { id: string; label: string; projectName?: string; ready: boolean; }

export type WizardStep = 1 | 2 | 3 | 4;

export interface BuilderState {
  projectName: string;
  vlUUID: string;
  trPass: string;
  securePath: string;
  kvNamespaceId?: string;
  mainDomain?: string;
  customDomain?: string;
  zoneId?: string;
  nameServers?: string[];
  gcoreDomain?: string;
  pendingGcoreDomain?: string;
  nodes: Array<[string, string]>;
  accEmail?: string;
  accId?: string;
  tgProxyPort?: number;
  tgProxyLan?: boolean;
  tgProxyUser?: string;
  tgProxyPass?: string;
  autoReconnect?: boolean;
  protectSystemProxy?: boolean;
}

export interface ProxyStatus {
  bootstrapConfigured: boolean;
  bootstrapRunning: boolean;
  bootstrapPort: number | null;
  bootstrapBypassed: boolean;
  myVpnRunning: boolean;
  myVpnPort: number | null;
  systemProxyEnabled: boolean;
  tgProxyRunning: boolean;
  tgProxyPort: number | null;
  tgProxyLan: boolean;
  tgProxyLanIp: string | null;
  lastError: string | null;
  reconnecting?: boolean;
  proxyProtectionActive?: boolean;
}

export interface GcoreNodeTestResult {
  ip: string;
  name: string;
  ok: boolean;
  latencyMs: number | null;
  error?: string;
}

export interface SubTestResult {
  ok: boolean;
  status?: number;
  latencyMs?: number;
  lineCount?: number;
  error?: string;
}

export interface AppLogEvent {
  time: string;
  source: 'bootstrap' | 'myvpn' | 'cf' | 'browser' | 'app';
  message: string;
  level: 'info' | 'warn' | 'error';
}
