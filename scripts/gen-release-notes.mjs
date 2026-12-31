import fs from 'node:fs';
import path from 'node:path';

// Generates RELEASE_NOTES.md from the newest section of CHANGELOG.md so the
// GitHub release body and the changelog can never drift apart.
// Usage: node scripts/gen-release-notes.mjs [--check] [--out path]
//   --check  exits 1 if the generated notes differ from RELEASE_NOTES.md

const ROOT = process.cwd();
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md');
const OUT = path.join(ROOT, 'RELEASE_NOTES.md');
const args = process.argv.slice(2);
const checkMode = args.includes('--check');
const outIdx = args.indexOf('--out');
const outPath = outIdx !== -1 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : OUT;

const RELEASE_RE = /^## \[(\d+)\.\d+\.\d+\]/;

function extractSection(md) {
  const lines = md.split(/\r?\n/);
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (RELEASE_RE.test(lines[i])) starts.push(i);
  }
  if (starts.length === 0) throw new Error('No version sections found in CHANGELOG.md');
  const end = starts.length > 1 ? starts[1] : lines.length;
  const body = lines.slice(starts[0], end).join('\n').trim();
  // Strip the `## [x.y.z](...) — date` heading line; RELEASE_NOTES.md carries
  // its own heading style.
  return body.replace(/^## \[[^\]]+\].*\n/, '').trim();
}

function buildNotes(body) {
  // Convert GitHub-release links to plain text; the release body renders links
  // relative to the repo anyway.
  const text = body.replace(/\[(\d+)\.\d+\.\d+\]\(https:\/\/github\.com\/[^)]+\)/g, '$1');
  return text + '\n';
}

function main() {
  if (!fs.existsSync(CHANGELOG)) {
    console.error('CHANGELOG.md not found');
    process.exit(1);
  }
  const body = extractSection(fs.readFileSync(CHANGELOG, 'utf8'));
  const notes = buildNotes(body);
  if (checkMode) {
    const current = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : '';
    if (current.replace(/\r\n/g, '\n').trim() !== notes.trim()) {
      console.error('RELEASE_NOTES.md is out of date. Run: node scripts/gen-release-notes.mjs');
      process.exit(1);
    }
    console.log('RELEASE_NOTES.md is in sync with CHANGELOG.md');
    return;
  }
  fs.writeFileSync(outPath, notes, 'utf8');
  console.log(`Generated ${path.relative(ROOT, outPath)} from CHANGELOG.md`);
}

main();
