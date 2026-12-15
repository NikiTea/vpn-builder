import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { app } from 'electron';
import type { BuilderState } from '../shared/types';
import { BOOTSTRAP_CONFIG, type BootstrapConfig } from './bootstrap.generated';

export type LogCallback = (msg: string, level?: 'info' | 'warn' | 'error') => void;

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

  const vlessOutbounds = state.nodes.map(([ip, name], idx) =>
    buildVlessOutbound(
      name || `node-${idx + 1}`,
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

  const vlessOutbounds = state.nodes.map(([ip, name], idx) =>
    buildVlessOutbound(
      name || `node-${idx + 1}`,
      ip,
      443,
      state.vlUUID,
      gcoreHost,
      gcoreHost,
      '/vl/gcore'
    )
  );
  const tags = vlessOutbounds.map((o) => String(o.tag));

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
  public port: number | null = null;

  constructor(private readonly name: string, private readonly onLog: LogCallback) {}

  get isRunning(): boolean {
    return this.proc !== null && !this.proc.killed;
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
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), 'utf8');

    const child = spawn(binPath, ['run', '-c', this.configPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = child;
    this.port = port;

    child.stdout?.on('data', (d: Buffer) => {
      const txt = d.toString('utf8').trim();
      if (txt) this.onLog(`[${this.name}] ${txt}`, 'info');
    });
    child.stderr?.on('data', (d: Buffer) => {
      const txt = d.toString('utf8').trim();
      if (txt) this.onLog(`[${this.name}] ${txt}`, txt.includes('FATAL') || txt.includes('ERROR') ? 'error' : 'warn');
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
        if (!settled) {
          settled = true;
          this.proc = null;
          this.port = null;
          reject(err);
        }
      });

      child.once('exit', (code) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          this.proc = null;
          this.port = null;
          reject(new Error(`sing-box (${this.name}) завершился сразу с кодом ${code}`));
        } else {
          this.proc = null;
          this.port = null;
          this.onLog(`[${this.name}] остановлен (код ${code})`, 'info');
        }
      });
    });

    this.onLog(`[${this.name}] запущен на 127.0.0.1:${port}`, 'info');
    return port;
  }

  async stop(): Promise<void> {
    if (!this.proc) {
      this.port = null;
      return;
    }
    const child = this.proc;
    this.proc = null;
    this.port = null;
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      child.once('exit', finish);
      child.kill();
      setTimeout(() => {
        try {
          if (!child.killed) child.kill('SIGKILL');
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

  constructor(private readonly onLog: LogCallback) {
    this.bootstrap = new SingboxProcess('bootstrap', onLog);
    this.personal = new SingboxProcess('personal', onLog);
    this.telegram = new SingboxProcess('telegram', onLog);
  }

  isBootstrapConfigured(): boolean {
    return BOOTSTRAP_CONFIG.enabled;
  }

  async startBootstrap(): Promise<number | null> {
    if (!BOOTSTRAP_CONFIG.enabled) {
      this.onLog('Временный ключ владельца не зашит (.env пуст) — режим прямого подключения', 'warn');
      return null;
    }
    const port = await getFreePort();
    const cfg = buildBootstrapSingboxConfig(port, BOOTSTRAP_CONFIG);
    return this.bootstrap.start(cfg, port);
  }

  async stopBootstrap(): Promise<void> {
    await this.bootstrap.stop();
  }

  async startPersonal(state: BuilderState): Promise<number> {
    const port = await getFreePort();
    const cfg = buildPersonalSingboxConfig(port, state);
    return this.personal.start(cfg, port);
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
