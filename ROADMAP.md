# Roadmap

## Implemented (up to v1.5.3)

- [x] v1.5.2 hotfix: fixed `edge-probe` TLS 1.2 `ClientHello` (eliminated false `02:6d` / `dpi_reset` across all Gcore nodes), stopped mapping `tls_alert` to `dpi_reset`, switched the "Mild DPI" preset from hanging `TCP Fragment` to `Record + Chrome`, and prevented BPB Panel Copy button wrapping

- [x] v1.5.1 polish: direct Settings bottom tab (`settings-0-1` MIT icon), compact cloud-delete modal in Profiles, fixed power button hover contrast, scrollable viewport-clamped country dropdown, simplified jump-free tab transitions, and silent VPN stop after DPI auto-tune when previously disconnected
- [x] Full UI redesign: starfield hero card, live session rate sparklines, country flags, custom frameless titlebar, new MIT navigation icons (via 21st.dev), desktop-proportioned `960 × 820` default window (`720px` consistent tab width), polished tactile controls, Tailwind CSS v4 utilities, and `Manrope Variable` typography
- [x] Rust `edge-probe` v0.2.0: automatic pre-probe & ranking on `auto` connect, TLS `ClientHello` fragmentation DPI detector (`fragmentRecommended`), animated active nav icons, and color-coded ping pill

- [x] Native Rust `edge-probe` module (parallel country/DPI probing, UDP STUN WebRTC/IPv6 leak detector) + persistent node reputation & 16 KB DPI-stall blacklist
- [x] Full 2.0 MB `geosite-ads-v2` AdBlock + AdGuard DNS default, redesigned app icon with Hiddify-style top-right tray/taskbar status badge, faster startup & instant tray quit

- [x] Device & guest access management (permanent & timed keys, optional traffic metering & MiB limits, pause/resume, multi-server device subscriptions, custom Hiddify titles)
- [x] Safe cloud VPN deletion preview ("More → Delete my VPN") with local resource ownership receipts
- [x] Quad9 default DNS, full-pool parallel auto-failover with instant hung-socket cleanup, DPI auto-tune, profile auto-diagnostics, stability history sparkline, and Windows tray disconnect notifications
- [x] Compact home screen, automatic retry after network interruptions and on-demand transfer testing
- [x] Timed, revocable guest keys with optional edge activity and profile subscription link reissue

- [x] Resume wizard and pending Gcore deployment
- [x] Local state encryption with async Electron `safeStorage` where available
- [x] Encrypted local backup/restore & portable password-encrypted `.vpnbak` (`scrypt` + `AES-256-GCM`)
- [x] Multi-profile management with isolated OAuth and one active local VPN
- [x] Bounded process reconnect and optional system proxy retention
- [x] Automatic Gcore Clean-IP failover on degradation (`403`/`502`/`503`/`EOF`)
- [x] Optional automatic profile failover when the active profile cannot recover
- [x] Proxy connectivity diagnostic, listener readiness, Leak Test, Speedtest, Clean IP Scanner
- [x] DoH DNS (`cloudflare`/`quad9`/`adguard`), strict TLS 1.3, uTLS fingerprint, TLS Fragment, AdBlock (`rule_set`)
- [x] Split tunneling by domain **and** by application (`directApps` process name/path)
- [x] TUN mode (`strict_route`) + opt-in OS Firewall Kill Switch (`netsh`/`pfctl`/`nft`)
- [x] One-click update download & SHA-256 verification (`updates.ts`)
- [x] One-click BPB Worker upgrade with automatic backup & rollback (`bpbUpdate.ts`)
- [x] Redacted diagnostic bundle ZIP export (`diagnostics.ts`)
- [x] System tray with live status/IP/traffic tooltip, global toggle hotkey (`CommandOrControl+Shift+V`) and native OS notifications
- [x] RU/EN language settings (some setup screens remain in Russian) with device auto-detection (`auto`/`ru`/`en`) and light/dark/system themes
- [x] Sandboxed renderer, strict IPC validation, CSP hardening, log redaction
- [x] Pinned component versions and SHA-256 download digest verification
- [x] Cross-platform CI builds (Windows, macOS, Linux) and GitHub Releases

- [x] Persistent elevated TUN helper on Windows, macOS TUN/DNS fixes (1.3.3)
- [x] Unified VPN pool across ready profiles, token sign-in, inverse app split tunneling, manual DPI presets, chain proxy and egress IP check (1.4.0)
- [x] Mandatory app/worker update SHA-256, hardened elevated helper, state and firewall handling (1.4.1–1.4.2)
- [x] Service-specific node selection for YouTube, Discord and AI API reachability, staged diagnostics, renewable subscriptions in KV and live selection for new connections via local Clash API (1.4.3)
- [x] Site-rule status and connections screen (1.4.3)

## Remaining / Optional

- [ ] Code signing / notarization — skipped because OV/EV and Apple Developer ID certificates are paid (free OSS option: SignPath Foundation)
- [x] Wrangler OAuth vault integration inside `safeStorage` (`oauthVault.ts`)
- [x] Selecting among multiple Cloudflare accounts within a single OAuth login
- [ ] Additional, separately validated client-specific subscription formats/presets beyond existing compatible QR and URL export
- [ ] Live end-to-end OS integration tests across Windows WFP, macOS pf and Linux nftables

- [ ] Complete translation of remaining Russian labels and broader real-device validation.
- [ ] Evaluate design proposals for LAN gateway, adaptive TLS recovery and routing packages; they are not shipped promises. See [design proposal](docs/connection-architecture.md).

Provider eligibility, account permissions and quotas must be checked before using live deployments. This roadmap is not a guarantee of implementation dates or service availability.
