const base = 'http://127.0.0.1:3001';
(async () => {
  const g = await (await fetch(base + '/api/synthetic/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ count: 400, seed: 11, years: 3, endDate: '2026-12-01', inpatient: true }) })).json();
  console.log('gen keys', Object.keys(g));
  const bundle = g.bundle || g.data || g;
  const r = await fetch(base + '/api/import-fhir', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-import-password': 'pw' }, body: JSON.stringify({ batchId: 'demo', bundle }) });
  console.log('import', r.status, (await r.text()).slice(0, 300));
})();
(async () => { await new Promise(r => setTimeout(r, 4000));
  const r = await fetch(base + '/api/snomed/hierarchy/load', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-import-password': 'pw' }, body: JSON.stringify({ format: 'demo' }) });
  console.log('demo hierarchy', r.status, (await r.text()).slice(0, 160)); })();
