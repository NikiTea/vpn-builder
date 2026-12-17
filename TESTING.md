# Validation report (1.2.0 candidate)

- 11/11 Node regression tests passed in the available sandbox using the globally installed TypeScript transpiler in place of `esbuild.transformSync`. The test file itself is configured to use the project's normal esbuild dependency. The test mocks simulate Electron and OS proxy commands; they do not prove that the real OS or keyring works.
- 14 TypeScript/TSX implementation files transpiled without syntax diagnostics using the globally installed TypeScript compiler. This is not a full semantic typecheck.
- All `.mjs` build scripts passed `node --check`.
- `npm ci --ignore-scripts` could not complete: DNS lookup for registry.npmjs.org failed (EAI_AGAIN). The sandbox's Node 22.16.0 also falls below the installed lockfile's Wrangler/Undici engine requirement (22.19+). CI was configured for Node 24.
- Full `npm run typecheck`, `npm run build`, renderer tests, downloads and installer packaging could not be verified in this environment. No live Cloudflare/Gcore deployment or real VPN session was attempted. Do not publish this candidate as a tested release until those checks pass.

## Manual validation before release

1. On a clean Windows/macOS/Linux test account, build with Node 24, run the automated checks, start the app, and verify secure state migration from a copy of the old configuration. Never use your only copy for testing.
2. Test registration with and without runtime bootstrap credentials; verify public build output does not contain any shared credentials.
3. Deploy to a dedicated test Cloudflare/Gcore project, interrupt the wizard between stages and verify the same resources are reused; test a Gcore update failure and retry.
4. Start the personal proxy and run the new HTTPS diagnostic. Terminate only the test sing-box process, verify reconnect, cancel during backoff, and verify normal OS-proxy restoration. Repeat with proxy retention enabled and disabled. This mode is not a firewall kill switch.
5. Export an encrypted backup, restore it with the same OS user, verify keys and subscription remain unchanged, and verify failure with an inaccessible keyring. Test LAN Telegram authentication and normal shutdown.
6. Check actual component asset names and SHA-256 metadata, verify sing-box config compatibility with v1.14.9 and run packaging for each target platform. Sign the installers with maintainer credentials before distribution if available.

## 1.2.1 validation

- 14/14 regression tests passed using the installed TypeScript compiler as a temporary replacement for the esbuild transpiler (outside the delivered project).
- 13 TS/TSX source files transpiled with no reported syntax diagnostics. Original CSS compared byte-for-byte.
- Full dependency install, typecheck, Electron UI, live OAuth, real VPN and packaged builds have not been verified.
- Desktop smoke test: back up userData; start original profile; create a second VPN; confirm keys and account differ; deploy both; switch back; check both subscription URLs remain valid; restart and verify active profile. Test switching during OAuth/deployment and with active system proxy.
