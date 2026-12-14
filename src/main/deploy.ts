import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type {
  BuilderState,
  DeployZoneResult,
  FinalizeDomainResult,
} from '../shared/types';
import {
  cfRequest,
  readOAuthToken,
  runWranglerCommand,
  unwrapCf,
  type CfLogFn,
} from './cloudflare';
import { loadState, saveState } from './store';

const COMPAT_DATE = '2026-06-03';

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
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'raw-worker.js');
  }
  const local = path.join(app.getAppPath(), 'resources', 'raw-worker.js');
  if (fs.existsSync(local)) return local;
  return path.resolve(app.getAppPath(), '..', 'weather-notes-cf', 'raw-worker.js');
}

export async function ensureAccountInfo(
  bootstrapPort: number | null,
  onLog: CfLogFn
): Promise<{ accId: string; accEmail: string; token: string }> {
  const token = readOAuthToken();
  const state = loadState();

  const accountsResp = await cfRequest<Array<{ id: string; name: string }>>(
    token,
    '/accounts',
    { bootstrapPort }
  );
  const accounts = unwrapCf(accountsResp, 'GET /accounts');
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error('Не найдено ни одного аккаунта Cloudflare.');
  }
  const accId = accounts[0].id;

  let accEmail = state.accEmail || '';
  const userResp = await cfRequest<{ email?: string }>(token, '/user', { bootstrapPort });
  if (userResp.ok && userResp.data?.success && userResp.data.result?.email) {
    accEmail = String(userResp.data.result.email).toLowerCase();
  } else {
    const whoami = await runWranglerCommand(['whoami'], bootstrapPort, app.getPath('userData'), onLog);
    const match = `${whoami.stdout}\n${whoami.stderr}`.match(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
    );
    if (match) accEmail = match[0].toLowerCase();
  }
  if (!accEmail) {
    throw new Error('Не удалось определить email аккаунта Cloudflare.');
  }

  state.accId = accId;
  state.accEmail = accEmail;
  saveState(state);
  return { accId, accEmail, token };
}

export async function ensureOrCreateZone(
  domainInput: string,
  bootstrapPort: number | null,
  onLog: CfLogFn
): Promise<DeployZoneResult> {
  const domain = domainInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!domain || !domain.includes('.')) {
    return { ok: false, error: 'Введите корректный домен (например: myproxy.dpdns.org)' };
  }

  try {
    const { accId, token } = await ensureAccountInfo(bootstrapPort, onLog);
    const state = loadState();
    state.customDomain = domain;
    saveState(state);

    onLog(`Проверяем зону ${domain} в Cloudflare...`, 'info');
    const listResp = await cfRequest<Array<{ id: string; status: string; name_servers?: string[] }>>(
      token,
      `/zones?name=${encodeURIComponent(domain)}`,
      { bootstrapPort }
    );
    if (listResp.ok && listResp.data?.success && Array.isArray(listResp.data.result) && listResp.data.result.length > 0) {
      const z = listResp.data.result[0];
      state.zoneId = z.id;
      state.nameServers = z.name_servers || [];
      saveState(state);
      return {
        ok: true,
        zoneId: z.id,
        nameServers: z.name_servers || [],
        status: z.status,
      };
    }

    onLog(`Создаём зону ${domain} в Cloudflare...`, 'info');
    const createResp = await cfRequest<{ id: string; status: string; name_servers?: string[] }>(
      token,
      '/zones',
      {
        method: 'POST',
        bootstrapPort,
        body: {
          name: domain,
          account: { id: accId },
          type: 'full',
        },
      }
    );

    if (createResp.status === 401 || createResp.status === 403) {
      onLog('OAuth-токен wrangler не имеет прав на создание зоны (нужно добавить домен вручную в окне справа).', 'warn');
      return {
        ok: false,
        needsManualZone: true,
        error: 'Токен OAuth не даёт право добавлять сайт через API. Добавьте домен в окне справа («+ Add a site» → Free plan), а затем нажмите «Проверить домен».',
      };
    }

    const z = unwrapCf(createResp, 'POST /zones');
    state.zoneId = z.id;
    state.nameServers = z.name_servers || [];
    saveState(state);
    return {
      ok: true,
      zoneId: z.id,
      nameServers: z.name_servers || [],
      status: z.status,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deployBpbPages(
  bootstrapPort: number | null,
  onLog: CfLogFn
): Promise<BuilderState> {
  const rawWorkerPath = getRawWorkerPath();
  if (!fs.existsSync(rawWorkerPath)) {
    throw new Error(`Не найден файл raw-worker.js по пути ${rawWorkerPath}`);
  }

  const { accId, accEmail, token } = await ensureAccountInfo(bootstrapPort, onLog);
  const state = loadState();
  const kvTitle = `${state.projectName}-kv`;

  onLog(`Аккаунт: ${accEmail} (${accId})`, 'info');
  const kvListResp = await cfRequest<Array<{ id: string; title: string }>>(
    token,
    `/accounts/${accId}/storage/kv/namespaces?per_page=100`,
    { bootstrapPort }
  );
  const namespaces = unwrapCf(kvListResp, 'List KV namespaces');

  let kvNs =
    namespaces.find((ns) => ns.id === state.kvNamespaceId) ||
    namespaces.find((ns) => ns.title === kvTitle);

  if (!kvNs) {
    onLog(`Создаём KV namespace "${kvTitle}"...`, 'info');
    const createKvResp = await cfRequest<{ id: string; title: string }>(
      token,
      `/accounts/${accId}/storage/kv/namespaces`,
      {
        method: 'POST',
        bootstrapPort,
        body: { title: kvTitle },
      }
    );
    kvNs = unwrapCf(createKvResp, 'Create KV namespace');
  }
  state.kvNamespaceId = kvNs.id;
  saveState(state);

  const deploymentConfigs = {
    production: {
      compatibility_date: COMPAT_DATE,
      compatibility_flags: ['nodejs_compat'],
      kv_namespaces: {
        kv: { namespace_id: state.kvNamespaceId },
      },
    },
    preview: {
      compatibility_date: COMPAT_DATE,
      compatibility_flags: ['nodejs_compat'],
      kv_namespaces: {
        kv: { namespace_id: state.kvNamespaceId },
      },
    },
  };

  onLog(`Настраиваем Cloudflare Pages "${state.projectName}"...`, 'info');
  const getProjResp = await cfRequest<{ subdomain?: string }>(
    token,
    `/accounts/${accId}/pages/projects/${state.projectName}`,
    { bootstrapPort }
  );
  let project: { subdomain?: string };
  if (getProjResp.status === 404) {
    const createProjResp = await cfRequest<{ subdomain?: string }>(
      token,
      `/accounts/${accId}/pages/projects`,
      {
        method: 'POST',
        bootstrapPort,
        body: {
          name: state.projectName,
          production_branch: 'main',
          deployment_configs: deploymentConfigs,
        },
      }
    );
    project = unwrapCf(createProjResp, 'Create Pages project');
  } else {
    unwrapCf(getProjResp, 'Get Pages project');
    const patchProjResp = await cfRequest<{ subdomain?: string }>(
      token,
      `/accounts/${accId}/pages/projects/${state.projectName}`,
      {
        method: 'PATCH',
        bootstrapPort,
        body: { deployment_configs: deploymentConfigs },
      }
    );
    project = unwrapCf(patchProjResp, 'Patch Pages project');
  }

  const mainDomain = project.subdomain || `${state.projectName}.pages.dev`;
  state.mainDomain = mainDomain;
  saveState(state);

  const rawWorker = fs.readFileSync(rawWorkerPath, 'utf8');
  const exportMarker = 'export{Bo as default};';
  if (!rawWorker.includes(exportMarker)) {
    throw new Error('Формат raw-worker.js не содержит ожидаемый export{Bo as default};');
  }

  const gcoreHost = String(state.gcoreDomain || 'your-resource.gcorecdn.com').replace(
    /[^A-Za-z0-9.-]/g,
    ''
  );
  const nodesJson = JSON.stringify(state.nodes);

  const gcoreWrapper = `
const __gcoreSubWrapper = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const base = "/" + EMBEDED_SETTINGS.securePath;
    const host = "${gcoreHost}";
    const uuid = EMBEDED_SETTINGS.vlUUID;
    const nodes = ${nodesJson};
    if (url.pathname === base + "/gcore") {
      const links = [
        "warp://autogen?mode=masque&vhttp=auto#" + encodeURIComponent("0. WARP MASQUE (Fast UDP)"),
        ...nodes.map(([addr, name]) =>
          "vless://" + uuid + "@" + addr + ":443?encryption=none&security=tls&sni=" + host + "&fp=chrome&alpn=http%2F1.1&type=ws&host=" + host + "&eh=Sec-WebSocket-Protocol&ed=2560&path=%2Fvl%2Fgcore#" + encodeURIComponent(name)
        )
      ];
      return new Response(btoa(links.join("\\n")), {
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "profile-title": "VPN Builder Gcore + WARP",
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0"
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
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0"
        }
      });
    }
    return Bo.fetch(request, env, ctx);
  }
};
export { __gcoreSubWrapper as default };
`;

  const patchedWorker = rawWorker.replace(exportMarker, gcoreWrapper);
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
  const bundledWorker = [
    `// ${accEmail}`,
    `// ${new Date().toISOString()}`,
    '// @ts-nocheck',
    randCode,
    `const EMBEDED_SETTINGS = ${JSON.stringify(embeddedSettings)};${patchedWorker}`,
  ].join('\n');

  const workDir = path.join(app.getPath('userData'), 'deploy-build');
  const distDir = path.join(workDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, '_worker.js'), bundledWorker, 'utf8');

  const wranglerConfig = {
    name: state.projectName,
    pages_build_output_dir: './dist',
    compatibility_date: COMPAT_DATE,
    compatibility_flags: ['nodejs_compat'],
    kv_namespaces: [
      {
        binding: 'kv',
        id: state.kvNamespaceId,
      },
    ],
  };
  fs.writeFileSync(
    path.join(workDir, 'wrangler.jsonc'),
    JSON.stringify(wranglerConfig, null, 2) + '\n',
    'utf8'
  );

  onLog('Деплоим воркер на Cloudflare Pages...', 'info');
  await runWranglerCommand(
    [
      'pages',
      'deploy',
      'dist',
      '--project-name',
      state.projectName,
      '--branch',
      'main',
      '--commit-dirty=true',
    ],
    bootstrapPort,
    workDir,
    onLog,
    {
      CLOUDFLARE_API_TOKEN: readOAuthToken(),
      CLOUDFLARE_ACCOUNT_ID: accId,
    }
  );
  onLog(`Успешно задеплоено на ${mainDomain}`, 'info');
  return state;
}

export async function finalizeCustomDomainAndDns(
  bootstrapPort: number | null,
  onLog: CfLogFn
): Promise<FinalizeDomainResult> {
  const state = loadState();
  if (!state.customDomain || !state.mainDomain) {
    return {
      ok: false,
      zoneActive: false,
      cnameOk: false,
      pagesDomainOk: false,
      error: 'Сначала укажите свой домен и выполните деплой Pages.',
    };
  }

  try {
    const { accId, token } = await ensureAccountInfo(bootstrapPort, onLog);

    let zoneId = state.zoneId;
    let zoneStatus = 'unknown';

    const listResp = await cfRequest<Array<{ id: string; status: string; name_servers?: string[] }>>(
      token,
      `/zones?name=${encodeURIComponent(state.customDomain)}`,
      { bootstrapPort }
    );
    if (listResp.ok && listResp.data?.result?.length) {
      const z = listResp.data.result[0];
      zoneId = z.id;
      zoneStatus = z.status;
      state.zoneId = z.id;
      if (z.name_servers?.length) state.nameServers = z.name_servers;
      saveState(state);
    }

    const zoneActive = zoneStatus === 'active';
    let cnameOk = false;
    let needsManualDns = false;

    if (zoneId) {
      const dnsList = await cfRequest<Array<{ id: string; content: string; proxied: boolean }>>(
        token,
        `/zones/${zoneId}/dns_records?type=CNAME&name=${encodeURIComponent(state.customDomain)}`,
        { bootstrapPort }
      );
      if (dnsList.ok && dnsList.data?.result?.length) {
        const existing = dnsList.data.result[0];
        cnameOk =
          existing.content.toLowerCase() === state.mainDomain.toLowerCase() && existing.proxied;
      } else if (dnsList.status === 401 || dnsList.status === 403) {
        needsManualDns = true;
      }

      if (!cnameOk && !needsManualDns) {
        const createDns = await cfRequest(
          token,
          `/zones/${zoneId}/dns_records`,
          {
            method: 'POST',
            bootstrapPort,
            body: {
              type: 'CNAME',
              name: '@',
              content: state.mainDomain,
              proxied: true,
              ttl: 1,
            },
          }
        );
        if (createDns.status === 401 || createDns.status === 403) {
          needsManualDns = true;
        } else if (createDns.ok) {
          cnameOk = true;
          onLog(`CNAME @ → ${state.mainDomain} (Proxied) создан.`, 'info');
        }
      }
    }

    let pagesDomainOk = false;
    const pagesDomainsResp = await cfRequest<Array<{ name: string; status?: string }>>(
      token,
      `/accounts/${accId}/pages/projects/${state.projectName}/domains`,
      { bootstrapPort }
    );
    if (
      pagesDomainsResp.ok &&
      pagesDomainsResp.data?.result?.some(
        (d) => d.name.toLowerCase() === state.customDomain!.toLowerCase()
      )
    ) {
      pagesDomainOk = true;
    } else {
      const addDomainResp = await cfRequest(
        token,
        `/accounts/${accId}/pages/projects/${state.projectName}/domains`,
        {
          method: 'POST',
          bootstrapPort,
          body: { name: state.customDomain },
        }
      );
      if (addDomainResp.ok) {
        pagesDomainOk = true;
        onLog(`Custom domain ${state.customDomain} добавлен в Pages.`, 'info');
      } else if (addDomainResp.status === 401 || addDomainResp.status === 403) {
        needsManualDns = true;
      }
    }

    return {
      ok: pagesDomainOk && !needsManualDns,
      zoneActive,
      cnameOk,
      pagesDomainOk,
      needsManualDns,
    };
  } catch (err) {
    return {
      ok: false,
      zoneActive: false,
      cnameOk: false,
      pagesDomainOk: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
