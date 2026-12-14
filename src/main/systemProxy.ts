import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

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

const WIN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

export class SystemProxyManager {
  private winBackup: WinProxyBackup | null = null;
  private macBackups: MacServiceBackup[] | null = null;
  public enabled = false;

  async enable(port: number): Promise<void> {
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
    throw new Error(`Системный прокси не поддерживается на платформе ${process.platform}`);
  }

  async disable(): Promise<void> {
    if (!this.enabled) return;
    if (process.platform === 'win32') {
      await this.disableWindows();
    } else if (process.platform === 'darwin') {
      await this.disableMac();
    }
    this.enabled = false;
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
      await execFileAsync('networksetup', [
        '-setwebproxystate',
        b.service,
        b.webEnabled ? 'on' : 'off',
      ]).catch(() => {});
      await execFileAsync('networksetup', [
        '-setsecurewebproxystate',
        b.service,
        b.secureEnabled ? 'on' : 'off',
      ]).catch(() => {});
      await execFileAsync('networksetup', [
        '-setsocksfirewallproxystate',
        b.service,
        b.socksEnabled ? 'on' : 'off',
      ]).catch(() => {});
    }
  }
}
