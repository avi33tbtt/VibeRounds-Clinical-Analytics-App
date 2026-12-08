'use strict';
// FHIR_EMR_INTEGRATION.md EMR-3 on a REAL database with REAL roles: `vibe_readonly`, made by this repo's db-readonly.sql, reads the EMR feed
// (fhir_*_emr) and cannot reach the EMR's private schemas. PROTOTYPE. Synthetic data only.
// Needs `psql`, TEST_DATABASE_URL (a SUPERUSER on a THROWAWAY server: the test creates a database and roles) and EMR_REPO_DIR (a checkout of the
// EMR repo with `npm ci` done), so the schema is the one the EMR really makes:
//   TEST_DATABASE_URL=postgres://postgres:pw@localhost:5432/cohort_test EMR_REPO_DIR=../Vibe-Rounds---EMR npm run test:emr-readonly
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const net = require('node:net');
const { Client } = require('pg');

const ADMIN = process.env.TEST_DATABASE_URL, EMR = process.env.EMR_REPO_DIR;
const skip = ADMIN && EMR ? false : 'TEST_DATABASE_URL and EMR_REPO_DIR are both needed';
const hex = crypto.randomBytes(4).toString('hex'), DBNAME = `ro_test_${hex}`, APP = `ro_app_${hex}`, EMRO = `ro_emr_${hex}`, PW = 'test-only-password';
const emr = (m) => require(path.resolve(EMR, 'src', m));
const urlFor = (user, db = DBNAME) => { const u = new URL(ADMIN); u.pathname = '/' + db; if (user) { u.username = user; u.password = PW; } return u.toString(); };
const open = async (url) => { const c = new Client({ connectionString: url }); await c.connect(); return c; };
let admin, su, app, owner, ro, feed, madeRole = false;

// the real file, with its three values filled in; `rerun` leaves out the role creation so the grants can be applied a second time
function runReadonlySql(rerun = false) {
  let sql = fs.readFileSync(path.join(__dirname, 'db-readonly.sql'), 'utf8')
    .replace('CHANGE_ME_long_random_password', PW).replace('CHANGE_ME_the_role_the_app_imports_with', APP).replace('CHANGE_ME_database_name', DBNAME);
  if (rerun) sql = sql.replace(/^CREATE ROLE vibe_readonly .*$/m, '');
  execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', urlFor(null)], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
}
const denied = (c, sql) => assert.rejects(c.query(sql), (e) => e.code === '42501' || e.code === '25006', sql);
const readsFeed = async (c) => { for (const t of feed) await c.query(`SELECT * FROM public.${t}`); };

test.before(async () => {
  if (skip) return;
  admin = await open(ADMIN);
  assert.strictEqual((await admin.query("SELECT 1 FROM pg_roles WHERE rolname = 'vibe_readonly'")).rowCount, 0, 'vibe_readonly already exists: use a throwaway server');
  for (const r of [APP, EMRO]) await admin.query(`CREATE ROLE ${r} LOGIN PASSWORD '${PW}'`);
  await admin.query(`CREATE DATABASE ${DBNAME}`);
  su = await open(urlFor(null));
  await su.query(`GRANT CREATE ON DATABASE ${DBNAME} TO ${EMRO}`);
  await su.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${APP}, ${EMRO}`);
  app = await open(urlFor(APP));
  await app.query('CREATE TABLE cohorts (id int)');
  runReadonlySql(); madeRole = true;
  // the EMR's own setup, run by its own non-superuser owner, AFTER the read-only script
  owner = await open(urlFor(EMRO));
  await emr('db/migrate').migrate(owner);
  const schema = emr('feed/schema'); await schema.ensureFeed(owner); feed = schema.FEED_TABLES;
  ro = await open(urlFor('vibe_readonly'));
});
test.after(async () => {
  if (skip) return;
  for (const c of [ro, owner, app, su]) if (c) await c.end();
  await admin.query(`DROP DATABASE IF EXISTS ${DBNAME}`);
  for (const r of [...(madeRole ? ['vibe_readonly'] : []), APP, EMRO]) await admin.query(`DROP ROLE IF EXISTS ${r}`);
  await admin.end();
});

test('feed tables made by a separate EMR owner are closed until grantFeed, then readable and never writable', { skip }, async () => {
  assert.strictEqual(feed.length, 9);
  for (const t of feed) { await denied(ro, `SELECT * FROM public.${t}`); await denied(app, `SELECT * FROM public.${t}`); }
  await emr('feed/grants').grantFeed(owner, { roles: ['vibe_readonly', APP] });
  await readsFeed(ro); await readsFeed(app);
  await ro.query('SET default_transaction_read_only = off');   // a session can undo the setting, so the grants must hold on their own
  for (const t of feed) for (const sql of [`INSERT INTO public.${t} (fhir_resource_id) VALUES ('x')`, `UPDATE public.${t} SET fhir_resource_id = 'x'`, `DELETE FROM public.${t}`, `TRUNCATE public.${t}`, `DROP TABLE public.${t}`]) await denied(ro, sql);
  assert.deepStrictEqual((await su.query("SELECT rolsuper FROM pg_roles WHERE rolname = 'vibe_readonly'")).rows, [{ rolsuper: false }]);
});

test('vibe_readonly cannot reach schema emr or schema terminology, also after the script runs again', { skip }, async () => {
  runReadonlySql(true);
  const hidden = (await su.query("SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('emr', 'terminology')")).rows;
  for (const name of ['emr.resource', 'emr.current', 'emr.outbox']) assert.ok(hidden.some((t) => `${t.schemaname}.${t.tablename}` === name), name);
  for (const t of hidden) await denied(ro, `SELECT * FROM ${t.schemaname}."${t.tablename}"`);
  const p = (await su.query(`SELECT n.nspname, has_schema_privilege('vibe_readonly', n.oid, 'USAGE') AS usage, has_schema_privilege('vibe_readonly', n.oid, 'CREATE') AS can_create FROM pg_namespace n WHERE n.nspname IN ('emr', 'terminology') ORDER BY 1`)).rows;
  assert.deepStrictEqual(p, [{ nspname: 'emr', usage: false, can_create: false }, { nspname: 'terminology', usage: false, can_create: false }]);
  const extra = (await su.query("SELECT table_schema, table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = 'vibe_readonly' AND (privilege_type <> 'SELECT' OR table_schema <> 'public')")).rows;
  assert.deepStrictEqual(extra, []);
});

test('db-readonly.sql run after the EMR already made the feed grants it too', { skip }, async () => {
  for (const t of feed) await su.query(`REVOKE ALL ON public.${t} FROM vibe_readonly`);
  await denied(ro, `SELECT * FROM public.${feed[0]}`);
  runReadonlySql(true);
  await readsFeed(ro);
});

// Not about the EMR feed: the script's REVOKE only reaches tables that exist when it runs, and its default privileges open every table the app
// role makes later. So the app closes the sensitive ones itself. This starts the real server on a database where the script ran first.
test('secret tables the app creates after the script are closed to vibe_readonly', { skip }, async () => {
  await app.query('DROP TABLE cohorts');   // the stub from set-up; the app makes the real one
  const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server.js'], { cwd: __dirname, stdio: 'ignore', env: { ...process.env, DATABASE_URL: urlFor(APP), PORT: String(port), AUTH_DISABLED: 'true', DATABASE_READONLY_URL: urlFor('vibe_readonly'), REQUIRE_READONLY: '' } });
  try {
    for (let i = 0; ; i++) { try { await fetch(base + '/api/db-overview'); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 100)); } }
    const closed = async (tables) => { for (const t of tables) { assert.ok((await su.query('SELECT to_regclass($1) AS t', ['public.' + t])).rows[0].t, `${t} was not created`); await denied(ro, `SELECT * FROM public.${t}`); } };
    await closed(['users', 'sessions', 'audit_log', 'app_settings', 'saved_sessions']);
    assert.strictEqual((await fetch(base + '/api/patterns')).status, 200);   // the pattern tables are made on first use
    await closed(['pattern_runs']);
    await ro.query('SELECT * FROM public.cohorts');   // the lock must not close what analytics read
  } finally { server.kill('SIGKILL'); }
});
