import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { sanitizeAllowIps } from './killSwitch';

export type ElevatedTunLogFn = (msg: string, level?: 'info' | 'warn' | 'error') => void;
export type ElevatedTunExitFn = (code: number | null) => void;

export function buildTunHelperScript(): string {
  return [
    'param(',
    '  [Parameter(Mandatory=$true)][int]$Port,',
    '  [Parameter(Mandatory=$true)][string]$Token',
    ')',
    "$ErrorActionPreference = 'Stop'",
    '$client = $null',
    '$proc = $null',
    '$ksApplied = $false',
    'function Remove-KsRules {',
    '  foreach ($name in @("VPNBuilderKillSwitch_BlockOut","VPNBuilderKillSwitch_AllowLoopback","VPNBuilderKillSwitch_AllowLan","VPNBuilderKillSwitch_AllowNodes")) {',
    '    try { & netsh advfirewall firewall delete rule "name=$name" *> $null } catch {}',
    '  }',
    '}',
    'try {',
    '  $utf8 = New-Object System.Text.UTF8Encoding($false)',
    '  $client = New-Object System.Net.Sockets.TcpClient',
    '  $client.Connect("127.0.0.1", $Port)',
    '  $stream = $client.GetStream()',
    '  $reader = New-Object System.IO.StreamReader($stream, $utf8, $false, 65536, $true)',
    '  $writer = New-Object System.IO.StreamWriter($stream, $utf8, 4096, $true)',
    '  $writer.NewLine = "`n"',
    '  $writer.WriteLine("AUTH $Token")',
    '  $writer.Flush()',
    '  $initLine = $reader.ReadLine()',
    '  if ([string]::IsNullOrWhiteSpace($initLine)) { throw "Empty init payload" }',
    '  $init = $initLine | ConvertFrom-Json',
    '  $binPath = [string]$init.binPath',
    '  $configJson = [string]$init.configJson',
    '  if (-not (Test-Path -LiteralPath $binPath)) { throw "Binary not found: $binPath" }',
    '  if ($init.killSwitchIps -and $init.killSwitchIps.Count -gt 0) {',
    '    Remove-KsRules',
    '    & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_AllowLoopback dir=out action=allow remoteip=127.0.0.0/8,::1 enable=yes *> $null',
    '    & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_AllowLan dir=out action=allow remoteip=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fe80::/10 enable=yes *> $null',
    '    $ips = ($init.killSwitchIps -join ",")',
    '    & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_AllowNodes dir=out action=allow "remoteip=$ips" enable=yes *> $null',
    '    & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_BlockOut dir=out action=block remoteip=0.0.0.0/0,::/0 enable=yes *> $null',
    '    $ksApplied = $true',
    '  }',
    '  $psi = New-Object System.Diagnostics.ProcessStartInfo',
    '  $psi.FileName = $binPath',
    '  $psi.Arguments = "run -c stdin"',
    '  $psi.UseShellExecute = $false',
    '  $psi.CreateNoWindow = $true',
    '  $psi.RedirectStandardInput = $true',
    '  $psi.RedirectStandardOutput = $true',
    '  $psi.RedirectStandardError = $true',
    '  $psi.StandardOutputEncoding = $utf8',
    '  $psi.StandardErrorEncoding = $utf8',
    '  $proc = [System.Diagnostics.Process]::Start($psi)',
    '  $proc.StandardInput.Write($configJson)',
    '  $proc.StandardInput.Close()',
    '  $writer.WriteLine("STARTED")',
    '  $writer.Flush()',
    '  $cmdTask = $reader.ReadLineAsync()',
    '  $outTask = $proc.StandardOutput.ReadLineAsync()',
    '  $errTask = $proc.StandardError.ReadLineAsync()',
    '  $outOpen = $true',
    '  $errOpen = $true',
    '  while ($true) {',
    '    $tasks = New-Object "System.Collections.Generic.List[System.Threading.Tasks.Task]"',
    '    $tasks.Add($cmdTask)',
    '    if ($outOpen) { $tasks.Add($outTask) }',
    '    if ($errOpen) { $tasks.Add($errTask) }',
    '    [System.Threading.Tasks.Task]::WaitAny($tasks.ToArray(), 250) | Out-Null',
    '    if ($outOpen -and $outTask.IsCompleted) {',
    '      if ($outTask.IsFaulted -or $outTask.IsCanceled -or $null -eq $outTask.Result) {',
    '        $outOpen = $false',
    '      } else {',
    '        $b64 = [Convert]::ToBase64String($utf8.GetBytes($outTask.Result))',
    '        try { $writer.WriteLine("LOG $b64"); $writer.Flush() } catch { break }',
    '        $outTask = $proc.StandardOutput.ReadLineAsync()',
    '      }',
    '    }',
    '    if ($errOpen -and $errTask.IsCompleted) {',
    '      if ($errTask.IsFaulted -or $errTask.IsCanceled -or $null -eq $errTask.Result) {',
    '        $errOpen = $false',
    '      } else {',
    '        $b64 = [Convert]::ToBase64String($utf8.GetBytes($errTask.Result))',
    '        try { $writer.WriteLine("ERR $b64"); $writer.Flush() } catch { break }',
    '        $errTask = $proc.StandardError.ReadLineAsync()',
    '      }',
    '    }',
    '    if ($cmdTask.IsCompleted) {',
    '      if ($cmdTask.IsFaulted -or $cmdTask.IsCanceled) { break }',
    '      $cmdLine = $cmdTask.Result',
    '      if ($null -eq $cmdLine -or $cmdLine -eq "STOP") { break }',
    '      $cmdTask = $reader.ReadLineAsync()',
    '    }',
    '    if ($proc.HasExited) {',
    '      try { $writer.WriteLine("EXIT $($proc.ExitCode)"); $writer.Flush() } catch {}',
    '      break',
    '    }',
    '  }',
    '} catch {',
    '  if ($client -and $client.Connected) {',
    '    try {',
    '      $utf8 = New-Object System.Text.UTF8Encoding($false)',
    '      $b64 = [Convert]::ToBase64String($utf8.GetBytes($_.Exception.Message))',
    '      $w = New-Object System.IO.StreamWriter($client.GetStream(), $utf8, 1024, $true)',
    '      $w.NewLine = "`n"',
    '      $w.WriteLine("FATAL $b64")',
    '      $w.Flush()',
    '    } catch {}',
    '  }',
    '} finally {',
    '  if ($proc) {',
    '    try {',
    '      if (-not $proc.HasExited) {',
    '        $proc.Kill()',
    '        $proc.WaitForExit(2000) | Out-Null',
    '      }',
    '    } catch {}',
    '    try { $proc.Dispose() } catch {}',
    '  }',
    '  if ($ksApplied) { Remove-KsRules }',
    '  if ($client) { try { $client.Close() } catch {} }',
    '}',
  ].join('\r\n') + '\r\n';
}

function getPowershellExe(): string {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidate = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(candidate) ? candidate : 'powershell.exe';
}

export interface ElevatedTunStartOptions {
  binPath: string;
  config: Record<string, unknown>;
  listenPort: number;
  killSwitchIps?: string[];
  onLog: ElevatedTunLogFn;
  onUnexpectedExit?: ElevatedTunExitFn;
  runAsAdmin?: boolean;
  waitForListener: (port: number, running: () => boolean) => Promise<void>;
}

export class ElevatedTunProcess {
  private socket: net.Socket | null = null;
  private server: net.Server | null = null;
  private helperScriptPath: string | null = null;
  private stopping = false;
  private started = false;
  public port: number | null = null;

  get isRunning(): boolean {
    return this.started && this.socket !== null && !this.socket.destroyed && !this.stopping;
  }

  private cleanupFiles(): void {
    if (this.helperScriptPath) {
      try {
        fs.rmSync(this.helperScriptPath, { force: true });
      } catch {
        // Best-effort
      }
      this.helperScriptPath = null;
    }
  }

  async start(opts: ElevatedTunStartOptions): Promise<number> {
    await this.stop();
    this.stopping = false;
    this.started = false;

    const token = crypto.randomBytes(32).toString('hex');
    const helperPath = path.join(os.tmpdir(), `vpn-builder-tun-helper-${process.pid}-${Date.now()}.ps1`);
    fs.writeFileSync(helperPath, buildTunHelperScript(), { encoding: 'utf8', mode: 0o600 });
    this.helperScriptPath = helperPath;

    const safeKsIps = opts.killSwitchIps ? sanitizeAllowIps(opts.killSwitchIps) : [];
    const initPayload = JSON.stringify({
      binPath: opts.binPath,
      configJson: JSON.stringify(opts.config),
      killSwitchIps: safeKsIps,
    });

    let lastStderr = '';
    let settled = false;
    let resolveStarted!: () => void;
    let rejectStarted!: (err: Error) => void;
    const startedPromise = new Promise<void>((resolve, reject) => {
      resolveStarted = resolve;
      rejectStarted = reject;
    });

    const server = net.createServer((sock) => {
      const remote = sock.remoteAddress || '';
      if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1' && remote !== '::1') {
        sock.destroy();
        return;
      }
      if (this.socket) {
        sock.destroy();
        return;
      }

      let authed = false;
      let buf = '';
      sock.on('error', () => {});
      sock.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let idx: number;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (!authed) {
            if (line !== `AUTH ${token}`) {
              sock.destroy();
              return;
            }
            authed = true;
            this.socket = sock;
            try {
              server.close();
            } catch {
              // ignore
            }
            this.server = null;
            sock.write(`${initPayload}\n`, 'utf8');
            continue;
          }

          if (line === 'STARTED') {
            if (!settled) {
              settled = true;
              resolveStarted();
            }
            continue;
          }
          if (line.startsWith('LOG ')) {
            const txt = Buffer.from(line.slice(4), 'base64').toString('utf8').trim();
            if (txt) opts.onLog(`[personal] ${txt}`, 'info');
            continue;
          }
          if (line.startsWith('ERR ')) {
            const txt = Buffer.from(line.slice(4), 'base64').toString('utf8').trim();
            if (txt) {
              lastStderr = txt;
              opts.onLog(`[personal] ${txt}`, txt.includes('FATAL') || txt.includes('ERROR') ? 'error' : 'warn');
            }
            continue;
          }
          if (line.startsWith('FATAL ')) {
            const txt = Buffer.from(line.slice(6), 'base64').toString('utf8').trim();
            lastStderr = txt;
            if (!settled) {
              settled = true;
              rejectStarted(new Error(txt || 'Ошибка запуска elevated TUN helper'));
            }
            continue;
          }
          if (line.startsWith('EXIT ')) {
            const rawCode = Number(line.slice(5).trim());
            const code = Number.isFinite(rawCode) ? rawCode : null;
            if (!settled) {
              settled = true;
              rejectStarted(
                new Error(
                  `sing-box (TUN) завершился сразу (код ${code ?? 'unknown'})${lastStderr ? `: ${lastStderr}` : ''}`
                )
              );
            } else if (this.started && !this.stopping) {
              this.started = false;
              this.port = null;
              opts.onLog(`[personal] TUN-процесс неожиданно завершился (код ${code ?? 'unknown'})`, 'error');
              opts.onUnexpectedExit?.(code);
            }
          }
        }
      });

      sock.on('close', () => {
        if (this.socket === sock) {
          this.socket = null;
        }
        if (!settled) {
          settled = true;
          rejectStarted(new Error(lastStderr || 'Соединение с TUN-хелпером закрылось до запуска.'));
        } else if (this.started && !this.stopping) {
          this.started = false;
          this.port = null;
          opts.onUnexpectedExit?.(null);
        }
      });
    });

    this.server = server;
    const ctrlPort = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (typeof addr === 'object' && addr && addr.port) resolve(addr.port);
        else reject(new Error('Не удалось открыть локальный порт управления TUN.'));
      });
    });

    const psExe = getPowershellExe();
    const runAsAdmin = opts.runAsAdmin !== false;
    const launcherScript = runAsAdmin
      ? "$ErrorActionPreference='Stop'; $a = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('\"' + $env:VPN_HELPER_PS1 + '\"'),'-Port',$env:VPN_HELPER_PORT,'-Token',$env:VPN_HELPER_TOKEN); Start-Process -FilePath $env:VPN_PS_EXE -ArgumentList $a -Verb RunAs"
      : "$ErrorActionPreference='Stop'; $a = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('\"' + $env:VPN_HELPER_PS1 + '\"'),'-Port',$env:VPN_HELPER_PORT,'-Token',$env:VPN_HELPER_TOKEN); Start-Process -FilePath $env:VPN_PS_EXE -ArgumentList $a";

    const uacPromise = new Promise<void>((resolve, reject) => {
      execFile(
        psExe,
        ['-NoProfile', '-NonInteractive', '-Command', launcherScript],
        {
          windowsHide: true,
          timeout: 120_000,
          env: {
            ...process.env,
            VPN_PS_EXE: psExe,
            VPN_HELPER_PS1: helperPath,
            VPN_HELPER_PORT: String(ctrlPort),
            VPN_HELPER_TOKEN: token,
          },
        },
        (err, _stdout, stderr) => {
          if (err) {
            const raw = (stderr || err.message || '').trim();
            const canceled = /canceled by the user|отменена пользователем|1223/i.test(raw);
            reject(
              new Error(
                canceled
                  ? 'Запрос прав администратора отменён.'
                  : `Не удалось запустить TUN с правами администратора: ${raw}`
              )
            );
          } else {
            resolve();
          }
        }
      );
    });

    try {
      await uacPromise;
      const connectTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          rejectStarted(new Error('Таймаут подключения к elevated TUN-хелперу (15 с).'));
        }
      }, 15_000);
      try {
        await startedPromise;
      } finally {
        clearTimeout(connectTimeout);
      }

      this.port = opts.listenPort;
      this.started = true;
      await opts.waitForListener(opts.listenPort, () => this.isRunning);
      this.cleanupFiles();
      opts.onLog(`[personal] TUN запущен с правами администратора (локальный mixed :${opts.listenPort})`, 'info');
      return opts.listenPort;
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.started = false;
    this.port = null;
    const srv = this.server;
    this.server = null;
    if (srv) {
      try {
        srv.close();
      } catch {
        // ignore
      }
    }
    const sock = this.socket;
    this.socket = null;
    if (sock && !sock.destroyed) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            clearTimeout(timer);
            try {
              sock.destroy();
            } catch {
              // ignore
            }
            resolve();
          }
        };
        const timer = setTimeout(finish, 2500);
        sock.once('close', finish);
        try {
          sock.write('STOP\n', 'utf8');
        } catch {
          finish();
        }
      });
    }
    this.cleanupFiles();
  }
}
