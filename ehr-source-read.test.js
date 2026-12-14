// S27.03c2: the shared source adapter read through the FHIR connector's own auth, against a mock source on loopback. PROTOTYPE. Synthetic data only.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { readFromSource } = require('./ehr-source-read');
const { FHIR_TYPES } = require('./interop/adapter');
const pin = require('./interop/PROVENANCE.json');

const PATIENT = { resourceType: 'Patient', id: 'p1', gender: 'female' };
const CONDITION = { resourceType: 'Condition', id: 'c1', subject: { reference: 'Patient/p1' }, code: { coding: [{ system: 'http://snomed.info/sct', code: '386661006' }] } };

async function mock(t, seen) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), type = u.pathname.split('/')[2];
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/fhir+json' }); res.end(JSON.stringify(body)); };
    if (type === 'metadata') return send(200, { resourceType: 'CapabilityStatement', fhirVersion: '4.0.1', rest: [{ mode: 'server', resource: FHIR_TYPES.map((x) => ({ type: x, interaction: [{ code: 'read' }, { code: 'search-type' }] })) }] });
    seen.push(req.headers.authorization);
    if (req.headers.authorization !== 'Bearer good') return send(401, {});
    if (type === 'Patient') return send(200, PATIENT);
    send(200, { resourceType: 'Bundle', type: 'searchset', entry: type === 'Condition' ? [{ resource: CONDITION, search: { mode: 'match' } }] : [] });
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/fhir`;
}

test('a patient is read through the connector with its own bearer token', async (t) => {
  const seen = [], baseUrl = await mock(t, seen);
  const out = await readFromSource({ baseUrl, auth: { type: 'bearer', token: 'good' } }, 'hapi', 'p1');
  assert.deepStrictEqual(out.problems, []);
  assert.strictEqual(out.complete, true);
  assert.deepStrictEqual(out.records.map((r) => r.resource), [PATIENT, CONDITION]);
  assert.ok(seen.length && seen.every((a) => a === 'Bearer good'));
});

test('a refused sign-in gives an incomplete read, said in words', async (t) => {
  const baseUrl = await mock(t, []);
  const out = await readFromSource({ baseUrl, auth: { type: 'bearer', token: 'bad' } }, 'hapi', 'p1');
  assert.strictEqual(out.complete, false);
  assert.strictEqual(out.records.length, 0);
  assert.match(out.problems.join('; '), /Patient was not read: 401/);
});

test('an unknown source or a missing server address is refused', async () => {
  await assert.rejects(readFromSource({ baseUrl: 'http://127.0.0.1:1/fhir' }, 'constructor', 'p1'), /unknown source/);
  await assert.rejects(readFromSource({}, 'hapi', 'p1'), /baseUrl/);
});

test('the copies are unchanged from their pin', () => {
  for (const [file, { sha256 }] of Object.entries(pin.files)) {
    assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, 'interop', file))).digest('hex'), sha256, file);
  }
});
