import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppLogEvent,
  BuilderState,
  DeployZoneResult,
  FinalizeDomainResult,
  GcoreNodeTestResult,
  ProxyStatus,
  SubTestResult,
} from '../shared/types';

export interface InitResponse {
  status: ProxyStatus;
  state: BuilderState;
  oauthLoggedIn: boolean;
  browserName: string;
}

const api = {
  init: (): Promise<InitResponse> => ipcRenderer.invoke('app:init'),
  startBootstrap: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> =>
    ipcRenderer.invoke('bootstrap:start'),
  stopBootstrap: (): Promise<ProxyStatus> => ipcRenderer.invoke('bootstrap:stop'),
  skipBootstrap: (): Promise<ProxyStatus> => ipcRenderer.invoke('bootstrap:skip'),

  openUrl: (url: string, useProxy = true): Promise<{ ok: boolean; browserName?: string; error?: string }> =>
    ipcRenderer.invoke('browser:openUrl', url, useProxy),
  openExternal: (url: string): Promise<{ ok: boolean }> =>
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
  cfLogout: (): Promise<BuilderState> => ipcRenderer.invoke('cf:logout'),
  cfEnsureZone: (domain: string): Promise<DeployZoneResult & { state: BuilderState }> =>
    ipcRenderer.invoke('cf:ensureZone', domain),
  cfDeployBpb: (): Promise<{ ok: boolean; error?: string; state: BuilderState }> =>
    ipcRenderer.invoke('cf:deployBpb'),
  cfFinalizeDomain: (): Promise<FinalizeDomainResult & { state: BuilderState }> =>
    ipcRenderer.invoke('cf:finalizeDomain'),

  getState: (): Promise<BuilderState> => ipcRenderer.invoke('state:get'),
  updateState: (patch: Partial<BuilderState>): Promise<BuilderState> =>
    ipcRenderer.invoke('state:update', patch),

  probeNodes: (nodes: Array<[string, string]>, sniHost: string): Promise<GcoreNodeTestResult[]> =>
    ipcRenderer.invoke('gcore:probeNodes', nodes, sniHost),
  testSub: (gcoreDomain: string, securePath: string): Promise<SubTestResult> =>
    ipcRenderer.invoke('gcore:testSub', gcoreDomain, securePath),

  startMyVpn: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> =>
    ipcRenderer.invoke('myvpn:start'),
  stopMyVpn: (): Promise<ProxyStatus> => ipcRenderer.invoke('myvpn:stop'),
  copyText: (text: string): Promise<boolean> => ipcRenderer.invoke('app:copyText', text),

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
