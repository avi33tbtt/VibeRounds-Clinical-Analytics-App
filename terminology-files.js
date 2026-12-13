'use strict';
// P2d: real terminology files, loaded safely. PROTOTYPE. Not for clinical use. No terminology file is bundled in the repo.
//   Folder    VR_TERMINOLOGY_DIR (default ./terminology-files). Every server path used by a loader must resolve to a file inside it.
//   Routes    GET  /api/terminology/files            files in the folder with a detected type (the person confirms it)
//             POST /api/terminology/upload?name=     raw file as a stream into the folder (TERMINOLOGY_MAX_BYTES, default 2gb)
//             POST /api/terminology/load             { file, type, sys, replace, release, licence } -> job id (one load at a time)
//             GET  /api/terminology/jobs/:id         progress; POST /api/terminology/cancel { id }
//             GET  /api/terminology/loads            history (table terminology_loads)
//   Zip       a release .zip is read with the system `unzip -p` (no new dependency; decision logged in docs/tracker/LOG.md).
//   Gz        .gz is read with a zlib stream.
// Self-test (no database, no network):  node terminology-files.js --selftest

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const readline = require('readline');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');

const FIXED_MESSAGE = 'That file is not in the terminology folder.';   // one message for missing, outside, link and not-a-file: never reveals what exists elsewhere
const NAME_OK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const EXT_OK = /\.(txt|csv|tsv|rrf|gz|zip)$/i;
const httpError = (status, message) => Object.assign(new Error(message), { status });

const terminologyDir = (env = process.env) => path.resolve(env.VR_TERMINOLOGY_DIR || path.join(__dirname, 'terminology-files'));
const maxUploadBytes = (env = process.env) => { const n = Number(env.TERMINOLOGY_MAX_BYTES); return Number.isFinite(n) && n > 0 ? n : 2 * 1024 * 1024 * 1024; };

// ---- path restriction -------------------------------------------------------------------------------------------
// Returns the real absolute path of a regular file inside the terminology folder, or throws the one fixed message.
function resolveInside(p, env = process.env) {
  const fail = () => httpError(400, FIXED_MESSAGE);
  if (typeof p !== 'string' || !p || p.includes('\0')) throw fail();
  let root, real;
  try { root = fs.realpathSync(terminologyDir(env)); } catch (e) { throw fail(); }
  try {
    real = fs.realpathSync(path.resolve(root, p));          // follows links: a link that points outside ends up outside
    const st = fs.statSync(real);
    if (!st.isFile()) throw fail();
  } catch (e) { throw fail(); }
  const rel = path.relative(root, real);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw fail();
  return real;
}

// ---- type detection ---------------------------------------------------------------------------------------------
// Types the loader knows. kind hier = snomed_isa / snomed_concept (loadHierarchy); dict = code_dict (loadCodeDict).
const TYPES = {
  'snomed-relationships': { label: 'SNOMED CT relationships (RF2)', kind: 'hier', format: 'rf2-relationships', sys: 'snomed' },
  'snomed-descriptions': { label: 'SNOMED CT names (RF2 descriptions)', kind: 'hier', format: 'rf2-descriptions', sys: 'snomed' },
  loinc: { label: 'LOINC table (Loinc.csv)', kind: 'dict', format: 'loinc-csv', sys: 'loinc' },
  'rxnorm-names': { label: 'RxNorm names (RXNCONSO.RRF)', kind: 'dict', format: 'rxnorm-rrf', sys: 'rxnorm' },
  'rxnorm-links': { label: 'RxNorm links (RXNREL.RRF)', kind: 'dict', format: 'rxnorm-rel', sys: 'rxnorm' },
  'icd10cm-order': { label: 'ICD-10-CM order file', kind: 'dict', format: 'icd10cm-order', sys: 'icd10' },
  csv: { label: 'Generic CSV (code,name[,parent])', kind: 'dict', format: 'csv', sys: null }   // sys chosen by the person; snomed means child,parent links
};
const CSV_SYSTEMS = ['snomed', 'icd10', 'loinc', 'rxnorm', 'cvx', 'other'];

function detectType(name, firstLine = '') {
  const n = String(name).replace(/\.(gz)$/i, '');
  if (/^sct2_Relationship_Snapshot.*\.txt$/i.test(n)) return 'snomed-relationships';
  if (/^sct2_Description_Snapshot-en.*\.txt$/i.test(n)) return 'snomed-descriptions';
  if (/^loinc\.csv$/i.test(n)) return 'loinc';
  if (/^RXNCONSO\.RRF$/i.test(n)) return 'rxnorm-names';
  if (/^RXNREL\.RRF$/i.test(n)) return 'rxnorm-links';
  if (/^icd10cm_order_.*\.txt$/i.test(n)) return 'icd10cm-order';
  if (/\.csv$/i.test(n)) return /LOINC_NUM/i.test(firstLine) ? 'loinc' : 'csv';
  return null;
}
// For a release .zip: pick the member for each type we can load (never extracts anything).
const ZIP_PICK = [
  [/(^|\/)sct2_Relationship_Snapshot[^/]*\.txt$/i, 'snomed-relationships'],
  [/(^|\/)sct2_Description_Snapshot-en[^/]*\.txt$/i, 'snomed-descriptions'],
  [/(^|\/)Loinc\.csv$/i, 'loinc'],
  [/(^|\/)RXNCONSO\.RRF$/i, 'rxnorm-names'],
  [/(^|\/)RXNREL\.RRF$/i, 'rxnorm-links'],
  [/(^|\/)icd10cm_order_[^/]*\.txt$/i, 'icd10cm-order']
];
function zipMembers(members) { const out = []; for (const m of members) for (const [re, type] of ZIP_PICK) if (re.test(m)) out.push({ member: m, type }); return out; }

// ---- reading lines (plain, gz, zip member) ----------------------------------------------------------------------
function runUnzip(args, { signal, timeoutMs } = {}) {
  const p = spawn('unzip', args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false, signal });
  let err = ''; p.stderr.on('data', d => { if (err.length < 2000) err += d; });
  const done = new Promise((resolve, reject) => {
    p.on('error', e => reject(e.code === 'ENOENT' ? httpError(501, 'This server has no "unzip" program. Unzip the release on the server into the terminology folder and load the extracted file.') : e));
    p.on('close', code => code === 0 ? resolve() : reject(httpError(400, 'The zip file could not be read' + (err ? ': ' + err.trim().split('\n')[0] : '.'))));
  });
  if (timeoutMs) setTimeout(() => p.kill(), timeoutMs).unref();
  return { p, done };
}
async function listZip(file) {
  const { p, done } = runUnzip(['-Z1', '--', file], { timeoutMs: 30000 });
  let out = ''; p.stdout.on('data', d => { if (out.length < 5e6) out += d; });
  await done; return out.split(/\r?\n/).filter(Boolean);
}
// Async iterable of lines. src: absolute path inside the folder, member (zip only), signal (AbortSignal).
async function* linesFromFile(file, { member, signal } = {}) {
  let input, zipDone = null;
  if (/\.zip$/i.test(file)) {
    if (!member) throw httpError(400, 'Choose which file inside the zip to load.');
    if (!(await listZip(file)).includes(member)) throw httpError(400, 'That file is not inside the zip.');   // member name must come from the zip's own listing
    const u = runUnzip(['-p', '--', file, member], { signal }); input = u.p.stdout; zipDone = u.done; zipDone.catch(() => {});
  } else if (/\.gz$/i.test(file)) input = fs.createReadStream(file).pipe(zlib.createGunzip());
  else input = fs.createReadStream(file);
  input.setEncoding('utf8');
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let first = true;
  try {
    for await (let l of rl) {
      if (signal && signal.aborted) throw Object.assign(httpError(499, 'Load cancelled.'), { cancelled: true });
      if (first) { first = false; l = l.replace(/^\uFEFF/, ''); }
      yield l;
    }
    if (zipDone) await zipDone;
  } finally { rl.close(); if (input.destroy) input.destroy(); }
}
async function firstLine(file) {
  try { for await (const l of linesFromFile(file)) return l.slice(0, 2000); } catch (e) { /* binary or unreadable: no hint */ }
  return '';
}
function sha256File(file, { signal, onBytes } = {}) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256'), s = fs.createReadStream(file);
    s.on('data', d => { h.update(d); if (onBytes) onBytes(d.length); if (signal && signal.aborted) s.destroy(Object.assign(httpError(499, 'Load cancelled.'), { cancelled: true })); });
    s.on('error', reject); s.on('end', () => resolve(h.digest('hex')));
  });
}

// ---- folder listing ---------------------------------------------------------------------------------------------
async function listFiles(env = process.env) {
  const dir = terminologyDir(env);
  let names; try { names = fs.readdirSync(dir); } catch (e) { return { dir: path.basename(dir), exists: false, files: [] }; }
  const files = [];
  for (const name of names.sort()) {
    if (name.startsWith('.') || /\.part$/i.test(name)) continue;
    let real; try { real = resolveInside(name, env); } catch (e) { continue; }   // links that leave the folder are not listed
    const st = fs.statSync(real), row = { name, size: st.size, modified: st.mtime.toISOString(), type: null, typeLabel: null, members: null };
    if (/\.zip$/i.test(name)) { try { row.members = zipMembers(await listZip(real)).map(m => ({ member: m.member, type: m.type, typeLabel: TYPES[m.type].label })); } catch (e) { row.zipError = e.message; } }
    else { row.type = detectType(name, /\.csv(\.gz)?$/i.test(name) ? await firstLine(real) : ''); row.typeLabel = row.type ? TYPES[row.type].label : null; }
    files.push(row);
  }
  return { dir: path.basename(dir), exists: true, files, maxUploadBytes: maxUploadBytes(env) };
}

// ---- upload -----------------------------------------------------------------------------------------------------
async function receiveUpload(req, { name, overwrite, env = process.env }) {
  if (!NAME_OK.test(String(name || '')) || String(name).includes('..') || !EXT_OK.test(name)) throw httpError(400, 'File name not allowed. Use letters, digits, dot, dash or underscore, ending in .txt .csv .tsv .rrf .gz or .zip.');
  const dir = terminologyDir(env); fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, name), part = target + '.part', limit = maxUploadBytes(env);
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) throw httpError(413, `File is larger than the limit of ${limit} bytes (TERMINOLOGY_MAX_BYTES).`);
  if (fs.existsSync(target) && !overwrite) throw httpError(409, 'A file with this name already exists. Tick "replace the file" to overwrite it.');
  if (fs.existsSync(part)) throw httpError(409, 'An upload of this name is already running.');
  let n = 0;
  const count = new Transform({ transform(chunk, enc, cb) { n += chunk.length; cb(n > limit ? httpError(413, `File is larger than the limit of ${limit} bytes (TERMINOLOGY_MAX_BYTES).`) : null, chunk); } });
  try { await pipeline(req, count, fs.createWriteStream(part, { flags: 'wx' })); }
  catch (e) { try { fs.unlinkSync(part); } catch (x) { /* already gone */ } throw e.status ? e : httpError(400, 'Upload interrupted.'); }
  if (!n) { try { fs.unlinkSync(part); } catch (x) { /* ignore */ } throw httpError(400, 'The upload was empty.'); }
  fs.renameSync(part, target);
  return { name, size: n };
}

// ---- sanity checks after a load (plain results) -------------------------------------------------------------------
async function sanityChecks(pool, type, sys) {
  const out = [], q = async (sql, p) => (await pool.query(sql, p)).rows;
  const names = async s => s === 'snomed' ? Number((await q('SELECT count(*) AS n FROM snomed_concept'))[0].n) : Number((await q('SELECT count(*) AS n FROM code_dict WHERE sys = $1', [s]))[0].n);
  const links = async s => s === 'snomed' ? Number((await q('SELECT count(*) AS n FROM snomed_isa'))[0].n) : Number((await q('SELECT count(*) AS n FROM code_dict_isa WHERE sys = $1', [s]))[0].n);
  const nn = await names(sys), ll = await links(sys), label = { snomed: 'SNOMED', icd10: 'ICD-10', loinc: 'LOINC', rxnorm: 'RxNorm', cvx: 'CVX', other: 'Other' }[sys] || sys;
  out.push(`${label}: ${nn} names, ${ll} links in the database.`);
  if (nn > 0 && ll === 0 && sys !== 'loinc') out.push(`${label}: names loaded but no hierarchy loaded.`);
  try {
    if (sys === 'snomed') { const r = await q(`SELECT count(*) AS n FROM snomed_isa WHERE child_code = '44054006'`); out.push(Number(r[0].n) ? `SNOMED: 44054006 (type 2 diabetes) has ${r[0].n} parent(s).` : 'SNOMED: 44054006 (type 2 diabetes) was not found in the links.'); }
    if (sys === 'icd10') { const r = await q(`SELECT parent_code FROM code_dict_isa WHERE sys = 'icd10' AND child_code = 'E11.9'`); out.push(r.length ? `ICD-10: E11.9 sits under ${r.map(x => x.parent_code).join(', ')}.` : 'ICD-10: E11.9 has no parent here (not loaded, or this file has no such code).'); }
    if (sys === 'rxnorm') {
      const m = await q(`SELECT code FROM code_dict WHERE sys = 'rxnorm' AND lower(display) = 'metformin' ORDER BY rank LIMIT 1`);
      if (!m.length) out.push('RxNorm: no concept named metformin was found.');
      else { const r = await q(`WITH RECURSIVE d(code, depth) AS (SELECT child_code, 1 FROM code_dict_isa WHERE sys = 'rxnorm' AND parent_code = $1 UNION SELECT i.child_code, d.depth + 1 FROM code_dict_isa i JOIN d ON i.parent_code = d.code WHERE i.sys = 'rxnorm' AND d.depth < 4) SELECT count(*) AS n FROM d`, [m[0].code]); out.push(Number(r[0].n) ? `RxNorm: metformin has ${r[0].n} drug concepts below it.` : 'RxNorm: metformin has nothing below it (load the links file, RXNREL.RRF, after the names).'); }
    }
  } catch (e) { out.push('A quick check could not run: ' + e.message); }
  return out;
}

// ---- jobs and routes --------------------------------------------------------------------------------------------
function makeJobs() {
  const jobs = new Map(); let running = null;
  return {
    get: id => jobs.get(id),
    running: () => running,
    start(meta, work) {
      if (running) throw httpError(409, 'Another terminology load is still running. Wait for it or cancel it.');
      const id = crypto.randomBytes(8).toString('hex'), ac = new AbortController();
      const job = { id, ...meta, status: 'running', phase: 'starting', lines: 0, names: 0, links: 0, skipped: 0, bytes: 0, startedAt: Date.now(), elapsedMs: 0, error: null, checks: null, signal: ac.signal, cancel: () => ac.abort() };
      jobs.set(id, job); running = job;
      const tick = setInterval(() => { job.elapsedMs = Date.now() - job.startedAt; }, 500); tick.unref();
      Promise.resolve().then(() => work(job)).then(() => { job.status = 'done'; }, e => { job.status = job.signal.aborted || e.cancelled ? 'cancelled' : 'failed'; job.error = job.status === 'cancelled' ? 'Cancelled. Nothing was changed.' : e.message; })
        .finally(() => { clearInterval(tick); job.elapsedMs = Date.now() - job.startedAt; job.phase = job.status; running = null; while (jobs.size > 20) jobs.delete(jobs.keys().next().value); });
      return job;
    }
  };
}
const publicJob = j => j && ({ id: j.id, file: j.file, member: j.member || null, type: j.type, sys: j.sys, status: j.status, phase: j.phase, lines: j.lines, names: j.names, links: j.links, skipped: j.skipped, bytes: j.bytes, size: j.size, elapsedMs: j.elapsedMs, error: j.error, checks: j.checks });

function register(app, pool, { loaders, env = process.env } = {}) {
  const jobs = makeJobs();
  let ready = null;
  const ensure = () => ready || (ready = pool.query(`CREATE TABLE IF NOT EXISTS terminology_loads (
      id SERIAL PRIMARY KEY, sys TEXT, type TEXT, file_name TEXT, member TEXT, size_bytes BIGINT, sha256 TEXT, names INT, links INT, skipped INT,
      loaded_at TIMESTAMPTZ DEFAULT NOW(), loaded_by TEXT, release_label TEXT, licence_note TEXT)`).catch(e => { ready = null; throw e; }));
  const wrap = fn => async (req, res) => {
    try { await ensure(); res.json({ success: true, ...(await fn(req)) }); }
    catch (err) { if (!err.status) console.error('Terminology files:', err); res.status(err.status || 500).json({ success: false, error: err.message }); }
  };
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]/g, ' ').slice(0, n);

  app.get('/api/terminology/files', wrap(async () => ({ ...(await listFiles(env)), types: Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, { label: v.label, sys: v.sys }])), csvSystems: CSV_SYSTEMS, zipTool: 'unzip' })));
  app.get('/api/terminology/loads', wrap(async () => ({ loads: (await pool.query(`SELECT id, sys, type, file_name, member, size_bytes, sha256, names, links, skipped, loaded_at, loaded_by, release_label, licence_note FROM terminology_loads ORDER BY id DESC LIMIT 50`)).rows })));
  app.get('/api/terminology/jobs/:id', wrap(async req => { const j = jobs.get(String(req.params.id)); if (!j) throw httpError(404, 'No such load job (the server may have restarted).'); return { job: publicJob(j) }; }));

  app.post('/api/terminology/upload', async (req, res) => {
    try {
      if (req.query.check) return res.json({ success: true, check: true });      // lets the browser ask for the import password before it sends a big file
      const r = await receiveUpload(req, { name: req.query.name, overwrite: req.query.overwrite === '1', env });
      req.auditDetails = { file: clip(r.name, 120), size: r.size };
      res.json({ success: true, ...r });
    } catch (err) { if (!res.headersSent) res.status(err.status || 500).json({ success: false, error: err.message }); }
  });

  app.post('/api/terminology/load', wrap(async req => {
    const b = req.body || {}, type = String(b.type || ''), T = TYPES[type];
    if (!T) throw httpError(400, 'Choose the type of file.');
    let sys = T.sys; if (type === 'csv') { sys = String(b.sys || ''); if (!CSV_SYSTEMS.includes(sys)) throw httpError(400, 'Choose the code system for a CSV file.'); }
    const file = resolveInside(String(b.file || ''), env), member = b.member ? String(b.member) : null;
    if (/\.zip$/i.test(file) && !member) throw httpError(400, 'Choose which file inside the zip to load.');
    if (!loaders) throw httpError(500, 'Loaders are not wired.');
    const size = fs.statSync(file).size, replace = !!b.replace;
    const kind = type === 'csv' && sys === 'snomed' ? 'hier' : T.kind, format = type === 'csv' && sys === 'snomed' ? 'csv' : T.format;
    const who = req.user && req.user.email ? clip(req.user.email, 120) : (req.user && req.user.name) || 'import password';
    const job = jobs.start({ file: path.basename(file), member, type, sys, size }, async j => {
      await loaders.ensure();
      j.phase = 'checking file'; const sha = await sha256File(file, { signal: j.signal, onBytes: n => { j.bytes += n; } });
      if (j.signal.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
      j.phase = 'loading'; const extra = { counts: j, signal: j.signal, member, resolved: file };
      const body = { path: path.basename(file), format, sys, replace };
      const res = kind === 'hier' ? await loaders.loadHierarchy(body, extra) : await loaders.loadCodeDict(body, extra);
      j.phase = 'checking result';
      await pool.query(`INSERT INTO terminology_loads (sys, type, file_name, member, size_bytes, sha256, names, links, skipped, loaded_by, release_label, licence_note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [sys, type, path.basename(file), member, size, sha, res.names != null ? res.names : res.codes || 0, res.links || 0, res.skipped || 0, who, clip(b.release, 120), clip(b.licence, 300)]);
      j.checks = await sanityChecks(pool, type, sys);
    });
    req.auditDetails = { file: clip(path.basename(file), 120), type, sys, size };
    return { job: publicJob(job) };
  }));

  app.post('/api/terminology/cancel', wrap(async req => {
    const j = jobs.get(String((req.body || {}).id || ''));
    if (!j) throw httpError(404, 'No such load job.');
    if (j.status === 'running') j.cancel();
    req.auditDetails = { file: clip(j.file, 120) };
    return { job: publicJob(j) };
  }));
  return { jobs };
}

module.exports = register;
module.exports.FIXED_MESSAGE = FIXED_MESSAGE;
module.exports.resolveInside = resolveInside;
module.exports.linesFromFile = linesFromFile;
module.exports.terminologyDir = terminologyDir;
module.exports.TYPES = TYPES;
module.exports._test = { detectType, zipMembers, listFiles, receiveUpload, makeJobs, sanityChecks, sha256File, listZip, NAME_OK, maxUploadBytes };

// ---- self-test ----------------------------------------------------------------------------------------------------
module.exports.selftest = async () => {
  const assert = require('assert'), os = require('os'), { execFileSync } = require('child_process'), { Readable } = require('stream');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-term-')), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-out-'));
  const env = { VR_TERMINOLOGY_DIR: path.join(root, 'terms') }; fs.mkdirSync(env.VR_TERMINOLOGY_DIR);
  const T = env.VR_TERMINOLOGY_DIR;
  try {
    // type detection
    const d = module.exports._test.detectType;
    assert.strictEqual(d('sct2_Relationship_Snapshot_INT_20240101.txt'), 'snomed-relationships');
    assert.strictEqual(d('sct2_Description_Snapshot-en_INT_20240101.txt'), 'snomed-descriptions');
    assert.strictEqual(d('Loinc.csv'), 'loinc'); assert.strictEqual(d('RXNCONSO.RRF'), 'rxnorm-names'); assert.strictEqual(d('RXNREL.RRF.gz'), 'rxnorm-links');
    assert.strictEqual(d('icd10cm_order_2025.txt'), 'icd10cm-order'); assert.strictEqual(d('who.csv', 'code,name,parent'), 'csv'); assert.strictEqual(d('x.csv', '"LOINC_NUM","COMPONENT"'), 'loinc'); assert.strictEqual(d('notes.txt'), null);
    // path restriction: fixed message for missing, outside, absolute, traversal, link out, directory
    fs.writeFileSync(path.join(T, 'ok.csv'), 'code,name\n1,a\n'); fs.writeFileSync(path.join(outside, 'secret.csv'), 'x\n');
    fs.symlinkSync(path.join(outside, 'secret.csv'), path.join(T, 'link.csv')); fs.mkdirSync(path.join(T, 'sub'));
    assert.strictEqual(resolveInside('ok.csv', env), fs.realpathSync(path.join(T, 'ok.csv')));
    assert.strictEqual(resolveInside(path.join(T, 'ok.csv'), env), fs.realpathSync(path.join(T, 'ok.csv')));
    for (const bad of ['missing.csv', path.join(outside, 'secret.csv'), '../' + path.basename(outside) + '/secret.csv', '/etc/passwd', 'link.csv', 'sub', '', null, 'a\0b'])
      assert.throws(() => resolveInside(bad, env), e => e.message === FIXED_MESSAGE && e.status === 400, 'refused: ' + bad);
    // listing: link not shown, types detected
    fs.writeFileSync(path.join(T, 'RXNCONSO.RRF'), 'x|y\n'); fs.writeFileSync(path.join(T, 'half.csv.part'), 'x');
    const ls = await listFiles(env); assert.deepStrictEqual(ls.files.map(f => f.name), ['RXNCONSO.RRF', 'ok.csv']);   // link, folder and .part are not listed
    assert.strictEqual(ls.files.find(f => f.name === 'RXNCONSO.RRF').type, 'rxnorm-names'); assert.strictEqual(ls.files.find(f => f.name === 'ok.csv').type, 'csv');
    // lines: plain, gz, BOM
    fs.writeFileSync(path.join(T, 'bom.csv'), '\uFEFFLOINC_NUM,X\r\n1-1,a\r\n');
    const all = async f => { const o = []; for await (const l of linesFromFile(resolveInside(f, env))) o.push(l); return o; };
    assert.deepStrictEqual(await all('bom.csv'), ['LOINC_NUM,X', '1-1,a']);
    fs.writeFileSync(path.join(T, 'g.csv.gz'), zlib.gzipSync('code,name\n1,a\n2,b\n')); assert.strictEqual((await all('g.csv.gz')).length, 3);
    // zip (system unzip), when present
    let haveZip = true; try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch (e) { haveZip = false; }
    if (haveZip) {
      let zipped = false; try { const w = path.join(root, 'rel'); fs.mkdirSync(path.join(w, 'Terminology'), { recursive: true }); fs.writeFileSync(path.join(w, 'Terminology', 'sct2_Relationship_Snapshot_INT_1.txt'), 'id\tx\n'); fs.writeFileSync(path.join(w, 'readme.txt'), 'hi'); execFileSync('zip', ['-qr', path.join(T, 'rel.zip'), '.'], { cwd: w }); zipped = true; } catch (e) { /* no zip tool to make a test archive */ }
      if (zipped) {
        const row = (await listFiles(env)).files.find(f => f.name === 'rel.zip');
        assert.deepStrictEqual(row.members.map(m => m.type), ['snomed-relationships']);
        const got = []; for await (const l of linesFromFile(resolveInside('rel.zip', env), { member: row.members[0].member })) got.push(l); assert.deepStrictEqual(got, ['id\tx']);
        await assert.rejects(async () => { for await (const l of linesFromFile(resolveInside('rel.zip', env), { member: '../../etc/passwd' })) { /* never */ } }, /not inside the zip/);
      }
    }
    // upload: name allow-list, limit, no overwrite, .part cleaned
    const up = (name, data, o = {}) => { const r = Readable.from([Buffer.from(data)]); r.headers = {}; return receiveUpload(r, { name, overwrite: o.overwrite, env: { ...env, ...(o.env || {}) } }); };
    for (const bad of ['../x.csv', 'a/b.csv', '.hidden.csv', 'x.exe', 'a b.csv', '']) await assert.rejects(() => up(bad, 'x'), /not allowed/, bad);
    assert.deepStrictEqual(await up('new.csv', 'code,name\n'), { name: 'new.csv', size: 10 });
    await assert.rejects(() => up('new.csv', 'zz'), /already exists/);
    assert.strictEqual((await up('new.csv', 'zz', { overwrite: true })).size, 2);
    await assert.rejects(() => up('big.csv', 'x'.repeat(50), { env: { TERMINOLOGY_MAX_BYTES: '10' } }), e => e.status === 413);
    assert.ok(!fs.existsSync(path.join(T, 'big.csv')) && !fs.existsSync(path.join(T, 'big.csv.part')), 'no partial file left');
    // jobs: one at a time, state, cancel
    const jobs = makeJobs(); let release; const gate = new Promise(r => { release = r; });
    const j1 = jobs.start({ file: 'a' }, async j => { j.names = 3; await gate; });
    assert.throws(() => jobs.start({ file: 'b' }, async () => {}), e => e.status === 409);
    release(); await new Promise(r => setTimeout(r, 20)); assert.strictEqual(j1.status, 'done'); assert.strictEqual(j1.names, 3); assert.strictEqual(jobs.running(), null);
    const j2 = jobs.start({ file: 'c' }, async j => { await new Promise((res, rej) => { j.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { cancelled: true }))); }); });
    await new Promise(r => setTimeout(r, 5)); j2.cancel(); await new Promise(r => setTimeout(r, 20)); assert.strictEqual(j2.status, 'cancelled');
    const j3 = jobs.start({ file: 'd' }, async () => { throw new Error('boom'); }); await new Promise(r => setTimeout(r, 20)); assert.strictEqual(j3.status, 'failed'); assert.strictEqual(j3.error, 'boom');
    assert.ok(!('signal' in publicJob(j3)) && !('cancel' in publicJob(j3)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
  console.log('terminology-files selftest: ok');
};
if (require.main === module && process.argv.includes('--selftest')) module.exports.selftest().catch(e => { console.error(e); process.exit(1); });
