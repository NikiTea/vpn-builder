import type {
  NodeHealthStatus,
  NodePingPoint,
  NodeStabilityEvent,
  ServiceGoal,
  ServiceNodeResult,
  VpnNode,
} from '../shared/types';
import type { ActivePool } from './singbox';

const ACTIVE_INTERVAL = 15_000;
const IDLE_INTERVAL = 60_000;
const FRESH_FOR = 90_000;
const SWITCH_BUDGET = 300;
const RECOVERY_DELAY = 60_000;
const STALL_COOLDOWN_MS = 15 * 60_000;
const PAYLOAD_FRESH_FOR = 5 * 60_000;
const MAX_HISTORY_POINTS = 30;
const MAX_STABILITY_EVENTS = 15;

interface HealthOptions {
  pool: ActivePool;
  clashPort: number;
  clashSecret: string;
  urls: readonly string[];
  probe: (port: number, tag: string, password: string, url: string, signal: AbortSignal) => Promise<number | null>;
  payloadProbe?: (port: number, tag: string, password: string, signal: AbortSignal) => Promise<boolean>;
  probeActiveDns?: (signal: AbortSignal) => Promise<boolean>;
  canAutoSelect?: (node: VpnNode) => boolean;
  systemProxyApplied?: () => Promise<boolean>;
  closeFailedConnections?: (tag: string, signal: AbortSignal) => Promise<void>;
  serviceProbe?: (port: number, tag: string, password: string, goal: ServiceGoal, signal: AbortSignal) => Promise<number | null>;
  online: () => boolean;
  busy: () => boolean;
  canFailover: () => boolean;
  current: () => boolean;
  serialize: (task: () => Promise<void>) => Promise<void>;
  publish: () => void;
  switched: (node: VpnNode) => void;
}

interface Sample {
  delay: number | null;
  at: number;
}

interface Selection {
  selected: string;
  active: VpnNode;
}

export class NodeHealth {
  private readonly pool: ActivePool;
  private serviceGoal?: ServiceGoal;
  private serviceTesting = false;
  private choiceRevision = 0;
  private readonly samples = new Map<string, Sample>();
  private readonly dnsFailedAt = new Map<string, number>();
  private readonly stalledUntil = new Map<string, number>();
  private readonly payloadVerifiedAt = new Map<string, number>();
  private readonly lifetime = new AbortController();
  private cycle?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private cursor = 0;
  private lastSwitch = 0;
  private recoveryCount = 0;
  private lastReserve?: VpnNode;
  private failed = false;
  private retryCount = 0;
  private outageRounds = 0;
  private selecting = false;
  private initialSync = true;
  private recoveryTarget?: VpnNode;
  private selection?: Selection;
  private mode: string;
  private phase: NodeHealthStatus['phase'] = 'checking';
  private checkedAt?: number;
  private readonly history: NodePingPoint[] = [];
  private readonly events: NodeStabilityEvent[] = [];

  constructor(private readonly options: HealthOptions) {
    this.pool = options.pool;
    this.mode = this.pool.mode;
  }

  private pushHistory(point: NodePingPoint): void {
    this.history.push(point);
    if (this.history.length > MAX_HISTORY_POINTS) {
      this.history.splice(0, this.history.length - MAX_HISTORY_POINTS);
    }
  }

  private pushEvent(event: NodeStabilityEvent): void {
    this.events.push(event);
    if (this.events.length > MAX_STABILITY_EVENTS) {
      this.events.splice(0, this.events.length - MAX_STABILITY_EVENTS);
    }
  }

  get status(): NodeHealthStatus {
    const delays: Record<string, number | null> = {};
    let reserves = 0;
    for (const [tag, sample] of this.samples) {
      if (Date.now() - sample.at > FRESH_FOR) continue;
      delays[tag] = sample.delay;
      if (sample.delay !== null && tag !== this.selection?.active.tag) reserves++;
    }
    return {
      serviceGoal: this.serviceGoal, mode: this.mode, active: this.selection?.active, phase: this.phase, checkedAt: this.checkedAt,
      reserves, delays, nodes: this.pool.nodes,
      history: this.history.slice(),
      events: this.events.slice(),
    };
  }

  get exhausted(): boolean {
    if (this.phase !== 'unavailable' || (this.mode !== 'auto' && this.mode !== 'priority')) return false;
    return this.pool.nodes.every(node => {
      const sample = this.samples.get(node.tag);
      return sample?.delay === null && Date.now() - sample.at < FRESH_FOR;
    });
  }

  get checking(): boolean {
    return Boolean(this.cycle);
  }

  start(): void {
    this.schedule(0);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.cycle?.abort();
    this.lifetime.abort();
  }

  refresh(networkChanged = false): void {
    if (this.lifetime.signal.aborted) return;
    if (networkChanged) {
      this.choiceRevision++;
      this.cycle?.abort();
      this.samples.clear();
      this.dnsFailedAt.clear();
      this.stalledUntil.clear();
      this.payloadVerifiedAt.clear();
      this.checkedAt = undefined;
      this.recoveryCount = 0;
      this.lastSwitch = 0;
      this.lastReserve = undefined;
      this.failed = false;
      this.retryCount = 0;
      this.phase = 'checking';
      this.outageRounds = 0;
      this.options.publish();
    } else if (this.cycle) return;
    if (this.selecting) return;
    this.schedule(0);
  }

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    if (this.lifetime.signal.aborted) return;
    this.timer = setTimeout(() => void this.run(), ms);
    this.timer.unref?.();
  }

  private async request(path: '/proxies' | '/proxies/proxy', signal: AbortSignal, name?: string) {
    const response = await fetch('http://127.0.0.1:' + this.options.clashPort + path, {
      method: name ? 'PUT' : 'GET',
      headers: { Authorization: 'Bearer ' + this.options.clashSecret, 'Content-Type': 'application/json' },
      body: name ? JSON.stringify({ name }) : undefined,
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new Error('Clash API unavailable');
    return response;
  }

  private async readSelection(signal: AbortSignal): Promise<Selection> {
    const response = await this.request('/proxies', signal);
    const { proxies } = await response.json() as { proxies: Record<string, { now?: string }> };
    const selected = proxies.proxy?.now;
    const tag = selected === 'auto' ? proxies.auto?.now : selected;
    const active = this.pool.nodes.find(node => node.tag === tag);
    if (!selected || !active) throw new Error('Unknown active outbound');
    return { selected, active };
  }

  private async change(name: string, signal: AbortSignal): Promise<Selection> {
    await this.request('/proxies/proxy', signal, name);
    const result = await this.readSelection(signal);
    if (result.selected !== name) throw new Error('Selector did not confirm the change');
    return result;
  }

  // Called in the same queue as start, stop and automatic switches.
  async select(mode: string): Promise<void> {
    if (mode !== 'priority' && mode !== 'auto' && !this.pool.nodes.some(node => node.tag === mode)) {
      throw new Error('Unknown outbound');
    }
    this.choiceRevision++;
    this.selecting = true;
    this.cycle?.abort();
    clearTimeout(this.timer);
    const name = mode === 'priority' ? this.pool.nodes[0].tag : mode;
    try {
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(2000)]);
      const selected = await this.change(name, signal);
      if (!this.options.current()) throw new Error('Session changed');
      this.serviceGoal = undefined;
      this.dnsFailedAt.clear();
      this.stalledUntil.clear();
      this.payloadVerifiedAt.clear();
      this.mode = mode;
      this.initialSync = false;
      this.recoveryTarget = undefined;
      this.lastSwitch = 0;
      this.selection = selected;
      this.phase = 'checking';
      this.recoveryCount = 0;
      this.retryCount = 0;
      this.failed = false;
      this.checkedAt = undefined;
      this.options.publish();
    } finally {
      this.selecting = false;
      this.schedule(0);
    }
  }

  reportStall(failedIp?: string): void {
    if (this.lifetime.signal.aborted || this.selecting) return;
    const now = Date.now();
    const targets = failedIp
      ? this.pool.nodes.filter((node) => node.ip === failedIp)
      : this.selection?.active
        ? [this.selection.active]
        : [];
    if (targets.length === 0) return;
    let activeAffected = false;
    for (const node of targets) {
      this.stalledUntil.set(node.tag, now + STALL_COOLDOWN_MS);
      this.payloadVerifiedAt.delete(node.tag);
      this.samples.set(node.tag, { delay: null, at: now });
      if (this.recoveryTarget?.tag === node.tag) this.recoveryTarget = undefined;
      if (this.selection?.active.tag === node.tag) activeAffected = true;
    }
    if (!activeAffected) return;
    this.pushEvent({
      at: now,
      kind: 'stall',
      fromTag: this.selection?.active.tag,
      reason: failedIp ? `16KB DPI stall (${failedIp})` : '16KB DPI stall',
    });
    this.failed = true;
    this.phase = 'degraded';
    this.options.publish();
    // Abort any in-flight cycle that may be stuck probing the stalled IP so failover starts immediately.
    if (this.cycle) {
      this.cycle.abort();
      this.cycle = undefined;
    }
    this.schedule(0);
  }

  private async probe(node: VpnNode, signal: AbortSignal, generic = false): Promise<number | null> {
    if (this.mode === 'auto' && !generic && this.options.canAutoSelect?.(node) === false) return null;
    const dnsFailure = this.dnsFailedAt.get(node.tag);
    if (node.tag !== this.selection?.active.tag && dnsFailure !== undefined && Date.now() - dnsFailure < FRESH_FOR) return null;
    const stalledUntil = this.stalledUntil.get(node.tag);
    if (stalledUntil !== undefined && Date.now() < stalledUntil) return null;
    const { port, password } = this.pool.probe;
    for (const [index, url] of this.options.urls.entries()) {
      if (signal.aborted) break;
      try {
        const deadline = index === 0 && this.options.urls.length > 1
          ? AbortSignal.any([signal, AbortSignal.timeout(2400)]) : signal;
        const delay = await this.options.probe(port, node.tag, password, url, deadline);
        if (!deadline.aborted && delay !== null && delay > 0) {
          if (this.options.payloadProbe && Date.now() - (this.payloadVerifiedAt.get(node.tag) ?? 0) > PAYLOAD_FRESH_FOR) {
            const payloadSignal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(3500)]);
            const ok = await this.options.payloadProbe(port, node.tag, password, payloadSignal).catch(() => false);
            if (signal.aborted) return null;
            if (!ok) {
              this.stalledUntil.set(node.tag, Date.now() + STALL_COOLDOWN_MS);
              this.payloadVerifiedAt.delete(node.tag);
              return null;
            }
            this.payloadVerifiedAt.set(node.tag, Date.now());
          }
          if (generic || !this.serviceGoal) return delay;
          return await this.options.serviceProbe?.(port, node.tag, password, this.serviceGoal, signal) ?? null;
        }
      } catch {
        // A failed endpoint may be unavailable independently of the tunnel.
      }
    }
    return null;
  }

  async selectService(goal: ServiceGoal): Promise<ServiceNodeResult[]> {
    if (this.serviceTesting || !this.options.serviceProbe) throw new Error('Проверка уже выполняется.');
    this.serviceTesting = true;
    const results: ServiceNodeResult[] = [];
    const revision = this.choiceRevision;
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(90_000)]);
    try {
      // Bound the entire search as well as each node. Probe only the immutable session pool.
      for (const node of this.pool.nodes) {
        if (!this.options.current()) throw new Error('Подключение изменилось.');
        if (signal.aborted) break;
        let latency: number | null = null;
        try {
          const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
          const available = await this.probe(node, deadline, true);
          if (available !== null) {
            latency = await this.options.serviceProbe(
              this.pool.probe.port, node.tag, this.pool.probe.password, goal, deadline,
            );
          }
        } catch { /* An unreachable service excludes this node from this search. */ }
        results.push({ tag: node.tag, ok: latency !== null, latencyMs: latency ?? undefined,
          error: latency === null ? 'Сервис не подтвердил доступность за 6 секунд.' : undefined });
      }
      const best = results.filter(result => result.ok).sort((a, b) => a.latencyMs! - b.latencyMs!)[0];
      if (!best) return results;
      await this.options.serialize(async () => {
        if (this.lifetime.signal.aborted || !this.options.current() || revision !== this.choiceRevision) throw new Error('Подключение или выбор узла изменились.');
        await this.select(best.tag);
        this.mode = 'auto';
        this.serviceGoal = goal;
        this.samples.clear();
      this.stalledUntil.clear();
      this.payloadVerifiedAt.clear();
        this.options.publish();
      });
      return results;
    } finally { this.serviceTesting = false; }
  }

  private reserveFor(active: VpnNode): VpnNode | undefined {
    const nodes = this.pool.nodes.filter(node => node.tag !== active.tag);
    if (!nodes.length) return undefined;
    const last = this.lastReserve ? nodes.indexOf(this.lastReserve) : -1;
    if (this.failed) return nodes[(last + 1) % nodes.length];
    if (this.recoveryTarget && this.recoveryTarget !== active && Date.now() - this.lastSwitch >= RECOVERY_DELAY &&
        (this.lastReserve !== this.recoveryTarget || this.recoveryCount > 0)) {
      return this.recoveryTarget;
    }
    const fresh = nodes.find(node => {
      const sample = this.samples.get(node.tag);
      return sample && sample.delay !== null && Date.now() - sample.at < FRESH_FOR;
    });
    if (!fresh) return nodes[(last + 1) % nodes.length];
    if (++this.cursor % 4 === 0) return nodes[Math.floor(this.cursor / 4) % nodes.length];
    return fresh;
  }

  private extraReservesForFailover(active: VpnNode, primary?: VpnNode, maxCount = 3): VpnNode[] {
    const now = Date.now();
    const candidates = this.pool.nodes.filter(
      (node) =>
        node.tag !== active.tag &&
        node.tag !== primary?.tag &&
        (this.stalledUntil.get(node.tag) ?? 0) <= now
    );
    if (candidates.length === 0) return [];
    const start = primary ? Math.max(0, candidates.findIndex((n) => n.tag === this.lastReserve?.tag) + 1) : 0;
    const ordered = [...candidates.slice(start), ...candidates.slice(0, start)];
    return ordered.slice(0, maxCount);
  }

  private async run(): Promise<void> {
    const cycle = new AbortController();
    this.cycle = cycle;
    const valid = () => !cycle.signal.aborted && !this.lifetime.signal.aborted && this.options.current();
    try {
      if (!valid()) return;
      if (!this.options.online()) {
        this.phase = 'offline';
        this.samples.clear();
      this.stalledUntil.clear();
      this.payloadVerifiedAt.clear();
        this.checkedAt = undefined;
        this.recoveryCount = 0;
        return;
      }
      const signal = AbortSignal.any([
        cycle.signal,
        AbortSignal.timeout(this.serviceGoal ? 6500 : this.options.payloadProbe ? 6500 : 3000),
      ]);
      if (this.options.systemProxyApplied && !await this.options.systemProxyApplied()) {
        if (valid()) {
          this.phase = 'proxy-changed';
          this.checkedAt = Date.now();
        }
        return;
      }
      if (!valid()) return;
      let selection = await this.readSelection(signal);
      if (!valid()) return;
      // The core may restore a temporary failover from its selector cache.
      if (this.initialSync) {
        const preferred = this.mode === 'priority' ? this.pool.nodes[0].tag : this.mode;
        if (selection.selected !== preferred) {
          await this.options.serialize(async () => {
            if (valid()) selection = await this.change(preferred, signal);
          });
          if (!valid()) return;
        }
        this.initialSync = false;
      }
      this.selection = selection;
      const { active } = selection;
      let reserve = this.reserveFor(active);
      const [activeDelay, reserveDelay, dnsOk] = await Promise.all([
        this.probe(active, signal),
        reserve ? this.probe(reserve, signal) : null,
        this.options.probeActiveDns?.(signal).catch(() => false) ?? true,
      ]);
      if (!valid()) return;
      const current = dnsOk ? activeDelay : null;
      let backup = reserveDelay;
      if (dnsOk) this.dnsFailedAt.delete(active.tag);
      else this.dnsFailedAt.set(active.tag, Date.now());
      // Fast parallel failover burst in auto mode: if active and primary reserve both failed,
      // probe all remaining non-stalled nodes in parallel with a fresh timeout budget so any unbanned IP is found in 1 round.
      const automatic = this.mode === 'auto' || this.mode === 'priority';
      if (current === null && backup === null && this.mode === 'auto' && this.options.canFailover()) {
        const extras = this.extraReservesForFailover(active, reserve, Math.max(16, this.pool.nodes.length));
        if (extras.length > 0) {
          const burstSignal = AbortSignal.any([
            cycle.signal,
            AbortSignal.timeout(this.serviceGoal ? 6500 : this.options.payloadProbe ? 6500 : 3200),
          ]);
          const burstResults = await Promise.all(
            extras.map(async (node) => ({ node, delay: await this.probe(node, burstSignal) }))
          );
          if (!valid()) return;
          const nowTs = Date.now();
          let best: { node: VpnNode; delay: number } | undefined;
          for (const item of burstResults) {
            this.samples.set(item.node.tag, { delay: item.delay, at: nowTs });
            if (item.delay !== null && (!best || item.delay < best.delay)) {
              best = { node: item.node, delay: item.delay };
            }
          }
          if (best) {
            reserve = best.node;
            backup = best.delay;
          }
        }
      }
      if (!this.options.online()) {
        this.phase = 'offline';
        this.samples.clear();
      this.stalledUntil.clear();
      this.payloadVerifiedAt.clear();
        this.checkedAt = undefined;
        return;
      }
      this.checkedAt = Date.now();
      this.samples.set(active.tag, { delay: current, at: this.checkedAt });
      this.pushHistory({ at: this.checkedAt, latencyMs: current, tag: active.tag });
      if (reserve) this.samples.set(reserve.tag, { delay: backup, at: this.checkedAt });
      this.phase = current !== null ? 'ready' : backup !== null ? 'degraded' : 'unavailable';
      if (this.phase === 'unavailable' && this.events[this.events.length - 1]?.kind !== 'outage') {
        this.pushEvent({ at: this.checkedAt, kind: 'outage', fromTag: active.tag, reason: 'nodes-unavailable' });
      }
      this.failed = current === null;
      this.lastReserve = reserve;
      if (current !== null) this.retryCount = 0;
      if (!automatic || !this.options.canFailover()) return;

      const failover = current === null && reserve !== undefined && backup !== null;
      const recovering = reserve && reserve === this.recoveryTarget && backup !== null && current !== null &&
        Date.now() - this.lastSwitch >= RECOVERY_DELAY;
      this.recoveryCount = recovering ? this.recoveryCount + 1 : 0;
      if (!reserve || (!failover && this.recoveryCount < 2)) return;
      const target = failover || this.mode === 'priority' || this.serviceGoal ? reserve.tag : 'auto';
      await this.options.serialize(async () => {
        if (!valid() || !this.options.canFailover()) return;
        const limit = AbortSignal.any([cycle.signal, AbortSignal.timeout(SWITCH_BUDGET)]);
        const latest = await this.readSelection(limit);
        if (!valid() || !this.options.canFailover()) return;
        if (latest.active.tag !== active.tag || latest.selected !== selection.selected) {
          this.selection = latest;
          this.phase = 'checking';
          this.recoveryCount = 0;
          return;
        }
        const confirmed = await this.change(target, limit);
        if (!valid()) return;
        this.selection = confirmed;
        const activeWasStalled = (this.stalledUntil.get(active.tag) ?? 0) > Date.now();
        this.recoveryTarget = failover && !activeWasStalled ? this.recoveryTarget ?? active : undefined;
        if (this.recoveryTarget === confirmed.active) this.recoveryTarget = undefined;
        this.phase = !this.options.probeActiveDns && this.samples.get(confirmed.active.tag)?.delay ? 'ready' : 'checking';
        this.lastSwitch = Date.now();
        this.recoveryCount = 0;
        this.failed = false;
        this.retryCount = 0;
        if (failover && confirmed.active.tag !== active.tag) {
          await this.options.closeFailedConnections?.(active.tag, limit).catch(() => {});
          if (!valid()) return;
          this.pushEvent({
            at: this.lastSwitch,
            kind: 'switch',
            fromTag: active.tag,
            toTag: confirmed.active.tag,
            reason: activeWasStalled ? '16KB DPI stall' : 'node-timeout',
          });
          this.options.switched(confirmed.active);
        } else if (!failover && confirmed.active.tag !== active.tag) {
          this.pushEvent({
            at: this.lastSwitch,
            kind: 'recover',
            fromTag: active.tag,
            toTag: confirmed.active.tag,
            reason: 'primary-recovered',
          });
        }
      });
    } catch {
      if (valid()) {
        this.phase = 'unknown';
        this.recoveryCount = 0;
        this.selection = undefined;
        this.checkedAt = undefined;
      }
    } finally {
      if (this.cycle === cycle) this.cycle = undefined;
      if (valid()) {
        this.options.publish();
        const retry = this.phase === 'unavailable' && this.options.canFailover() &&
          (this.mode === 'auto' || this.mode === 'priority') &&
          this.retryCount < this.pool.nodes.length - 2;
        if (retry) this.retryCount++;
        // Probe promptly after a drop, then back off until the connection returns.
        const interrupted = this.phase !== 'ready';
        if (!interrupted) this.outageRounds = 0;
        const normal = this.options.busy() ? ACTIVE_INTERVAL : IDLE_INTERVAL;
        const backoff = Math.min(30_000, 2000 * 2 ** Math.min(this.outageRounds, 4));
        if (interrupted && !retry) this.outageRounds++;
        this.schedule(this.phase === 'checking' ? 0 : retry ? 300 : interrupted ? backoff : normal);
      }
    }
  }
}
