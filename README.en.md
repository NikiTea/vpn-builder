# VPN Builder

**[Choose a download and check SHA-256](https://nikitea.github.io/vpn-builder/en/)** · [Latest release](https://github.com/NikiTea/vpn-builder/releases/latest) · [Manual setup in Russian](https://github.com/NikiTea/cloudflare-vpn) · [Русский](README.md)

**Create your own VPN for free in 4 simple steps.** No coding, no server rental, no paid VPN subscription. Just download the app and follow the instructions.

VPN Builder is a free, open-source app for Windows, macOS and Linux. You can scan the subscription QR code on your phone with a compatible client.

You need Cloudflare and Gcore accounts. The wizard helps deploy BPB Worker Panel to your own Cloudflare Pages account and configure Gcore CDN. Free usage depends on both providers' plan terms and limits; continued free access is not guaranteed.

**New in [1.3.2](https://github.com/NikiTea/vpn-builder/releases/tag/v1.3.2)** — one-click update downloads with strict SHA-256 verification, **BPB Worker** upgrade with backup/rollback, **elevated TUN helper** on Windows (keeps user profiles intact without elevating the UI), **app-based Split Tunneling**, automatic Gcore Clean-IP & profile failover, optional OS Firewall **Kill Switch** (`netsh`/`pfctl`/`nft`), native OS notifications, global hotkey (`Ctrl+Shift+V`), **RU/EN UI** with device auto-detection, redesigned **light theme**, redacted `.zip` diagnostic bundles, and faster `urltest` failover (`1m`).

The app supports Russian and English with automatic device language detection (`auto` / `ru` / `en`). [Follow the four steps in English](https://nikitea.github.io/vpn-builder/en/#setup). One profile can run at a time. By default the built-in system proxy only covers apps that respect proxy settings; optional **TUN** mode routes all OS traffic (on Windows only the background `sing-box` helper requests elevation). The macOS builds are unsigned.

The desktop application is free and open source under the MIT license. Downloading it from GitHub does not require a payment card. Cloudflare and Gcore have their own account, billing and usage requirements.

| Platform | Download 1.3.2 |
| --- | --- |
| Windows 10/11 x64 | [Installer](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-Setup-1.3.2.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-Portable-1.3.2.exe) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.3.2/VPN-Builder-1.3.2-arm64.tar.gz) |

[**Check a downloaded file**](https://nikitea.github.io/vpn-builder/en/verify/) · [Share first-launch feedback](https://github.com/NikiTea/vpn-builder/discussions/1)

Your browser checks SHA-256 against the release metadata locally. The verification page includes a 24-second comparison of two files of the same size and terminal commands for all three platforms.

## Windows x64 with Scoop

If you already use [Scoop](https://scoop.sh/), the [project manifest](bucket/vpn-builder.json) points to the portable executable on GitHub Releases and pins its SHA-256. This is a standalone manifest, outside the official Extras bucket.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

## First run

[![My VPN dashboard in 1.3.1 with sample data](https://nikitea.github.io/vpn-builder/step-4.png)](https://nikitea.github.io/vpn-builder/step-4.png)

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
