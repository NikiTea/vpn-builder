import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { buildWindowsBlockChunks, buildWindowsScopedBlockRules } from './killSwitch';

const MAX_SOCK_BUFFER_BYTES = 512 * 1024;
const STOP_TIMEOUT_MS = 6000;
const DISPOSE_TIMEOUT_MS = 6000;

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function resolveExpectedBinaryIntegrity(binPath: string): { expectedBinPath: string; expectedBinSha256: string } {
  const expectedBinPath = fs.realpathSync(binPath);
  const integrityFile = `${expectedBinPath}.integrity.json`;
  let expectedBinSha256 = '';
  if (fs.existsSync(integrityFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(integrityFile, 'utf8')) as { sha256?: unknown };
      if (typeof parsed.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(parsed.sha256.trim())) {
        expectedBinSha256 = parsed.sha256.trim().toLowerCase();
      }
    } catch {
      // Fall back to hashing the verified binary directly
    }
  }
  if (!expectedBinSha256) {
    expectedBinSha256 = crypto.createHash('sha256').update(fs.readFileSync(expectedBinPath)).digest('hex').toLowerCase();
  }
  return { expectedBinPath, expectedBinSha256 };
}

function lockDownHelperDir(helperDir: string): void {
  if (process.platform !== 'win32') return;
  try {
    const args = [
      helperDir,
      '/inheritance:r',
      '/grant:r',
      '*S-1-5-32-544:(OI)(CI)F',
      '*S-1-5-18:(OI)(CI)F',
    ];
    try {
      const user = os.userInfo().username;
      if (user && !/[\r\n\0]/.test(user)) {
        args.push(`${user}:(OI)(CI)F`);
      }
    } catch {
      // ignore userInfo errors
    }
    execFileSync('icacls', args, { windowsHide: true, timeout: 5000, stdio: 'ignore' });
  } catch {
    // Best-effort ACL tightening
  }
}

export type ElevatedTunLogFn = (msg: string, level?: 'info' | 'warn' | 'error') => void;
export type ElevatedTunExitFn = (code: number | null) => void;

export function buildTunHelperScript(): string {
  return [
    'param(',
    '  [Parameter(Mandatory=$true)][int]$Port,',
    '  [Parameter(Mandatory=$true)][string]$TokenFile',
    ')',
    "$ErrorActionPreference = 'Stop'",
    '$client = $null',
    '$proc = $null',
    '$ksApplied = $false',
    '$ksRuleNames = @()',
    '$token = ""',
    '$expectedBinPath = ""',
    '$expectedBinSha256 = ""',
    'try {',
    '  if (-not (Test-Path -LiteralPath $TokenFile)) { throw "Token file missing" }',
    '  $rawInit = ([System.IO.File]::ReadAllText($TokenFile, [System.Text.Encoding]::UTF8)).Trim()',
    '  if ($rawInit.StartsWith("{")) {',
    '    $initMeta = $rawInit | ConvertFrom-Json',
    '    $token = ([string]$initMeta.token).Trim()',
    '    $expectedBinPath = ([string]$initMeta.expectedBinPath).Trim()',
    '    $expectedBinSha256 = ([string]$initMeta.expectedBinSha256).Trim().ToLowerInvariant()',
    '  } else {',
    '    $token = $rawInit',
    '  }',
    '} finally {',
    '  try { Remove-Item -LiteralPath $TokenFile -Force -ErrorAction SilentlyContinue } catch {}',
    '}',
    'if (-not $token) { throw "Empty auth token" }',
    'if (-not $expectedBinPath -or $expectedBinSha256 -notmatch "^[0-9a-f]{64}$") { throw "Missing pinned binary integrity metadata" }',
    'function Remove-KsRules {',
    '  try {',
    '    Get-NetFirewallRule -DisplayName "VPNBuilderKillSwitch_*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue',
    '  } catch {}',
    '  $names = New-Object "System.Collections.Generic.HashSet[string]"',
    '  foreach ($n in @("VPNBuilderKillSwitch_BlockOut","VPNBuilderKillSwitch_AllowLoopback","VPNBuilderKillSwitch_AllowLan","VPNBuilderKillSwitch_AllowNodes")) {',
    '    $names.Add($n) | Out-Null',
    '  }',
    '  foreach ($n in $script:ksRuleNames) {',
    '    if ($n) { $names.Add([string]$n) | Out-Null }',
    '  }',
    '  foreach ($name in $names) {',
    '    try { & netsh advfirewall firewall delete rule "name=$name" *> $null } catch {}',
    '  }',
    '  $script:ksRuleNames = @()',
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
    '  $writer.WriteLine("AUTH $token")',
    '  $writer.Flush()',
    '  $token = $null',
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
    '          $resolvedBinPath = [System.IO.Path]::GetFullPath($binPath)',
    '          if (-not [string]::Equals($resolvedBinPath, $expectedBinPath, [System.StringComparison]::OrdinalIgnoreCase)) { throw "Refused untrusted binary path" }',
    '          $sha = [System.Security.Cryptography.SHA256]::Create()',
    '          try {',
    '            $binary = [System.IO.File]::OpenRead($resolvedBinPath)',
    '            try { $actualHash = [BitConverter]::ToString($sha.ComputeHash($binary)).Replace("-", "").ToLowerInvariant() }',
    '            finally { $binary.Dispose() }',
    '          } finally { $sha.Dispose() }',
    '          if ($actualHash -ne $expectedBinSha256) { throw "Binary SHA-256 verification failed" }',
    '          if ($init.killSwitchBlockRules -and $init.killSwitchBlockRules.Count -gt 0) {',
    '            Remove-KsRules',
    '            $script:ksApplied = $true',
    '            $script:ksRuleNames = @()',
    '            for ($i = 0; $i -lt $init.killSwitchBlockRules.Count; $i++) {',
    '              $rule = $init.killSwitchBlockRules[$i]',
    '              $localIp = [string]$rule.localip',
    '              $remoteIp = [string]$rule.remoteip',
    '              if ($localIp -notmatch "^[0-9a-fA-F:.,/]+$" -or $remoteIp -notmatch "^[0-9a-fA-F:.,/]+$") { throw "Invalid killSwitch CIDR rule" }',
    '              $ruleName = "VPNBuilderKillSwitch_BlockOut_$i"',
    '              $script:ksRuleNames += $ruleName',
    '              & netsh advfirewall firewall add rule "name=$ruleName" dir=out action=block "localip=$localIp" "remoteip=$remoteIp" enable=yes *> $null',
    '              if ($LASTEXITCODE -ne 0) { throw "netsh add rule failed with exit code $LASTEXITCODE" }',
    '            }',
    '          } elseif ($init.killSwitchBlockChunks -and $init.killSwitchBlockChunks.Count -gt 0) {',
    '            Remove-KsRules',
    '            $script:ksApplied = $true',
    '            $script:ksRuleNames = @()',
    '            for ($i = 0; $i -lt $init.killSwitchBlockChunks.Count; $i++) {',
    '              $chunk = [string]$init.killSwitchBlockChunks[$i]',
    '              if ($chunk -notmatch "^[0-9a-fA-F:.,/]+$") { throw "Invalid killSwitch CIDR chunk" }',
    '              $ruleName = "VPNBuilderKillSwitch_BlockOut_$i"',
    '              $script:ksRuleNames += $ruleName',
    '              & netsh advfirewall firewall add rule "name=$ruleName" dir=out action=block "remoteip=$chunk" enable=yes *> $null',
    '              if ($LASTEXITCODE -ne 0) { throw "netsh add rule failed with exit code $LASTEXITCODE" }',
    '            }',
    '          }',
    '          $psi = New-Object System.Diagnostics.ProcessStartInfo',
    '          $psi.FileName = $resolvedBinPath',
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
    '      try {',
    '        if ($outOpen -and $outTask) {',
    '          if ($outTask.Wait(200) -and -not $outTask.IsFaulted -and -not $outTask.IsCanceled -and $null -ne $outTask.Result) {',
    '            $b64 = [Convert]::ToBase64String($utf8.GetBytes($outTask.Result))',
    '            try { $writer.WriteLine("LOG $b64"); $writer.Flush() } catch {}',
    '          }',
    '        }',
    '        if ($errOpen -and $errTask) {',
    '          if ($errTask.Wait(200) -and -not $errTask.IsFaulted -and -not $errTask.IsCanceled -and $null -ne $errTask.Result) {',
    '            $b64 = [Convert]::ToBase64String($utf8.GetBytes($errTask.Result))',
    '            try { $writer.WriteLine("ERR $b64"); $writer.Flush() } catch {}',
    '          }',
    '        }',
    '        while ($null -ne ($remOut = $script:proc.StandardOutput.ReadLine())) {',
    '          $b64 = [Convert]::ToBase64String($utf8.GetBytes($remOut))',
    '          try { $writer.WriteLine("LOG $b64"); $writer.Flush() } catch { break }',
    '        }',
    '        while ($null -ne ($remErr = $script:proc.StandardError.ReadLine())) {',
    '          $b64 = [Convert]::ToBase64String($utf8.GetBytes($remErr))',
    '          try { $writer.WriteLine("ERR $b64"); $writer.Flush() } catch { break }',
    '        }',
    '      } catch {}',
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
  private helperDir: string | null = null;
  private helperScriptPath: string | null = null;
  private tokenFilePath: string | null = null;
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

  get killSwitchActive(): boolean {
    return this.isRunning && this.ready && Boolean(this.activeOpts?.killSwitchIps?.length);
  }

  private cleanupFiles(): void {
    if (this.tokenFilePath) {
      try {
        fs.rmSync(this.tokenFilePath, { force: true });
      } catch {
        // Best-effort
      }
      this.tokenFilePath = null;
    }
    if (this.helperScriptPath) {
      try {
        fs.rmSync(this.helperScriptPath, { force: true });
      } catch {
        // Best-effort
      }
      this.helperScriptPath = null;
    }
    if (this.helperDir) {
      try {
        fs.rmSync(this.helperDir, { recursive: true, force: true });
      } catch {
        // Best-effort
      }
      this.helperDir = null;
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

  private async ensureHelperConnected(runAsAdmin: boolean, binPath: string): Promise<void> {
    if (this.hasActiveHelper) return;

    const { expectedBinPath, expectedBinSha256 } = resolveExpectedBinaryIntegrity(binPath);
    const token = crypto.randomBytes(32).toString('hex');
    const helperDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-tun-'));
    lockDownHelperDir(helperDir);
    const helperPath = path.join(helperDir, 'helper.ps1');
    const tokenFilePath = path.join(helperDir, 'token.txt');
    const tokenPayload = JSON.stringify({
      token,
      expectedBinPath,
      expectedBinSha256,
    });
    fs.writeFileSync(helperPath, buildTunHelperScript(), { encoding: 'utf8', mode: 0o600 });
    fs.writeFileSync(tokenFilePath, tokenPayload, { encoding: 'utf8', mode: 0o600 });
    this.helperDir = helperDir;
    this.helperScriptPath = helperPath;
    this.tokenFilePath = tokenFilePath;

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
        if (Buffer.byteLength(buf, 'utf8') > MAX_SOCK_BUFFER_BYTES) {
          sock.destroy();
          return;
        }
        for (let idx = buf.indexOf('\n'); idx !== -1; idx = buf.indexOf('\n')) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (!authed) {
            if (!timingSafeEqualStr(line, `AUTH ${token}`)) {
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
        if (!authed) {
          // Ignore unauthenticated probes closing so they cannot abort the legitimate helper handshake
          return;
        }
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
      ? "$ErrorActionPreference='Stop'; $a = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('\"' + $env:VPN_HELPER_PS1 + '\"'),'-Port',$env:VPN_HELPER_PORT,'-TokenFile',('\"' + $env:VPN_HELPER_TOKEN_FILE + '\"')); Start-Process -FilePath $env:VPN_PS_EXE -ArgumentList $a -Verb RunAs"
      : "$ErrorActionPreference='Stop'; $a = @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',('\"' + $env:VPN_HELPER_PS1 + '\"'),'-Port',$env:VPN_HELPER_PORT,'-TokenFile',('\"' + $env:VPN_HELPER_TOKEN_FILE + '\"')); Start-Process -FilePath $env:VPN_PS_EXE -ArgumentList $a";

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
            VPN_HELPER_TOKEN_FILE: tokenFilePath,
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
    await this.ensureHelperConnected(opts.runAsAdmin !== false, opts.binPath);

    const sock = this.socket;
    if (!sock || sock.destroyed) {
      throw new Error('Потеряно соединение с elevated TUN-хелпером.');
    }

    const killSwitchBlockRules =
      opts.killSwitchIps && opts.killSwitchIps.length > 0 ? buildWindowsScopedBlockRules(opts.killSwitchIps) : [];
    const killSwitchBlockChunks =
      opts.killSwitchIps && opts.killSwitchIps.length > 0 ? buildWindowsBlockChunks(opts.killSwitchIps) : [];
    const initPayload = JSON.stringify({
      binPath: fs.realpathSync(opts.binPath),
      configJson: JSON.stringify(opts.config),
      killSwitchBlockRules,
      killSwitchBlockChunks,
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
        const timer = setTimeout(finish, STOP_TIMEOUT_MS);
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
        const timer = setTimeout(finish, DISPOSE_TIMEOUT_MS);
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
