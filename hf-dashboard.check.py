# Browser check for S13.07c: heart failure on the Dashboard tab. PROTOTYPE. Synthetic data only.
# Real server.js, a REAL PostgreSQL database, headless Chromium, the real Marketplace clone as the source.
# 1 clean app: no heart failure (no generator, no analytics, no playbook); 2 install from the Marketplace and restart: the playbook is listed,
# generated patients fill its analytics; 3 remove and restart: gone again (the imported rows stay, the disease does not).
# Needs: TEST_DATABASE_URL (a throwaway database; its fhir_* tables are dropped first) and MARKETPLACE_DIR (a Marketplace clone with the heart failure module).
# Run: TEST_DATABASE_URL=postgres://user:password@127.0.0.1:5432/db MARKETPLACE_DIR=/path/to/Vibe-Rounds---Marketplace python3 hf-dashboard.check.py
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
        def playbooks():
            pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab7"]')
            check('playbook list drawn', until(pg, 'document.getElementById("dbPlaybook").options.length > 5'))
            time.sleep(1.0)   # the list is drawn again once the catalog has loaded
            return pg.evaluate('[...document.querySelectorAll("#dbPlaybook option")].map(o => o.textContent)')
        # 1. clean app, with ordinary data in it so the dashboard can run
        st, d = call(base, '/api/synthetic/diseases'); check('clean: generator does not offer hf', st == 200 and 'hf' not in json.dumps(d))
        st, d = call(base, '/api/synthetic/generate', {'count': 300, 'seed': 7, 'disease': ['hf']}); check('clean: generate hf is refused in words', st == 400 and 'Install the disease first' in d.get('error', ''))
        st, d = call(base, '/api/synthetic/generate', {'count': 300, 'seed': 7, 'disease': True}); check('clean: ordinary generate works', st == 200 and d.get('success'))
        st, r = call(base, '/api/import-fhir', {'batchId': 'plain', 'bundle': d.get('bundle', d)}, {'x-import-password': 'x'}); check('clean: import ok ' + str(r)[:80], st == 200)
        check('clean: no hf analytics in the catalog', not [i for i in catalog_ids(base) if i.startswith('hf_')] and len(catalog_ids(base)) > 10)
        names = playbooks(); check('clean: no heart failure playbook ' + str(names), not any('Heart failure' in n for n in names) and 'Disease: Hypertension' in names)
        # 2. install from the Marketplace, restart
        st, r = call(base, '/api/market/sync', {}); check('sync ok', st == 200 and r.get('success'))
        items = [i for i in r.get('items', r.get('offered', [])) if 'hf' in json.dumps(i)] if isinstance(r, dict) else []
        kind = (items[0].get('kind') if items else None) or 'disease-module'
        st, r = call(base, '/api/market/install', {'kind': kind, 'id': 'hf'}); check('install hf ' + str(r)[:120], st == 200 and r.get('success'))
        names = playbooks(); check('installed, before restart: still unchanged', not any('Heart failure' in n for n in names))
        restart(port, data)
        st, d = call(base, '/api/synthetic/diseases'); check('installed: generator offers hf', 'hf' in json.dumps(d))
        names = playbooks(); check('installed: playbook listed ' + str(names), 'Disease: Heart failure' in names)
        st, d = call(base, '/api/synthetic/generate', {'count': 400, 'seed': 11, 'disease': ['hf']}); check('installed: generate hf', st == 200 and d.get('success'))
        st, r = call(base, '/api/import-fhir', {'batchId': 'hfdata', 'bundle': d.get('bundle', d)}, {'x-import-password': 'x'}); check('installed: import ok ' + str(r)[:80], st == 200)
        pg.reload(wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab7"]')
        check('hf option appears', until(pg, '[...document.querySelectorAll("#dbPlaybook option")].some(o => o.value === "hf")'))
        pg.select_option('#dbPlaybook', 'hf'); pg.select_option('#dbMode', 'v4')
        check('playbook text', '7 analytics' in pg.inner_text('#dbPlaybookDesc'))
        pg.click('#dbRunBtn')
        check('run finished', until(pg, 'DASH.run && !DASH.running', 120))
        run = pg.evaluate('DASH.run.results.map(r => ({id: r.id, ok: r.success, sections: (r.sections || []).map(s => [s.name, (s.rows || []).length])}))')
        check('all 7 hf analytics ran, none failed ' + str(run)[:300], len(run) == 7 and all(r['ok'] for r in run))
        ov = pg.evaluate('(() => { const r = DASH.run.results.find(x => x.id === "hf_overview"); const s = (r.sections || []).find(x => x.name === "denominator"); return s && s.rows[0] ? Number(s.rows[0].patients) : 0; })()')
        check(f'hf cohort has patients ({ov})', ov > 0)
        filled = pg.evaluate('DASH.run.results.filter(r => (r.sections || []).some(s => (s.rows || []).length)).length')
        check(f'analytics have rows ({filled} of 7)', filled >= 5)
        check('disease summary shows heart failure', 'Heart failure: patients' in pg.inner_text('#dbScore'))
        pg.screenshot(path='/tmp/hf-dashboard.png', full_page=False)
        # 3. remove, restart
        st, r = call(base, '/api/market/remove', {'kind': kind, 'id': 'hf'}); check('remove hf', st == 200 and r.get('success'))
        restart(port, data)
        check('removed: no hf analytics', not [i for i in catalog_ids(base) if i.startswith('hf_')])
        st, d = call(base, '/api/synthetic/generate', {'count': 50, 'seed': 1, 'disease': ['hf']}); check('removed: generate hf refused', st == 400)
        names = playbooks(); check('removed: no heart failure playbook ' + str(names), not any('Heart failure' in n for n in names))
        check('no page error ' + str(errors), not errors)
    finally:
        if srv: srv.terminate()
        b.close()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
