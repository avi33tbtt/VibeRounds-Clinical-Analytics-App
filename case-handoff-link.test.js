'use strict';
// Row L3a: the link must be exactly what the Case app's handoff page (row L1) reads.
const test = require('node:test');
const assert = require('node:assert');
const { baseUrl, buildLink, MAX_IDS } = require('./case-handoff-link');

test('link is read back to the same scope and ids the way the Case page reads it', () => {
  const r = buildLink({ base: baseUrl({ CASE_APP_URL: 'https://case.example.org/' }), scope: 'batch:demo_1', ids: ['a.1', 'b-2', 'a.1'] });
  assert.ok(r.ok); assert.strictEqual(r.dropped, 1);
  const p = new URLSearchParams(new URL(r.url).hash.slice(1));
  assert.deepStrictEqual([p.get('handoff'), p.get('ids').split(',')], ['batch:demo_1', ['a.1', 'b-2']]);
});

test('refusals: unset address, bad scope or ids, more than 20', () => {
  assert.strictEqual(baseUrl({}), '');
  assert.ok(!buildLink({ base: '', scope: 'batch:demo', ids: ['p1'] }).ok);
  assert.ok(!buildLink({ base: 'https://x.org', scope: 'batch:De mo', ids: ['p1'] }).ok);
  assert.ok(!buildLink({ base: 'https://x.org', scope: 'batch:demo', ids: ['p1', 'p,2'] }).ok);
  const r = buildLink({ base: 'https://x.org', scope: 'batch:demo', ids: Array.from({ length: MAX_IDS + 1 }, (_, i) => 'p' + i) });
  assert.ok(!r.ok); assert.match(r.error, /21/);
});
