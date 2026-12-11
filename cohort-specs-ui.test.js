'use strict';
// S7.09c4c: the "Measures a cohort can feed" card and its script. The browser check (headless Chromium) is cohort-specs.check.py.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('index.html'), ui = read('cohort-specs-ui.js'), server = read('server.js');

test('the card sits under Existing Cohorts and every id the script uses exists once', () => {
  const card = html.slice(html.indexOf('id="csCard"'), html.indexOf('id="csResult"') + 80);
  for (const id of ['csCard', 'csCohort', 'csCount', 'csMsg', 'csResult']) assert.strictEqual((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
  assert.ok(html.indexOf('id="cohortsList"') < html.indexOf('id="csCard"') && card.length > 0);
  assert.ok(html.includes('<script src="/cohort-specs-ui.js"></script>'));
  assert.ok(server.includes("'/cohort-specs-ui.js'") && server.includes("require('./cohort-specs-routes').register"));
});

test('the screen reads only, never writes to the browser, and uses text only', () => {
  assert.ok(!/localStorage|sessionStorage|innerHTML|insertAdjacentHTML|method:\s*'(POST|PUT|DELETE)'/.test(ui));
  assert.ok(/\/api\/cohorts\/\$\{encodeURIComponent\(id\)\}\/specs/.test(ui));
});
