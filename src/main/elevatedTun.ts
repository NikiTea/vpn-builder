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
    'function Stop-CurrentProc {',
    '  if ($script:proc) {',
    '    try {',
    '      if (-not $script:proc.HasExited) {',
    '        $script:proc.Kill()',
    '        $script:proc.WaitForExit(2000) | Out-Null',
    '      }',
    '    } catch {}',
    '    try { $script:proc.Dispose() } catch {}',
    '    $script:proc = $null',
    '  }',
    '  if ($script:ksApplied) {',
    '    Remove-KsRules',
    '    $script:ksApplied = $false',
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
    '  $cmdTask = $reader.ReadLineAsync()',
    '  $outTask = $null',
    '  $errTask = $null',
    '  $outOpen = $false',
    '  $errOpen = $false',
    '  while ($true) {',
    '    $tasks = New-Object "System.Collections.Generic.List[System.Threading.Tasks.Task]"',
    '    $tasks.Add($cmdTask)',
    '    if ($outOpen -and $outTask) { $tasks.Add($outTask) }',
    '    if ($errOpen -and $errTask) { $tasks.Add($errTask) }',
    '    [System.Threading.Tasks.Task]::WaitAny($tasks.ToArray(), 250) | Out-Null',
    '    if ($outOpen -and $outTask -and $outTask.IsCompleted) {',
    '      if ($outTask.IsFaulted -or $outTask.IsCanceled -or $null -eq $outTask.Result) {',
    '        $outOpen = $false',
    '      } else {',
    '        $b64 = [Convert]::ToBase64String($utf8.GetBytes($outTask.Result))',
    '        try { $writer.WriteLine("LOG $b64"); $writer.Flush() } catch { break }',
    '        $outTask = $script:proc.StandardOutput.ReadLineAsync()',
    '      }',
    '    }',
    '    if ($errOpen -and $errTask -and $errTask.IsCompleted) {',
    '      if ($errTask.IsFaulted -or $errTask.IsCanceled -or $null -eq $errTask.Result) {',
    '        $errOpen = $false',
    '      } else {',
    '        $b64 = [Convert]::ToBase64String($utf8.GetBytes($errTask.Result))',
    '        try { $writer.WriteLine("ERR $b64"); $writer.Flush() } catch { break }',
    '        $errTask = $script:proc.StandardError.ReadLineAsync()',
    '      }',
    '    }',
    '    if ($cmdTask.IsCompleted) {',
    '      if ($cmdTask.IsFaulted -or $cmdTask.IsCanceled) { break }',
    '      $cmdLine = $cmdTask.Result',
    '      if ($null -eq $cmdLine -or $cmdLine -eq "QUIT") { break }',
    '      $cmdTask = $reader.ReadLineAsync()',
    '      if ($cmdLine -eq "STOP") {',
    '        Stop-CurrentProc',
    '        $outOpen = $false; $errOpen = $false; $outTask = $null; $errTask = $null',
    '        try { $writer.WriteLine("STOPPED"); $writer.Flush() } catch { break }',
    '        continue',
    '      }',
    '      if ($cmdLine.StartsWith("START ")) {',
    '        try {',
    '          Stop-CurrentProc',
    '          $rawJson = $utf8.GetString([Convert]::FromBase64String($cmdLine.Substring(6)))',
    '          $init = $rawJson | ConvertFrom-Json',
    '          $binPath = [string]$init.binPath',
    '          $configJson = [string]$init.configJson',
    '          if (-not (Test-Path -LiteralPath $binPath)) { throw "Binary not found: $binPath" }',
    '          if ($init.killSwitchIps -and $init.killSwitchIps.Count -gt 0) {',
    '            Remove-KsRules',
    '            & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_AllowLoopback dir=out action=allow remoteip=127.0.0.0/8,::1 enable=yes *> $null',
    '            & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_AllowLan dir=out action=allow remoteip=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fe80::/10 enable=yes *> $null',
    '            $ips = ($init.killSwitchIps -join ",")',
    '            & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_AllowNodes dir=out action=allow "remoteip=$ips" enable=yes *> $null',
    '            & netsh advfirewall firewall add rule name=VPNBuilderKillSwitch_BlockOut dir=out action=block remoteip=0.0.0.0/0,::/0 enable=yes *> $null',
    '            $script:ksApplied = $true',
    '          }',
    '          $psi = New-Object System.Diagnostics.ProcessStartInfo',
    '          $psi.FileName = $binPath',
    '          $psi.Arguments = "run -c stdin"',
    '          $psi.UseShellExecute = $false',
    '          $psi.CreateNoWindow = $true',
    '          $psi.RedirectStandardInput = $true',
    '          $psi.RedirectStandardOutput = $true',
    '          $psi.RedirectStandardError = $true',
    '          $psi.StandardOutputEncoding = $utf8',
    '          $psi.StandardErrorEncoding = $utf8',
    '          $script:proc = [System.Diagnostics.Process]::Start($psi)',
    '          $script:proc.StandardInput.Write($configJson)',
    '          $script:proc.StandardInput.Close()',
    '          $outTask = $script:proc.StandardOutput.ReadLineAsync()',
    '          $errTask = $script:proc.StandardError.ReadLineAsync()',
    '          $outOpen = $true',
    '          $errOpen = $true',
    '          $writer.WriteLine("STARTED")',
    '          $writer.Flush()',
    '        } catch {',
    '          Stop-CurrentProc',
    '          $b64 = [Convert]::ToBase64String($utf8.GetBytes($_.Exception.Message))',
    '          try { $writer.WriteLine("FATAL $b64"); $writer.Flush() } catch { break }',
    '        }',
    '        continue',
    '      }',
    '    }',
    '    if ($script:proc -and $script:proc.HasExited) {',
    '      $exitCode = $script:proc.ExitCode',
    '      Stop-CurrentProc',
    '      $outOpen = $false; $errOpen = $false; $outTask = $null; $errTask = $null',
    '      try { $writer.WriteLine("EXIT $exitCode"); $writer.Flush() } catch { break }',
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
    '  Stop-CurrentProc',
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
  private ready = false;
  private activeOpts: ElevatedTunStartOptions | null = null;
  private lastStderr = '';
  private pendingStart: { resolve: () => void; reject: (err: Error) => void } | null = null;
  private pendingStop: { resolve: () => void } | null = null;
  public port: number | null = null;

  get isRunning(): boolean {
    return this.started && this.socket !== null && !this.socket.destroyed && !this.stopping;
  }

  get hasActiveHelper(): boolean {
    return this.socket !== null && !this.socket.destroyed;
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

  private handleLine(line: string): void {
    const opts = this.activeOpts;
    if (line === 'STARTED') {
      const p = this.pendingStart;
      this.pendingStart = null;
      p?.resolve();
      return;
    }
    if (line === 'STOPPED') {
      const p = this.pendingStop;
      this.pendingStop = null;
      p?.resolve();
      return;
    }
    if (line.startsWith('LOG ')) {
      const txt = Buffer.from(line.slice(4), 'base64').toString('utf8').trim();
      if (txt) opts?.onLog(`[personal] ${txt}`, 'info');
      return;
    }
    if (line.startsWith('ERR ')) {
      const txt = Buffer.from(line.slice(4), 'base64').toString('utf8').trim();
      if (txt) {
        this.lastStderr = txt;
        opts?.onLog(`[personal] ${txt}`, txt.includes('FATAL') || txt.includes('ERROR') ? 'error' : 'warn');
      }
      return;
    }
    if (line.startsWith('FATAL ')) {
      const txt = Buffer.from(line.slice(6), 'base64').toString('utf8').trim();
      this.lastStderr = txt;
      const p = this.pendingStart;
      this.pendingStart = null;
      p?.reject(new Error(txt || 'Ошибка запуска elevated TUN helper'));
      return;
    }
    if (line.startsWith('EXIT ')) {
      const rawCode = Number(line.slice(5).trim());
      const code = Number.isFinite(rawCode) ? rawCode : null;
      if (this.pendingStart) {
        const p = this.pendingStart;
        this.pendingStart = null;
        p.reject(
          new Error(
            `sing-box (TUN) завершился сразу (код ${code ?? 'unknown'})${this.lastStderr ? `: ${this.lastStderr}` : ''}`
          )
        );
      } else if (this.started && !this.stopping) {
        const wasReady = this.ready;
        this.started = false;
        this.ready = false;
        this.port = null;
        if (wasReady) {
          opts?.onLog(`[personal] TUN-процесс неожиданно завершился (код ${code ?? 'unknown'})`, 'error');
          opts?.onUnexpectedExit?.(code);
        }
      }
    }
  }

  private async ensureHelperConnected(runAsAdmin: boolean): Promise<void> {
    if (this.hasActiveHelper) return;

    const token = crypto.randomBytes(32).toString('hex');
    const helperPath = path.join(os.tmpdir(), `vpn-builder-tun-helper-${process.pid}-${Date.now()}.ps1`);
    fs.writeFileSync(helperPath, buildTunHelperScript(), { encoding: 'utf8', mode: 0o600 });
    this.helperScriptPath = helperPath;

    let authResolved = false;
    let resolveAuth!: () => void;
    let rejectAuth!: (err: Error) => void;
    const authPromise = new Promise<void>((resolve, reject) => {
      resolveAuth = resolve;
      rejectAuth = reject;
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
            if (!authResolved) {
              authResolved = true;
              resolveAuth();
            }
            continue;
          }
          this.handleLine(line);
        }
      });

      sock.on('close', () => {
        if (this.socket === sock) {
          this.socket = null;
        }
        if (!authResolved) {
          authResolved = true;
          rejectAuth(new Error(this.lastStderr || 'Соединение с TUN-хелпером закрылось до авторизации.'));
        }
        if (this.pendingStart) {
          const p = this.pendingStart;
          this.pendingStart = null;
          p.reject(new Error(this.lastStderr || 'Соединение с TUN-хелпером закрылось до запуска.'));
        }
        if (this.pendingStop) {
          const p = this.pendingStop;
          this.pendingStop = null;
          p.resolve();
        }
        if (this.started && !this.stopping) {
          const wasReady = this.ready;
          this.started = false;
          this.ready = false;
          this.port = null;
          if (wasReady) {
            this.activeOpts?.onUnexpectedExit?.(null);
          }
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
        if (!authResolved) {
          authResolved = true;
          rejectAuth(new Error('Таймаут подключения к elevated TUN-хелперу (15 с).'));
        }
      }, 15_000);
      try {
        await authPromise;
      } finally {
        clearTimeout(connectTimeout);
      }
      this.cleanupFiles();
    } catch (err) {
      await this.dispose();
      throw err;
    }
  }

  async start(opts: ElevatedTunStartOptions): Promise<number> {
    if (this.started) {
      await this.stop();
    }
    this.stopping = false;
    this.started = false;
    this.ready = false;
    this.lastStderr = '';
    this.activeOpts = opts;

    const reused = this.hasActiveHelper;
    await this.ensureHelperConnected(opts.runAsAdmin !== false);

    const sock = this.socket;
    if (!sock || sock.destroyed) {
      throw new Error('Потеряно соединение с elevated TUN-хелпером.');
    }

    const safeKsIps = opts.killSwitchIps ? sanitizeAllowIps(opts.killSwitchIps) : [];
    const initPayload = JSON.stringify({
      binPath: opts.binPath,
      configJson: JSON.stringify(opts.config),
      killSwitchIps: safeKsIps,
    });
    const b64 = Buffer.from(initPayload, 'utf8').toString('base64');

    const startedPromise = new Promise<void>((resolve, reject) => {
      this.pendingStart = { resolve, reject };
    });

    try {
      sock.write(`START ${b64}\n`, 'utf8');
      const startTimeout = setTimeout(() => {
        if (this.pendingStart) {
          const p = this.pendingStart;
          this.pendingStart = null;
          p.reject(new Error('Таймаут запуска sing-box в elevated TUN-хелпере (15 с).'));
        }
      }, 15_000);
      try {
        await startedPromise;
      } finally {
        clearTimeout(startTimeout);
      }

      this.port = opts.listenPort;
      this.started = true;
      await opts.waitForListener(opts.listenPort, () => this.isRunning);
      this.ready = true;
      opts.onLog(
        reused
          ? `[personal] TUN запущен без повторного UAC (локальный mixed :${opts.listenPort})`
          : `[personal] TUN запущен с правами администратора (локальный mixed :${opts.listenPort})`,
        'info'
      );
      return opts.listenPort;
    } catch (err) {
      const detail = this.lastStderr ? `: ${this.lastStderr}` : '';
      await this.stop();
      if (detail && err instanceof Error && !err.message.includes(this.lastStderr)) {
        throw new Error(`${err.message}${detail}`);
      }
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.started = false;
    this.ready = false;
    this.port = null;
    if (this.pendingStart) {
      const p = this.pendingStart;
      this.pendingStart = null;
      p.reject(new Error('Запуск TUN отменён.'));
    }
    const sock = this.socket;
    if (sock && !sock.destroyed) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            clearTimeout(timer);
            this.pendingStop = null;
            resolve();
          }
        };
        const timer = setTimeout(finish, 2500);
        this.pendingStop = { resolve: finish };
        try {
          sock.write('STOP\n', 'utf8');
        } catch {
          finish();
        }
      });
    }
  }

  async dispose(): Promise<void> {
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
        const timer = setTimeout(finish, 2000);
        sock.once('close', finish);
        try {
          sock.write('QUIT\n', 'utf8');
        } catch {
          finish();
        }
      });
    }
    this.cleanupFiles();
  }
}
