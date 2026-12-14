# Browser check for S3.11c1: headless Chromium on the real server.js (sign-in off, no database, a small Marketplace in a temp folder).
# The non-admin answer is simulated (403); the real 403 is covered by market-routes.test.js. Run: python3 market-ui.check.py
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.abspath(__file__))
def until(pg, js, arg=None, timeout=15000):   # polls: the page's Content-Security-Policy can make wait_for_function fail
    for _ in range(timeout // 100):
        if pg.evaluate(js, arg): return
        pg.wait_for_timeout(100)
    raise TimeoutError(js)
ok = fail = 0
def check(name, cond):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name)
def start():
    src, data = tempfile.mkdtemp(), tempfile.mkdtemp(); files = []
    os.makedirs(os.path.join(src, 'fhir/cohort/modules'))
    for key, title, status in (('htn', 'Hypertension', 'demo'), ('dm2', 'Type 2 diabetes', 'demo'), ('ckd', 'Chronic kidney disease', 'demo')):
        p = f'fhir/cohort/modules/{key}.json'
        b = json.dumps({'key': key, 'title': title, 'status': status, 'version': '0.1.0'}).encode()
        open(os.path.join(src, p), 'wb').write(b)
        files.append({'path': p, 'role': 'disease-module', 'sha256': hashlib.sha256(b).hexdigest(), 'bytes': len(b)})
    json.dump({'format': 'ccis-market/1', 'entries': []}, open(os.path.join(src, 'index.json'), 'w'))
    json.dump({'format': 'vibe-market-fhir/1', 'files': files}, open(os.path.join(src, 'fhir/manifest.json'), 'w'))
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    env = dict(os.environ, DATABASE_URL='postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL='', PORT=str(port), IMPORT_PASSWORD='x',
               AUTH_DISABLED='true', MARKET_DATA_DIR=data, MARKETPLACE_DIR=src)
    srv = subprocess.Popen(['node', 'server.js'], cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f'http://127.0.0.1:{port}'
    for _ in range(150):
        try: urllib.request.urlopen(base + '/market-ui.js'); break
        except Exception: time.sleep(0.1)
    return srv, base, data
def msg(pg, part): until(pg, 't => document.getElementById("mkMsg").textContent.includes(t)', arg=part)
with sync_playwright() as p:
    b = p.chromium.launch()
    for w in (1200, 375):
        tag = f'[{w}px] '; srv, base, data = start()
        try:
            pg = b.new_page(viewport={'width': w, 'height': 850}); errors, outside = [], []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('request', lambda q: outside.append(q.url) if not q.url.startswith((base, 'data:')) else None)
            pg.route(lambda u: not u.startswith(base), lambda r: r.abort())
            def opened():
                pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab4"]'); pg.click('#mkCard summary')
            opened(); msg(pg, 'sync')
            inst = os.path.join(data, 'installed.json'); items = pg.locator('#mkList .mk-item')
            def item(): return pg.locator('#mkList .mk-item', has_text='Type 2 diabetes')
            def overflow(): return pg.evaluate('(() => { const c = document.getElementById("mkCard"); return c.scrollWidth > c.clientWidth + 1 || c.getBoundingClientRect().right > window.innerWidth + 1; })()')
            def kid(): return pg.locator('#mkList .mk-item', has_text='Chronic kidney disease')
            # S13.06b3: the four built-ins are installed from the first start, before any sync
            check(tag + 'four built-ins shown as installed, built in', items.count() == 4 and pg.inner_text('#mkList').count('built in') == 4 and 'installed, on' in kid().inner_text() and os.path.exists(inst))
            check(tag + 'not synced: told to Sync', 'Press Sync' in pg.inner_text('#mkList'))
            kid().get_by_role('button', name='Remove').click()
            check(tag + 'remove asks first', pg.get_by_role('button', name='Yes, remove').count() == 1 and 'installed, on' in kid().inner_text())
            pg.get_by_role('button', name='Cancel').click(); check(tag + 'cancel keeps it', items.count() == 4)
            kid().get_by_role('button', name='Remove').click(); pg.get_by_role('button', name='Yes, remove').click(); msg(pg, 'Removed.')
            check(tag + 'CKD removed, said it can be installed again', items.count() == 3 and kid().count() == 0 and 'installed again' in pg.inner_text('#mkMsg'))
            pg.click('#mkSync'); msg(pg, 'Synced')
            check(tag + 'CKD offered again, not installed', 'not installed' in kid().inner_text() and kid().get_by_role('button', name='Install').count() == 1)
            kid().get_by_role('button', name='Install').focus(); pg.keyboard.press('Enter'); msg(pg, 'Installed.')
            check(tag + 'installed again by keyboard, by the admin now', 'installed, on' in kid().inner_text() and 'built in' not in kid().inner_text())
            item().get_by_role('button', name='Off').click(); msg(pg, 'Switched off.'); check(tag + 'off', 'installed, off' in item().inner_text())
            item().get_by_role('button', name='On', exact=True).click(); msg(pg, 'Switched on.'); check(tag + 'on', 'installed, on' in item().inner_text())
            check(tag + 'card fits', not overflow())
            snap = os.path.join(data, 'cache/marketplace'); f = os.path.join(snap, os.listdir(snap)[0], 'fhir/cohort/modules/htn.json')
            good, before = open(f).read(), open(inst).read(); open(f, 'a').write(' ')
            pg.click('#mkRefresh'); msg(pg, 'checksum')
            check(tag + 'tampered refused in words', 'Nothing was changed' in pg.inner_text('#mkMsg') and pg.get_by_role('button', name='Install').count() == 0 and items.count() == 4)
            check(tag + 'installed list unchanged', open(inst).read() == before)
            check(tag + 'card fits (refused)', not overflow())
            open(f, 'w').write(good); pg.click('#mkRefresh'); msg(pg, 'Read from')
            item().get_by_role('button', name='Remove').click(); pg.get_by_role('button', name='Yes, remove').click(); msg(pg, 'Removed.')
            check(tag + 'DM2 removed', 'not installed' in item().inner_text())
            pg.route('**/api/market/items', lambda r: r.fulfill(status=403, content_type='application/json', body='{"success":false}'))
            pg.click('#mkRefresh'); msg(pg, 'administrator'); check(tag + 'non-admin told in words', items.count() == 0)
            check(tag + 'no page error ' + str(errors), not errors)
            print(tag + 'outside requests:', sorted(set(outside)))
            pg.close()
        finally: srv.terminate()
    b.close()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
