import { Menu, Tray, nativeImage } from 'electron';
import type { ProfileSummary } from '../shared/types';
import { renderAppIconPixels } from './appIcon';

export type TrayVisualState = 'connected' | 'reconnecting' | 'disconnected';

const TRAY_TOOLTIPS: Record<'ru' | 'en', Record<TrayVisualState, string>> = {
  ru: {
    connected: 'VPN Builder — Подключено',
    reconnecting: 'VPN Builder — Переподключение…',
    disconnected: 'VPN Builder — Выключено',
  },
  en: {
    connected: 'VPN Builder — Connected',
    reconnecting: 'VPN Builder — Reconnecting…',
    disconnected: 'VPN Builder — Disconnected',
  },
};

/**
 * Generates a 32-bit premultiplied BGRA bitmap of the VPN Builder app icon
 * with a Hiddify-style top-right status indicator dot when connected/reconnecting.
 */
export function createTrayIconBitmap(state: TrayVisualState, size = 16): Buffer {
  return renderAppIconPixels(size, {
    status: state,
    format: 'bgra-premultiplied',
    showDisconnectedDot: false,
  });
}

const windowIconCache = new Map<TrayVisualState, Electron.NativeImage>();
const trayIconCache = new Map<TrayVisualState, Electron.NativeImage>();

export function createWindowIcon(state: TrayVisualState): Electron.NativeImage | undefined {
  const cached = windowIconCache.get(state);
  if (cached) return cached;
  if (typeof nativeImage?.createFromBitmap !== 'function') return undefined;
  const size = 64;
  const bitmap = renderAppIconPixels(size, {
    status: state,
    format: 'bgra-premultiplied',
    showDisconnectedDot: false,
  });
  const img = nativeImage.createFromBitmap(bitmap, { width: size, height: size });
  windowIconCache.set(state, img);
  return img;
}

export interface TrayCallbacks {
  onShow: () => void;
  onToggleVpn: () => void;
  onSelectProfile: (id: string) => void;
  onQuit: () => void;
}

export interface TrayStateSnapshot {
  visualState: TrayVisualState;
  vpnActive: boolean;
  vpnReady: boolean;
  profiles: ProfileSummary[];
  activeProfileId: string;
  locale?: 'ru' | 'en';
  tooltipDetail?: string;
}

export class TrayController {
  private tray: Tray | null = null;
  private lastVisualState: TrayVisualState | null = null;
  private lastLocale: 'ru' | 'en' = 'ru';
  private lastTooltip = '';
  private readonly callbacks: TrayCallbacks;

  constructor(callbacks: TrayCallbacks) {
    this.callbacks = callbacks;
  }

  private buildImage(state: TrayVisualState): Electron.NativeImage {
    const cached = trayIconCache.get(state);
    if (cached) return cached;
    const size = 32;
    const bitmap = createTrayIconBitmap(state, size);
    const img = nativeImage.createFromBitmap(bitmap, { width: size, height: size, scaleFactor: 2 });
    trayIconCache.set(state, img);
    return img;
  }

  private buildTooltip(snapshot: Pick<TrayStateSnapshot, 'visualState' | 'locale' | 'tooltipDetail'>): string {
    const loc = snapshot.locale === 'en' ? 'en' : 'ru';
    const base = TRAY_TOOLTIPS[loc][snapshot.visualState];
    return snapshot.tooltipDetail ? `${base}\n${snapshot.tooltipDetail}` : base;
  }

  init(snapshot: TrayStateSnapshot): void {
    if (this.tray) {
      this.update(snapshot);
      return;
    }
    this.lastVisualState = snapshot.visualState;
    this.lastLocale = snapshot.locale === 'en' ? 'en' : 'ru';
    this.lastTooltip = this.buildTooltip(snapshot);
    this.tray = new Tray(this.buildImage(snapshot.visualState));
    this.tray.setToolTip(this.lastTooltip);
    this.tray.on('click', () => this.callbacks.onShow());
    this.tray.on('double-click', () => this.callbacks.onShow());
    this.tray.on('balloon-click', () => this.callbacks.onShow());
    this.update(snapshot);
  }

  setTooltipDetail(tooltipDetail?: string): void {
    if (!this.tray || !this.lastVisualState) return;
    const nextTooltip = this.buildTooltip({
      visualState: this.lastVisualState,
      locale: this.lastLocale,
      tooltipDetail,
    });
    if (this.lastTooltip !== nextTooltip) {
      this.lastTooltip = nextTooltip;
      this.tray.setToolTip(nextTooltip);
    }
  }

  update(snapshot: TrayStateSnapshot): void {
    if (!this.tray) return;
    const loc = snapshot.locale === 'en' ? 'en' : 'ru';
    this.lastLocale = loc;
    const nextTooltip = this.buildTooltip(snapshot);
    if (this.lastVisualState !== snapshot.visualState) {
      this.lastVisualState = snapshot.visualState;
      this.tray.setImage(this.buildImage(snapshot.visualState));
    }
    if (this.lastTooltip !== nextTooltip) {
      this.lastTooltip = nextTooltip;
      this.tray.setToolTip(nextTooltip);
    }

    const profileItems: Electron.MenuItemConstructorOptions[] =
      snapshot.profiles.length > 0
        ? snapshot.profiles.map((p) => ({
            label: p.label || p.projectName || p.id,
            type: 'radio' as const,
            checked: p.id === snapshot.activeProfileId,
            click: () => {
              if (p.id !== snapshot.activeProfileId) {
                this.callbacks.onSelectProfile(p.id);
              }
            },
          }))
        : [{ label: loc === 'en' ? 'No profiles' : 'Нет профилей', enabled: false }];

    const menuItems: Electron.MenuItemConstructorOptions[] = [
      {
        label: loc === 'en' ? 'Show VPN Builder' : 'Показать VPN Builder',
        click: () => this.callbacks.onShow(),
      },
      {
        label: snapshot.vpnActive
          ? loc === 'en' ? 'Disconnect VPN' : 'Отключить VPN'
          : loc === 'en' ? 'Connect VPN' : 'Подключить VPN',
        enabled: snapshot.vpnActive || snapshot.vpnReady,
        click: () => this.callbacks.onToggleVpn(),
      },
    ];
    if (snapshot.tooltipDetail) {
      menuItems.push({ label: snapshot.tooltipDetail, enabled: false });
    }
    menuItems.push(
      { type: 'separator' },
      {
        label: loc === 'en' ? 'Profiles' : 'Профили',
        submenu: profileItems,
      },
      { type: 'separator' },
      {
        label: loc === 'en' ? 'Quit' : 'Выход',
        click: () => this.callbacks.onQuit(),
      }
    );

    const menu = Menu.buildFromTemplate(menuItems);
    this.tray.setContextMenu(menu);
  }

  displayBalloon(title: string, content: string, iconType: 'info' | 'warning' | 'error' = 'warning'): void {
    if (!this.tray || typeof this.tray.displayBalloon !== 'function') return;
    try {
      this.tray.displayBalloon({ title, content, iconType });
    } catch {
      // Non-fatal on platforms without tray balloon support
    }
  }

  destroy(): void {
    if (this.tray) {
      try {
        this.tray.destroy();
      } catch {
        // Ignore teardown errors
      }
      this.tray = null;
      this.lastVisualState = null;
    }
  }
}
