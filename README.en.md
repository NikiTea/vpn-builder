# VPN Builder

**[Choose a download and check SHA-256](https://nikitea.github.io/vpn-builder/en/)** · [Latest release](https://github.com/NikiTea/vpn-builder/releases/latest) · [Manual setup in Russian](https://github.com/NikiTea/cloudflare-vpn) · [Русский](README.md)

Deploy BPB Worker Panel to your own Cloudflare Pages account, configure Gcore CDN and scan a subscription QR code on your phone. You need accounts with both providers. No VPS is required. Provider limits apply.

**New in [1.3.1](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.1)** — encrypted DoH DNS over the tunnel (`Cloudflare` / `Quad9` / `AdGuard`), strict TLS 1.3 and `uTLS` fingerprint selection, `TLS Fragment` DPI bypass, optional **TUN + Kill Switch** (`strict_route`), Split Tunneling, AdBlock, **Leak Test**, **Speedtest**, **Clean IP Scanner**, system tray, portable encrypted `.vpnbak` backups, and GitHub Releases update checks.

The app interface is in Russian. [Follow the four steps in English](https://nikitea.github.io/vpn-builder/en/#setup). One profile can run at a time. By default the built-in system proxy only covers apps that respect proxy settings; optional **TUN** mode routes all OS traffic (requires admin / `root`). The macOS builds are unsigned.

The desktop application is free and open source under the MIT license. Downloading it from GitHub does not require a payment card. Cloudflare and Gcore have their own account, billing and usage requirements.

| Platform | Download 1.3.1 |
| --- | --- |
| Windows 10/11 x64 | [Installer](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-Setup-1.3.1.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-Portable-1.3.1.exe) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.1/VPN-Builder-1.3.1-arm64.tar.gz) |

[**Check a downloaded file**](https://nikitea.github.io/vpn-builder/en/verify/) · [Share first-launch feedback](https://github.com/NikiTea/vpn-builder/discussions/1)

Your browser checks SHA-256 against the release metadata locally. The verification page includes a 24-second comparison of two files of the same size and terminal commands for all three platforms.

## Windows x64 with Scoop

If you already use [Scoop](https://scoop.sh/), the [project manifest](bucket/vpn-builder.json) points to the portable executable on GitHub Releases and pins its SHA-256. This is a standalone manifest, outside the official Extras bucket.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

## First run

[![My VPN dashboard in 1.2.2 with sample data](https://nikitea.github.io/vpn-builder/step-4.png)](https://nikitea.github.io/vpn-builder/step-4.png)

*The sample above uses a demo QR code and simulated results. Never share your own subscription link or QR code.*

1. Choose **Подключить Cloudflare** and confirm the account in your browser.
2. Select **Установить BPB** to create the Pages project and KV namespace.
3. Configure Gcore CDN with the manual guide or the API option. Keep any API tokens private.
4. Open **Мой VPN** to import your subscription into a compatible client. Do not share the QR code or subscription link.

## Build

Use Node.js 24 and run `npm ci`, `node scripts/gen-bootstrap.mjs`, `npm run typecheck`, `npm test`, `npm run prepare-assets` and `npm run build`. Use `npm run dist:win`, `dist:mac` or `dist:linux` on the relevant build platform. Download integrity checks require official release digests; see the Russian README for the BPB checksum override.

The personal client is a system HTTP/SOCKS proxy, not a full-device TUN VPN. Automatic reconnect restarts a failed sing-box process. Optional proxy retention does not block applications that bypass the OS proxy and is not a full kill switch. Local configuration is encrypted using Electron safeStorage when a suitable backend is available; Wrangler OAuth tokens use Wrangler's existing local configuration. Encrypted backups are tied to the OS encryption key. Public builds do not embed shared registration credentials by default.

See [validation notes](TESTING.md) for the automated checks and the limits of testing. Live third-party integrations and deployment depend on your accounts and network. See [Russian documentation](README.md), [changelog](CHANGELOG.md), [security](SECURITY.md), and [roadmap](ROADMAP.md).

### Multiple VPN profiles
Use **Мои VPN → + Создать ещё VPN** to create another profile with separate Cloudflare authentication, browser data and configuration. Switching stops local proxies but does not delete remote deployments. Only one local VPN can run at a time. The old profile stays in its original directory. [Read the profile switching guide](https://nikitea.github.io/vpn-builder/en/profiles/).
