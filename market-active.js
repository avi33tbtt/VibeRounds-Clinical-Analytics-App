'use strict';
// Where the Marketplace installs live (S3.11b). PROTOTYPE. Synthetic data only.
//   paths(env) -> { dir, file, copies, cache }   the installed list, the pinned copies and the synced snapshot (MARKET_DATA_DIR, default ./data/market)
// What the app uses from the installs (only modules that are ON) comes in S3.11c2b, after the owner chooses how a change takes effect (S3.11c2a).
const path = require('path');

function paths(env = process.env) {
  const dir = env.MARKET_DATA_DIR || path.join(__dirname, 'data', 'market');
  return { dir, file: path.join(dir, 'installed.json'), copies: path.join(dir, 'copies'), cache: path.join(dir, 'cache') };
}

module.exports = { paths };
