'use strict';
// S7.09b2: byte-identical copy of what the analytics-spec reader needs, from a Marketplace clone, into market-copy/ with market-copy/PROVENANCE.json.
// Never edit anything under market-copy/ here: change it in the Marketplace and copy again. Pure file work: no network, no database, no patient data.
// PROTOTYPE. Synthetic data only. Not for clinical use. Elements and specs are draft and synthetic; their codes are demo codes (S0.10).
//   node market-copy-sync.js <marketplace-clone>            copy and write the provenance
//   node market-copy-sync.js --check <marketplace-clone>    compare the copy and the provenance with the clone; exit 1 on any difference
//   copyFromMarket(marketDir, { outDir, commit }) / checkCopy(marketDir, { outDir }) / verifyCopy({ outDir }) -> problems [text]
// verifyCopy needs no clone: it only checks that every copied file still has the recorded checksum and that no copied file is unlisted.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const FORMAT = 'market-copy-provenance/1';
const SOURCE = 'https://github.com/avi33tbtt/Vibe-Rounds---Marketplace';
const OUT = path.join(__dirname, 'market-copy');
const SCRIPTS = ['analytics-spec-reader.js', 'analytics-spec-schema.js', 'resolve-inbound.js', 'graph-queries.js', 'package-v2-schema.js'].map(f => `scripts/${f}`);
const TREES = ['encyclopedia/encyclopedia-element', 'encyclopedia/analytics-spec', 'shared'];
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const walk = (dir, rel) => fs.existsSync(path.join(dir, rel)) ? fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
  .flatMap(e => e.isDirectory() ? walk(dir, `${rel}/${e.name}`) : e.name.endsWith('.json') ? [`${rel}/${e.name}`] : []) : [];
const upstreamFiles = marketDir => [...SCRIPTS, ...TREES.flatMap(t => walk(marketDir, t))];

function copyFromMarket(marketDir, { outDir = OUT, commit } = {}) {
  const files = upstreamFiles(marketDir);
  for (const s of SCRIPTS) if (!fs.existsSync(path.join(marketDir, s))) throw new Error(`not a Marketplace clone: ${s} is missing`);
  if (!files.some(f => f.startsWith('encyclopedia/analytics-spec/'))) throw new Error('not a Marketplace clone: no analytics spec found');
  const rev = commit || execFileSync('git', ['-C', marketDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  fs.rmSync(outDir, { recursive: true, force: true });
  const list = files.map(f => {
    const bytes = fs.readFileSync(path.join(marketDir, f));
    fs.mkdirSync(path.dirname(path.join(outDir, f)), { recursive: true });
    fs.writeFileSync(path.join(outDir, f), bytes);
    return { upstream: f, local: `market-copy/${f}`, sha256: sha(bytes) };
  });
  const note = 'Byte-identical copies, never edited here. A change is made in the Marketplace and copied again (node market-copy-sync.js <clone>). Draft and synthetic content; codes are demo codes, not checked against a release (S0.10).';
  fs.writeFileSync(path.join(outDir, 'PROVENANCE.json'), JSON.stringify({ format: FORMAT, note, source: SOURCE, commit: rev, files: list }, null, 2) + '\n');
  return list.length;
}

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

function checkCopy(marketDir, { outDir = OUT } = {}) {
  const problems = verifyCopy({ outDir });
  const p = readProvenance(outDir);
  if (!p) return problems;
  const want = new Map(upstreamFiles(marketDir).map(f => [f, sha(fs.readFileSync(path.join(marketDir, f)))]));
  const have = new Map(p.files.map(f => [f.upstream, f.sha256]));
  for (const [f, h] of want) { if (!have.has(f)) problems.push(`${f}: in the Marketplace, not copied`); else if (have.get(f) !== h) problems.push(`${f}: the Marketplace has changed; copy again`); }
  for (const f of have.keys()) if (!want.has(f)) problems.push(`${f}: copied but no longer in the Marketplace`);
  return problems;
}

module.exports = { copyFromMarket, checkCopy, verifyCopy, FORMAT, OUT };

if (require.main === module) {
  const a = process.argv.slice(2), check = a.includes('--check'), dir = a.find(x => !x.startsWith('--'));
  if (!dir) { console.error('Usage: node market-copy-sync.js [--check] <marketplace-clone>'); process.exit(2); }
  try {
    if (check) { const pr = checkCopy(path.resolve(dir)); if (pr.length) { console.error(pr.join('\n')); process.exit(1); } console.log('market-copy is current'); }
    else console.log(`market-copy: ${copyFromMarket(path.resolve(dir))} files copied`);
  } catch (e) { console.error(e.message); process.exit(2); }
}
