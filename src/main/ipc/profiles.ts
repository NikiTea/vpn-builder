import { ipcMain } from 'electron';
import net from 'node:net';
import { deleteInactiveProfile, getActiveProfileId, listProfiles, listProfilesDetailed, loadAllReadyProfiles } from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';

export function registerProfilesIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  ipcMain.handle('profiles:change', async (event, id?: string) => {
    try {
      ctx.assertValidIpcSender(event);
    } catch {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    return ctx.changeProfileInternal(id);
  });

  ipcMain.handle('profiles:delete', async (event, id: unknown) => {
    try {
      ctx.assertValidIpcSender(event);
      if (typeof id !== 'string' || !id) throw new Error('Проверьте профиль.');
      if (ctx.switching || ctx.pendingCalls || ctx.deploying || ctx.loginInProgress || ctx.gcoreSetupInProgress ||
          ctx.cleanupPromise || ctx.cleanupDone || ctx.failoverInProgress || ctx.combinedActive) {
        return { ok: false, error: ctx.cachedLocale === 'en'
          ? 'Disconnect combined VPN and wait for pending operations.'
          : 'Отключите общий VPN и дождитесь завершения текущих операций.' };
      }
      if (id === getActiveProfileId()) return await ctx.changeProfileInternal(undefined, false, id);
      ctx.switching = true;
      try {
        const erased = await deleteInactiveProfile(id);
        ctx.cachedProfiles = await listProfiles();
        ctx.lastCombinedSubUrl = null;
        ctx.syncTray();
        return { ok: true, profiles: ctx.cachedProfiles, error: erased ? undefined :
          (ctx.cachedLocale === 'en' ? 'Profile removed. Some local files are still in use.' : 'Профиль убран из списка. Часть локальных файлов занята.') };
      } finally {
        ctx.switching = false;
      }
    } catch {
      return { ok: false, error: ctx.cachedLocale === 'en'
        ? 'Could not delete the profile. Close the setup browser and retry.'
        : 'Не удалось удалить профиль. Закройте браузер мастера и повторите попытку.' };
    }
  });

  handle('profiles:listDetailed', async () => listProfilesDetailed());

  handle('profiles:buildCombinedSub', async () => {
    try {
      const ready = await loadAllReadyProfiles();
      if (ready.length === 0) {
        return { ok: false, error: 'Нет ни одного готового профиля для объединения.' };
      }
      const links: string[] = [];
      ready.forEach((p, pIdx) => {
        const host = p.state.gcoreDomain?.trim() || '';
        const fp = p.state.utlsFingerprint || 'chrome';
        const prefix = ready.length > 1 ? `[${pIdx + 1}] ` : '';
        const encodedUuid = encodeURIComponent(p.state.vlUUID);
        const encodedHost = encodeURIComponent(host);
        const encodedFp = encodeURIComponent(fp);
        for (const [ip, name] of p.state.nodes) {
          const cleanIp = ip.trim();
          if (!cleanIp) continue;
          const hostAddr = net.isIP(cleanIp) === 6 ? `[${cleanIp}]` : cleanIp;
          const label = `${prefix}${name || cleanIp}`;
          links.push(
            `vless://${encodedUuid}@${hostAddr}:443?encryption=none&security=tls&sni=${encodedHost}&fp=${encodedFp}&alpn=http%2F1.1&type=ws&host=${encodedHost}&eh=Sec-WebSocket-Protocol&ed=2560&path=%2Fvl%2Fgcore#${encodeURIComponent(label)}`
          );
        }
      });
      return {
        ok: true,
        linksText: links.join('\n'),
        totalLinks: links.length,
        profilesUsed: ready.length,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}
