'use strict';
// Cohort app side of a VCEI form's connected analytics: links.cohort = { module }, installed (with its rule pack) through market-install.js.
const M = require('./market-install');
const { paths } = require('./market-active');

const idOf = links => (links && links.cohort ? links.cohort.module : null);
const find = (state, id) => state.items.find(x => x.kind === 'module' && x.id === id);

const describe = links => (idOf(links) ? `Connected cohort analytics: ${idOf(links)}.` : links ? 'No connected cohort analytics.' : undefined);

function stale(env, links, mp) {
  try {
    const id = idOf(links); if (!id) return false;
    const have = find(M.loadInstalled(paths(env).file), id), o = M.offered(mp).find(x => x.id === id);
    return !!o && (!have || have.checksum !== o.checksum);
  } catch (e) { return false; }
}

// Checks everything first and returns the function that saves and reloads; throws with nothing changed.
function prepare(env, action, links, mp, who) {
  const id = idOf(links);
  if (!id) return null;
  const { file, copies } = paths(env), state = M.loadInstalled(file), it = { kind: 'module', id };
  let next = state;
  if (action === 'install') {
    try { next = M.setOn(M.installItem(state, mp, it, who, { copiesDir: copies }), it, true, who); }
    catch (e) { throw Object.assign(new Error(`The connected module "${id}" could not be installed. Nothing was changed.`), { status: 409, code: 'LINKED_MISSING' }); }
  } else if (find(state, id)) next = action === 'remove' ? M.removeItem(state, it, who) : M.setOn(state, it, action === 'on', who);
  if (next === state) return null;
  return () => {
    M.saveInstalled(file, next);
    try { require('./disease-module').reload(env); } catch (e) { console.warn(`[marketplace] reload failed: ${e.message}`); }   // saved; applies at the next start
  };
}

module.exports = { describe, stale, prepare };
