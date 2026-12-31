export interface CloudflareAccountInfo {
  id: string;
  name: string;
  type?: string;
}

export interface ProfileSummary { id: string; label: string; projectName?: string; ready: boolean; }

export interface ProfileOverviewItem {
  id: string;
  label: string;
  accEmail?: string;
  projectName?: string;
  gcoreDomain?: string;
  mainDomain?: string;
  nodesCount: number;
  ready: boolean;
  active: boolean;
  subscriptionUrl?: string;
}

export interface CombinedSubResult {
  ok: boolean;
  linksText?: string;
  totalLinks?: number;
  profilesUsed?: number;
  error?: string;
}

export type WizardStep = 1 | 2 | 3 | 4;

export type DnsUpstream = 'cloudflare' | 'quad9' | 'adguard';
export type UtlsFingerprint = 'chrome' | 'firefox' | 'safari' | 'randomized';
export type TlsFragmentMode = 'off' | 'fragment' | 'record';
export type SplitTunnelMode = 'all' | 'foreign' | 'sites';
export type AppsSplitMode = 'exclude' | 'include';
export type ConnectionMode = 'proxy' | 'tun';
export type UpdateSeverity = 'normal' | 'important' | 'critical';
export type LanguagePref = 'auto' | 'ru' | 'en';
export type ThemePref = 'dark' | 'light' | 'system';
export type BackgroundWavesPref = 'auto' | 'on' | 'off';
export type AppLocale = 'ru' | 'en';

export interface UpdateAssetInfo {
  name: string;
  url: string;
  size: number;
  sha256?: string;
  repoSlug?: string;
}

export interface UpdateInfo {
  ok: boolean;
  currentVersion: string;
  latestVersion?: string;
  updateAvailable: boolean;
  severity: UpdateSeverity;
  title?: string;
  changelog?: string;
  releaseUrl?: string;
  sha256Summary?: string;
  downloadAsset?: UpdateAssetInfo;
  checkedAt: number;
  error?: string;
}

export interface UpdateDownloadResult {
  ok: boolean;
  filePath?: string;
  sha256Verified?: boolean;
  launched?: boolean;
  error?: string;
}

export interface BpbUpgradeResult {
  ok: boolean;
  version?: string;
  previousVersion?: string;
  rolledBack?: boolean;
  error?: string;
}

export interface DiagnosticBundleResult {
  ok: boolean;
  canceled?: boolean;
  path?: string;
  error?: string;
}

export interface BuilderState {
  projectName: string;
  vlUUID: string;
  trPass: string;
  securePath: string;
  kvNamespaceId?: string;
  guestWorkerVersion?: string;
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
  dnsUpstream?: DnsUpstream;
  strictTls13?: boolean;
  utlsFingerprint?: UtlsFingerprint;
  tlsFragment?: TlsFragmentMode;
  adBlock?: boolean;
  splitMode?: SplitTunnelMode;
  directDomains?: string[];
  vpnDomains?: string[];
  connectionMode?: ConnectionMode;
  connectionModeConfirmed?: boolean;
  showTelegramOnHome?: boolean;
  lastUpdateCheck?: number;
  minimizeToTray?: boolean;
  autoStart?: boolean;
  directApps?: string[];
  appsSplitMode?: AppsSplitMode;
  chainProxyUrl?: string;
  cfApiToken?: string;
  cfAccountId?: string;
  autoFailoverIp?: boolean;
  autoFailoverProfile?: boolean;
  killSwitch?: boolean;
  notifications?: boolean;
  hotkey?: string;
  language?: LanguagePref;
  theme?: ThemePref;
  backgroundWaves?: BackgroundWavesPref;
  subscriptionTitle?: string;
  selectedNodeTag?: string;
}

export interface NodeDelayInfo {
  ok: boolean;
  now?: string;
  delays?: Record<string, number | null>;
  error?: string;
}

export interface VpnNode {
  tag: string;
  ip: string;
  name: string;
}

export type ServiceGoal = 'youtube' | 'discord' | 'ai';
export interface ServiceNodeResult { tag: string; ok: boolean; latencyMs?: number; error?: string }
export interface DiagnosticStep {
  label: string;
  status: 'ok' | 'fail' | 'skip';
  detail: string;
}

export interface NodePingPoint {
  at: number;
  latencyMs: number | null;
  tag: string;
}

export interface NodeStabilityEvent {
  at: number;
  kind: 'switch' | 'stall' | 'recover' | 'outage';
  fromTag?: string;
  toTag?: string;
  reason: string;
}

export interface NodeHealthStatus {
  serviceGoal?: ServiceGoal;
  mode: string;
  active?: VpnNode;
  phase: 'checking' | 'ready' | 'degraded' | 'unavailable' | 'offline' | 'unknown' | 'proxy-changed';
  checkedAt?: number;
  reserves: number;
  delays: Record<string, number | null>;
  nodes: VpnNode[];
  history?: NodePingPoint[];
  events?: NodeStabilityEvent[];
}

export interface VpnSession {
  id: string;
  application: string;
  host: string;
  destination: string;
  network: string;
  chain: string[];
  rule: string;
  upload: number;
  download: number;
}

export interface RuleStatus {
  ads: 'off' | 'active' | 'unavailable';
  geoIp: 'off' | 'active' | 'unavailable';
}

export interface ProxyStatus {
  nodeHealth?: NodeHealthStatus;
  rules?: RuleStatus;
  sessionId?: number;
  sessionStartedAt?: number;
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
  recovery?: VpnRecovery;
  reconnecting?: boolean;
  proxyProtectionActive?: boolean;
  tunActive?: boolean;
  killSwitchActive?: boolean;
  combinedActive?: boolean;
}

export interface GcoreNodeTestResult {
  ip: string;
  name: string;
  ok: boolean;
  latencyMs: number | null;
  httpStatus?: number;
  error?: string;
}

export interface PublicIpInfo {
  city?: string;
  ok: boolean;
  ip?: string;
  country?: string;
  countryCode?: string;
  isp?: string;
  viaProxy: boolean;
  latencyMs?: number;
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

export type LeakCheckStatus = 'ok' | 'warn' | 'fail';

export interface LeakCheckItem {
  id: string;
  label: string;
  status: LeakCheckStatus;
  detail: string;
}

export interface LeakTestReport {
  ok: boolean;
  checkedAt: number;
  directIp?: string;
  proxyIp?: string;
  ipv6Direct?: boolean;
  items: LeakCheckItem[];
  error?: string;
}

export type SpeedTestSizeMb = 1 | 5 | 10 | 25;
export type SpeedTestDirection = 'download' | 'upload' | 'both';

export interface SpeedTestOptions {
  sizeMb: SpeedTestSizeMb;
  direction: SpeedTestDirection;
}

export interface SpeedTestResult {
  ok: boolean;
  canceled?: boolean;
  sizeMb: SpeedTestSizeMb;
  direction: SpeedTestDirection;
  pingMs?: number;
  downloadMbps?: number;
  uploadMbps?: number;
  bytesDownloaded?: number;
  bytesUploaded?: number;
  error?: string;
}

export interface TrafficStats {
  upBps: number;
  downBps: number;
  totalUp: number;
  totalDown: number;
  active: boolean;
}

export interface CleanIpScanResult {
  ok: boolean;
  results: GcoreNodeTestResult[];
  skippedPrivate: number;
  error?: string;
}

export interface VpnRecovery {
  session: number;
  startedAt: number;
  elapsedMs: number;
  scenario: 'network' | 'backup-route' | 'process-exit' | 'backup-node' | 'port-busy' | 'startup';
  phase: 'retrying' | 'checking' | 'verified' | 'unconfirmed' | 'stopped';
  attempt: number;
  mode: 'proxy' | 'tun';
  version: string;
  language: 'ru' | 'en';
}

export interface TransferCheckResult {
  ok: boolean;
  canceled?: boolean;
  latencyMs?: number;
  downloadMs?: number;
  uploadMs?: number;
  bytesDownloaded?: number;
  bytesUploaded?: number;
  failedStage?: 'ping' | 'download' | 'upload';
  error?: string;
  recentLogs?: string[];
  autoDisconnected?: boolean;
  status?: ProxyStatus;
}

export interface DpiAutoTuneAttempt {
  label: string;
  tlsFragment: TlsFragmentMode;
  utlsFingerprint: UtlsFingerprint;
  strictTls13: boolean;
  ok: boolean;
  latencyMs?: number;
  error?: string;
}

export interface DpiAutoTuneResult {
  ok: boolean;
  applied?: {
    tlsFragment: TlsFragmentMode;
    utlsFingerprint: UtlsFingerprint;
    strictTls13: boolean;
  };
  latencyMs?: number;
  testedCount: number;
  attempts: DpiAutoTuneAttempt[];
  state?: BuilderState;
  status?: ProxyStatus;
  error?: string;
}

export type CfAccountHealthStatus =
  | 'ok'
  | 'banned'
  | 'token-expired'
  | 'project-missing'
  | 'no-credentials'
  | 'error';

export interface CfAccountHealthResult {
  ok: boolean;
  status: CfAccountHealthStatus;
  accountId?: string;
  projectExists?: boolean;
  testWorkerOk?: boolean;
  code?: number;
  detail: string;
}

export type NodeDpiReputationStatus = 'ok' | 'stall16k' | 'dpi_reset' | 'timeout' | 'unknown';

export interface NodeReputationEntry {
  ip: string;
  score: number;
  okCount: number;
  stallCount: number;
  failCount: number;
  lastLatencyMs?: number;
  dpiStatus: NodeDpiReputationStatus;
  blacklistedUntil?: number;
  updatedAt: number;
}

export interface CountryProbeResult {
  ok: boolean;
  engine: 'rust' | 'js-fallback';
  elapsedMs: number;
  reputation: Record<string, NodeReputationEntry>;
  error?: string;
}

export interface WebRtcLeakResult {
  ok: boolean;
  engine: 'rust' | 'unavailable';
  webrtcLeak: boolean;
  webrtcIp: string | null;
  stunRttMs: number | null;
  ipv6Exposed: boolean;
  connectionMode: 'proxy' | 'tun';
  error?: string;
}
