import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { transformSync } = require('esbuild');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const errors = [];

function readText(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

function checkVersionSync() {
  const pkg = JSON.parse(readText('package.json'));
  const version = pkg.version;
  if (!version || typeof version !== 'string') {
    errors.push('package.json: missing valid "version" string');
    return;
  }

  // ROADMAP.md
  const roadmap = readText('ROADMAP.md');
  const roadmapMatch = roadmap.match(/^##\s+Implemented\s+\(up to v([0-9]+\.[0-9]+\.[0-9]+)\)/m);
  if (!roadmapMatch) {
    errors.push('ROADMAP.md: missing "## Implemented (up to vX.Y.Z)" heading');
  } else if (roadmapMatch[1] !== version) {
    errors.push(`ROADMAP.md version mismatch: expected v${version}, found v${roadmapMatch[1]}`);
  }

  // README.md
  const readme = readText('README.md');
  const readmeNewMatch = readme.match(/^##\s+Что нового в\s+([0-9]+\.[0-9]+\.[0-9]+)/m);
  if (!readmeNewMatch) {
    errors.push('README.md: missing "## Что нового в X.Y.Z" heading');
  } else if (readmeNewMatch[1] !== version) {
    errors.push(`README.md "Что нового" mismatch: expected ${version}, found ${readmeNewMatch[1]}`);
  }
  const readmeDlMatch = readme.match(/^##\s+Скачать версию\s+([0-9]+\.[0-9]+\.[0-9]+)/m);
  if (!readmeDlMatch) {
    errors.push('README.md: missing "## Скачать версию X.Y.Z" heading');
  } else if (readmeDlMatch[1] !== version) {
    errors.push(`README.md "Скачать версию" mismatch: expected ${version}, found ${readmeDlMatch[1]}`);
  }

  // README.en.md
  const readmeEn = readText('README.en.md');
  const readmeEnMatch = readmeEn.match(/^##\s+New in\s+\[?([0-9]+\.[0-9]+\.[0-9]+)\]?/m);
  if (!readmeEnMatch) {
    errors.push('README.en.md: missing "## New in X.Y.Z" heading');
  } else if (readmeEnMatch[1] !== version) {
    errors.push(`README.en.md "New in" mismatch: expected ${version}, found ${readmeEnMatch[1]}`);
  }

  // CHANGELOG.md
  const changelog = readText('CHANGELOG.md');
  const changelogMatch = changelog.match(/^##\s+\[([0-9]+\.[0-9]+\.[0-9]+)\]/m);
  if (!changelogMatch) {
    errors.push('CHANGELOG.md: missing "## [X.Y.Z]" heading');
  } else if (changelogMatch[1] !== version) {
    errors.push(`CHANGELOG.md latest entry mismatch: expected ${version}, found ${changelogMatch[1]}`);
  }

  return version;
}

function loadTsModuleForSync(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require(id) {
      if (id.startsWith('.')) {
        const base = path.resolve(path.dirname(fullPath), id);
        const candidate = fs.existsSync(`${base}.ts`) ? `${base}.ts` : base;
        if (fs.existsSync(candidate)) {
          return loadTsModuleForSync(path.relative(rootDir, candidate));
        }
      }
      return {};
    },
  });
  return mod.exports;
}

function checkI18nParity() {
  const relPath = 'src/renderer/src/lib/i18n.ts';
  const exported = loadTsModuleForSync(relPath);
  const dict = exported.I18N;
  if (!dict || typeof dict !== 'object' || !dict.ru || !dict.en) {
    errors.push(`${relPath}: missing exported I18N.ru or I18N.en`);
    return { ruCount: 0, enCount: 0 };
  }

  const ruKeys = Object.keys(dict.ru);
  const enKeys = Object.keys(dict.en);
  const ruSet = new Set(ruKeys);
  const enSet = new Set(enKeys);

  const missingInEn = ruKeys.filter((k) => !enSet.has(k));
  const missingInRu = enKeys.filter((k) => !ruSet.has(k));

  if (missingInEn.length > 0) {
    errors.push(`${relPath}: keys in I18N.ru missing from I18N.en: ${missingInEn.join(', ')}`);
  }
  if (missingInRu.length > 0) {
    errors.push(`${relPath}: keys in I18N.en missing from I18N.ru: ${missingInRu.join(', ')}`);
  }

  for (const locale of ['ru', 'en']) {
    for (const [k, v] of Object.entries(dict[locale])) {
      if (typeof v !== 'string' || v.trim().length === 0) {
        errors.push(`${relPath}: empty or non-string value at I18N.${locale}.${k}`);
      }
    }
  }

  return { ruCount: ruKeys.length, enCount: enKeys.length };
}

const version = checkVersionSync();
const { ruCount, enCount } = checkI18nParity();

if (errors.length > 0) {
  console.error('[check-sync] FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`[check-sync] OK: version=${version} synced (package.json, ROADMAP.md, README.md, README.en.md, CHANGELOG.md); i18n parity OK (ru=${ruCount}, en=${enCount}).`);
