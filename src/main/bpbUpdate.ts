import crypto from 'node:crypto';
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
    if (h === 'github.com') {
      return u.pathname.toLowerCase().startsWith(`/${BPB_REPO_SLUG.toLowerCase()}/`);
    }
    return (
      h === 'api.github.com' ||
      h === 'objects.githubusercontent.com' ||
      h === 'release-assets.githubusercontent.com'
    );
  } catch {
    return false;
  }
}

function safeRmSync(filePath: string): void {
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // Best-effort cleanup
  }
}

function fetchHttpsBuffer(urlStr: string, headers: Record<string, string>, maxRedirects = 4): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const resolveOnce = (buf: Buffer) => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    const rejectOnce = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const follow = (current: string, remaining: number) => {
      if (settled) return;
      if (!isAllowedUrl(current)) {
        rejectOnce(new Error('Запрещённый адрес перенаправления при загрузке BPB.'));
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
          if (settled) {
            res.resume();
            return;
          }
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400 && typeof res.headers.location === 'string') {
            res.resume();
            if (remaining <= 0) {
              rejectOnce(new Error('Слишком много перенаправлений GitHub.'));
              return;
            }
            follow(new URL(res.headers.location, current).toString(), remaining - 1);
            return;
          }
          if (status < 200 || status >= 300) {
            res.resume();
            rejectOnce(new Error(`GitHub вернул HTTP ${status} при загрузке BPB.`));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          res.on('data', (chunk: Buffer) => {
            if (settled) return;
            total += chunk.length;
            if (total > MAX_WORKER_BYTES) {
              req.destroy();
              res.destroy();
              rejectOnce(new Error('Файл worker.js превышает лимит 10 МБ.'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => resolveOnce(Buffer.concat(chunks)));
          res.on('close', () => {
            if (!res.complete) {
              rejectOnce(new Error('Соединение закрыто до завершения загрузки BPB Worker.'));
            }
          });
          res.on('error', (err) => rejectOnce(err));
        }
      );
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.destroy(new Error('Таймаут загрузки BPB Worker.'));
      });
      req.on('error', (err) => rejectOnce(err));
      req.end();
    };
    follow(urlStr, maxRedirects);
  });
}

export function getBpbOverridePaths(userDataDir: string): {
  overridePath: string;
  backupPath: string;
  sha256Path: string;
} {
  return {
    overridePath: path.join(userDataDir, 'raw-worker.override.js'),
    backupPath: path.join(userDataDir, 'raw-worker.override.bak.js'),
    sha256Path: path.join(userDataDir, 'raw-worker.override.js.sha256'),
  };
}

export interface UpgradeBpbOptions {
  userDataDir: string;
  deployFn: () => Promise<void>;
  onLog?: (msg: string, level?: 'info' | 'warn' | 'error') => void;
}

export async function upgradeBpbWorker(opts: UpgradeBpbOptions): Promise<BpbUpgradeResult> {
  const { userDataDir, deployFn, onLog } = opts;
  const { overridePath, backupPath, sha256Path } = getBpbOverridePaths(userDataDir);
  const sha256BackupPath = `${sha256Path}.bak`;
  const hadPreviousOverride = fs.existsSync(overridePath);
  const hadPreviousSha256 = fs.existsSync(sha256Path);

  try {
    onLog?.('Проверяем последний релиз BPB Worker Panel…', 'info');
    const releaseBuf = await fetchHttpsBuffer(`https://api.github.com/repos/${BPB_REPO_SLUG}/releases/latest`, {
      'User-Agent': 'vpn-builder-bpb-updater',
      Accept: 'application/vnd.github+json',
    });
    const release = JSON.parse(releaseBuf.toString('utf8')) as {
      tag_name?: unknown;
      assets?: Array<{ name?: unknown; browser_download_url?: unknown; digest?: unknown }>;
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

    const digestRaw = typeof workerAsset.digest === 'string' ? workerAsset.digest.trim() : '';
    const digestMatch = digestRaw.match(/^sha256:([a-f0-9]{64})$/i);
    if (!digestMatch) {
      return {
        ok: false,
        version,
        error: `В релизе BPB ${version} отсутствует контрольная сумма SHA-256 (digest) для worker.js. Обновление отменено.`,
      };
    }
    const expectedHashHex = digestMatch[1].toLowerCase();

    onLog?.(`Скачиваем BPB ${version} (worker.js)…`, 'info');
    const workerBuf = await fetchHttpsBuffer(workerAsset.browser_download_url, {
      'User-Agent': 'vpn-builder-bpb-updater',
      Accept: 'application/octet-stream',
    });

    const actualHashHex = crypto.createHash('sha256').update(workerBuf).digest('hex');
    const expectedBuf = Buffer.from(expectedHashHex, 'hex');
    const actualBuf = Buffer.from(actualHashHex, 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return {
        ok: false,
        version,
        error: `Контрольная сумма SHA-256 файла worker.js (BPB ${version}) не совпала! Обновление отменено.`,
      };
    }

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
    if (hadPreviousSha256) {
      fs.copyFileSync(sha256Path, sha256BackupPath);
    }

    const tmpPath = `${overridePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const shaTmpPath = `${sha256Path}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    let overrideRenamed = false;
    let shaRenamed = false;
    try {
      fs.writeFileSync(tmpPath, workerBuf, { mode: 0o600 });
      fs.renameSync(tmpPath, overridePath);
      overrideRenamed = true;
      fs.writeFileSync(shaTmpPath, `${actualHashHex}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(shaTmpPath, sha256Path);
      shaRenamed = true;
    } catch (writeErr) {
      if (!overrideRenamed) safeRmSync(tmpPath);
      if (!shaRenamed) safeRmSync(shaTmpPath);
      if (overrideRenamed) {
        try {
          if (hadPreviousOverride && fs.existsSync(backupPath)) {
            fs.renameSync(backupPath, overridePath);
          } else {
            safeRmSync(overridePath);
          }
        } catch {
          // Best-effort rollback
        }
      }
      safeRmSync(backupPath);
      safeRmSync(sha256BackupPath);
      throw writeErr;
    }

    onLog?.(`Развёртываем BPB ${version} на Cloudflare Pages…`, 'info');
    try {
      await deployFn();
    } catch (deployErr) {
      // Atomic rollback of override and digest files so user stays on known-good worker
      try {
        if (hadPreviousOverride && fs.existsSync(backupPath)) {
          fs.renameSync(backupPath, overridePath);
        } else {
          safeRmSync(overridePath);
        }
        if (hadPreviousSha256 && fs.existsSync(sha256BackupPath)) {
          fs.renameSync(sha256BackupPath, sha256Path);
        } else {
          safeRmSync(sha256Path);
        }
      } catch {
        // Best-effort rollback
      }
      const msg = deployErr instanceof Error ? deployErr.message : String(deployErr);
      onLog?.(`Ошибка деплоя BPB ${version}, выполнен откат: ${msg}`, 'error');
      return { ok: false, version, rolledBack: true, error: msg };
    } finally {
      safeRmSync(backupPath);
      safeRmSync(sha256BackupPath);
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
