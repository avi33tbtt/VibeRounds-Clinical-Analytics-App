'use strict';
// S34.30b: byte-identical copy of the Case app's data-quality.js into dq-copy/ with dq-copy/PROVENANCE.json (Case commit, sha256).
// Never edit anything under dq-copy/ here: change it in the Case repo and copy again. Pure file work: no network, no database, no patient data.
// PROTOTYPE. Synthetic data only. Not for clinical use.
//   node dq-copy-sync.js <case-clone>            copy and write the provenance
//   node dq-copy-sync.js --check <case-clone>    compare the copy and the provenance with the clone; exit 1 on any difference
//   copyFromCase(caseDir, { outDir, commit }) / checkCopy(caseDir, { outDir }) / verifyCopy({ outDir }) -> problems [text]
// verifyCopy needs no clone: it checks that the copied file still has the recorded checksum and that no copied file is unlisted.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const FORMAT = 'dq-copy-provenance/1';
const SOURCE = 'https://github.com/avi33tbtt/VibeRounds-Case-Based-Clinical-Analytics-App';
const OUT = path.join(__dirname, 'dq-copy');
const FILES = ['data-quality.js'];
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function copyFromCase(caseDir, { outDir = OUT, commit } = {}) {
  for (const f of FILES) if (!fs.existsSync(path.join(caseDir, f))) throw new Error(`not a Case clone: ${f} is missing`);
  const rev = commit || execFileSync('git', ['-C', caseDir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const list = FILES.map(f => {
    const bytes = fs.readFileSync(path.join(caseDir, f));
    fs.writeFileSync(path.join(outDir, f), bytes);
    return { upstream: f, local: `dq-copy/${f}`, sha256: sha(bytes) };
  });
  const note = 'Byte-identical copy, never edited here. A change is made in the Case repo and copied again (node dq-copy-sync.js <case clone>). Design: docs/DATA_QUALITY.md.';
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
  for (const e of fs.readdirSync(outDir)) {
    const rel = `${path.basename(outDir)}/${e}`;
    if (e !== 'PROVENANCE.json' && !listed.has(rel)) problems.push(`${rel}: copied but not listed`);
  }
  return problems;
}

function checkCopy(caseDir, { outDir = OUT } = {}) {
  const problems = verifyCopy({ outDir });
  const p = readProvenance(outDir);
  if (!p) return problems;
  const have = new Map(p.files.map(f => [f.upstream, f.sha256]));
  for (const f of FILES) {
    if (!fs.existsSync(path.join(caseDir, f))) { problems.push(`${f}: not in the Case clone`); continue; }
    if (!have.has(f)) problems.push(`${f}: in Case, not copied`);
    else if (have.get(f) !== sha(fs.readFileSync(path.join(caseDir, f)))) problems.push(`${f}: Case has changed; copy again`);
  }
  return problems;
}

module.exports = { copyFromCase, checkCopy, verifyCopy, FORMAT, OUT };

if (require.main === module) {
  const a = process.argv.slice(2), check = a.includes('--check'), dir = a.find(x => !x.startsWith('--'));
  if (!dir) { console.error('Usage: node dq-copy-sync.js [--check] <case-clone>'); process.exit(2); }
  try {
    if (check) { const pr = checkCopy(path.resolve(dir)); if (pr.length) { console.error(pr.join('\n')); process.exit(1); } console.log('dq-copy is current'); }
    else console.log(`dq-copy: ${copyFromCase(path.resolve(dir))} file copied`);
  } catch (e) { console.error(e.message); process.exit(2); }
}
