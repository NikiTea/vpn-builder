import { Menu, Tray, nativeImage } from 'electron';
import type { ProfileSummary } from '../shared/types';

export type TrayVisualState = 'connected' | 'reconnecting' | 'disconnected';

const TRAY_COLORS: Record<TrayVisualState, [number, number, number]> = {
  connected: [52, 211, 153], // #34d399 green
  reconnecting: [251, 191, 36], // #fbbf24 amber
  disconnected: [148, 163, 184], // #94a3b8 slate
};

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
 * Generates a 32-bit BGRA bitmap buffer with a crisp anti-aliased colored circle
 * for Electron `nativeImage.createFromBitmap(buffer, { width, height })`.
 */
export function createTrayIconBitmap(state: TrayVisualState, size = 16): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  const [r, g, b] = TRAY_COLORS[state];
  const center = (size - 1) / 2;
  const outerR = size * 0.44;
  const ringR = size * 0.36;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - center;
      const dy = y - center;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const offset = (y * size + x) * 4;

      if (dist > outerR + 0.75) {
        buf[offset] = 0;
        buf[offset + 1] = 0;
        buf[offset + 2] = 0;
        buf[offset + 3] = 0;
        continue;
      }

      const alphaFactor = Math.max(0, Math.min(1, outerR + 0.75 - dist));
      // Subtle dark outline so icon stays legible on both light and dark taskbars
      const isBorder = dist > ringR;
      const pr = isBorder ? Math.round(r * 0.32) : r;
      const pg = isBorder ? Math.round(g * 0.32) : g;
      const pb = isBorder ? Math.round(b * 0.32) : b;
      const alpha = Math.round(alphaFactor * 255);

      // BGRA premultiplied alpha for Electron createFromBitmap on Windows/Linux
      buf[offset] = Math.round((pb * alpha) / 255);
      buf[offset + 1] = Math.round((pg * alpha) / 255);
      buf[offset + 2] = Math.round((pr * alpha) / 255);
      buf[offset + 3] = alpha;
    }
  }
  return buf;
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
    const size = 16;
    const bitmap = createTrayIconBitmap(state, size);
    return nativeImage.createFromBitmap(bitmap, { width: size, height: size });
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
