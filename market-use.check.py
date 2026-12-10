# Browser check for S3.11c2c: headless Chromium on the real server.js (sign-in off, no database, a test Marketplace in a temp folder).
# A module is installed, switched off and on and removed with the card; after each server restart the page shows it or not. Run: python3 market-use.check.py
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.abspath(__file__))
TITLE, GROUP = 'Hypertension from the market', 'Disease: Hypertension from the market'
ok = fail = 0
def check(name, cond):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name)
def market():
    src = tempfile.mkdtemp(); os.makedirs(os.path.join(src, 'fhir/cohort/modules'))
    m = json.load(open(os.path.join(root, 'disease-modules/htn.json'))); m.update(key='htn-extra', title=TITLE)
    b = json.dumps(m).encode(); p = 'fhir/cohort/modules/htn-extra.json'; open(os.path.join(src, p), 'wb').write(b)
    json.dump({'format': 'ccis-market/1', 'entries': []}, open(os.path.join(src, 'index.json'), 'w'))
    json.dump({'format': 'vibe-market-fhir/1', 'files': [{'path': p, 'role': 'disease-module', 'sha256': hashlib.sha256(b).hexdigest(), 'bytes': len(b)}]}, open(os.path.join(src, 'fhir/manifest.json'), 'w'))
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
def msg(pg, part): pg.wait_for_function('t => document.getElementById("mkMsg").textContent.includes(t)', arg=part)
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
                pg.wait_for_function('document.querySelectorAll("#anSelect optgroup").length > 0', timeout=15000)
            def card():
                pg.click('.tab[data-tab="tab4"]')
                if not pg.evaluate('document.getElementById("mkCard").open'): pg.click('#mkCard summary')
                msg(pg, 'Read from')
            def press(name, said):
                pg.locator('#mkList .mk-item').get_by_role('button', name=name, exact=True).click(); msg(pg, said)
                check(tag + name + ' says a restart is needed', 'after the server restarts' in pg.inner_text('#mkMsg'))
            def step(label, shown):   # unchanged before the restart, changed after it
                before = GROUP in groups_now[0]
                load(); check(tag + label + ': unchanged before restart', (GROUP in groups(pg)) == before)
                restart(port, src, data); load(); got = GROUP in groups(pg)
                check(tag + label + (': listed' if shown else ': not listed') + ' after restart', got == shown)
                check(tag + label + ': built-in HTN still listed', 'Disease: Hypertension' in groups(pg))
                groups_now[0] = groups(pg)
            load(); groups_now = [groups(pg)]
            check(tag + 'not listed at first', GROUP not in groups_now[0])
            pg.click('.tab[data-tab="tab4"]'); pg.click('#mkCard summary'); msg(pg, 'sync'); pg.click('#mkSync'); msg(pg, 'Synced')
            press('Install', 'Installed.'); step('install', True)
            card(); press('Off', 'Switched off.'); step('off', False)
            card(); press('On', 'Switched on.'); step('on', True)
            card(); pg.get_by_role('button', name='Remove', exact=True).click(); pg.get_by_role('button', name='Yes, remove').click(); msg(pg, 'Removed.'); step('remove', False)
            # an altered installed copy is left out at the next start, and the card says so
            card(); press('Install', 'Installed.')
            d = os.path.join(data, 'copies/module'); open(os.path.join(d, os.listdir(d)[0]), 'a').write(' ')
            restart(port, src, data); load(); check(tag + 'altered copy: not listed', GROUP not in groups(pg))
            card(); check(tag + 'altered copy: said on the card', 'Not used since the server started: htn-extra' in pg.inner_text('#mkList'))
            check(tag + 'card fits', pg.evaluate('document.getElementById("mkCard").getBoundingClientRect().right <= window.innerWidth + 1'))
            check(tag + 'no page error ' + str(errors), not errors)
            pg.close()
    finally:
        if srv: srv.terminate()
        b.close()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
