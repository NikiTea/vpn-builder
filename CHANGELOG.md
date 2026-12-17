# Changelog

## 1.2.1 — development candidate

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
