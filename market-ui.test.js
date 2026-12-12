'use strict';
// S3.11c1: the Marketplace card in the Import data tab and its script. The browser check is market-ui.check.py.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('index.html'), ui = read('market-ui.js'), server = read('server.js');

test('the card sits in the Import data tab and every id the script uses exists once', () => {
  const tab = html.slice(html.indexOf('id="tab4"'), html.indexOf('id="processBtn"'));
  for (const id of ['mkCard', 'mkSync', 'mkRefresh', 'mkMsg', 'mkList']) assert.strictEqual((tab.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
  assert.ok(html.includes('<script src="/market-ui.js"></script>'));
  assert.ok(server.includes("'/market-ui.js'"));
});

test('text only, nothing kept in the browser', () => {
  assert.ok(!/localStorage|sessionStorage|innerHTML|insertAdjacentHTML/.test(ui));
});

test('S13.06b3: built-in modules say so, and a removed one points to Sync', () => {
  assert.ok(ui.includes("installed.by === 'built-in'") && ui.includes('built in, installed on the first start'));
  assert.ok(ui.includes('Press Sync') && ui.includes('can be installed again from the Marketplace'));
});
