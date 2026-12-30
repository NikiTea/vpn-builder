import type { DpiAutoTuneAttempt, TlsFragmentMode, UtlsFingerprint } from '../../shared/types';
import { diagnoseConnectionPath } from '../gcoreTest';
import { inspectConnections, verifyTunnelTransfer } from '../netTests';
import { buildPersonalSingboxConfig, previewRoute, redactSingboxConfigForPreview } from '../singbox';
import { getActiveProfileId, loadState, updateState } from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';
import { detectLanIpv4, parseDomains } from '../services/helpers';

export function registerVpnIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  handle('myvpn:start', async () => ctx.startMyVpnInternal());
  handle('myvpn:stop', async () => ctx.stopMyVpnInternal());
  handle('myvpn:startCombined', async () => ctx.startCombinedInternal());

  handle('myvpn:retryRules', async (_event, sessionId: unknown) => {
    const current = ctx.getProxyStatus();
    if (
      !current.myVpnRunning ||
      current.reconnecting ||
      current.sessionId === undefined ||
      current.sessionId !== sessionId ||
      !current.rules ||
      !Object.values(current.rules).includes('unavailable')
    ) {
      return { ok: false, status: current, error: 'Подключение изменилось. Проверьте состояние VPN.' };
    }
    const stopped = await ctx.stopMyVpnInternal(current.sessionId);
    if (stopped.myVpnRunning || stopped.systemProxyEnabled || stopped.lastError) {
      return { ok: false, status: stopped, error: stopped.lastError || 'Не удалось перезапустить VPN.' };
    }
    const epoch = current.sessionId + 1;
    return current.combinedActive ? ctx.startCombinedInternal(epoch) : ctx.startMyVpnInternal(epoch);
  });

  handle('tgproxy:start', async (_e, lan = false) =>
    ctx.serializeTelegram(async () => {
      if (ctx.cleanupPromise || ctx.cleanupDone) {
        return {
          ok: false,
          error: 'Приложение завершает работу.',
          status: ctx.getProxyStatus(),
          state: await loadState(),
        };
      }
      ctx.lastError = null;
      const desiredLan = Boolean(lan);
      try {
        const currentState = await loadState();
        ctx.syncLogSecrets(currentState);
        const port = await ctx.singbox.startTelegramProxy(currentState, desiredLan);
        if (ctx.cleanupPromise || ctx.cleanupDone) {
          await ctx.singbox.stopTelegramProxy().catch(() => {});
          throw new Error('Приложение завершает работу.');
        }
        if (!ctx.singbox.telegram.isRunning) {
          throw new Error('Telegram SOCKS5-прокси остановился при запуске.');
        }
        ctx.tgProxyLanEnabled = desiredLan;
        const nextState = await updateState({ tgProxyLan: desiredLan, tgProxyPort: port });
        ctx.syncLogSecrets(nextState);
        const hostInfo = ctx.tgProxyLanEnabled
          ? `0.0.0.0:${port} (LAN IP: ${detectLanIpv4() || '127.0.0.1'})`
          : `127.0.0.1:${port}`;
        ctx.emitLog('myvpn', `Telegram SOCKS5-прокси запущен на ${hostInfo} (системный прокси ОС НЕ включается)`, 'info');
        ctx.emitProxyStatus();
        return { ok: true, status: ctx.getProxyStatus(), state: nextState };
      } catch (err) {
        ctx.tgProxyLanEnabled = false;
        ctx.lastError = err instanceof Error ? err.message : String(err);
        await ctx.singbox.stopTelegramProxy().catch(() => {});
        ctx.emitLog('myvpn', `Ошибка запуска Telegram SOCKS5: ${ctx.lastError}`, 'error');
        ctx.emitProxyStatus();
        return { ok: false, error: ctx.lastError, status: ctx.getProxyStatus(), state: await loadState() };
      }
    })
  );

  handle('tgproxy:stop', async () =>
    ctx.serializeTelegram(async () => {
      ctx.tgProxyLanEnabled = false;
      await ctx.singbox.stopTelegramProxy();
      ctx.emitLog('myvpn', 'Telegram SOCKS5-прокси остановлен', 'info');
      ctx.emitProxyStatus();
      return ctx.getProxyStatus();
    })
  );

  handle('myvpn:diagnosePath', async () => {
    const epoch = ctx.personalSessionEpoch;
    const profile = getActiveProfileId();
    const steps = await diagnoseConnectionPath(await loadState());
    if (profile !== getActiveProfileId() || epoch !== ctx.personalSessionEpoch) {
      throw new Error('Подключение изменилось. Повторите проверку.');
    }
    return steps;
  });

  handle('myvpn:diagnose', () => ctx.diagnoseConnection());
  handle('myvpn:verifyTransfer', (_e, autoDisconnect?: unknown) =>
    ctx.verifyTransfer(autoDisconnect === undefined ? true : Boolean(autoDisconnect))
  );

  handle('myvpn:autoTuneDpi', async () => {
    const initial = await loadState();
    if (!initial.gcoreDomain || !initial.securePath || !initial.nodes?.length) {
      return {
        ok: false,
        testedCount: 0,
        attempts: [],
        error: 'Сначала завершите настройку профиля (Cloudflare + Gcore + узлы).',
      };
    }

    const candidates: Array<{
      label: string;
      tlsFragment: TlsFragmentMode;
      utlsFingerprint: UtlsFingerprint;
      strictTls13: boolean;
    }> = [
      { label: 'Record + Chrome + TLS 1.3', tlsFragment: 'record', utlsFingerprint: 'chrome', strictTls13: true },
      { label: 'Off + Chrome + TLS 1.3', tlsFragment: 'off', utlsFingerprint: 'chrome', strictTls13: true },
      { label: 'Record + Firefox + TLS 1.2/1.3', tlsFragment: 'record', utlsFingerprint: 'firefox', strictTls13: false },
      { label: 'Off + Safari + TLS 1.2/1.3', tlsFragment: 'off', utlsFingerprint: 'safari', strictTls13: false },
    ];

    const wasRunning = Boolean(ctx.singbox.personal.isRunning || ctx.sysProxy.enabled || ctx.tunActive);
    const attempts: DpiAutoTuneAttempt[] = [];
    ctx.emitLog('myvpn', 'Автоподбор DPI: изолированная проверка 4 режимов (без изменения системного прокси)…', 'info');

    if (wasRunning) {
      await ctx.stopMyVpnInternal().catch(() => {});
    }

    let winner: {
      candidate: (typeof candidates)[number];
      latencyMs?: number;
    } | null = null;

    try {
      for (const candidate of candidates) {
        if (ctx.cleanupPromise || ctx.cleanupDone) break;
        ctx.emitLog('myvpn', `Автоподбор DPI: пробуем ${candidate.label}…`, 'info');
        const testState = {
          ...initial,
          tlsFragment: candidate.tlsFragment,
          utlsFingerprint: candidate.utlsFingerprint,
          strictTls13: candidate.strictTls13,
          connectionMode: 'proxy' as const,
          killSwitch: false,
        };
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 10_000);
        try {
          await ctx.singbox.stopPersonal().catch(() => {});
          const port = await ctx.singbox.startPersonal(testState);
          const check = await verifyTunnelTransfer(port, ac.signal);
          if (check.ok) {
            attempts.push({
              ...candidate,
              ok: true,
              latencyMs: check.latencyMs,
            });
            winner = { candidate, latencyMs: check.latencyMs };
            break;
          }
          attempts.push({
            ...candidate,
            ok: false,
            latencyMs: check.latencyMs,
            error: check.error || 'Проверка передачи 1 МБ не прошла.',
          });
        } catch (err) {
          attempts.push({
            ...candidate,
            ok: false,
            error: ac.signal.aborted
              ? 'Таймаут проверки (10 с).'
              : err instanceof Error
                ? err.message
                : String(err),
          });
        } finally {
          clearTimeout(timer);
          await ctx.singbox.stopPersonal().catch(() => {});
        }
      }
    } finally {
      await ctx.singbox.stopPersonal().catch(() => {});
    }

    if (winner) {
      const { candidate, latencyMs } = winner;
      const finalState = await updateState({
        tlsFragment: candidate.tlsFragment,
        utlsFingerprint: candidate.utlsFingerprint,
        strictTls13: candidate.strictTls13,
      });
      if (wasRunning) {
        await ctx.startMyVpnInternal().catch(() => {});
      }
      ctx.emitLog(
        'myvpn',
        `Автоподбор DPI: найден рабочий режим — ${candidate.label} (${latencyMs ?? 0} мс).`,
        'info'
      );
      return {
        ok: true,
        applied: {
          tlsFragment: candidate.tlsFragment,
          utlsFingerprint: candidate.utlsFingerprint,
          strictTls13: candidate.strictTls13,
        },
        latencyMs,
        testedCount: attempts.length,
        attempts,
        state: finalState,
        status: ctx.getProxyStatus(),
      };
    }

    if (wasRunning) {
      await ctx.startMyVpnInternal().catch(() => {});
    }
    ctx.emitLog('myvpn', 'Автоподбор DPI: ни один из 4 режимов не прошёл тест 1 МБ, настройки сохранены без изменений.', 'warn');
    return {
      ok: false,
      testedCount: attempts.length,
      attempts,
      state: await loadState(),
      status: ctx.getProxyStatus(),
      error: 'Ни один из режимов не прошёл проверку 1 МБ. Попробуйте сменить Clean IP или проверить Gcore.',
    };
  });

  handle('myvpn:previewRoute', async (_event, domain: unknown, application: unknown, draft: unknown) => {
    if (
      typeof domain !== 'string' ||
      typeof application !== 'string' ||
      application.length > 260 ||
      !draft ||
      typeof draft !== 'object'
    ) {
      throw new Error('Укажите сайт и приложение.');
    }
    const state = await loadState();
    const raw = draft as Record<string, unknown>;
    return previewRoute(
      {
        ...state,
        directDomains: parseDomains(raw.directDomains),
        vpnDomains: parseDomains(raw.vpnDomains),
      },
      domain,
      application.trim()
    );
  });

  handle('myvpn:serviceNode', async (_e, goal: unknown) => {
    if (goal !== 'youtube' && goal !== 'discord' && goal !== 'ai') return { ok: false, error: 'Неизвестный сервис.' };
    const health = ctx.nodeHealth;
    if (!health) return { ok: false, error: 'Сначала запустите VPN.' };
    try {
      const results = await health.selectService(goal);
      return {
        ok: results.some((result) => result.ok),
        results,
        error: results.some((result) => result.ok) ? undefined : 'Подходящий узел не найден. Текущий выбор сохранён.',
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Проверка не завершена.' };
    }
  });

  handle('myvpn:selectNode', async (_e, tag: unknown) => {
    if (typeof tag !== 'string' || !/^(?:auto|priority|node-\d+|p\d+-n\d+)$/.test(tag)) {
      return { ok: false, error: 'Недопустимый идентификатор узла' };
    }
    const epoch = ctx.personalSessionEpoch;
    return ctx.serializePersonal(async () => {
      const session = ctx.nodeHealth;
      const state = await loadState();
      if (epoch !== ctx.personalSessionEpoch || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
        return { ok: false, error: 'Подключение изменилось.' };
      }
      const node = session?.status.nodes.find((item) => item.tag === tag);
      const manual = tag !== 'auto' && tag !== 'priority';
      if (manual && (session ? !node : !/^node-\d+$/.test(tag) || !state.nodes[Number(tag.slice(5)) - 1])) {
        return { ok: false, error: 'Узел отсутствует в текущем пуле.' };
      }
      if (ctx.singbox.personal.isRunning && !session) return { ok: false, error: 'Подключение ещё запускается.' };
      if (session) {
        try {
          await session.select(tag);
        } catch {
          return { ok: false, error: 'Не удалось подтвердить переключение узла.' };
        }
        if (
          epoch !== ctx.personalSessionEpoch ||
          session !== ctx.nodeHealth ||
          ctx.switching ||
          ctx.cleanupPromise ||
          ctx.cleanupDone
        ) {
          return { ok: false, error: 'Подключение изменилось.' };
        }
      }
      // Combined tags belong to this session only. Never persist them in an individual profile.
      if (ctx.combinedActive) return { ok: true, selectedNodeTag: tag, appliedLive: true, state };
      const index = node ? state.nodes.findIndex(([ip]) => ip === node.ip) : -1;
      const selectedNodeTag = node ? (index < 0 ? 'auto' : 'node-' + (index + 1)) : tag;
      const updated = await updateState({ selectedNodeTag });
      ctx.syncLogSecrets(updated);
      return { ok: true, selectedNodeTag, appliedLive: Boolean(session), state: updated };
    });
  });

  handle('myvpn:connections', async (_event, sessionId: unknown, closeId?: unknown) => {
    const { personalClashPort: port, personalClashSecret: secret } = ctx.singbox;
    const current = () =>
      sessionId === ctx.personalSessionEpoch &&
      !ctx.reconnecting &&
      ctx.singbox.personal.isRunning &&
      (ctx.tunActive || ctx.sysProxy.enabled) &&
      port === ctx.singbox.personalClashPort &&
      secret === ctx.singbox.personalClashSecret;
    if (!port || !secret || !current() || (closeId !== undefined && typeof closeId !== 'string')) {
      return { error: 'Подключение изменилось. Обновите список.' };
    }
    try {
      const connections = await inspectConnections(port, secret, closeId);
      if (current()) return { connections };
    } catch {
      return {
        error: closeId ? 'Не удалось закрыть соединение. Обновите список.' : 'Не удалось получить список соединений.',
      };
    }
    return { error: 'Подключение изменилось. Обновите список.' };
  });

  handle('myvpn:getNodeDelays', async () => {
    const status = ctx.nodeHealth?.status;
    if (!status || !ctx.singbox.personal.isRunning) return { ok: false, error: 'VPN не запущен' };
    return { ok: true, now: status.active?.tag, delays: status.delays };
  });

  handle('myvpn:getConfigPreview', async () => {
    try {
      const state = await loadState();
      const cfg = buildPersonalSingboxConfig(ctx.singbox.personal.port || 10809, state);
      const redacted = redactSingboxConfigForPreview(cfg);
      return { ok: true, configJson: JSON.stringify(redacted, null, 2) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}
