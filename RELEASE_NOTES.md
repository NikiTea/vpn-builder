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
