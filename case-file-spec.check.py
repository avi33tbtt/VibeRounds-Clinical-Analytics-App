# S7.09c3 browser check (headless Chromium, real server.js, sign-in off, no database): the "Measures the checked files can feed" block of the Check case files card.
# Run from the repo root: python3 case-file-spec.check.py        PROTOTYPE. Synthetic data only.
import os, socket, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.abspath(__file__))
fx = lambda n: os.path.join(root, 'fixtures', 'emr-bundles', n + '.json')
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
def start(demo):
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    env = dict(os.environ, DATABASE_URL='postgres://u:p@127.0.0.1:1/none', DATABASE_READONLY_URL='', PORT=str(port), IMPORT_PASSWORD='x', AUTH_DISABLED='true')
    env.pop('SLICES_DEMO', None)
    if demo: env['SLICES_DEMO'] = 'true'
    srv = subprocess.Popen(['node', 'server.js'], cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f'http://127.0.0.1:{port}'
    for _ in range(150):
        try: urllib.request.urlopen(base + '/case-file-ui.js'); break
        except Exception: time.sleep(0.1)
    return srv, base
with sync_playwright() as p:
    b = p.chromium.launch()
    for mode in ('demo', 'nodemo'):
        for w in (1200, 375):
            tag = f'[{mode} {w}px] '; srv, base = start(mode == 'demo')
            try:
                pg = b.new_page(viewport={'width': w, 'height': 850}); errors, outside = [], []
                pg.on('pageerror', lambda e: errors.append(str(e)))
                pg.route(lambda u: not u.startswith((base, 'data:')), lambda r: r.abort())   # the page's own Google Fonts link is existing, blocked here
                pg.on('request', lambda q: outside.append(q.url) if not q.url.startswith((base, 'data:', 'https://fonts.googleapis.com/', 'https://fonts.gstatic.com/')) else None)
                pg.goto(base + '/', wait_until='domcontentloaded'); pg.click('.tab[data-tab="tab4"]')
                def run(*names):
                    pg.set_input_files('#cfFiles', [fx(n) for n in names]); pg.click('#cfCheck')
                    until(pg, "document.getElementById('cfMsg').textContent.startsWith('Checked')")
                    return pg.inner_text('#cfSpecs')
                t = run('pt-dm2htn-c', 'pt-dm2-a', 'pt-fever-d')
                if mode == 'demo':
                    check(tag + 'three files: ready in 2, missing in 1, draft, measure named', 'ready in 2, missing in 1' in t and '(draft)' in t and 'Days since the last HbA1c' in t)
                    check(tag + 'says nothing is computed', 'Nothing is computed' in t)
                    check(tag + 'one card per spec, text only', pg.locator('#cfSpecs .cf-spec').count() == 1 and pg.locator('#cfSpecs script, #cfSpecs a, #cfSpecs button').count() == 0)
                else:
                    check(tag + 'no demo: all missing and hidden-draft note shown', 'missing in 3' in t and 'Draft content is hidden' in t)
                check(tag + 'modules table still there', 'Disease modules that apply' in pg.inner_text('#cfResult'))
                pg.set_input_files('#cfFiles', fx('pt-htn-b'))
                check(tag + 'choosing other files clears the block', pg.inner_text('#cfSpecs') == '')
                pg.set_input_files('#cfFiles', [])
                pg.click('#cfCheck'); check(tag + 'no file chosen says so', 'Choose one or more files' in pg.inner_text('#cfMsg') and pg.inner_text('#cfSpecs') == '')
                check(tag + 'no sideways scroll', pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
                check(tag + 'no page error ' + str(errors), not errors); check(tag + 'no outside request ' + str(outside), not outside)
                pg.close()
            finally: srv.terminate()
    b.close()
print(f'{ok}/{ok + fail} passed'); sys.exit(1 if fail else 0)
