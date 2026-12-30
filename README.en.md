# VPN Builder

**[Choose a download and check SHA-256](https://nikitea.github.io/vpn-builder/en/)** · [Latest release](https://github.com/NikiTea/vpn-builder/releases/latest) · [Manual setup in Russian](https://github.com/NikiTea/cloudflare-vpn) · [Русский](README.md)

**Create your own VPN in 4 simple steps with a free, open-source app.** No coding, no server rental, and no paid VPN subscription. Follow the prompts on Windows, macOS or Linux, then scan your private QR code with a compatible phone app.

**Before you start**, check whether your intended use is permitted. You need Cloudflare and Gcore accounts. [Cloudflare’s Self-Serve Agreement, section 2.2.1(j)](https://www.cloudflare.com/terms/) prohibits providing VPN or similar proxy services without express written permission. Only deploy where permitted. Free usage depends on both providers’ plans, quotas and terms. [Check Gcore pricing](https://gcore.com/pricing/edge-network).

## New in [1.4.9](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.9)

- **Native Rust `edge-probe` module:** one-click parallel country & DPI probing right from the home selector, native UDP STUN WebRTC/IPv6 leak detection, and persistent node reputation with 16 KB DPI-stall blacklisting.
- **Full AdBlock upgrade (up to 83%+):** full 2.0 MB `geosite-ads-v2` database, instant built-in ad/tracker blocklist, and AdGuard DNS by default.
- **New icon, tray badges & critical fixes:** redesigned dark-sapphire shield icon with top-right Hiddify-style status dot on tray and taskbar, faster startup and instant tray quit, neutral Cloudflare probe naming (`GET → 404` before `PUT`), fixed `degraded` 25s timer, and direct guest key revocation past 10,000 KV entries.

See [release notes](RELEASE_NOTES.md) and [changelog](CHANGELOG.md).

Language options include English and Russian. The setup screens still show Russian labels, even with English selected. [Follow the four steps in English](https://nikitea.github.io/vpn-builder/en/#setup). Since 1.4.0, the Unified VPN tab can combine ready profiles into a shared pool. The default system proxy only covers apps that use it. Optional **TUN** coverage depends on routing rules and exclusions. On Windows, the background helper requests elevation for TUN. The macOS builds are unsigned.

The desktop application is free and open source under the MIT license. Downloading it from GitHub does not require a payment card. Cloudflare and Gcore have their own account, billing and usage requirements.

| Platform | Download 1.4.9 |
| --- | --- |
| Windows 10/11 x64 | [Installer](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-Setup-1.4.9.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-Portable-1.4.9.exe) · [ZIP](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN.Builder-1.4.9-win.zip) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/VPN-Builder-1.4.9-arm64.tar.gz) |

[**Check a downloaded file**](https://nikitea.github.io/vpn-builder/en/verify/) · [Share first-launch feedback](https://github.com/NikiTea/vpn-builder/discussions/1)

[Release checksums](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.9/SHA256SUMS.txt) are also available directly. Your browser checks SHA-256 against the release metadata locally. A matching checksum does not independently authenticate the publisher. The verification page includes a 24-second comparison of two files of the same size and terminal commands for all three platforms.

## Windows x64 with Scoop

If you already use [Scoop](https://scoop.sh/), the [project manifest](bucket/vpn-builder.json) points to the portable executable on GitHub Releases and pins its SHA-256. This is a standalone manifest, outside the official Extras bucket.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

## First run

[![My VPN dashboard in 1.3.3 with sample data](https://nikitea.github.io/vpn-builder/step-4.png)](https://nikitea.github.io/vpn-builder/step-4.png)

*The sample above uses a demo QR code and simulated results. Never share your own subscription link or QR code.*

1. Choose **Подключить Cloudflare** and confirm the account via Cloudflare OAuth or use your own API token.
2. Select **Установить BPB** to create the Pages project and KV namespace.
3. Configure Gcore CDN with the manual guide or the API option. Keep any API tokens private.
4. Open **Devices** to import your subscription into a compatible client. Do not share the QR code or subscription link.

## Build

Use Node.js 24 and run `npm ci`, `node scripts/gen-bootstrap.mjs`, `npm run typecheck`, `npm test`, `npm run prepare-assets` and `npm run build`. Use `npm run dist:win`, `dist:mac` or `dist:linux` on the relevant build platform. Download integrity checks require official release digests; see the Russian README for the BPB checksum override.

System HTTP/SOCKS proxy mode is the default. TUN is optional and may require elevated privileges. Automatic reconnect restarts a failed sing-box process. Optional proxy retention does not block applications that bypass the OS proxy and is not a full kill switch. Local configuration is encrypted using Electron safeStorage when a suitable backend is available. Local backups depend on the OS encryption key. Keep your separate passphrase for portable backups private. Public builds do not embed shared registration credentials by default.

See [validation notes](TESTING.md) for the automated checks and the limits of testing. Live third-party integrations and deployment depend on your accounts and network. See [Russian documentation](README.md), [changelog](CHANGELOG.md), [security](SECURITY.md), and [roadmap](ROADMAP.md).

### Multiple VPN profiles
Use **Мои VPN → + Создать ещё VPN** to create another profile with separate Cloudflare authentication, browser data and configuration. Switching stops local proxies but does not delete remote deployments. Only one local connection can run at a time; Unified VPN can include multiple ready profiles. The old profile stays in its original directory. [Read the profile switching guide](https://nikitea.github.io/vpn-builder/en/profiles/).
