# Changelog

Dates below are publication dates (UTC) from GitHub Releases. Each numbered release links to the published tag; older notes remain as originally documented. See [all releases](https://github.com/NikiTea/vpn-builder/releases). The history describes changes in each version, not guarantees of current service availability.

## [1.5.3](https://github.com/NikiTea/vpn-builder/releases/tag/v1.5.3) — 2026-12-31

<!-- severity: important -->
### What’s new in v1.5.3

- **TUN:** use IPv4 DNS answers on the default tunnel route to avoid failed IPv6 connections. Check DNS through the adapter before confirming connectivity and after switching nodes.
- **Automatic selection:** skip blocked nodes when alternatives exist and close only connections associated with the failed node.
- **Windows:** detect changes to the system proxy, align the taskbar app ID with the installer and correct the transient disconnect label during startup.

- **Hardening & reliability fixes (audit pass):**
  - **Portable backup import (`cryptoBackup.ts`):** `nameServers` entries from imported backups are now validated before being applied — max 10 servers, non-empty strings up to 253 characters, and control characters (CR/LF/NUL) rejected. A crafted backup can no longer smuggle arbitrary DNS servers into the generated sing-box config.
  - **Bootstrap config (`config.ts`):** packaged builds now ignore `BOOTSTRAP_SERVER`/`BOOTSTRAP_UUID`/`BOOTSTRAP_SNI`/`BOOTSTRAP_PORT` environment variables and always use the generated `bootstrap.generated.ts` config. Previously a hostile launcher could override the temporary registration proxy through which the Cloudflare OAuth login flows; the env override remains available in `npm run dev`.
  - **Profiles (`store.ts`):** `createdResources()` no longer throws on a corrupt `created-resources.json` — unreadable receipts now fall back to an empty resource ledger instead of breaking deploys and `recordResources()` writes.
  - **Hotkey handling (`stateSecurity.ts`):** the global VPN hotkey is now registered only after the new state is safely saved, so a failed `state.json` write can no longer leave the registered shortcut out of sync with the persisted profile.
- **Second hardening pass (post-audit):**
  - **Update downloads (`updates.ts`, `releaseMeta.ts`):** installer downloads are now bound to the release repository (`repoSlug`) and every redirect hop is re-checked against it, so a redirect chain can no longer leave the project's `github.com/<repo>/` namespace while satisfying only the asset-host allowlist.
  - **Route preview (`routing.ts`):** `previewRoute` now reports `Заблокирован (ад-блок)` for domains matched by built-in ad-block `reject` rules instead of claiming the domain would go direct or through the VPN.
  - **macOS Kill Switch (`killSwitch.ts`):** pf anchor rules for allowed node IPs are now scoped per address family (`inet`/`inet6`), preventing a v4 node rule from matching a v6 destination on dual-stack hosts.
  - **Shared `nameServers` validation (`store.ts`, `cryptoBackup.ts`):** a single `normalizeNameServers` validator (max 10 entries, ≤253 chars, CRLF/NUL rejected, trim + dedupe) is now used by both the normal store path and portable backup import.
  - **Guest keys:** creating a `Until revoked` (no-expiry) key now asks for explicit confirmation in the guest panel.
  - **Diagnostics:** the interface-error screen gained an `Export diagnostics` button (reuses the existing ZIP diagnostics bundle), and the activity log drawer gained a one-click `Copy logs` button.
  - **Settings scroll reset (`VpnSettings.tsx`):** switching sections now always scrolls the settings container back to the top (including a post-layout frame), so a new tab no longer opens scrolled to the previous section's offset. Re-clicking the active section also returns to the top.
  - **Tests:** new `tests/hardening-153.test.cjs` covering the nameServers validator, corrupt receipts recovery, unreadable-profile exclusivity errors, and ad-block route preview.

## [1.5.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.5.2) — 2026-12-31

- **Fixed false `dpi_reset` across all Gcore nodes (`edge-probe` & `nodeReputation`):**
  - Fixed `build_tls_client_hello()` in `native/edge-probe/src/main.rs` which advertised TLS 1.3 in `supported_versions` without a `key_share` extension, causing RFC 8446 servers (including Gcore) to reply with fatal alert `02:6d` (`missing_extension`). Advertised TLS 1.2 only, restoring accurate handshake probing (**17/17** live Gcore IPs healthy instead of `0/17`).
  - Updated `src/main/nodeReputation.ts` so `tls_alert` is no longer collapsed into `dpi_reset` (mapped to `'unknown'`), preventing protocol alerts from poisoning node reputation.
- **Settings & UI fixes:**
  - Replaced the Windows/Gcore-hanging `TCP Fragment` option in the **"Mild DPI"** 1-click preset (`SecurityTab.tsx`) with safe **`Record + Chrome`** (`tlsFragment: 'record'`, `utlsFingerprint: 'chrome'`).
  - Prevented the **"Copy"** button next to long BPB panel URLs (`AccessTab.tsx`) from wrapping across two lines (`whiteSpace: 'nowrap'`, `flexShrink: 0`).
  - Removed the leftover **"More"** (`tools`) screen from `App.tsx` and `DashboardHeader.tsx`; **"Open tips"** now navigates to Home where `HomeGuideRow` renders.
  - Added a compact dismissible bottom-left **"New version X.Y.Z"** pill (`App.tsx`) shown whenever any update is available, opening **Settings → Updates** on click.

## [1.5.1](https://github.com/NikiTea/vpn-builder/releases/tag/v1.5.1) — 2026-12-30

- **Cleaner home screen, navigation & profiles:**
  - Moved **Combined VPN** directly into the Profile selector dropdown (removing the separate layers button) and displayed it in the hero card kicker when active.
  - Unified the routing lightning-bolt button (`⚡`) with Quick Diagnostics (ping, DPI, subscription & blocking check) and removed the redundant bottom banner.
  - Replaced the 4th bottom navigation tab ("More") with direct **Settings** (`settings-0-1` MIT icon via 21st.dev) while keeping the bottom navigation bar visible in Settings.
  - Moved **"Delete VPN from cloud"** into a compact red button at the bottom of the **Profiles** card opening a confirmation modal.
  - Placed subscription client link & reissue actions beside the QR code in Devices and refined the **Telegram proxy** card proportions.
- **UI, scrollbar, dropdown & animation fixes:**
  - Eliminated horizontal layout shift across all screens via `scrollbar-gutter: stable`.
  - Fixed power button turning dark gray on hover / active states (`VpnPowerButton.css` specificity over `base.css` `button:hover:enabled`).
  - Fixed country selector dropdown (`DsSelect`) overflow and clipping in Settings with viewport collision padding and smooth internal scrolling.
  - Fixed excess spacing and single-row footer buttons in the "Details" modal, Telegram status pill wrapping in App settings, and stale diagnostics modal reopening on tab return.
  - Simplified tab transitions and settings sidebar press animation (removed overlapping `layoutId` slider and vertical jump).
- **Isolated DPI auto-tune & WebRTC/IPv6 one-click auto-fix:**
  - Reworked `myvpn:autoTuneDpi` to test 4 proven DPI modes via an isolated local `sing-box` instance with a 10s per-mode timeout — never touching the OS system proxy, TUN, or Kill Switch while testing, and dropping the Windows-hanging `tlsFragment: 'fragment'` candidate.
  - Added one-click **"Auto-fix (switch to TUN)"** (or Kill Switch shortcut when already in TUN) directly inside the WebRTC / IPv6 leak alert.

## [1.5.0](https://github.com/NikiTea/vpn-builder/releases/tag/v1.5.0) — 2026-12-30

- **Full UI redesign:**
  - New dark visual theme with animated starfield (`Starfield`), redesigned connection hero card, live download/upload rate sparklines (`SessionRates`), country flags (`CountryFlag`), custom frameless titlebar (`Titlebar`), `Manrope Variable` font, and `@lucasmarkes/hairline` wizard figures.
  - New MIT-licensed bottom navigation icons sourced via 21st.dev: `home-07`, `users`, `computer-phone-sync`, and `ellipsis`.
  - Restored comfortable `960 × 820` default desktop window (`maximizable: true`) with consistent `720px` content width across all tabs while keeping compact `< 640px` layouts intact.
  - Polished interactive controls: segmented Proxy/TUN switch highlight, combined profile badge button, matching-height Rust country-probe button, focus rings, and quick-diagnostics hover lift.
  - Added build-time Tailwind CSS v4 utility generation (`npm run styles`) and `app:windowControl` IPC handler scoped strictly to the main window.
  - **Animated nav icons & color-coded ping pill:** micro-pop animation + subtle glow on the active bottom nav icon and a live quality pill (`≤150 ms` green, `≤350 ms` amber, `>350 ms` coral) on the connection card.
  - **Rust `edge-probe` v0.2.0 (auto pre-probe + TLS fragment detector):** automatically probes all nodes on `auto` connect (~1.2s bounded timeout) to rank fastest servers first and filter DPI-blocked IPs, and automatically retries reset handshakes with fragmented TLS `ClientHello` records to report whether fragmentation bypasses ISP DPI (`fragmentRecommended`).

## [1.4.9](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.9) — 2026-12-30

- **Native Rust `edge-probe` module (~176 KB, zero dependencies):**
  - One-click parallel country & DPI probing (TCP RTT + TLS SNI ClientHello) right from the home country selector, showing live ms and `DPI OK` / `16KB block` / `Timeout` status per server.
  - Native UDP RFC 5389 STUN **WebRTC & IPv6 leak detector** in Diagnostics with actionable Proxy/TUN recommendations.
  - Persistent node reputation & **16 KB DPI-stall blacklist** (`node-reputation.json`) that automatically sorts verified fast nodes first on `auto` connect.
- **Full AdBlock upgrade (11% → 83%+):** replaced the 8 KB stub with the full 2.0 MB `geosite-ads-v2` database + instant built-in 34-network ad/tracker blocklist, switched default DNS to **AdGuard DNS (`94.140.14.14`)**, and auto-enabled `adBlock` when selecting AdGuard in Security settings.
- **New app icon, tray badges & instant startup/quit:** redesigned dark sapphire squircle shield icon with Hiddify-style top-right status dot on both the system tray and taskbar; parallelized startup so the window opens immediately; instant tray hide/destroy and parallel teardown on Quit.
- **Critical security & reliability fixes:**
  - Removed all `vpn`/`vpnb` strings from Cloudflare API requests, token URLs, multipart boundaries, and deployed `_worker.js`; account health probe now uses a random neutral name (`edge-status-check-<hex>`) and checks `GET → 404` before `PUT` so existing Workers are never overwritten or deleted.
  - Fixed 25s auto-disconnect timer firing while a backup node was already reachable (`degraded` phase).
  - Guest key revocation now executes directly before full KV listing, succeeding even when KV holds >10,000 entries.

## [1.4.8](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.8) — 2026-12-30

- **Device & guest management (`guestWorkerVersion: 2`):** permanent ("Until revoked") and timed keys, individual names and QR codes, optional bidirectional traffic metering & MiB limits with a styled gradient progress bar, pause/resume without reissuing, active-device count, multi-server device subscriptions, and custom `Profile-Title` + `#name` support in Hiddify/Happ/Streisand (replacing `sub 1 2 3`).
- **Delete my VPN with preview ("More → Delete my VPN"):** previews removal of Cloudflare Pages, KV, Gcore CDN, and the local profile, while protecting older or shared resources via local creation receipts (`created-resources.json`).
- **Failover, DNS & DPI reliability:**
  - Switched default DNS upstream from `1.1.1.1` to **Quad9 (`9.9.9.9`)** to avoid Cloudflare Worker CF-to-CF loop blocks during `geoip-ru`, ad-blocking, and TUN DNS lookups.
  - Migrated health/1 MB transfer probes to non-Cloudflare endpoints (`connectivitycheck.gstatic.com`, `ajax.googleapis.com`, `proof.ovh.net`, `httpbin.org`); auto mode now probes all remaining unbanned nodes in parallel in 1 round and terminates hung sockets via Clash API `DELETE /connections` on failover.
  - Auto-fix avoids Windows/Gcore-hanging TCP `tlsFragment: 'fragment'` and automatically resets it to `record`.
  - Auto-disconnects after 25s of unresponsive nodes and sends clickable Windows tray/desktop notifications even when minimized to tray.
- **Diagnostics, DPI auto-tune, mobile presets & performance:** added profile auto-diagnostics, 4-mode DPI auto-tune, manual on-demand Cloudflare account health probe, mobile presets (Hiddify/Happ/v2rayNG/Streisand/sing-box) with inline Hiddify title editor and direct-reachability check, stability history sparkline, `asar: true`, WebP guides, `React.lazy` screen splitting, WebGL blur pause, and optional SignPath Foundation Windows signing workflow.

## [1.4.7](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.7) — 2026-12-29

- **Home & country picker:** added a direct country / "Auto · lowest ping" selector on the home screen (works before connect and live for both personal and combined VPN). Subscription links, QR codes, and Telegram proxy controls moved to Devices.
- **16 KB DPI-stall protection & 1 MB check:** `NodeHealth` verifies nodes with a lightweight 32 KB payload check, places DPI-stalled IPs (`wsarecv` / upload handshake timeouts) on a 15-minute cooldown without disconnecting VPN or bouncing back, and skips benign `0.0.0.0` ad-sinkhole direct-refused logs. Manual 1 MB verification auto-disconnects a stalled tunnel and preserves the problem card with one-click auto-fix.
- **Expanded 21-problem diagnostic catalog (16 auto-fixable):** added auto-fixes and log hints for TUN/Wintun adapter failures, Kill Switch firewall errors, port conflicts, disabled Gcore WebSockets, Cloudflare `521–526` origin errors, and antivirus/Defender blocks.
- **Timed guest access (single profile):** issues a separate single-server subscription link and QR code for 10 minutes, 1 hour, 1 day, 7 days, or 30 days using the owner's selected server. The Worker enforces expiry and supports early revocation.
- **Link reissue & Cloudflare reconnect:** reissues personal/combined subscription URLs and BPB panel path while keeping existing VPN credentials valid, plus an in-app Cloudflare OAuth reconnect dialog.
- **UI polish:** seamless transparent viewport scrollbar track over the gradient wave backdrop (removes the solid black right-edge scrollbar strip).

## [1.4.6](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.6) — 2026-12-28

- Replaced bundled `wrangler` CLI (`workerd` + 54 packages) with native Cloudflare OAuth2 PKCE (`refresh_token` in `safeStorage`) and direct in-memory Cloudflare Pages `multipart/form-data` worker deployment — dramatically smaller builds and zero worker secrets written to disk.
- Improved multi-account Cloudflare login: when an OAuth session or API token has access to multiple Cloudflare accounts, the wizard stays on Step 1 so the user can choose the target account before deploying.
- Refactored large renderer modules (`i18n.ts` split into `locales/ru.ts` and `locales/en.ts`, `MyVpn.tsx` split into `myvpn/*`, `useDashboardActions.ts` split into `useMaintenanceActions.ts` and `useNetworkTestActions.ts`) and added Biome static linting (`npm run lint`).

## [1.4.5](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.5) — 2026-12-28

- Redesigned "My VPN" home screen with animated connection orb, unified personal/combined profile selector, first-run Proxy/TUN mode prompt, inline 3-row diagnostics with embedded live logs, and 7-section "All Settings".
- Added automatic 1 MB round-trip tunnel verification (ping + 1 MB download + 1 MB upload) with atomic main-process auto-disconnect on failure so users are never stuck behind a dead system proxy.
- Added a 19-problem diagnostic catalog (DPI/wsarecv, asymmetric upload drop, Gcore WAAP 403, 502/503, EOF, DoH x509, TLS, TUN UAC, Chain Proxy, etc.) with one-click "Fix automatically" remediation and reconnect.
- Added wizard cookie-clear confirmation on steps 1 and 3, inline BPB install log on step 2, optional home Telegram card, and session-scoped "What to check" mini-guide.

## [1.4.4](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.4) — 2026-12-27

- Verify tunnel data transfer after reconnect and show a concise recovery report in connection details.
- Stabilize settings dropdowns without horizontal layout shift and preserve theme-aware scrollbar width.

## [1.4.3](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.3) — 2026-12-27

- Service-aware node testing for YouTube, Discord and AI (OpenAI and Anthropic API reachability), with selection of the fastest successful node in the current pool and service-aware fallback.
- Five-stage connection diagnostics for DNS, Gcore TLS, BPB subscription, WebSocket upgrade and an HTTPS request through the tunnel.
- Validated renewable subscriptions with a profile name and 12-hour update metadata for compatible clients; combined subscriptions are published to Cloudflare KV and must be republished after pool changes.
- Authenticated local Clash API selects fallback nodes for new connections without restarting sing-box; display active node on the dashboard and tray, preserve manual selection priority.
- Site-rule status and active-connections screen, including closing individual connections.
- Keep health-check test fixtures running on Node 22.

## [1.4.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.2) — 2026-12-26

- Fix conflicting request agent settings for Cloudflare/Gcore APIs and diagnostics while using a selected proxy.
- Fix failover self-lock and preserve Unified VPN when reconnecting or replacing a failed node; stop if no ready profiles remain.
- Treat failed OS-firewall Kill Switch setup as a failed connection, roll back partial Windows rules, and use .NET SHA-256 in the elevated helper.
- Gcore auto-setup can use the running personal proxy and cleans up created origin groups if CDN creation fails; Unified VPN can select a free port if the preferred one is occupied.
- Leak Test now warns when the actual Quad9/AdGuard resolver cannot be determined; direct-IP leakage is a failure.
- CI uses the macOS Intel runner to build the ARM64 package when native runner capacity delays releases.

## [1.4.1](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.1) — 2026-12-26

- Fail closed on missing or mismatched SHA-256 for app and BPB Worker updates.
- Harden elevated TUN helper verification of the sing-box executable, temporary-directory permissions, authentication and socket buffer.
- Improve Kill Switch rules on Windows (local IP/IPv6), macOS (active pf anchor) and Linux (DHCP/NDP).
- Harden production CSP, reject development URL injection and validate IPC sender frames and elevated relaunch paths.
- Redact proxy URLs, real IP and sensitive profile values in logs/UI/diagnostics.
- Atomic state writes; preserve new security fields in backups; improve country lookup, Gcore request validation, TUN exclusions, proxy restoration and profile-switch safeguards.
- Add ErrorBoundary, pause WebGL when hidden, improve light-theme contrast, verify gitleaks downloads and update dependencies.

## [1.4.0](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.0) — 2026-12-26

- Add Unified VPN for a shared pool of ready profiles while keeping account configuration isolated; combined subscription export.
- Expand the supplied Gcore node list to 17 nodes across 10 countries at release time; automatic egress IP and country/provider check.
- Add optional Cloudflare API-token sign-in alongside Wrangler OAuth.
- Add inverse app split tunneling, manual DPI presets, HTTP+TLS Clean IP checks and optional chain proxy.
- Redacted sing-box configuration viewer and protection against concurrent update downloads.

## [1.3.4](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.4) — 2026-12-26

- Close the running Windows app cleanly before update installation; installer attempts normal shutdown before forced termination.
- Explicitly preserve AppData (profiles and OAuth state) across uninstall/update.
- Retry update package and checksum downloads through an active local proxy on qualifying network/TLS errors.

## [1.3.3](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.3) — 2026-12-25

- Live Gcore server selection from My VPN with latency display.
- Fix TUN interface naming on macOS and firewall interface rules on macOS/Linux.
- Correct TLS server-name configuration for DoH in TUN mode.
- Reuse the Windows elevated TUN helper across a session rather than prompting repeatedly.
- Cache rule sets and improve TUN startup resilience; retry qualifying Gcore API errors through the active local proxy.

## [1.3.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.2) — 2026-12-23

- Add app update download/install with integrity verification; BPB update with backup and rollback, redacted diagnostic ZIP.
- Add app-based split tunneling, Gcore IP failover and optional fallback to a ready profile.
- Add an optional OS firewall Kill Switch; native notifications, tray status and configurable global shortcut.
- Add RU/EN language selection with automatic detection and light/dark/system themes (individual setup labels may still be Russian).

## [1.3.1](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.1) — 2026-12-23

- Redesigned settings sidebar, compact console, custom selects, reduced-motion-aware transitions and new visual components.
- Add contextual Cloudflare/Gcore, TLS and TUN error hints.
- Improve isolation of Wrangler OAuth directories; adjust Gcore origin-group payload and error handling; refresh default node list and refine tunnel-stop thresholds.
- Fix macOS test hang and CI timeouts.

## [1.3.0](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.0) — 2026-12-23

- Add DoH, TLS 1.3 and uTLS controls, TLS Fragment, configuration through stdin, portable password-encrypted backups and key rotation.
- Migrate to async safeStorage with compatibility for existing encrypted state; extend secret redaction.
- Add optional TUN, domain split tunneling, ad-block rule sets, leak and speed checks, live traffic monitor and Clean IP scanner.
- Add system tray/autostart, scheduled and manual update checks; introduce release SBOM, checksums and provenance.
- Repair Cloudflare/Wrangler deployment, SSRF validation, external browser routing and Telegram proxy/state handling.

## [1.2.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.2.2) — 2026-12-21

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

## [1.2.1](https://github.com/NikiTea/vpn-builder/releases/tag/v1.2.1) — 2026-12-17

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

Not included in this development candidate (later versions added some of these): OS-wide kill switch/TUN, general app-based split tunneling, automatic BPB upgrade/rollback, signed installers, portable password-encrypted backups, multiple independent profiles, full UI translation, tray, light theme, bandwidth test. See ROADMAP.md.


## [1.1.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.1.2) — 2026-12-16

- Refresh setup UI, fix Windows process detection, and add ZIP distribution ([release commit](https://github.com/NikiTea/vpn-builder/commit/d138bbf896760c8a31706bb55882683fc54625db)).

## [1.1.1](https://github.com/NikiTea/vpn-builder/releases/tag/v1.1.1) — 2026-12-16

- Harden sing-box process lifecycle, system proxy recovery and state backup, and polish UI ([release commit](https://github.com/NikiTea/vpn-builder/commit/590a654f8161647e6cd7f97742df25cfdfc5076e)).

## [1.1.0](https://github.com/NikiTea/vpn-builder/releases/tag/v1.1.0) — 2026-12-15

- Introduce Linux runtime support and AppImage/deb/rpm/pacman/tar.gz packages; parallelize x64 and ARM64 builds and avoid duplicate CI runs ([changes](https://github.com/NikiTea/vpn-builder/compare/v1.0.0...v1.1.0)).

## [1.0.0](https://github.com/NikiTea/vpn-builder/releases/tag/v1.0.0) — 2026-12-15

- Initial Electron desktop app for Windows and macOS: Cloudflare authentication and deployment, Gcore setup guidance and isolated browser.
- Polish setup guides and packaging; remove the DigitalPlat setup step and improve component-download handling ([tag history](https://github.com/NikiTea/vpn-builder/commits/v1.0.0)).
