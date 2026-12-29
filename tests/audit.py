"""Run with python tests/audit.py from this checkout."""
import os
import re
from pathlib import Path
import subprocess
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
server = subprocess.Popen(['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': '4214'}, stdout=subprocess.PIPE)
try:
    with sync_playwright() as playwright:
        exe = Path(os.environ.get('LOCALAPPDATA', '')) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
        browser = playwright.chromium.launch(**({'executable_path': str(exe)} if exe.exists() else {}))
        page = browser.new_page(viewport={'width': 320, 'height': 850})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto('http://127.0.0.1:4214/audit.html')

        expect(page.locator('#flex')).to_be_visible()
        expect(page.locator('#baseline')).to_contain_text('2:45 pm')
        modelled = re.search(r'in the model shade ([\d.]+) m', page.inner_text('#baseline'))[1]
        page.fill('#observedShade', modelled)
        expect(page.locator('#shadeCheck')).to_contain_text('Field minus model: 0.0 m')
        page.fill('#observedShade', '10000')
        expect(page.locator('#shadeCheck')).to_be_empty()
        page.fill('#observedShade', modelled)
        page.evaluate('() => {window.print = () => window.printed = true}')
        page.fill('[name=usual]', '-1')
        page.click('#print')
        assert not page.evaluate('window.printed')
        page.fill('[name=usual]', '83')
        page.click('#print')
        assert page.evaluate('window.printed')
        page.emulate_media(media='print')
        expect(page.locator('#paper')).to_contain_text('2:30 pm local time')
        expect(page.locator('#shadeCheck')).to_be_visible()
        assert page.pdf().startswith(b'%PDF')
        page.emulate_media(media='screen')
        # The opening example: planting for one bell loses to planning for all three when the bell moves.
        expect(page.locator('#bellLoss')).to_contain_text('2:00 pm: 19.6 of 47.0 m')
        expect(page.locator('#flexLoss')).to_contain_text('2:30 pm: 31.4 of 47.0 m')
        expect(page.locator('#story')).to_contain_text('2:00 pm')
        page.select_option('#hour','15')
        expect(page.locator('[name=usual]')).to_have_value('')
        expect(page.locator('#observedShade')).to_have_value('')
        expect(page.locator('#baseline')).to_contain_text('3:15 pm')
        moves = 0
        no_gain_route = None
        for i in range(5):
            page.select_option('#site', str(i))
            expect(page.locator('#side')).to_be_enabled()
            for side in ['0', '1']:
                page.select_option('#side', side)
                for hour in ['12', '15', '17.5']:
                    page.select_option('#hour', hour)
                    decision = page.text_content('#decision')
                    assert 'walk' in decision, decision
                    moves += int('rises' in decision)
                    if page.locator('#switchWalk').is_visible():
                        expect(page.locator('#story')).to_contain_text('Try the other sidewalk')
                        no_gain_route = (page.get_attribute('#share', 'href'), side)
                    plants = {}
                    for plan in ['day', 'bell', 'flex']:
                        page.check(f'[name=plan][value={plan}]', force=True)
                        params = parse_qs(urlparse(page.get_attribute('#walk', 'href')).query)
                        plants[plan] = params['plant'][0].split(',')
                        assert len(set(plants[plan])) == 6
                        assert page.locator('#map .crown').count() == 6
                        shown = [t.replace(' m', '') for t in page.locator('#street output').all_inner_texts()]
                        column = {'day': 1, 'bell': 2, 'flex': 3}[plan]
                        assert shown == page.eval_on_selector_all(
                            '#times tr', '(rows, c) => rows.map(r => r.cells[c].textContent.replace(" m", ""))', column)
                        if i == 4:
                            assert params['blocked'] == ['116'] and '116' not in plants[plan]
                    assert page.locator('#times tr').count() == 3
                    loss, day, bell = map(float, re.findall(r'([0-9.]+) m ',page.inner_text('#choice')))
                    assert loss <= min(day, bell)
        assert 0 < moves < 30, moves
        page.click('#blocks button:nth-child(5)')
        expect(page.locator('#finding')).to_contain_text('0 of 241,088')
        expect(page.locator('#side')).to_be_enabled()
        page.click('#blocks button:nth-child(1)')
        expect(page.locator('#finding')).to_contain_text('7 of 308,914')
        expect(page.locator('#side')).to_be_enabled()
        page.click('#blocks button:nth-child(5)')
        expect(page.locator('#side')).to_be_enabled()
        fixed = page.inner_text('#choice')
        saved = page.text_content('#trade')
        page.goto(page.get_attribute('#share', 'href'))
        page.reload()
        expect(page.locator('#side')).to_have_value('1')
        expect(page.locator('#hour')).to_have_value('17.5')
        expect(page.locator('#site')).to_have_value('4')
        expect(page.locator('[name=plan][value=flex]')).to_be_checked()
        expect(page.locator('#trade')).to_have_text(saved)
        expect(page.locator('#choice')).to_have_text(fixed)
        assert no_gain_route is not None
        url, old_side = no_gain_route
        page.goto(url)
        page.click('#switchWalk')
        expect(page.locator('#side')).to_have_value('1' if old_side == '0' else '0')
        expect(page.locator('#flex')).to_be_visible()

        # Exact solver, tree canopy sensitivity, clickable utility blocks, and CSV export.
        page.goto('http://127.0.0.1:4214/audit.html')
        page.select_option('#hour', '15')
        expect(page.locator('#solverNote')).to_contain_text('51.0 m vs 47.0 m')
        page.check('#exactMode')
        expect(page.locator('#solverNote')).to_contain_text('Exact branch-and-bound proved every 6-pit layout')
        page.select_option('#age', '0.45')
        expect(page.locator('#paper')).to_contain_text('45% canopy')
        first_pit = page.locator('#map .pit-hit[aria-pressed="false"]').first
        blocked_label = first_pit.get_attribute('aria-label').split()[-1]
        first_pit.click()
        expect(page.locator('#blockedStatus')).to_contain_text(blocked_label)
        expect(page.locator('#clearBlocked')).to_be_visible()
        with page.expect_download() as dl:
            page.click('#exportCsv')
        csv_text = Path(dl.value.path()).read_text(encoding='utf-8')
        assert blocked_label in csv_text and 'exact-branch-and-bound' in csv_text and '45%' in csv_text
        page.click('#clearBlocked')
        expect(page.locator('#clearBlocked')).to_be_hidden()

        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
        browser.close()
        print('PASS', Path(__file__).stem)
finally:
    server.terminate()
    server.wait(timeout=10)
