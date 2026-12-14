export type WizardStep = 1 | 2 | 3 | 4 | 5;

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
  nodes: Array<[string, string]>;
  accEmail?: string;
  accId?: string;
}

export interface ProxyStatus {
  bootstrapConfigured: boolean;
  bootstrapRunning: boolean;
  bootstrapPort: number | null;
  bootstrapBypassed: boolean;
  myVpnRunning: boolean;
  myVpnPort: number | null;
  systemProxyEnabled: boolean;
  lastError: string | null;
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

export interface BrowserState {
  url: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  blockedNotice: string | null;
}

export interface DeployZoneResult {
  ok: boolean;
  zoneId?: string;
  nameServers?: string[];
  status?: string;
  needsManualZone?: boolean;
  error?: string;
}

export interface FinalizeDomainResult {
  ok: boolean;
  zoneActive: boolean;
  cnameOk: boolean;
  pagesDomainOk: boolean;
  needsManualDns?: boolean;
  error?: string;
}

export interface AppLogEvent {
  time: string;
  source: 'bootstrap' | 'myvpn' | 'cf' | 'browser' | 'app';
  message: string;
  level: 'info' | 'warn' | 'error';
}
