import type { GuestAction, GuestResult } from './guests';
import type {
  AppLogEvent,
  AppsSplitMode,
  BpbUpgradeResult,
  BuilderState,
  CfAccountHealthResult,
  CleanIpScanResult,
  CloudflareAccountInfo,
  CombinedSubResult,
  ConnectionMode,
  CountryProbeResult,
  DiagnosticBundleResult,
  DiagnosticStep,
  DnsUpstream,
  DpiAutoTuneResult,
  GcoreNodeTestResult,
  LeakTestReport,
  NodeDelayInfo,
  NodeReputationEntry,
  ProfileOverviewItem,
  ProfileSummary,
  ProxyStatus,
  PublicIpInfo,
  ServiceGoal,
  ServiceNodeResult,
  SpeedTestOptions,
  SpeedTestResult,
  SplitTunnelMode,
  SubTestResult,
  TlsFragmentMode,
  TrafficStats,
  TransferCheckResult,
  UpdateDownloadResult,
  UpdateInfo,
  UtlsFingerprint,
  VpnSession,
  WebRtcLeakResult,
} from './types';

export interface InitResponse {
  status: ProxyStatus;
  state: BuilderState;
  oauthLoggedIn: boolean;
  stateEncrypted: boolean;
  browserName: string;
  profiles: ProfileSummary[];
  activeProfileId: string;
  elevated?: boolean;
  platform?: string;
  arch?: string;
}

export interface SecuritySettingsPatch {
  dnsUpstream?: DnsUpstream;
  strictTls13?: boolean;
  utlsFingerprint?: UtlsFingerprint;
  tlsFragment?: TlsFragmentMode;
  adBlock?: boolean;
  splitMode?: SplitTunnelMode;
  directDomains?: string[];
  vpnDomains?: string[];
  directApps?: string[];
  appsSplitMode?: AppsSplitMode;
  chainProxyUrl?: string;
  connectionMode?: ConnectionMode;
  connectionModeConfirmed?: boolean;
}

export interface RoutePreviewDraft {
  directDomains: string[];
  vpnDomains: string[];
}

export interface CfLoginResult {
  ok: boolean;
  accEmail?: string;
  accId?: string;
  state?: BuilderState;
  error?: string;
}

export interface IpcChannels {
  'profiles:delete': { args: [id: string]; result: { ok: boolean; error?: string; profiles?: ProfileSummary[] } };
  'profiles:change': { args: [id?: string]; result: { ok: boolean; error?: string } };
  'profiles:listDetailed': { args: []; result: ProfileOverviewItem[] };
  'profiles:buildCombinedSub': { args: []; result: CombinedSubResult };

  'app:windowControl': { args: [action: 'minimize' | 'close']; result: void };
  'app:init': { args: []; result: InitResponse };
  'app:copyText': { args: [text: string]; result: boolean };
  'app:readClipboard': { args: []; result: string };
  'app:relaunchElevated': { args: []; result: { ok: boolean; canceled?: boolean; error?: string } };

  'bootstrap:start': { args: []; result: { ok: boolean; error?: string; status: ProxyStatus } };
  'bootstrap:stop': { args: []; result: ProxyStatus };

  'browser:openUrl': {
    args: [url: string, useProxy?: boolean];
    result: { ok: boolean; browserName?: string; warning?: string; error?: string };
  };
  'browser:openExternal': { args: [url: string]; result: { ok: boolean; error?: string } };
  'browser:clearCookies': { args: []; result: { ok: boolean; error?: string } };

  'profiles:cleanup': {
    args: [id: string, confirmation?: string, gcoreToken?: string];
    result: {
      ok: boolean;
      items: string[];
      skipped: string[];
      needsToken: boolean;
      error?: string;
      completed?: boolean;
    };
  };
  'guests:manage': { args: [profileId: string, action: GuestAction]; result: GuestResult };
  'subscription:reissue': {
    args: [target: 'personal' | 'combined', profileId: string];
    result: { ok: true; state: BuilderState; combinedUrl?: string } | { ok: false; error: string };
  };
  'subscription:publishCombined': { args: []; result: { ok: boolean; url?: string; error?: string } };
  'subscription:openHiddify': { args: [target?: 'personal' | 'combined']; result: { ok: boolean; error?: string } };

  'cf:login': { args: [useSystemDefault?: boolean]; result: CfLoginResult };
  'cf:loginWithToken': { args: [apiToken: string]; result: CfLoginResult };
  'cf:tokenUrl': { args: []; result: string };
  'cf:reopenOAuth': { args: [useCleanBrowser?: boolean]; result: { ok: boolean; error?: string } };
  'cf:reconnect': { args: [accept: boolean]; result: boolean };
  'cf:cancelLogin': { args: []; result: boolean };
  'cf:deployBpb': { args: [gcoreDomain?: string]; result: { ok: boolean; error?: string; cancelled?: boolean; state: BuilderState } };
  'cf:listAccounts': {
    args: [];
    result: { ok: boolean; accounts?: CloudflareAccountInfo[]; selectedAccountId?: string; error?: string };
  };
  'cf:selectAccount': {
    args: [accountId: string];
    result: { ok: boolean; accountId?: string; accountName?: string; error?: string };
  };
  'cf:checkAccountHealth': { args: []; result: CfAccountHealthResult };

  'state:update': { args: [patch: Partial<BuilderState>]; result: BuilderState };
  'state:restore': { args: []; result: { ok: boolean; canceled?: boolean; state?: BuilderState; error?: string } };
  'state:backup': { args: []; result: { ok: boolean; canceled?: boolean; error?: string } };

  'gcore:probeNodes': { args: [nodes: Array<[string, string]>, sniHost: string]; result: GcoreNodeTestResult[] };
  'gcore:testSub': { args: [gcoreDomain: string, securePath: string]; result: SubTestResult };
  'gcore:autoSetup': { args: [apiToken: string]; result: { ok: boolean; gcoreDomain?: string; error?: string } };

  'myvpn:start': { args: []; result: { ok: boolean; error?: string; status: ProxyStatus; state?: BuilderState } };
  'myvpn:stop': { args: []; result: ProxyStatus };
  'myvpn:startCombined': {
    args: [];
    result: { ok: boolean; error?: string; status: ProxyStatus; profilesUsed?: number };
  };
  'myvpn:previewRoute': { args: [domain: string, application: string, draft: RoutePreviewDraft]; result: string };
  'myvpn:connections': { args: [sessionId: number, closeId?: string]; result: { connections?: VpnSession[]; error?: string } };
  'myvpn:retryRules': {
    args: [sessionId: number];
    result: { ok: boolean; status: ProxyStatus; error?: string; state?: BuilderState };
  };
  'myvpn:diagnosePath': { args: []; result: DiagnosticStep[] };
  'myvpn:serviceNode': { args: [goal: ServiceGoal]; result: { ok: boolean; results?: ServiceNodeResult[]; error?: string } };
  'myvpn:diagnose': { args: []; result: { ok: boolean; latencyMs?: number; error?: string } };
  'myvpn:verifyTransfer': { args: [autoDisconnect?: boolean]; result: TransferCheckResult };
  'myvpn:autoTuneDpi': { args: []; result: DpiAutoTuneResult };
  'myvpn:selectNode': {
    args: [tag: string];
    result: { ok: boolean; selectedNodeTag?: string; appliedLive?: boolean; state?: BuilderState; error?: string };
  };
  'myvpn:getNodeDelays': { args: []; result: NodeDelayInfo };
  'myvpn:checkPublicIp': { args: []; result: PublicIpInfo };
  'myvpn:getConfigPreview': { args: []; result: { ok: boolean; configJson?: string; error?: string } };

  'security:update-settings': { args: [patch: SecuritySettingsPatch]; result: BuilderState };
  'security:rotate-keys': { args: []; result: { ok: boolean; state?: BuilderState; error?: string } };
  'security:export-portable-backup': {
    args: [passphrase: string];
    result: { ok: boolean; canceled?: boolean; path?: string; error?: string };
  };
  'security:import-portable-backup': {
    args: [passphrase: string];
    result: { ok: boolean; canceled?: boolean; state?: BuilderState; error?: string };
  };

  'tgproxy:start': {
    args: [lan?: boolean];
    result: { ok: boolean; error?: string; status: ProxyStatus; state: BuilderState };
  };
  'tgproxy:stop': { args: []; result: ProxyStatus };

  'updates:check': { args: []; result: UpdateInfo };
  'updates:download': { args: []; result: UpdateDownloadResult };
  'bpb:upgrade': { args: []; result: BpbUpgradeResult };

  'apps:pick': { args: []; result: { ok: boolean; canceled?: boolean; name?: string; filePath?: string } };
  'diagnostics:export': { args: []; result: DiagnosticBundleResult };

  'net:leak-test': { args: []; result: LeakTestReport };
  'net:speed-test': { args: [options: SpeedTestOptions]; result: SpeedTestResult };
  'net:speed-test-cancel': { args: []; result: boolean };
  'net:scan-clean-ips': { args: [customIps?: string[]]; result: CleanIpScanResult };
  'net:get-traffic': { args: []; result: TrafficStats };
  'net:probe-countries': { args: []; result: CountryProbeResult };
  'net:webrtc-leak-check': { args: []; result: WebRtcLeakResult };
  'net:node-reputation': { args: []; result: Record<string, NodeReputationEntry> };
  'net:clear-node-blacklist': { args: []; result: Record<string, NodeReputationEntry> };
}

export type IpcChannelName = keyof IpcChannels;
export type IpcArgs<C extends IpcChannelName> = IpcChannels[C]['args'];
export type IpcResult<C extends IpcChannelName> = IpcChannels[C]['result'];

export interface IpcEvents {
  'net:traffic': TrafficStats;
  'updates:available': UpdateInfo;
  'app:log': AppLogEvent;
  'proxy:status': ProxyStatus;
  'cf:reconnectState': 'expired' | 'waiting' | 'wrongAccount' | 'failed' | 'closed';
  'cf:oauthUrl': string;
  'ui:promptConnectionMode': { source: 'tray' | 'hotkey' };
}

export type IpcEventName = keyof IpcEvents;
