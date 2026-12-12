'use strict';
// S3.11a: what the Marketplace offers the Cohort app (disease modules), and the record of what an admin installed. PROTOTYPE. Synthetic data only.
// Reads only a VERIFIED Marketplace (connectome/marketplace/reader.js is a byte copy of VCC's, see connectome/PROVENANCE.json: every file listed in
// fhir/manifest.json is checked by sha256 and length, and anything wrong stops the whole read). Nothing here installs by itself; the routes (S3.11b)
// make an admin ask. No database: the record is one JSON file, written atomically, outside git.
//   offered(mp)                      -> [{ kind, id, version, status, draft, title, path, checksum, bytes, sliceId }]  disease modules for Cohort (fhir/cohort/modules, role disease-module)
//   emptyInstalled() / validateInstalled(x) / loadInstalled(file) / saveInstalled(file, state)
//   installItem(state, mp, { kind, id }, { by, at }, { copiesDir })  -> new state. Re-hashes the bytes, keeps a copy of the pinned file, records who and when
//   setOn(state, { kind, id }, on, who) / removeItem(state, { kind, id }, who)
//   readInstalled(state, copiesDir)  -> [{ item, content }] only copies whose bytes still have the pinned checksum
//   activeItems(state, copiesDir)    -> { items: [{ item, content }], problems: [{ kind, id, error }] } ONLY items that are on (S3.11c2); an on item whose copy is missing, altered or not JSON is a problem, never used
//   seedDefaults(state, files, { by, at }, { copiesDir })  -> new state (S13.06b1). The built-in modules (DM2, HTN, CKD...) become installed items, once each: `files` is [{ id, bytes }],
//                                     recorded as a `seed` history entry (who: the app) and a pinned copy; an id that has a `seed` entry is never seeded again, so a removed one stays removed
//   seededIds(state)                  -> ids that were seeded at any time (the loader leaves the built-in file of these out and uses the installed copy, or nothing if removed)
// version: the file's own `version` if it has one, else `sha-` and the first 8 hex of its checksum (the Marketplace files carry none today).
// sliceId is null: the Marketplace publishes no slice for these items yet (S7.11); the install says so and does not invent one.
// Self-test: node --test test/market-install.test.js

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMAT = 'cohort-app/installed/1';
const KINDS = ['module'];
const ROLE_KIND = { 'disease-module': 'module' };
const SHA = /^sha256:[0-9a-f]{64}$/, ID = /^[a-z0-9][a-z0-9.-]*$/, AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const keyOf = x => `${x.kind}|${x.id}`;

function offered(mp) {
  if (!mp || !mp.verification || mp.verification.ok !== true) throw new Error('refusing to read an unverified Marketplace');
  const out = [];
  for (const f of mp.fhirFiles()) {
    const m = /^fhir\/cohort\/(modules)\/([a-z0-9][a-z0-9.-]*)\.json$/.exec(f.path);
    if (!m || !ROLE_KIND[f.role]) continue;
    let c; try { c = mp.readJson(f.path); } catch (e) { continue; }
    const checksum = 'sha256:' + f.sha256;
    out.push({ kind: ROLE_KIND[f.role], id: m[2], version: typeof c.version === 'string' && c.version ? c.version : 'sha-' + f.sha256.slice(0, 8),
      status: typeof c.status === 'string' ? c.status : 'demo', draft: c.status !== 'reviewed', title: typeof c.title === 'string' ? c.title : m[2],
      path: f.path, checksum, bytes: f.bytes, sliceId: null });
  }
  return out.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
}

const emptyInstalled = () => ({ format: FORMAT, items: [], history: [] });

function validateInstalled(s) {
  const errors = [], bad = (a, m) => errors.push(`${a}: ${m}`);
  if (!isObj(s) || s.format !== FORMAT || !Array.isArray(s.items) || !Array.isArray(s.history)) return { ok: false, errors: ['installed: wrong shape'] };
  const who = (x, a) => { if (typeof x.by !== 'string' || !x.by.trim() || x.by.length > 200) bad(`${a}.by`, 'must name who'); if (typeof x.at !== 'string' || !AT.test(x.at)) bad(`${a}.at`, 'must be a UTC date and time'); };
  const seen = new Set();
  s.items.forEach((x, i) => {
    const a = `items[${i}]`;
    if (!isObj(x)) return bad(a, 'must be an object');
    if (!KINDS.includes(x.kind) || typeof x.id !== 'string' || !ID.test(x.id)) bad(a, 'kind or id is wrong');
    if (typeof x.version !== 'string' || !x.version) bad(`${a}.version`, 'is required');
    if (typeof x.checksum !== 'string' || !SHA.test(x.checksum)) bad(`${a}.checksum`, 'must be sha256:<64 hex>');
    if (typeof x.on !== 'boolean' || typeof x.draft !== 'boolean') bad(a, 'on and draft must be true or false');
    if (x.sliceId !== null) bad(`${a}.sliceId`, 'must be null until a slice is published (S7.11)');
    who(x, a); if (seen.has(keyOf(x))) bad(a, 'is listed twice'); seen.add(keyOf(x));
  });
  s.history.forEach((x, i) => { if (!isObj(x) || !['install', 'on', 'off', 'remove', 'seed'].includes(x.action)) bad(`history[${i}]`, 'unknown action'); else who(x, `history[${i}]`); });
  return { ok: !errors.length, errors };
}
const checked = s => { const v = validateInstalled(s); if (!v.ok) throw new Error('invalid installed list: ' + v.errors.join('; ')); return s; };

function loadInstalled(file) {
  let t; try { t = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return emptyInstalled(); throw e; }
  let s; try { s = JSON.parse(t); } catch (e) { throw new Error('installed list is damaged: not JSON'); }
  return checked(s);
}
function saveInstalled(file, state) {
  checked(state);
  const stored = loadInstalled(file).history;
  if (JSON.stringify(state.history.slice(0, stored.length)) !== JSON.stringify(stored)) throw new Error('refused: the installed list was changed since it was read');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n'); fs.renameSync(tmp, file);
}
const copyPath = (dir, x) => path.join(dir, x.kind, `${x.id}.${x.checksum.replace('sha256:', '')}.json`);

function installItem(state, mp, { kind, id }, { by, at } = {}, { copiesDir } = {}) {
  checked(state);
  const item = offered(mp).find(x => x.kind === kind && x.id === id);
  if (!item) throw Object.assign(new Error('the Marketplace does not offer that item to the Cohort app'), { code: 'not-offered' });
  const bytes = mp.readFile(item.path);   // the verified bytes
  if ('sha256:' + sha(bytes) !== item.checksum) throw Object.assign(new Error('checksum differs from the Marketplace manifest; nothing installed'), { code: 'checksum-mismatch' });
  const old = state.items.find(x => keyOf(x) === keyOf(item));
  if (old && old.checksum === item.checksum) return state;   // already installed at this pin: nothing recorded
  const entry = { kind, id, version: item.version, checksum: item.checksum, status: item.status, draft: item.draft, title: item.title, path: item.path, on: true, sliceId: null, by, at };
  const next = checked({ ...state, items: [...state.items.filter(x => x !== old), entry].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1)), history: [...state.history, { action: 'install', kind, id, version: item.version, checksum: item.checksum, by, at }] });
  if (copiesDir) { const f = copyPath(copiesDir, entry); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); }
  return next;
}
function setOn(state, { kind, id }, on, { by, at } = {}) {
  checked(state);
  const x = state.items.find(i => keyOf(i) === keyOf({ kind, id }));
  if (!x) throw Object.assign(new Error('not installed'), { code: 'not-installed' });
  if (x.on === on) return state;
  return checked({ ...state, items: state.items.map(i => (i === x ? { ...i, on } : i)), history: [...state.history, { action: on ? 'on' : 'off', kind, id, by, at }] });
}
function removeItem(state, { kind, id }, { by, at } = {}) {
  checked(state);
  if (!state.items.some(i => keyOf(i) === keyOf({ kind, id }))) throw Object.assign(new Error('not installed'), { code: 'not-installed' });
  return checked({ ...state, items: state.items.filter(i => keyOf(i) !== keyOf({ kind, id })), history: [...state.history, { action: 'remove', kind, id, by, at }] });
}
function seededIds(state) { return [...new Set(state.history.filter(h => h.action === 'seed').map(h => h.id))].sort(); }

function seedDefaults(state, files, { by, at } = {}, { copiesDir } = {}) {
  checked(state);
  const done = new Set(seededIds(state));
  let next = state;
  for (const f of files) {
    if (done.has(f.id)) continue;
    if (typeof f.id !== 'string' || !ID.test(f.id)) throw new Error(`seed: bad id ${JSON.stringify(f.id)}`);
    const c = JSON.parse(Buffer.from(f.bytes).toString('utf8')), checksum = 'sha256:' + sha(f.bytes);
    const status = typeof c.status === 'string' ? c.status : 'demo';
    const version = typeof c.version === 'string' && c.version ? c.version : 'sha-' + checksum.slice(7, 15);
    const own = next.items.find(x => keyOf(x) === keyOf({ kind: 'module', id: f.id }));   // an admin's own install of this id wins: only the marker is written
    const entry = own ? null : { kind: 'module', id: f.id, version, checksum, status, draft: status !== 'reviewed', title: typeof c.title === 'string' ? c.title : f.id, path: `disease-modules/${f.id}.json`, on: true, sliceId: null, by, at };
    next = checked({ ...next, items: entry ? [...next.items, entry].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1)) : next.items, history: [...next.history, { action: 'seed', kind: 'module', id: f.id, version: own ? own.version : version, checksum: own ? own.checksum : checksum, by, at }] });
    if (entry && copiesDir) { const file = copyPath(copiesDir, entry); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, f.bytes); }
  }
  return next;
}

function readInstalled(state, copiesDir) {
  const out = [];
  for (const item of state.items) {
    try { const b = fs.readFileSync(copyPath(copiesDir, item)); if ('sha256:' + sha(b) === item.checksum) out.push({ item, content: JSON.parse(b.toString('utf8')) }); } catch (e) { /* no usable copy */ }
  }
  return out;
}

function activeItems(state, copiesDir) {
  const items = [], problems = [];
  for (const item of state.items) {
    if (!item.on) continue;
    try {
      const b = fs.readFileSync(copyPath(copiesDir, item));
      if ('sha256:' + sha(b) !== item.checksum) { problems.push({ kind: item.kind, id: item.id, error: 'the installed copy no longer matches its checksum; left out' }); continue; }
      items.push({ item, content: JSON.parse(b.toString('utf8')) });
    } catch (e) { problems.push({ kind: item.kind, id: item.id, error: 'the installed copy cannot be read; left out' }); }
  }
  return { items, problems };
}

module.exports = { seedDefaults, seededIds, activeItems, FORMAT, KINDS, offered, emptyInstalled, validateInstalled, loadInstalled, saveInstalled, installItem, setOn, removeItem, readInstalled };
