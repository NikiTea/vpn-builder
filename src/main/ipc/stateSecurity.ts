import { dialog } from 'electron';
import fs from 'node:fs';
import net from 'node:net';
import type { BuilderState } from '../../shared/types';
import { parseChainProxyOutbound } from '../singbox';
import {
  canEncryptState,
  exportPortableBackup,
  getStatePath,
  importPortableBackup,
  loadState,
  restoreStateBackup,
  rotateProfileSecrets,
  updateState,
} from '../store';
import type { MainContext, TypedIpcHandle } from '../services/context';
import { applyAutoStartSetting, isDisallowedNodeIpv4, parseDomains } from '../services/helpers';

export function registerStateSecurityIpc(handle: TypedIpcHandle, ctx: MainContext): void {
  handle('state:update', async (_e, patch: Partial<BuilderState>) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Некорректные настройки.');
    const allowed: Partial<BuilderState> = {};
    if (patch.subscriptionTitle !== undefined) {
      if (
        typeof patch.subscriptionTitle !== 'string' ||
        patch.subscriptionTitle.length > 80 ||
        /[\r\n\0]/.test(patch.subscriptionTitle)
      ) {
        throw new Error('Название подписки должно содержать до 80 символов.');
      }
      allowed.subscriptionTitle = patch.subscriptionTitle.trim();
    }
    if (patch.nodes !== undefined) {
      if (Array.isArray(patch.nodes) && patch.nodes.length === 0) {
        throw new Error('Оставьте хотя бы один IP-адрес Gcore.');
      }
      if (!Array.isArray(patch.nodes) || patch.nodes.length > 100) throw new Error('Некорректный список IPv4.');
      const seenIps = new Set<string>();
      const normalizedNodes: Array<[string, string]> = [];
      for (const n of patch.nodes) {
        if (!Array.isArray(n) || n.length !== 2 || typeof n[0] !== 'string' || typeof n[1] !== 'string') {
          throw new Error('Некорректный список IPv4.');
        }
        const ip = n[0].trim();
        const label = n[1];
        if (label.length > 120 || net.isIP(ip) !== 4) {
          throw new Error('Некорректный список IPv4.');
        }
        if (isDisallowedNodeIpv4(ip)) {
          throw new Error(`Недопустимый приватный или зарезервированный IPv4: ${ip}`);
        }
        if (seenIps.has(ip)) {
          throw new Error(`Дублирующийся IPv4-адрес: ${ip}`);
        }
        seenIps.add(ip);
        normalizedNodes.push([ip, label]);
      }
      allowed.nodes = normalizedNodes;
      const current = await loadState();
      const selected = /^node-(\d+)$/.exec(current.selectedNodeTag ?? '');
      if (selected) {
        const ip = current.nodes[Number(selected[1]) - 1]?.[0];
        const newIndex = normalizedNodes.findIndex(([address]) => address === ip);
        allowed.selectedNodeTag = newIndex < 0 ? 'auto' : 'node-' + (newIndex + 1);
      }
    }
    if (typeof patch.autoReconnect === 'boolean') allowed.autoReconnect = patch.autoReconnect;
    if (typeof patch.protectSystemProxy === 'boolean') allowed.protectSystemProxy = patch.protectSystemProxy;
    if (typeof patch.minimizeToTray === 'boolean') allowed.minimizeToTray = patch.minimizeToTray;
    if (typeof patch.autoStart === 'boolean') {
      allowed.autoStart = patch.autoStart;
      applyAutoStartSetting(patch.autoStart);
    }
    if (typeof patch.autoFailoverIp === 'boolean') allowed.autoFailoverIp = patch.autoFailoverIp;
    if (typeof patch.autoFailoverProfile === 'boolean') allowed.autoFailoverProfile = patch.autoFailoverProfile;
    if (typeof patch.killSwitch === 'boolean') allowed.killSwitch = patch.killSwitch;
    if (typeof patch.notifications === 'boolean') allowed.notifications = patch.notifications;
    if (typeof patch.showTelegramOnHome === 'boolean') allowed.showTelegramOnHome = patch.showTelegramOnHome;
    if (patch.connectionMode === 'proxy' || patch.connectionMode === 'tun') {
      allowed.connectionMode = patch.connectionMode;
      allowed.connectionModeConfirmed =
        typeof patch.connectionModeConfirmed === 'boolean' ? patch.connectionModeConfirmed : true;
    } else if (typeof patch.connectionModeConfirmed === 'boolean') {
      allowed.connectionModeConfirmed = patch.connectionModeConfirmed;
    }
    if (typeof patch.hotkey === 'string' && patch.hotkey.length <= 64 && !/[\r\n\0]/.test(patch.hotkey)) {
      allowed.hotkey = patch.hotkey.trim();
    }
    if (patch.language === 'auto' || patch.language === 'ru' || patch.language === 'en') {
      allowed.language = patch.language;
    }
    if (patch.theme === 'dark' || patch.theme === 'light' || patch.theme === 'system') {
      allowed.theme = patch.theme;
    }
    if (patch.backgroundWaves === 'auto' || patch.backgroundWaves === 'on' || patch.backgroundWaves === 'off') {
      allowed.backgroundWaves = patch.backgroundWaves;
    }
    const updated = await updateState(allowed);
    // Register the hotkey only after the state is safely saved, so a failed
    // write can never leave the global shortcut out of sync with state.json.
    if (allowed.hotkey !== undefined) ctx.registerVpnHotkey(allowed.hotkey);
    ctx.syncLogSecrets(updated);
    if (allowed.autoFailoverIp !== undefined) ctx.nodeHealth?.refresh();
    ctx.syncTray();
    return updated;
  });

  handle('state:backup', async () => {
    if (ctx.cleanupPromise || ctx.cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (!(await canEncryptState())) return { ok: false, error: 'Системное шифрование недоступно.' };
    try {
      const state = await loadState();
      // Force migration before exporting; copy only encrypted state, never OAuth credentials.
      const updated = await updateState({});
      ctx.syncLogSecrets(updated);
      const selected = await dialog.showSaveDialog({
        title: 'Зашифрованная резервная копия',
        defaultPath: `${state.projectName}.vpnbackup`,
        filters: [{ name: 'VPN Builder', extensions: ['vpnbackup'] }],
      });
      if (selected.canceled || !selected.filePath) return { ok: false, canceled: true };
      const encrypted = fs.readFileSync(getStatePath());
      if (JSON.parse(encrypted.toString('utf8')).encrypted !== true) {
        return { ok: false, error: 'Конфигурация не зашифрована; экспорт отменён.' };
      }
      fs.writeFileSync(selected.filePath, encrypted, { mode: 0o600 });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  handle('state:restore', async () => {
    if (ctx.cleanupPromise || ctx.cleanupDone) return { ok: false, error: 'Приложение завершает работу.' };
    if (
      ctx.deploying ||
      ctx.loginInProgress ||
      ctx.gcoreSetupInProgress ||
      ctx.desiredPersonal ||
      ctx.sysProxy.enabled ||
      ctx.singbox.telegram.isRunning ||
      ctx.singbox.bootstrap.isRunning
    ) {
      return { ok: false, error: 'Остановите прокси и дождитесь завершения деплоя.' };
    }
    const selected = await dialog.showOpenDialog({
      title: 'Восстановить конфигурацию',
      properties: ['openFile'],
      filters: [{ name: 'VPN Builder', extensions: ['vpnbackup'] }],
    });
    if (selected.canceled || !selected.filePaths[0]) return { ok: false, canceled: true };
    const confirm = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Отмена', 'Заменить конфигурацию'],
      defaultId: 0,
      cancelId: 0,
      message: 'Текущая конфигурация будет заменена. Сначала сохраните её копию.',
    });
    if (confirm.response !== 1) return { ok: false, canceled: true };
    if (
      ctx.cleanupPromise ||
      ctx.cleanupDone ||
      ctx.deploying ||
      ctx.loginInProgress ||
      ctx.gcoreSetupInProgress ||
      ctx.desiredPersonal ||
      ctx.sysProxy.enabled ||
      ctx.singbox.telegram.isRunning ||
      ctx.singbox.bootstrap.isRunning
    ) {
      return { ok: false, error: 'Сначала остановите активные операции.' };
    }
    try {
      const restored = await restoreStateBackup(selected.filePaths[0]);
      ctx.syncLogSecrets(restored);
      return { ok: true, state: restored };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });

  handle('security:update-settings', async (event, patch: unknown) => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || event.sender !== ctx.mainWindow.webContents) {
      throw new Error('Недопустимый отправитель IPC.');
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('Некорректные настройки безопасности.');
    }
    const raw = patch as Record<string, unknown>;
    const allowed: Partial<BuilderState> = {};
    if (raw.dnsUpstream !== undefined) {
      if (raw.dnsUpstream !== 'cloudflare' && raw.dnsUpstream !== 'quad9' && raw.dnsUpstream !== 'adguard') {
        throw new Error('Недопустимый DoH DNS-провайдер.');
      }
      allowed.dnsUpstream = raw.dnsUpstream;
    }
    if (raw.strictTls13 !== undefined) {
      if (typeof raw.strictTls13 !== 'boolean') {
        throw new Error('Некорректное значение настройки строгого TLS 1.3.');
      }
      allowed.strictTls13 = raw.strictTls13;
    }
    if (raw.utlsFingerprint !== undefined) {
      if (
        raw.utlsFingerprint !== 'chrome' &&
        raw.utlsFingerprint !== 'firefox' &&
        raw.utlsFingerprint !== 'safari' &&
        raw.utlsFingerprint !== 'randomized'
      ) {
        throw new Error('Недопустимый отпечаток uTLS.');
      }
      allowed.utlsFingerprint = raw.utlsFingerprint;
    }
    if (raw.tlsFragment !== undefined) {
      if (raw.tlsFragment !== 'off' && raw.tlsFragment !== 'fragment' && raw.tlsFragment !== 'record') {
        throw new Error('Недопустимый режим TLS Fragment.');
      }
      allowed.tlsFragment = raw.tlsFragment;
    }
    if (raw.adBlock !== undefined) {
      if (typeof raw.adBlock !== 'boolean') {
        throw new Error('Некорректное значение блокировки рекламы.');
      }
      allowed.adBlock = raw.adBlock;
    }
    if (raw.splitMode !== undefined) {
      if (raw.splitMode !== 'all' && raw.splitMode !== 'foreign' && raw.splitMode !== 'sites') {
        throw new Error('Недопустимый режим раздельного туннелирования.');
      }
      allowed.splitMode = raw.splitMode;
    }
    if (raw.connectionMode !== undefined) {
      if (raw.connectionMode !== 'proxy' && raw.connectionMode !== 'tun') {
        throw new Error('Недопустимый режим подключения.');
      }
      allowed.connectionMode = raw.connectionMode;
      allowed.connectionModeConfirmed =
        typeof raw.connectionModeConfirmed === 'boolean' ? raw.connectionModeConfirmed : true;
    } else if (typeof raw.connectionModeConfirmed === 'boolean') {
      allowed.connectionModeConfirmed = raw.connectionModeConfirmed;
    }
    for (const field of ['directDomains', 'vpnDomains'] as const) {
      if (raw[field] !== undefined) allowed[field] = parseDomains(raw[field]);
    }
    if (raw.directApps !== undefined) {
      if (!Array.isArray(raw.directApps) || raw.directApps.length > 100) {
        throw new Error('Некорректный список приложений-исключений (максимум 100).');
      }
      const seen = new Set<string>();
      const cleaned: string[] = [];
      for (const item of raw.directApps) {
        if (typeof item !== 'string') continue;
        const entry = item.trim().replace(/[\r\n\0]+/g, '');
        if (!entry || entry.length > 260) continue;
        const k = entry.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        cleaned.push(entry);
      }
      allowed.directApps = cleaned;
    }
    if (raw.appsSplitMode !== undefined) {
      if (raw.appsSplitMode !== 'exclude' && raw.appsSplitMode !== 'include') {
        throw new Error('Недопустимый режим фильтрации приложений.');
      }
      allowed.appsSplitMode = raw.appsSplitMode;
    }
    if (raw.chainProxyUrl !== undefined) {
      if (typeof raw.chainProxyUrl !== 'string') {
        throw new Error('Некорректная ссылка Chain Proxy.');
      }
      const trimmedChain = raw.chainProxyUrl.trim();
      if (!trimmedChain) {
        allowed.chainProxyUrl = '';
      } else {
        if (!parseChainProxyOutbound(trimmedChain)) {
          throw new Error('Некорректный формат Chain Proxy. Поддерживаются socks5://, http:// и https://.');
        }
        allowed.chainProxyUrl = trimmedChain;
      }
    }
    const updated = await updateState(allowed);
    ctx.syncLogSecrets(updated);
    if (ctx.singbox.personal.isRunning || ctx.singbox.telegram.isRunning) {
      ctx.emitLog(
        'myvpn',
        'Настройки шифрования обновлены. Перезапустите VPN или Telegram-прокси, чтобы применить изменения.',
        'info'
      );
    }
    return updated;
  });

  handle('security:rotate-keys', async (event) => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || event.sender !== ctx.mainWindow.webContents) {
      throw new Error('Недопустимый отправитель IPC.');
    }
    if (
      ctx.deploying ||
      ctx.loginInProgress ||
      ctx.gcoreSetupInProgress ||
      ctx.desiredPersonal ||
      ctx.sysProxy.enabled ||
      ctx.singbox.telegram.isRunning ||
      ctx.singbox.bootstrap.isRunning ||
      ctx.cleanupPromise ||
      ctx.cleanupDone
    ) {
      return {
        ok: false,
        error: 'Остановите прокси и дождитесь завершения активных операций перед ротацией ключей.',
      };
    }
    try {
      const state = await rotateProfileSecrets();
      ctx.syncLogSecrets(state);
      ctx.emitLog(
        'app',
        'Ключи профиля ротированы. Передеплойте BPB Worker и обновите подписку на устройствах.',
        'warn'
      );
      return { ok: true, state };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  });

  handle('security:export-portable-backup', async (event, passphrase: unknown) => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || event.sender !== ctx.mainWindow.webContents) {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (typeof passphrase !== 'string' || passphrase.length < 8) {
      return { ok: false, error: 'Пароль должен содержать не менее 8 символов.' };
    }
    try {
      const state = await loadState();
      const selected = await dialog.showSaveDialog({
        title: 'Экспорт портативной резервной копии',
        defaultPath: `${state.projectName}.vpnbak`,
        filters: [{ name: 'VPN Builder Portable Backup', extensions: ['vpnbak'] }],
      });
      if (selected.canceled || !selected.filePath) {
        return { ok: false, canceled: true };
      }
      if (ctx.cleanupPromise || ctx.cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.' };
      }
      const encryptedJson = await exportPortableBackup(passphrase);
      fs.writeFileSync(selected.filePath, encryptedJson, { mode: 0o600, encoding: 'utf8' });
      ctx.emitLog('app', 'Портативная зашифрованная резервная копия (.vpnbak) сохранена.', 'info');
      return { ok: true, path: selected.filePath };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  });

  handle('security:import-portable-backup', async (event, passphrase: unknown) => {
    if (!ctx.mainWindow || ctx.mainWindow.isDestroyed() || event.sender !== ctx.mainWindow.webContents) {
      return { ok: false, error: 'Недопустимый отправитель IPC.' };
    }
    if (ctx.cleanupPromise || ctx.cleanupDone) {
      return { ok: false, error: 'Приложение завершает работу.' };
    }
    if (typeof passphrase !== 'string' || passphrase.length < 8) {
      return { ok: false, error: 'Пароль должен содержать не менее 8 символов.' };
    }
    if (
      ctx.deploying ||
      ctx.loginInProgress ||
      ctx.gcoreSetupInProgress ||
      ctx.desiredPersonal ||
      ctx.sysProxy.enabled ||
      ctx.singbox.telegram.isRunning ||
      ctx.singbox.bootstrap.isRunning
    ) {
      return { ok: false, error: 'Остановите прокси и дождитесь завершения деплоя.' };
    }
    try {
      const selected = await dialog.showOpenDialog({
        title: 'Импорт портативной резервной копии',
        properties: ['openFile'],
        filters: [{ name: 'VPN Builder Portable Backup', extensions: ['vpnbak'] }],
      });
      if (selected.canceled || !selected.filePaths[0]) {
        return { ok: false, canceled: true };
      }
      const confirm = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Отмена', 'Заменить конфигурацию'],
        defaultId: 0,
        cancelId: 0,
        message:
          'Текущая конфигурация будет заменена данными из портативной резервной копии. Сначала сохраните её копию.',
      });
      if (confirm.response !== 1) {
        return { ok: false, canceled: true };
      }
      if (ctx.cleanupPromise || ctx.cleanupDone) {
        return { ok: false, error: 'Приложение завершает работу.' };
      }
      if (
        ctx.deploying ||
        ctx.loginInProgress ||
        ctx.gcoreSetupInProgress ||
        ctx.desiredPersonal ||
        ctx.sysProxy.enabled ||
        ctx.singbox.telegram.isRunning ||
        ctx.singbox.bootstrap.isRunning
      ) {
        return { ok: false, error: 'Сначала остановите активные операции.' };
      }
      const filePath = selected.filePaths[0];
      const stat = fs.statSync(filePath);
      if (typeof stat.isFile === 'function' && !stat.isFile()) {
        return { ok: false, error: 'Выбранный путь не является файлом резервной копии.' };
      }
      if (stat.size > 1024 * 1024) {
        return { ok: false, error: 'Файл резервной копии слишком большой (максимум 1 МБ).' };
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      if (
        ctx.cleanupPromise ||
        ctx.cleanupDone ||
        ctx.deploying ||
        ctx.loginInProgress ||
        ctx.gcoreSetupInProgress ||
        ctx.desiredPersonal ||
        ctx.sysProxy.enabled ||
        ctx.singbox.telegram.isRunning ||
        ctx.singbox.bootstrap.isRunning
      ) {
        return { ok: false, error: 'Сначала остановите активные операции.' };
      }
      const state = await importPortableBackup(raw, passphrase);
      ctx.syncLogSecrets(state);
      ctx.emitLog('app', 'Портативная резервная копия (.vpnbak) успешно импортирована.', 'info');
      return { ok: true, state };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  });
}
