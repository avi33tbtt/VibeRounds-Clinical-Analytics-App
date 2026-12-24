'use strict';
// Published cohort analytics (fhir/analytics/cohort-*.json) from the last verified Marketplace copy. They name analytics of an
// installed disease module; nothing is installed or run here. Shown as drafts in the "Forms and connected analytics" picker.
const { loadMarketplace } = require('./connectome/marketplace/reader');
const sync = require('./connectome/marketplace/sync');
const { paths } = require('./market-active');

function records(mp) {
  return mp.fhirFiles().filter(f => f.role === 'analytic' && /^fhir\/analytics\/cohort-[a-z0-9-]+\.json$/.test(f.path)).flatMap(f => {
    let r; try { r = mp.readJson(f.path); } catch (e) { return []; }
    if (r.format !== 'vcei-analytic/1' || r.scope !== 'cohort' || typeof r.requires !== 'string' || !Array.isArray(r.runsAs) || !r.runsAs.length) return [];
    return [{ id: `analytic:${r.id}`, draft: true, title: `Published analytic: ${String(r.title || r.id)}`, module: r.requires, only: r.runsAs.map(String), missing: [].concat(r.missing || []).join('; ') }];
  });
}

async function published(env = process.env) {
  const cur = sync.current(paths(env).cache);
  if (!cur) return [];
  try { return records(await loadMarketplace(cur.dir)); } catch (e) { return []; }   // unverified copy: list nothing
}

module.exports = { records, published };
