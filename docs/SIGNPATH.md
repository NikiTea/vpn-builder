# Code Signing with SignPath Foundation (Free for OSS)

VPN Builder supports automated Windows Authenticode code signing for GitHub Releases via [SignPath Foundation](https://signpath.org/) (free for open-source projects).

## Setup Steps

1. Apply for a free open-source code signing certificate at https://signpath.org/ (requires a public MIT/OSS GitHub repository, reproducible CI builds, and a signing policy).
2. In your SignPath organization, create:
   - A **Project** (e.g. `vpn-builder`) linked to `NikiTea/vpn-builder`.
   - A **Signing Policy** (e.g. `release-signing`) restricted to `refs/tags/v*` from GitHub Actions.
   - A CI user API token with permission to submit signing requests for that policy.
3. Add the following **GitHub Repository Secrets** (`Settings → Secrets and variables → Actions`):
   - `SIGNPATH_API_TOKEN` — SignPath CI user API token
   - `SIGNPATH_ORG_ID` — Organization UUID from SignPath
   - `SIGNPATH_PROJECT_SLUG` — Project slug (e.g. `vpn-builder`)
   - `SIGNPATH_SIGNING_POLICY_SLUG` — Signing policy slug (e.g. `release-signing`)

## How it works in CI

In `.github/workflows/build.yml`, the Windows job (`win-x64`) automatically submits `VPN-Builder-Setup-*.exe` and `VPN-Builder-Portable-*.exe` to SignPath on tagged releases (`v*`) whenever `SIGNPATH_API_TOKEN` is configured.
If the secret is not set, the signing step is skipped and builds continue unsigned as before.
SHA-256 checksums (`SHA256SUMS.txt`) and SLSA provenance attestations are generated **after** signing so they match the final signed binaries.
