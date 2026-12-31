import http from 'node:http';
import type { TrafficStats } from '../../shared/types';

export async function inspectConnections(port: number, secret: string, closeId?: string, signal?: AbortSignal) {
  if (closeId !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(closeId)) {
    throw new Error('Invalid connection');
  }
  const response = await fetch('http://127.0.0.1:' + port + '/connections' + (closeId ? '/' + closeId : ''), {
    method: closeId ? 'DELETE' : 'GET',
    headers: { Authorization: 'Bearer ' + secret },
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new Error('Connection API unavailable');
  if (closeId) return [];
  const { connections } = (await response.json()) as { connections: unknown };
  if (connections === null) return [];
  if (!Array.isArray(connections)) throw new Error('Invalid response');
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 512) : '');
  const count = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
  return connections
    .filter((entry) => !String(entry.metadata?.type ?? '').includes('health-in'))
    .map((entry) => {
      const meta = entry.metadata ?? {};
      const path = text(meta.processPath || meta.process);
      const ip = text(meta.destinationIP);
      const portText = String(meta.destinationPort || '');
      return {
        id: text(entry.id),
        application: path.split(/[\\/]/).pop() || '',
        host: text(meta.host),
        destination: (ip.includes(':') ? '[' + ip + ']' : ip) + (portText ? ':' + portText : ''),
        network: text(meta.network),
        chain: Array.isArray(entry.chains) ? entry.chains.map(text).filter(Boolean) : [],
        rule: text(entry.rule),
        upload: count(entry.upload),
        download: count(entry.download),
      };
    });
}

export class TrafficMonitor {
  private req: http.ClientRequest | null = null;
  private res: http.IncomingMessage | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private generation = 0;
  private totalUp = 0;
  private totalDown = 0;
  private lastStats: TrafficStats = { upBps: 0, downBps: 0, totalUp: 0, totalDown: 0, active: false };

  constructor(private readonly onStats: (stats: TrafficStats) => void) {}

  getStats(): TrafficStats {
    return { ...this.lastStats };
  }

  start(port: number, secret: string): void {
    this.stop();
    this.active = true;
    const gen = ++this.generation;
    this.totalUp = 0;
    this.totalDown = 0;
    this.lastStats = { upBps: 0, downBps: 0, totalUp: 0, totalDown: 0, active: true };
    this.onStats(this.getStats());
    this.connect(port, secret, gen);
  }

  private resetInactivityTimer(port: number, secret: string, gen: number): void {
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (!this.active || gen !== this.generation) return;
    this.inactivityTimer = setTimeout(() => {
      this.inactivityTimer = null;
      if (!this.active || gen !== this.generation) return;
      if (this.res && !this.res.destroyed) {
        try { this.res.destroy(); } catch { /* ignore */ }
      }
      if (this.req && !this.req.destroyed) {
        try { this.req.destroy(); } catch { /* ignore */ }
      }
      this.res = null;
      this.req = null;
      this.scheduleRetry(port, secret, gen);
    }, 15_000);
  }

  private connect(port: number, secret: string, gen: number): void {
    if (!this.active || gen !== this.generation) return;
    let buffer = '';
    try {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/traffic',
          method: 'GET',
          headers: { Authorization: `Bearer ${secret}` },
          agent: false,
        },
        (res) => {
          if (!this.active || gen !== this.generation) {
            res.destroy();
            return;
          }
          this.res = res;
          if (res.statusCode !== 200) {
            res.resume();
            this.scheduleRetry(port, secret, gen);
            return;
          }
          this.resetInactivityTimer(port, secret, gen);
          res.on('data', (chunk: Buffer) => {
            if (!this.active || gen !== this.generation) return;
            this.resetInactivityTimer(port, secret, gen);
            buffer += chunk.toString('utf8');
            if (buffer.length > 64 * 1024) buffer = '';
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              try {
                const parsed = JSON.parse(trimmed) as { up?: unknown; down?: unknown };
                const up = typeof parsed.up === 'number' && Number.isFinite(parsed.up) && parsed.up >= 0 ? parsed.up : 0;
                const down = typeof parsed.down === 'number' && Number.isFinite(parsed.down) && parsed.down >= 0 ? parsed.down : 0;
                this.totalUp += up;
                this.totalDown += down;
                this.lastStats = {
                  upBps: up,
                  downBps: down,
                  totalUp: this.totalUp,
                  totalDown: this.totalDown,
                  active: true,
                };
                this.onStats(this.getStats());
              } catch {
                // ignore malformed chunk
              }
            }
          });
          res.on('end', () => this.scheduleRetry(port, secret, gen));
          res.on('error', () => this.scheduleRetry(port, secret, gen));
        }
      );
      req.setTimeout(10_000, () => {
        if (gen !== this.generation) return;
        req.destroy();
        this.scheduleRetry(port, secret, gen);
      });
      req.on('error', () => this.scheduleRetry(port, secret, gen));
      req.end();
      this.req = req;
    } catch {
      this.scheduleRetry(port, secret, gen);
    }
  }

  private scheduleRetry(port: number, secret: string, gen: number): void {
    if (!this.active || gen !== this.generation || this.reconnectTimer) return;
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(port, secret, gen);
    }, 2000);
  }

  stop(): void {
    this.active = false;
    this.generation += 1;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (this.res) {
      try {
        this.res.destroy();
      } catch {
        // ignore
      }
      this.res = null;
    }
    if (this.req) {
      try {
        this.req.destroy();
      } catch {
        // ignore
      }
      this.req = null;
    }
    this.lastStats = {
      upBps: 0,
      downBps: 0,
      totalUp: this.totalUp,
      totalDown: this.totalDown,
      active: false,
    };
    this.onStats(this.getStats());
  }
}
