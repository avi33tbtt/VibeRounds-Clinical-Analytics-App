// P2d check on a real SQL engine (PGlite = Postgres in memory):  npm install --no-save @electric-sql/pglite && node terminology-files-check.js
// Loads a tiny sample of every file format through the real routes (folder listing, background job, stamp, sanity checks, path refusal, cancel).
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
(async () => {
  let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('terminology-files-check.js skipped: run  npm install --no-save @electric-sql/pglite'); return; }
  const db = new PGlite();
  const run = async (sql, p) => p ? db.query(sql, p) : ((await db.exec(sql)).pop() || { rows: [] });
  const pool = { query: run, connect: async () => ({ query: run, release() {} }) };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-tcheck-')), T = path.join(root, 'terms'), out = path.join(root, 'outside'); fs.mkdirSync(T); fs.mkdirSync(out);
  process.env.VR_TERMINOLOGY_DIR = T;
  const routes = { get: {}, post: {} }, app = { locals: {}, get: (p, h) => { routes.get[p] = h; }, post: (p, h) => { routes.post[p] = h; }, delete: () => {} };
  require('./knowledge').snomedQuery(app, pool, {});
  require('./terminology-files')(app, pool, { loaders: app.locals.terminologyLoaders });
  const call = async (m, p, { body, query, params } = {}) => { let o, code = 200; await routes[m][p]({ body, query: query || {}, params: params || {}, user: { email: 'a@b.org' } }, { status(c) { code = c; return this; }, json(b) { o = b; return this; } }); return { code, ...o }; };
  const wait = async id => { for (let i = 0; i < 400; i++) { const r = await call('get', '/api/terminology/jobs/:id', { params: { id } }); if (r.job.status !== 'running') return r.job; await new Promise(r => setTimeout(r, 10)); } throw new Error('job did not finish'); };
  const load = async (b) => { const r = await call('post', '/api/terminology/load', { body: b }); assert.ok(r.success, JSON.stringify(r)); return wait(r.job.id); };
  const W = (n, ...l) => fs.writeFileSync(path.join(T, n), l.join('\n') + '\n');
  const icd = (c, d) => '00001 ' + c.padEnd(7) + ' 0 ' + d.padEnd(60).slice(0, 60) + ' ' + d;
  const rxc = (id, tty, str) => [id, 'ENG', 'P', 'L', 'PF', 'S', 'Y', 'A' + id, '', id, '', 'RXNORM', tty, id, str, '', 'N', ''].join('|');
  const rxr = (a, b) => [a, '', 'CUI', 'RN', b, '', 'CUI', '', '', '', 'RXNORM'].join('|');
  const rel = (s, d, t = '116680003') => ['1', '20240101', '1', '900', s, d, '0', t].join('\t');
  W('sct2_Relationship_Snapshot_INT_20240101.txt', 'id\teffectiveTime\tactive\tmoduleId\tsourceId\tdestinationId\trelationshipGroup\ttypeId', rel('44054006', '73211009'), rel('73211009', '362969004'), rel('44054006', '999', '363698007'));
  W('sct2_Description_Snapshot-en_INT_20240101.txt', 'id\teffectiveTime\tactive\tmoduleId\tconceptId\tlanguageCode\ttypeId\tterm', ['1', '20240101', '1', '900', '44054006', 'en', '900000000000003001', 'Diabetes mellitus type 2 (disorder)'].join('\t'));
  W('Loinc.csv', '"LOINC_NUM","COMPONENT","LONG_COMMON_NAME","STATUS"', '"2345-7","Glucose","Glucose [Mass/volume] in Serum or Plasma","ACTIVE"', '"1-1","Old","Old thing","DEPRECATED"');
  W('RXNCONSO.RRF', rxc('6809', 'IN', 'metformin'), rxc('861004', 'SCD', 'metformin 500 MG Oral Tablet'), rxc('1', 'IN', 'other'));
  W('RXNREL.RRF', rxr('6809', '861004'), rxr('6809', '861007'));
  W('icd10cm_order_2025.txt', icd('E11', 'Type 2 diabetes mellitus'), icd('E119', 'Type 2 diabetes mellitus without complications'), icd('I10', 'Essential (primary) hypertension'));
  W('who.csv', 'code,name,parent', 'A00,Cholera,', 'A00.0,Cholera due to Vibrio cholerae,A00');
  fs.writeFileSync(path.join(T, 'ndc.csv.gz'), zlib.gzipSync('code,name\nX1,Thing one\nX2,Thing two\n'));
  fs.symlinkSync(path.join(root, 'outside'), path.join(T, 'escape'));
  fs.writeFileSync(path.join(out, 'secret.csv'), 'code,name\nZ,secret\n');

  // listing: detected types
  const ls = await call('get', '/api/terminology/files'); assert.ok(ls.success);
  const ty = n => (ls.files.find(f => f.name === n) || {}).type;
  assert.strictEqual(ty('Loinc.csv'), 'loinc'); assert.strictEqual(ty('RXNREL.RRF'), 'rxnorm-links'); assert.strictEqual(ty('who.csv'), 'csv'); assert.strictEqual(ty('icd10cm_order_2025.txt'), 'icd10cm-order');
  assert.strictEqual(ty('sct2_Relationship_Snapshot_INT_20240101.txt'), 'snomed-relationships'); assert.ok(!ls.files.some(f => f.name === 'escape'));
  // a path outside the folder is refused with the one fixed message, for the new route and the old one
  for (const f of [path.join(out, 'secret.csv'), '../outside/secret.csv', 'escape/secret.csv', 'nothing-here.csv']) {
    const r = await call('post', '/api/terminology/load', { body: { file: f, type: 'csv', sys: 'other' } }); assert.strictEqual(r.code, 400); assert.strictEqual(r.error, require('./terminology-files').FIXED_MESSAGE);
  }
  const old = await call('post', '/api/codedict/load', { body: { sys: 'other', format: 'csv', path: path.join(out, 'secret.csv') } }); assert.strictEqual(old.error, require('./terminology-files').FIXED_MESSAGE);
  const oldH = await call('post', '/api/snomed/hierarchy/load', { body: { format: 'csv', path: '/etc/passwd' } }); assert.strictEqual(oldH.error, require('./terminology-files').FIXED_MESSAGE);
  assert.strictEqual((await call('post', '/api/terminology/load', { body: { file: 'who.csv', type: 'nope' } })).code, 400);

  // loads
  let j = await load({ file: 'sct2_Relationship_Snapshot_INT_20240101.txt', type: 'snomed-relationships', release: 'INT 2024-01', licence: 'test licence' });
  assert.strictEqual(j.status, 'done', j.error); assert.strictEqual(j.links, 2); assert.ok(j.lines >= 0);
  assert.ok(j.checks.some(c => /44054006 .* has 1 parent/.test(c)), j.checks.join(' | '));
  j = await load({ file: 'sct2_Description_Snapshot-en_INT_20240101.txt', type: 'snomed-descriptions' }); assert.strictEqual(j.status, 'done', j.error); assert.strictEqual(j.names, 1);
  j = await load({ file: 'icd10cm_order_2025.txt', type: 'icd10cm-order' }); assert.strictEqual(j.status, 'done', j.error); assert.strictEqual(j.names, 3);
  assert.ok(j.checks.some(c => /E11\.9 sits under E11/.test(c)), j.checks.join(' | '));
  j = await load({ file: 'who.csv', type: 'csv', sys: 'icd10' }); assert.strictEqual(j.status, 'done', j.error);
  j = await load({ file: 'Loinc.csv', type: 'loinc' }); assert.strictEqual(j.status, 'done', j.error); assert.strictEqual(j.names, 1, 'deprecated row skipped');
  assert.ok(j.checks.some(c => /0 links/.test(c)) && !j.checks.some(c => /no hierarchy loaded/.test(c)), 'LOINC is exact only, not an error');
  j = await load({ file: 'RXNCONSO.RRF', type: 'rxnorm-names' }); assert.strictEqual(j.status, 'done', j.error); assert.strictEqual(j.names, 3);
  assert.ok(j.checks.some(c => /no hierarchy loaded/.test(c)), 'names without links say so: ' + j.checks.join(' | '));
  j = await load({ file: 'RXNREL.RRF', type: 'rxnorm-links' }); assert.strictEqual(j.status, 'done', j.error); assert.ok(j.checks.some(c => /metformin has 2 drug concepts below/.test(c)), j.checks.join(' | '));
  j = await load({ file: 'ndc.csv.gz', type: 'csv', sys: 'other' }); assert.strictEqual(j.status, 'done', j.error); assert.strictEqual(j.names, 2, 'gz is read as a stream');
  assert.strictEqual((await call('post', '/api/terminology/load', { body: { file: 'who.csv', type: 'csv' } })).code, 400, 'csv needs a system');

  // stamp
  const loads = (await call('get', '/api/terminology/loads')).loads;
  assert.strictEqual(loads.length, 8); const s = loads.find(l => l.type === 'snomed-relationships');
  assert.ok(/^[0-9a-f]{64}$/.test(s.sha256) && s.loaded_by === 'a@b.org' && s.release_label === 'INT 2024-01' && s.licence_note === 'test licence' && Number(s.size_bytes) > 0 && s.links === 2, JSON.stringify(s));
  assert.ok(!JSON.stringify(loads).includes('Cholera'), 'no file content in the history');
  // a failed load (wrong file for the type) stamps nothing and leaves data alone
  const before = (await call('get', '/api/terminology/loads')).loads.length;
  j = await load({ file: 'who.csv', type: 'loinc' }); assert.strictEqual(j.status, 'failed'); assert.ok(/LOINC_NUM/.test(j.error));
  assert.strictEqual((await call('get', '/api/terminology/loads')).loads.length, before);
  assert.strictEqual(Number((await db.query(`SELECT count(*) AS n FROM code_dict WHERE sys = 'icd10'`)).rows[0].n), 5, 'icd10: 3 + 2 earlier loads untouched');
  // one at a time, and cancel rolls back
  const big = []; for (let i = 0; i < 60000; i++) big.push(`C${i},Name ${i}`); fs.writeFileSync(path.join(T, 'big.csv'), 'code,name\n' + big.join('\n') + '\n');
  const a = await call('post', '/api/terminology/load', { body: { file: 'big.csv', type: 'csv', sys: 'other' } }); assert.ok(a.success);
  const b = await call('post', '/api/terminology/load', { body: { file: 'who.csv', type: 'csv', sys: 'other' } }); assert.strictEqual(b.code, 409);
  await call('post', '/api/terminology/cancel', { body: { id: a.job.id } });
  const aj = await wait(a.job.id); assert.strictEqual(aj.status, 'cancelled', aj.status + ' ' + aj.error);
  assert.strictEqual(Number((await db.query(`SELECT count(*) AS n FROM code_dict WHERE sys = 'other' AND code LIKE 'C%'`)).rows[0].n), 0, 'cancel leaves nothing behind');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('terminology-files-check: ok');
})().catch(e => { console.error(e); process.exit(1); });
