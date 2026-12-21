import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import type { BuilderState } from '../shared/types';
import { BOOTSTRAP_CONFIG, type BootstrapConfig } from './bootstrap.generated';

function runtimeBootstrapConfig(): BootstrapConfig {
  const server = process.env.BOOTSTRAP_SERVER?.trim();
  const uuid = process.env.BOOTSTRAP_UUID?.trim();
  const sni = process.env.BOOTSTRAP_SNI?.trim();
  const port = Number(process.env.BOOTSTRAP_PORT || 443);
  if (server && uuid && sni && Number.isInteger(port) && port > 0 && port <= 65535) {
    return { enabled: true, server, uuid, sni, port, host: process.env.BOOTSTRAP_HOST?.trim() || sni, path: process.env.BOOTSTRAP_PATH?.trim() || '/vl/gcore' };
  }
  return BOOTSTRAP_CONFIG;
}

export type LogCallback = (msg: string, level?: 'info' | 'warn' | 'error') => void;
export type SingboxInstanceName = 'bootstrap' | 'personal' | 'telegram';
export type UnexpectedExitCallback = (
  name: SingboxInstanceName,
  code: number | null,
  signal: NodeJS.Signals | null
) => void;

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForListener(port: number, running: () => boolean): Promise<void> {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && running()) {
    const ready = await new Promise<boolean>(resolve => {
      const socket = net.createConnection({ host: '127.0.0.1', port });
      const finish = (ok: boolean) => { socket.destroy(); resolve(ok); };
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.setTimeout(300, () => finish(false));
    });
    if (ready && running()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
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

function buildVlessOutbound(
  tag: string,
  server: string,
  port: number,
  uuid: string,
  sni: string,
  host: string,
  wsPath: string
): Record<string, unknown> {
  return {
    type: 'vless',
    tag,
    server,
    server_port: port,
    uuid,
    tls: {
      enabled: true,
      server_name: sni,
      alpn: ['http/1.1'],
      utls: {
        enabled: true,
        fingerprint: 'chrome',
      },
    },
    transport: {
      type: 'ws',
      path: wsPath,
      headers: {
        Host: host,
      },
      max_early_data: 2560,
      early_data_header_name: 'Sec-WebSocket-Protocol',
    },
  };
}

export function buildBootstrapSingboxConfig(
  listenPort: number,
  cfg: BootstrapConfig
): Record<string, unknown> {
  return {
    log: { level: 'warn', timestamp: false },
    dns: {
      servers: [{ type: 'local', tag: 'local' }],
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: listenPort,
      },
    ],
    outbounds: [
      buildVlessOutbound(
        'bootstrap-proxy',
        cfg.server,
        cfg.port,
        cfg.uuid,
        cfg.sni,
        cfg.host,
        cfg.path
      ),
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      default_domain_resolver: 'local',
      rules: [
        { action: 'sniff' },
        { ip_is_private: true, action: 'route', outbound: 'direct' },
      ],
      final: 'bootstrap-proxy',
    },
  };
}

export function buildPersonalSingboxConfig(
  listenPort: number,
  state: BuilderState
): Record<string, unknown> {
  const gcoreHost = state.gcoreDomain?.trim() || '';
  if (!gcoreHost) {
    throw new Error('Gcore-домен не задан в настройках');
  }
  if (!state.nodes || state.nodes.length === 0) {
    throw new Error('Список Gcore IP пуст');
  }

  const vlessOutbounds = state.nodes.map(([ip], idx) =>
    buildVlessOutbound(
      `node-${idx + 1}`,
      ip,
      443,
      state.vlUUID,
      gcoreHost,
      gcoreHost,
      '/vl/gcore'
    )
  );
  const tags = vlessOutbounds.map((o) => String(o.tag));

  return {
    log: { level: 'warn', timestamp: false },
    dns: {
      servers: [{ type: 'local', tag: 'local' }],
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: listenPort,
      },
    ],
    outbounds: [
      {
        type: 'urltest',
        tag: 'auto',
        outbounds: tags,
        url: 'https://www.gstatic.com/generate_204',
        interval: '3m',
        tolerance: 50,
      },
      ...vlessOutbounds,
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      default_domain_resolver: 'local',
      rules: [
        { action: 'sniff' },
        { ip_is_private: true, action: 'route', outbound: 'direct' },
      ],
      final: 'auto',
    },
  };
}

export function buildTelegramSocksConfig(
  listenPort: number,
  state: BuilderState,
  lanEnabled: boolean
): Record<string, unknown> {
  const gcoreHost = state.gcoreDomain?.trim() || '';
  if (!gcoreHost) {
    throw new Error('Gcore-домен не задан в настройках');
  }
  if (!state.nodes || state.nodes.length === 0) {
    throw new Error('Список Gcore IP пуст');
  }

  const vlessOutbounds = state.nodes.map(([ip], idx) =>
    buildVlessOutbound(
      `node-${idx + 1}`,
      ip,
      443,
      state.vlUUID,
      gcoreHost,
      gcoreHost,
      '/vl/gcore'
    )
  );
  const tags = vlessOutbounds.map((o) => String(o.tag));

  if (lanEnabled && (!state.tgProxyUser || !state.tgProxyPass)) {
    throw new Error('Для доступа из локальной сети обязательны логин и пароль.');
  }
  const inbound: Record<string, unknown> = {
    type: 'socks',
    tag: 'tg-socks-in',
    listen: lanEnabled ? '0.0.0.0' : '127.0.0.1',
    listen_port: listenPort,
  };
  if (state.tgProxyUser && state.tgProxyPass) {
    inbound.users = [
      {
        username: state.tgProxyUser,
        password: state.tgProxyPass,
      },
    ];
  }

  return {
    log: { level: 'warn', timestamp: false },
    dns: {
      servers: [{ type: 'local', tag: 'local' }],
    },
    inbounds: [inbound],
    outbounds: [
      {
        type: 'urltest',
        tag: 'auto',
        outbounds: tags,
        url: 'https://www.gstatic.com/generate_204',
        interval: '3m',
        tolerance: 50,
      },
      ...vlessOutbounds,
      { type: 'direct', tag: 'direct' },
    ],
    route: {
      default_domain_resolver: 'local',
      rules: [
        { action: 'sniff' },
        { ip_is_private: true, action: 'route', outbound: 'direct' },
      ],
      final: 'auto',
    },
  };
}

class SingboxProcess {
  private proc: ChildProcess | null = null;
  private configPath: string | null = null;
  private readonly stoppedChildren = new WeakSet<ChildProcess>();
  public port: number | null = null;

  constructor(
    private readonly name: SingboxInstanceName,
    private readonly onLog: LogCallback,
    private readonly onUnexpectedExit?: UnexpectedExitCallback
  ) {}

  get isRunning(): boolean {
    return this.proc !== null && !this.proc.killed && this.proc.exitCode === null && this.proc.signalCode === null;
  }

  async start(config: Record<string, unknown>, port: number): Promise<number> {
    await this.stop();
    const binPath = getSingboxBinaryPath();
    if (!fs.existsSync(binPath)) {
      throw new Error(
        `Не найден бинарник sing-box: ${binPath}. Выполните "node scripts/fetch-singbox.mjs".`
      );
    }

    const cfgDir = path.join(app.getPath('userData'), 'singbox');
    fs.mkdirSync(cfgDir, { recursive: true });
    this.configPath = path.join(cfgDir, `${this.name}.json`);
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });

    let child: ChildProcess;
    try {
      child = spawn(binPath, ['run', '-c', this.configPath], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      if (this.configPath) {
        try { fs.rmSync(this.configPath, { force: true }); } catch { /* best effort */ }
        this.configPath = null;
      }
      throw err;
    }
    this.proc = child;
    this.port = port;

    let lastStderr = '';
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
        if (this.proc === child) {
          this.proc = null;
          this.port = null;
          if (this.configPath) { try { fs.rmSync(this.configPath, { force: true }); } catch { /* best effort */ } this.configPath = null; }
        }
        if (!settled) {
          settled = true;
          reject(err);
        } else if (!this.stoppedChildren.has(child)) {
          this.onLog(`[${this.name}] ошибка процесса: ${err.message}`, 'error');
          this.onUnexpectedExit?.(this.name, null, null);
        }
      });

      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        if (this.proc === child) {
          this.proc = null;
          this.port = null;
          if (this.configPath) { try { fs.rmSync(this.configPath, { force: true }); } catch { /* best effort */ } this.configPath = null; }
        }
        if (!settled) {
          settled = true;
          const detail = lastStderr ? `: ${lastStderr.split(/\r?\n/).pop()}` : '';
          reject(new Error(`sing-box (${this.name}) завершился сразу с кодом ${code ?? signal ?? 'unknown'}${detail}`));
        } else if (!this.stoppedChildren.has(child)) {
          this.onLog(
            `[${this.name}] неожиданно завершился (код ${code ?? signal ?? 'unknown'})`,
            'error'
          );
          this.onUnexpectedExit?.(this.name, code, signal);
        } else {
          this.onLog(`[${this.name}] остановлен (код ${code ?? signal ?? 0})`, 'info');
        }
      });
    });

    try { await waitForListener(port, () => this.proc === child && this.isRunning); }
    catch (error) { await this.stop(); throw error; }
    const inbounds = Array.isArray(config.inbounds) ? config.inbounds : [];
    const firstInbound = inbounds[0] as Record<string, unknown> | undefined;
    const bindHost = firstInbound?.listen === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
    this.onLog(`[${this.name}] запущен на ${bindHost}:${port}`, 'info');
    return port;
  }

  async stop(): Promise<void> {
    const child = this.proc;
    const configPath = this.configPath;
    this.configPath = null;
    if (configPath) { try { fs.rmSync(configPath, { force: true }); } catch { /* best effort */ } }
    if (!child) {
      this.port = null;
      return;
    }
    this.proc = null;
    this.port = null;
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
}

export class SingboxManager {
  public readonly bootstrap: SingboxProcess;
  public readonly personal: SingboxProcess;
  public readonly telegram: SingboxProcess;

  constructor(
    private readonly onLog: LogCallback,
    onUnexpectedExit?: UnexpectedExitCallback
  ) {
    this.bootstrap = new SingboxProcess('bootstrap', onLog, onUnexpectedExit);
    this.personal = new SingboxProcess('personal', onLog, onUnexpectedExit);
    this.telegram = new SingboxProcess('telegram', onLog, onUnexpectedExit);
  }

  isBootstrapConfigured(): boolean {
    return runtimeBootstrapConfig().enabled;
  }

  async startBootstrap(): Promise<number | null> {
    const bootstrapConfig = runtimeBootstrapConfig();
    if (!bootstrapConfig.enabled) {
      this.onLog('Временный ключ регистрации не настроен — режим прямого подключения', 'warn');
      return null;
    }
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const port = await getFreePort();
      const cfg = buildBootstrapSingboxConfig(port, bootstrapConfig);
      try {
        return await this.bootstrap.start(cfg, port);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  async stopBootstrap(): Promise<void> {
    await this.bootstrap.stop();
  }

  async startPersonal(state: BuilderState, preferredPort?: number): Promise<number> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const port = preferredPort ?? await getFreePort();
      const cfg = buildPersonalSingboxConfig(port, state);
      try {
        return await this.personal.start(cfg, port);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr;
  }

  async stopPersonal(): Promise<void> {
    await this.personal.stop();
  }

  async startTelegramProxy(state: BuilderState, lanEnabled: boolean): Promise<number> {
    const preferredPort = state.tgProxyPort && state.tgProxyPort >= 1024 && state.tgProxyPort <= 65535
      ? state.tgProxyPort
      : 10808;
    const cfg = buildTelegramSocksConfig(preferredPort, state, lanEnabled);
    try {
      return await this.telegram.start(cfg, preferredPort);
    } catch {
      const fallbackPort = await getFreePort();
      const fallbackCfg = buildTelegramSocksConfig(fallbackPort, state, lanEnabled);
      return this.telegram.start(fallbackCfg, fallbackPort);
    }
  }

  async stopTelegramProxy(): Promise<void> {
    await this.telegram.stop();
  }

  async stopAll(): Promise<void> {
    await Promise.all([this.bootstrap.stop(), this.personal.stop(), this.telegram.stop()]);
  }
}
