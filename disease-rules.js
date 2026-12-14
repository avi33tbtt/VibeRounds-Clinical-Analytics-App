'use strict';
// Version 2 disease profile: a body (codes, classes, items; no thresholds) plus one rule pack (all the numbers). S34.08a, shape in
// docs/PACKAGE_MAPPING.md section 3. This joins the two into the version 1 shape, which validateProfile (disease-module.js) then checks as before.
// Anything missing or unknown is refused in words; a number is never filled in by default. PROTOTYPE. Synthetic data only.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BODY_SCHEMA = 'vibe-rounds-disease-module/2';
const PACK_SCHEMA = 'vibe-cohort-rules/1';
const PACK_FIELDS = ['schema', 'id', 'version', 'status', 'thresholds', 'windows', 'bandLabels', 'publisher', 'origin', 'runtime', 'compatibleApps', 'dataEgress'];

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' && v.trim().length > 0;
const checksum = bytes => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');

// joinRules(body, bytes of the pack file or undefined) -> the joined version 1 profile. Throws an Error with the reason.
function joinRules(body, bytes) {
  const fail = why => { throw new Error(why); };
  const out = JSON.parse(JSON.stringify(body));
  out.schema = 'vibe-rounds-disease-module/1';
  if (body.thresholds !== undefined) fail('thresholds: not allowed in a version 2 profile body (they belong in the rule pack)');
  if (body.includes !== undefined) {   // a combined profile uses the rule packs of the included profiles
    if (body.rules !== undefined) fail('rules: a combined profile has no rule pack of its own');
    return out;
  }
  const pin = body.rules;
  if (!isObj(pin) || !text(pin.id) || !text(pin.version) || !text(pin.checksum) || Object.keys(pin).some(k => !['id', 'version', 'checksum'].includes(k))) fail('rules must be { id, version, checksum } and nothing else');
  if (pin.id !== `${body.key}.rules`) fail(`rules.id must be "${body.key}.rules"`);
  if (bytes === undefined) fail(`rule pack "${pin.id}" is missing`);
  if (checksum(bytes) !== pin.checksum) fail(`rule pack "${pin.id}": checksum differs from the one pinned in the profile`);
  let pack; try { pack = JSON.parse(bytes.toString('utf8')); } catch (e) { fail(`rule pack "${pin.id}": not valid JSON`); }
  const bad = why => fail(`rule pack "${pin.id}": ${why}`);
  if (!isObj(pack)) bad('must be an object');
  for (const k of Object.keys(pack)) if (!k.startsWith('_') && !PACK_FIELDS.includes(k)) bad(`unknown field "${k}"`);
  if (pack.schema !== PACK_SCHEMA) bad(`schema must be "${PACK_SCHEMA}"`);
  for (const f of ['id', 'version']) if (pack[f] !== pin[f]) bad(`${f} differs from the one pinned in the profile`);
  if (pack.status !== body.status) bad('status must be the same as the profile status');
  if (pack.origin === 'ai-draft' && pack.status !== 'demo') bad('an ai-draft stays "demo" (no governance policy yet)');
  if (pack.dataEgress !== undefined && !['none', 'external'].includes(pack.dataEgress)) bad('dataEgress must be "none" or "external"');
  if (!isObj(pack.thresholds)) bad('thresholds must be an object');
  out.thresholds = pack.thresholds;
  delete out.rules;

  const windows = pack.windows === undefined ? {} : pack.windows;
  if (!isObj(windows)) bad('windows must be an object');
  const used = new Set();
  if (Array.isArray(out.monitoring)) out.monitoring.forEach((m, i) => {
    if (!isObj(m)) return;   // validateProfile reports it
    if (m.windowDays !== undefined) fail(`monitoring[${i}]: windowDays is not allowed in a version 2 body (name a window instead)`);
    if (!text(m.window) || !Object.prototype.hasOwnProperty.call(windows, m.window)) bad(`monitoring[${i}] names a window it does not hold`);
    m.windowDays = windows[m.window];
    used.add(m.window);
    delete m.window;
  });
  for (const name of Object.keys(windows)) if (!used.has(name)) bad(`window "${name}" is not used by the profile`);

  if (isObj(out.control)) {
    if (out.control.bands !== undefined) fail('control.bands: not allowed in a version 2 body (the rule pack holds them as bandLabels)');
    if (!Array.isArray(pack.bandLabels)) bad('bandLabels is missing');
    out.control.bands = pack.bandLabels;
  } else if (pack.bandLabels !== undefined) bad('bandLabels given but the profile has no control section');
  return out;
}

// S34.08d2: a built-in module file as the JOINED profile (version 1 shape), whether the file is split or not. For tests and checks that used to read disease-modules/<key>.json
// raw: they ask for this, so the split of a file (S34.08d3, d4) changes nothing for them. A version 1 file comes back exactly as it was read.
function readBuiltin(key, dir = path.join(__dirname, 'disease-modules')) {
  const body = JSON.parse(fs.readFileSync(path.join(dir, `${key}.json`), 'utf8'));
  if (!body || body.schema !== BODY_SCHEMA) return body;
  const f = path.join(dir, 'rules', `${key}.rules.json`);
  return joinRules(body, fs.existsSync(f) ? fs.readFileSync(f) : undefined);
}

module.exports = { BODY_SCHEMA, PACK_SCHEMA, joinRules, checksum, readBuiltin };
