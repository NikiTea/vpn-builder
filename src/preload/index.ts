import { contextBridge, ipcRenderer } from 'electron';
import type {
  InitResponse,
  IpcArgs,
  IpcChannelName,
  IpcEventName,
  IpcEvents,
  IpcResult,
  RoutePreviewDraft,
  SecuritySettingsPatch,
} from '../shared/ipc';
import type { AppLogEvent, BuilderState, ServiceGoal, SpeedTestOptions } from '../shared/types';

export type { InitResponse } from '../shared/ipc';

function invoke<C extends IpcChannelName>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> {
  return ipcRenderer.invoke(channel, ...args);
}

// Native pickers and interactive sign-in may legitimately wait for the user.
function invokeNetwork<C extends IpcChannelName>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> {
  const sources: Partial<Record<IpcChannelName, AppLogEvent['source']>> = {
    'guests:manage': 'cf',
    'subscription:reissue': 'cf',
    'subscription:publishCombined': 'cf',
    'cf:deployBpb': 'cf',
    'updates:download': 'app',
    'bpb:upgrade': 'app',
    'gcore:autoSetup': 'app',
    'myvpn:autoTuneDpi': 'myvpn',
    'cf:checkAccountHealth': 'cf',
  };
  return new Promise((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout>;
    let waiting = false;
    const restart = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Долго нет ответа. Проверьте подключение и повторите попытку.'));
      }, 120_000);
    };
    const progress = (_event: Electron.IpcRendererEvent, log: AppLogEvent) => {
      if (!waiting && log.source === sources[channel]) restart();
    };
    const reconnect = (_event: Electron.IpcRendererEvent, state: IpcEvents['cf:reconnectState']) => {
      waiting = state !== 'closed';
      if (!waiting) restart();
      else clearTimeout(timeout);
    };
    const cleanup = () => {
      ipcRenderer.removeListener('cf:reconnectState', reconnect);
      clearTimeout(timeout);
      ipcRenderer.removeListener('app:log', progress);
    };
    restart();
    if (sources[channel]) ipcRenderer.on('app:log', progress);
    if (sources[channel] === 'cf' || channel === 'bpb:upgrade') ipcRenderer.on('cf:reconnectState', reconnect);
    ipcRenderer.invoke(channel, ...args).then(resolve, reject).finally(cleanup);
  });
}

function subscribe<E extends IpcEventName>(event: E, cb: (payload: IpcEvents[E]) => void): () => void {
  const handler = (_e: Electron.IpcRendererEvent, payload: IpcEvents[E]) => cb(payload);
  ipcRenderer.on(event, handler);
  return () => ipcRenderer.removeListener(event, handler);
}

const api = {
  deleteProfile: (id: string) => invoke('profiles:delete', id),
  changeProfile: (id?: string) => invoke('profiles:change', id),
  listProfilesDetailed: () => invokeNetwork('profiles:listDetailed'),
  buildCombinedSub: () => invoke('profiles:buildCombinedSub'),
  startCombinedVpn: () => invoke('myvpn:startCombined'),
  windowControl: (action: 'minimize' | 'close') => invoke('app:windowControl', action),
  init: (): Promise<InitResponse> => invoke('app:init'),
  startBootstrap: () => invoke('bootstrap:start'),
  stopBootstrap: () => invoke('bootstrap:stop'),

  openUrl: (url: string, useProxy = true) => invoke('browser:openUrl', url, useProxy),
  cleanupProfile: (...args: IpcArgs<'profiles:cleanup'>) => invoke('profiles:cleanup', ...args),
  manageGuests: (...args: IpcArgs<'guests:manage'>) => invokeNetwork('guests:manage', ...args),
  reissueSubscription: (target: 'personal' | 'combined', profileId: string) =>
    invokeNetwork('subscription:reissue', target, profileId),
  publishCombinedSubscription: () => invokeNetwork('subscription:publishCombined'),
  openHiddify: (target?: 'personal' | 'combined') => invoke('subscription:openHiddify', target),
  previewRoute: (domain: string, application: string, draft: RoutePreviewDraft) =>
    invoke('myvpn:previewRoute', domain, application, draft),
  connections: (sessionId: number, closeId?: string) => invokeNetwork('myvpn:connections', sessionId, closeId),
  retryRules: (sessionId: number) => invoke('myvpn:retryRules', sessionId),
  openExternal: (url: string) => invoke('browser:openExternal', url),
  clearBrowserCookies: () => invoke('browser:clearCookies'),

  cfReconnect: (accept: boolean) => invoke('cf:reconnect', accept),
  onCfReconnect: (cb: (state: IpcEvents['cf:reconnectState']) => void) => subscribe('cf:reconnectState', cb),
  cfLogin: (useSystemDefault = false) => invoke('cf:login', useSystemDefault),
  cfLoginWithToken: (apiToken: string) => invoke('cf:loginWithToken', apiToken),
  cfTokenUrl: () => invoke('cf:tokenUrl'),
  cfReopenOAuth: (useCleanBrowser = true) => invoke('cf:reopenOAuth', useCleanBrowser),
  cfCancelLogin: () => invoke('cf:cancelLogin'),
  cfDeployBpb: (gcoreDomain?: string) => invokeNetwork('cf:deployBpb', gcoreDomain),
  listCfAccounts: () => invoke('cf:listAccounts'),
  selectCfAccount: (accountId: string) => invoke('cf:selectAccount', accountId),
  checkCfAccountHealth: () => invokeNetwork('cf:checkAccountHealth'),

  updateState: (patch: Partial<BuilderState>) => invoke('state:update', patch),

  probeNodes: (nodes: Array<[string, string]>, sniHost: string) => invokeNetwork('gcore:probeNodes', nodes, sniHost),
  testSub: (gcoreDomain: string, securePath: string) => invokeNetwork('gcore:testSub', gcoreDomain, securePath),
  gcoreAutoSetup: (apiToken: string) => invokeNetwork('gcore:autoSetup', apiToken),

  diagnosePath: () => invokeNetwork('myvpn:diagnosePath'),
  serviceNode: (goal: ServiceGoal) => invokeNetwork('myvpn:serviceNode', goal),
  diagnoseMyVpn: () => invokeNetwork('myvpn:diagnose'),
  verifyVpnTransfer: (autoDisconnect = true) => invokeNetwork('myvpn:verifyTransfer', autoDisconnect),
  autoTuneDpi: () => invokeNetwork('myvpn:autoTuneDpi'),
  selectMyVpnNode: (tag: string) => invoke('myvpn:selectNode', tag),
  getMyVpnNodeDelays: () => invokeNetwork('myvpn:getNodeDelays'),
  checkPublicIp: () => invokeNetwork('myvpn:checkPublicIp'),
  getSingboxConfigPreview: () => invokeNetwork('myvpn:getConfigPreview'),
  restoreState: () => invoke('state:restore'),
  backupState: () => invoke('state:backup'),
  updateSecuritySettings: (patch: SecuritySettingsPatch) => invoke('security:update-settings', patch),
  rotateProfileKeys: () => invoke('security:rotate-keys'),
  exportPortableBackup: (passphrase: string) => invoke('security:export-portable-backup', passphrase),
  importPortableBackup: (passphrase: string) => invoke('security:import-portable-backup', passphrase),
  startMyVpn: () => invoke('myvpn:start'),
  stopMyVpn: () => invoke('myvpn:stop'),
  startTgProxy: (lan = false) => invoke('tgproxy:start', lan),
  stopTgProxy: () => invoke('tgproxy:stop'),
  copyText: (text: string) => invoke('app:copyText', text),
  readClipboard: () => invoke('app:readClipboard'),
  checkUpdates: () => invokeNetwork('updates:check'),
  downloadUpdate: () => invokeNetwork('updates:download'),
  upgradeBpbWorker: () => invokeNetwork('bpb:upgrade'),
  pickDirectApp: () => invoke('apps:pick'),
  exportDiagnostics: () => invoke('diagnostics:export'),
  relaunchElevated: () => invoke('app:relaunchElevated'),
  runLeakTest: () => invokeNetwork('net:leak-test'),
  runSpeedTest: (options: SpeedTestOptions) => invokeNetwork('net:speed-test', options),
  cancelSpeedTest: () => invoke('net:speed-test-cancel'),
  scanCleanIps: (customIps?: string[]) => invokeNetwork('net:scan-clean-ips', customIps),
  getTraffic: () => invoke('net:get-traffic'),
  probeCountriesFast: () => invokeNetwork('net:probe-countries'),
  checkWebRtcLeak: () => invokeNetwork('net:webrtc-leak-check'),
  getNodeReputation: () => invoke('net:node-reputation'),
  clearNodeBlacklist: () => invoke('net:clear-node-blacklist'),

  onTraffic: (cb: (stats: IpcEvents['net:traffic']) => void) => subscribe('net:traffic', cb),
  onUpdateAvailable: (cb: (info: IpcEvents['updates:available']) => void) => subscribe('updates:available', cb),
  onLog: (cb: (ev: IpcEvents['app:log']) => void) => subscribe('app:log', cb),
  onProxyStatus: (cb: (status: IpcEvents['proxy:status']) => void) => subscribe('proxy:status', cb),
  onOAuthUrl: (cb: (url: string) => void) => subscribe('cf:oauthUrl', cb),
  onPromptConnectionMode: (cb: (payload: IpcEvents['ui:promptConnectionMode']) => void) =>
    subscribe('ui:promptConnectionMode', cb),
};

contextBridge.exposeInMainWorld('vpnApi', api);

export type VpnBuilderApi = typeof api;
