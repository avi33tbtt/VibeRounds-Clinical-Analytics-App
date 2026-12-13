'use strict';
// Row L3c: Pattern Builder result, "Open in Case app". Written, not run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');

test('run result carries the population key and whether the Case app address is set', () => {
  const s = read('pattern-builder.js');
  assert.ok(s.includes("population: (r.scope && r.scope.population) || null") && s.includes("caseApp: !!require('./case-handoff-link').baseUrl(process.env)"));
});

test('the result page shows the button only when the address is set, sends at most 20 ids to the same link route', () => {
  const u = read('pattern-block-ui.js');
  assert.ok(u.includes("if (j.caseApp && j.population)") && u.includes("data-act', 'open-case'") && u.includes("'/api/explorer/case-link', { scope: j.population, ids: j.ids.slice(0, 20) }"));
  assert.ok(u.includes("'noopener'"));
});

test('audit of a run still keeps counts only (no ids, no population)', () => {
  const s = read('pattern-builder.js'), i = s.indexOf('function auditRun'), body = s.slice(i, s.indexOf('\n}', i));
  assert.ok(!/population|caseApp/.test(body));
});
