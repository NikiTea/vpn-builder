import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';

const execFileAsync = promisify(execFile);

interface WinProxyBackup {
  proxyEnable: number;
  proxyServer: string;
  appliedServer?: string;
  autoConfigUrl?: string;
  proxyOverride?: string;
}

interface MacServiceBackup {
  service: string;
  webEnabled: boolean;
  webServer: string;
  webPort: string;
  secureEnabled: boolean;
  secureServer: string;
  securePort: string;
  socksEnabled: boolean;
  socksServer: string;
  socksPort: string;
  autoProxyEnabled?: boolean;
  autoProxyUrl?: string;
  autoDiscoveryEnabled?: boolean;
}

interface LinuxGnomeBackup {
  backend: 'gnome';
  mode: string;
  httpHost: string;
  httpPort: string;
  httpsHost: string;
  httpsPort: string;
  socksHost: string;
  socksPort: string;
}

interface LinuxKdeBackup {
  backend: 'kde';
  writeCmd: string;
  proxyType: string;
  httpProxy: string;
  httpsProxy: string;
  socksProxy: string;
}

type LinuxProxyBackup = LinuxGnomeBackup | LinuxKdeBackup;

interface PersistedProxyBackup {
  platform: NodeJS.Platform;
  winBackup?: WinProxyBackup;
  macBackups?: MacServiceBackup[];
  linuxBackup?: LinuxProxyBackup;
}

const WIN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const WIN_DEFAULT_PROXY_OVERRIDE = 'localhost;127.*;10.*;172.16.*;192.168.*;<local>';
const CMD_TIMEOUT_MS = 15_000;
const NOTIFY_TIMEOUT_MS = 10_000;

function getBackupMarkerPath(): string {
  return path.join(app.getPath('userData'), 'sysproxy-backup.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidWinBackup(value: unknown): value is WinProxyBackup {
  return (
    isRecord(value) &&
    typeof value.proxyEnable === 'number' &&
    Number.isFinite(value.proxyEnable) &&
    typeof value.proxyServer === 'string' &&
    (value.appliedServer === undefined || typeof value.appliedServer === 'string') &&
    (value.autoConfigUrl === undefined || typeof value.autoConfigUrl === 'string') &&
    (value.proxyOverride === undefined || typeof value.proxyOverride === 'string')
  );
}

function isValidMacBackups(value: unknown): value is MacServiceBackup[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.service === 'string' &&
        typeof item.webEnabled === 'boolean' &&
        typeof item.webServer === 'string' &&
        typeof item.webPort === 'string' &&
        typeof item.secureEnabled === 'boolean' &&
        typeof item.secureServer === 'string' &&
        typeof item.securePort === 'string' &&
        typeof item.socksEnabled === 'boolean' &&
        typeof item.socksServer === 'string' &&
        typeof item.socksPort === 'string'
    )
  );
}

function isValidLinuxBackup(value: unknown): value is LinuxProxyBackup {
  if (!isRecord(value)) return false;
  if (value.backend === 'gnome') {
    return (
      typeof value.mode === 'string' &&
      typeof value.httpHost === 'string' &&
      typeof value.httpPort === 'string' &&
      typeof value.httpsHost === 'string' &&
      typeof value.httpsPort === 'string' &&
      typeof value.socksHost === 'string' &&
      typeof value.socksPort === 'string'
    );
  }
  if (value.backend === 'kde') {
    return (
      (value.writeCmd === 'kwriteconfig5' || value.writeCmd === 'kwriteconfig6') &&
      typeof value.proxyType === 'string' &&
      typeof value.httpProxy === 'string' &&
      typeof value.httpsProxy === 'string' &&
      typeof value.socksProxy === 'string'
    );
  }
  return false;
}

function quarantineCorruptBackup(file: string): void {
  const corruptPath = path.join(
    path.dirname(file),
    `sysproxy-backup.corrupt.${Date.now()}.json`
  );
  try {
    fs.renameSync(file, corruptPath);
  } catch {
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // Best-effort cleanup so enable() is not permanently blocked.
    }
  }
}

export class SystemProxyManager {
  private winBackup: WinProxyBackup | null = null;
  private macBackups: MacServiceBackup[] | null = null;
  private linuxBackup: LinuxProxyBackup | null = null;
  private pending: Promise<void> = Promise.resolve();
  public enabled = false;

  // The VPN process can exit while the OS is still applying proxy settings.
  private enqueue(change: () => Promise<void>): Promise<void> {
    const result = this.pending.then(change);
    this.pending = result.catch(() => {});
    return result;
  }

  private hasBackup(): boolean {
    return this.winBackup !== null || this.macBackups !== null || this.linuxBackup !== null;
  }

  private forgetBackup(): void {
    this.winBackup = null;
    this.macBackups = null;
    this.linuxBackup = null;
  }

  private persistBackup(previous?: {
    winBackup: WinProxyBackup | null;
    macBackups: MacServiceBackup[] | null;
    linuxBackup: LinuxProxyBackup | null;
  }): void {
    const payload: PersistedProxyBackup = {
      platform: process.platform,
      winBackup: this.winBackup ?? undefined,
      macBackups: this.macBackups ?? undefined,
      linuxBackup: this.linuxBackup ?? undefined,
    };
    const file = getBackupMarkerPath();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch (error) {
      if (previous) {
        this.winBackup = previous.winBackup;
        this.macBackups = previous.macBackups;
        this.linuxBackup = previous.linuxBackup;
      } else {
        // No system settings have been changed yet.
        this.forgetBackup();
      }
      throw error;
    }
  }

  async recoverIfDirty(): Promise<boolean> {
    const file = getBackupMarkerPath();
    if (!fs.existsSync(file)) return false;
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      quarantineCorruptBackup(file);
      return false;
    }
    if (!isRecord(raw) || typeof raw.platform !== 'string') {
      quarantineCorruptBackup(file);
      return false;
    }
    const parsed = raw as unknown as PersistedProxyBackup;
    if (parsed.platform !== process.platform) return false;
    if (process.platform === 'win32' && isValidWinBackup(raw.winBackup)) {
      this.winBackup = raw.winBackup;
    } else if (process.platform === 'darwin' && isValidMacBackups(raw.macBackups)) {
      this.macBackups = raw.macBackups;
    } else if (process.platform === 'linux' && isValidLinuxBackup(raw.linuxBackup)) {
      this.linuxBackup = raw.linuxBackup;
    } else {
      quarantineCorruptBackup(file);
      return false;
    }
    await this.restore();
    return true;
  }

  enable(port: number): Promise<void> {
    return this.enqueue(() => this.apply(port));
  }

  disable(): Promise<void> {
    return this.enqueue(() => this.restore());
  }

  private async apply(port: number): Promise<void> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Недопустимый порт системного прокси.');
    }
    if (!this.enabled && fs.existsSync(getBackupMarkerPath())) await this.recoverIfDirty();
    try {
      if (process.platform === 'win32') {
        await this.enableWindows(port);
        this.enabled = true;
        return;
      }
      if (process.platform === 'darwin') {
        await this.enableMac(port);
        this.enabled = true;
        return;
      }
      if (process.platform === 'linux') {
        await this.enableLinux(port);
        this.enabled = true;
        return;
      }
      throw new Error(`Системный прокси не поддерживается на платформе ${process.platform}`);
    } catch (err) {
      await this.restore();
      throw err;
    }
  }

  private async restore(): Promise<void> {
    if (!this.hasBackup()) return;
    if (process.platform === 'win32') {
      await this.disableWindows();
    } else if (process.platform === 'darwin') {
      await this.disableMac();
    } else if (process.platform === 'linux') {
      await this.disableLinux();
    }
    // Keep both copies until the entire restore succeeds, including after a restart.
    const file = getBackupMarkerPath();
    try {
      fs.unlinkSync(file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    this.enabled = false;
    this.forgetBackup();
  }

  private async readWindowsProxy(): Promise<WinProxyBackup> {
    // Query the key once so an absent value is distinguishable from a failed read.
    const { stdout } = await execFileAsync('reg', ['query', WIN_REG_KEY], {
      windowsHide: true,
      timeout: CMD_TIMEOUT_MS,
    });
    const enabled = stdout.match(/^\s*ProxyEnable[ \t]+REG_DWORD[ \t]+(\S+)/im);
    const server = stdout.match(/^\s*ProxyServer[ \t]+REG_SZ[ \t]*(.*)$/im);
    const autoConfig = stdout.match(/^\s*AutoConfigURL[ \t]+REG_(?:EXPAND_)?SZ[ \t]*(.*)$/im);
    const override = stdout.match(/^\s*ProxyOverride[ \t]+REG_SZ[ \t]*(.*)$/im);
    const parsed = enabled ? Number(enabled[1]) : 0;
    return {
      proxyEnable: Number.isFinite(parsed) ? parsed : 0,
      proxyServer: server?.[1]?.trim() ?? '',
      autoConfigUrl: autoConfig?.[1]?.trim() ?? '',
      proxyOverride: override?.[1]?.trim() ?? '',
    };
  }

  async isWindowsProxyApplied(port: number): Promise<boolean> {
    const config = await this.readWindowsProxy();
    return config.proxyEnable === 1 && config.proxyServer === `127.0.0.1:${port}` && !config.autoConfigUrl;
  }

  private async enableWindows(port: number): Promise<void> {
    const appliedServer = `127.0.0.1:${port}`;
    if (!this.winBackup) {
      this.winBackup = { ...(await this.readWindowsProxy()), appliedServer };
      this.persistBackup();
    } else if (this.winBackup.appliedServer !== appliedServer) {
      const previous = {
        winBackup: this.winBackup,
        macBackups: this.macBackups,
        linuxBackup: this.linuxBackup,
      };
      this.winBackup = { ...this.winBackup, appliedServer };
      this.persistBackup(previous);
    }
    if (this.winBackup.autoConfigUrl) {
      await execFileAsync('reg', ['delete', WIN_REG_KEY, '/v', 'AutoConfigURL', '/f'], {
        windowsHide: true,
        timeout: CMD_TIMEOUT_MS,
      });
    }
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', WIN_DEFAULT_PROXY_OVERRIDE, '/f'],
      { windowsHide: true, timeout: CMD_TIMEOUT_MS }
    );
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', appliedServer, '/f'],
      { windowsHide: true, timeout: CMD_TIMEOUT_MS }
    );
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f'],
      { windowsHide: true, timeout: CMD_TIMEOUT_MS }
    );
    // Notify WinINET about settings change so browsers pick it up immediately
    await this.refreshWinInet();
  }

  private async disableWindows(): Promise<void> {
    const backup = this.winBackup;
    if (!backup) return;
    if (backup.appliedServer) {
      const current = await this.readWindowsProxy().catch(() => null);
      // If a third-party app replaced our proxy with another server while VPN Builder ran,
      // do not clobber that app's active proxy settings.
      if (
        current &&
        current.proxyServer &&
        current.proxyServer !== backup.appliedServer &&
        current.proxyServer !== backup.proxyServer
      ) {
        return;
      }
    }
    const targetEnable = backup.proxyEnable ? '1' : '0';
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', targetEnable, '/f'],
      { windowsHide: true, timeout: CMD_TIMEOUT_MS }
    );
    if (backup.proxyServer) {
      await execFileAsync(
        'reg',
        ['add', WIN_REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', backup.proxyServer, '/f'],
        { windowsHide: true, timeout: CMD_TIMEOUT_MS }
      );
    } else if ((await this.readWindowsProxy()).proxyServer) {
      await execFileAsync('reg', ['delete', WIN_REG_KEY, '/v', 'ProxyServer', '/f'], {
        windowsHide: true,
        timeout: CMD_TIMEOUT_MS,
      });
    }
    if (backup.proxyOverride) {
      await execFileAsync(
        'reg',
        ['add', WIN_REG_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', backup.proxyOverride, '/f'],
        { windowsHide: true, timeout: CMD_TIMEOUT_MS }
      );
    } else {
      await execFileAsync('reg', ['delete', WIN_REG_KEY, '/v', 'ProxyOverride', '/f'], {
        windowsHide: true,
        timeout: CMD_TIMEOUT_MS,
      }).catch(() => {});
    }
    if (backup.autoConfigUrl) {
      await execFileAsync(
        'reg',
        ['add', WIN_REG_KEY, '/v', 'AutoConfigURL', '/t', 'REG_SZ', '/d', backup.autoConfigUrl, '/f'],
        { windowsHide: true, timeout: CMD_TIMEOUT_MS }
      );
    }
    await this.refreshWinInet();
  }

  private async refreshWinInet(): Promise<void> {
    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinInet {
  [DllImport("wininet.dll", SetLastError = true)]
  public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
}
"@
[WinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
[WinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
`;
    try {
      await execFileAsync('powershell', ['-NoProfile', '-Command', ps], {
        windowsHide: true,
        timeout: NOTIFY_TIMEOUT_MS,
      });
    } catch {
      // Non-fatal
    }
  }

  private async listMacServices(): Promise<string[]> {
    const { stdout } = await execFileAsync('networksetup', ['-listallnetworkservices'], {
      timeout: CMD_TIMEOUT_MS,
    });
    return stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('An asterisk') && !s.startsWith('*'));
  }

  private async parseMacProxyInfo(flag: string, service: string) {
    const { stdout } = await execFileAsync('networksetup', [flag, service], {
      timeout: CMD_TIMEOUT_MS,
    });
    const getField = (key: string) => {
      const m = stdout.match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'mi'));
      return m ? m[1].trim() : '';
    };
    return {
      enabled: getField('Enabled').toLowerCase() === 'yes',
      server: getField('Server'),
      port: getField('Port'),
    };
  }

  private async parseMacAutoProxy(service: string): Promise<{
    autoProxyEnabled: boolean;
    autoProxyUrl: string;
    autoDiscoveryEnabled: boolean;
  }> {
    let autoProxyEnabled = false;
    let autoProxyUrl = '';
    let autoDiscoveryEnabled = false;
    try {
      const { stdout } = await execFileAsync('networksetup', ['-getautoproxyurl', service], {
        timeout: CMD_TIMEOUT_MS,
      });
      const urlMatch = stdout.match(/^URL:[ \t]*(.*)$/mi);
      const enMatch = stdout.match(/^Enabled:[ \t]*(.*)$/mi);
      autoProxyUrl = urlMatch ? urlMatch[1].trim() : '';
      if (autoProxyUrl.toLowerCase() === '(null)') autoProxyUrl = '';
      autoProxyEnabled = (enMatch ? enMatch[1].trim().toLowerCase() : '') === 'yes';
    } catch {
      // ignore unsupported/mocked flag
    }
    try {
      const { stdout } = await execFileAsync('networksetup', ['-getproxyautodiscovery', service], {
        timeout: CMD_TIMEOUT_MS,
      });
      autoDiscoveryEnabled = /:\s*on\b/i.test(stdout);
    } catch {
      // ignore unsupported/mocked flag
    }
    return { autoProxyEnabled, autoProxyUrl, autoDiscoveryEnabled };
  }

  private async enableMac(port: number): Promise<void> {
    const services = await this.listMacServices();
    if (!services.length) throw new Error('Нет доступных сетевых служб macOS.');
    if (!this.macBackups) {
      const backups: MacServiceBackup[] = [];
      for (const service of services) {
        try {
          const web = await this.parseMacProxyInfo('-getwebproxy', service);
          const sec = await this.parseMacProxyInfo('-getsecurewebproxy', service);
          const socks = await this.parseMacProxyInfo('-getsocksfirewallproxy', service);
          const auto = await this.parseMacAutoProxy(service);
          backups.push({
            service,
            webEnabled: web.enabled,
            webServer: web.server,
            webPort: web.port,
            secureEnabled: sec.enabled,
            secureServer: sec.server,
            securePort: sec.port,
            socksEnabled: socks.enabled,
            socksServer: socks.server,
            socksPort: socks.port,
            autoProxyEnabled: auto.autoProxyEnabled,
            autoProxyUrl: auto.autoProxyUrl,
            autoDiscoveryEnabled: auto.autoDiscoveryEnabled,
          });
        } catch {
          // Skip transient/virtual services that cannot be queried
        }
      }
      if (!backups.length) {
        throw new Error('Не удалось прочитать настройки ни одной сетевой службы macOS.');
      }
      this.macBackups = backups;
      this.persistBackup();
    }
    const p = String(port);
    let appliedCount = 0;
    let lastError: unknown = null;
    for (const backup of this.macBackups) {
      const service = backup.service;
      try {
        if (backup.autoProxyEnabled) {
          await execFileAsync('networksetup', ['-setautoproxystate', service, 'off'], {
            timeout: CMD_TIMEOUT_MS,
          }).catch(() => {});
        }
        if (backup.autoDiscoveryEnabled) {
          await execFileAsync('networksetup', ['-setproxyautodiscovery', service, 'off'], {
            timeout: CMD_TIMEOUT_MS,
          }).catch(() => {});
        }
        for (const kind of ['webproxy', 'securewebproxy', 'socksfirewallproxy']) {
          await execFileAsync('networksetup', ['-set' + kind, service, '127.0.0.1', p], {
            timeout: CMD_TIMEOUT_MS,
          });
          const actual = await this.parseMacProxyInfo('-get' + kind, service);
          if (!actual.enabled || actual.server !== '127.0.0.1' || actual.port !== p) {
            throw new Error(`macOS не применила настройки прокси для службы «${service}» (${kind}).`);
          }
        }
        appliedCount += 1;
      } catch (err) {
        lastError = err;
      }
    }
    if (appliedCount === 0) {
      throw lastError instanceof Error
        ? lastError
        : new Error('macOS не применила настройки прокси ни для одной сетевой службы.');
    }
  }

  private async disableMac(): Promise<void> {
    const errors: unknown[] = [];
    const currentServices = await this.listMacServices().catch(() => null);
    const activeSet = currentServices ? new Set(currentServices) : null;
    const restore = async (...args: string[]) => {
      try {
        await execFileAsync('networksetup', args, { timeout: CMD_TIMEOUT_MS });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (/not a recognized network service/i.test(msg)) return;
        errors.push(error);
      }
    };
    for (const b of this.macBackups ?? []) {
      if (activeSet && !activeSet.has(b.service)) {
        // Service was unplugged/removed while VPN was running; skip safely
        continue;
      }
      const settings = [
        ['webproxy', b.webServer, b.webPort, b.webEnabled],
        ['securewebproxy', b.secureServer, b.securePort, b.secureEnabled],
        ['socksfirewallproxy', b.socksServer, b.socksPort, b.socksEnabled],
      ] as const;
      for (const [kind, server, port, enabled] of settings) {
        if (server && port && port !== '0') await restore('-set' + kind, b.service, server, port);
        await restore('-set' + kind + 'state', b.service, enabled ? 'on' : 'off');
      }
      if (b.autoProxyEnabled) {
        if (b.autoProxyUrl) await restore('-setautoproxyurl', b.service, b.autoProxyUrl);
        await restore('-setautoproxystate', b.service, 'on');
      }
      if (b.autoDiscoveryEnabled) {
        await restore('-setproxyautodiscovery', b.service, 'on');
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Не удалось восстановить все настройки прокси macOS.');
  }

  private async hasCommand(cmd: string): Promise<boolean> {
    try {
      await execFileAsync('which', [cmd], { timeout: CMD_TIMEOUT_MS });
      return true;
    } catch {
      return false;
    }
  }

  private async gsettingsGet(schema: string, key: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync('gsettings', ['get', schema, key], {
        timeout: CMD_TIMEOUT_MS,
      });
      return stdout.trim();
    } catch {
      return '';
    }
  }

  private async enableLinux(port: number): Promise<void> {
    const desktop = `${process.env.XDG_CURRENT_DESKTOP || ''} ${process.env.DESKTOP_SESSION || ''}`.toLowerCase();
    const isKde = desktop.includes('kde') || desktop.includes('plasma');

    const kdeWrite = (await this.hasCommand('kwriteconfig6'))
      ? 'kwriteconfig6'
      : (await this.hasCommand('kwriteconfig5'))
        ? 'kwriteconfig5'
        : null;
    const kdeRead = kdeWrite === 'kwriteconfig6' ? 'kreadconfig6' : 'kreadconfig5';
    const hasGsettings = await this.hasCommand('gsettings');

    if (isKde && kdeWrite) {
      await this.enableLinuxKde(port, kdeWrite, kdeRead);
      return;
    }
    if (hasGsettings) {
      await this.enableLinuxGnome(port);
      return;
    }
    if (kdeWrite) {
      await this.enableLinuxKde(port, kdeWrite, kdeRead);
      return;
    }
    throw new Error(
      'Не найдены gsettings (GNOME/Cinnamon/MATE) или kwriteconfig5/6 (KDE). Используйте ссылку подписки в Hiddify / v2rayN / Nekoray.'
    );
  }

  private async enableLinuxGnome(port: number): Promise<void> {
    if (!this.linuxBackup) {
      this.linuxBackup = {
        backend: 'gnome',
        mode: (await this.gsettingsGet('org.gnome.system.proxy', 'mode')) || "'none'",
        httpHost: (await this.gsettingsGet('org.gnome.system.proxy.http', 'host')) || "''",
        httpPort: (await this.gsettingsGet('org.gnome.system.proxy.http', 'port')) || '0',
        httpsHost: (await this.gsettingsGet('org.gnome.system.proxy.https', 'host')) || "''",
        httpsPort: (await this.gsettingsGet('org.gnome.system.proxy.https', 'port')) || '0',
        socksHost: (await this.gsettingsGet('org.gnome.system.proxy.socks', 'host')) || "''",
        socksPort: (await this.gsettingsGet('org.gnome.system.proxy.socks', 'port')) || '0',
      };
      this.persistBackup();
    }
    const p = String(port);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy', 'mode', 'manual'], {
      timeout: CMD_TIMEOUT_MS,
    });
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'host', '127.0.0.1'], {
      timeout: CMD_TIMEOUT_MS,
    });
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'port', p], {
      timeout: CMD_TIMEOUT_MS,
    });
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'host', '127.0.0.1'], {
      timeout: CMD_TIMEOUT_MS,
    });
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'port', p], {
      timeout: CMD_TIMEOUT_MS,
    });
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.socks', 'host', '127.0.0.1'], {
      timeout: CMD_TIMEOUT_MS,
    });
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.socks', 'port', p], {
      timeout: CMD_TIMEOUT_MS,
    });
  }

  private async enableLinuxKde(port: number, writeCmd: string, readCmd: string): Promise<void> {
    const readKey = async (key: string): Promise<string> => {
      try {
        const { stdout } = await execFileAsync(
          readCmd,
          ['--file', 'kioslaverc', '--group', 'Proxy Settings', '--key', key],
          { timeout: CMD_TIMEOUT_MS }
        );
        return stdout.trim();
      } catch {
        return '';
      }
    };
    if (!this.linuxBackup) {
      this.linuxBackup = {
        backend: 'kde',
        writeCmd,
        proxyType: (await readKey('ProxyType')) || '0',
        httpProxy: await readKey('httpProxy'),
        httpsProxy: await readKey('httpsProxy'),
        socksProxy: await readKey('socksProxy'),
      };
      this.persistBackup();
    }
    const setKey = (key: string, val: string) =>
      execFileAsync(
        writeCmd,
        ['--file', 'kioslaverc', '--group', 'Proxy Settings', '--key', key, val],
        { timeout: CMD_TIMEOUT_MS }
      );
    await setKey('ProxyType', '1');
    await setKey('httpProxy', `http://127.0.0.1 ${port}`);
    await setKey('httpsProxy', `http://127.0.0.1 ${port}`);
    await setKey('socksProxy', `socks://127.0.0.1 ${port}`);
    const kdeSignal =
      writeCmd === 'kwriteconfig6'
        ? 'org.kde.KIO.Scheduler.reparseConfiguration'
        : 'org.kde.KIO.Scheduler.reparseSlaveConfiguration';
    await execFileAsync(
      'dbus-send',
      [
        '--type=signal',
        '/KIO/Scheduler',
        kdeSignal,
        'string:',
      ],
      { timeout: NOTIFY_TIMEOUT_MS }
    ).catch(() => {});
  }

  private async disableLinux(): Promise<void> {
    const backup = this.linuxBackup;
    if (!backup) return;

    if (backup.backend === 'gnome') {
      const stripQuotes = (v: string) => v.replace(/^'|'$/g, '');
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy', 'mode', stripQuotes(backup.mode) || 'none'],
        { timeout: CMD_TIMEOUT_MS }
      );
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy.http', 'host', stripQuotes(backup.httpHost)],
        { timeout: CMD_TIMEOUT_MS }
      );
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy.http', 'port', backup.httpPort || '0'],
        { timeout: CMD_TIMEOUT_MS }
      );
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy.https', 'host', stripQuotes(backup.httpsHost)],
        { timeout: CMD_TIMEOUT_MS }
      );
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy.https', 'port', backup.httpsPort || '0'],
        { timeout: CMD_TIMEOUT_MS }
      );
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy.socks', 'host', stripQuotes(backup.socksHost)],
        { timeout: CMD_TIMEOUT_MS }
      );
      await execFileAsync(
        'gsettings',
        ['set', 'org.gnome.system.proxy.socks', 'port', backup.socksPort || '0'],
        { timeout: CMD_TIMEOUT_MS }
      );
      return;
    }

    const setKey = (key: string, val: string) =>
      execFileAsync(
        backup.writeCmd,
        ['--file', 'kioslaverc', '--group', 'Proxy Settings', '--key', key, val],
        { timeout: CMD_TIMEOUT_MS }
      );
    await setKey('ProxyType', backup.proxyType || '0');
    await setKey('httpProxy', backup.httpProxy);
    await setKey('httpsProxy', backup.httpsProxy);
    await setKey('socksProxy', backup.socksProxy);
    const kdeSignal =
      backup.writeCmd === 'kwriteconfig6'
        ? 'org.kde.KIO.Scheduler.reparseConfiguration'
        : 'org.kde.KIO.Scheduler.reparseSlaveConfiguration';
    await execFileAsync(
      'dbus-send',
      [
        '--type=signal',
        '/KIO/Scheduler',
        kdeSignal,
        'string:',
      ],
      { timeout: NOTIFY_TIMEOUT_MS }
    ).catch(() => {});
  }
}
