import type { BuilderState, ProxyStatus, VpnRecovery } from '../../shared/types';
import { setWizardBrowserProxyUpstream, stopWizardBrowserProxy } from '../externalBrowser';
import { recordNodeProbeResults, sortNodesByReputation } from '../nodeReputation';
import { probeNodesWithRust } from '../rustProbe';
import {
  activateProfile,
  createProfile,
  deleteInactiveProfile,
  getActiveProfileId,
  listProfiles,
  loadAllReadyProfiles,
  loadState,
  updateState,
} from '../store';
import type { MainContext } from './context';
import { isElevated } from './helpers';

export async function startVpnEngine(
  ctx: MainContext,
  state: BuilderState,
  useElevatedHelper: boolean,
  preferredPort?: number,
  profiles?: Awaited<ReturnType<typeof loadAllReadyProfiles>>
): Promise<number> {
  ctx.stopNodeHealth();
  const options = useElevatedHelper ? { useElevatedHelper } : undefined;
  const isAutoPersonal =
    !profiles && (!state.selectedNodeTag || state.selectedNodeTag === 'auto') && Array.isArray(state.nodes) && state.nodes.length > 1;
  if (isAutoPersonal && state.gcoreDomain && typeof probeNodesWithRust === 'function') {
    try {
      const ips = state.nodes.map(([ip]) => ip).filter(Boolean);
      const probe = await probeNodesWithRust(ips, state.gcoreDomain, 1200);
      if (probe.ok && probe.results.length > 0) {
        recordNodeProbeResults(probe.results);
        if (probe.fragmentRecommended) {
          ctx.emitLog('myvpn', 'Rust edge-probe: обнаружен DPI-сброс обычного ClientHello, фрагментация TLS проходит.', 'warn');
        } else {
          const okCount = probe.results.filter((r) => r.ok).length;
          ctx.emitLog('myvpn', `Rust edge-probe: быстрый тест ${okCount}/${probe.results.length} узлов за ${probe.elapsedMs} мс.`, 'info');
        }
      }
    } catch {
      // Never block VPN start if the optional native pre-probe fails
    }
  }
  const effectiveState = isAutoPersonal
    ? { ...state, nodes: sortNodesByReputation(state.nodes) }
    : state;
  const port = profiles
    ? await ctx.singbox.startCombined(profiles, state, preferredPort, options)
    : await ctx.singbox.startPersonal(effectiveState, preferredPort, options);
  if (state.killSwitch && !useElevatedHelper) {
    const pool = ctx.singbox.personalPool;
    if (!pool) throw new Error('Пул узлов недоступен для Kill Switch.');
    const killSwitchIps = [...new Set(pool.nodes.map((node) => node.ip))];
    const active = await ctx.killSwitch.enable(killSwitchIps, isElevated(), (m, lvl) => ctx.emitLog('myvpn', m, lvl));
    if (!active) {
      throw new Error('Не удалось включить системный Kill Switch. Проверьте права администратора и настройки фаервола.');
    }
  }
  return port;
}

function canUseElevatedTunHelper(ctx: MainContext, wantTun: boolean, elevated: boolean): boolean {
  return (
    wantTun &&
    !elevated &&
    typeof (ctx.singbox as unknown as { supportsElevatedTunHelper?: () => boolean }).supportsElevatedTunHelper ===
      'function' &&
    (ctx.singbox as unknown as { supportsElevatedTunHelper: () => boolean }).supportsElevatedTunHelper()
  );
}

export function scheduleReconnect(ctx: MainContext, combined: boolean): void {
  if (!ctx.desiredPersonal || ctx.reconnectTimer || ctx.cleanupPromise || ctx.cleanupDone) return;
  if (ctx.recovery?.scenario === 'process-exit') {
    ctx.recovery.session = ctx.personalSessionEpoch;
    ctx.recovery.attempt = Math.min(5, ctx.reconnectAttempts + 1);
    ctx.recovery.phase = ctx.reconnectAttempts >= 5 ? 'stopped' : 'retrying';
  }
  if (ctx.reconnectAttempts >= 5) {
    ctx.reconnecting = false;
    ctx.desiredPersonal = false;
    ctx.lastError =
      'Автопереподключение исчерпано (5 попыток). Запустите VPN вручную или восстановите системный прокси.';
    void ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
    ctx.emitProxyStatus();
    return;
  }
  ctx.reconnecting = true;
  const delay = Math.min(30000, 2000 * 2 ** ctx.reconnectAttempts++);
  ctx.reconnectTimer = setTimeout(() => {
    ctx.reconnectTimer = null;
    void ctx.serializePersonal(async () => {
      if (!ctx.desiredPersonal || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) return;
      try {
        const state = await loadState();
        ctx.syncLogSecrets(state);
        const wantTun = state.connectionMode === 'tun';
        const elevated = isElevated();
        const useHelper = canUseElevatedTunHelper(ctx, wantTun, elevated);
        if (wantTun && !elevated && !useHelper) {
          ctx.tunActive = false;
          ctx.desiredPersonal = false;
          if (ctx.recovery) ctx.recovery.phase = 'stopped';
          ctx.reconnecting = false;
          await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
          ctx.lastError = 'TUN-процесс остановился. Нажмите «Запустить мой VPN», чтобы снова включить TUN.';
          ctx.emitLog('myvpn', ctx.lastError, 'warn');
          ctx.emitProxyStatus();
          return;
        }
        const profiles = combined ? await loadAllReadyProfiles() : undefined;
        if (combined && (!profiles || profiles.length === 0)) {
          ctx.desiredPersonal = false;
          if (ctx.recovery) ctx.recovery.phase = 'stopped';
          ctx.reconnecting = false;
          ctx.tunActive = false;
          ctx.combinedActive = false;
          await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
          ctx.lastError = 'Нет готовых профилей для восстановления общего VPN.';
          ctx.emitLog('myvpn', ctx.lastError, 'warn');
          ctx.emitProxyStatus();
          return;
        }
        ctx.personalSessionEpoch++;
        const port = await startVpnEngine(ctx, state, useHelper, wantTun ? undefined : ctx.personalPort, profiles);
        if (!ctx.desiredPersonal || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
          ctx.tunActive = false;
          await ctx.singbox.stopPersonal().catch(() => {});
          return;
        }
        if (wantTun) {
          if (ctx.sysProxy.enabled) {
            await ctx.sysProxy.disable().then(
              () => {
                ctx.appliedSysProxyPort = null;
              },
              (err) => ctx.reportRestoreFailure(err)
            );
          }
          ctx.tunActive = true;
        } else {
          ctx.tunActive = false;
          if (!ctx.sysProxy.enabled || ctx.appliedSysProxyPort !== port) {
            await ctx.sysProxy.enable(port);
            ctx.appliedSysProxyPort = port;
          }
        }
        if (!ctx.desiredPersonal || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
          ctx.tunActive = false;
          await ctx.singbox.stopPersonal().catch(() => {});
          return;
        }
        if (!ctx.singbox.personal.isRunning) throw new Error('Процесс остановился при запуске.');
        ctx.personalPort = port;
        await ctx.startMonitoring();
        ctx.combinedActive = combined;
        const completedAttempt = ctx.reconnectAttempts;
        ctx.reconnectAttempts = 0;
        ctx.reconnecting = false;
        ctx.lastError = null;
        void ctx.verifyRecovery('process-exit', completedAttempt);
        ctx.emitLog('myvpn', 'Соединение с локальным прокси восстановлено.');
        ctx.emitProxyStatus();
      } catch (error) {
        ctx.lastError = error instanceof Error ? error.message : String(error);
        ctx.emitLog('myvpn', ctx.lastError, 'warn');
        if (!ctx.sysProxy.enabled) ctx.appliedSysProxyPort = null;
        await ctx.singbox.stopPersonal().catch(() => {});
        ctx.scheduleReconnect(combined);
        ctx.emitProxyStatus();
      }
    });
  }, delay);
  ctx.emitProxyStatus();
}

export async function startBootstrapInternal(
  ctx: MainContext
): Promise<{ ok: boolean; error?: string; status: ProxyStatus }> {
  if (ctx.cleanupPromise || ctx.cleanupDone) {
    return { ok: false, error: 'Приложение завершает работу.', status: ctx.getProxyStatus() };
  }
  if (ctx.singbox.bootstrap.isRunning && ctx.singbox.bootstrap.port !== null) {
    setWizardBrowserProxyUpstream(ctx.singbox.bootstrap.port);
    ctx.emitProxyStatus();
    return { ok: true, status: ctx.getProxyStatus() };
  }
  if (ctx.bootstrapStartPromise) {
    return ctx.bootstrapStartPromise;
  }
  const epoch = ctx.bootstrapEpoch;
  ctx.bootstrapStartPromise = (async () => {
    ctx.lastError = null;
    try {
      const port = await ctx.singbox.startBootstrap();
      if (ctx.cleanupPromise || ctx.cleanupDone) {
        ctx.clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        await ctx.singbox.stopBootstrap().catch(() => {});
        return { ok: false, error: 'Приложение завершает работу.', status: ctx.getProxyStatus() };
      }
      if (epoch !== ctx.bootstrapEpoch) {
        ctx.clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        await ctx.singbox.stopBootstrap().catch(() => {});
        return { ok: false, error: 'Запуск временного прокси отменён.', status: ctx.getProxyStatus() };
      }
      if (port === null) {
        ctx.clearBootstrapAutoStop();
        setWizardBrowserProxyUpstream(null);
        ctx.emitProxyStatus();
        return {
          ok: false,
          error: 'Временный ключ прокси не настроен.',
          status: ctx.getProxyStatus(),
        };
      }
      setWizardBrowserProxyUpstream(port);
      ctx.armBootstrapAutoStop();
      ctx.emitLog('browser', `Браузер мастера переключён на прокси регистрации (:${port})`, 'info');
      ctx.emitProxyStatus();
      return { ok: true, status: ctx.getProxyStatus() };
    } catch (err) {
      ctx.lastError = err instanceof Error ? err.message : String(err);
      ctx.clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      ctx.emitLog('bootstrap', `Ошибка запуска прокси владельца: ${ctx.lastError}`, 'error');
      ctx.emitProxyStatus();
      return { ok: false, error: ctx.lastError, status: ctx.getProxyStatus() };
    } finally {
      ctx.bootstrapStartPromise = null;
    }
  })();
  return ctx.bootstrapStartPromise;
}

export async function startMyVpnInternal(
  ctx: MainContext,
  failoverEpoch?: number
): Promise<{ ok: boolean; error?: string; status: ProxyStatus; state?: BuilderState }> {
  return ctx.serializePersonal(async () => {
    if (failoverEpoch !== undefined && ctx.personalSessionEpoch !== failoverEpoch) {
      return { ok: false, error: 'Состояние подключения изменилось.', status: ctx.getProxyStatus() };
    }
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', status: ctx.getProxyStatus() };
    }
    if (ctx.switching) {
      return { ok: false, error: 'Выполняется переключение VPN-профиля.', status: ctx.getProxyStatus() };
    }
    if (
      ctx.singbox.personal.isRunning &&
      (ctx.tunActive || (ctx.sysProxy.enabled && ctx.appliedSysProxyPort === ctx.singbox.personal.port))
    ) {
      return { ok: true, status: ctx.getProxyStatus() };
    }
    ctx.cancelReconnect();
    ctx.reconnectAttempts = 0;
    ctx.personalSessionEpoch++;
    ctx.desiredPersonal = true;
    ctx.combinedActive = false;
    ctx.lastError = null;
    let startupMode: VpnRecovery['mode'] = 'proxy';
    try {
      ctx.bootstrapEpoch++;
      ctx.clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      await ctx.singbox.stopBootstrap();
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      const state = await loadState();
      ctx.syncLogSecrets(state);
      const wantTun = state.connectionMode === 'tun';
      startupMode = wantTun ? 'tun' : 'proxy';
      const elevated = isElevated();
      const useHelper = canUseElevatedTunHelper(ctx, wantTun, elevated);
      if (wantTun && !elevated && !useHelper) {
        const reverted = await updateState({ connectionMode: 'proxy' });
        ctx.syncLogSecrets(reverted);
        ctx.tunActive = false;
        ctx.desiredPersonal = false;
        ctx.lastError = 'Для режима TUN требуются права администратора. Режим возвращён на системный прокси.';
        ctx.emitLog('myvpn', ctx.lastError, 'warn');
        ctx.emitProxyStatus();
        return { ok: false, error: ctx.lastError, status: ctx.getProxyStatus(), state: reverted };
      }
      const port = await startVpnEngine(
        ctx,
        state,
        useHelper,
        !wantTun && ctx.sysProxy.enabled ? ctx.personalPort : undefined
      );
      ctx.resetHandshakeErrors();
      ctx.autoStopTriggered = false;
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      ctx.personalPort = port;
      if (wantTun) {
        if (ctx.sysProxy.enabled) {
          await ctx.sysProxy.disable().then(
            () => {
              ctx.appliedSysProxyPort = null;
            },
            (err) => ctx.reportRestoreFailure(err)
          );
        }
        ctx.tunActive = true;
      } else {
        ctx.tunActive = false;
        if (!ctx.sysProxy.enabled || ctx.appliedSysProxyPort !== port) {
          await ctx.sysProxy.enable(port);
          ctx.appliedSysProxyPort = port;
        }
      }
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      if (!ctx.singbox.personal.isRunning) throw new Error('Личный VPN остановился при запуске.');
      await ctx.startMonitoring();
      if (failoverEpoch === undefined) ctx.failoverProfileTriedIds.clear();
      else void ctx.verifyRecovery('backup-route');
      ctx.emitLog(
        'myvpn',
        wantTun
          ? `Личный VPN запущен в режиме TUN${state.killSwitch ? ' + Kill Switch' : ''} (локальный mixed :${port})`
          : `Личный VPN запущен и включён системный прокси (127.0.0.1:${port})`,
        'info'
      );
      ctx.emitProxyStatus();
      return { ok: true, status: ctx.getProxyStatus() };
    } catch (err) {
      ctx.tunActive = false;
      ctx.lastError = err instanceof Error ? err.message : String(err);
      ctx.desiredPersonal = false;
      let protect = false;
      try {
        protect = !!(await loadState()).protectSystemProxy;
      } catch {
        /* state unavailable */
      }
      if (!protect) {
        await ctx.sysProxy.disable().then(
          () => {
            ctx.appliedSysProxyPort = null;
          },
          (e) => ctx.reportRestoreFailure(e)
        );
      } else if (!ctx.sysProxy.enabled) {
        ctx.appliedSysProxyPort = null;
      }
      await ctx.singbox.stopPersonal().catch(() => {});
      await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
      ctx.recordRecovery(
        /EADDRINUSE|address already in use/i.test(ctx.lastError ?? '') ? 'port-busy' : 'startup',
        'stopped',
        startupMode
      );
      ctx.emitLog('myvpn', `Ошибка запуска личного VPN: ${ctx.lastError}`, 'error');
      ctx.emitProxyStatus();
      return { ok: false, error: ctx.lastError, status: ctx.getProxyStatus() };
    }
  });
}

export async function stopMyVpnInternal(
  ctx: MainContext,
  expectedSession?: number,
  reason?: string
): Promise<ProxyStatus> {
  return ctx.serializePersonal(async () => {
    if (ctx.switching || (expectedSession !== undefined && expectedSession !== ctx.personalSessionEpoch)) {
      return ctx.getProxyStatus();
    }
    ctx.desiredPersonal = false;
    ctx.personalSessionEpoch++;
    ctx.tunActive = false;
    ctx.combinedActive = false;
    ctx.resetHandshakeErrors();
    ctx.autoStopTriggered = false;
    ctx.cancelReconnect();
    ctx.transferCheckAbort?.abort();
    ctx.speedTestAbort?.abort();
    ctx.stopNodeHealth();
    ctx.trafficMonitor.stop();
    ctx.lastError = reason ?? null;
    try {
      await ctx.sysProxy.disable();
      ctx.appliedSysProxyPort = null;
    } catch (error) {
      // Keep the listener alive while the OS may still be pointing at it.
      ctx.reportRestoreFailure(error);
      ctx.emitProxyStatus();
      return ctx.getProxyStatus();
    }
    await ctx.singbox.stopPersonal();
    await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl));
    ctx.cachedTrafficLine = '';
    ctx.personalPort = undefined;
    ctx.emitLog('myvpn', 'Личный VPN и системный прокси остановлены', 'info');
    ctx.emitProxyStatus();
    return ctx.getProxyStatus();
  });
}

export async function startCombinedInternal(
  ctx: MainContext,
  failoverEpoch?: number
): Promise<{ ok: boolean; error?: string; status: ProxyStatus; profilesUsed?: number }> {
  return ctx.serializePersonal(async () => {
    if (failoverEpoch !== undefined && ctx.personalSessionEpoch !== failoverEpoch) {
      return { ok: false, error: 'Состояние подключения изменилось.', status: ctx.getProxyStatus() };
    }
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.', status: ctx.getProxyStatus() };
    }
    if (ctx.switching) {
      return { ok: false, error: 'Выполняется переключение VPN-профиля.', status: ctx.getProxyStatus() };
    }
    ctx.cancelReconnect();
    ctx.reconnectAttempts = 0;
    ctx.personalSessionEpoch++;
    ctx.desiredPersonal = true;
    ctx.lastError = null;
    try {
      ctx.bootstrapEpoch++;
      ctx.clearBootstrapAutoStop();
      setWizardBrowserProxyUpstream(null);
      await ctx.singbox.stopBootstrap();
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      const readyProfiles = await loadAllReadyProfiles();
      if (readyProfiles.length === 0) {
        ctx.desiredPersonal = false;
        return { ok: false, error: 'Нет готовых профилей для запуска общего VPN.', status: ctx.getProxyStatus() };
      }
      const activeState = await loadState();
      ctx.syncLogSecrets(activeState);
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      const wantTun = activeState.connectionMode === 'tun';
      const elevated = isElevated();
      const useHelper = canUseElevatedTunHelper(ctx, wantTun, elevated);
      if (wantTun && !elevated && !useHelper) {
        ctx.desiredPersonal = false;
        return { ok: false, error: 'Для режима TUN требуются права администратора.', status: ctx.getProxyStatus() };
      }
      const port = await startVpnEngine(
        ctx,
        activeState,
        useHelper,
        !wantTun && ctx.sysProxy.enabled ? ctx.personalPort : undefined,
        readyProfiles
      );
      ctx.resetHandshakeErrors();
      ctx.autoStopTriggered = false;
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      ctx.personalPort = port;
      ctx.combinedActive = true;
      if (wantTun) {
        if (ctx.sysProxy.enabled) {
          await ctx.sysProxy.disable().then(
            () => {
              ctx.appliedSysProxyPort = null;
            },
            (err) => ctx.reportRestoreFailure(err)
          );
        }
        ctx.tunActive = true;
      } else {
        ctx.tunActive = false;
        if (!ctx.sysProxy.enabled || ctx.appliedSysProxyPort !== port) {
          await ctx.sysProxy.enable(port);
          ctx.appliedSysProxyPort = port;
        }
      }
      if (ctx.cleanupPromise || ctx.cleanupDone) throw new Error('Приложение завершает работу.');
      if (!ctx.singbox.personal.isRunning) throw new Error('Общий VPN остановился при запуске.');
      await ctx.startMonitoring();
      if (failoverEpoch === undefined) ctx.failoverProfileTriedIds.clear();
      else void ctx.verifyRecovery('backup-route');
      ctx.emitLog('myvpn', `Общий VPN запущен (объединено аккаунтов: ${readyProfiles.length}, порт :${port})`, 'info');
      ctx.emitProxyStatus();
      return { ok: true, status: ctx.getProxyStatus(), profilesUsed: readyProfiles.length };
    } catch (err) {
      ctx.tunActive = false;
      ctx.combinedActive = false;
      ctx.desiredPersonal = false;
      ctx.lastError = err instanceof Error ? err.message : String(err);
      let protect = false;
      try {
        protect = !!(await loadState()).protectSystemProxy;
      } catch {
        /* state unavailable */
      }
      if (!protect) {
        await ctx.sysProxy.disable().then(
          () => {
            ctx.appliedSysProxyPort = null;
          },
          (e) => ctx.reportRestoreFailure(e)
        );
      } else if (!ctx.sysProxy.enabled) {
        ctx.appliedSysProxyPort = null;
      }
      await ctx.singbox.stopPersonal().catch(() => {});
      await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
      ctx.emitLog('myvpn', `Ошибка запуска общего VPN: ${ctx.lastError}`, 'error');
      ctx.emitProxyStatus();
      return { ok: false, error: ctx.lastError, status: ctx.getProxyStatus() };
    }
  });
}

export async function changeProfileInternal(
  ctx: MainContext,
  id?: string,
  fromFailover = false,
  removeActiveId?: string
): Promise<{ ok: boolean; error?: string }> {
  if (
    ctx.switching ||
    ctx.pendingCalls ||
    ctx.deploying ||
    ctx.gcoreSetupInProgress ||
    ctx.loginInProgress ||
    (ctx.failoverInProgress && !fromFailover) ||
    ctx.updateDownloadInFlight ||
    ctx.relaunchingElevated ||
    ctx.cleanupPromise ||
    ctx.cleanupDone
  ) {
    return { ok: false, error: 'Дождитесь завершения текущей операции.' };
  }
  ctx.switching = true;
  try {
    try {
      if (removeActiveId !== undefined) {
        if (removeActiveId !== getActiveProfileId()) throw new Error('Текущий профиль изменился.');
        const other = (await listProfiles()).filter(profile => profile.id !== removeActiveId);
        id = (other.find(profile => profile.ready) ?? other[0])?.id;
      }
      if (id !== undefined && !(await listProfiles()).some((profile) => profile.id === id)) {
        return { ok: false, error: 'Профиль не найден.' };
      }
      if (id === getActiveProfileId()) return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
    ctx.desiredPersonal = false;
    ctx.personalSessionEpoch++;
    ctx.bootstrapEpoch++;
    ctx.tunActive = false;
    ctx.combinedActive = false;
    ctx.resetHandshakeErrors();
    ctx.autoStopTriggered = false;
    if (!fromFailover) ctx.failoverProfileTriedIds.clear();
    ctx.cachedTrafficLine = '';
    ctx.lastLeakTest = null;
    ctx.lastNodeTests = [];
    ctx.cancelReconnect();
    ctx.transferCheckAbort?.abort();
    ctx.speedTestAbort?.abort();
    ctx.stopNodeHealth();
    ctx.trafficMonitor.stop();
    await ctx.personalQueue;
    await ctx.telegramQueue;
    ctx.clearBootstrapAutoStop();
    await ctx.sysProxy.disable();
    ctx.appliedSysProxyPort = null;
    await ctx.singbox.stopAll();
    await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
    stopWizardBrowserProxy();
    ctx.lastOAuthUrl = null;
    ctx.personalPort = undefined;
    ctx.tgProxyLanEnabled = false;
    ctx.reconnectAttempts = 0;
    ctx.lastError = null;
    if (id === undefined) await createProfile();
    else await activateProfile(id);
    if (removeActiveId) {
      try {
        if (!await deleteInactiveProfile(removeActiveId)) {
          ctx.emitLog('app', 'Профиль удалён из списка, часть локальных файлов занята.', 'warn');
        }
      } catch {
        await activateProfile(removeActiveId);
        throw new Error(ctx.cachedLocale === 'en' ? 'Close the setup browser and retry.' : 'Закройте браузер мастера и повторите попытку.');
      }
    }
    ctx.lastCombinedSubUrl = null;
    ctx.appInitialized = false;
    ctx.invalidateLogSecretsCache();
    ctx.emitProxyStatus();
    // Main-process reload is allowed even with renderer navigation blocked.
    setTimeout(() => {
      if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.webContents.reload();
    }, 0);
    return { ok: true };
  } catch (error) {
    ctx.emitProxyStatus();
    return { ok: false, error: String(error) };
  } finally {
    ctx.switching = false;
  }
}
