# Security Policy

## Reporting a vulnerability
Please do **not** open a public issue. Use GitHub's
[Private vulnerability reporting](https://github.com/NikiTea/vpn-builder/security/advisories/new)
for this repository.

## Verifying releases
The current release (v1.4.6) contains `SHA256SUMS.txt`, an SBOM (`sbom.cdx.json`) and GitHub build provenance attestations:

    gh attestation verify <file> --repo NikiTea/vpn-builder
    sha256sum -c SHA256SUMS.txt

Use the checksum list from the corresponding release. To verify only one downloaded file, compare its own SHA-256 to the matching line or use the [local browser verification page](https://nikitea.github.io/vpn-builder/en/verify/). A checksum alone does not authenticate the publisher; verify the provenance separately. Windows/macOS signing/notarization is not claimed.

Supported: latest published release only (v1.4.6 at this update).

The application requires your own Cloudflare and Gcore accounts and an authorized deployment. See [provider requirements and traffic coverage](README.en.md). Do not share subscription URLs, QR codes, API tokens, private keys or unredacted diagnostic logs in reports. System proxy is not a full-device tunnel or kill switch; optional TUN/firewall protection depends on routing, exclusions and OS support.
