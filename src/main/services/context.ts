import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import type { IpcArgs, IpcChannelName, IpcResult } from '../../shared/ipc';
import type {
  AppLogEvent,
  BuilderState,
  GcoreNodeTestResult,
  LeakTestReport,
  ProfileSummary,
  ProxyStatus,
  TransferCheckResult,
  UpdateInfo,
  VpnRecovery,
} from '../../shared/types';
import type { KillSwitchManager } from '../killSwitch';
import type { TrafficMonitor } from '../netTests';
import type { NodeHealth } from '../nodeHealth';
import type { SingboxManager } from '../singbox';
import type { SystemProxyManager } from '../systemProxy';
import type { TrayController } from '../tray';

export type TypedIpcHandle = <C extends IpcChannelName>(
  channel: C,
  handler: (event: IpcMainInvokeEvent, ...args: IpcArgs<C>) => Promise<IpcResult<C>> | IpcResult<C>
) => void;

export interface MainContext {
  // Core instances
  singbox: SingboxManager;
  sysProxy: SystemProxyManager;
  killSwitch: KillSwitchManager;
  trafficMonitor: TrafficMonitor;
  readonly logBuffer: string[];
  readonly failoverProfileTriedIds: Set<string>;
  readonly bootstrapBypassed: boolean;

  // Mutable runtime state
  mainWindow: BrowserWindow | null;
  trayController: TrayController | null;
  isQuitting: boolean;
  cachedMinimizeToTray: boolean;
  cachedVpnReady: boolean;
  cachedNotifications: boolean;
  cachedAutoFailoverIp: boolean;
  cachedAutoFailoverProfile: boolean;
  cachedLocale: 'ru' | 'en';
  cachedProfiles: ProfileSummary[];
  nodeHealth: NodeHealth | undefined;
  lastNodeNotification: number;
  lastTrafficAt: number;
  sessionStartedAt?: number;
  networkTimer: ReturnType<typeof setInterval> | undefined;
  cachedTrafficLine: string;
  registeredHotkey: string | null;
  lastUpdateInfo: UpdateInfo | null;
  lastLeakTest: LeakTestReport | null;
  lastNodeTests: GcoreNodeTestResult[];
  failoverInProgress: boolean;
  switching: boolean;
  personalSessionEpoch: number;
  updateCheckTimer: ReturnType<typeof setTimeout> | null;
  updateCheckInFlight: Promise<UpdateInfo> | null;
  updateDownloadInFlight: boolean;
  speedTestAbort: AbortController | null;
  autoStartVpnOnBoot: boolean;
  relaunchingElevated: boolean;
  tunActive: boolean;
  combinedActive: boolean;
  lastError: string | null;
  lastOAuthUrl: string | null;
  lastCombinedSubUrl: string | null;
  deploying: boolean;
  gcoreSetupInProgress: boolean;
  loginInProgress: boolean;
  pendingCalls: number;
  bootstrapAutoStopTimer: ReturnType<typeof setTimeout> | null;
  bootstrapStartPromise: Promise<{ ok: boolean; error?: string; status: ProxyStatus }> | null;
  bootstrapEpoch: number;
  sysProxyRecoveredOnBoot: boolean;
  appliedSysProxyPort: number | null;
  tgProxyLanEnabled: boolean;
  personalQueue: Promise<unknown>;
  telegramQueue: Promise<unknown>;
  diagnosePromise: Promise<{ ok: boolean; latencyMs?: number; error?: string }> | null;
  transferCheckPromise: Promise<TransferCheckResult> | null;
  transferCheckAbort: AbortController | null;
  desiredPersonal: boolean;
  personalPort: number | undefined;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempts: number;
  reconnecting: boolean;
  appInitialized: boolean;
  recovery: VpnRecovery | undefined;
  personalHandshakeErrors: { http: number[]; dnsTls: number[]; eof: number[]; stall: number[] };
  autoStopTriggered: boolean;
  cleanupPromise: Promise<void> | null;
  cleanupDone: boolean;

  // Core operations
  emitLog(source: AppLogEvent['source'], message: string, level?: AppLogEvent['level']): void;
  getProxyStatus(): ProxyStatus;
  emitProxyStatus(refreshProfiles?: boolean): void;
  syncTray(refreshProfiles?: boolean): void;
  syncLogSecrets(state: Partial<BuilderState> | null | undefined): void;
  invalidateLogSecretsCache(): void;
  getDynamicSecretValues(): string[];
  notifyUser(title: string, body: string, silent?: boolean): void;
  registerVpnHotkey(hotkey?: string): void;
  reportRestoreFailure(error: unknown): void;
  assertValidIpcSender(event: IpcMainInvokeEvent | undefined): void;
  serializePersonal<T>(action: () => Promise<T>): Promise<T>;
  serializeTelegram<T>(action: () => Promise<T>): Promise<T>;
  cancelReconnect(): void;
  resetHandshakeErrors(): void;
  clearBootstrapAutoStop(): void;
  armBootstrapAutoStop(): void;
  stopNodeHealth(): void;
  startMonitoring(): Promise<void>;
  recordRecovery(
    scenario: VpnRecovery['scenario'],
    phase: VpnRecovery['phase'],
    mode: VpnRecovery['mode'],
    attempt?: number
  ): VpnRecovery;
  verifyRecovery(scenario: VpnRecovery['scenario'], attempt?: number): Promise<void>;
  diagnoseConnection(): Promise<{ ok: boolean; latencyMs?: number; error?: string }>;
  verifyTransfer(autoDisconnect?: boolean): Promise<TransferCheckResult>;
  attemptTunnelFailover(codeHint: string, sessionEpoch: number): Promise<void>;
  scheduleReconnect(combined: boolean): void;
  startBootstrapInternal(): Promise<{ ok: boolean; error?: string; status: ProxyStatus }>;
  startMyVpnInternal(failoverEpoch?: number): Promise<{ ok: boolean; error?: string; status: ProxyStatus; state?: BuilderState }>;
  stopMyVpnInternal(expectedSession?: number, reason?: string): Promise<ProxyStatus>;
  startCombinedInternal(
    failoverEpoch?: number
  ): Promise<{ ok: boolean; error?: string; status: ProxyStatus; profilesUsed?: number }>;
  changeProfileInternal(id?: string, fromFailover?: boolean, removeActiveId?: string): Promise<{ ok: boolean; error?: string }>;
  runUpdateCheck(force?: boolean): Promise<UpdateInfo>;
  cleanupAll(): Promise<void>;
}
