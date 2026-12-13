# P5a stage 2 browser check: builds a three-rule query in the "Build Code Query" modal (diabetes with descendants, NOT hypertension,
# HbA1c >= 8 %) and compares the generated SQL and the count with the text the modal produced BEFORE it used code-picker-ui.js.
# Needs: a running server on :3001 started with AUTH_DISABLED=true and IMPORT_PASSWORD=pw on an empty Postgres, seeded with
# code-picker-modal.check.sh (it does that), and `pip install playwright && playwright install chromium`.
# Usage: bash code-picker-modal.check.sh   (starts Postgres 16 from apt, the server, seeds, runs this file, tears down)
import sys, json
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/code-picker-modal.json'
def hits(pg, card): return card.evaluate("c=>[...c.querySelectorAll('.sq-res,[data-vrcp] .vrcp-res')].map(x=>x.innerText.replace(/\\s+/g,' ').trim())")
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={'width':1400,'height':1800})
    errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://127.0.0.1:3001/'); pg.wait_for_timeout(1000)
    pg.click('[data-tab=tab6]'); pg.evaluate("document.querySelector('#buildQueryBtn').closest('details').open=true")
    pg.click('#buildQueryBtn'); pg.wait_for_timeout(800)
    pg.select_option('#sqScope','group:demo')

    for d in ['dx','ob','rx']: pg.check('#sqDomains input[value=%s]'%d)
    pg.click('#sqPrepare'); pg.wait_for_timeout(6000)
    res={'prep': pg.inner_text('#sqMsg'), 'rules': []}
    def search_pick(card, term):
        q=card.locator('[data-f=q]'); q.fill(term); pg.wait_for_timeout(900)
        h=hits(pg, card); card.locator('[data-act=pick]').first.click(); pg.wait_for_timeout(700); return h
    # rule 1: diabetes, descendants
    c1=pg.locator('.sq-rule').nth(0)
    res['rules'].append({'hits': search_pick(c1,'diabetes')})
    (c1.locator('select[data-f=mode]').select_option('descendants') if c1.locator('select[data-f=mode]').count() else c1.locator('input[data-f=mode][value=descendants]').check()); pg.wait_for_timeout(700)
    res['rules'][0]['exp']=c1.locator('.sq-exp, .vrcp-exp').inner_text()
    # rule 2: AND NOT hypertension
    pg.click('#sqAddRule'); c2=pg.locator('.sq-rule').nth(1)
    c2.locator('[data-act=seg][data-k=op][data-v=exclude]').click(); c2=pg.locator('.sq-rule').nth(1)
    res['rules'].append({'hits': search_pick(c2,'hypertens')}); res['rules'][1]['exp']=c2.locator('.sq-exp, .vrcp-exp').inner_text()
    # rule 3: AND lab HbA1c >= 8
    pg.click('#sqAddRule'); c3=pg.locator('.sq-rule').nth(2)
    c3.locator('select[data-f=domain]').select_option('ob'); c3=pg.locator('.sq-rule').nth(2); pg.wait_for_timeout(500)
    res['rules'].append({'hits': search_pick(c3,'A1c')})
    c3.locator('select[data-f=vop]').select_option('>='); c3=pg.locator('.sq-rule').nth(2)
    c3.locator('input[data-f=v]').fill('8'); pg.wait_for_timeout(500)
    units=c3.evaluate("c=>[...c.querySelectorAll('select[data-f=unit] option')].map(o=>o.value+'|'+o.textContent)")
    res['rules'][2]['units']=units
    uv=[u.split('|')[0] for u in units if u.split('|')[0]]
    if uv: c3.locator('select[data-f=unit]').select_option(uv[0])
    res['rules'][2]['exp']=c3.locator('.sq-exp, .vrcp-exp').inner_text(); res['rules'][2]['note']=(c3.locator('.sq-unit-note').inner_text() if c3.locator('.sq-unit-note').count() else c3.locator('.vrcp-value .vrcp-dim').all_inner_texts())
    res['logic']=pg.inner_text('#sqLogic')
    pg.click('#sqGenerate'); pg.wait_for_timeout(2500)
    res['criteria']=pg.input_value('#sqCriteria'); res['full']=pg.input_value('#sqFull'); res['count']=pg.inner_text('#sqCount'); res['msg']=pg.inner_text('#sqMsg')
    res['errors']=errs
    pg.screenshot(path=OUT.replace('.json','.png'), full_page=True)
    json.dump(res, open(OUT,'w'), indent=1)
    print(json.dumps({k:res[k] for k in ['prep','logic','count','msg','errors']}, indent=1)); print(res['criteria'][:900])
    b.close()

EXPECT_CRITERIA = """(
  patient_id IN (SELECT patient_id FROM fhir_diagnosis WHERE code IN ('44054006'))
  AND patient_id NOT IN (SELECT patient_id FROM fhir_diagnosis WHERE code IN ('38341003') AND patient_id IS NOT NULL)
  AND patient_id IN (SELECT patient_id FROM fhir_observation WHERE code IN ('4548-4') AND value >= 8 AND lower(unit) = lower('%'))
)"""
assert res['criteria'].strip() == EXPECT_CRITERIA, 'generated SQL changed'
assert res['count'].startswith('24 patients'), res['count']
assert not res['errors'], res['errors']
print('code-picker-modal.check.py: OK')
