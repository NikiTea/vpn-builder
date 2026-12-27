# VPN Builder

**[Choose a download and check SHA-256](https://nikitea.github.io/vpn-builder/en/)** · [Latest release](https://github.com/NikiTea/vpn-builder/releases/latest) · [Manual setup in Russian](https://github.com/NikiTea/cloudflare-vpn) · [Русский](README.md)

**Create your own VPN in 4 simple steps with a free, open-source app.** No coding, no server rental, and no paid VPN subscription. Follow the prompts on Windows, macOS or Linux, then scan your private QR code with a compatible phone app.

**Before you start**, check whether your intended use is permitted. You need Cloudflare and Gcore accounts. [Cloudflare’s Self-Serve Agreement, section 2.2.1(j)](https://www.cloudflare.com/terms/) prohibits providing VPN or similar proxy services without express written permission. Only deploy where permitted. Free usage depends on both providers’ plans, quotas and terms. [Check Gcore pricing](https://gcore.com/pricing/edge-network).

## New in [1.4.3](https://github.com/NikiTea/vpn-builder/releases/tag/v1.4.3)

- **Service-aware node selection:** test YouTube, Discord or AI against nodes in the current pool and choose the fastest successful one. AI checks network access to OpenAI and Anthropic APIs, not account access or app functionality. Results only describe availability at the time of the check.
- **Step-by-step diagnostics:** DNS, the Gcore TLS certificate, BPB subscription, WebSocket upgrade and a request through the tunnel. Each stage reports a result and a suggested action. TLS errors alone do not prove DPI interference.
- **Renewable subscriptions:** validated combined node lists are published to Cloudflare KV, with profile names and a 12-hour refresh interval for compatible clients. The published URL can work while the PC is off if the provider resources remain available. Publish again after changing the pool; existing profiles must be published from the updated Builder.
- **Live failover:** the authenticated local Clash API can select a fallback for new connections without restarting sing-box; existing connections can still fail or reconnect. Manual selection takes priority.
- **Site rules and connections:** inspect the route status for individual sites and active connections; an individual connection can be closed.

See [release notes](RELEASE_NOTES.md) and [changelog](CHANGELOG.md).

Language options include English and Russian. The setup screens still show Russian labels, even with English selected. [Follow the four steps in English](https://nikitea.github.io/vpn-builder/en/#setup). Since 1.4.0, the Unified VPN tab can combine ready profiles into a shared pool. The default system proxy only covers apps that use it. Optional **TUN** coverage depends on routing rules and exclusions. On Windows, the background helper requests elevation for TUN. The macOS builds are unsigned.

The desktop application is free and open source under the MIT license. Downloading it from GitHub does not require a payment card. Cloudflare and Gcore have their own account, billing and usage requirements.

| Platform | Download 1.4.3 |
| --- | --- |
| Windows 10/11 x64 | [Installer](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-Setup-1.4.3.exe) · [Portable](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-Portable-1.4.3.exe) · [ZIP](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN.Builder-1.4.3-win.zip) |
| macOS | [Apple Silicon](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.dmg) · [Intel](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.dmg) |
| Linux · AppImage | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x86_64.AppImage) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.AppImage) |
| Debian / Ubuntu | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-amd64.deb) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.deb) |
| Fedora / openSUSE | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x86_64.rpm) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-aarch64.rpm) |
| Arch Linux | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.pacman) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-aarch64.pacman) |
| Linux · tar.gz | [x64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-x64.tar.gz) · [ARM64](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/VPN-Builder-1.4.3-arm64.tar.gz) |

[**Check a downloaded file**](https://nikitea.github.io/vpn-builder/en/verify/) · [Share first-launch feedback](https://github.com/NikiTea/vpn-builder/discussions/1)

[Release checksums](https://github.com/NikiTea/vpn-builder/releases/download/v1.4.3/SHA256SUMS.txt) are also available directly. Your browser checks SHA-256 against the release metadata locally. A matching checksum does not independently authenticate the publisher. The verification page includes a 24-second comparison of two files of the same size and terminal commands for all three platforms.

## Windows x64 with Scoop

If you already use [Scoop](https://scoop.sh/), the [project manifest](bucket/vpn-builder.json) points to the portable executable on GitHub Releases and pins its SHA-256. This is a standalone manifest, outside the official Extras bucket.

```powershell
scoop install https://raw.githubusercontent.com/NikiTea/vpn-builder/main/bucket/vpn-builder.json
```

## First run

[![My VPN dashboard in 1.3.3 with sample data](https://nikitea.github.io/vpn-builder/step-4.png)](https://nikitea.github.io/vpn-builder/step-4.png)

*The sample above uses a demo QR code and simulated results. Never share your own subscription link or QR code.*

1. Choose **Подключить Cloudflare** and confirm the account via Wrangler OAuth or use your own API token.
2. Select **Установить BPB** to create the Pages project and KV namespace.
3. Configure Gcore CDN with the manual guide or the API option. Keep any API tokens private.
4. Open **Мой VPN** to import your subscription into a compatible client. Do not share the QR code or subscription link.

## Build

Use Node.js 24 and run `npm ci`, `node scripts/gen-bootstrap.mjs`, `npm run typecheck`, `npm test`, `npm run prepare-assets` and `npm run build`. Use `npm run dist:win`, `dist:mac` or `dist:linux` on the relevant build platform. Download integrity checks require official release digests; see the Russian README for the BPB checksum override.

System HTTP/SOCKS proxy mode is the default. TUN is optional and may require elevated privileges. Automatic reconnect restarts a failed sing-box process. Optional proxy retention does not block applications that bypass the OS proxy and is not a full kill switch. Local configuration is encrypted using Electron safeStorage when a suitable backend is available; Wrangler OAuth tokens use Wrangler's existing local configuration. Local backups depend on the OS encryption key. Keep your separate passphrase for portable backups private. Public builds do not embed shared registration credentials by default.

See [validation notes](TESTING.md) for the automated checks and the limits of testing. Live third-party integrations and deployment depend on your accounts and network. See [Russian documentation](README.md), [changelog](CHANGELOG.md), [security](SECURITY.md), and [roadmap](ROADMAP.md).

### Multiple VPN profiles
Use **Мои VPN → + Создать ещё VPN** to create another profile with separate Cloudflare authentication, browser data and configuration. Switching stops local proxies but does not delete remote deployments. Only one local connection can run at a time; Unified VPN can include multiple ready profiles. The old profile stays in its original directory. [Read the profile switching guide](https://nikitea.github.io/vpn-builder/en/profiles/).
