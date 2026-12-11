'use strict';
// S3.09c: the "Check case files" card in the Import data tab and its script. The browser check (headless Chromium) is in the tracker row.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('index.html'), ui = read('case-file-ui.js'), server = read('server.js');

test('the card sits in the Import data tab, before the existing import, and every id the script uses exists once', () => {
  const tab = html.slice(html.indexOf('id="tab4"'), html.indexOf('id="processBtn"'));
  for (const id of ['cfFiles', 'cfCheck', 'cfMsg', 'cfResult', 'cfSpecs', 'cfImport', 'dataAttest']) assert.strictEqual((tab.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
  assert.ok(html.includes('<script src="/case-file-ui.js"></script>'));
  assert.ok(server.includes("'/case-file-ui.js'"));
});

test('the screen never ticks the data-use box, never writes to the browser, and uses text only', () => {
  assert.ok(!/dataAttest'\)\.checked\s*=|box\.checked\s*=/.test(ui));
  assert.ok(!/localStorage|sessionStorage|innerHTML|insertAdjacentHTML/.test(ui));
  assert.ok(/\/api\/case-file\/check/.test(ui) && /fileInput/.test(ui));
});
