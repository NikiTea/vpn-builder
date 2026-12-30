import type {
  SpeedTestDirection,
  SpeedTestOptions,
  SpeedTestResult,
  SpeedTestSizeMb,
  TransferCheckResult,
} from '../../shared/types';
import { calculateMbps, calculateMedian, requestHttps } from './httpClient';

export const VALID_SPEED_SIZES: ReadonlySet<number> = new Set([1, 5, 10, 25]);
export const VALID_SPEED_DIRECTIONS: ReadonlySet<string> = new Set(['download', 'upload', 'both']);

export async function runSpeedTest(
  proxyPort: number,
  options: SpeedTestOptions,
  signal?: AbortSignal
): Promise<SpeedTestResult> {
  const sizeMb = (VALID_SPEED_SIZES.has(options.sizeMb) ? options.sizeMb : 5) as SpeedTestSizeMb;
  const direction = (VALID_SPEED_DIRECTIONS.has(options.direction) ? options.direction : 'both') as SpeedTestDirection;
  const totalBytes = sizeMb * 1024 * 1024;

  const isAbort = (err: unknown) =>
    err instanceof Error && (err.name === 'AbortError' || signal?.aborted);

  try {
    const pings: number[] = [];
    for (let i = 0; i < 5; i++) {
      if (signal?.aborted) {
        return { ok: false, canceled: true, sizeMb, direction };
      }
      try {
        const res = await requestHttps({
          url: 'https://www.gstatic.com/generate_204',
          proxyPort,
          timeoutMs: 6000,
          maxBodyBytes: 4096,
          signal,
        });
        if (res.status >= 200 && res.status < 400) {
          pings.push(res.elapsedMs);
        }
      } catch (err) {
        if (isAbort(err)) return { ok: false, canceled: true, sizeMb, direction };
      }
    }
    const pingMs = calculateMedian(pings);

    let downloadMbps: number | undefined;
    let bytesDownloaded: number | undefined;
    let uploadMbps: number | undefined;
    let bytesUploaded: number | undefined;

    if (direction === 'download' || direction === 'both') {
      if (signal?.aborted) return { ok: false, canceled: true, sizeMb, direction, pingMs };
      const res = await requestHttps({
        url: `https://speed.cloudflare.com/__down?bytes=${totalBytes}`,
        method: 'GET',
        proxyPort,
        timeoutMs: 45_000,
        maxBodyBytes: 0,
        signal,
      });
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, sizeMb, direction, pingMs, error: `Ошибка download: HTTP ${res.status}` };
      }
      bytesDownloaded = res.bytesRead;
      downloadMbps = calculateMbps(res.bytesRead, res.elapsedMs);
    }

    if (direction === 'upload' || direction === 'both') {
      if (signal?.aborted) {
        return { ok: false, canceled: true, sizeMb, direction, pingMs, downloadMbps, bytesDownloaded };
      }
      const res = await requestHttps({
        url: 'https://speed.cloudflare.com/__up',
        method: 'POST',
        proxyPort,
        timeoutMs: 45_000,
        maxBodyBytes: 64 * 1024,
        uploadBytes: totalBytes,
        signal,
      });
      if (res.status < 200 || res.status >= 300) {
        return {
          ok: false,
          sizeMb,
          direction,
          pingMs,
          downloadMbps,
          bytesDownloaded,
          error: `Ошибка upload: HTTP ${res.status}`,
        };
      }
      bytesUploaded = totalBytes;
      uploadMbps = calculateMbps(totalBytes, res.elapsedMs);
    }

    return {
      ok: true,
      sizeMb,
      direction,
      pingMs,
      downloadMbps,
      uploadMbps,
      bytesDownloaded,
      bytesUploaded,
    };
  } catch (err) {
    if (isAbort(err)) {
      return { ok: false, canceled: true, sizeMb, direction };
    }
    return {
      ok: false,
      sizeMb,
      direction,
      error: err instanceof Error ? err.message : 'Ошибка теста скорости.',
    };
  }
}

const VERIFY_TRANSFER_BYTES = 1024 * 1024; // 1 MB round-trip verification
const VERIFY_DOWNLOAD_URLS = [
  // Primary: non-Cloudflare 1 MB file (OVH) so Cloudflare Workers never hit CF-to-CF connect restrictions
  'https://proof.ovh.net/files/1Mb.dat',
  `https://speed.cloudflare.com/__down?bytes=${VERIFY_TRANSFER_BYTES}`,
];
const VERIFY_UPLOAD_URLS = [
  // Primary: non-Cloudflare POST endpoint (AWS) with maxBodyBytes: 0
  'https://httpbin.org/post',
  'https://speed.cloudflare.com/__up',
];

export async function verifyTunnelTransfer(
  proxyPort: number,
  signal?: AbortSignal
): Promise<TransferCheckResult> {
  const isAbort = (err: unknown) =>
    err instanceof Error && (err.name === 'AbortError' || signal?.aborted);

  let latencyMs: number | undefined;
  let bytesDownloaded = 0;
  let bytesUploaded = 0;
  let downloadMs: number | undefined;
  let uploadMs: number | undefined;

  try {
    const pingRes = await requestHttps({
      url: 'https://www.gstatic.com/generate_204',
      method: 'GET',
      proxyPort,
      timeoutMs: 6000,
      maxBodyBytes: 4096,
      signal,
    });
    if (pingRes.status < 200 || pingRes.status >= 400) {
      return {
        ok: false,
        failedStage: 'ping',
        error: `Пинг через VPN вернул HTTP ${pingRes.status}.`,
      };
    }
    latencyMs = pingRes.elapsedMs;
  } catch (err) {
    if (isAbort(err)) return { ok: false, canceled: true };
    return {
      ok: false,
      failedStage: 'ping',
      error: err instanceof Error ? err.message : 'Не удалось получить ответ через VPN.',
    };
  }

  let downloadOk = false;
  let lastDownloadError = '';
  for (const url of VERIFY_DOWNLOAD_URLS) {
    if (signal?.aborted) return { ok: false, canceled: true, latencyMs };
    try {
      const downRes = await requestHttps({
        url,
        method: 'GET',
        proxyPort,
        timeoutMs: 15_000,
        maxBodyBytes: 0,
        signal,
      });
      bytesDownloaded = Math.max(bytesDownloaded, downRes.bytesRead);
      downloadMs = downRes.elapsedMs;
      if (downRes.status >= 200 && downRes.status < 300 && downRes.bytesRead >= VERIFY_TRANSFER_BYTES) {
        downloadOk = true;
        break;
      }
      lastDownloadError =
        downRes.status < 200 || downRes.status >= 300
          ? `Ошибка скачивания 1 МБ: HTTP ${downRes.status}`
          : `Скачивание 1 МБ оборвалось (${Math.round(downRes.bytesRead / 1024)} КБ из 1024 КБ).`;
    } catch (err) {
      if (isAbort(err)) return { ok: false, canceled: true, latencyMs };
      lastDownloadError = `Ошибка скачивания 1 МБ: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  if (!downloadOk) {
    return {
      ok: false,
      latencyMs,
      downloadMs,
      bytesDownloaded,
      failedStage: 'download',
      error: lastDownloadError || 'Ошибка скачивания 1 МБ.',
    };
  }

  let uploadOk = false;
  let lastUploadError = '';
  for (const url of VERIFY_UPLOAD_URLS) {
    if (signal?.aborted) return { ok: false, canceled: true, latencyMs, downloadMs, bytesDownloaded };
    try {
      const upRes = await requestHttps({
        url,
        method: 'POST',
        proxyPort,
        timeoutMs: 20_000,
        maxBodyBytes: 0,
        uploadBytes: VERIFY_TRANSFER_BYTES,
        signal,
      });
      uploadMs = upRes.elapsedMs;
      if (upRes.status >= 200 && upRes.status < 300) {
        bytesUploaded = VERIFY_TRANSFER_BYTES;
        uploadOk = true;
        break;
      }
      lastUploadError = `Ошибка отправки 1 МБ: HTTP ${upRes.status}`;
    } catch (err) {
      if (isAbort(err)) return { ok: false, canceled: true, latencyMs, downloadMs, bytesDownloaded };
      lastUploadError = `Ошибка отправки 1 МБ: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  if (!uploadOk) {
    return {
      ok: false,
      latencyMs,
      downloadMs,
      uploadMs,
      bytesDownloaded,
      bytesUploaded: 0,
      failedStage: 'upload',
      error: lastUploadError || 'Ошибка отправки 1 МБ.',
    };
  }

  return {
    ok: true,
    latencyMs,
    downloadMs,
    uploadMs,
    bytesDownloaded,
    bytesUploaded,
  };
}
