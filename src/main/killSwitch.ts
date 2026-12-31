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
const WIN_LEGACY_RULE_SUFFIXES = ['BlockOut', 'AllowLoopback', 'AllowLan', 'AllowNodes'];
const WIN_BLOCK_CHUNK_SIZE = 32;
const WIN_BLOCK_DELETE_SLOTS = 16;
const WIN_TUN_IPV4_CIDR = '172.29.42.0/30';
const WIN_TUN_IPV6_CIDR = 'fdfe:dcba:9876:42::/126';
const MAC_PF_ANCHOR = 'com.vpnbuilder.killswitch';
const LINUX_NFT_TABLE = 'vpnbuilder_ks';

export interface WindowsScopedBlockRule {
  localip: string;
  remoteip: string;
}

type IpRange = [bigint, bigint];

function parseIpv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function parseIpv6ToBigInt(ip: string): bigint | null {
  let working = ip;
  // Handle IPv4-mapped or embedded IPv4 suffix (e.g., ::ffff:192.0.2.1)
  if (working.includes('.')) {
    const lastColon = working.lastIndexOf(':');
    if (lastColon === -1) return null;
    const v4Val = parseIpv4ToBigInt(working.slice(lastColon + 1));
    if (v4Val === null) return null;
    const hi = ((v4Val >> 16n) & 0xffffn).toString(16);
    const lo = (v4Val & 0xffffn).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (!segment) return [];
    const groups = segment.split(':');
    const nums: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      nums.push(parseInt(g, 16));
    }
    return nums;
  };

  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!left || !right) return null;

  let full: number[];
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    full = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    full = left;
  }

  let value = 0n;
  for (const num of full) {
    value = (value << 16n) | BigInt(num);
  }
  return value;
}

function formatBigIntToIp(value: bigint, family: 4 | 6): string {
  if (family === 4) {
    const octets: number[] = [];
    for (let i = 3; i >= 0; i -= 1) {
      octets.push(Number((value >> BigInt(i * 8)) & 0xffn));
    }
    return octets.join('.');
  }

  const groups: number[] = [];
  for (let i = 7; i >= 0; i -= 1) {
    groups.push(Number((value >> BigInt(i * 16)) & 0xffffn));
  }

  // Compress longest run of zeros (length >= 2)
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen += 1;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(':');
  }

  const head = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
  const tail = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(':');
  return `${head}::${tail}`;
}

function parseCidrRange(cidr: string, family: 4 | 6): IpRange | null {
  const bits = family === 4 ? 32 : 128;
  const trimmed = cidr.trim();
  const slash = trimmed.indexOf('/');
  const ipPart = (slash === -1 ? trimmed : trimmed.slice(0, slash)).replace(/^\[|\]$/g, '');
  const prefixStr = slash === -1 ? String(bits) : trimmed.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return null;
  const prefix = Number(prefixStr);
  if (prefix < 0 || prefix > bits) return null;

  if (net.isIP(ipPart) !== family) return null;
  const ipVal = family === 4 ? parseIpv4ToBigInt(ipPart) : parseIpv6ToBigInt(ipPart);
  if (ipVal === null) return null;

  const hostBits = BigInt(bits - prefix);
  const blockSize = 1n << hostBits;
  const mask = ~(blockSize - 1n) & ((1n << BigInt(bits)) - 1n);
  const start = ipVal & mask;
  const end = start + blockSize - 1n;
  return [start, end];
}

function mergeRanges(ranges: IpRange[]): IpRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const merged: IpRange[] = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i];
    const last = merged[merged.length - 1];
    if (start <= last[1] + 1n) {
      if (end > last[1]) last[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function intervalToCidrs(start: bigint, end: bigint, family: 4 | 6): string[] {
  const bits = family === 4 ? 32 : 128;
  const cidrs: string[] = [];
  let cur = start;
  while (cur <= end) {
    let maxBit = 0;
    while (maxBit < bits) {
      const nextSize = 1n << BigInt(maxBit + 1);
      if ((cur & (nextSize - 1n)) !== 0n) break;
      if (cur + nextSize - 1n > end) break;
      maxBit += 1;
    }
    const prefix = bits - maxBit;
    cidrs.push(`${formatBigIntToIp(cur, family)}/${prefix}`);
    cur += 1n << BigInt(maxBit);
  }
  return cidrs;
}

export function computeBlockedCidrs(allowCidrs: string[], family: 4 | 6): string[] {
  const bits = family === 4 ? 32 : 128;
  const maxAddr = (1n << BigInt(bits)) - 1n;
  const parsed: IpRange[] = [];
  for (const cidr of allowCidrs) {
    const range = parseCidrRange(cidr, family);
    if (range) parsed.push(range);
  }
  const allowed = mergeRanges(parsed);
  if (allowed.length === 0) {
    return [family === 4 ? '0.0.0.0/0' : '::/0'];
  }

  const out: string[] = [];
  let cursor = 0n;
  for (const [start, end] of allowed) {
    if (cursor < start) {
      out.push(...intervalToCidrs(cursor, start - 1n, family));
    }
    cursor = end + 1n;
    if (cursor > maxAddr) break;
  }
  if (cursor <= maxAddr) {
    out.push(...intervalToCidrs(cursor, maxAddr, family));
  }
  return out;
}

export function buildWindowsBlockCidrs(allowIps: string[]): { v4: string[]; v6: string[] } {
  const safeIps = sanitizeAllowIps(allowIps);
  const v4Allow = [
    '127.0.0.0/8',
    '10.0.0.0/8',
    '172.16.0.0/12',
    '192.168.0.0/16',
    ...safeIps.filter((ip) => net.isIP(ip) === 4).map((ip) => `${ip}/32`),
  ];
  const v6Allow = [
    '::1/128',
    'fe80::/10',
    WIN_TUN_IPV6_CIDR,
    ...safeIps.filter((ip) => net.isIP(ip) === 6).map((ip) => `${ip}/128`),
  ];
  return {
    v4: computeBlockedCidrs(v4Allow, 4),
    v6: computeBlockedCidrs(v6Allow, 6),
  };
}

export function buildWindowsBlockChunks(allowIps: string[], chunkSize = WIN_BLOCK_CHUNK_SIZE): string[] {
  const { v4, v6 } = buildWindowsBlockCidrs(allowIps);
  const all = [...v4, ...v6];
  const chunks: string[] = [];
  const size = Math.max(1, Math.floor(chunkSize));
  for (let i = 0; i < all.length; i += size) {
    chunks.push(all.slice(i, i + size).join(','));
  }
  return chunks;
}

export function buildWindowsScopedBlockRules(
  allowIps: string[],
  chunkSize = WIN_BLOCK_CHUNK_SIZE
): WindowsScopedBlockRule[] {
  const { v4, v6 } = buildWindowsBlockCidrs(allowIps);
  const v4NonTunLocal = computeBlockedCidrs([WIN_TUN_IPV4_CIDR], 4).join(',');
  const v6NonTunLocal = computeBlockedCidrs([WIN_TUN_IPV6_CIDR], 6).join(',');
  const size = Math.max(1, Math.floor(chunkSize));
  const rules: WindowsScopedBlockRule[] = [];
  for (let i = 0; i < v4.length; i += size) {
    rules.push({
      localip: v4NonTunLocal,
      remoteip: v4.slice(i, i + size).join(','),
    });
  }
  for (let i = 0; i < v6.length; i += size) {
    rules.push({
      localip: v6NonTunLocal,
      remoteip: v6.slice(i, i + size).join(','),
    });
  }
  return rules;
}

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
  allowIps: string[] = [],
  winDeleteSlots = 0
): FirewallCommand[] {
  const safeIps = sanitizeAllowIps(allowIps);

  if (platform === 'win32') {
    const deleteRules = (chunkCount = 0): FirewallCommand[] => {
      const totalSlots = Math.max(WIN_BLOCK_DELETE_SLOTS, chunkCount, winDeleteSlots);
      const names = [
        ...WIN_LEGACY_RULE_SUFFIXES.map((s) => `${WIN_RULE_PREFIX}${s}`),
        ...Array.from({ length: totalSlots }, (_, i) => `${WIN_RULE_PREFIX}BlockOut_${i}`),
      ];
      return names.map((name) => ({
        bin: 'netsh',
        args: ['advfirewall', 'firewall', 'delete', 'rule', `name=${name}`],
      }));
    };
    if (action === 'disable') {
      return deleteRules();
    }
    // Windows Firewall explicit block rules override allow rules, so we compute complement CIDR ranges
    // and scope localip to non-TUN source addresses so outbound traffic entering vpnb-tun is never blackholed.
    const scopedRules = buildWindowsScopedBlockRules(safeIps);
    const cmds: FirewallCommand[] = [...deleteRules(scopedRules.length)];
    for (let i = 0; i < scopedRules.length; i += 1) {
      cmds.push({
        bin: 'netsh',
        args: [
          'advfirewall', 'firewall', 'add', 'rule',
          `name=${WIN_RULE_PREFIX}BlockOut_${i}`,
          'dir=out', 'action=block',
          `localip=${scopedRules[i].localip}`,
          `remoteip=${scopedRules[i].remoteip}`,
          'enable=yes',
        ],
      });
    }
    return cmds;
  }

  if (platform === 'darwin') {
    if (action === 'disable') {
      return [
        { bin: 'pfctl', args: ['-a', MAC_PF_ANCHOR, '-F', 'all'] },
        { bin: 'pfctl', args: ['-f', '/etc/pf.conf'] },
      ];
    }
    const anchorLines = [
      'pass out quick on lo0 all',
      'pass out quick to { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fe80::/10 }',
      // Scope each allowed node IP to its own address family so a v4 node rule
      // never matches a v6 destination (and vice versa) on dual-stack hosts.
      ...safeIps.map((ip) => `pass out quick ${net.isIP(ip) === 4 ? 'inet' : 'inet6'} to ${ip}`),
      'pass out quick from { 172.29.42.0/30, fdfe:dcba:9876:42::/126 } all',
      'block drop out all',
    ];
    const mainRuleset = `include "/etc/pf.conf"\nanchor "${MAC_PF_ANCHOR}"\n`;
    return [
      { bin: 'pfctl', args: ['-a', MAC_PF_ANCHOR, '-f', '-'], stdin: anchorLines.join('\n') + '\n' },
      { bin: 'pfctl', args: ['-f', '-'], stdin: mainRuleset },
      { bin: 'pfctl', args: ['-E'] },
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
      '    udp sport 68 udp dport 67 accept',
      '    udp sport 546 udp dport 547 accept',
      '    icmpv6 type { nd-router-solicit, nd-neighbor-solicit, nd-neighbor-advert } accept',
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

async function runFirewallCommand(cmd: FirewallCommand): Promise<{ stdout: string; stderr: string }> {
  const res = await execFileAsync(cmd.bin, cmd.args, {
    windowsHide: true,
    timeout: 8000,
  });
  return {
    stdout: String(res.stdout ?? ''),
    stderr: String(res.stderr ?? ''),
  };
}

async function cleanupAllWindowsKillSwitchRules(): Promise<void> {
  if (process.platform !== 'win32') return;
  try {
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-NetFirewallRule -DisplayName '${WIN_RULE_PREFIX}*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue`,
      ],
      { windowsHide: true, timeout: 10_000 }
    );
  } catch {
    // Best-effort sweep; netsh delete commands still run as fallback
  }
}

export class KillSwitchManager {
  public active = false;
  private lastChunkCount = 0;
  private macPfToken: string | null = null;

  async enable(
    allowIps: string[],
    isElevated: boolean,
    onLog?: (msg: string, level?: 'info' | 'warn' | 'error') => void
  ): Promise<boolean> {
    if (!isElevated) {
      onLog?.('Kill Switch требует прав администратора — пропущен.', 'warn');
      return false;
    }
    const cmds = buildKillSwitchCommands(process.platform, 'enable', allowIps, this.lastChunkCount);
    if (cmds.length === 0) return false;

    const addedWinRules = cmds.filter(
      (c) => c.bin === 'netsh' && c.args.includes('add') && c.args.some((a) => a.startsWith(`name=${WIN_RULE_PREFIX}BlockOut_`))
    ).length;

    try {
      if (process.platform === 'win32') {
        await cleanupAllWindowsKillSwitchRules();
      }
      for (const cmd of cmds) {
        if (cmd.stdin) {
          // For pfctl/nft stdin scripts, write via child stdin safely without shell interpolation
          const { spawn } = await import('node:child_process');
          await new Promise<void>((resolve, reject) => {
            const child = spawn(cmd.bin, cmd.args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
            let errText = '';
            let settled = false;
            const finish = (err?: Error) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              if (err) reject(err);
              else resolve();
            };
            const timer = setTimeout(() => {
              try {
                child.kill();
              } catch {
                // ignore
              }
              finish(new Error(`${cmd.bin} timed out after 8000ms`));
            }, 8000);
            child.stdin?.on('error', () => {});
            child.stderr?.on('data', (d: Buffer) => { errText += d.toString('utf8'); });
            child.on('error', (err) => finish(err));
            child.on('exit', (code) => {
              if (code === 0) finish();
              else finish(new Error(errText.trim() || `${cmd.bin} exited with ${code}`));
            });
            try {
              child.stdin?.write(cmd.stdin!);
              child.stdin?.end();
            } catch (writeErr) {
              finish(writeErr instanceof Error ? writeErr : new Error(String(writeErr)));
            }
          });
        } else {
          // Ignore delete errors when previous rules do not exist
          const isDelete = cmd.args.includes('delete');
          const isPfEnable = cmd.bin === 'pfctl' && (cmd.args.includes('-E') || cmd.args.includes('-e'));
          try {
            const out = await runFirewallCommand(cmd);
            if (isPfEnable) {
              const tokenMatch = `${out.stdout}\n${out.stderr}`.match(/Token\s*:\s*(\d+)/i);
              if (tokenMatch) this.macPfToken = tokenMatch[1];
            }
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            const stderrText = String((err as { stderr?: unknown })?.stderr ?? '');
            const pfAlreadyEnabled = isPfEnable && /pf already enabled/i.test(`${errMsg}\n${stderrText}`);
            if (!isDelete && !pfAlreadyEnabled) throw err;
          }
        }
      }
      if (process.platform === 'win32') {
        this.lastChunkCount = Math.max(this.lastChunkCount, addedWinRules);
      }
      this.active = true;
      onLog?.('Системный Kill Switch активирован (правила фаервола ОС применены).', 'info');
      return true;
    } catch (err) {
      if (process.platform === 'win32' && addedWinRules > 0) {
        this.lastChunkCount = Math.max(this.lastChunkCount, addedWinRules);
      }
      await this.disable().catch(() => {});
      const msg = err instanceof Error ? err.message : String(err);
      onLog?.(`Не удалось активировать Kill Switch: ${msg}`, 'warn');
      return false;
    }
  }

  async disable(onLog?: (msg: string, level?: 'info' | 'warn' | 'error') => void): Promise<void> {
    const wasActive = this.active;
    this.active = false;
    if (process.platform === 'win32') {
      await cleanupAllWindowsKillSwitchRules();
    }
    const cmds = buildKillSwitchCommands(process.platform, 'disable', [], this.lastChunkCount);
    for (const cmd of cmds) {
      await runFirewallCommand(cmd).catch(() => {});
    }
    if (process.platform === 'darwin' && this.macPfToken) {
      const token = this.macPfToken;
      this.macPfToken = null;
      await runFirewallCommand({ bin: 'pfctl', args: ['-X', token] }).catch(() => {});
    }
    this.lastChunkCount = 0;
    if (wasActive) {
      onLog?.('Системный Kill Switch снят.', 'info');
    }
  }
}
