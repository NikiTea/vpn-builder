import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';

const execFileAsync = promisify(execFile);

interface WinProxyBackup {
  proxyEnable: number;
  proxyServer: string;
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

function getBackupMarkerPath(): string {
  return path.join(app.getPath('userData'), 'sysproxy-backup.json');
}

export class SystemProxyManager {
  private winBackup: WinProxyBackup | null = null;
  private macBackups: MacServiceBackup[] | null = null;
  private linuxBackup: LinuxProxyBackup | null = null;
  public enabled = false;

  private hasBackup(): boolean {
    return this.winBackup !== null || this.macBackups !== null || this.linuxBackup !== null;
  }

  private persistBackup(): void {
    try {
      const payload: PersistedProxyBackup = {
        platform: process.platform,
        ...(this.winBackup ? { winBackup: this.winBackup } : {}),
        ...(this.macBackups ? { macBackups: this.macBackups } : {}),
        ...(this.linuxBackup ? { linuxBackup: this.linuxBackup } : {}),
      };
      const filePath = getBackupMarkerPath();
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  private clearPersistedBackup(): void {
    try {
      const filePath = getBackupMarkerPath();
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Non-fatal
    }
  }

  async recoverIfDirty(): Promise<boolean> {
    const filePath = getBackupMarkerPath();
    if (!fs.existsSync(filePath)) return false;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedProxyBackup;
      if (parsed.platform !== process.platform) {
        this.clearPersistedBackup();
        return false;
      }
      if (parsed.winBackup) this.winBackup = parsed.winBackup;
      if (parsed.macBackups) this.macBackups = parsed.macBackups;
      if (parsed.linuxBackup) this.linuxBackup = parsed.linuxBackup;
      if (this.hasBackup()) {
        this.enabled = true;
        await this.disable();
        return true;
      }
      this.clearPersistedBackup();
      return false;
    } catch {
      this.clearPersistedBackup();
      return false;
    }
  }

  async enable(port: number): Promise<void> {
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
      await this.disable().catch(() => {});
      throw err;
    }
  }

  async disable(): Promise<void> {
    if (!this.enabled && !this.hasBackup()) return;
    try {
      if (process.platform === 'win32') {
        await this.disableWindows();
      } else if (process.platform === 'darwin') {
        await this.disableMac();
      } else if (process.platform === 'linux') {
        await this.disableLinux();
      }
    } finally {
      this.enabled = false;
      this.clearPersistedBackup();
    }
  }

  private async queryWinRegValue(name: string): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync('reg', ['query', WIN_REG_KEY, '/v', name], {
        windowsHide: true,
      });
      const line = stdout
        .split(/\r?\n/)
        .find((l) => l.includes(name));
      if (!line) return null;
      const parts = line.trim().split(/\s{2,}/);
      return parts.length >= 3 ? parts.slice(2).join(' ') : null;
    } catch {
      return null;
    }
  }

  private async enableWindows(port: number): Promise<void> {
    if (!this.winBackup) {
      const prevEnableRaw = await this.queryWinRegValue('ProxyEnable');
      const prevServerRaw = await this.queryWinRegValue('ProxyServer');
      this.winBackup = {
        proxyEnable: prevEnableRaw ? parseInt(prevEnableRaw, 16) || 0 : 0,
        proxyServer: prevServerRaw || '',
      };
      this.persistBackup();
    }
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', `127.0.0.1:${port}`, '/f'],
      { windowsHide: true }
    );
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f'],
      { windowsHide: true }
    );
    // Notify WinINET about settings change so browsers pick it up immediately
    await this.refreshWinInet();
  }

  private async disableWindows(): Promise<void> {
    const backup = this.winBackup;
    this.winBackup = null;
    const targetEnable = backup ? String(backup.proxyEnable) : '0';
    await execFileAsync(
      'reg',
      ['add', WIN_REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', targetEnable, '/f'],
      { windowsHide: true }
    );
    if (backup && backup.proxyServer) {
      await execFileAsync(
        'reg',
        ['add', WIN_REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', backup.proxyServer, '/f'],
        { windowsHide: true }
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
      await execFileAsync('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true });
    } catch {
      // Non-fatal
    }
  }

  private async listMacServices(): Promise<string[]> {
    const { stdout } = await execFileAsync('networksetup', ['-listallnetworkservices']);
    return stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('An asterisk') && !s.startsWith('*'));
  }

  private async parseMacProxyInfo(flag: string, service: string) {
    const { stdout } = await execFileAsync('networksetup', [flag, service]);
    const getField = (key: string) => {
      const m = stdout.match(new RegExp(`^${key}:\\s*(.*)$`, 'mi'));
      return m ? m[1].trim() : '';
    };
    return {
      enabled: getField('Enabled').toLowerCase() === 'yes',
      server: getField('Server'),
      port: getField('Port'),
    };
  }

  private async enableMac(port: number): Promise<void> {
    const services = await this.listMacServices();
    if (!this.macBackups) {
      this.macBackups = [];
      for (const service of services) {
        const web = await this.parseMacProxyInfo('-getwebproxy', service);
        const sec = await this.parseMacProxyInfo('-getsecurewebproxy', service);
        const socks = await this.parseMacProxyInfo('-getsocksfirewallproxy', service);
        this.macBackups.push({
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
        });
      }
      this.persistBackup();
    }
    const p = String(port);
    for (const service of services) {
      await execFileAsync('networksetup', ['-setwebproxy', service, '127.0.0.1', p]).catch(() => {});
      await execFileAsync('networksetup', ['-setsecurewebproxy', service, '127.0.0.1', p]).catch(() => {});
      await execFileAsync('networksetup', ['-setsocksfirewallproxy', service, '127.0.0.1', p]).catch(() => {});
    }
  }

  private async disableMac(): Promise<void> {
    const backups = this.macBackups;
    this.macBackups = null;
    if (!backups) return;
    for (const b of backups) {
      if (b.webServer && b.webPort && b.webPort !== '0') {
        await execFileAsync('networksetup', ['-setwebproxy', b.service, b.webServer, b.webPort]).catch(() => {});
      }
      await execFileAsync('networksetup', [
        '-setwebproxystate',
        b.service,
        b.webEnabled ? 'on' : 'off',
      ]).catch(() => {});

      if (b.secureServer && b.securePort && b.securePort !== '0') {
        await execFileAsync('networksetup', ['-setsecurewebproxy', b.service, b.secureServer, b.securePort]).catch(() => {});
      }
      await execFileAsync('networksetup', [
        '-setsecurewebproxystate',
        b.service,
        b.secureEnabled ? 'on' : 'off',
      ]).catch(() => {});

      if (b.socksServer && b.socksPort && b.socksPort !== '0') {
        await execFileAsync('networksetup', ['-setsocksfirewallproxy', b.service, b.socksServer, b.socksPort]).catch(() => {});
      }
      await execFileAsync('networksetup', [
        '-setsocksfirewallproxystate',
        b.service,
        b.socksEnabled ? 'on' : 'off',
      ]).catch(() => {});
    }
  }

  private async hasCommand(cmd: string): Promise<boolean> {
    try {
      await execFileAsync('which', [cmd]);
      return true;
    } catch {
      return false;
    }
  }

  private async gsettingsGet(schema: string, key: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync('gsettings', ['get', schema, key]);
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
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy', 'mode', 'manual']);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'host', '127.0.0.1']);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'port', p]);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'host', '127.0.0.1']);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'port', p]);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.socks', 'host', '127.0.0.1']);
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.socks', 'port', p]);
  }

  private async enableLinuxKde(port: number, writeCmd: string, readCmd: string): Promise<void> {
    const readKey = async (key: string): Promise<string> => {
      try {
        const { stdout } = await execFileAsync(readCmd, [
          '--file',
          'kioslaverc',
          '--group',
          'Proxy Settings',
          '--key',
          key,
        ]);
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
      execFileAsync(writeCmd, ['--file', 'kioslaverc', '--group', 'Proxy Settings', '--key', key, val]);
    await setKey('ProxyType', '1');
    await setKey('httpProxy', `http://127.0.0.1 ${port}`);
    await setKey('httpsProxy', `http://127.0.0.1 ${port}`);
    await setKey('socksProxy', `socks://127.0.0.1 ${port}`);
    await execFileAsync('dbus-send', [
      '--type=signal',
      '/KIO/Scheduler',
      'org.kde.KIO.Scheduler.reparseSlaveConfiguration',
      'string:',
    ]).catch(() => {});
  }

  private async disableLinux(): Promise<void> {
    const backup = this.linuxBackup;
    this.linuxBackup = null;
    if (!backup) return;

    if (backup.backend === 'gnome') {
      const stripQuotes = (v: string) => v.replace(/^'|'$/g, '');
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy', 'mode', stripQuotes(backup.mode) || 'none']).catch(() => {});
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'host', stripQuotes(backup.httpHost)]).catch(() => {});
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'port', backup.httpPort || '0']).catch(() => {});
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'host', stripQuotes(backup.httpsHost)]).catch(() => {});
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'port', backup.httpsPort || '0']).catch(() => {});
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.socks', 'host', stripQuotes(backup.socksHost)]).catch(() => {});
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.socks', 'port', backup.socksPort || '0']).catch(() => {});
      return;
    }

    const setKey = (key: string, val: string) =>
      execFileAsync(backup.writeCmd, ['--file', 'kioslaverc', '--group', 'Proxy Settings', '--key', key, val]).catch(() => {});
    await setKey('ProxyType', backup.proxyType || '0');
    await setKey('httpProxy', backup.httpProxy);
    await setKey('httpsProxy', backup.httpsProxy);
    await setKey('socksProxy', backup.socksProxy);
    await execFileAsync('dbus-send', [
      '--type=signal',
      '/KIO/Scheduler',
      'org.kde.KIO.Scheduler.reparseSlaveConfiguration',
      'string:',
    ]).catch(() => {});
  }
}
