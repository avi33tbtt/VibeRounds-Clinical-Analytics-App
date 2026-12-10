'use strict';
// Where the Marketplace installs live (S3.11b). PROTOTYPE. Synthetic data only.
//   paths(env) -> { dir, file, copies, cache }   the installed list, the pinned copies and the synced snapshot (MARKET_DATA_DIR, default ./data/market)
//   active(env) -> { items: [{ item, content }], problems: [{ id, error }] }   only modules that are ON, from the pinned copies (S3.11c2b).
// A damaged list gives no items and one problem; a missing list means nothing is installed. Read once at server start (disease-module.js startup).
const path = require('path');
const M = require('./market-install');

function paths(env = process.env) {
  const dir = env.MARKET_DATA_DIR || path.join(__dirname, 'data', 'market');
  return { dir, file: path.join(dir, 'installed.json'), copies: path.join(dir, 'copies'), cache: path.join(dir, 'cache') };
}

function active(env = process.env) {
  const p = paths(env);
  let state;
  try { state = M.loadInstalled(p.file); } catch (e) { return { items: [], problems: [{ id: 'installed list', error: 'the installed list is damaged; no installed module is used' }] }; }
  return M.activeItems(state, p.copies);
}

module.exports = { paths, active };
