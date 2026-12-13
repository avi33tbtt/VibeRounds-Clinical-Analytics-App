'use strict';
// Row L3a: build the "Open in Case app" link. Pure; no network, no database.
//   <CASE_APP_URL>/#handoff=<batch:name|group:name>&ids=<id>,<id>
// The part after # is not sent to a server by the browser. The rules below match the Case app (case-scope.js):
// scope `^(group|batch):[a-z0-9_]+$`, patient id `^[A-Za-z0-9.-]{1,64}$`, at most 20 ids.
// Self-test: node case-handoff-link.js --selftest
const MAX_IDS = 20;
const SCOPE_RE = /^(group|batch):([a-z0-9_]{1,30})$/;
const ID_RE = /^[A-Za-z0-9.-]{1,64}$/;

// The base address from the environment: http(s) only, no user info, no query or hash. Returns '' when not set or not usable.
function baseUrl(env) {
  const raw = String((env && env.CASE_APP_URL) || '').trim();
  if (!raw) return '';
  let u; try { u = new URL(raw); } catch (e) { return ''; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) return '';
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

// -> { ok: true, url, count, dropped } or { ok: false, error }. Repeats are dropped and counted; unusable ids are an error.
function buildLink({ base, scope, ids } = {}) {
  if (!base) return { ok: false, error: 'The Case app address is not set (CASE_APP_URL).' };
  if (typeof scope !== 'string' || !SCOPE_RE.test(scope)) return { ok: false, error: 'The batch or group name cannot be used in a link.' };
  if (!Array.isArray(ids) || !ids.length) return { ok: false, error: 'Choose at least one patient.' };
  const seen = new Set(), list = [];
  for (const raw of ids) {
    const id = String(raw);
    if (!ID_RE.test(id)) return { ok: false, error: 'A patient id cannot be used in a link.' };
    if (!seen.has(id)) { seen.add(id); list.push(id); }
  }
  if (list.length > MAX_IDS) return { ok: false, error: `At most ${MAX_IDS} patients can be opened in the Case app; ${list.length} were chosen.` };
  return { ok: true, url: `${base}/#handoff=${encodeURIComponent(scope)}&ids=${list.join(',')}`, count: list.length, dropped: ids.length - list.length };
}

module.exports = { MAX_IDS, baseUrl, buildLink };

if (require.main === module && process.argv.includes('--selftest')) {
  const assert = require('node:assert');
  assert.strictEqual(baseUrl({ CASE_APP_URL: 'https://case.example.org/app/' }), 'https://case.example.org/app');
  for (const bad of ['', 'ftp://x', 'https://u:p@x.org', 'https://x.org/?a=1', 'https://x.org/#h', 'nonsense']) assert.strictEqual(baseUrl({ CASE_APP_URL: bad }), '', bad);
  const b = 'https://case.example.org';
  const ok = buildLink({ base: b, scope: 'batch:demo', ids: ['p1', 'p2', 'p1'] });
  assert.deepStrictEqual([ok.ok, ok.url, ok.count, ok.dropped], [true, b + '/#handoff=batch%3Ademo&ids=p1,p2', 2, 1]);
  assert.ok(!buildLink({ base: '', scope: 'batch:demo', ids: ['p1'] }).ok);
  for (const scope of ['', 'batch:', "batch:a'--", 'x:demo', 'batch:Demo']) assert.ok(!buildLink({ base: b, scope, ids: ['p1'] }).ok, scope);
  for (const ids of [[], null, ['a,b'], ['a b'], ['a/b'], ['']]) assert.ok(!buildLink({ base: b, scope: 'batch:demo', ids }).ok, JSON.stringify(ids));
  assert.ok(buildLink({ base: b, scope: 'group:g1', ids: Array.from({ length: 20 }, (_, i) => 'p' + i) }).ok);
  assert.ok(!buildLink({ base: b, scope: 'group:g1', ids: Array.from({ length: 21 }, (_, i) => 'p' + i) }).ok);
  console.log('case-handoff-link selftest ok');
}
