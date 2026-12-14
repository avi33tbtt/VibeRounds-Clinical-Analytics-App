'use strict';
// Where the Marketplace installs live (S3.11b). PROTOTYPE. Synthetic data only.
//   paths(env) -> { dir, file, copies, cache }   the installed list, the pinned copies and the synced snapshot (MARKET_DATA_DIR, default ./data/market)
//   active(env) -> { items: [{ item, content }], problems: [{ id, error }], seeded: [id] }   only modules that are ON, from the pinned copies (S3.11c2b); `seeded` = built-ins that
//                  became installed items (S13.06b): the loader leaves their built-in files out, so a removed one is gone.
//   ensureDefaults(env, dir) -> ids newly seeded   (S13.06b2) makes each built-in file of disease-modules/ an installed item, once per id (market-install.js seedDefaults). server.js calls it
//                  before anything loads the modules; nothing else does, so tests and other tools leave data/ alone. A damaged installed list is not touched (the built-ins then load as before).
// A damaged list gives no items and one problem; a missing list means nothing is installed. Read once at server start (disease-module.js startup).
const fs = require('fs');
const path = require('path');
const M = require('./market-install');

function paths(env = process.env) {
  const dir = env.MARKET_DATA_DIR || path.join(__dirname, 'data', 'market');
  return { dir, file: path.join(dir, 'installed.json'), copies: path.join(dir, 'copies'), cache: path.join(dir, 'cache') };
}

function ensureDefaults(env = process.env, dir = path.join(__dirname, 'disease-modules')) {
  const p = paths(env);
  let state; try { state = M.loadInstalled(p.file); } catch (e) { console.warn('[marketplace] the installed list is damaged; built-in modules are not seeded'); return []; }
  const packOf = id => { const f = path.join(dir, 'rules', `${id}.rules.json`); return fs.existsSync(f) ? fs.readFileSync(f) : undefined; };   // S34.08d1: a version 2 built-in sits beside rules/<id>.rules.json
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_')).sort().map(f => { const id = f.replace(/\.json$/, ''), rulesBytes = packOf(id); return { id, bytes: fs.readFileSync(path.join(dir, f)), ...(rulesBytes ? { rulesBytes } : {}) }; }) : [];
  const next = M.seedDefaults(state, files, { by: 'built-in', at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }, { copiesDir: p.copies });
  if (next === state) return [];
  M.saveInstalled(p.file, next);
  return M.seededIds(next).filter(id => !M.seededIds(state).includes(id));
}

function active(env = process.env) {
  const p = paths(env);
  let state;
  try { state = M.loadInstalled(p.file); } catch (e) { return { items: [], problems: [{ id: 'installed list', error: 'the installed list is damaged; no installed module is used' }] }; }
  return { ...M.activeItems(state, p.copies), seeded: M.seededIds(state) };
}

module.exports = { paths, active, ensureDefaults };
