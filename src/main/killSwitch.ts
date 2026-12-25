import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FirewallCommand {
  bin: string;
  args: string[];
  stdin?: string;
}

const WIN_RULE_PREFIX = 'VPNBuilderKillSwitch_';
const MAC_PF_ANCHOR = 'com.vpnbuilder.killswitch';
const LINUX_NFT_TABLE = 'vpnbuilder_ks';

export function sanitizeAllowIps(ips: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ips) {
    if (typeof raw !== 'string') continue;
    const bare = raw.trim().replace(/^\[|\]$/g, '');
    const kind = net.isIP(bare);
    if ((kind === 4 || kind === 6) && !seen.has(bare)) {
      seen.add(bare);
      out.push(bare);
    }
  }
  return out;
}

export function buildKillSwitchCommands(
  platform: NodeJS.Platform,
  action: 'enable' | 'disable',
  allowIps: string[] = []
): FirewallCommand[] {
  const safeIps = sanitizeAllowIps(allowIps);

  if (platform === 'win32') {
    const deleteRules = (): FirewallCommand[] => [
      { bin: 'netsh', args: ['advfirewall', 'firewall', 'delete', 'rule', `name=${WIN_RULE_PREFIX}BlockOut`] },
      { bin: 'netsh', args: ['advfirewall', 'firewall', 'delete', 'rule', `name=${WIN_RULE_PREFIX}AllowLoopback`] },
      { bin: 'netsh', args: ['advfirewall', 'firewall', 'delete', 'rule', `name=${WIN_RULE_PREFIX}AllowLan`] },
      { bin: 'netsh', args: ['advfirewall', 'firewall', 'delete', 'rule', `name=${WIN_RULE_PREFIX}AllowNodes`] },
    ];
    if (action === 'disable') {
      return deleteRules();
    }
    const cmds: FirewallCommand[] = [
      ...deleteRules(),
      {
        bin: 'netsh',
        args: [
          'advfirewall', 'firewall', 'add', 'rule',
          `name=${WIN_RULE_PREFIX}AllowLoopback`,
          'dir=out', 'action=allow', 'remoteip=127.0.0.0/8,::1', 'enable=yes',
        ],
      },
      {
        bin: 'netsh',
        args: [
          'advfirewall', 'firewall', 'add', 'rule',
          `name=${WIN_RULE_PREFIX}AllowLan`,
          'dir=out', 'action=allow', 'remoteip=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fe80::/10', 'enable=yes',
        ],
      },
    ];
    if (safeIps.length > 0) {
      cmds.push({
        bin: 'netsh',
        args: [
          'advfirewall', 'firewall', 'add', 'rule',
          `name=${WIN_RULE_PREFIX}AllowNodes`,
          'dir=out', 'action=allow', `remoteip=${safeIps.join(',')}`, 'enable=yes',
        ],
      });
    }
    cmds.push({
      bin: 'netsh',
      args: [
        'advfirewall', 'firewall', 'add', 'rule',
        `name=${WIN_RULE_PREFIX}BlockOut`,
        'dir=out', 'action=block', 'remoteip=0.0.0.0/0,::/0', 'enable=yes',
      ],
    });
    return cmds;
  }

  if (platform === 'darwin') {
    if (action === 'disable') {
      return [{ bin: 'pfctl', args: ['-a', MAC_PF_ANCHOR, '-F', 'all'] }];
    }
    const lines = [
      'pass out quick on lo0 all',
      'pass out quick to { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fe80::/10 }',
      ...safeIps.map((ip) => `pass out quick to ${ip}`),
      'pass out quick from { 172.29.42.0/30, fdfe:dcba:9876:42::/126 } all',
      'block drop out all',
    ];
    return [
      { bin: 'pfctl', args: ['-a', MAC_PF_ANCHOR, '-f', '-'], stdin: lines.join('\n') + '\n' },
      { bin: 'pfctl', args: ['-e'] },
    ];
  }

  if (platform === 'linux') {
    if (action === 'disable') {
      return [{ bin: 'nft', args: ['delete', 'table', 'inet', LINUX_NFT_TABLE] }];
    }
    const v4Ips = safeIps.filter((ip) => net.isIP(ip) === 4);
    const v6Ips = safeIps.filter((ip) => net.isIP(ip) === 6);
    const rules = [
      `table inet ${LINUX_NFT_TABLE} {`,
      '  chain output {',
      '    type filter hook output priority 0; policy drop;',
      '    oifname "lo" accept',
      '    ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 } accept',
      '    ip6 daddr { ::1, fe80::/10 } accept',
      ...(v4Ips.length > 0 ? [`    ip daddr { ${v4Ips.join(', ')} } accept`] : []),
      ...(v6Ips.length > 0 ? [`    ip6 daddr { ${v6Ips.join(', ')} } accept`] : []),
      '    oifname { "tun*", "vpnb-tun" } accept',
      '  }',
      '}',
    ].join('\n');
    return [
      { bin: 'nft', args: ['delete', 'table', 'inet', LINUX_NFT_TABLE] },
      { bin: 'nft', args: ['-f', '-'], stdin: rules + '\n' },
    ];
  }

  return [];
}

async function runFirewallCommand(cmd: FirewallCommand): Promise<void> {
  await execFileAsync(cmd.bin, cmd.args, {
    windowsHide: true,
    timeout: 8000,
    ...(cmd.stdin ? {} : {}),
  });
}

export class KillSwitchManager {
  public active = false;

  async enable(
    allowIps: string[],
    isElevated: boolean,
    onLog?: (msg: string, level?: 'info' | 'warn' | 'error') => void
  ): Promise<boolean> {
    if (!isElevated) {
      onLog?.('Kill Switch требует прав администратора — пропущен.', 'warn');
      return false;
    }
    const cmds = buildKillSwitchCommands(process.platform, 'enable', allowIps);
    if (cmds.length === 0) return false;

    try {
      for (const cmd of cmds) {
        if (cmd.stdin) {
          // For pfctl/nft stdin scripts, write via child stdin safely without shell interpolation
          const { spawn } = await import('node:child_process');
          await new Promise<void>((resolve, reject) => {
            const child = spawn(cmd.bin, cmd.args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
            let errText = '';
            child.stderr?.on('data', (d: Buffer) => { errText += d.toString('utf8'); });
            child.on('error', reject);
            child.on('exit', (code) => {
              if (code === 0) resolve();
              else reject(new Error(errText.trim() || `${cmd.bin} exited with ${code}`));
            });
            child.stdin?.write(cmd.stdin!);
            child.stdin?.end();
          });
        } else {
          // Ignore delete errors when previous rules do not exist
          const isDelete = cmd.args.includes('delete');
          await runFirewallCommand(cmd).catch((err) => {
            if (!isDelete) throw err;
          });
        }
      }
      this.active = true;
      onLog?.('Системный Kill Switch активирован (правила фаервола ОС применены).', 'info');
      return true;
    } catch (err) {
      await this.disable().catch(() => {});
      const msg = err instanceof Error ? err.message : String(err);
      onLog?.(`Не удалось активировать Kill Switch: ${msg}`, 'warn');
      return false;
    }
  }

  async disable(onLog?: (msg: string, level?: 'info' | 'warn' | 'error') => void): Promise<void> {
    const wasActive = this.active;
    this.active = false;
    const cmds = buildKillSwitchCommands(process.platform, 'disable');
    for (const cmd of cmds) {
      await runFirewallCommand(cmd).catch(() => {});
    }
    if (wasActive) {
      onLog?.('Системный Kill Switch снят.', 'info');
    }
  }
}
