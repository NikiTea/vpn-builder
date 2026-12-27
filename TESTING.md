# Validation report

## 1.4.3 release verification (2026-12-27 UTC)

- At [v1.4.3](https://github.com/NikiTea/vpn-builder/tree/v1.4.3) (commit `09db38754c6277d9505ac634a88271a4cd730e49`), [CI](https://github.com/NikiTea/vpn-builder/actions/runs/52129298947) reported success for dependency installation, typecheck, unit tests and build on Windows, macOS and Linux. The CI job did not include the browser UI test.
- [Build Desktop Apps](https://github.com/NikiTea/vpn-builder/actions/runs/52129306463) succeeded for Windows x64, macOS x64 and ARM64, and Linux x64 and ARM64; the release job verified all platform artifacts, generated checksums, attested provenance and published the release. The published asset list contains all fifteen packages plus SHA256SUMS.txt and SBOM.
- [Security](https://github.com/NikiTea/vpn-builder/actions/runs/52129298882) reported successful dependency audit at its configured critical threshold, CodeQL and gitleaks. That is not proof of no vulnerabilities.
- These are recorded GitHub Actions results, not a local rerun, installer launch, live account authorization, live deployment, tunnel or real-device test. Service probe results concern network reachability at the instant of the test; no performance or service availability guarantee is established.

### Documentation synchronization check (2026-12-27 UTC)

Separate from the published release CI, a local Linux cloud checkout of main (`e54466b57cf5dede97cbab580507d01e6d601120`) installed 469 dependencies with `npm ci --ignore-scripts`, generated the bootstrap config without shared credentials, and passed `npm run typecheck` and `npm run build`. The local `npm test` run reported 128 passed and 27 failed out of 155: 20 failures associated with sandbox `os.networkInterfaces` returning `uv_interface_addresses EPERM` (also reproduced independently), and 7 requiring the Windows sing-box executable, unavailable/incompatible in this environment. The targeted run `node --test tests/service-diagnostics.test.cjs tests/node-health.test.cjs` passed all 11 tests. The UI test first could not run because the Chromium wrapper's backing executable (`/usr/lib/chromium/chromium`) was missing. A retry using a separately installed test-only Chromium 158 timed out at the 390 px renderer case with sandbox network and GPU warnings; no UI pass is claimed. These are local environment limitations, not a new successful full test suite. No package runtime or external provider deployment was exercised. The documentation and Scoop metadata changes did not modify the application, tag or published files.

- Downloaded the actual 1.4.3 Portable EXE (153,011,164 bytes) once for verification. The computed SHA-256 `72add239899cea0c8913137940dbc93b5c368d89cfef271c08e2c2ac595243e0` matches the release SHA256SUMS.txt and GitHub asset digest. The revised 64-bit Scoop manifest passes the official Scoop JSON schema; installation and execution were not tested. Both README download tables match the fifteen published package names (the checksum list uses a space in the Windows ZIP name while GitHub uses a dot).


## 1.3.3 checks on Windows (2026-12-26 UTC)

- At [v1.3.3](https://github.com/NikiTea/vpn-builder/tree/v1.3.3), `npm run build`, `npm run typecheck`, `npm test` (112 passed) and `npm run test:ui` passed. The configuration tests used the project’s pinned sing-box v1.14.9. The UI test used local sample data in Chrome at 390, 780 and 1280 pixels.
- The Windows Portable file inside the [Actions build](https://github.com/NikiTea/vpn-builder/actions/runs/51776144600) matched the published size and SHA-256. The Scoop manifest passed JSON schema validation. The Windows Portable program and the other release packages were not launched. No live provider accounts or external tunnel were used.
- English is selectable, but the setup screens and dashboard still display Russian labels in the test renderer. The English setup guide explains the key controls.

## 1.2.2 checks on Windows (2026-12-21 UTC)

- On [the published tag](https://github.com/NikiTea/vpn-builder/tree/v1.2.2), `npm run typecheck`, `npm run build`, all 36 tests in `npm test` and `npm run test:ui` passed. Chrome checked the dashboard, diagnostics and profile state changes with mock APIs at widths of 390, 780 and 1280 pixels.
- The [release workflow](https://github.com/NikiTea/vpn-builder/actions/runs/50899611426) succeeded. The distribution links and the Scoop Portable entry were checked against GitHub release metadata.
- These checks did not install the packaged applications or use live Cloudflare or Gcore accounts. Simulated response times in screenshots are examples. They do not measure service performance.

## Historical validation of the 1.2.0 candidate

- 11/11 Node regression tests passed in the available sandbox using the globally installed TypeScript transpiler in place of `esbuild.transformSync`. The test file itself is configured to use the project's normal esbuild dependency. The test mocks simulate Electron and OS proxy commands; they do not prove that the real OS or keyring works.
- 14 TypeScript/TSX implementation files transpiled without syntax diagnostics using the globally installed TypeScript compiler. This is not a full semantic typecheck.
- All `.mjs` build scripts passed `node --check`.
- `npm ci --ignore-scripts` could not complete: DNS lookup for registry.npmjs.org failed (EAI_AGAIN). The sandbox's Node 22.16.0 also falls below the installed lockfile's Wrangler/Undici engine requirement (22.19+). CI was configured for Node 24.
- Full `npm run typecheck`, `npm run build`, renderer tests, downloads and installer packaging could not be verified in this environment. No live Cloudflare/Gcore deployment or real VPN session was attempted. Do not publish this candidate as a tested release until those checks pass.

## Manual validation before release

1. On a clean Windows/macOS/Linux test account, build with Node 24, run the automated checks, start the app, and verify secure state migration from a copy of the old configuration. Never use your only copy for testing.
2. Test registration with and without runtime bootstrap credentials; verify public build output does not contain any shared credentials.
3. Only where permitted under both providers’ agreements and after required permissions are obtained, deploy to a dedicated test Cloudflare/Gcore project, interrupt the wizard between stages and verify the same resources are reused; test a Gcore update failure and retry.
4. Start the personal proxy and run the new HTTPS diagnostic. Terminate only the test sing-box process, verify reconnect, cancel during backoff, and verify normal OS-proxy restoration. Repeat with proxy retention enabled and disabled. This mode is not a firewall kill switch.
5. Check service-aware node selection with controlled probe failures; verify manual priority and switching for new connections without restarting sing-box (existing connections may fail). Exercise each diagnostic stage; test renewable subscription validation, republishing and compatible-client update behavior, and individual-site rules/active connection inspection. Use isolated mocks first; real accounts and provider permission are required for live integration testing.
6. Export an encrypted backup, restore it with the same OS user, verify keys and subscription remain unchanged, and verify failure with an inaccessible keyring. Test LAN Telegram authentication and normal shutdown.
7. Check actual component asset names and SHA-256 metadata, verify sing-box config compatibility with v1.14.9 and run packaging for each target platform. Sign the installers with maintainer credentials before distribution if available.

## 1.2.1 validation on Windows (2026-12-21)

- Used the 1.2.1 sources with documentation updates, Node.js 24.19.0 and the lockfile. Installed dependencies with `npm ci --ignore-scripts`. Running `node scripts/gen-bootstrap.mjs` is necessary before type checking a fresh checkout.
- `npm run typecheck`, `npm run build`, all 14 tests in `npm test` and the Chrome renderer test in `npm run test:ui` passed. The renderer test uses a mock desktop API.
- Verified the digest of the Windows archive from [the release workflow](https://github.com/NikiTea/vpn-builder/actions/runs/50052187650). The setup executable, portable executable and ZIP inside it match the sizes and SHA-256 digests in the 1.2.1 release metadata. The standalone Scoop manifest passes the Scoop JSON schema and references that portable executable and hash.
- No local Scoop install, packaged app execution, code signing verification, live cloud authorization or network tunnel test was performed during these checks. Matching digests do not independently authenticate the publisher.

## Earlier 1.2.1 validation

- 14/14 regression tests passed using the installed TypeScript compiler as a temporary replacement for the esbuild transpiler (outside the delivered project).
- 13 TS/TSX source files transpiled with no reported syntax diagnostics. Original CSS compared byte-for-byte.
- Full dependency install, typecheck, Electron UI, live OAuth, real VPN and packaged builds have not been verified.
- Desktop smoke test: back up userData; start original profile; create a second VPN; confirm keys and account differ; deploy both; switch back; check both subscription URLs remain valid; restart and verify active profile. Test switching during OAuth/deployment and with active system proxy.
