'use strict';
// market-copy/ holds this app's own copy of the analytics-spec reader and its content. It first came from the Marketplace, which no longer
// keeps the source files (2026-12-22), so the copy is now maintained here. PROVENANCE.json records each file's checksum.
// PROTOTYPE. Synthetic data only. Not for clinical use. Elements and specs are draft and synthetic; their codes are demo codes (S0.10).
//   node market-copy-sync.js --check    every file matches its recorded checksum and none is unlisted; exit 1 if not
//   verifyCopy({ outDir }) -> problems [text]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMAT = 'market-copy-provenance/1';
const OUT = path.join(__dirname, 'market-copy');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function readProvenance(outDir) {
  try { const p = JSON.parse(fs.readFileSync(path.join(outDir, 'PROVENANCE.json'), 'utf8')); return p && p.format === FORMAT && Array.isArray(p.files) ? p : null; } catch { return null; }
}

function verifyCopy({ outDir = OUT } = {}) {
  const p = readProvenance(outDir);
  if (!p) return ['PROVENANCE.json is missing or not understood'];
  const problems = [];
  const listed = new Set(p.files.map(f => f.local));
  for (const f of p.files) {
    const file = path.join(path.dirname(outDir), f.local);
    if (!fs.existsSync(file)) { problems.push(`${f.local}: file is missing`); continue; }
    if (sha(fs.readFileSync(file)) !== f.sha256) problems.push(`${f.local}: changed here (not the recorded copy)`);
  }
  for (const rel of [...walkAll(outDir, path.dirname(outDir))]) if (rel !== 'market-copy/PROVENANCE.json' && !listed.has(rel)) problems.push(`${rel}: copied but not listed`);
  return problems;
}
function* walkAll(dir, base) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walkAll(full, base); else yield path.relative(base, full).split(path.sep).join('/');
  }
}

module.exports = { verifyCopy, FORMAT, OUT };

if (require.main === module) {
  if (process.argv.slice(2).join(' ') !== '--check') { console.error('Usage: node market-copy-sync.js --check'); process.exit(2); }
  const problems = verifyCopy();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log('market-copy matches its record');
}
