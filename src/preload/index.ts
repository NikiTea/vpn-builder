import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppLogEvent,
  BrowserState,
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
  browserState: BrowserState;
}

const api = {
  init: (): Promise<InitResponse> => ipcRenderer.invoke('app:init'),
  startBootstrap: (): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> =>
    ipcRenderer.invoke('bootstrap:start'),
  stopBootstrap: (): Promise<ProxyStatus> => ipcRenderer.invoke('bootstrap:stop'),
  skipBootstrap: (): Promise<ProxyStatus> => ipcRenderer.invoke('bootstrap:skip'),

  setBrowserVisible: (
    visible: boolean,
    bounds?: { x: number; y: number; width: number; height: number }
  ): Promise<void> => ipcRenderer.invoke('browser:setVisible', visible, bounds),
  setBrowserBounds: (bounds: { x: number; y: number; width: number; height: number }): Promise<void> =>
    ipcRenderer.invoke('browser:setBounds', bounds),
  loadUrl: (url: string): Promise<void> => ipcRenderer.invoke('browser:loadUrl', url),
  goBack: (): Promise<void> => ipcRenderer.invoke('browser:back'),
  goForward: (): Promise<void> => ipcRenderer.invoke('browser:forward'),
  reloadBrowser: (): Promise<void> => ipcRenderer.invoke('browser:reload'),
  clearBrowserCookies: (): Promise<void> => ipcRenderer.invoke('browser:clearCookies'),

  cfLogin: (useExternalBrowser = false): Promise<{
    ok: boolean;
    accEmail?: string;
    accId?: string;
    state?: BuilderState;
    error?: string;
  }> => ipcRenderer.invoke('cf:login', useExternalBrowser),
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
  onBrowserState: (cb: (state: BrowserState) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: BrowserState) => cb(state);
    ipcRenderer.on('browser:state', handler);
    return () => ipcRenderer.removeListener('browser:state', handler);
  },
};

contextBridge.exposeInMainWorld('vpnApi', api);

export type VpnBuilderApi = typeof api;
