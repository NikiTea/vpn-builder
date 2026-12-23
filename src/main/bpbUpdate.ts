import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import type { BpbUpgradeResult } from '../shared/types';

export const BPB_REPO_SLUG = 'bia-pain-bache/BPB-Worker-Panel';
export const BPB_EXPORT_MARKER = 'export{Bo as default};';
const MAX_WORKER_BYTES = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;

function isAllowedUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      h === 'api.github.com' ||
      h === 'github.com' ||
      h === 'objects.githubusercontent.com' ||
      h === 'release-assets.githubusercontent.com'
    );
  } catch {
    return false;
  }
}

function fetchHttpsBuffer(urlStr: string, headers: Record<string, string>, maxRedirects = 4): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const follow = (current: string, remaining: number) => {
      if (!isAllowedUrl(current)) {
        reject(new Error('Запрещённый адрес перенаправления при загрузке BPB.'));
        return;
      }
      const parsed = new URL(current);
      const req = https.request(
        {
          hostname: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : 443,
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
          headers,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400 && typeof res.headers.location === 'string') {
            res.resume();
            if (remaining <= 0) {
              reject(new Error('Слишком много перенаправлений GitHub.'));
              return;
            }
            follow(new URL(res.headers.location, current).toString(), remaining - 1);
            return;
          }
          if (status < 200 || status >= 300) {
            res.resume();
            reject(new Error(`GitHub вернул HTTP ${status} при загрузке BPB.`));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          res.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > MAX_WORKER_BYTES) {
              req.destroy();
              res.destroy();
              reject(new Error('Файл worker.js превышает лимит 10 МБ.'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => resolve(Buffer.concat(chunks)));
          res.on('error', reject);
        }
      );
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.destroy(new Error('Таймаут загрузки BPB Worker.'));
      });
      req.on('error', reject);
      req.end();
    };
    follow(urlStr, maxRedirects);
  });
}

export function getBpbOverridePaths(userDataDir: string): { overridePath: string; backupPath: string } {
  return {
    overridePath: path.join(userDataDir, 'raw-worker.override.js'),
    backupPath: path.join(userDataDir, 'raw-worker.override.bak.js'),
  };
}

export interface UpgradeBpbOptions {
  userDataDir: string;
  deployFn: () => Promise<void>;
  onLog?: (msg: string, level?: 'info' | 'warn' | 'error') => void;
}

export async function upgradeBpbWorker(opts: UpgradeBpbOptions): Promise<BpbUpgradeResult> {
  const { userDataDir, deployFn, onLog } = opts;
  const { overridePath, backupPath } = getBpbOverridePaths(userDataDir);
  const hadPreviousOverride = fs.existsSync(overridePath);

  try {
    onLog?.('Проверяем последний релиз BPB Worker Panel…', 'info');
    const releaseBuf = await fetchHttpsBuffer(`https://api.github.com/repos/${BPB_REPO_SLUG}/releases/latest`, {
      'User-Agent': 'vpn-builder-bpb-updater',
      Accept: 'application/vnd.github+json',
    });
    const release = JSON.parse(releaseBuf.toString('utf8')) as {
      tag_name?: unknown;
      assets?: Array<{ name?: unknown; browser_download_url?: unknown }>;
    };
    const version = typeof release.tag_name === 'string' ? release.tag_name.trim() : '';
    const workerAsset = Array.isArray(release.assets)
      ? release.assets.find(
          (a) =>
            typeof a?.name === 'string' &&
            a.name.toLowerCase() === 'worker.js' &&
            typeof a?.browser_download_url === 'string'
        )
      : undefined;
    if (!version || !workerAsset || typeof workerAsset.browser_download_url !== 'string') {
      return {
        ok: false,
        error: 'В последнем релизе BPB не найден файл worker.js.',
      };
    }

    onLog?.(`Скачиваем BPB ${version} (worker.js)…`, 'info');
    const workerBuf = await fetchHttpsBuffer(workerAsset.browser_download_url, {
      'User-Agent': 'vpn-builder-bpb-updater',
      Accept: 'application/octet-stream',
    });
    if (!workerBuf.toString('utf8').includes(BPB_EXPORT_MARKER)) {
      return {
        ok: false,
        version,
        error: `Формат BPB ${version} изменился (нет ${BPB_EXPORT_MARKER}). Обновление безопасно отменено, текущий воркер не затронут.`,
      };
    }

    fs.mkdirSync(userDataDir, { recursive: true });
    if (hadPreviousOverride) {
      fs.copyFileSync(overridePath, backupPath);
    }
    const tmpPath = `${overridePath}.tmp`;
    fs.writeFileSync(tmpPath, workerBuf, { mode: 0o600 });
    fs.renameSync(tmpPath, overridePath);

    onLog?.(`Развёртываем BPB ${version} на Cloudflare Pages…`, 'info');
    try {
      await deployFn();
    } catch (deployErr) {
      // Roll back override file so user stays on known-good worker
      try {
        if (hadPreviousOverride && fs.existsSync(backupPath)) {
          fs.copyFileSync(backupPath, overridePath);
        } else {
          fs.rmSync(overridePath, { force: true });
        }
      } catch {
        // Best-effort rollback
      }
      const msg = deployErr instanceof Error ? deployErr.message : String(deployErr);
      onLog?.(`Ошибка деплоя BPB ${version}, выполнен откат: ${msg}`, 'error');
      return { ok: false, version, rolledBack: true, error: msg };
    } finally {
      fs.rmSync(backupPath, { force: true });
    }

    onLog?.(`BPB Worker успешно обновлён до ${version}.`, 'info');
    return { ok: true, version };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Не удалось обновить BPB Worker.',
    };
  }
}
