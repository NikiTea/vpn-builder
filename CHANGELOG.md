# Changelog

## 1.2.2

- Add My VPN dashboard (`MyVpn.tsx`) and connection diagnostics (`vpnDiagnostics.ts`) while preserving the dark graphite design.
- Hardening & security fixes:
  - Gcore API: unified `settled` guard + cleanup, `socket`/`tlsSocket`/`res` error handlers, 20s TLS handshake timeout.
  - External browser proxy router: full HTTP `CONNECT` header buffering up to `200`, `leftover`/`head` ordering, authority control-char rejection, connect/HTTP timeouts.
  - Cloudflare: tightened `isNetworkError()` (no bare `403` false positives), `httpsOverHttpProxy` timer/request cleanup, `activeLoginProc` guard.
  - System proxy: corrupt/invalid-shape `sysproxy-backup.json` quarantine (with KDE `kwriteconfig5`/`kwriteconfig6` allowlist) and Windows third-party proxy conflict protection on `disable()`.
  - Main lifecycle & IPC: single `cleanupPromise` + `cleanupDone` across repeated `before-quit` events, quit-during-connect guards (including `startBootstrapInternal`), `clearBootstrapAutoStop()` in `myvpn:start`, `event.sender === mainWindow?.webContents` authorization, IPC runtime validation, `shell.openExternal` error handling, extended secret redaction in `emitLog()`.
  - `gcoreTest.ts`: SSRF protection with IPv4/IPv6 private/reserved IP blocking, DNS rebinding defense via pinned HTTPS IP connection + TLS SNI/certificate hostname verification, HTTP 3xx redirect blocking, strict public hostname and `securePath` validation.
  - `singbox.ts`: actual bind host (`0.0.0.0` vs `127.0.0.1`) logged, `stoppedChildren: WeakSet`, stdio error listeners, config cleanup on synchronous spawn error.
  - Renderer (`App.tsx`): `prevMyVpnRunningRef` instead of `setBanner` inside `setStatus` updater, `init()`/proxy-dialog/`openExternal` error handling, hide Telegram LAN QR when no LAN IPv4 is available.
  - Build scripts (`fetch-singbox.mjs`, `fetch-worker.mjs`): pass archive paths via env variables with PowerShell `-LiteralPath` (zero string interpolation).
- Add hardening and stress test suites (`tests/hardening.test.cjs`, `tests/stress.test.cjs`) — 36 automated unit/regression/stress tests total.

## 1.2.1

- Add local VPN profile creation and switching, preserving legacy configuration.
- Isolate profile state, Wrangler OAuth directories and browser profiles.
- Stop local VPN and restore system proxy before switching; prevent concurrent IPC operations from crossing profile boundaries.
- Refuse deployment if saved account is no longer accessible; reject cross-account backup restoration over an existing account.
- Keep original CSS and move additional settings into collapsible sections.
- Add three regression tests covering profile isolation, invalid profile index and account mismatch.

## 1.2.0 — development candidate

- Resume wizard from persisted deployment state; retain an automatically created Gcore hostname until BPB deployment succeeds.
- Serialize personal proxy start/stop operations; retry unexpected sing-box exits up to five times per session with increasing delay; optional system-proxy retention.
- Check local listener readiness and add an explicit HTTPS connectivity test through the personal proxy.
- Encrypt local state using safeStorage when available; reject decryption failures without replacing the state; encrypted backup export and restore; stronger random generation and restricted local file permissions.
- Sandbox the Electron renderer, deny unexpected navigation/window opening and permission requests, constrain renderer state updates, redact common secrets from logs, require authentication for LAN Telegram SOCKS.
- Do not embed shared bootstrap keys unless explicitly opted in. Runtime environment configuration supported.
- Pin sing-box v1.14.9; verify downloaded assets against release SHA-256 digests; remove unchecked BPB local fallback.
- Fix Gcore API reporting success on failed resource update; serialize BPB deploys; keep subscription test timeout active through response body.
- CI workflow, Dependabot, expanded regression tests, English overview, security and roadmap docs.

Not included: OS-wide kill switch/TUN, general app-based split tunneling, automatic BPB upgrade/rollback, signed installers, portable password-encrypted backups, multiple independent profiles, full UI translation, tray, light theme, bandwidth test. See ROADMAP.md.
