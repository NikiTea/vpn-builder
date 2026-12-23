# Roadmap

## Implemented (up to v1.3.2)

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
- [x] RU/EN interface language with device auto-detection (`auto`/`ru`/`en`) and light/dark/system themes
- [x] Sandboxed renderer, strict IPC validation, CSP hardening, log redaction
- [x] Pinned component versions and SHA-256 download digest verification
- [x] Cross-platform CI builds (Windows, macOS, Linux) and GitHub Releases

## Remaining / Optional

- [ ] Code signing / notarization — skipped because OV/EV and Apple Developer ID certificates are paid (free OSS option: SignPath Foundation)
- [ ] Wrangler OAuth vault integration inside `safeStorage`
- [ ] Selecting among multiple Cloudflare accounts within a single OAuth login
- [ ] External subscription export presets (v2rayNG / Shadowrocket / Happ / Clash Meta)
- [ ] Live end-to-end OS integration tests across Windows WFP, macOS pf and Linux nftables
