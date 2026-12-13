'use strict';
// Row L3b: explorer "Open in Case app". Written, not run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { patientExplorer } = require('./evidence');
const { audit } = require('./security');

function setup(env) {
  const routes = {}, saved = process.env.CASE_APP_URL;
  if (env === undefined) delete process.env.CASE_APP_URL; else process.env.CASE_APP_URL = env;
  const app = { get: (p, ...h) => { routes['GET ' + p] = h[h.length - 1]; }, post: (p, ...h) => { routes['POST ' + p] = h[h.length - 1]; } };
  patientExplorer(app, { query: async () => ({ rows: [] }) }, { resolveScope: async () => ({}) }, { fail() {} });
  const restore = () => { if (saved === undefined) delete process.env.CASE_APP_URL; else process.env.CASE_APP_URL = saved; };
  const call = body => { const out = { status: 200 }; const res = { set() {}, status(s) { out.status = s; return res; }, json(j) { out.body = j; return res; } }; routes['POST /api/explorer/case-link']({ body }, res); return out; };
  return { call, restore };
}

test('link: built from scope and ids; unset address, bad scope and more than 20 are refused', () => {
  const s = setup('https://case.example.org/');
  try {
    const ok = s.call({ scope: 'batch:demo', ids: ['p1', 'p2', 'p1'] });
    assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.count, 2); assert.strictEqual(ok.body.dropped, 1);
    assert.ok(ok.body.url.startsWith('https://case.example.org/#handoff=batch%3Ademo&ids=p1,p2'));
    assert.strictEqual(s.call({ scope: 'demo', ids: ['p1'] }).status, 400);
    assert.strictEqual(s.call({ scope: 'batch:demo', ids: [] }).status, 400);
    assert.strictEqual(s.call({ scope: 'batch:demo', ids: Array.from({ length: 21 }, (_, i) => 'p' + i) }).status, 400);
    assert.strictEqual(s.call(null).status, 400);
  } finally { s.restore(); }
  const u = setup(undefined);
  try { assert.strictEqual(u.call({ scope: 'batch:demo', ids: ['p1'] }).status, 400); } finally { u.restore(); }
});

test('audit: phi.case_handoff, body not recorded', () => {
  const c = audit.pure.classify('POST', '/api/explorer/case-link');
  assert.strictEqual(c.action, 'phi.case_handoff'); assert.strictEqual(c.opts.capture, undefined);
});

test('page: the button and the 20 limit are wired, and the list reply says whether the address is set', () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), ev = fs.readFileSync(path.join(__dirname, 'evidence.js'), 'utf8');
  assert.ok(html.includes('id="peCaseBtn"') && html.includes('/api/explorer/case-link') && html.includes('PE.sel.size >= 20') && html.includes('PE.caseApp'));
  assert.ok(ev.includes('caseApp: !!HANDOFF.baseUrl(process.env)'));
});
