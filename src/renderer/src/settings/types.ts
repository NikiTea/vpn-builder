import type {
  BuilderState,
  ConnectionMode,
  GcoreNodeTestResult,
  LeakTestReport,
  ProxyStatus,
  PublicIpInfo,
  SpeedTestDirection,
  SpeedTestResult,
  SpeedTestSizeMb,
  UpdateInfo,
} from '../../../shared/types';
import type { LogEntry } from '../ConsoleDrawer';
import type { DirectVpnChecks, ProxyCheck } from '../vpnDiagnostics';

export type SettingsSection =
  | 'connection'
  | 'routing'
  | 'security'
  | 'access'
  | 'diagnostics'
  | 'app'
  | 'updates';

export type SecuritySettingPatch = {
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
  connectionMode?: ConnectionMode;
  connectionModeConfirmed?: boolean;
};

export interface VpnSettingsProps {
  initialSection?: SettingsSection;
  onSectionChange?: (section: SettingsSection) => void;
  onBackToHome: () => void;
  onEditProfileSetup: () => void;
  onOpenTips: () => void;
  siteToEdit?: string;
  onEditRuleFromConnections: (host: string) => void;
  state: BuilderState | null;
  status: ProxyStatus | null;
  panelUrl: string;
  oauthLoggedIn: boolean;
  vpnReady: boolean;
  busy: boolean;
  action: string;
  stateLocked: boolean;
  noNodes: boolean;
  nodeTests: Record<string, GcoreNodeTestResult>;
  copiedKey: string | null;
  newIp: string;
  ipError: boolean;
  newIpName: string;
  confirmRotate: boolean;
  portablePass: string;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  directAppsText?: string;
  chainProxyDraft?: string;
  configPreview?: string | null;
  loadingConfigPreview?: boolean;
  downloadingUpdate?: boolean;
  updateMessage?: string;
  onHideUpdate?: () => void;
  upgradingBpb?: boolean;
  elevated?: boolean;
  // Connection tab extras
  publicIp?: PublicIpInfo | null;
  checkingPublicIp?: boolean;
  onCheckPublicIp?: () => void;
  onSelectNode: (tag: string) => void;
  // Diagnostics tab props
  logs: LogEntry[];
  directChecks: DirectVpnChecks | null;
  proxyCheck: ProxyCheck | null;
  onRunDiagnostics: (includeProxy: boolean) => void;
  onRetryRules: () => void;
  leakReport: LeakTestReport | null;
  checkingLeak: boolean;
  onRunLeakTest: () => void;
  speedRunning: boolean;
  speedSizeMb: SpeedTestSizeMb;
  speedDirection: SpeedTestDirection;
  speedResult: SpeedTestResult | null;
  onSpeedSizeChange: (size: SpeedTestSizeMb) => void;
  onSpeedDirectionChange: (dir: SpeedTestDirection) => void;
  onRunSpeedTest: () => void;
  onCancelSpeedTest: () => void;
  // Telegram control in App tab
  tgHost: string;
  tgPort: number;
  onToggleTgProxy: () => void;
  // Publish subscription in Access tab
  onPublishSubscription?: (title: string) => void;
  onOpenPanel?: () => void;
  // Common handlers
  onCopy: (key: string, value: string) => void;
  onUpdateStateField: (patch: Partial<BuilderState>) => void;
  onSecuritySetting: (patch: SecuritySettingPatch) => void;
  onSetChainProxyDraft?: (value: string) => void;
  onLoadConfigPreview?: () => void;
  onSetConfirmRotate: (value: boolean) => void;
  onRotateKeys: () => void;
  onSetPortablePass: (value: string) => void;
  onExportPortable: () => void;
  onImportPortable: () => void;
  onBackup: () => void;
  onRestore: () => void;
  onCheckUpdates: () => void;
  onDownloadUpdate?: () => void;
  onUpgradeBpb?: () => void;
  onExportDiagnostics?: () => void;
  onPickDirectApp?: () => void;
  onRelaunchElevated?: () => void;
  onSetDirectAppsText?: (value: string) => void;
  onRunNodePing: () => void;
  onRedeployWithIps: () => void;
  onLoadAllCountries?: () => void;
  onSetNewIp: (value: string) => void;
  onSetNewIpName: (value: string) => void;
  onAddIp: () => void;
  onRemoveIp: (index: number) => void;
}
