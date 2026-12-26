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
let pendingRouterServer: http.Server | null = null;
let routerPort: number | null = null;
let routerStartPromise: Promise<number> | null = null;
let rejectPendingStart: ((err: Error) => void) | null = null;
let routerGeneration = 0;
let currentUpstreamPort: number | null = null;
let blockLoopbackTargets = false;
const activeRouterSockets = new Set<Duplex>();

export interface WizardProxyOptions {
  port?: number;
  blockLoopback?: boolean;
}

export function setWizardBrowserProxyOptions(opts: { blockLoopback?: boolean }): void {
  if (typeof opts?.blockLoopback === 'boolean') {
    blockLoopbackTargets = opts.blockLoopback;
  }
}

function isValidPort(port: number | null | undefined): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535;
}

function trackRouterSocket(socket: Duplex): void {
  activeRouterSockets.add(socket);
  socket.once('close', () => {
    activeRouterSockets.delete(socket);
  });
}

function parseIpv6WordsForProxy(host: string): number[] | null {
  if (net.isIP(host) !== 6) return null;
  const parts = host.split('::');
  if (parts.length > 2) return null;
  const parsePart = (seg: string): number[] | null => {
    if (!seg) return [];
    const tokens = seg.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || net.isIP(tok) !== 4) return null;
        const v4 = tok.split('.').map(Number);
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  let words: number[] | null;
  if (parts.length === 1) {
    words = parsePart(parts[0]);
  } else {
    const left = parsePart(parts[0]);
    const right = parsePart(parts[1]);
    if (!left || !right || left.length + right.length >= 8) return null;
    words = [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
  }
  return words && words.length === 8 ? words : null;
}

function isIpv6Loopback(host: string): boolean {
  const words = parseIpv6WordsForProxy(host);
  if (!words) return false;
  const firstFiveZero =
    words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0;
  if (firstFiveZero && words[5] === 0 && words[6] === 0 && words[7] === 1) return true; // ::1
  if (firstFiveZero && words[5] === 0xffff && ((words[6] >> 8) & 0xff) === 127) return true; // ::ffff:127.0.0.0/8
  return false;
}

function isLinkLocalHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return false;
  if (net.isIP(h) === 4) {
    return h.startsWith('169.254.');
  }
  const words = parseIpv6WordsForProxy(h);
  if (!words) return false;
  if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  const firstFiveZero =
    words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0;
  if (firstFiveZero && words[5] === 0xffff && words[6] === 0xa9fe) return true; // ::ffff:169.254.0.0/16
  return false;
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIP(h) === 4 && h.startsWith('127.')) return true;
  return isIpv6Loopback(h);
}

function parsePortStrict(rawPort: string): number | null {
  if (!/^\d{1,5}$/.test(rawPort)) return null;
  const port = Number(rawPort);
  return isValidPort(port) ? port : null;
}

function parseAuthority(authority: string): { host: string; port: number } | null {
  if (!authority || /[\s\r\n\0]/.test(authority)) return null;
  if (authority.startsWith('[')) {
    const endIdx = authority.indexOf(']');
    if (endIdx === -1) return null;
    const host = authority.slice(1, endIdx);
    const rest = authority.slice(endIdx + 1);
    if (!host || net.isIP(host) !== 6) return null;
    if (rest.length === 0) return { host, port: 443 };
    if (!rest.startsWith(':')) return null;
    const port = parsePortStrict(rest.slice(1));
    if (port === null) return null;
    return { host, port };
  }
  const colonIdx = authority.lastIndexOf(':');
  if (colonIdx === -1) {
    if (/[\[\]/?#@\\]/.test(authority)) return null;
    return { host: authority, port: 443 };
  }
  const host = authority.slice(0, colonIdx);
  const port = parsePortStrict(authority.slice(colonIdx + 1));
  if (!host || /[:\[\]/?#@\\]/.test(host) || port === null) return null;
  return { host, port };
}

export function setWizardBrowserProxyUpstream(port: number | null): void {
  currentUpstreamPort = isValidPort(port) ? port : null;
}

function sendHttpError(res: http.ServerResponse, status: number, text = ''): void {
  if (res.headersSent || res.destroyed) return;
  try {
    res.writeHead(status);
    res.end(text);
  } catch {
    if (!res.destroyed) res.destroy();
  }
}

export function ensureWizardBrowserProxy(opts?: WizardProxyOptions): Promise<number> {
  if (typeof opts?.blockLoopback === 'boolean') {
    blockLoopbackTargets = opts.blockLoopback;
  }
  if (routerPort !== null && routerServer) {
    return Promise.resolve(routerPort);
  }
  if (routerStartPromise) {
    return routerStartPromise;
  }

  const myGen = ++routerGeneration;
  routerStartPromise = new Promise<number>((resolve, reject) => {
    let settled = false;
    const settleResolve = (port: number) => {
      if (settled) return;
      settled = true;
      resolve(port);
    };
    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    rejectPendingStart = settleReject;

    const server = http.createServer((req, res) => {
      const rawUrl = req.url || '';
      let parsed: URL;
      try {
        const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(rawUrl);
        parsed = new URL(
          hasScheme
            ? rawUrl
            : `http://${req.headers.host || ''}${rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`}`
        );
      } catch {
        sendHttpError(res, 400, 'Bad Request');
        return;
      }

      if (parsed.protocol !== 'http:') {
        sendHttpError(res, 400, 'Only HTTP proxy requests are supported');
        return;
      }
      const targetHostname = parsed.hostname.replace(/^\[|\]$/g, '');
      const targetPort = parsed.port ? parsePortStrict(parsed.port) : 80;
      if (!targetHostname || targetPort === null) {
        sendHttpError(res, 400, 'Bad Request');
        return;
      }
      if (isLinkLocalHost(targetHostname) || (blockLoopbackTargets && isLoopbackHost(targetHostname))) {
        sendHttpError(res, 403, 'Forbidden');
        return;
      }

      const upstream = currentUpstreamPort;
      const validUpstream = isValidPort(upstream) ? upstream : null;
      const direct = validUpstream === null || isLoopbackHost(targetHostname);

      const headers = { ...req.headers };
      delete headers['proxy-connection'];

      const onProxyResponse = (proxyRes: http.IncomingMessage) => {
        proxyRes.on('error', () => {
          if (!res.destroyed) res.destroy();
        });
        if (res.headersSent || res.destroyed) {
          proxyRes.destroy();
          return;
        }
        try {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        } catch {
          proxyRes.destroy();
          if (!res.destroyed) res.destroy();
        }
      };

      let proxyReq: http.ClientRequest;
      try {
        proxyReq = direct
          ? http.request(
              {
                hostname: targetHostname,
                port: targetPort,
                method: req.method,
                path: `${parsed.pathname}${parsed.search}`,
                headers,
              },
              onProxyResponse
            )
          : http.request(
              {
                hostname: '127.0.0.1',
                port: validUpstream!,
                method: req.method,
                path: parsed.toString(),
                headers,
              },
              onProxyResponse
            );
      } catch {
        sendHttpError(res, 502);
        return;
      }

      proxyReq.setTimeout(30_000, () => {
        proxyReq.destroy(new Error('Proxy request timeout'));
      });

      proxyReq.on('error', () => {
        if (!res.headersSent && !res.destroyed) {
          sendHttpError(res, 502);
        } else if (!res.destroyed) {
          res.destroy();
        }
      });

      req.on('error', () => proxyReq.destroy());
      req.on('aborted', () => proxyReq.destroy());
      res.on('error', () => proxyReq.destroy());
      res.on('close', () => {
        if (!res.writableEnded) proxyReq.destroy();
      });
      req.pipe(proxyReq);
    });

    pendingRouterServer = server;

    server.on('connection', (socket) => {
      trackRouterSocket(socket);
      socket.on('error', () => {
        if (!socket.destroyed) socket.destroy();
      });
    });

    server.on('connect', (req, clientSocket, head) => {
      trackRouterSocket(clientSocket);
      const authority = req.url || '';
      const target = parseAuthority(authority);
      if (!target) {
        clientSocket.on('error', () => {
          if (!clientSocket.destroyed) clientSocket.destroy();
        });
        if (!clientSocket.destroyed) {
          clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        }
        return;
      }
      if (isLinkLocalHost(target.host) || (blockLoopbackTargets && isLoopbackHost(target.host))) {
        clientSocket.on('error', () => {
          if (!clientSocket.destroyed) clientSocket.destroy();
        });
        if (!clientSocket.destroyed) {
          clientSocket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        }
        return;
      }

      const upstream = currentUpstreamPort;
      const validUpstream = isValidPort(upstream) ? upstream : null;
      const direct = validUpstream === null || isLoopbackHost(target.host);

      if (direct) {
        let connected = false;
        let targetSocket: net.Socket;
        try {
          targetSocket = net.connect(target.port, target.host);
        } catch (err) {
          clientSocket.on('error', () => {
            if (!clientSocket.destroyed) clientSocket.destroy();
          });
          const errCode = (err as NodeJS.ErrnoException | null)?.code;
          const errName = (err as Error | null)?.name;
          const status =
            errCode === 'ERR_SOCKET_BAD_PORT' || err instanceof RangeError || errName === 'RangeError'
              ? '400 Bad Request'
              : '502 Bad Gateway';
          if (!clientSocket.destroyed) {
            clientSocket.end(`HTTP/1.1 ${status}\r\n\r\n`);
          }
          return;
        }
        trackRouterSocket(targetSocket);

        const connectTimer = setTimeout(() => {
          if (!connected) {
            targetSocket.destroy();
            if (!clientSocket.destroyed) {
              clientSocket.end('HTTP/1.1 504 Gateway Timeout\r\n\r\n');
            }
          }
        }, 20_000);

        const clearConnectTimer = () => clearTimeout(connectTimer);

        targetSocket.once('connect', () => {
          connected = true;
          clearConnectTimer();
          if (clientSocket.destroyed) {
            targetSocket.destroy();
            return;
          }
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length > 0) targetSocket.write(head);
          targetSocket.pipe(clientSocket);
          clientSocket.pipe(targetSocket);
        });
        targetSocket.on('error', () => {
          clearConnectTimer();
          if (!connected && !clientSocket.destroyed) {
            clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          } else {
            clientSocket.destroy();
          }
        });
        clientSocket.on('error', () => {
          clearConnectTimer();
          targetSocket.destroy();
        });
        clientSocket.on('close', () => {
          clearConnectTimer();
          targetSocket.destroy();
        });
        targetSocket.on('close', () => {
          clearConnectTimer();
          clientSocket.destroy();
        });
      } else {
        const MAX_CONNECT_HEADER_BYTES = 16 * 1024;
        const normalizedAuthority = target.host.includes(':')
          ? `[${target.host}]:${target.port}`
          : `${target.host}:${target.port}`;
        let headerBuf: Buffer = Buffer.alloc(0);
        let handshakeDone = false;

        let upstreamSocket: net.Socket;
        try {
          upstreamSocket = net.connect(validUpstream!, '127.0.0.1');
        } catch {
          clientSocket.on('error', () => {
            if (!clientSocket.destroyed) clientSocket.destroy();
          });
          if (!clientSocket.destroyed) {
            clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          }
          return;
        }
        trackRouterSocket(upstreamSocket);

        const handshakeTimer = setTimeout(() => {
          failClient('504 Gateway Timeout');
        }, 20_000);

        const cleanupHandshake = () => {
          handshakeDone = true;
          clearTimeout(handshakeTimer);
        };

        const failClient = (statusLine: string) => {
          if (handshakeDone) return;
          cleanupHandshake();
          upstreamSocket.destroy();
          if (!clientSocket.destroyed) {
            clientSocket.end(`HTTP/1.1 ${statusLine}\r\n\r\n`);
          }
        };

        const onUpstreamData = (chunk: Buffer) => {
          if (handshakeDone) return;
          headerBuf = Buffer.concat([headerBuf, chunk]);
          const sepIdx = headerBuf.indexOf('\r\n\r\n');
          if (sepIdx === -1) {
            if (headerBuf.length > MAX_CONNECT_HEADER_BYTES) {
              failClient('502 Bad Gateway');
            }
            return;
          }
          if (sepIdx > MAX_CONNECT_HEADER_BYTES) {
            failClient('502 Bad Gateway');
            return;
          }

          cleanupHandshake();
          upstreamSocket.removeListener('data', onUpstreamData);

          const headerPart = headerBuf.subarray(0, sepIdx).toString('latin1');
          const leftover = headerBuf.subarray(sepIdx + 4);
          headerBuf = Buffer.alloc(0);

          const firstLine = headerPart.split('\r\n', 1)[0] || '';
          const statusMatch = firstLine.match(/^HTTP\/\d\.\d\s+(\d{3})\b/i);
          const statusCode = statusMatch ? Number(statusMatch[1]) : 0;

          if (statusCode !== 200) {
            if (!clientSocket.destroyed) {
              if (statusCode >= 100 && statusCode <= 599) {
                clientSocket.end(
                  Buffer.concat([Buffer.from(`${headerPart}\r\n\r\n`, 'latin1'), leftover])
                );
              } else {
                clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
              }
            }
            upstreamSocket.destroy();
            return;
          }

          if (clientSocket.destroyed) {
            upstreamSocket.destroy();
            return;
          }

          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (leftover.length > 0) clientSocket.write(leftover);
          if (head.length > 0) upstreamSocket.write(head);
          upstreamSocket.pipe(clientSocket);
          clientSocket.pipe(upstreamSocket);
        };

        upstreamSocket.on('data', onUpstreamData);
        upstreamSocket.once('connect', () => {
          if (!handshakeDone && !upstreamSocket.destroyed) {
            upstreamSocket.write(
              `CONNECT ${normalizedAuthority} HTTP/1.1\r\nHost: ${normalizedAuthority}\r\n\r\n`
            );
          }
        });
        upstreamSocket.once('end', () => {
          if (!handshakeDone) {
            failClient('502 Bad Gateway');
          }
        });
        upstreamSocket.on('error', () => {
          if (!handshakeDone) {
            failClient('502 Bad Gateway');
          } else {
            clientSocket.destroy();
          }
        });
        clientSocket.on('error', () => {
          cleanupHandshake();
          upstreamSocket.destroy();
        });
        clientSocket.on('close', () => {
          cleanupHandshake();
          upstreamSocket.destroy();
        });
        upstreamSocket.on('close', () => {
          cleanupHandshake();
          clientSocket.destroy();
        });
      }
    });

    const requestedPort = isValidPort(opts?.port) ? opts!.port : 0;
    let triedFallbackPort = requestedPort === 0;
    const onListening = () => {
      if (myGen !== routerGeneration) {
        try {
          server.closeAllConnections?.();
          server.close();
        } catch {
          // ignore
        }
        settleReject(new Error('Локальный прокси-маршрутизатор остановлен'));
        return;
      }
      const addr = server.address();
      pendingRouterServer = null;
      routerStartPromise = null;
      rejectPendingStart = null;
      if (addr && typeof addr === 'object') {
        routerServer = server;
        routerPort = addr.port;
        settleResolve(addr.port);
      } else {
        try {
          server.closeAllConnections?.();
          server.close();
        } catch {
          // ignore
        }
        settleReject(new Error('Не удалось получить локальный порт маршрутизатора браузера'));
      }
    };

    server.once('listening', onListening);
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (!triedFallbackPort && (err.code === 'EADDRINUSE' || err.code === 'EACCES') && myGen === routerGeneration) {
        triedFallbackPort = true;
        server.listen(0, '127.0.0.1');
        return;
      }
      if (myGen === routerGeneration) {
        pendingRouterServer = null;
        routerStartPromise = null;
        rejectPendingStart = null;
      }
      settleReject(err);
    });

    server.listen(requestedPort, '127.0.0.1');
  });

  return routerStartPromise;
}

export function stopWizardBrowserProxy(): void {
  routerGeneration++;
  currentUpstreamPort = null;
  blockLoopbackTargets = false;
  for (const sock of activeRouterSockets) {
    try {
      sock.destroy();
    } catch {
      // ignore
    }
  }
  activeRouterSockets.clear();
  const pending = pendingRouterServer;
  const active = routerServer;
  const rejectPending = rejectPendingStart;
  pendingRouterServer = null;
  routerServer = null;
  routerPort = null;
  routerStartPromise = null;
  rejectPendingStart = null;
  if (pending) {
    try {
      pending.closeAllConnections?.();
      pending.close();
    } catch {
      // ignore
    }
  }
  if (active && active !== pending) {
    try {
      active.closeAllConnections?.();
      active.close();
    } catch {
      // ignore
    }
  }
  if (rejectPending) {
    rejectPending(new Error('Локальный прокси-маршрутизатор остановлен'));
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
  try {
    fs.mkdirSync(profileDir, { recursive: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onLog(`Не удалось подготовить профиль ${found.browserName}: ${msg}`, 'error');
    return { ok: false, browserName: found.browserName, error: msg };
  }

  setWizardBrowserProxyUpstream(proxyPort);
  let localProxyPort: number;
  try {
    localProxyPort = await ensureWizardBrowserProxy({ blockLoopback: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    onLog(`Не удалось запустить локальный прокси браузера: ${msg}`, 'error');
    return { ok: false, browserName: found.browserName, error: msg };
  }

  const args = [
    `--user-data-dir=${profileDir}`,
    '--lang=en-US',
    '--no-first-run',
    '--no-default-browser-check',
    `--proxy-server=http://127.0.0.1:${localProxyPort}`,
    '--proxy-bypass-list=<local>;localhost;127.0.0.1;[::1]',
    url,
  ];

  const spawnResult = await new Promise<{ ok: true } | { ok: false; error: string }>((resolve) => {
    let settled = false;
    const finish = (res: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(found.executable!, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
    } catch (err) {
      finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    child.on('error', (err) => {
      if (!settled) {
        finish({ ok: false, error: err.message });
      } else {
        onLog(`Ошибка процесса ${found.browserName}: ${err.message}`, 'error');
      }
    });
    child.once('spawn', () => {
      child.unref();
      finish({ ok: true });
    });
  });

  if (!spawnResult.ok) {
    onLog(`Не удалось запустить ${found.browserName}: ${spawnResult.error}`, 'error');
    return { ok: false, browserName: found.browserName, error: spawnResult.error };
  }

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
