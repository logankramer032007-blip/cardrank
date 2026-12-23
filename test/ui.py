"""End-to-end UI check against a local server. usage: python test/ui.py <binder.jpg> <table.jpg> <out-dir>
Uses whatever is in ./data. Never run it with stand-in data in production."""
import sys, json, re, time
from playwright.sync_api import sync_playwright
photo, table, out = sys.argv[1:4]; URL = 'http://localhost:8011/'; errs = []
def step(n, ok): print(('ok   ' if ok else 'FAIL ') + n); errs.append(n) if not ok else None
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    for name, vp, mob in [('desktop', (1280, 860), False), ('phone', (390, 844), True)]:
        cx = b.new_context(viewport=dict(width=vp[0], height=vp[1]), device_scale_factor=1 if not mob else 2, is_mobile=mob, has_touch=mob, accept_downloads=True); pg = cx.new_page(); log = []
        pg.on('pageerror', lambda e: log.append('ERR ' + str(e))); pg.on('console', lambda m: log.append(m.text) if m.type == 'error' and 'ERR_' not in m.text else None)
        pg.goto(URL)
        pg.evaluate("""()=>localStorage.setItem('cardrank-v1',JSON.stringify([{uid:'old1',id:'base1-4',name:'Charizard',set:'Base Set',number:'4/102',variant:'Holo',extra:'',qty:2,binder:'Vault',cost:100,target:1,sales:{Raw:[],'PSA 9':[{id:'s1',price:2000,date:'2026-11-01',url:'https://www.ebay.com/itm/123456789012',note:'',added:1}]},created:1}]))""")
        pg.evaluate("()=>new Promise(r=>{const q=indexedDB.open('cardrank',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const t=q.result.transaction('kv','readwrite');t.objectStore('kv').clear();t.oncomplete=()=>{q.result.close();r()}}})")
        pg.goto(URL + '#collection'); pg.reload(); pg.wait_for_selector('.tile', timeout=20000)
        step(name + ': old collection migrated', pg.locator('.tile').count() == 1 and '×2' in pg.inner_text('.tile'))
        pg.goto(URL + '#scan'); pg.wait_for_selector('.fan b'); pg.wait_for_timeout(300); pg.screenshot(path=f'{out}/{name}-home.png')
        pg.set_input_files('#files', [photo, table]); pg.wait_for_function("()=>document.querySelectorAll('.queue span').length==2&&[...document.querySelectorAll('.queue span')].every(s=>/^\\d+$/.test(s.textContent))", timeout=120000); pg.wait_for_timeout(500)
        n = [int(x) for x in pg.locator('.queue span').all_inner_texts()]; step(f'{name}: photos scanned {n}', n[0] == 9 and n[1] > 10)
        
        pg.locator('.queue button').first.click(); pg.screenshot(path=f'{out}/{name}-scan.png', full_page=mob)
        vals = [float(re.sub(r'[^\d.]', '', t) or 0) for t in pg.locator('.rank .worth>b').all_inner_texts()]; step(name + ': ranked high to low', vals == sorted(vals, reverse=True))
        pg.locator('.rank .hit').nth(2).click(position=dict(x=40, y=12)); step(name + ': selection links list and photo', pg.locator('polygon.sel').count() == 1 and pg.locator('.rank .sel').count() == 1)
        for m in ('Rank', 'Confidence', 'Outlines', 'Photo only', 'Value'): pg.get_by_role('button', name=m, exact=True).click()
        with pg.expect_download() as d: pg.get_by_role('button', name='Save labeled photo').click()
        d.value.save_as(f'{out}/{name}-annotated.jpg')
        pg.locator('[data-a=fix]').first.click(); pg.fill('#fixq', 'Pikachu 58/102'); step(name + ': correction search', 'Pikachu' in pg.inner_text('#picks')); pg.locator('#picks button').first.click(); step(name + ': correction applied', 'Pikachu' in pg.inner_text('.rank'))
        k = pg.locator('.rank li').count(); pg.locator('[data-a=draw]').click(); pg.wait_for_timeout(100); bx = pg.locator('#stage').bounding_box(); pg.evaluate("document.querySelector('#stage').scrollIntoView({block:'center'})"); bx = pg.locator('#stage').bounding_box(); pg.mouse.move(bx['x'] + 6, bx['y'] + 6); pg.mouse.down(); pg.mouse.move(bx['x'] + bx['width'] * .33, bx['y'] + bx['height'] * .32, steps=4); pg.mouse.up(); pg.wait_for_timeout(4000); step(name + ': missed card can be drawn', pg.locator('.rank li').count() == k + 1) or print(pg.inner_text('#toast'), bx, pg.locator('#stage').get_attribute('class'))
        pg.locator('.rank .sel [data-a=rm]').click(); step(name + ': region removed', pg.locator('.rank li').count() == k)
        pg.fill('#addto', 'Trip binder'); pg.locator('[data-a=addall]').click(); pg.wait_for_timeout(300)
        pg.goto(URL + '#collection'); pg.wait_for_selector('.tile'); step(f'{name}: added to collection', pg.locator('.tile').count() >= 9); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/{name}-collection.png')
        pg.select_option('[data-f=binder]', 'Vault'); step(name + ': binder filter', pg.locator('.tile').count() == 1); pg.select_option('[data-f=binder]', '')
        for s in ('PSA 9', 'gain', 'chg', 'name', 'conf', 'raw'): pg.select_option('[data-f=sort]', s)
        pg.fill('[data-f=min]', '999999'); step(name + ': value filter', 'No cards match' in pg.inner_text('#cards')); pg.fill('[data-f=min]', '')
        pg.fill('[data-f=q]', 'charizard'); pg.locator('.tile').first.click(); pg.wait_for_selector('#chart svg'); pg.wait_for_timeout(300); pg.screenshot(path=f'{out}/{name}-sheet.png')
        pg.locator('[data-g="PSA 9"]').click(); step(name + ': PSA 9 shows recorded sale', '$2,000' in pg.inner_text('.valuebox')); pg.locator('[data-g="PSA 10"]').click(); step(name + ': PSA 10 stays empty', 'Insufficient market data' in pg.inner_text('.valuebox'))
        pg.locator('[data-a=sale]').click(); pg.fill('[name=price]', '5000'); pg.fill('[name=date]', '2026-12-01'); pg.fill('[name=url]', 'https://evil.test/itm/1'); pg.check('#saleform [type=checkbox]'); pg.locator('#saleform .primary').click(); step(name + ': bad sale link refused', 'direct link' in pg.inner_text('.err')); pg.fill('[name=url]', 'https://www.ebay.com/itm/223456789012'); pg.locator('#saleform .primary').click(); step(name + ': sale recorded', '$5,000' in pg.inner_text('.valuebox'))
        pg.fill('#edit [name=qty]', '3'); pg.fill('#edit [name=note]', '<img src=x onerror=alert(1)>'); pg.locator('#edit .primary').click(); pg.locator('[data-days="0"]').click(); pg.locator('[data-a=calc]').click(); pg.wait_for_selector('#gres table'); step(name + ': grading calculator filled', '$5,000' in pg.inner_text('#gres')); 
        for i, v in enumerate((0, 0, 50, 50)): pg.fill(f'[name=c{i}]', str(v))
        step(name + ': expected value', 'average result' in pg.inner_text('#gres')); pg.fill('[name=c0]', '10'); step(name + ': odds must total 100', '110%' in pg.inner_text('#gres')); pg.screenshot(path=f'{out}/{name}-grading.png'); step(name + ': grading fits screen', pg.evaluate('document.documentElement.scrollWidth<=innerWidth'))
        pg.goto(URL + '#market'); pg.wait_for_selector('#mk .tile'); pg.select_option('[data-m=set]', 'base1'); pg.wait_for_timeout(300); step(name + ': set browser', pg.locator('#mk .tile').count() >= 100); pg.screenshot(path=f'{out}/{name}-market.png')
        pg.fill('#quickq', 'mewtwo'); pg.wait_for_selector('#quickout button'); step(name + ': quick search', 'Mewtwo' in pg.inner_text('#quickout')); pg.screenshot(path=f'{out}/{name}-search.png'); pg.fill('#quickq', '')
        pg.goto(URL + '#settings'); pg.wait_for_selector('[data-a=backup]')
        with pg.expect_download() as d: pg.locator('[data-a=backup]').click()
        d.value.save_as(f'{out}/b.json'); nb = len(json.load(open(f'{out}/b.json'))['items'])
        with pg.expect_download() as d: pg.locator('[data-a=csv]').click()
        pg.set_input_files('#restore', f'{out}/b.json'); pg.wait_for_timeout(400); step(name + ': restoring twice adds nothing', pg.inner_text('#toast').startswith('0 entries')); open(f'{out}/bad.json', 'w').write('{"x":1}'); pg.set_input_files('#restore', f'{out}/bad.json'); pg.wait_for_timeout(300); step(name + ': bad backup refused', 'not a CardRank backup' in pg.inner_text('#toast'))
        pg.locator('[data-t=light]').click(); pg.wait_for_timeout(200); pg.screenshot(path=f'{out}/{name}-light.png'); pg.goto(URL + '#collection'); pg.reload(); pg.wait_for_selector('.tile'); step(f'{name}: data survives reload', pg.locator('.tile').count() == nb); pg.screenshot(path=f'{out}/{name}-light-col.png')
        pg.goto(URL + '#scan'); pg.wait_for_selector('.scans button'); pg.locator('.scans button').first.click(); pg.wait_for_selector('.rank li'); step(name + ': saved scan reopens', True)
        step(name + ': no sideways scroll', pg.evaluate('document.documentElement.scrollWidth<=innerWidth')); step(f'{name}: no script errors {log[:4]}', not log); cx.close()
    b.close()
print('FAILED:' if errs else 'ALL PASSED', errs or '')
