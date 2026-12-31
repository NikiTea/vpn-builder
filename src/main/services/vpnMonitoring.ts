import { app, net as electronNet, session } from 'electron';
import type { TransferCheckResult, VpnRecovery } from '../../shared/types';
import { setWizardBrowserProxyUpstream } from '../externalBrowser';
import { diagnoseConnectionPath } from '../gcoreTest';
import { inspectConnections, probeVpnNode, probeVpnNodePayload, scanCleanIps, verifyTunnelTransfer } from '../netTests';
import { probeTunDns } from '../netTests/tunDns';
import { NodeHealth } from '../nodeHealth';
import { isNodeBlacklisted, recordNodeHealthy, recordNodeStall } from '../nodeReputation';
import { probeService } from '../serviceTest';
import { NODE_CHECK_URLS, type SingboxInstanceName } from '../singbox/types';
import { getActiveProfileId, listProfiles, loadState, updateState } from '../store';
import type { MainContext } from './context';
import { networkSignature } from './helpers';

const TUNNEL_FAIL_WINDOW_MS = 10_000;
const TUNNEL_FAIL_THRESHOLD = 6;
const TUNNEL_EOF_WINDOW_MS = 15_000;
const TUNNEL_EOF_THRESHOLD = 18;
const TUNNEL_STALL_WINDOW_MS = 25_000;
const TUNNEL_STALL_THRESHOLD = 1;
const TUNNEL_HTTP_FAIL_RE = /unexpected HTTP response status:\s*(?:403|502|503)/i;
const TUNNEL_EOF_RE = /outbound\/(?:vless|trojan)[^\n]*:\s*EOF/i;
const TUNNEL_STALL_RE = /wsarecv:.*did not properly respond|connection download closed/i;
const TUNNEL_UPLOAD_STALL_RE = /connection upload handshake:.*(?:context deadline exceeded|i\/o timeout)/i;
const TUNNEL_UPLOAD_STALL_THRESHOLD = 3;
const UNAVAILABLE_AUTO_STOP_MS = 25_000;
const REMOTE_IPV4_RE = /->(\d{1,3}(?:\.\d{1,3}){3}):\d+/;

function extractRemoteIp(msg: string): string | undefined {
  const m = REMOTE_IPV4_RE.exec(msg);
  if (!m) return undefined;
  const ip = m[1];
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('172.29.')) {
    return undefined;
  }
  return ip;
}
const TUNNEL_DNS_TLS_FAIL_RE =
  /dns:\s*exchange failed.*(?:x509:|client connection force closed|use of closed network connection|context deadline exceeded|i\/o timeout)|cannot validate certificate for/i;
const BENIGN_IPV6_DIRECT_RE =
  /outbound\/direct\[direct\]:\s*dial\s+(?:tcp|udp)\s+\[[^\]]+\]:\d+:.*(?:unreachable network|network is unreachable)/i;
const BENIGN_SINKHOLE_DIRECT_RE =
  /outbound\/direct\[direct\]:\s*dial\s+(?:tcp|udp)\s+(?:0\.0\.0\.0|\[::\]):\d+:.*(?:actively refused|connection refused)/i;

export function stopNodeHealth(ctx: MainContext): void {
  if (ctx.networkTimer) clearInterval(ctx.networkTimer);
  ctx.networkTimer = undefined;
  ctx.nodeHealth?.stop();
  ctx.nodeHealth = undefined;
  ctx.lastTrafficAt = 0;
  ctx.sessionStartedAt = undefined;
}

export function recordRecovery(
  ctx: MainContext,
  scenario: VpnRecovery['scenario'],
  phase: VpnRecovery['phase'],
  mode: VpnRecovery['mode'],
  attempt = 0
): VpnRecovery {
  ctx.recovery = {
    session: ctx.personalSessionEpoch,
    scenario,
    phase,
    mode,
    attempt,
    startedAt: Date.now(),
    elapsedMs: 0,
    version: app.getVersion?.() ?? '',
    language: ctx.cachedLocale,
  };
  return ctx.recovery;
}

export async function diagnoseConnection(
  ctx: MainContext
): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const port = ctx.singbox.personal.port;
  const epoch = ctx.personalSessionEpoch;
  const current = () => ctx.personalSessionEpoch === epoch && ctx.singbox.personal.isRunning;
  if (ctx.tunActive && current()) {
    const active = ctx.nodeHealth?.status.active;
    const pool = ctx.singbox.personalPool;
    if (!active || !pool) return { ok: false, error: 'Дождитесь проверки активного узла.' };
    if (!await probeTunDns(AbortSignal.timeout(4000)).catch(() => false)) {
      return { ok: false, error: 'DNS через TUN не ответил.' };
    }
    for (const url of NODE_CHECK_URLS) {
      if (!current() || ctx.nodeHealth?.status.active?.tag !== active.tag) break;
      const latencyMs = await probeVpnNode(
        pool.probe.port, active.tag, pool.probe.password, url, AbortSignal.timeout(3000)
      ).catch(() => null);
      if (latencyMs !== null && current() && ctx.nodeHealth?.status.active?.tag === active.tag) {
        return { ok: true, latencyMs };
      }
    }
    return { ok: false, error: 'Не удалось получить ответ через туннель.' };
  }
  if (!port || !current() || !ctx.sysProxy.enabled) {
    return { ok: false, error: 'Сначала запустите VPN.' };
  }
  if (ctx.diagnosePromise) return ctx.diagnosePromise;
  ctx.diagnosePromise = (async () => {
    try {
      if (process.platform === 'win32' && !await ctx.sysProxy.isWindowsProxyApplied(port)) {
        return { ok: false, error: 'Системный прокси Windows отключён или изменён.' };
      }
      const probe = session.fromPartition('vpn-builder-diagnostics');
      await probe.setProxy({ mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${port}` });
      await probe.closeAllConnections();
      for (const url of NODE_CHECK_URLS) {
        if (!current() || !ctx.sysProxy.enabled) break;
        const start = Date.now();
        const res = await probe.fetch(url, {
          signal: AbortSignal.timeout(3500), cache: 'no-store', redirect: 'error',
        }).catch(() => null);
        await res?.body?.cancel().catch(() => {});
        if (res?.status === 204 && current()) return { ok: true, latencyMs: Date.now() - start };
      }
    } catch {
      // A failure to configure the isolated proxy session is also a failed check.
    }
    return { ok: false, error: 'Не удалось получить ответ через локальный прокси.' };
  })().finally(() => {
    ctx.diagnosePromise = null;
  });
  return ctx.diagnosePromise;
}

export async function verifyTransferConnection(
  ctx: MainContext,
  autoDisconnect = true
): Promise<TransferCheckResult> {
  const port = ctx.singbox.personal.port;
  if (!port || !ctx.singbox.personal.isRunning || (!ctx.tunActive && !ctx.sysProxy.enabled)) {
    return { ok: false, error: 'Сначала запустите VPN.', status: ctx.getProxyStatus() };
  }
  if (ctx.transferCheckPromise) return ctx.transferCheckPromise;

  const epoch = ctx.personalSessionEpoch;
  const controller = new AbortController();
  ctx.transferCheckAbort = controller;
  ctx.emitLog('myvpn', 'Проверка туннеля: 1 МБ туда и обратно…', 'info');

  const finalizeFailure = async (failure: TransferCheckResult): Promise<TransferCheckResult> => {
    if (failure.failedStage === 'download' || failure.failedStage === 'upload') {
      ctx.nodeHealth?.reportStall();
    }
    let stoppedStatus = ctx.getProxyStatus();
    let autoDisconnected = false;
    if (
      autoDisconnect &&
      !controller.signal.aborted &&
      epoch === ctx.personalSessionEpoch &&
      (ctx.singbox.personal.isRunning || ctx.sysProxy.enabled || ctx.tunActive)
    ) {
      ctx.emitLog('myvpn', 'Автоотключение VPN: проверка 1 МБ не пройдена', 'warn');
      ctx.notifyUser(
        ctx.cachedLocale === 'en' ? 'VPN disconnected' : 'VPN автоматически отключён',
        failure.error ||
          (ctx.cachedLocale === 'en'
            ? '1 MB tunnel check failed — VPN was stopped so internet stays available.'
            : 'Проверка туннеля 1 МБ не пройдена — VPN отключён, чтобы не блокировать интернет.'),
        false
      );
      try {
        stoppedStatus = await ctx.stopMyVpnInternal(epoch, failure.error);
        autoDisconnected =
          !stoppedStatus.myVpnRunning && !stoppedStatus.systemProxyEnabled && !stoppedStatus.reconnecting;
      } catch {
        stoppedStatus = ctx.getProxyStatus();
        autoDisconnected = !stoppedStatus.myVpnRunning && !stoppedStatus.systemProxyEnabled;
      }
    }
    // Run direct path diagnostics (DNS -> TLS -> Gcore/BPB HTTP) so the exact root cause appears in logs & problem classifier
    try {
      const st = await loadState();
      if (st.tlsFragment === 'fragment') {
        ctx.emitLog(
          'myvpn',
          'Обнаружен режим TLS Fragment = «Fragment» (TCP): на Windows/Gcore он вызывает таймаут рукопожатия. Нажмите «Исправить автоматически» или выберите «Record» / «Выкл».',
          'warn'
        );
      }
      if (st.gcoreDomain) {
        const steps = await diagnoseConnectionPath(st);
        for (const step of steps) {
          if (step.status !== 'ok') {
            ctx.emitLog('myvpn', `Диагностика пути · ${step.label}: ${step.detail}`, 'error');
          } else {
            ctx.emitLog('myvpn', `Диагностика пути · ${step.label}: ${step.detail}`, 'info');
          }
        }
      }
    } catch {
      // Best-effort diagnostics
    }
    const recentLogs = ctx.logBuffer.slice(-20);
    return { ...failure, recentLogs, autoDisconnected, status: stoppedStatus };
  };

  ctx.transferCheckPromise = (async () => {
    try {
      const res = await verifyTunnelTransfer(port, controller.signal);
      if (controller.signal.aborted || epoch !== ctx.personalSessionEpoch || !ctx.singbox.personal.isRunning) {
        return { ok: false, canceled: true, status: ctx.getProxyStatus() };
      }
      if (res.ok) {
        ctx.emitLog(
          'myvpn',
          `Проверка 1 МБ пройдена (пинг ${res.latencyMs ?? 0} мс, ↓ 1 МБ, ↑ 1 МБ)`,
          'info'
        );
        return { ...res, status: ctx.getProxyStatus() };
      }
      ctx.emitLog(
        'myvpn',
        `Проверка 1 МБ не пройдена (${res.failedStage || 'transfer'}): ${res.error || 'нет ответа'}`,
        'error'
      );
      return await finalizeFailure(res);
    } catch (err) {
      if (controller.signal.aborted || epoch !== ctx.personalSessionEpoch) return { ok: false, canceled: true, status: ctx.getProxyStatus() };
      const message = err instanceof Error ? err.message : String(err);
      ctx.emitLog('myvpn', `Проверка 1 МБ завершилась ошибкой: ${message}`, 'error');
      return await finalizeFailure({ ok: false, error: message });
    } finally {
      if (ctx.transferCheckAbort === controller) ctx.transferCheckAbort = null;
      ctx.transferCheckPromise = null;
    }
  })();

  return ctx.transferCheckPromise;
}

export async function verifyRecovery(
  ctx: MainContext,
  scenario: VpnRecovery['scenario'],
  attempt = 0
): Promise<void> {
  const previous = ctx.recovery;
  const entry = ctx.recordRecovery(scenario, 'checking', ctx.tunActive ? 'tun' : 'proxy', attempt);
  ctx.emitProxyStatus();
  if (scenario === 'process-exit' && previous?.phase === 'retrying') entry.startedAt = previous.startedAt;
  // An existing manual probe may belong to a previous connection.
  if (ctx.diagnosePromise) await ctx.diagnosePromise.catch(() => {});
  const current = () =>
    ctx.recovery === entry &&
    entry.session === ctx.personalSessionEpoch &&
    ctx.desiredPersonal &&
    ctx.singbox.personal.isRunning &&
    !ctx.switching &&
    !ctx.cleanupPromise &&
    !ctx.cleanupDone;
  if (!current()) return;
  const result = await ctx.diagnoseConnection().catch(() => ({ ok: false }));
  if (!current()) return;
  entry.elapsedMs = Date.now() - entry.startedAt;
  entry.phase = result.ok ? 'verified' : 'unconfirmed';
  ctx.emitProxyStatus();
}

export async function startMonitoring(ctx: MainContext): Promise<void> {
  ctx.sessionStartedAt = Date.now();
  const { personalClashPort: clashPort, personalClashSecret: clashSecret, personalPool: pool } = ctx.singbox;
  if (!clashPort || !clashSecret) return;
  ctx.trafficMonitor.start(clashPort, clashSecret);
  if (!pool) return;
  const epoch = ctx.personalSessionEpoch;
  const current = () =>
    epoch === ctx.personalSessionEpoch &&
    ctx.desiredPersonal &&
    !ctx.switching &&
    !ctx.cleanupPromise &&
    !ctx.cleanupDone &&
    ctx.singbox.personal.isRunning &&
    ctx.singbox.personalPool === pool;
  if (!current()) return;
  ctx.lastTrafficAt = Date.now();
  let exhaustedSince: number | undefined;
  let unavailableSince: number | undefined;
  let interruptedAt: number | undefined;
  ctx.nodeHealth = new NodeHealth({
    pool,
    clashPort,
    clashSecret,
    urls: NODE_CHECK_URLS,
    probe: probeVpnNode,
    payloadProbe: probeVpnNodePayload,
    probeActiveDns: ctx.tunActive ? probeTunDns : undefined,
    canAutoSelect: node => !isNodeBlacklisted(node.ip) || pool.nodes.every(candidate => isNodeBlacklisted(candidate.ip)),
    systemProxyApplied: !ctx.tunActive && process.platform === 'win32'
      ? () => ctx.sysProxy.isWindowsProxyApplied(ctx.singbox.personal.port!)
      : undefined,
    closeFailedConnections: async (tag, signal) => {
      const connections = await inspectConnections(clashPort, clashSecret, undefined, signal);
      await Promise.allSettled(connections
        .filter(connection => connection.chain.includes(tag))
        .map(connection => inspectConnections(clashPort, clashSecret, connection.id, signal)));
    },
    serviceProbe: probeService,
    current,
    online: () => electronNet?.isOnline?.() ?? true,
    busy: () => Date.now() - ctx.lastTrafficAt < 30_000,
    canFailover: () => ctx.cachedAutoFailoverIp,
    serialize: (action) => ctx.serializePersonal(action),
    publish: () => {
      if (!current()) return;
      const phase = ctx.nodeHealth?.status.phase;
      if (phase === 'offline' || phase === 'unavailable' || phase === 'degraded') {
        interruptedAt ??= Date.now();
        if (ctx.recovery?.phase === 'verified') ctx.recovery = undefined;
      }
      if (phase === 'unavailable') {
        unavailableSince ??= Date.now();
      } else {
        unavailableSince = undefined;
      }
      if (phase === 'ready') {
        ctx.autoStopTriggered = false;
        unavailableSince = undefined;
        // TUN startup can complete before the first active node is known.
        if (ctx.tunActive && ctx.recovery?.session === epoch && ctx.recovery.phase === 'unconfirmed') {
          ctx.recovery.phase = 'verified';
          ctx.recovery.elapsedMs = Date.now() - ctx.recovery.startedAt;
        }
        if (interruptedAt !== undefined) {
          // The same node recovered (e.g. after Wi-Fi returned). Its probe just succeeded.
          const entry = ctx.recordRecovery('network', 'verified', ctx.tunActive ? 'tun' : 'proxy');
          entry.startedAt = interruptedAt;
          entry.elapsedMs = Date.now() - interruptedAt;
          interruptedAt = undefined;
        }
      }
      ctx.emitProxyStatus(false);
      if (!ctx.nodeHealth?.exhausted || ctx.nodeHealth.status.serviceGoal) {
        exhaustedSince = undefined;
      } else {
        exhaustedSince ??= Date.now();
        if (
          Date.now() - exhaustedSince >= 5000 &&
          ctx.cachedAutoFailoverProfile &&
          !ctx.combinedActive &&
          !ctx.failoverInProgress &&
          !ctx.autoStopTriggered &&
          !ctx.killSwitch.active &&
          !ctx.singbox.personal.helperKillSwitchActive
        ) {
          ctx.autoStopTriggered = true;
          exhaustedSince = Date.now();
          void ctx.attemptTunnelFailover('все узлы недоступны', epoch);
          return;
        }
      }

      if (
        phase === 'unavailable' &&
        unavailableSince !== undefined &&
        Date.now() - unavailableSince >= UNAVAILABLE_AUTO_STOP_MS &&
        (electronNet?.isOnline?.() ?? true) &&
        !ctx.failoverInProgress &&
        !ctx.autoStopTriggered &&
        !ctx.killSwitch.active &&
        !ctx.singbox.personal.helperKillSwitchActive
      ) {
        ctx.autoStopTriggered = true;
        unavailableSince = undefined;
        const reason =
          ctx.cachedLocale === 'en'
            ? 'VPN nodes did not respond for 25s — VPN was disconnected automatically so internet stays available.'
            : 'Узлы VPN не отвечают более 25 с — VPN автоматически отключён, чтобы не блокировать интернет.';
        ctx.emitLog('myvpn', reason, 'error');
        ctx.notifyUser(
          ctx.cachedLocale === 'en' ? 'VPN disconnected' : 'VPN автоматически отключён',
          reason,
          false
        );
        void ctx.stopMyVpnInternal(epoch, reason);
      }
    },
    switched: (node) => {
      ctx.resetHandshakeErrors();
      ctx.autoStopTriggered = false;
      interruptedAt = undefined;
      recordNodeHealthy(node.ip, ctx.nodeHealth?.status.delays?.[node.tag] ?? undefined);
      if (current()) void ctx.verifyRecovery('backup-node');
      ctx.emitLog('myvpn', 'Выбран резервный узел: ' + node.ip);
      if (Date.now() - ctx.lastNodeNotification >= 30_000) {
        ctx.lastNodeNotification = Date.now();
        ctx.notifyUser(
          ctx.cachedLocale === 'en' ? 'Switched to a backup node' : 'Выбран резервный узел',
          node.ip,
          true
        );
      }
    },
  });
  let network = networkSignature();
  ctx.networkTimer = setInterval(() => {
    if (!current()) return;
    const next = networkSignature();
    if (next !== network) {
      network = next;
      ctx.nodeHealth?.refresh(true);
    }
  }, 5000);
  ctx.networkTimer.unref?.();
  ctx.nodeHealth.start();
}

export async function attemptTunnelFailover(
  ctx: MainContext,
  codeHint: string,
  sessionEpoch: number
): Promise<void> {
  if (ctx.failoverInProgress || ctx.cleanupPromise || ctx.cleanupDone || ctx.switching) return;
  ctx.failoverInProgress = true;
  const wasCombined = ctx.combinedActive;
  const monitored = ctx.nodeHealth;
  let originProfileId = 'default';
  try {
    originProfileId = getActiveProfileId();
  } catch {
    // fallback
  }
  const isStale = (): boolean =>
    Boolean(monitored && (monitored !== ctx.nodeHealth || !monitored.exhausted || monitored.status.serviceGoal)) ||
    sessionEpoch !== ctx.personalSessionEpoch ||
    !ctx.desiredPersonal ||
    ctx.switching ||
    Boolean(ctx.cleanupPromise) ||
    ctx.cleanupDone ||
    (() => {
      try {
        return getActiveProfileId() !== originProfileId;
      } catch {
        return true;
      }
    })();

  try {
    const state = await loadState();
    if (isStale()) return;
    const sniHost = state.gcoreDomain?.trim() || '';
    if (state.killSwitch || ctx.killSwitch.active || ctx.singbox.personal.helperKillSwitchActive) return;
    if (!monitored && ctx.cachedAutoFailoverIp && sniHost) {
      ctx.emitLog('myvpn', 'Автоподбор Gcore IP: ищем рабочий узел…', 'info');
      const currentFirstIp = state.nodes[0]?.[0] || '';
      const scan = await scanCleanIps(sniHost, [], 20, 3000, { realHttpCheck: true, requestPath: '/' });
      if (isStale()) return;
      const liveAlt = scan.ok ? scan.results.find((r) => r.ok && r.ip !== currentFirstIp) : undefined;
      if (liveAlt) {
        const rest = state.nodes.filter(([ip]) => ip !== liveAlt.ip);
        const reordered: Array<[string, string]> = [[liveAlt.ip, liveAlt.name || liveAlt.ip], ...rest];
        const updated = await updateState({ nodes: reordered, selectedNodeTag: 'node-1' });
        ctx.syncLogSecrets(updated);
        if (isStale()) return;
        ctx.resetHandshakeErrors();
        ctx.autoStopTriggered = false;
        ctx.emitLog('myvpn', `Переключаемся на рабочий Gcore IP ${liveAlt.ip} (${liveAlt.latencyMs ?? 0} мс)…`, 'info');
        ctx.notifyUser(
          ctx.cachedLocale === 'en' ? 'VPN switched Gcore IP' : 'VPN переключился на другой IP',
          `${liveAlt.ip} (${liveAlt.latencyMs ?? 0} ms)`
        );
        await ctx.stopMyVpnInternal().catch(() => {});
        if (ctx.cleanupPromise || ctx.cleanupDone || ctx.switching) return;
        if (wasCombined) {
          await ctx.startCombinedInternal(sessionEpoch + 1).catch(() => {});
        } else {
          await ctx.startMyVpnInternal(sessionEpoch + 1).catch(() => {});
        }
        return;
      }
    }

    if (ctx.cachedAutoFailoverProfile && !(monitored && wasCombined)) {
      if (isStale()) return;
      const currentId = getActiveProfileId();
      ctx.failoverProfileTriedIds.add(currentId);
      const profiles = await listProfiles();
      if (isStale()) return;
      const candidate = profiles.find((p) => p.ready && !ctx.failoverProfileTriedIds.has(p.id));
      if (candidate) {
        ctx.emitLog('myvpn', `Профиль недоступен — переключаемся на резервный «${candidate.label}»…`, 'warn');
        ctx.notifyUser(
          ctx.cachedLocale === 'en' ? 'Switching to backup profile' : 'Переключение на резервный профиль',
          candidate.label
        );
        const switched = await ctx.changeProfileInternal(candidate.id, true);
        if (switched.ok && !ctx.cleanupPromise && !ctx.cleanupDone) {
          await ctx.startMyVpnInternal(sessionEpoch + 1);
        } else if (switched.error) {
          ctx.lastError = switched.error;
          ctx.emitLog('myvpn', ctx.lastError, 'warn');
          ctx.resetHandshakeErrors();
          ctx.autoStopTriggered = false;
          ctx.emitProxyStatus();
        }
        return;
      }
    }

    if (isStale()) return;
    if (!monitored) {
      // Legacy sessions without a node pool have no background retry loop.
      const reason = `Туннель не отвечает (${codeHint}). Автоотключение VPN. Проверьте доступность узлов и выберите рабочий IP.`;
      ctx.emitLog('myvpn', reason, 'error');
      await ctx.stopMyVpnInternal(sessionEpoch, reason);
      return;
    }
    // Keep the user's route in place. NodeHealth retries and observes network changes.
    ctx.emitLog('myvpn', `Туннель не отвечает (${codeHint}). Повторяем проверку узлов.`, 'warn');
  } catch (error) {
    ctx.emitLog('myvpn', `Ошибка восстановления VPN: ${error instanceof Error ? error.message : String(error)}`, 'error');
  } finally {
    if (sessionEpoch === ctx.personalSessionEpoch) ctx.autoStopTriggered = false;
    ctx.failoverInProgress = false;
  }
}

export function handleSingboxLog(
  ctx: MainContext,
  msg: string,
  level: 'info' | 'warn' | 'error' = 'info'
): void {
  if (BENIGN_IPV6_DIRECT_RE.test(msg) || BENIGN_SINKHOLE_DIRECT_RE.test(msg)) return;
  const src = msg.startsWith('[personal]') || msg.startsWith('[telegram]') ? 'myvpn' : 'bootstrap';
  ctx.emitLog(src, msg, level);
  const isHttpFail = TUNNEL_HTTP_FAIL_RE.test(msg);
  const isDnsTlsFail = !isHttpFail && TUNNEL_DNS_TLS_FAIL_RE.test(msg);
  const isEofFail = !isHttpFail && !isDnsTlsFail && TUNNEL_EOF_RE.test(msg);
  const isStallFail = !isHttpFail && !isDnsTlsFail && !isEofFail && TUNNEL_STALL_RE.test(msg);
  const isUploadStallFail = !isHttpFail && !isDnsTlsFail && !isEofFail && !isStallFail && TUNNEL_UPLOAD_STALL_RE.test(msg);
  if (
    msg.startsWith('[personal]') &&
    ctx.desiredPersonal &&
    !ctx.cleanupPromise &&
    !ctx.cleanupDone &&
    !ctx.autoStopTriggered &&
    (isHttpFail || isDnsTlsFail || isEofFail || isStallFail || isUploadStallFail)
  ) {
    if ((isStallFail || isUploadStallFail) && ctx.nodeHealth) {
      const now = Date.now();
      const stallBucket = ctx.personalHandshakeErrors.stall.filter((t) => now - t <= TUNNEL_STALL_WINDOW_MS);
      stallBucket.push(now);
      ctx.personalHandshakeErrors.stall = stallBucket;
      const threshold = isStallFail ? TUNNEL_STALL_THRESHOLD : TUNNEL_UPLOAD_STALL_THRESHOLD;
      if (stallBucket.length >= threshold) {
        ctx.personalHandshakeErrors.stall = [];
        const failedIp = isStallFail ? extractRemoteIp(msg) : undefined;
        const activeIp = ctx.nodeHealth.status.active?.ip;
        if (!failedIp || !activeIp || activeIp === failedIp) {
          ctx.emitLog(
            'myvpn',
            failedIp
              ? `Обнаружено зависание передачи на ${failedIp} (>16 КБ) — переключаем узел…`
              : 'Обнаружено зависание передачи (>16 КБ / upload handshake) — переключаем узел…',
            'warn'
          );
        }
        const stalledIp = failedIp || activeIp;
        if (stalledIp) recordNodeStall(stalledIp);
        ctx.nodeHealth.reportStall(failedIp);
      }
      return;
    }
    if (ctx.nodeHealth) {
      // A log line may come from a reserve probe. Only a confirmed result can trigger recovery.
      const { phase, checkedAt } = ctx.nodeHealth.status;
      // Do not let a burst of log lines defeat the retry backoff.
      if (phase === 'ready' && checkedAt && Date.now() - checkedAt >= 2000) ctx.nodeHealth.refresh();
      return;
    }
    const now = Date.now();
    const bucketKey: 'http' | 'dnsTls' | 'eof' = isHttpFail ? 'http' : isDnsTlsFail ? 'dnsTls' : 'eof';
    const windowMs = bucketKey === 'eof' ? TUNNEL_EOF_WINDOW_MS : TUNNEL_FAIL_WINDOW_MS;
    const threshold = bucketKey === 'eof' ? TUNNEL_EOF_THRESHOLD : TUNNEL_FAIL_THRESHOLD;
    const bucket = ctx.personalHandshakeErrors[bucketKey].filter((t) => now - t <= windowMs);
    bucket.push(now);
    ctx.personalHandshakeErrors[bucketKey] = bucket;
    if (bucket.length >= threshold) {
      ctx.autoStopTriggered = true;
      const codeHint = isDnsTlsFail ? 'ошибка DNS' : /503/.test(msg) ? '503' : /403/.test(msg) ? '403' : 'EOF';
      ctx.emitLog('myvpn', `Обнаружена деградация узла (${codeHint}).`, 'warn');
      ctx.notifyUser(
        ctx.cachedLocale === 'en' ? 'VPN node issue detected' : 'Обнаружен сбой узла VPN',
        ctx.cachedLocale === 'en'
          ? `Tunnel failure (${codeHint}). Attempting recovery…`
          : `Сбой туннеля (${codeHint}). Пробуем восстановить…`
      );
      void ctx.attemptTunnelFailover(codeHint, ctx.personalSessionEpoch);
    }
  }
}

export function handleSingboxUnexpectedExit(
  ctx: MainContext,
  name: SingboxInstanceName,
  code: number | null,
  signal: NodeJS.Signals | null
): void {
  const reason = code !== null ? `код ${code}` : signal ? `сигнал ${signal}` : 'неизвестная ошибка';
  if (name === 'personal') {
    const wasTun = ctx.tunActive;
    const wasCombined = ctx.combinedActive;
    ctx.tunActive = false;
    ctx.combinedActive = false;
    ctx.stopNodeHealth();
    ctx.trafficMonitor.stop();
    ctx.speedTestAbort?.abort();
    ctx.lastError = wasTun
      ? `TUN-режим неожиданно остановился (${reason}). Маршруты Kill Switch сняты — выполняется переподключение.`
      : `Личный VPN неожиданно остановился (${reason})`;
    ctx.emitLog('myvpn', ctx.lastError, 'error');
    ctx.notifyUser(
      ctx.cachedLocale === 'en' ? 'VPN disconnected unexpectedly' : 'VPN неожиданно отключился',
      ctx.lastError,
      false
    );
    void ctx
      .serializePersonal(async () => {
        if (!ctx.desiredPersonal || ctx.cleanupPromise || ctx.cleanupDone || ctx.singbox.personal.isRunning) return;
        let protect = false;
        let shouldReconnect = true;
        try {
          const settings = await loadState();
          ctx.syncLogSecrets(settings);
          protect = Boolean(settings.protectSystemProxy);
          shouldReconnect = settings.autoReconnect !== false;
        } catch {
          // Fail safe if state cannot be read.
          shouldReconnect = false;
        }
        if (!protect) {
          await ctx.sysProxy.disable().then(
            () => {
              ctx.appliedSysProxyPort = null;
            },
            (err) => ctx.reportRestoreFailure(err)
          );
        }
        ctx.recordRecovery('process-exit', 'stopped', wasTun ? 'tun' : 'proxy');
        if (shouldReconnect) {
          ctx.scheduleReconnect(wasCombined);
        } else {
          ctx.desiredPersonal = false;
          await ctx.killSwitch.disable((m, lvl) => ctx.emitLog('myvpn', m, lvl)).catch(() => {});
        }
        ctx.emitProxyStatus();
      })
      .catch((err) => ctx.reportRestoreFailure(err));
    return;
  }
  if (name === 'bootstrap') {
    ctx.clearBootstrapAutoStop();
    setWizardBrowserProxyUpstream(null);
    ctx.lastError = `Временный прокси регистрации неожиданно остановился (${reason})`;
    ctx.emitLog('bootstrap', ctx.lastError, 'error');
    ctx.emitProxyStatus();
    return;
  }
  if (name === 'telegram') {
    ctx.tgProxyLanEnabled = false;
    ctx.lastError = `Telegram SOCKS5-прокси неожиданно остановился (${reason})`;
    ctx.emitLog('myvpn', ctx.lastError, 'error');
    ctx.notifyUser(
      ctx.cachedLocale === 'en' ? 'Telegram proxy stopped' : 'Telegram-прокси остановился',
      ctx.lastError,
      false
    );
    ctx.emitProxyStatus();
  }
}
