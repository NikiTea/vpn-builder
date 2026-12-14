import { BaseWindow, WebContentsView, session, type Session } from 'electron';
import { isUrlAllowedInWizard } from '../shared/whitelist';
import type { BrowserState } from '../shared/types';

export type BrowserStateListener = (state: BrowserState) => void;
export type BrowserLogListener = (msg: string, level?: 'info' | 'warn' | 'error') => void;

export class WizardBrowserController {
  private view: WebContentsView | null = null;
  private wizardSession: Session;
  private bounds = { x: 0, y: 0, width: 0, height: 0 };
  private visible = false;
  private filterEnabled = true;
  private blockedNotice: string | null = null;

  constructor(
    private readonly win: BaseWindow,
    private readonly onState: BrowserStateListener,
    private readonly onLog: BrowserLogListener
  ) {
    this.wizardSession = session.fromPartition('persist:wizard');
    const cleanUa = this.wizardSession
      .getUserAgent()
      .replace(/\s+Electron\/\S+/gi, '')
      .replace(/\s+vpn-builder-app\/\S+/gi, '')
      .replace(/\s+VPN\s+Builder\/\S+/gi, '');
    this.wizardSession.setUserAgent(cleanUa);
    this.installWhitelistFilter();
  }

  private installWhitelistFilter(): void {
    this.wizardSession.webRequest.onBeforeRequest((details, callback) => {
      if (!this.filterEnabled) {
        callback({ cancel: false });
        return;
      }
      const allowed = isUrlAllowedInWizard(details.url);
      if (!allowed) {
        if (details.resourceType === 'mainFrame') {
          let host = details.url;
          try {
            host = new URL(details.url).hostname || details.url;
          } catch {
            // keep raw
          }
          this.blockedNotice = `Доступ к "${host}" заблокирован: прокси мастера работает только для сайтов регистрации.`;
          this.onLog(`Заблокирован переход на неразрешённый домен: ${host}`, 'warn');
          this.emitState();
        }
        callback({ cancel: true });
        return;
      }
      callback({ cancel: false });
    });
  }

  private ensureView(): WebContentsView {
    if (this.view) return this.view;
    const view = new WebContentsView({
      webPreferences: {
        session: this.wizardSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const wc = view.webContents;

    // Keep popups (e.g. GitHub / Google OAuth) inside the same isolated browser view
    wc.setWindowOpenHandler(({ url }) => {
      if (!this.filterEnabled || isUrlAllowedInWizard(url)) {
        wc.loadURL(url).catch(() => {});
      } else {
        this.blockedNotice = 'Переход заблокирован: разрешены только домены регистрации.';
        this.emitState();
      }
      return { action: 'deny' };
    });

    wc.on('will-navigate', (event, url) => {
      if (this.filterEnabled && !isUrlAllowedInWizard(url)) {
        event.preventDefault();
        let host = url;
        try {
          host = new URL(url).hostname;
        } catch {
          // ignore
        }
        this.blockedNotice = `Доступ к "${host}" заблокирован: прокси мастера открывает только сайты регистрации.`;
        this.emitState();
      }
    });

    wc.on('did-start-loading', () => this.emitState());
    wc.on('did-stop-loading', () => this.emitState());
    wc.on('did-navigate', () => {
      this.blockedNotice = null;
      this.emitState();
    });
    wc.on('did-navigate-in-page', () => this.emitState());

    this.view = view;
    this.win.contentView.addChildView(view);
    this.applyBounds();
    return view;
  }

  public async setBootstrapProxy(port: number | null): Promise<void> {
    if (port) {
      await this.wizardSession.setProxy({
        proxyRules: `socks5://127.0.0.1:${port},http://127.0.0.1:${port}`,
        proxyBypassRules: '<local>,localhost,127.0.0.1,[::1]',
      });
      this.filterEnabled = true;
      this.onLog(`Изолированный браузер подключён к прокси 127.0.0.1:${port}`, 'info');
    } else {
      await this.wizardSession.setProxy({ mode: 'direct' });
      this.filterEnabled = false;
      this.onLog('Изолированный браузер переключён на прямое подключение', 'info');
    }
  }

  public setVisible(visible: boolean, bounds?: { x: number; y: number; width: number; height: number }): void {
    this.visible = visible;
    if (bounds) {
      this.bounds = bounds;
    }
    if (visible) {
      this.ensureView();
    }
    this.applyBounds();
  }

  public updateBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    this.bounds = bounds;
    this.applyBounds();
  }

  private applyBounds(): void {
    if (!this.view) return;
    if (!this.visible || this.bounds.width <= 0 || this.bounds.height <= 0) {
      this.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      return;
    }
    this.view.setBounds({
      x: Math.round(this.bounds.x),
      y: Math.round(this.bounds.y),
      width: Math.round(this.bounds.width),
      height: Math.round(this.bounds.height),
    });
  }

  public async loadURL(url: string): Promise<void> {
    if (this.filterEnabled && !isUrlAllowedInWizard(url)) {
      this.blockedNotice = `URL "${url}" не входит в белый список сайтов регистрации.`;
      this.emitState();
      return;
    }
    this.blockedNotice = null;
    const view = this.ensureView();
    try {
      await view.webContents.loadURL(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('ERR_ABORTED')) {
        this.onLog(`Ошибка загрузки ${url}: ${msg}`, 'warn');
      }
    }
    this.emitState();
  }

  public goBack(): void {
    if (this.view?.webContents.navigationHistory.canGoBack()) {
      this.view.webContents.navigationHistory.goBack();
    }
  }

  public goForward(): void {
    if (this.view?.webContents.navigationHistory.canGoForward()) {
      this.view.webContents.navigationHistory.goForward();
    }
  }

  public reload(): void {
    this.view?.webContents.reload();
  }

  public async clearCookies(): Promise<void> {
    await this.wizardSession.clearStorageData({
      storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'],
    });
    await this.wizardSession.clearCache();
    this.blockedNotice = null;
    this.onLog('Куки и кеш встроенного браузера полностью очищены', 'info');
    this.view?.webContents.reload();
  }

  public getState(): BrowserState {
    const wc = this.view?.webContents;
    return {
      url: wc ? wc.getURL() : '',
      canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
      canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
      isLoading: wc ? wc.isLoading() : false,
      blockedNotice: this.blockedNotice,
    };
  }

  private emitState(): void {
    this.onState(this.getState());
  }
}
