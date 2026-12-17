import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppLogEvent,
  BuilderState,
  GcoreNodeTestResult,
  ProxyStatus,
  ProfileSummary,
  SubTestResult,
} from '../shared/types';

export interface InitResponse {
  status: ProxyStatus;
  state: BuilderState;
  oauthLoggedIn: boolean;
  stateEncrypted: boolean;
  browserName: string;
  profiles: ProfileSummary[];
  activeProfileId: string;
}

const api = {
  changeProfile: (id?: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('profiles:change', id),
  init: (): Promise<InitResponse> => ipcRenderer.invoke('app:init'),
  startBootstrap: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> =>
    ipcRenderer.invoke('bootstrap:start'),
  stopBootstrap: (): Promise<ProxyStatus> => ipcRenderer.invoke('bootstrap:stop'),

  openUrl: (url: string, useProxy = true): Promise<{ ok: boolean; browserName?: string; error?: string }> =>
    ipcRenderer.invoke('browser:openUrl', url, useProxy),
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

  diagnoseMyVpn: (): Promise<{ ok: boolean; latencyMs?: number; error?: string }> => ipcRenderer.invoke('myvpn:diagnose'),
  restoreState: (): Promise<{ ok: boolean; canceled?: boolean; state?: BuilderState; error?: string }> => ipcRenderer.invoke('state:restore'),
  backupState: (): Promise<{ ok: boolean; canceled?: boolean; error?: string }> => ipcRenderer.invoke('state:backup'),
  startMyVpn: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> =>
    ipcRenderer.invoke('myvpn:start'),
  stopMyVpn: (): Promise<ProxyStatus> => ipcRenderer.invoke('myvpn:stop'),
  startTgProxy: (
    lan = false
  ): Promise<{ ok: boolean; error?: string; status: ProxyStatus; state: BuilderState }> =>
    ipcRenderer.invoke('tgproxy:start', lan),
  stopTgProxy: (): Promise<ProxyStatus> => ipcRenderer.invoke('tgproxy:stop'),
  copyText: (text: string): Promise<boolean> => ipcRenderer.invoke('app:copyText', text),
  readClipboard: (): Promise<string> => ipcRenderer.invoke('app:readClipboard'),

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
