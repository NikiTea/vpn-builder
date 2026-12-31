import { randomBytes, randomUUID } from 'node:crypto';
import type { GuestAction, GuestKey, GuestResult } from '../shared/guests';
import { cfRequest, type ReconnectCloudflare, unwrapCf } from './cloudflare';
import { ensureAccountInfo } from './deploy';
import { getActiveProfileId, loadState } from './store';
import type { MainContext } from './services/context';

const KEY = 'vb-guest-key-';
const ID = /^[A-Za-z0-9_-]{32}$/;
interface Entry {
  name: string;
  metadata?: {
    name?: string;
    activity?: boolean;
    metered?: boolean;
    limit?: number;
    bytes?: number;
    expiresAt?: number;
    at?: number;
    edge?: string;
  };
}

function valid(action: GuestAction): boolean {
  if (!action || typeof action !== 'object') return false;
  if (action.type === 'list') return true;
  if (action.type === 'pause') return typeof action.id === 'string' && ID.test(action.id) && typeof action.paused === 'boolean';
  if (action.type === 'revoke') return typeof action.id === 'string' && ID.test(action.id);
  return action.type === 'create' && typeof action.name === 'string' && action.name.trim().length > 0 &&
    action.name.length <= 48 && !/[\u0000-\u001f\u007f]/.test(action.name) &&
    (action.metered === undefined || typeof action.metered === 'boolean') &&
    (action.limit === undefined || (action.metered === true && Number.isSafeInteger(action.limit) && action.limit >= 1048576 && action.limit <= 1099511627776)) &&
    [0, 10, 60, 1440, 10080, 43200].includes(action.minutes) && typeof action.activity === 'boolean';
}

export async function guestAccess(ctx: MainContext, profileId: string, action: GuestAction, reconnect?: ReconnectCloudflare): Promise<GuestResult> {
  const en = ctx.cachedLocale === 'en';
  if (!valid(action) || profileId !== getActiveProfileId()) {
    return { ok: false, error: en ? 'Check the profile and guest details.' : 'Проверьте профиль и данные гостя.' };
  }
  if (ctx.deploying || ctx.loginInProgress || ctx.gcoreSetupInProgress || ctx.switching || ctx.cleanupPromise || ctx.cleanupDone) {
    return { ok: false, error: en ? 'Another operation is in progress.' : 'Дождитесь завершения операции.' };
  }
  ctx.deploying = true;
  try {
    const state = await loadState();
    if (!state.kvNamespaceId || !state.accId || !state.mainDomain || state.pendingGcoreDomain ||
        !state.gcoreDomain || (state.guestWorkerVersion !== '2' && (state.guestWorkerVersion !== '1' || action.type === 'pause' ||
          (action.type === 'create' && (!action.minutes || action.metered))))) {
      return { ok: false, error: en ? 'Update the profile Worker first.' : 'Сначала обновите Worker профиля.' };
    }
    const bootstrapPort = ctx.singbox.bootstrap.port ?? (ctx.singbox.personal.isRunning ? ctx.singbox.personal.port : null);
    const { token, accId } = await ensureAccountInfo(bootstrapPort, () => {}, undefined, state.accId, reconnect);
    if (accId !== state.accId || getActiveProfileId() !== profileId) throw new Error('Profile changed');
    const base = '/accounts/' + encodeURIComponent(accId) + '/storage/kv/namespaces/' + encodeURIComponent(state.kvNamespaceId);
    const opts = { bootstrapPort, reconnect, useExplicitToken: Boolean(state.cfApiToken?.trim()) };

    // Always allow revoking a credential directly without requiring a full KV listing (even when >10,000 KV entries exist).
    if (action.type === 'revoke') {
      const res = await cfRequest(token, base + '/values/' + KEY + action.id, { ...opts, method: 'DELETE' });
      if (!res.ok || !res.data?.success) throw new Error('Revoke failed');
      const auxiliary: string[] = ['vb-guest-pause-' + action.id, 'vb-guest-exhausted-' + action.id, 'vb-guest-seen-' + action.id];
      let usageCursor = '';
      let usagePages = 0;
      const usagePrefix = 'vb-guest-usage-' + action.id + '-';
      do {
        const page = await cfRequest<Entry[]>(token, base + '/keys?prefix=' + encodeURIComponent(usagePrefix) + '&limit=1000' +
          (usageCursor ? '&cursor=' + encodeURIComponent(usageCursor) : ''), opts).catch(() => null);
        const rows = page?.ok && page.data?.success && Array.isArray(page.data.result) ? page.data.result : null;
        if (!rows) break;
        for (const row of rows) {
          if (row?.name && row.name.startsWith(usagePrefix)) auxiliary.push(row.name);
        }
        const nextCursor = page?.data?.result_info?.cursor || '';
        if (!nextCursor || nextCursor === usageCursor) break;
        usageCursor = nextCursor;
      } while (++usagePages < 50);
      for (let i = 0; i < auxiliary.length; i += 1000) {
        await cfRequest(token, base + '/bulk/delete', { ...opts, method: 'POST', body: auxiliary.slice(i, i + 1000) }).catch(() => undefined);
      }
      // Best-effort refresh of remaining keys; if KV listing hits the 10,000 cap, revocation itself still succeeded.
      try {
        const entries = new Map<string, Entry>();
        let listCursor = '';
        do {
          const page = await cfRequest<Entry[]>(token, base + '/keys?prefix=vb-guest-&limit=1000' +
            (listCursor ? '&cursor=' + encodeURIComponent(listCursor) : ''), opts);
          const rows = unwrapCf(page, 'Guests');
          if (!Array.isArray(rows)) throw new Error('Invalid result');
          const count = entries.size;
          for (const row of rows) entries.set(row.name, row);
          listCursor = page.data?.result_info?.cursor || '';
          if (listCursor && (entries.size === count || entries.size >= 10000)) throw new Error('Incomplete guest list');
        } while (listCursor);
        const totals = new Map<string, number>();
        for (const [key, row] of entries) {
          const match = /^vb-guest-usage-([A-Za-z0-9_-]{32})-/.exec(key);
          const bytes = row.metadata?.bytes;
          if (match && bytes && Number.isSafeInteger(bytes) && bytes > 0) totals.set(match[1], (totals.get(match[1]) || 0) + bytes);
        }
        const remaining: GuestKey[] = [];
        for (const [key, { metadata }] of entries) {
          const id = key.slice(KEY.length);
          if (!key.startsWith(KEY) || !ID.test(id) || id === action.id || !metadata?.expiresAt ||
              !Number.isSafeInteger(metadata.expiresAt) || metadata.expiresAt <= Date.now()) continue;
          const activity = metadata.activity === true;
          const seen = activity ? entries.get('vb-guest-seen-' + id)?.metadata : undefined;
          remaining.push({
            id, name: typeof metadata.name === 'string' ? metadata.name.slice(0, 48) : 'Guest',
            expiresAt: metadata.expiresAt, activity, paused: entries.has('vb-guest-pause-' + id),
            metered: metadata.metered === true, used: totals.get(id) || 0, limit: metadata.limit,
            lastSeen: seen?.at && Number.isSafeInteger(seen.at) && seen.at <= Date.now() ? seen.at : undefined,
            edge: typeof seen?.edge === 'string' && /^[A-Z]{3}$/.test(seen.edge) ? seen.edge : undefined,
          });
        }
        remaining.sort((a, b) => a.expiresAt - b.expiresAt);
        return { ok: true, keys: remaining };
      } catch {
        return { ok: true, keys: [] };
      }
    }

    const entries = new Map<string, Entry>();
    let cursor = '';
    do {
      const page = await cfRequest<Entry[]>(token, base + '/keys?prefix=vb-guest-&limit=1000' +
        (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), opts);
      const rows = unwrapCf(page, 'Guests');
      if (!Array.isArray(rows)) throw new Error('Invalid result');
      const count = entries.size;
      for (const row of rows) entries.set(row.name, row);
      cursor = page.data?.result_info?.cursor || '';
      if (cursor && (entries.size === count || entries.size >= 10000)) throw new Error('Incomplete guest list');
    } while (cursor);

    const totals = new Map<string, number>();
    for (const [key, row] of entries) {
      const match = /^vb-guest-usage-([A-Za-z0-9_-]{32})-/.exec(key);
      const bytes = row.metadata?.bytes;
      if (match && bytes && Number.isSafeInteger(bytes) && bytes > 0) totals.set(match[1], (totals.get(match[1]) || 0) + bytes);
    }
    const keys: GuestKey[] = [];
    for (const [key, { metadata }] of entries) {
      const id = key.slice(KEY.length);
      if (!key.startsWith(KEY) || !ID.test(id) || !metadata?.expiresAt ||
          !Number.isSafeInteger(metadata.expiresAt) || metadata.expiresAt <= Date.now()) continue;
      const activity = metadata.activity === true;
      const seen = activity ? entries.get('vb-guest-seen-' + id)?.metadata : undefined;
      keys.push({
        id, name: typeof metadata.name === 'string' ? metadata.name.slice(0, 48) : 'Guest',
        expiresAt: metadata.expiresAt, activity, paused: entries.has('vb-guest-pause-' + id),
        metered: metadata.metered === true, used: totals.get(id) || 0, limit: metadata.limit,
        lastSeen: seen?.at && Number.isSafeInteger(seen.at) && seen.at <= Date.now() ? seen.at : undefined,
        edge: typeof seen?.edge === 'string' && /^[A-Z]{3}$/.test(seen.edge) ? seen.edge : undefined,
      });
    }
    keys.sort((a, b) => a.expiresAt - b.expiresAt);
    if (action.type === 'list') return { ok: true, keys };
    if (action.type === 'pause') {
      const grant = keys.find(k => k.id === action.id);
      if (!grant) throw new Error('Refresh');
      const key = 'vb-guest-pause-' + action.id;
      if (action.paused) {
        const result = unwrapCf(await cfRequest<{ successful_key_count: number }>(token, base + '/bulk', {
          ...opts, method: 'PUT', body: [{ key, value: '1', ...(grant.expiresAt === Number.MAX_SAFE_INTEGER ? {} :
            { expiration: Math.max(Math.ceil(grant.expiresAt / 1000), Math.ceil(Date.now() / 1000) + 65) }) }],
        }), 'Pause');
        if (result?.successful_key_count !== 1) throw new Error('Pause failed');
      } else {
        const res = await cfRequest(token, base + '/values/' + key, { ...opts, method: 'DELETE' });
        if (!res.ok || !res.data?.success) throw new Error('Resume failed');
      }
      grant.paused = action.paused;
      return { ok: true, keys };
    }

    const id = randomBytes(24).toString('base64url');
    const expiresAt = action.minutes ? Date.now() + action.minutes * 60000 : Number.MAX_SAFE_INTEGER;
    const metadata = { name: action.name.trim(), activity: action.activity, metered: !!action.metered, limit: action.limit, expiresAt };
    const result = unwrapCf(await cfRequest<{ successful_key_count: number; unsuccessful_keys?: string[] }>(
      token, base + '/bulk', {
        ...opts, method: 'PUT',
        body: [{
          key: KEY + id, ...(action.minutes ? { expiration: Math.ceil(expiresAt / 1000) } : {}), metadata,
          value: JSON.stringify({ uuid: randomUUID(), name: action.name.trim(), expiresAt, activity: action.activity, metered: !!action.metered, limit: action.limit, version: 2 }),
        }],
      }), 'Create guest');
    if (result?.successful_key_count !== 1 || result.unsuccessful_keys?.length) throw new Error('Write failed');
    const created = { id, ...metadata };
    return { ok: true, keys: [created, ...keys], created };
  } catch (error) {
    if (error instanceof Error && error.name === 'CloudflareLoginCancelled') return { ok: false, error: error.message };
    // KV error details can contain a bearer URL or key.
    return { ok: false, error: en
      ? 'Could not confirm the change. Check Cloudflare KV access and refresh the list.'
      : 'Нет подтверждения от Cloudflare. Проверьте доступ к KV и обновите список.' };
  } finally {
    ctx.deploying = false;
  }
}
