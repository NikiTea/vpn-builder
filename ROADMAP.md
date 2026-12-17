# Roadmap

## Implemented in 1.2.0 candidate

- [x] Resume wizard and pending Gcore deployment
- [x] Local state encryption with safeStorage where available
- [x] Encrypted local backup and restore
- [x] Bounded process reconnect and optional system proxy retention
- [x] Proxy connectivity diagnostic and listener readiness
- [x] Sandboxed renderer and basic IPC validation
- [x] Pinned component versions and download digest verification
- [x] CI and dependency update configuration
- [x] English overview, changelog, security documentation
- [x] Preserve existing Linux builds, Gcore API, QR and Telegram proxy

## Requires real-platform or external-service integration

- [ ] TUN mode and true Windows WFP/macOS/Linux firewall kill switch, including IPv6, DNS, crash, sleep, boot, recovery and local LAN tests
- [ ] Full split tunneling by application
- [ ] Short-lived bootstrap token issuer, revocation and individual credentials
- [ ] Wrangler OAuth vault integration with safeStorage and safe refresh lifecycle
- [ ] Versioned BPB upgrades and tested remote deployment rollback; validate upstream's supported deployment method
- [ ] Multi-profile management and portable password-encrypted backups
- [ ] Tray and native connection notifications
- [ ] Accurate bandwidth measurements, full localization and light theme
- [ ] Code signing/notarization (requires maintainer credentials) and signed updates
- [ ] Full OS integration tests and live provider deployment test

## Implemented in 1.2.1 candidate

- Multiple local profiles with isolated OAuth and one active local VPN.
- Original CSS and compact settings.
- Remaining: selecting among multiple accounts within a single OAuth identity, live integration testing and profile management improvements.
