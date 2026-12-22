# (Since task L1 a change applies at once; it must also survive a restart.)
# Browser check for S3.11c2c: headless Chromium on the real server.js (sign-in off, no database, a test Marketplace in a temp folder).
# A module is installed, switched off and on and removed with the card; after each server restart the page shows it or not. Run: python3 market-use.check.py
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.abspath(__file__))
def until(pg, js, arg=None, timeout=15000):   # polls: the page's Content-Security-Policy can make wait_for_function fail
    for _ in range(timeout // 100):
        if pg.evaluate(js, arg): return
        pg.wait_for_timeout(100)
    raise TimeoutError(js)
TITLE, GROUP = 'Hypertension from the market', 'Disease: Hypertension from the market'
CKD, CKD_GROUP = 'Chronic kidney disease', 'Disease: Chronic kidney disease'
ok = fail = 0
def check(name, cond):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name)
def market():
    src = tempfile.mkdtemp(); os.makedirs(os.path.join(src, 'fhir/cohort/modules'))
    builtin = lambda k: json.loads(subprocess.check_output(['node', '-e', "console.log(JSON.stringify(require('./disease-rules').readBuiltin(process.argv[1])))", k], cwd=root))   # S34.08d2: the joined profile, split or not
    m = builtin('htn'); m.update(key='htn-extra', title=TITLE)
    files = []
    for name, b in (('htn-extra', json.dumps(m).encode()), ('ckd', json.dumps(builtin('ckd'), indent=2).encode())):   # S13.06b3: the Marketplace also offers CKD
        p = f'fhir/cohort/modules/{name}.json'; open(os.path.join(src, p), 'wb').write(b)
        files.append({'path': p, 'role': 'disease-module', 'sha256': hashlib.sha256(b).hexdigest(), 'bytes': len(b)})
    json.dump({'format': 'ccis-market/1', 'entries': []}, open(os.path.join(src, 'index.json'), 'w'))
    json.dump({'format': 'vibe-market-fhir/1', 'files': files}, open(os.path.join(src, 'fhir/manifest.json'), 'w'))
    return src
srv = None
def restart(port, src, data):
    global srv
    if srv: srv.terminate(); srv.wait()
    env = dict(os.environ, DATABASE_URL='postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL='', PORT=str(port), IMPORT_PASSWORD='x',
               AUTH_DISABLED='true', MARKET_DATA_DIR=data, MARKETPLACE_DIR=src)
    srv = subprocess.Popen(['node', 'server.js'], cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(150):
        try: urllib.request.urlopen(f'http://127.0.0.1:{port}/market-ui.js'); return
        except Exception: time.sleep(0.1)
    raise RuntimeError('server did not start')
def groups(pg): return pg.evaluate('[...document.querySelectorAll("#anSelect optgroup")].map(g => g.label)')
def msg(pg, part): until(pg, 't => document.getElementById("mkMsg").textContent.includes(t)', arg=part)
with sync_playwright() as p:
    b = p.chromium.launch()
    try:
        for w in (1200, 375):
            tag = f'[{w}px] '; src, data = market(), tempfile.mkdtemp()
            s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
            base = f'http://127.0.0.1:{port}'; restart(port, src, data)
            pg = b.new_page(viewport={'width': w, 'height': 850}); errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.route(lambda u: not u.startswith(base), lambda r: r.abort())
            def load():
                pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab6"]')
                until(pg, 'document.querySelectorAll("#anSelect optgroup").length > 0', timeout=15000)
            def card():
                pg.click('.tab[data-tab="tab4"]')
                if not pg.evaluate('document.getElementById("mkCard").open'): pg.click('#mkCard summary')
                msg(pg, 'Read from')
            def mine(which=TITLE): return pg.locator('#mkList .mk-item', has_text=which)
            def press(name, said, which=TITLE):
                mine(which).get_by_role('button', name=name, exact=True).click(); msg(pg, said)
                check(tag + name + ' applies with no restart note', 'restart' not in pg.inner_text('#mkMsg'))
            def step(label, shown):   # changed at once (task L1), and still so after a restart
                load(); check(tag + label + (': listed' if shown else ': not listed') + ' at once', (GROUP in groups(pg)) == shown)
                restart(port, src, data); load()
                check(tag + label + (': listed' if shown else ': not listed') + ' after restart', (GROUP in groups(pg)) == shown)
                check(tag + label + ': built-in HTN still listed', 'Disease: Hypertension' in groups(pg))
                groups_now[0] = groups(pg)
            load(); groups_now = [groups(pg)]
            check(tag + 'not listed at first', GROUP not in groups_now[0])
            pg.click('.tab[data-tab="tab4"]'); pg.click('#mkCard summary'); msg(pg, 'sync'); pg.click('#mkSync'); msg(pg, 'Synced')
            press('Install', 'Installed.'); step('install', True)
            card(); press('Off', 'Switched off.'); step('off', False)
            card(); press('On', 'Switched on.'); step('on', True)
            card(); mine().get_by_role('button', name='Remove', exact=True).click(); pg.get_by_role('button', name='Yes, remove').click(); msg(pg, 'Removed.'); step('remove', False)
            # S13.06b3: a built-in is removed with the same card, is gone after the restart, and installed again from the Marketplace it is back
            check(tag + 'built-in CKD listed at first', CKD_GROUP in groups(pg))
            card(); mine(CKD).get_by_role('button', name='Remove', exact=True).click(); pg.get_by_role('button', name='Yes, remove').click(); msg(pg, 'Removed.')
            load(); check(tag + 'CKD removed: gone at once', CKD_GROUP not in groups(pg))
            restart(port, src, data); load(); check(tag + 'CKD removed: gone after the restart', CKD_GROUP not in groups(pg) and 'Disease: Hypertension' in groups(pg))
            restart(port, src, data); load(); check(tag + 'CKD stays removed after another restart', CKD_GROUP not in groups(pg))
            card(); press('Install', 'Installed.', CKD)
            load(); check(tag + 'CKD installed again: listed at once', CKD_GROUP in groups(pg))
            restart(port, src, data); load(); check(tag + 'CKD installed again from the Marketplace: back after the restart', CKD_GROUP in groups(pg))
            # an altered installed copy is left out at the next start, and the card says so
            card(); press('Install', 'Installed.')
            d = os.path.join(data, 'copies/module'); open(os.path.join(d, [f for f in os.listdir(d) if f.startswith('htn-extra')][0]), 'a').write(' ')
            restart(port, src, data); load(); check(tag + 'altered copy: not listed', GROUP not in groups(pg))
            card(); check(tag + 'altered copy: said on the card', 'Not used: htn-extra' in pg.inner_text('#mkList'))
            check(tag + 'card fits', pg.evaluate('document.getElementById("mkCard").getBoundingClientRect().right <= window.innerWidth + 1'))
            check(tag + 'no page error ' + str(errors), not errors)
            pg.close()
    finally:
        if srv: srv.terminate()
        b.close()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
