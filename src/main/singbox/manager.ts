import crypto from 'node:crypto';
import path from 'node:path';
import { app } from 'electron';
import { isNodeBlacklisted } from '../nodeReputation';
import type { BuilderState, RuleStatus } from '../../shared/types';
import {
  buildBootstrapSingboxConfig,
  buildPoolConfig,
  buildTelegramSocksConfig,
  createPool,
  runtimeBootstrapConfig,
  selectionMode,
} from './config';
import { allocateVpnPorts, getFreePort, SingboxProcess } from './process';
import { appsOnly, hasRemoteRules } from './routing';
import {
  StartCancelledError,
  type ActivePool,
  type LogCallback,
  type ReadyProfile,
  type UnexpectedExitCallback,
} from './types';

export class SingboxManager {
  public readonly bootstrap: SingboxProcess;
  public readonly personal: SingboxProcess;
  public readonly telegram: SingboxProcess;
  public ruleStatus?: RuleStatus;
  public personalPool?: ActivePool;
  public personalClashPort: number | null = null;
  public personalClashSecret: string | null = null;

  constructor(
    private readonly onLog: LogCallback,
    onUnexpectedExit?: UnexpectedExitCallback
  ) {
    this.bootstrap = new SingboxProcess('bootstrap', onLog, onUnexpectedExit);
    this.personal = new SingboxProcess('personal', onLog, onUnexpectedExit);
    this.telegram = new SingboxProcess('telegram', onLog, onUnexpectedExit);
  }

  private recordRules(state: BuilderState, fallback: boolean): void {
    const remote = fallback ? 'unavailable' : 'active';
    this.ruleStatus = {
      ads: state.adBlock ? remote : 'off',
      geoIp: state.splitMode === 'foreign' && !appsOnly(state) ? remote : 'off',
    };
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
        if (err instanceof StartCancelledError) throw err;
        lastErr = err;
      }
    }
    throw lastErr;
  }

  async stopBootstrap(): Promise<void> {
    await this.bootstrap.stop();
  }

  supportsElevatedTunHelper(): boolean {
    return process.platform === 'win32';
  }

  async startPersonal(
    state: BuilderState,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean }
  ): Promise<number> {
    return this.startPool(state, undefined, preferredPort, opts);
  }

  async startCombined(
    profiles: ReadyProfile[],
    activeState: BuilderState,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean }
  ): Promise<number> {
    return this.startPool(activeState, profiles, preferredPort, opts);
  }

  private async startPool(
    state: BuilderState,
    profiles: ReadyProfile[] | undefined,
    preferredPort?: number,
    opts?: { useElevatedHelper?: boolean }
  ): Promise<number> {
    this.clearPool();
    const pool = createPool(state, profiles);
    const elevated = opts?.useElevatedHelper && this.supportsElevatedTunHelper();
    const usesRemoteRules = hasRemoteRules(state);
    const cacheFilePath = path.join(app.getPath('userData'), 'singbox-cache.db');
    const preferred =
      !elevated && preferredPort && Number.isInteger(preferredPort) && preferredPort >= 1024 && preferredPort <= 65535
        ? preferredPort
        : undefined;
    const start = async (fallback: boolean, portHint?: number) => {
      const [port, clashPort, probePort] = await allocateVpnPorts(portHint);
      const secret = crypto.randomBytes(32).toString('hex');
      const probe = { port: probePort, password: crypto.randomBytes(32).toString('hex') };
      const config = buildPoolConfig(
        port,
        state,
        pool,
        { port: clashPort, secret, probe },
        {
          cacheFilePath,
          excludedAutoIps: new Set(pool.filter(node => isNodeBlacklisted(node.ip)).map(node => node.ip)),
          disableRemoteRuleSets: fallback,
        }
      );
      const timeout = usesRemoteRules && !fallback ? 12_000 : 4000;
      const started = elevated
        ? await this.personal.startElevated(
            config,
            port,
            state.killSwitch ? [...new Set(pool.map((node) => node.ip))] : [],
            timeout
          )
        : await this.personal.start(config, port, timeout);
      this.personalClashPort = clashPort;
      this.personalClashSecret = secret;
      this.personalPool = {
        nodes: pool.map(({ tag, name, ip }) => ({ tag, name, ip })),
        mode: selectionMode(state, pool),
        probe,
      };
      this.recordRules(state, fallback);
      return started;
    };

    // Preserve the preferred-port retry and the existing remote rule fallback.
    for (let attempt = 0; ; attempt++) {
      try {
        return await start(false, attempt === 0 ? preferred : undefined);
      } catch (error) {
        if (
          error instanceof StartCancelledError ||
          (elevated && error instanceof Error && /прав администратора отмен/i.test(error.message))
        ) {
          throw error;
        }
        if (attempt === 0 && !elevated && (preferred || !profiles)) continue;
        if (!usesRemoteRules) throw error;
        this.onLog('[personal] Не удалось загрузить rule_set — пробуем запуск без удалённых правил...', 'warn');
        return start(true);
      }
    }
  }

  private clearPool(): void {
    this.ruleStatus = undefined;
    this.personalPool = undefined;
    this.personalClashPort = null;
    this.personalClashSecret = null;
  }

  async stopPersonal(): Promise<void> {
    this.clearPool();
    await this.personal.stop();
  }

  async startTelegramProxy(state: BuilderState, lanEnabled: boolean): Promise<number> {
    const preferredPort =
      state.tgProxyPort &&
      Number.isInteger(state.tgProxyPort) &&
      state.tgProxyPort >= 1024 &&
      state.tgProxyPort <= 65535
        ? state.tgProxyPort
        : 10808;
    const cfg = buildTelegramSocksConfig(preferredPort, state, lanEnabled);
    try {
      return await this.telegram.start(cfg, preferredPort);
    } catch (err) {
      if (err instanceof StartCancelledError) throw err;
      const fallbackPort = await getFreePort();
      const fallbackCfg = buildTelegramSocksConfig(fallbackPort, state, lanEnabled);
      return this.telegram.start(fallbackCfg, fallbackPort);
    }
  }

  async stopTelegramProxy(): Promise<void> {
    await this.telegram.stop();
  }

  async disposeAll(): Promise<void> {
    this.clearPool();
    await Promise.all([this.bootstrap.dispose(), this.personal.dispose(), this.telegram.dispose()]);
  }

  async stopAll(): Promise<void> {
    this.clearPool();
    await Promise.all([this.bootstrap.stop(), this.personal.stop(), this.telegram.stop()]);
  }
}
