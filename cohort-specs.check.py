# S7.09c4c browser check (headless Chromium, real server.js, real PostgreSQL): the "Measures a cohort can feed" card under Existing Cohorts.
# Needs TEST_DATABASE_URL (a SCRATCH database; it creates and drops fhir_*_specui tables and empties `cohorts`). Run from the repo root: python3 cohort-specs.check.py
import json, os, socket, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.abspath(__file__)); DB = os.environ.get('TEST_DATABASE_URL')
if not DB: print('TEST_DATABASE_URL not set'); sys.exit(2)
ok = fail = 0
def until(pg, js, secs=15):   # polls: the page's Content-Security-Policy blocks wait_for_function
    for _ in range(secs * 10):
        if pg.evaluate(js): return
        pg.wait_for_timeout(100)
    raise TimeoutError(js)
def check(name, cond):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name)
L, S = 'http://loinc.org', 'http://snomed.info/sct'
cc = lambda s, c: {'coding': [{'system': s, 'code': c}]}
res = []
def add(i, *rs):
    res.append({'resourceType': 'Patient', 'id': i, 'gender': 'female', 'birthDate': '1970-01-01'})
    for n, r in enumerate(rs): res.append({'subject': {'reference': 'Patient/' + i}, 'id': f'{i}-r{n}', **r})
hb = {'resourceType': 'Observation', 'status': 'final', 'code': cc(L, '4548-4'), 'effectiveDateTime': '2026-11-01', 'valueQuantity': {'value': 8.1, 'unit': '%'}}
dm = {'resourceType': 'Condition', 'code': cc(S, '44054006'), 'onsetDateTime': '2020-01-01'}
add('ux1', hb, dm); add('ux2', hb); add('ux3', dm); add('ux4')
def start(demo):
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    env = dict(os.environ, DATABASE_URL=DB, DATABASE_READONLY_URL='', REQUIRE_READONLY='', PORT=str(port), IMPORT_PASSWORD='x', AUTH_DISABLED='true')
    env.pop('SLICES_DEMO', None)
    if demo: env['SLICES_DEMO'] = 'true'
    srv = subprocess.Popen(['node', 'server.js'], cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f'http://127.0.0.1:{port}'
    for _ in range(150):
        try: urllib.request.urlopen(base + '/cohort-specs-ui.js'); break
        except Exception: time.sleep(0.1)
    return srv, base
def post(base, path, body):
    q = urllib.request.Request(base + path, json.dumps(body).encode(), {'content-type': 'application/json', 'x-import-password': 'x'})
    return json.load(urllib.request.urlopen(q))
with sync_playwright() as p:
    b = p.chromium.launch()
    for mode in ('demo', 'nodemo'):
        for w in (1200, 375):
            tag = f'[{mode} {w}px] '; srv, base = start(mode == 'demo')
            try:
                post(base, '/api/import-fhir', {'batchId': 'specui', 'bundle': res})
                post(base, '/api/cohorts', {'name': 'Everyone', 'population_scope': 'batch:specui'})
                post(base, '/api/cohorts', {'name': 'First two', 'population_scope': 'batch:specui', 'criteria_sql': "patient_id IN ('ux1', 'ux2')"})
                pg = b.new_page(viewport={'width': w, 'height': 900}); errors, outside = [], []
                pg.on('pageerror', lambda e: errors.append(str(e)))
                pg.route(lambda u: not u.startswith((base, 'data:')), lambda r: r.abort())
                pg.on('request', lambda q: outside.append(q.url) if not q.url.startswith((base, 'data:', 'https://fonts.googleapis.com/', 'https://fonts.gstatic.com/')) else None)
                pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab6"]')
                pg.click('#csCard summary'); until(pg, "document.getElementById('csCohort').options.length >= 2")
                def run(name):
                    pg.select_option('#csCohort', label=name); pg.click('#csCount')
                    until(pg, "document.getElementById('csMsg').textContent.startsWith('Counted')")
                    return pg.inner_text('#csResult')
                t = run('Everyone')
                if mode == 'demo': check(tag + 'everyone: 4 patients, ready 1, partial 1, missing 2, draft, measure named', '4 patient(s)' in t and 'ready in 1, partial in 1, missing in 2' in t and '(draft)' in t and 'Days since the last HbA1c' in t)
                else: check(tag + 'everyone, no demo: missing in 4 and the hidden-draft note', 'missing in 4' in t and 'Draft content is hidden' in t)
                t = run('First two')
                if mode == 'demo': check(tag + 'criteria narrow it: 2 patients, ready 1, partial 1', '2 patient(s)' in t and 'ready in 1, partial in 1' in t and 'missing' not in t.split('Measures:')[1])
                else: check(tag + 'first two, no demo: missing in 2', '2 patient(s)' in t and 'missing in 2' in t)
                check(tag + 'plain text, one card per spec, no patient id', pg.locator('#csResult .cs-spec').count() == 1 and pg.locator('#csResult script, #csResult a, #csResult button').count() == 0 and 'ux1' not in pg.inner_text('#csCard'))
                pg.select_option('#csCohort', label='Everyone'); check(tag + 'choosing another cohort clears the result', pg.inner_text('#csResult') == '')
                pg.focus('#csCount'); pg.keyboard.press('Enter'); until(pg, "document.getElementById('csMsg').textContent.startsWith('Counted')"); check(tag + 'works by keyboard', 'patient(s)' in pg.inner_text('#csResult'))
                check(tag + 'no sideways scroll', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
                check(tag + 'no page error ' + str(errors), not errors); check(tag + 'no outside request ' + str(outside), not outside)
                pg.close()
            finally:
                srv.terminate(); srv.wait()
                subprocess.run(['psql', DB, '-qc', "DROP TABLE IF EXISTS " + ','.join(f'fhir_{t}_specui' for t in ['patient','encounter','observation','diagnosis','procedure','immunization','medication','allergy','organization']) + "; DELETE FROM cohorts;"], check=False)
    b.close()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
