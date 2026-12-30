import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BuilderState } from '../shared/types';
import {
  buildMultipartFormData,
  cfRequest,
  readOAuthToken,
  resolveCloudflareAccount,
  unwrapCf,
  type CfLogFn,
  type ReconnectCloudflare,
} from './cloudflare';
import { guestWorkerSource } from './guestWorker';
import { loadState, recordResources, updateState } from './store';

const COMPAT_DATE = '2026-06-03';
const ALLOWED_UTLS_FINGERPRINTS: ReadonlySet<string> = new Set([
  'chrome',
  'firefox',
  'safari',
  'randomized',
]);
const KV_PAGE_SIZE = 100;
const KV_MAX_PAGES = 20;

function sanitizeCommentText(raw: string): string {
  return raw.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
}

export function validateGeneratedSubscription(state: BuilderState): string[] {
  const host = normalizeGcoreDomain(state.gcoreDomain || 'your-resource.gcorecdn.com');
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(state.vlUUID)) throw new Error('Проверьте UUID подписки.');
  if (!Array.isArray(state.nodes) || !state.nodes.length || state.nodes.length > 100) throw new Error('Подписка должна содержать от 1 до 100 узлов.');
  const links = state.nodes.map(([ip, name]) => {
    const url = new URL('vless://' + state.vlUUID + '@' + normalizeNodeAddress(ip) + ':443');
    if (!url.hostname || /[\s\r\n\0/?#@]/.test(ip) || url.port !== '443') throw new Error('Некорректный адрес узла подписки.');
    url.search = new URLSearchParams({ encryption: 'none', security: 'tls', sni: host,
      fp: ALLOWED_UTLS_FINGERPRINTS.has(state.utlsFingerprint ?? '') ? state.utlsFingerprint! : 'chrome',
      alpn: 'http/1.1', type: 'ws', host, eh: 'Sec-WebSocket-Protocol', ed: '2560', path: '/vl/gcore' }).toString();
    url.hash = name || ip;
    return url.href;
  });
  if (new Set(links.map(link => new URL(link).host)).size !== links.length) throw new Error('Подписка содержит повторяющиеся адреса.');
  return links;
}

export async function publishCombinedSubscription(
  profiles: BuilderState[], bootstrapPort: number | null, onLog: CfLogFn, reconnect?: ReconnectCloudflare,
): Promise<string> {
  const { accId, token } = await ensureAccountInfo(bootstrapPort, onLog, undefined, undefined, reconnect);
  return writeCombinedSubscription(await loadState(), profiles, accId, token, bootstrapPort, reconnect);
}

async function writeCombinedSubscription(
  state: BuilderState, profiles: BuilderState[], accId: string, token: string, bootstrapPort: number | null, reconnect?: ReconnectCloudflare,
): Promise<string> {
  const links = profiles.flatMap(validateGeneratedSubscription);
  if (!links.length || links.length > 1000) throw new Error('Общая подписка должна содержать от 1 до 1000 узлов.');
  if (!state.kvNamespaceId || !state.gcoreDomain || !state.mainDomain) throw new Error('Сначала опубликуйте текущий профиль.');
  const response = await cfRequest(token, '/accounts/' + encodeURIComponent(accId) + '/storage/kv/namespaces/' +
    encodeURIComponent(state.kvNamespaceId) + '/values/' + encodeURIComponent('builder-combined-' + state.securePath), {
    method: 'PUT', body: { links, title: state.subscriptionTitle || state.projectName },
    bootstrapPort, reconnect, useExplicitToken: Boolean(state.cfApiToken?.trim()),
  });
  unwrapCf(response, 'Публикация общей подписки');
  return 'https://' + normalizeGcoreDomain(state.gcoreDomain) + '/' + state.securePath + '/combined';
}

function normalizeGcoreDomain(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let value = trimmed.replace(/^https?:\/\//i, '');
  value = value.split(/[/?#]/, 1)[0];
  if (!value.startsWith('[')) {
    value = value.replace(/:\d+$/, '');
  }
  value = value.replace(/\.+$/, '').toLowerCase();
  if (
    !value ||
    value.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(value) ||
    value.includes('..') ||
    value.split('.').some((label) => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))
  ) {
    throw new Error(`Некорректный домен Gcore CDN: "${sanitizeCommentText(trimmed).slice(0, 100)}"`);
  }
  return value;
}

function normalizeNodeAddress(raw: unknown): string {
  let addr = String(raw ?? '').trim();
  if (!addr) return '';
  if (addr.includes(':')) {
    const bare = addr.replace(/^\[+|\]+$/g, '');
    addr = bare ? `[${bare}]` : '';
  }
  return addr;
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function randomChars(charset: string, length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[bytes[i] % charset.length];
  }
  return out;
}

function generatePadding(): string {
  const charset = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const lines: string[] = [];
  for (let i = 0; i < 80; i++) {
    lines.push(`let __var_${randomChars(charset, 10)}_${i} = ${crypto.randomInt(0, 100000)};`);
  }
  for (let i = 0; i < 80; i++) {
    lines.push(`function __func_${randomChars(charset, 10)}_${i}() { return ${crypto.randomInt(0, 1000)}; }`);
  }
  return lines.join('\n');
}

export function getRawWorkerPath(): string {
  try {
    const override = path.join(app.getPath('userData'), 'raw-worker.override.js');
    if (fs.existsSync(override)) return override;
  } catch {
    // Fallback to bundled raw-worker.js
  }
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'raw-worker.js');
  }
  const local = path.join(app.getAppPath(), 'resources', 'raw-worker.js');
  if (fs.existsSync(local)) return local;
  return path.resolve(app.getAppPath(), '..', 'weather-notes-cf', 'raw-worker.js');
}

export async function ensureAccountInfo(
  bootstrapPort: number | null,
  onLog: CfLogFn,
  explicitApiToken?: string,
  expectedAccountId?: string,
  reconnect?: ReconnectCloudflare
): Promise<{ accId: string; accEmail: string; token: string }> {
  const state = await loadState();
  const apiToken = (explicitApiToken ?? state.cfApiToken)?.trim() || '';
  const useExplicitToken = Boolean(apiToken);
  let token = apiToken;
  if (!useExplicitToken) {
    try {
      token = readOAuthToken();
    } catch (error) {
      // A restored profile may have its account metadata but no local OAuth session.
      if (!reconnect || !(state.accId || state.cfAccountId) ||
          !/ещё не авторизовались|токен cloudflare не найден/i.test(String(error))) throw error;
      token = await reconnect();
    }
  }

  const preferredAccountId = state.cfAccountId?.trim() || '';
  let accounts: Array<{ id: string; name: string }>;
  let selectedAccount: { id: string; name: string } | undefined;

  if (typeof resolveCloudflareAccount === 'function') {
    try {
      const resolved = await resolveCloudflareAccount({
        token,
        preferredAccountId: preferredAccountId || undefined,
        bootstrapPort,
        reconnect,
        useExplicitToken,
      });
      accounts = resolved.accounts;
      selectedAccount = resolved.account;
    } catch (err) {
      if (!preferredAccountId || (err as Error | null)?.name !== 'CloudflareAccountMissing') throw err;
      const fallback = await resolveCloudflareAccount({
        token,
        bootstrapPort,
        reconnect,
        useExplicitToken,
      });
      accounts = fallback.accounts;
      selectedAccount = fallback.account;
      onLog(
        `Выбранный аккаунт Cloudflare (${preferredAccountId}) не найден — используется «${selectedAccount.name}» (${selectedAccount.id}).`,
        'warn'
      );
    }
  } else {
    const accountsResp = await cfRequest<Array<{ id: string; name: string }>>(
      token,
      '/accounts',
      { bootstrapPort, reconnect, useExplicitToken }
    );
    accounts = unwrapCf(accountsResp, 'GET /accounts');
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw new Error('Не найдено ни одного аккаунта Cloudflare.');
    }
    selectedAccount = preferredAccountId
      ? accounts.find((a) => a.id === preferredAccountId) ?? accounts[0]
      : accounts[0];
  }

  if (state.accId && !preferredAccountId) {
    selectedAccount = accounts.find((a) => a.id === state.accId);
    if (!selectedAccount) {
      throw new Error('Токен не имеет доступа к аккаунту этого VPN. Выберите правильный аккаунт или создайте новый профиль.');
    }
  }
  if (!selectedAccount) {
    throw new Error('Не найдено ни одного аккаунта Cloudflare.');
  }
  const accId = selectedAccount.id;
  if (expectedAccountId && accId !== expectedAccountId) {
    throw new Error('Для перевыпуска нужен исходный аккаунт Cloudflare.');
  }
  if (accounts.length > 1) {
    onLog(
      `Найдено ${accounts.length} аккаунтов Cloudflare — выбран «${selectedAccount.name}» (${accId}).`,
      'warn'
    );
  }

  let accEmail = state.accEmail || '';
  const userResp = await cfRequest<{ email?: string }>(token, '/user', { bootstrapPort, reconnect, useExplicitToken });
  if (userResp.ok && userResp.data?.success && userResp.data.result?.email) {
    accEmail = String(userResp.data.result.email).toLowerCase();
  } else {
    accEmail = selectedAccount.name || `cf-${accId.slice(0, 8)}`;
  }
  accEmail = sanitizeCommentText(accEmail);
  if (!accEmail) {
    throw new Error('Не удалось определить email аккаунта Cloudflare.');
  }

  await updateState({ accId, accEmail, ...(explicitApiToken ? { cfApiToken: apiToken } : {}) });
  return { accId, accEmail, token };
}

export async function deployBpbPages(
  bootstrapPort: number | null,
  onLog: CfLogFn,
  gcoreDomain?: string,
  reissue?: { combinedProfiles?: BuilderState[] },
  reconnect?: ReconnectCloudflare
): Promise<BuilderState> {
  const rawWorkerPath = getRawWorkerPath();
  if (!fs.existsSync(rawWorkerPath)) {
    throw new Error(`Не найден файл raw-worker.js по пути ${rawWorkerPath}`);
  }
  if (gcoreDomain !== undefined && gcoreDomain.trim() !== '') {
    normalizeGcoreDomain(gcoreDomain);
  }

  const draft = await loadState();
  if (reissue && (!draft.mainDomain || !draft.gcoreDomain || draft.pendingGcoreDomain || !draft.securePath)) {
    throw new Error('Сначала завершите настройку профиля.');
  }
  validateGeneratedSubscription({ ...draft, gcoreDomain: gcoreDomain || draft.gcoreDomain });
  const { accId, accEmail, token } = await ensureAccountInfo(
    bootstrapPort, onLog, undefined, reissue ? draft.accId || draft.cfAccountId : undefined, reconnect
  );
  const persisted = await loadState();
  // Only rotate the subscription path. Existing VPN and Telegram credentials stay intact.
  const state = reissue ? { ...persisted, securePath: crypto.randomBytes(18).toString('base64url') } : persisted;
  const useExplicitToken = Boolean(state.cfApiToken?.trim());
  const rawTargetDomain =
    gcoreDomain !== undefined && gcoreDomain.trim() !== '' ? gcoreDomain : state.gcoreDomain;
  const normalizedGcoreDomain =
    rawTargetDomain !== undefined && rawTargetDomain.trim() !== ''
      ? normalizeGcoreDomain(rawTargetDomain)
      : undefined;
  const encodedAccId = encodeURIComponent(accId);
  const encodedProjectName = encodeURIComponent(state.projectName);
  const kvTitle = `${state.projectName}-kv`;

  onLog(`Аккаунт: ${accEmail} (${accId})`, 'info');
  const namespaces: Array<{ id: string; title: string }> = [];
  for (let page = 1; page <= KV_MAX_PAGES; page++) {
    const kvListResp = await cfRequest<Array<{ id: string; title: string }>>(
      token,
      `/accounts/${encodedAccId}/storage/kv/namespaces?per_page=${KV_PAGE_SIZE}&page=${page}`,
      { bootstrapPort, reconnect, useExplicitToken }
    );
    const pageItems = unwrapCf(kvListResp, 'List KV namespaces');
    if (!Array.isArray(pageItems)) {
      throw new Error('List KV namespaces: неожиданный формат ответа Cloudflare API');
    }
    namespaces.push(...pageItems);
    if (state.kvNamespaceId && pageItems.some((ns) => ns.id === state.kvNamespaceId)) {
      break;
    }
    const totalPages = kvListResp?.data?.result_info?.total_pages;
    if (typeof totalPages === 'number') {
      if (page >= totalPages || pageItems.length === 0) break;
    } else if (pageItems.length < KV_PAGE_SIZE) {
      break;
    }
  }

  let kvNs =
    namespaces.find((ns) => ns.id === state.kvNamespaceId) ||
    namespaces.find((ns) => ns.title === kvTitle);

  if (!kvNs) {
    onLog(`Создаём KV namespace "${kvTitle}"...`, 'info');
    const createKvResp = await cfRequest<{ id: string; title: string }>(
      token,
      `/accounts/${encodedAccId}/storage/kv/namespaces`,
      {
        method: 'POST',
        bootstrapPort,
        reconnect,
        useExplicitToken,
        body: { title: kvTitle },
      }
    );
    kvNs = unwrapCf(createKvResp, 'Create KV namespace');
    recordResources({ kv: { account: accId, id: kvNs.id, title: kvTitle } });
  }
  await updateState({ kvNamespaceId: kvNs.id });

  const deploymentConfigs = {
    production: {
      compatibility_date: COMPAT_DATE,
      compatibility_flags: ['nodejs_compat'],
      kv_namespaces: {
        kv: { namespace_id: kvNs.id },
      },
    },
    preview: {
      compatibility_date: COMPAT_DATE,
      compatibility_flags: ['nodejs_compat'],
      kv_namespaces: {
        kv: { namespace_id: kvNs.id },
      },
    },
  };

  onLog(`Настраиваем Cloudflare Pages "${state.projectName}"...`, 'info');
  const getProjResp = await cfRequest<{ subdomain?: string }>(
    token,
    `/accounts/${encodedAccId}/pages/projects/${encodedProjectName}`,
    { bootstrapPort, reconnect, useExplicitToken }
  );
  let project: { subdomain?: string };
  if (reissue) {
    const currentProject = unwrapCf(getProjResp, 'Get Pages project');
    if (!currentProject?.subdomain || currentProject.subdomain !== draft.mainDomain) {
      throw new Error('Не удалось подтвердить исходный проект Cloudflare Pages.');
    }
  }
  if (getProjResp.status === 404) {
    const createProjResp = await cfRequest<{ id?: string; subdomain?: string }>(
      token,
      `/accounts/${encodedAccId}/pages/projects`,
      {
        method: 'POST',
        bootstrapPort,
        reconnect,
        useExplicitToken,
        body: {
          name: state.projectName,
          production_branch: 'main',
          deployment_configs: deploymentConfigs,
        },
      }
    );
    const created = unwrapCf(createProjResp, 'Create Pages project');
    project = created;
    if (created.id) recordResources({ pages: { account: accId, project: state.projectName, id: created.id } });
  } else {
    unwrapCf(getProjResp, 'Get Pages project');
    const patchProjResp = await cfRequest<{ subdomain?: string }>(
      token,
      `/accounts/${encodedAccId}/pages/projects/${encodedProjectName}`,
      {
        method: 'PATCH',
        bootstrapPort,
        reconnect,
        useExplicitToken,
        body: { deployment_configs: deploymentConfigs },
      }
    );
    project = unwrapCf(patchProjResp, 'Patch Pages project');
  }

  const mainDomain = project?.subdomain || (reissue && draft.mainDomain) || `${state.projectName}.pages.dev`;

  const rawWorker = fs.readFileSync(rawWorkerPath, 'utf8');
  if (path.basename(rawWorkerPath) === 'raw-worker.override.js') {
    const shaPath = `${rawWorkerPath}.sha256`;
    if (fs.existsSync(shaPath)) {
      const expectedHex = String(fs.readFileSync(shaPath, 'utf8')).trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(expectedHex)) {
        throw new Error('Повреждён файл контрольной суммы raw-worker.override.js.sha256');
      }
      const actualHex = crypto.createHash('sha256').update(Buffer.from(rawWorker, 'utf8')).digest('hex');
      if (!crypto.timingSafeEqual(Buffer.from(actualHex, 'hex'), Buffer.from(expectedHex, 'hex'))) {
        throw new Error('Контрольная сумма SHA-256 файла raw-worker.override.js не совпала! Деплой отменён.');
      }
    }
  }
  const exportMarker = 'export{Bo as default};';
  if (!rawWorker.includes(exportMarker)) {
    throw new Error('Формат raw-worker.js не содержит ожидаемый export{Bo as default};');
  }

  const gcoreHost = normalizedGcoreDomain || 'your-resource.gcorecdn.com';
  const utlsFingerprint =
    typeof state.utlsFingerprint === 'string' && ALLOWED_UTLS_FINGERPRINTS.has(state.utlsFingerprint)
      ? state.utlsFingerprint
      : 'chrome';
  const normalizedNodes: Array<[string, string]> = (Array.isArray(state.nodes) ? state.nodes : [])
    .map(([rawAddr, rawName]) => {
      const addr = normalizeNodeAddress(rawAddr);
      const name = String(rawName ?? addr);
      return [addr, name] as [string, string];
    })
    .filter(([addr]) => addr.length > 0);
  const nodesJson = safeJsonForScript(normalizedNodes);
  const selectedMatch = /^node-(\d+)$/.exec(state.selectedNodeTag || '');
  const preferredIdx = selectedMatch ? Number(selectedMatch[1]) - 1 : 0;
  const preferredNode = normalizedNodes[preferredIdx];
  const orderedGuestNodes =
    preferredNode && preferredIdx > 0
      ? [preferredNode, ...normalizedNodes.filter((_, idx) => idx !== preferredIdx)]
      : normalizedNodes;
  const guestNodesJson = safeJsonForScript(orderedGuestNodes);

  const gcoreWrapper = `
${guestWorkerSource}
const __gcoreSubWrapper = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const base = "/" + EMBEDED_SETTINGS.securePath;
    const host = ${JSON.stringify(gcoreHost)};
    const uuid = EMBEDED_SETTINGS.vlUUID;
    const nodes = ${nodesJson};
    if (url.pathname.startsWith("/guest/")) {
      return __guestRequest(request, env, ctx, url, host, ${guestNodesJson}, "${utlsFingerprint}");
    }
    if (url.pathname === base + "/combined") {
      let saved;
      try { saved = await env.kv.get("builder-combined-" + EMBEDED_SETTINGS.securePath, "json"); } catch {}
      if (!saved || !Array.isArray(saved.links) || !saved.links.length ||
          saved.links.some(link => typeof link !== "string" || !link.startsWith("vless://"))) {
        return new Response("Subscription unavailable", { status: 503, headers: { "cache-control": "no-store" } });
      }
      return new Response(btoa(saved.links.join("\\n")), {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "profile-title": "base64:" + btoa(unescape(encodeURIComponent(String(saved.title || "VPN Builder")))),
          "profile-update-interval": "12",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      });
    }
    if (url.pathname === base + "/gcore") {
      const links = [
        "warp://autogen?mode=masque&vhttp=auto#" + encodeURIComponent("0. WARP MASQUE (Fast UDP)"),
        ...nodes.map(([addr, name]) =>
          "vless://" + uuid + "@" + addr + ":443?encryption=none&security=tls&sni=" + host + "&fp=${utlsFingerprint}&alpn=http%2F1.1&type=ws&host=" + host + "&eh=Sec-WebSocket-Protocol&ed=2560&path=%2Fvl%2Fgcore#" + encodeURIComponent(name)
        )
      ];
      return new Response(btoa(links.join("\\n")), {
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "profile-title": ${JSON.stringify('base64:' + Buffer.from((state.subscriptionTitle || state.projectName).replace(/[\r\n\0]/g, ' ').slice(0, 80)).toString('base64'))},
          "profile-update-interval": "12",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer"
        }
      });
    }
    if (url.pathname === base + "/warp") {
      const warpOnly = {
        endpoints: [
          {
            type: "warp",
            tag: "WARP MASQUE",
            server: "",
            mode: "masque",
            masque: { enabled: true, vhttp: "auto" },
            mtu: 1280,
            scanner: { enabled: true, search_noise: true }
          }
        ]
      };
      return new Response(JSON.stringify(warpOnly, null, 2), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "profile-title": "WARP MASQUE (Standalone)",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer"
        }
      });
    }
    // Match only subscription tokens. BPB handles WebSocket routes such as /vl/gcore.
    if (/^[/][A-Za-z0-9_-]{4,128}[/](?:gcore|combined|warp)$/.test(url.pathname)) {
      return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
    }
    return Bo.fetch(request, env, ctx);
  }
};
export { __gcoreSubWrapper as default };
`;

  const patchedWorker = rawWorker.replace(exportMarker, () => gcoreWrapper);
  const embeddedSettings = {
    accID: accId,
    accEmail,
    apiToken: '',
    vlUUID: state.vlUUID,
    trPass: state.trPass,
    securePath: state.securePath,
    proxyIpMode: 'proxyip',
    proxyIPs: [],
    prefixes: [],
    fallback: '',
    dohUrl: '',
    mainDomain,
  };

  const randCode = generatePadding();
  const safeAccEmailComment = sanitizeCommentText(accEmail);
  const bundledWorker = [
    `// ${safeAccEmailComment}`,
    `// ${new Date().toISOString()}`,
    '// @ts-nocheck',
    randCode,
    `const EMBEDED_SETTINGS = ${safeJsonForScript(embeddedSettings)};${patchedWorker}`,
  ].join('\n');

  onLog('Деплоим воркер на Cloudflare Pages (Direct API)...', 'info');
  const { contentType, payload } = buildMultipartFormData([
    { name: 'manifest', value: '{}' },
    { name: 'branch', value: 'main' },
    {
      name: '_worker.js',
      value: Buffer.from(bundledWorker, 'utf8'),
      filename: '_worker.js',
      contentType: 'application/javascript+module',
    },
  ]);

  if (reissue?.combinedProfiles) {
    // Stage the new KV record before switching the public route.
    await writeCombinedSubscription({ ...state, kvNamespaceId: kvNs.id }, reissue.combinedProfiles, accId, token, bootstrapPort, reconnect);
  }

  const deployResp = await cfRequest<{
    id?: string;
    url?: string;
    latest_stage?: { name?: string; status?: string };
  }>(
    token,
    `/accounts/${encodedAccId}/pages/projects/${encodedProjectName}/deployments`,
    {
      method: 'POST',
      rawBody: payload,
      contentType,
      timeoutMs: 60_000,
      bootstrapPort,
      reconnect,
      useExplicitToken,
    }
  );
  const deployment = unwrapCf(deployResp, 'Deploy Pages worker');

  let confirmed = deployment?.latest_stage?.name === 'deploy' && deployment.latest_stage.status === 'success';
  if (deployment?.latest_stage?.status === 'failure') throw new Error('Cloudflare Pages: ошибка публикации.');
  if (deployment?.id && !confirmed) {
    const encodedDeploymentId = encodeURIComponent(deployment.id);
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      const statusResp = await cfRequest<{
        latest_stage?: { name?: string; status?: string };
      }>(
        token,
        `/accounts/${encodedAccId}/pages/projects/${encodedProjectName}/deployments/${encodedDeploymentId}`,
        { bootstrapPort, reconnect, useExplicitToken }
      );
      if (!statusResp.ok || !statusResp.data?.success) continue;
      const stage = statusResp.data.result?.latest_stage;
      if (stage?.name === 'deploy' && stage.status === 'success') {
        confirmed = true;
        break;
      }
      if (stage?.status === 'failure') {
        throw new Error(`Деплой Cloudflare Pages завершился с ошибкой на стадии "${stage.name || 'deploy'}".`);
      }
    }
  }

  if (!confirmed) throw new Error('Cloudflare Pages не подтвердил публикацию. Повторите попытку.');
  onLog(`Успешно задеплоено на ${mainDomain}`, 'info');
  return await updateState({
    ...(reissue ? { securePath: state.securePath } : {}),
    mainDomain,
    guestWorkerVersion: '2',
    gcoreDomain: normalizedGcoreDomain,
    pendingGcoreDomain: undefined,
  });
}
