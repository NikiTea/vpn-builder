import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import type { ElevatedTunProcess } from '../elevatedTun';
import {
  StartCancelledError,
  type LogCallback,
  type SingboxInstanceName,
  type UnexpectedExitCallback,
} from './types';

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      if (!port) {
        srv.close(() => reject(new Error('Не удалось получить свободный порт')));
        return;
      }
      srv.close(() => resolve(port));
    });
  });
}

export async function allocateVpnPorts(preferredPort?: number): Promise<[number, number, number]> {
  const ports: number[] = preferredPort ? [preferredPort] : [];
  const listeners: net.Server[] = [];
  try {
    while (ports.length < 3) {
      const listener = net.createServer();
      listener.unref();
      await new Promise<void>((resolve, reject) => {
        listener.once('error', reject);
        listener.listen(0, '127.0.0.1', resolve);
      });
      listeners.push(listener);
      const address = listener.address();
      if (!address || typeof address === 'string') throw new Error('Не удалось выделить локальный порт.');
      if (!ports.includes(address.port)) ports.push(address.port);
      if (listeners.length > 6) throw new Error('Не удалось выделить разные локальные порты.');
    }
    return [ports[0], ports[1], ports[2]];
  } finally {
    await Promise.all(listeners.map((listener) => new Promise<void>((resolve) => listener.close(() => resolve()))));
  }
}

export async function waitForListener(port: number, running: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && running()) {
    const ready = await new Promise<boolean>((resolve) => {
      let done = false;
      const socket = net.createConnection({ host: '127.0.0.1', port });
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        socket.destroy();
        resolve(ok);
      };
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.setTimeout(300, () => finish(false));
    });
    if (ready && running()) return;
    if (!running()) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Локальный порт sing-box не начал принимать соединения.');
}

export function getSingboxBinaryPath(): string {
  const binName = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin', binName);
  }
  const subDir =
    process.platform === 'win32'
      ? 'win-x64'
      : process.platform === 'darwin'
        ? process.arch === 'arm64'
          ? 'mac-arm64'
          : 'mac-x64'
        : process.arch === 'arm64'
          ? 'linux-arm64'
          : 'linux-x64';
  return path.join(app.getAppPath(), 'resources', 'bin', subDir, binName);
}

export class SingboxProcess {
  private proc: ChildProcess | null = null;
  private elevatedProc: ElevatedTunProcess | null = null;
  private generation = 0;
  private readonly stoppedChildren = new WeakSet<ChildProcess>();
  public port: number | null = null;

  constructor(
    private readonly name: SingboxInstanceName,
    private readonly onLog: LogCallback,
    private readonly onUnexpectedExit?: UnexpectedExitCallback
  ) {}

  get isRunning(): boolean {
    if (this.elevatedProc?.isRunning) return true;
    return this.proc !== null && !this.proc.killed && this.proc.exitCode === null && this.proc.signalCode === null;
  }

  get helperKillSwitchActive(): boolean {
    return this.elevatedProc?.killSwitchActive === true;
  }

  private async terminateChild(child: ChildProcess): Promise<void> {
    this.stoppedChildren.add(child);
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    await new Promise<void>((resolve) => {
      let done = false;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (!done) {
          done = true;
          if (killTimer) clearTimeout(killTimer);
          child.removeListener('exit', finish);
          resolve();
        }
      };
      child.once('exit', finish);
      try {
        child.kill();
      } catch {
        finish();
        return;
      }
      killTimer = setTimeout(() => {
        try {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
        finish();
      }, 1500);
    });
  }

  async start(config: Record<string, unknown>, port: number, listenerTimeoutMs = 4000): Promise<number> {
    const myGen = ++this.generation;
    const prevChild = this.proc;
    this.proc = null;
    this.port = null;
    if (prevChild) {
      await this.terminateChild(prevChild);
    }
    if (myGen !== this.generation) {
      throw new StartCancelledError(this.name);
    }

    const binPath = getSingboxBinaryPath();
    if (!fs.existsSync(binPath)) {
      throw new Error(
        `Не найден бинарник sing-box: ${binPath}. Выполните "node scripts/fetch-singbox.mjs".`
      );
    }

    const configJson = JSON.stringify(config);
    const child = spawn(binPath, ['run', '-c', 'stdin'], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let lastStderr = '';
    let started = false;
    let exitReported = false;
    const startState: { failure: Error | null } = { failure: null };

    const reportUnexpectedExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (exitReported || !started || this.stoppedChildren.has(child)) return;
      exitReported = true;
      this.onUnexpectedExit?.(this.name, code, signal);
    };

    const formatStderrDetail = () => {
      const line = lastStderr.split(/\r?\n/).filter(Boolean).pop();
      return line ? `: ${line}` : '';
    };

    child.stdin?.on('error', () => {});
    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});
    child.stdout?.on('data', (d: Buffer) => {
      const txt = d.toString('utf8').trim();
      if (txt) this.onLog(`[${this.name}] ${txt}`, 'info');
    });
    child.stderr?.on('data', (d: Buffer) => {
      const txt = d.toString('utf8').trim();
      if (txt) {
        lastStderr = txt;
        this.onLog(`[${this.name}] ${txt}`, txt.includes('FATAL') || txt.includes('ERROR') ? 'error' : 'warn');
      }
    });

    if (myGen !== this.generation) {
      child.on('error', () => {});
      await this.terminateChild(child);
      throw new StartCancelledError(this.name);
    }

    this.proc = child;
    this.port = port;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve();
        }
      }, 650);

      child.once('error', (err) => {
        clearTimeout(timer);
        if (!started && !startState.failure) {
          startState.failure = err;
        }
        if (this.proc === child) {
          this.proc = null;
          this.port = null;
        }
        if (!settled) {
          settled = true;
          reject(
            myGen !== this.generation || this.stoppedChildren.has(child)
              ? new StartCancelledError(this.name)
              : err
          );
        } else if (started && !this.stoppedChildren.has(child)) {
          this.onLog(`[${this.name}] ошибка процесса: ${err.message}`, 'error');
          reportUnexpectedExit(null, null);
        }
      });

      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        const exitErr = new Error(
          `sing-box (${this.name}) завершился сразу с кодом ${code ?? signal ?? 'unknown'}${formatStderrDetail()}`
        );
        if (!started && !startState.failure) {
          startState.failure = exitErr;
        }
        if (this.proc === child) {
          this.proc = null;
          this.port = null;
        }
        if (!settled) {
          settled = true;
          reject(
            myGen !== this.generation || this.stoppedChildren.has(child)
              ? new StartCancelledError(this.name)
              : exitErr
          );
        } else if (started && !this.stoppedChildren.has(child)) {
          this.onLog(
            `[${this.name}] неожиданно завершился (код ${code ?? signal ?? 'unknown'})`,
            'error'
          );
          reportUnexpectedExit(code, signal);
        } else if (this.stoppedChildren.has(child)) {
          this.onLog(`[${this.name}] остановлен (код ${code ?? signal ?? 0})`, 'info');
        }
      });

      try {
        if (child.stdin && !child.stdin.destroyed) {
          child.stdin.write(configJson, 'utf8');
          child.stdin.end();
        }
      } catch {
        // handled by child error/exit listeners
      }
    });

    if (myGen !== this.generation) {
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
      }
      await this.terminateChild(child);
      throw new StartCancelledError(this.name);
    }

    try {
      await waitForListener(
        port,
        () => myGen === this.generation && this.proc === child && this.isRunning,
        listenerTimeoutMs
      );
    } catch (error) {
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
      }
      await this.terminateChild(child);
      if (myGen !== this.generation) {
        throw new StartCancelledError(this.name);
      }
      if (startState.failure) {
        throw startState.failure;
      }
      const detail = formatStderrDetail();
      if (detail && error instanceof Error) {
        throw new Error(`${error.message}${detail}`);
      }
      throw error;
    }

    if (myGen !== this.generation || this.proc !== child || !this.isRunning) {
      if (this.proc === child) {
        this.proc = null;
        this.port = null;
      }
      await this.terminateChild(child);
      if (myGen !== this.generation) {
        throw new StartCancelledError(this.name);
      }
      throw startState.failure ?? new Error(`sing-box (${this.name}) завершился во время запуска${formatStderrDetail()}`);
    }

    started = true;
    const inbounds = Array.isArray(config.inbounds) ? config.inbounds : [];
    const firstInbound = inbounds[0] as Record<string, unknown> | undefined;
    const bindHost = firstInbound?.listen === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
    this.onLog(`[${this.name}] запущен на ${bindHost}:${port}`, 'info');
    return port;
  }

  async startElevated(
    config: Record<string, unknown>,
    port: number,
    killSwitchIps: string[] = [],
    listenerTimeoutMs = 4000
  ): Promise<number> {
    const myGen = ++this.generation;
    const prevChild = this.proc;
    this.proc = null;
    this.port = null;
    if (prevChild) await this.terminateChild(prevChild);
    if (myGen !== this.generation) {
      throw new StartCancelledError(this.name);
    }

    const binPath = getSingboxBinaryPath();
    if (!fs.existsSync(binPath)) {
      throw new Error(
        `Не найден бинарник sing-box: ${binPath}. Выполните "node scripts/fetch-singbox.mjs".`
      );
    }

    let helper = this.elevatedProc;
    if (!helper?.hasActiveHelper) {
      if (helper) await helper.dispose().catch(() => {});
      const { ElevatedTunProcess } = await import('../elevatedTun');
      helper = new ElevatedTunProcess();
      this.elevatedProc = helper;
    }
    try {
      const startedPort = await helper.start({
        binPath,
        config,
        listenPort: port,
        killSwitchIps,
        onLog: this.onLog,
        onUnexpectedExit: (code) => {
          if (this.elevatedProc === helper) {
            this.port = null;
            this.onUnexpectedExit?.(this.name, code, null);
          }
        },
        waitForListener: (p, running) =>
          waitForListener(p, () => myGen === this.generation && running(), listenerTimeoutMs),
      });
      if (myGen !== this.generation) {
        await helper.stop();
        if (this.elevatedProc === helper) {
          this.port = null;
        }
        throw new StartCancelledError(this.name);
      }
      this.port = startedPort;
      return startedPort;
    } catch (err) {
      if (this.elevatedProc === helper && !helper.hasActiveHelper) {
        this.elevatedProc = null;
      }
      this.port = null;
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.generation++;
    const child = this.proc;
    const elev = this.elevatedProc;
    this.proc = null;
    this.port = null;
    if (child) await this.terminateChild(child);
    if (elev) await elev.stop();
  }

  async dispose(): Promise<void> {
    this.generation++;
    const child = this.proc;
    const elev = this.elevatedProc;
    this.proc = null;
    this.elevatedProc = null;
    this.port = null;
    if (child) await this.terminateChild(child);
    if (elev) await elev.dispose();
  }
}
