import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppLogEvent,
  BpbUpgradeResult,
  BuilderState,
  DiagnosticBundleResult,
  GcoreNodeTestResult,
  NodeDelayInfo,
  ProxyStatus,
  ProfileOverviewItem,
  ProfileSummary,
  PublicIpInfo,
  CleanIpScanResult,
  CombinedSubResult,
  LeakTestReport,
  SpeedTestOptions,
  SpeedTestResult,
  SubTestResult,
  TrafficStats,
  UpdateDownloadResult,
  UpdateInfo,
} from '../shared/types';

export interface InitResponse {
  status: ProxyStatus;
  state: BuilderState;
  oauthLoggedIn: boolean;
  stateEncrypted: boolean;
  browserName: string;
  profiles: ProfileSummary[];
  activeProfileId: string;
  elevated?: boolean;
}

const api = {
  changeProfile: (id?: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('profiles:change', id),
  listProfilesDetailed: (): Promise<ProfileOverviewItem[]> => ipcRenderer.invoke('profiles:listDetailed'),
  buildCombinedSub: (): Promise<CombinedSubResult> => ipcRenderer.invoke('profiles:buildCombinedSub'),
  startCombinedVpn: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus; profilesUsed?: number }> =>
    ipcRenderer.invoke('myvpn:startCombined'),
  init: (): Promise<InitResponse> => ipcRenderer.invoke('app:init'),
  startBootstrap: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> =>
    ipcRenderer.invoke('bootstrap:start'),
  stopBootstrap: (): Promise<ProxyStatus> => ipcRenderer.invoke('bootstrap:stop'),

  openUrl: (url: string, useProxy = true): Promise<{ ok: boolean; browserName?: string; warning?: string; error?: string }> =>
    ipcRenderer.invoke('browser:openUrl', url, useProxy),
  publishCombinedSubscription: (): Promise<{ ok: boolean; url?: string; error?: string }> => ipcRenderer.invoke('subscription:publishCombined'),
  openHiddify: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('subscription:openHiddify'),
  previewRoute: (domain: string, application: string, draft: { directDomains: string[]; vpnDomains: string[] }): Promise<string> =>
    ipcRenderer.invoke('myvpn:previewRoute', domain, application, draft),
  connections: (sessionId: number, closeId?: string): Promise<{ connections?: import('../shared/types').VpnSession[]; error?: string }> =>
    ipcRenderer.invoke('myvpn:connections', sessionId, closeId),
  retryRules: (sessionId: number): Promise<{ ok: boolean; status: ProxyStatus; error?: string; state?: BuilderState }> =>
    ipcRenderer.invoke('myvpn:retryRules', sessionId),
  openExternal: (url: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('browser:openExternal', url),
  clearBrowserCookies: (): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('browser:clearCookies'),

  cfLogin: (useSystemDefault = false): Promise<{
    ok: boolean;
    accEmail?: string;
    accId?: string;
    state?: BuilderState;
    error?: string;
  }> => ipcRenderer.invoke('cf:login', useSystemDefault),
  cfLoginWithToken: (apiToken: string): Promise<{
    ok: boolean;
    accEmail?: string;
    accId?: string;
    state?: BuilderState;
    error?: string;
  }> => ipcRenderer.invoke('cf:loginWithToken', apiToken),
  cfTokenUrl: (): Promise<string> => ipcRenderer.invoke('cf:tokenUrl'),
  cfReopenOAuth: (useCleanBrowser = true): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('cf:reopenOAuth', useCleanBrowser),
  cfCancelLogin: (): Promise<boolean> => ipcRenderer.invoke('cf:cancelLogin'),
  cfDeployBpb: (gcoreDomain?: string): Promise<{ ok: boolean; error?: string; state: BuilderState }> =>
    ipcRenderer.invoke('cf:deployBpb', gcoreDomain),

  updateState: (patch: Partial<BuilderState>): Promise<BuilderState> =>
    ipcRenderer.invoke('state:update', patch),

  probeNodes: (nodes: Array<[string, string]>, sniHost: string): Promise<GcoreNodeTestResult[]> =>
    ipcRenderer.invoke('gcore:probeNodes', nodes, sniHost),
  testSub: (gcoreDomain: string, securePath: string): Promise<SubTestResult> =>
    ipcRenderer.invoke('gcore:testSub', gcoreDomain, securePath),
  gcoreAutoSetup: (apiToken: string): Promise<{ ok: boolean; gcoreDomain?: string; error?: string }> =>
    ipcRenderer.invoke('gcore:autoSetup', apiToken),

  diagnosePath: (): Promise<import('../shared/types').DiagnosticStep[]> => ipcRenderer.invoke('myvpn:diagnosePath'),
  serviceNode: (goal: import('../shared/types').ServiceGoal): Promise<{ ok: boolean; results?: import('../shared/types').ServiceNodeResult[]; error?: string }> => ipcRenderer.invoke('myvpn:serviceNode', goal),
  diagnoseMyVpn: (): Promise<{ ok: boolean; latencyMs?: number; error?: string }> => ipcRenderer.invoke('myvpn:diagnose'),
  selectMyVpnNode: (tag: string): Promise<{ ok: boolean; selectedNodeTag?: string; appliedLive?: boolean; state?: BuilderState; error?: string }> =>
    ipcRenderer.invoke('myvpn:selectNode', tag),
  getMyVpnNodeDelays: (): Promise<NodeDelayInfo> => ipcRenderer.invoke('myvpn:getNodeDelays'),
  checkPublicIp: (): Promise<PublicIpInfo> => ipcRenderer.invoke('myvpn:checkPublicIp'),
  getSingboxConfigPreview: (): Promise<{ ok: boolean; configJson?: string; error?: string }> =>
    ipcRenderer.invoke('myvpn:getConfigPreview'),
  restoreState: (): Promise<{ ok: boolean; canceled?: boolean; state?: BuilderState; error?: string }> => ipcRenderer.invoke('state:restore'),
  backupState: (): Promise<{ ok: boolean; canceled?: boolean; error?: string }> => ipcRenderer.invoke('state:backup'),
  updateSecuritySettings: (patch: {
    dnsUpstream?: 'cloudflare' | 'quad9' | 'adguard';
    strictTls13?: boolean;
    utlsFingerprint?: 'chrome' | 'firefox' | 'safari' | 'randomized';
    tlsFragment?: 'off' | 'fragment' | 'record';
    adBlock?: boolean;
    splitMode?: 'all' | 'foreign' | 'sites';
    directDomains?: string[];
    vpnDomains?: string[];
    directApps?: string[];
    appsSplitMode?: 'exclude' | 'include';
    chainProxyUrl?: string;
    connectionMode?: 'proxy' | 'tun';
  }): Promise<BuilderState> => ipcRenderer.invoke('security:update-settings', patch),
  rotateProfileKeys: (): Promise<{ ok: boolean; state?: BuilderState; error?: string }> =>
    ipcRenderer.invoke('security:rotate-keys'),
  exportPortableBackup: (
    passphrase: string
  ): Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('security:export-portable-backup', passphrase),
  importPortableBackup: (
    passphrase: string
  ): Promise<{ ok: boolean; canceled?: boolean; state?: BuilderState; error?: string }> =>
    ipcRenderer.invoke('security:import-portable-backup', passphrase),
  startMyVpn: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus; state?: BuilderState }> =>
    ipcRenderer.invoke('myvpn:start'),
  stopMyVpn: (): Promise<ProxyStatus> => ipcRenderer.invoke('myvpn:stop'),
  startTgProxy: (
    lan = false
  ): Promise<{ ok: boolean; error?: string; status: ProxyStatus; state: BuilderState }> =>
    ipcRenderer.invoke('tgproxy:start', lan),
  stopTgProxy: (): Promise<ProxyStatus> => ipcRenderer.invoke('tgproxy:stop'),
  copyText: (text: string): Promise<boolean> => ipcRenderer.invoke('app:copyText', text),
  readClipboard: (): Promise<string> => ipcRenderer.invoke('app:readClipboard'),
  checkUpdates: (): Promise<UpdateInfo> => ipcRenderer.invoke('updates:check'),
  downloadUpdate: (): Promise<UpdateDownloadResult> => ipcRenderer.invoke('updates:download'),
  upgradeBpbWorker: (): Promise<BpbUpgradeResult> => ipcRenderer.invoke('bpb:upgrade'),
  pickDirectApp: (): Promise<{ ok: boolean; canceled?: boolean; name?: string; filePath?: string }> =>
    ipcRenderer.invoke('apps:pick'),
  exportDiagnostics: (): Promise<DiagnosticBundleResult> => ipcRenderer.invoke('diagnostics:export'),
  relaunchElevated: (): Promise<{ ok: boolean; canceled?: boolean; error?: string }> => ipcRenderer.invoke('app:relaunchElevated'),
  runLeakTest: (): Promise<LeakTestReport> => ipcRenderer.invoke('net:leak-test'),
  runSpeedTest: (options: SpeedTestOptions): Promise<SpeedTestResult> => ipcRenderer.invoke('net:speed-test', options),
  cancelSpeedTest: (): Promise<boolean> => ipcRenderer.invoke('net:speed-test-cancel'),
  scanCleanIps: (customIps?: string[]): Promise<CleanIpScanResult> => ipcRenderer.invoke('net:scan-clean-ips', customIps),
  getTraffic: (): Promise<TrafficStats> => ipcRenderer.invoke('net:get-traffic'),

  onTraffic: (cb: (stats: TrafficStats) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, stats: TrafficStats) => cb(stats);
    ipcRenderer.on('net:traffic', handler);
    return () => ipcRenderer.removeListener('net:traffic', handler);
  },

  onUpdateAvailable: (cb: (info: UpdateInfo) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: UpdateInfo) => cb(info);
    ipcRenderer.on('updates:available', handler);
    return () => ipcRenderer.removeListener('updates:available', handler);
  },
  onLog: (cb: (ev: AppLogEvent) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: AppLogEvent) => cb(ev);
    ipcRenderer.on('app:log', handler);
    return () => ipcRenderer.removeListener('app:log', handler);
  },
  onProxyStatus: (cb: (status: ProxyStatus) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: ProxyStatus) => cb(status);
    ipcRenderer.on('proxy:status', handler);
    return () => ipcRenderer.removeListener('proxy:status', handler);
  },
  onOAuthUrl: (cb: (url: string) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, url: string) => cb(url);
    ipcRenderer.on('cf:oauthUrl', handler);
    return () => ipcRenderer.removeListener('cf:oauthUrl', handler);
  },
};

contextBridge.exposeInMainWorld('vpnApi', api);

export type VpnBuilderApi = typeof api;
