import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { shell } from 'electron';
import { getUserDataDir } from './store';

export interface BrowserLaunchInfo {
  browserName: string;
  executable: string | null;
}

let routerServer: http.Server | null = null;
let routerPort: number | null = null;
let routerStartPromise: Promise<number> | null = null;
let currentUpstreamPort: number | null = null;
const activeRouterSockets = new Set<Duplex>();

function trackRouterSocket(socket: Duplex): void {
  activeRouterSockets.add(socket);
  socket.once('close', () => {
    activeRouterSockets.delete(socket);
  });
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function parseAuthority(authority: string): { host: string; port: number } | null {
  if (!authority) return null;
  if (authority.startsWith('[')) {
    const endIdx = authority.indexOf(']');
    if (endIdx === -1) return null;
    const host = authority.slice(1, endIdx);
    const rest = authority.slice(endIdx + 1);
    const port = rest.startsWith(':') ? Number(rest.slice(1)) : 443;
    if (!host || !Number.isFinite(port) || port <= 0) return null;
    return { host, port };
  }
  const colonIdx = authority.lastIndexOf(':');
  if (colonIdx === -1) {
    return { host: authority, port: 443 };
  }
  const host = authority.slice(0, colonIdx);
  const port = Number(authority.slice(colonIdx + 1));
  if (!host || !Number.isFinite(port) || port <= 0) return null;
  return { host, port };
}

export function setWizardBrowserProxyUpstream(port: number | null): void {
  currentUpstreamPort = port;
}

export function ensureWizardBrowserProxy(): Promise<number> {
  if (routerPort !== null && routerServer) {
    return Promise.resolve(routerPort);
  }
  if (routerStartPromise) {
    return routerStartPromise;
  }

  routerStartPromise = new Promise<number>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = req.url || '';
      let parsed: URL;
      try {
        parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `http://${req.headers.host || ''}${rawUrl}`);
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
        return;
      }

      const upstream = currentUpstreamPort;
      const direct = upstream === null || isLoopbackHost(parsed.hostname);

      const headers = { ...req.headers };
      delete headers['proxy-connection'];

      const proxyReq = direct
        ? http.request(
            {
              hostname: parsed.hostname,
              port: parsed.port ? Number(parsed.port) : 80,
              method: req.method,
              path: `${parsed.pathname}${parsed.search}`,
              headers,
            },
            (proxyRes) => {
              res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
              proxyRes.pipe(res);
            }
          )
        : http.request(
            {
              hostname: '127.0.0.1',
              port: upstream!,
              method: req.method,
              path: parsed.toString(),
              headers,
            },
            (proxyRes) => {
              res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
              proxyRes.pipe(res);
            }
          );

      proxyReq.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502);
        }
        res.end();
      });

      req.on('error', () => proxyReq.destroy());
      req.pipe(proxyReq);
    });

    server.on('connection', (socket) => {
      trackRouterSocket(socket);
    });

    server.on('connect', (req, clientSocket, head) => {
      trackRouterSocket(clientSocket);
      const authority = req.url || '';
      const target = parseAuthority(authority);
      if (!target) {
        clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        return;
      }

      const upstream = currentUpstreamPort;
      const direct = upstream === null || isLoopbackHost(target.host);

      if (direct) {
        const targetSocket = net.connect(target.port, target.host, () => {
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length > 0) targetSocket.write(head);
          targetSocket.pipe(clientSocket);
          clientSocket.pipe(targetSocket);
        });
        trackRouterSocket(targetSocket);
        targetSocket.on('error', () => {
          if (!clientSocket.destroyed) {
            clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          }
        });
        clientSocket.on('error', () => targetSocket.destroy());
        clientSocket.on('close', () => targetSocket.destroy());
        targetSocket.on('close', () => clientSocket.destroy());
      } else {
        const upstreamSocket = net.connect(upstream!, '127.0.0.1', () => {
          upstreamSocket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
          if (head.length > 0) upstreamSocket.write(head);
          upstreamSocket.pipe(clientSocket);
          clientSocket.pipe(upstreamSocket);
        });
        trackRouterSocket(upstreamSocket);
        upstreamSocket.on('error', () => {
          if (!clientSocket.destroyed) {
            clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          }
        });
        clientSocket.on('error', () => upstreamSocket.destroy());
        clientSocket.on('close', () => upstreamSocket.destroy());
        upstreamSocket.on('close', () => clientSocket.destroy());
      }
    });

    server.on('error', (err) => {
      routerStartPromise = null;
      reject(err);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        routerServer = server;
        routerPort = addr.port;
        resolve(addr.port);
      } else {
        routerStartPromise = null;
        reject(new Error('Не удалось получить локальный порт маршрутизатора браузера'));
      }
    });
  });

  return routerStartPromise;
}

export function stopWizardBrowserProxy(): void {
  currentUpstreamPort = null;
  for (const sock of activeRouterSockets) {
    try {
      sock.destroy();
    } catch {
      // ignore
    }
  }
  activeRouterSockets.clear();
  if (routerServer) {
    try {
      routerServer.closeAllConnections?.();
      routerServer.close();
    } catch {
      // ignore
    }
    routerServer = null;
    routerPort = null;
    routerStartPromise = null;
  }
}

export function getCleanProfileDir(): string {
  return path.join(getUserDataDir(), 'clean-browser-profile');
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
            {
              name: 'Google Chrome',
              paths: [
                '/usr/bin/google-chrome',
                '/usr/bin/google-chrome-stable',
                '/usr/local/bin/google-chrome',
                '/opt/google/chrome/google-chrome',
              ],
            },
            {
              name: 'Chromium',
              paths: [
                '/usr/bin/chromium',
                '/usr/bin/chromium-browser',
                '/snap/bin/chromium',
                '/usr/local/bin/chromium',
              ],
            },
            {
              name: 'Brave',
              paths: [
                '/usr/bin/brave-browser',
                '/usr/bin/brave-browser-stable',
                '/usr/bin/brave',
                '/snap/bin/brave',
              ],
            },
            {
              name: 'Microsoft Edge',
              paths: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
            },
            {
              name: 'Vivaldi',
              paths: ['/usr/bin/vivaldi', '/usr/bin/vivaldi-stable'],
            },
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
  const found = findChromiumBrowser();
  if (!found.executable) {
    onLog('Chrome/Edge не найден — открываем ссылку в системном браузере по умолчанию', 'warn');
    await shell.openExternal(url);
    return { ok: true, browserName: found.browserName };
  }

  const profileDir = getCleanProfileDir();
  fs.mkdirSync(profileDir, { recursive: true });

  setWizardBrowserProxyUpstream(proxyPort);
  const localProxyPort = await ensureWizardBrowserProxy();

  const args = [
    `--user-data-dir=${profileDir}`,
    '--lang=en-US',
    '--no-first-run',
    '--no-default-browser-check',
    `--proxy-server=http://127.0.0.1:${localProxyPort}`,
    '--proxy-bypass-list=<local>;localhost;127.0.0.1;[::1]',
    url,
  ];

  const child = spawn(found.executable, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  onLog(
    `Открыто в ${found.browserName} (${proxyPort ? `чистый профиль + прокси :${proxyPort}` : 'чистый профиль, напрямую без прокси'}): ${url}`,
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
