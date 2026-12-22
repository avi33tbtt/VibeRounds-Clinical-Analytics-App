'use strict';
// S3.11b: Marketplace install routes for the Cohort app (disease modules). PROTOTYPE. Synthetic data only. Admin only (security.js ROUTE_PERMISSIONS: market:admin).
//   GET  /api/market/items    what the last synced Marketplace offers, and what is installed (read again and checked on every call)
//   POST /api/market/sync     the admin asks for a sync from the Marketplace; nothing syncs by itself
//   POST /api/market/install  { kind, id }  install one offered disease module (checksum checked again; copy kept; who and when recorded)
//   POST /api/market/on | /off | /remove   { kind, id }
// What is offered is read only from the last verified snapshot (connectome/marketplace/sync.js writes it, reader.js checks every listed file by sha256).
// A snapshot that fails its check stops the read: the answer is MARKET_UNVERIFIED with fixed text and the installed list is not touched.
// An Update (S6.05) only reports newer versions; no route here installs or changes anything except on an admin's request.
// Audit (security.js): action only (market.sync, market.install, market.on, market.off, market.remove); no body is kept.
// Environment: MARKET_DATA_DIR (default ./data/market: installed.json, copies/, cache/), MARKETPLACE_DIR (a local clone to sync from; else the default web sources).
// Self-test: node --test test/market-routes.test.js

const { loadMarketplace, MarketplaceError } = require('./connectome/marketplace/reader');
const sync = require('./connectome/marketplace/sync');
const M = require('./market-install');
const { paths } = require('./market-active');

const ID = /^[a-z0-9][a-z0-9.-]*$/;
const UNREACHABLE = new Set(['fetch-failed', 'http-error', 'missing', 'no-source']);   // sync.js's own set plus no-source (every source skipped)
const TEXT = {
  unverified: [409, 'MARKET_UNVERIFIED', 'The Marketplace copy failed its checksum check. Nothing was changed.'],
  unreachable: [502, 'MARKET_UNREACHABLE', 'The Marketplace could not be reached. Nothing was changed.'],
  none: [409, 'MARKET_NOT_SYNCED', 'No Marketplace copy yet. Ask for a sync first.'],
  damaged: [500, 'INSTALLED_DAMAGED', 'The installed list is damaged. Nothing was changed.'],
  item: [400, 'BAD_ITEM', 'Send the kind (module) and the id of one item.'],
  'not-offered': [404, 'NOT_OFFERED', 'The Marketplace does not offer that item to the Cohort app.'],
  'not-installed': [404, 'NOT_INSTALLED', 'That item is not installed.'],
  'checksum-mismatch': [409, 'MARKET_UNVERIFIED', 'The Marketplace copy failed its checksum check. Nothing was changed.']
};
const fail = (res, k) => { const [s, c, e] = TEXT[k]; return res.status(s).json({ success: false, code: c, error: e }); };
class Refuse extends Error { constructor(k) { super(k); this.key = k; } }

function register(app, { env = process.env, now = () => new Date(), syncFrom = sync.syncFrom, startProblems = () => require('./disease-module').startup().errors, reload = () => require('./disease-module').reload(env) } = {}) {
  const { file, copies, cache } = paths(env);
  let queue = Promise.resolve();   // one change at a time
  const exclusive = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

  const readInstalled = () => { try { return M.loadInstalled(file); } catch (e) { throw new Refuse('damaged'); } };
  async function readMarket() {
    const cur = sync.current(cache);
    if (!cur) throw new Refuse('none');
    try { return await loadMarketplace(cur.dir); } catch (e) { if (e instanceof MarketplaceError) throw new Refuse('unverified'); throw e; }
  }
  // Saves the list and puts it into use. `applied: false` means it is saved but needs a server restart.
  const apply = next => { M.saveInstalled(file, next); try { reload(); return true; } catch (e) { console.warn(`[marketplace] reload failed: ${e.message}`); return false; } };
  const who = req => ({ by: String(req.user && req.user.email || 'unknown').slice(0, 200), at: now().toISOString() });
  const item = body => { const b = body || {}; if (!M.KINDS.includes(b.kind) || typeof b.id !== 'string' || !ID.test(b.id)) throw new Refuse('item'); return { kind: b.kind, id: b.id }; };
  const view = (state, mp) => ({ installed: state.items, offered: mp ? M.offered(mp).map(o => { const i = state.items.find(x => x.kind === o.kind && x.id === o.id); return { ...o, installed: !!i, on: i ? i.on : false, pinnedChecksum: i ? i.checksum : null, newerOffered: !!i && i.checksum !== o.checksum }; }) : [] });
  const run = (handler) => async (req, res) => {
    try { await exclusive(() => handler(req, res)); }
    catch (e) {
      if (e instanceof Refuse) return fail(res, e.key);
      if (e && TEXT[e.code]) return fail(res, e.code);
      return res.status(500).json({ success: false, code: 'MARKET_ERROR', error: 'The request could not be completed. Nothing was changed.' });
    }
  };

  app.get('/api/market/items', run(async (req, res) => {
    const state = readInstalled();
    let mp; try { mp = await readMarket(); } catch (e) { if (e instanceof Refuse && e.key !== 'damaged') return res.status(TEXT[e.key][0]).json({ success: false, code: TEXT[e.key][1], error: TEXT[e.key][2], installed: state.items, problems: startProblems() }); throw e; }
    res.json({ success: true, ...view(state, mp), problems: startProblems() });
  }));

  app.post('/api/market/sync', run(async (req, res) => {
    const state = readInstalled();
    const sources = env.MARKETPLACE_DIR ? [{ kind: 'local', dir: env.MARKETPLACE_DIR }] : sync.DEFAULT_SOURCES;
    let r;
    try { r = await syncFrom(sources, { cacheDir: cache, now }); }
    catch (e) {
      const f = (e && e.failures) || [];
      if (e instanceof MarketplaceError && f.length && f.every(x => UNREACHABLE.has(x.code))) throw new Refuse('unreachable');
      if (e instanceof MarketplaceError) throw new Refuse('unverified');
      throw new Refuse('unreachable');
    }
    res.json({ success: true, status: r.status, ...view(state, await readMarket()) });
  }));

  app.post('/api/market/install', run(async (req, res) => {
    const it = item(req.body), state = readInstalled(), mp = await readMarket();
    const next = M.installItem(state, mp, it, who(req), { copiesDir: copies });
    const applied = next === state || apply(next);
    res.json({ success: true, applied, ...view(next, mp) });
  }));

  const change = (name, fn) => app.post('/api/market/' + name, run(async (req, res) => {
    const it = item(req.body), state = readInstalled();
    const next = fn(state, it, who(req));
    const applied = next === state || apply(next);
    let mp = null; try { mp = await readMarket(); } catch (e) { /* the change is local; the offered list is shown again by GET */ }
    res.json({ success: true, applied, ...view(next, mp) });
  }));
  change('on', (s, it, w) => M.setOn(s, it, true, w));
  change('off', (s, it, w) => M.setOn(s, it, false, w));
  change('remove', (s, it, w) => M.removeItem(s, it, w));
}

module.exports = { register, TEXT };
