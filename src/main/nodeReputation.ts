import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { RustNodeProbeItem } from './rustProbe';

export type NodeDpiReputationStatus = 'ok' | 'stall16k' | 'dpi_reset' | 'timeout' | 'unknown';

export interface NodeReputationEntry {
  ip: string;
  score: number; // 0..100
  okCount: number;
  stallCount: number;
  failCount: number;
  lastLatencyMs?: number;
  dpiStatus: NodeDpiReputationStatus;
  blacklistedUntil?: number;
  updatedAt: number;
}

const STALL_BLACKLIST_FIRST_MS = 30 * 60 * 1000; // 30 min
const STALL_BLACKLIST_REPEAT_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_ENTRIES = 200;

let cache: Record<string, NodeReputationEntry> | null = null;

function reputationFilePath(): string | null {
  try {
    const dir = app?.getPath?.('userData');
    if (!dir) return null;
    return path.join(dir, 'node-reputation.json');
  } catch {
    return null;
  }
}

function loadStore(): Record<string, NodeReputationEntry> {
  if (cache) return cache;
  const file = reputationFilePath();
  if (!file) {
    cache = {};
    return cache;
  }
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, NodeReputationEntry>;
      if (parsed && typeof parsed === 'object') {
        cache = parsed;
        return cache;
      }
    }
  } catch {
    // ignore corrupt cache and start clean
  }
  cache = {};
  return cache;
}

function saveStore(): void {
  const file = reputationFilePath();
  if (!file || !cache) return;
  try {
    const entries = Object.entries(cache);
    if (entries.length > MAX_ENTRIES) {
      entries.sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
      cache = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
    }
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    // non-fatal cache write error
  }
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function ensureEntry(store: Record<string, NodeReputationEntry>, ip: string): NodeReputationEntry {
  const existing = store[ip];
  if (existing) return existing;
  const created: NodeReputationEntry = {
    ip,
    score: 50,
    okCount: 0,
    stallCount: 0,
    failCount: 0,
    dpiStatus: 'unknown',
    updatedAt: Date.now(),
  };
  store[ip] = created;
  return created;
}

export function recordNodeHealthy(ip: string, latencyMs?: number): NodeReputationEntry {
  const store = loadStore();
  const entry = ensureEntry(store, ip.trim());
  entry.okCount += 1;
  entry.dpiStatus = 'ok';
  entry.blacklistedUntil = undefined;
  if (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs > 0) {
    entry.lastLatencyMs = Math.round(latencyMs);
  }
  const speedBonus = entry.lastLatencyMs !== undefined && entry.lastLatencyMs < 150 ? 15 : 8;
  entry.score = clampScore(Math.max(entry.score, 55) + speedBonus);
  entry.updatedAt = Date.now();
  saveStore();
  return entry;
}

export function recordNodeStall(ip: string): NodeReputationEntry {
  const store = loadStore();
  const entry = ensureEntry(store, ip.trim());
  entry.stallCount += 1;
  entry.dpiStatus = 'stall16k';
  const penaltyMs = entry.stallCount >= 2 ? STALL_BLACKLIST_REPEAT_MS : STALL_BLACKLIST_FIRST_MS;
  entry.blacklistedUntil = Date.now() + penaltyMs;
  entry.score = clampScore(Math.min(entry.score - 45, 15));
  entry.updatedAt = Date.now();
  saveStore();
  return entry;
}

export function recordNodeProbeResults(results: RustNodeProbeItem[]): Record<string, NodeReputationEntry> {
  const store = loadStore();
  const now = Date.now();
  for (const r of results) {
    const ip = r.ip?.trim();
    if (!ip) continue;
    const entry = ensureEntry(store, ip);
    entry.updatedAt = now;
    if (r.ok) {
      const rtt = r.tlsMs ?? r.tcpMs ?? undefined;
      if (typeof rtt === 'number') entry.lastLatencyMs = Math.round(rtt);
      entry.okCount += 1;
      // Preserve an active 16KB stall blacklist until a full payload transfer clears it
      const isStillStallBlacklisted =
        entry.dpiStatus === 'stall16k' &&
        typeof entry.blacklistedUntil === 'number' &&
        entry.blacklistedUntil > now;
      if (!isStillStallBlacklisted) {
        entry.dpiStatus = 'ok';
        const latencyScore = rtt !== undefined ? Math.max(40, 100 - Math.round(rtt / 8)) : 70;
        entry.score = clampScore(Math.round((entry.score + latencyScore) / 2));
      }
    } else {
      entry.failCount += 1;
      entry.lastLatencyMs = undefined;
      entry.dpiStatus =
        r.dpiStatus === 'dpi_reset' ? 'dpi_reset' : r.dpiStatus === 'tls_alert' ? 'unknown' : 'timeout';
      entry.score = clampScore(entry.score - 25);
    }
  }
  saveStore();
  return getNodeReputationMap();
}

export function isNodeBlacklisted(ip: string, now = Date.now()): boolean {
  const entry = loadStore()[ip.trim()];
  return Boolean(entry?.blacklistedUntil && entry.blacklistedUntil > now);
}

export function getNodeReputationMap(): Record<string, NodeReputationEntry> {
  const store = loadStore();
  const now = Date.now();
  const out: Record<string, NodeReputationEntry> = {};
  for (const [ip, entry] of Object.entries(store)) {
    const activeBlacklist = entry.blacklistedUntil && entry.blacklistedUntil > now ? entry.blacklistedUntil : undefined;
    out[ip] = {
      ...entry,
      blacklistedUntil: activeBlacklist,
    };
  }
  return out;
}

export function clearNodeBlacklist(): Record<string, NodeReputationEntry> {
  const store = loadStore();
  for (const entry of Object.values(store)) {
    entry.blacklistedUntil = undefined;
    if (entry.dpiStatus === 'stall16k') {
      entry.dpiStatus = 'unknown';
      entry.score = Math.max(entry.score, 45);
    }
  }
  saveStore();
  return getNodeReputationMap();
}

/**
 * Sorts profile nodes so verified fast non-blacklisted nodes come first and
 * 16KB-stalled / blacklisted nodes are pushed to the end (preserving relative order on ties).
 */
export function sortNodesByReputation(nodes: [string, string][]): [string, string][] {
  if (nodes.length <= 1) return nodes;
  const store = loadStore();
  const now = Date.now();
  return nodes
    .map((node, index) => {
      const entry = store[node[0].trim()];
      const blacklisted = Boolean(entry?.blacklistedUntil && entry.blacklistedUntil > now);
      const score = entry ? entry.score : 50;
      const latency = entry?.lastLatencyMs ?? 9999;
      return { node, index, blacklisted, score, latency };
    })
    .sort((a, b) => {
      if (a.blacklisted !== b.blacklisted) return a.blacklisted ? 1 : -1;
      if (a.score !== b.score) return b.score - a.score;
      if (a.latency !== b.latency) return a.latency - b.latency;
      return a.index - b.index;
    })
    .map((item) => item.node);
}

export function resetNodeReputationCacheForTests(): void {
  cache = null;
}
