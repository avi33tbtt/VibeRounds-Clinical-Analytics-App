# M19.11 (EMR plan): dm2 on the Dashboard: remove the built-in module, sync, install it from the Marketplace, run it on synthetic patients.
# PROTOTYPE. Synthetic data only. Not for clinical use. Real server.js, a REAL PostgreSQL database, headless Chromium, a real Marketplace clone.
# Run: TEST_DATABASE_URL=<throwaway database; its fhir_* tables are dropped first> MARKETPLACE_DIR=<clone> python3 market-dm2.check.py
import json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.abspath(__file__))
DB, MARKET = os.environ.get('TEST_DATABASE_URL'), os.environ.get('MARKETPLACE_DIR')
if not DB or not MARKET: print('skipped: TEST_DATABASE_URL and MARKETPLACE_DIR are both needed'); sys.exit(0)
ok = fail = 0
def check(name, cond):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name)
def until(pg, js, secs=15):   # polls: the page's Content-Security-Policy blocks wait_for_function
    end = time.time() + secs
    while time.time() < end:
        if pg.evaluate(js): return True
        time.sleep(0.25)
    return False
srv = None
def restart(port, data):
    global srv
    if srv: srv.terminate(); srv.wait()
    env = dict(os.environ, DATABASE_URL=DB, DATABASE_READONLY_URL='', PORT=str(port), IMPORT_PASSWORD='x', AUTH_DISABLED='true', MARKET_DATA_DIR=data, MARKETPLACE_DIR=MARKET)
    srv = subprocess.Popen(['node', 'server.js'], cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(200):
        try: urllib.request.urlopen(f'http://127.0.0.1:{port}/market-ui.js'); return
        except Exception: time.sleep(0.1)
    raise RuntimeError('server did not start')
def call(base, path, body=None, headers=None):
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=dict({'Content-Type': 'application/json'}, **(headers or {})))
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
def catalog_ids(base): return [a['id'] for a in call(base, '/api/analytics/catalog')[1].get('analytics', [])]
subprocess.run(['psql', DB, '-q', '-c', "DO $$ DECLARE t text; BEGIN FOR t IN SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'fhir\\_%' LOOP EXECUTE 'DROP TABLE ' || quote_ident(t) || ' CASCADE'; END LOOP; END $$"], check=True)
data = tempfile.mkdtemp(); s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
base = f'http://127.0.0.1:{port}'
with sync_playwright() as p:
    b = p.chromium.launch()
    try:
        restart(port, data)
        pg = b.new_page(viewport={'width': 1200, 'height': 850}); errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route(lambda u: not u.startswith(base), lambda r: r.abort())
        def market():
            pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab4"]'); pg.click('#mkCard summary')
            check('market card drawn', until(pg, 'document.querySelectorAll("#mkList .mk-item").length > 0'))
        def item(): return pg.locator('#mkList .mk-item', has_text='diabetes').first
        def said(t): return until(pg, f'document.getElementById("mkMsg").textContent.startsWith("{t}")', 60)
        # dm2 comes built in: remove it first, so that the install below is really exercised
        market(); item().get_by_role('button', name='Remove').click(); pg.get_by_role('button', name='Yes, remove').click(); check('built-in dm2 removed', said('Removed.'))
        restart(port, data)
        check('removed: no dm2 analytics', not [i for i in catalog_ids(base) if i.startswith('dm2_')])
        market(); pg.click('#mkSync'); check('synced', said('Synced'))
        check('dm2 offered, not installed', 'not installed' in item().inner_text())
        item().get_by_role('button', name='Install').click(); check('dm2 installed', said('Installed.'))
        check('installed by the admin, not built in', 'installed, on' in item().inner_text() and 'built in' not in item().inner_text())
        restart(port, data)
        ids = [i for i in catalog_ids(base) if i.startswith('dm2_')]; check(f'after restart: dm2 analytics in the catalog ({len(ids)})', len(ids) > 0)
        st, d = call(base, '/api/synthetic/generate', {'count': 300, 'seed': 11, 'disease': ['dm2']}); check('generate diabetes patients', st == 200 and d.get('success'))
        st, r = call(base, '/api/import-fhir', {'batchId': 'dm2data', 'bundle': d.get('bundle', d)}, {'x-import-password': 'x'}); check('import ok ' + str(r)[:80], st == 200)
        for w in (1200, 390):
            tag = f'[{w}px] '; pg.set_viewport_size({'width': w, 'height': 850})
            pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab7"]')
            check(tag + 'dm2 playbook listed', until(pg, '[...document.querySelectorAll("#dbPlaybook option")].some(o => o.value === "dm2")'))
            time.sleep(1.0)
            pg.select_option('#dbPlaybook', 'dm2'); pg.select_option('#dbMode', 'v4'); pg.click('#dbRunBtn')
            check(tag + 'run finished', until(pg, 'DASH.run && !DASH.running', 120))
            run = pg.evaluate('DASH.run.results.map(r => ({id: r.id, ok: !!r.success, rows: (r.sections || []).reduce((n, s) => n + (s.rows || []).length, 0)}))')
            print(tag + 'results:', [(r['id'], r['ok'], r['rows']) for r in run])
            check(tag + 'analytics ran, none failed', len(run) > 0 and all(r['ok'] for r in run))
            check(tag + 'results have rows', sum(1 for r in run if r['rows']) >= max(1, len(run) - 2))
            check(tag + 'summary shows diabetes patients', 'patients' in pg.inner_text('#dbScore') and 'diabetes' in pg.inner_text('#dbScore').lower())
            check(tag + 'no sideways scroll', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
            pg.screenshot(path=os.path.join(data, f'cohort-{w}.png'))
        check('no page error ' + str(errors), not errors)
    finally:
        b.close()
        if srv: srv.terminate()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
