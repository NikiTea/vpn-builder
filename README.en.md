# VPN Builder 1.2.1 (development candidate)

A desktop wizard for deploying a personal VPN/proxy using Cloudflare Pages, BPB Worker Panel and Gcore CDN. Windows, macOS and selected Linux desktop environments are supported by the existing system-proxy integration.

## Build

Use Node.js 24 and run `npm ci`, `node scripts/gen-bootstrap.mjs`, `npm run typecheck`, `npm test`, `npm run prepare-assets` and `npm run build`. Use `npm run dist:win`, `dist:mac` or `dist:linux` on the relevant build platform. Download integrity checks require official release digests; see the Russian README for the BPB checksum override.

The personal client is a system HTTP/SOCKS proxy, not a full-device TUN VPN. Automatic reconnect restarts a failed sing-box process. Optional proxy retention does not block applications that bypass the OS proxy and is not a full kill switch. Local configuration is encrypted using Electron safeStorage when a suitable backend is available; Wrangler OAuth tokens use Wrangler's existing local configuration. Encrypted backups are tied to the OS encryption key. Public builds do not embed shared registration credentials by default.

This revision is a development candidate, not an independently verified production release. The original manual deployment and third-party integrations require live testing. See [Russian documentation](README.md), [changelog](CHANGELOG.md), [security](SECURITY.md), and [roadmap](ROADMAP.md).

### Multiple VPN profiles
Use **Мои VPN → + Создать ещё VPN** to create another profile with separate Cloudflare authentication, browser data and configuration. Switching stops local proxies but does not delete remote deployments. Only one local VPN can run at a time. The old profile stays in its original directory.
