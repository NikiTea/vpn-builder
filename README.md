# VPN Builder download site

The [Russian](https://nikitea.github.io/vpn-builder/) and [English](https://nikitea.github.io/vpn-builder/en/) pages are statically exported from this branch. The desktop app lives on [main](https://github.com/NikiTea/vpn-builder). GitHub Pages serves the contents of `out/` from the separate `gh-pages` branch.

## Local verification

Use Node.js 24 and Chrome. Set `CHROME_BIN` if the Chrome executable is outside the default path.

```sh
npm ci
npm run lint
npm run typecheck
npm run build
npm test
```

The browser tests run against a local copy and check links without downloading binaries. The site has no third-party analytics. Font files are bundled in the export.

The download dialog checks file size against the current release and then computes SHA-256 locally in 1 MiB chunks. It matches the digest against the complete release manifest, even when the file has been renamed. A match does not establish who signed a binary. The verifier sends no file contents, names, digests or results to a server. First-launch feedback is optional and opens a public GitHub discussion.

For a successful match test, set `PORTABLE_TEST_FILE` to an absolute path to the exact Windows Portable artifact from the release build before running `npm test`. The test reads the file without executing it. Both languages also run offline tests for incomplete files, same-size mismatches and cancellation.

The [verification page](https://nikitea.github.io/vpn-builder/en/verify/) includes a 24-second silent comparison of the Windows Portable build and a zero-filled file of the same size, captions, a text summary and commands for Windows, macOS and Linux. The video loads on demand. The current clip uses version 1.3.3. Previously shared 1.2.1 video URLs stay available.

## Updating a release

1. Run `node tools/release.mjs` to refresh the pinned release metadata from GitHub. Inspect the changed file names, sizes and checksums. Update the package mapping in `lib/product.ts` if needed.
2. The recording is pinned independently of the live verifier. When replacing it, update demoVersion, the transcript, the movie test, and the matching MP4, JPG and VTT files. Check the copy in both languages. Update the gallery if the desktop UI changes. The current landing screenshots show the 1.3.3 renderer with synthetic profile and subscription data, and the historical profile guide illustrates 1.2.2; these assets are version-labeled. The download and SHA-256 manifest is 1.4.6. Never publish real keys or subscription links.
3. Run `npm run build`, then `node tools/cards.mjs` to refresh the two social previews. Run the checks above and review the rendered pages before publishing. Include `.nojekyll` in the Pages branch.
4. Keep unversioned links to the rolling release page for visitors who have disabled JavaScript or want a newer version.

The feedback example includes a recognized campaign name only when the visitor opens the optional template. No identifiers, automatic reports, analytics requests or browser storage are used. Only public channel names in `components/LaunchReport.tsx` may be displayed. Never include a user identifier in a campaign link.
