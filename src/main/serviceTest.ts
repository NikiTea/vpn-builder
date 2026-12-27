import type { ServiceGoal } from '../shared/types';
import { requestHttps } from './netTests';

export const SERVICE_TESTS = {
  youtube: [{ url: 'https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg', status: 200, marker: '' }],
  discord: [{ url: 'https://discord.com/api/v10/gateway', status: 200, marker: 'gateway.discord.gg' }],
  ai: [
    { url: 'https://api.openai.com/v1/models', status: 401, marker: 'error' },
    { url: 'https://api.anthropic.com/v1/models', status: 401, marker: 'error' },
  ],
} as const;

export async function probeService(
  port: number, tag: string, password: string, goal: ServiceGoal, signal: AbortSignal,
): Promise<number | null> {
  let elapsed = 0;
  for (const test of SERVICE_TESTS[goal]) {
    const result = await requestHttps({
      url: test.url, proxyPort: port, proxyAuthorization: 'Basic ' + Buffer.from(tag + ':' + password).toString('base64'),
      signal, timeoutMs: 6000, maxBodyBytes: 128 * 1024,
    });
    if (signal.aborted || result.status !== test.status || !result.body.includes(test.marker)) return null;
    if (goal === 'youtube' && (!result.body.startsWith('\ufffd\ufffd') || result.bytesRead < 1024)) return null;
    elapsed += result.elapsedMs;
  }
  return elapsed;
}
