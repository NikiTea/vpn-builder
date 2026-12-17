# Security policy

Report suspected vulnerabilities privately through GitHub's repository security advisory interface (if enabled) or contact the maintainer privately. Do not post OAuth credentials, subscription URLs, UUIDs, passwords or backup files in public issues.

## Security boundaries

- The local system proxy does not tunnel all network traffic. Optional proxy retention is not a firewall kill switch. DNS, UDP and applications ignoring proxy settings can bypass it. The OS proxy is restored on normal exit and during crash recovery on the next launch.
- `safeStorage` protects the local configuration only when a secure backend is available. It does not protect against malware running as the same OS user. Wrangler OAuth remains in Wrangler's TOML; sing-box needs a plaintext runtime config. Do not share the application data directory.
- Encrypted backups use the same OS-user encryption context; they do not contain OAuth and are not generally portable to another device.
- Shared bootstrap credentials must never be embedded in public builds. Use a short-lived/revocable credential issued by an external service if one is available. Runtime environment variables are not a secure long-term credential vault.
- The SHA-256 checks rely on GitHub release metadata or a manually supplied trusted digest; this is not an independent digital signature or protection against compromised publishers. Locally cached checksums are not a trust root.
- All external integrations and installers need real-platform validation. No guarantee of unrestricted free service, anonymous traffic or production security is made.
