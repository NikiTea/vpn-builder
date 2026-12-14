import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import { isUrlAllowedInWizard } from '../shared/whitelist';

export interface BrowserLaunchInfo {
  browserName: string;
  executable: string | null;
}

export function getCleanProfileDir(): string {
  return path.join(app.getPath('userData'), 'clean-browser-profile');
}

export function findChromiumBrowser(): BrowserLaunchInfo {
  const candidates: Array<{ name: string; paths: string[] }> =
    process.platform === 'win32'
      ? [
          {
            name: 'Google Chrome',
            paths: [
              path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
              path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
              path.join(process.env.LocalAppData || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
            ],
          },
          {
            name: 'Microsoft Edge',
            paths: [
              path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
              path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            ],
          },
          {
            name: 'Brave',
            paths: [
              path.join(process.env.ProgramFiles || 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
              path.join(process.env.LocalAppData || '', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
            ],
          },
        ]
      : process.platform === 'darwin'
        ? [
            { name: 'Google Chrome', paths: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] },
            { name: 'Microsoft Edge', paths: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] },
            { name: 'Brave', paths: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'] },
          ]
        : [
            { name: 'Google Chrome', paths: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'] },
          ];

  for (const item of candidates) {
    for (const p of item.paths) {
      if (p && fs.existsSync(p)) {
        return { browserName: item.name, executable: p };
      }
    }
  }
  return { browserName: 'Системный браузер', executable: null };
}

export async function openInWizardBrowser(
  url: string,
  proxyPort: number | null,
  onLog: (msg: string, level?: 'info' | 'warn' | 'error') => void
): Promise<{ ok: boolean; browserName: string; error?: string }> {
  if (proxyPort && !isUrlAllowedInWizard(url)) {
    const msg = `URL "${url}" не входит в белый список сайтов регистрации.`;
    onLog(msg, 'warn');
    return { ok: false, browserName: '', error: msg };
  }

  const found = findChromiumBrowser();
  if (!found.executable) {
    onLog('Chrome/Edge не найден — открываем ссылку в системном браузере по умолчанию', 'warn');
    await shell.openExternal(url);
    return { ok: true, browserName: found.browserName };
  }

  const profileDir = getCleanProfileDir();
  fs.mkdirSync(profileDir, { recursive: true });

  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  if (proxyPort) {
    args.push(`--proxy-server=http://127.0.0.1:${proxyPort}`);
    args.push('--proxy-bypass-list=<local>;localhost;127.0.0.1;[::1]');
  }

  args.push(url);

  const child = spawn(found.executable, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  onLog(
    `Открыто в ${found.browserName} (${proxyPort ? `чистый профиль + прокси :${proxyPort}` : 'чистый профиль, напрямую'}): ${url}`,
    'info'
  );
  return { ok: true, browserName: found.browserName };
}

export function clearCleanBrowserProfile(
  onLog: (msg: string, level?: 'info' | 'warn' | 'error') => void
): { ok: boolean; error?: string } {
  const dir = getCleanProfileDir();
  if (!fs.existsSync(dir)) {
    onLog('Чистый профиль браузера уже пуст.', 'info');
    return { ok: true };
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    onLog('Куки и профиль браузера регистрации очищены.', 'info');
    return { ok: true };
  } catch (err) {
    const msg = 'Сначала закройте окно Chrome/Edge, открытое мастером, затем нажмите «Очистить куки» снова.';
    onLog(`${msg} (${err instanceof Error ? err.message : String(err)})`, 'warn');
    return { ok: false, error: msg };
  }
}
