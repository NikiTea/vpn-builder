# Security Policy

## Reporting a vulnerability
Please do **not** open a public issue. Use GitHub's
[Private vulnerability reporting](https://github.com/NikiTea/vpn-builder/security/advisories/new)
for this repository.

## Verifying releases
Each release contains `SHA256SUMS.txt`, an SBOM (`sbom.cdx.json`) and GitHub build provenance attestations:

    gh attestation verify <file> --repo NikiTea/vpn-builder
    sha256sum -c SHA256SUMS.txt

Supported: latest release only.
