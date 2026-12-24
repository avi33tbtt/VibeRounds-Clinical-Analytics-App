'use strict';
// VCEI form packages from the Marketplace (fhir/forms/<id>/). PROTOTYPE. Synthetic data only. Not clinically reviewed.
// An admin can install, switch on or off, and remove a package, read its fields and alert rules, and download its files.
// The app does NOT fill in the form, store answers or run the rules. The same file is used by the Case and Cohort apps.
//   GET  /api/market/forms                         offered and installed packages (admin only: security.js, market:admin)
//   GET  /api/market/forms/file?id=&name=          one file of an installed package that is on
//   POST /api/market/forms/install|on|off|remove   { id }
// Reads only the last verified snapshot (Sync in the Marketplace card). Record: <MARKET_DATA_DIR>/forms.json, separate from installed.json.
// Self-test: node --test (market-forms.test.js)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadMarketplace } = require('./connectome/marketplace/reader');
const sync = require('./connectome/marketplace/sync');
const { paths } = require('./market-active');
const linkedParts = require('./market-forms-linked');   // this app's side of a form's connected analytics

const ID = /^[a-z0-9][a-z0-9-]*$/, NAME = /^[a-z0-9-]+\.json$/;
const TYPES = { questionnaire: 'Questionnaire', rules: 'PlanDefinition' };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const refuse = (status, code, message) => Object.assign(new Error(message), { status, code });
const bad = why => refuse(409, 'BAD_PACKAGE', `The form package is not usable: ${why}. Nothing was changed.`);

// Checks one package; `read(name)` gives a file's bytes. Returns { manifest, files: { name: bytes } }.
function checkPackage(id, read) {
  const raw = read('manifest.json');
  let m; try { m = JSON.parse(raw.toString('utf8')); } catch (e) { throw bad('its manifest is not JSON'); }
  if (m.format !== 'vcei-package/1' || m.id !== id || typeof m.version !== 'string' || !Array.isArray(m.files) || !m.files.length) throw bad('wrong manifest format, id, version or files');
  const files = { 'manifest.json': raw };
  for (const f of m.files) {
    if (!f || !NAME.test(f.path) || f.path === 'manifest.json' || !Object.hasOwn(TYPES, f.role)) throw bad('unknown file name or role');
    const bytes = read(f.path);
    if (sha(bytes) !== f.sha256 || bytes.length !== f.bytes) throw bad(`${f.path} differs from the package manifest`);
    let r; try { r = JSON.parse(bytes.toString('utf8')); } catch (e) { throw bad(`${f.path} is not JSON`); }
    if (r.resourceType !== TYPES[f.role]) throw bad(`${f.path} is not a ${TYPES[f.role]}`);
    files[f.path] = bytes;
  }
  return { manifest: m, files };
}

// What the screen shows: the fields a form asks for and the alert rules in words.
function describe({ manifest, files }) {
  const fields = [], rules = [];
  let title = manifest.id;
  const walk = items => { for (const i of items || []) {
    if (i.type !== 'group' && i.type !== 'display') {
      const unit = (i.extension || []).find(x => String(x.url).endsWith('questionnaire-unit'));
      fields.push({ text: String(i.text || i.linkId), type: String(i.type), unit: unit && unit.valueCoding ? String(unit.valueCoding.code) : '', code: (i.code || []).map(c => `${c.system}|${c.code}`).join(', ') });
    }
    walk(i.item);
  } };
  for (const f of manifest.files) {
    const r = JSON.parse(files[f.path].toString('utf8'));
    if (f.role === 'questionnaire') { title = String(r.title || title); walk(r.item); }
    else for (const a of r.action || []) {
      const when = String((((a.condition || [])[0] || {}).expression || {}).expression || '').replace('%resource.value.ofType(Quantity).', '');
      rules.push(String(a.title || a.id) + (when ? `: ${when}` : '') + (a.textEquivalent ? ` (${a.textEquivalent})` : ''));
    }
  }
  return { title, fields, rules };
}

function register(app, { env = process.env, now = () => new Date() } = {}) {
  const { dir, copies, cache } = paths(env);
  const record = path.join(dir, 'forms.json');
  const folder = item => path.join(copies, 'form', `${item.id}.${item.checksum}`);
  let queue = Promise.resolve();
  const exclusive = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

  const load = () => {
    let s;
    try { s = JSON.parse(fs.readFileSync(record, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return { format: 'app-forms/1', items: [], history: [] }; throw refuse(500, 'INSTALLED_DAMAGED', 'The installed forms list is damaged. Nothing was changed.'); }
    if (!s || s.format !== 'app-forms/1' || !Array.isArray(s.items) || !Array.isArray(s.history) || !s.items.every(x => x && ID.test(x.id) && /^[0-9a-f]{64}$/.test(x.checksum))) throw refuse(500, 'INSTALLED_DAMAGED', 'The installed forms list is damaged. Nothing was changed.');
    return s;
  };
  const save = s => { fs.mkdirSync(dir, { recursive: true }); const tmp = `${record}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n'); fs.renameSync(tmp, record); };

  async function market() {
    const cur = sync.current(cache);
    if (!cur) return null;
    try { return await loadMarketplace(cur.dir); }
    catch (e) { throw refuse(409, 'MARKET_UNVERIFIED', 'The Marketplace copy failed its checksum check. Nothing was changed.'); }
  }
  const offeredIds = mp => mp ? mp.fhirFiles().map(f => /^fhir\/forms\/([a-z0-9][a-z0-9-]*)\/manifest\.json$/.exec(f.path)).filter(Boolean).map(m => m[1]).sort() : [];
  const fromMarket = (mp, id) => checkPackage(id, name => { try { return mp.readFile(`fhir/forms/${id}/${name}`); } catch (e) { throw bad(`${name} is missing`); } });
  const fromCopy = item => {
    const p = checkPackage(item.id, name => { try { return fs.readFileSync(path.join(folder(item), name)); } catch (e) { throw bad('the installed copy cannot be read'); } });
    if (sha(p.files['manifest.json']) !== item.checksum) throw bad('the installed copy no longer matches its checksum');
    return p;
  };

  function view(state, mp) {
    const forms = state.items.map(item => {
      const row = { id: item.id, version: item.version, draft: item.draft, title: item.title, installed: true, on: item.on, by: item.by, at: item.at };
      if (item.on) { try { const p = fromCopy(item); Object.assign(row, describe(p), { files: Object.keys(p.files) }); } catch (e) { row.problem = e.message; } }
      if (item.links) row.connected = linkedParts.describe(item.links);
      if (offeredIds(mp).includes(item.id)) row.newerOffered = sha(mp.readFile(`fhir/forms/${item.id}/manifest.json`)) !== item.checksum || (!!item.links && linkedParts.stale(env, item.links, mp));
      return row;
    });
    for (const id of offeredIds(mp)) {
      if (state.items.some(x => x.id === id)) continue;
      try { const p = fromMarket(mp, id); forms.push({ id, version: p.manifest.version, draft: p.manifest.status === 'draft', title: describe(p).title, installed: false, on: false, connected: linkedParts.describe(p.manifest.links) }); }
      catch (e) { forms.push({ id, title: id, installed: false, on: false, problem: e.message }); }
    }
    return { success: true, synced: !!mp, forms: forms.sort((a, b) => (a.id < b.id ? -1 : 1)) };
  }

  const run = handler => async (req, res) => {
    try { await exclusive(() => handler(req, res)); }
    catch (e) {
      if (e.status) return res.status(e.status).json({ success: false, code: e.code, error: e.message });
      res.status(500).json({ success: false, code: 'MARKET_ERROR', error: 'The request could not be completed. Nothing was changed.' });
    }
  };

  app.get('/api/market/forms', run(async (req, res) => res.json(view(load(), await market()))));

  app.get('/api/market/forms/file', run(async (req, res) => {
    const item = load().items.find(x => x.id === req.query.id);
    if (!item || !item.on) throw refuse(404, 'NOT_INSTALLED', 'That form is not installed and on.');
    const { files } = fromCopy(item), name = String(req.query.name);
    if (!Object.hasOwn(files, name)) throw refuse(404, 'NOT_FOUND', 'That form has no such file.');
    res.attachment(`${item.id}-${name}`).type('application/json').send(files[name]);
  }));

  for (const action of ['install', 'on', 'off', 'remove']) app.post('/api/market/forms/' + action, run(async (req, res) => {
    const id = req.body && req.body.id;
    if (typeof id !== 'string' || !ID.test(id)) throw refuse(400, 'BAD_ITEM', 'Send the id of one form package.');
    const state = load(), mp = await market(), old = state.items.find(x => x.id === id);
    const who = { by: String(req.user && req.user.email || 'unknown').slice(0, 200), at: now().toISOString() };
    let entry = old, p = null;
    if (action === 'install') {
      if (!offeredIds(mp).includes(id)) throw refuse(404, 'NOT_OFFERED', 'The Marketplace does not offer that form. Sync first.');
      p = fromMarket(mp, id);
      entry = { id, version: p.manifest.version, draft: p.manifest.status === 'draft', title: describe(p).title, checksum: sha(p.files['manifest.json']), on: true, ...(p.manifest.links ? { links: p.manifest.links } : {}), ...who };
    } else {
      if (!old) throw refuse(404, 'NOT_INSTALLED', 'That form is not installed.');
      entry = action === 'remove' ? null : { ...old, on: action === 'on' };
    }
    // The connected analytics change with the form, all or nothing: they are checked first and saved last.
    // An analytic that another installed form also names is left alone when this one is switched off or removed.
    const links = (action === 'install' ? entry.links : old.links) || null;
    const shared = (action === 'off' || action === 'remove') && links && state.items.some(x => x.id !== id && x.on && JSON.stringify(x.links) === JSON.stringify(links));
    const commit = links && !shared ? linkedParts.prepare(env, action, links, mp, who) : null;
    if (p) {
      fs.mkdirSync(folder(entry), { recursive: true });
      for (const [name, bytes] of Object.entries(p.files)) fs.writeFileSync(path.join(folder(entry), name), bytes);
    }
    const before = JSON.parse(JSON.stringify(state));
    state.items = [...state.items.filter(x => x.id !== id), ...(entry ? [entry] : [])];
    state.history.push({ action, id, ...who });
    save(state);
    if (commit) { try { commit(); } catch (e) { save(before); throw e; } }
    res.json(view(state, mp));
  }));
}

// Installed forms that are on, each checked again from its pinned copy. Read-only.
function library(env = process.env) {
  const { dir, copies } = paths(env);
  let s; try { s = JSON.parse(fs.readFileSync(path.join(dir, 'forms.json'), 'utf8')); } catch (e) { return []; }
  return (s && Array.isArray(s.items) ? s.items : []).filter(i => i && i.on && ID.test(i.id) && /^[0-9a-f]{64}$/.test(i.checksum)).flatMap(item => {
    try {
      const p = checkPackage(item.id, name => fs.readFileSync(path.join(copies, 'form', `${item.id}.${item.checksum}`, name)));
      return sha(p.files['manifest.json']) === item.checksum ? [{ item, manifest: p.manifest, files: p.files }] : [];
    } catch (e) { return []; }
  });
}

module.exports = { register, checkPackage, describe, library };
