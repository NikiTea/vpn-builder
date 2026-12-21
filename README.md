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

## Updating a release

1. Run `node tools/release.mjs` to refresh the pinned release metadata from GitHub. Inspect the changed file names, sizes and checksums. Update the package mapping in `lib/product.ts` if needed.
2. Check the copy in both languages. Update the gallery if the desktop UI changes. The current screenshots show the 1.2.1 renderer with synthetic profile and subscription data. Never publish real keys or subscription links.
3. Run `npm run build`, then `node tools/cards.mjs` to refresh the two social previews. Run the checks above and review the rendered pages before publishing. Include `.nojekyll` in the Pages branch.
4. Keep unversioned links to the rolling release page for visitors who have disabled JavaScript or want a newer version.
