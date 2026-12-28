"""Run with python tests/audit.py from this checkout."""
import os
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

        moves = 0
        for i in range(5):
            page.select_option('#site', str(i))
            expect(page.locator('#side')).to_be_enabled()
            for side in ['0', '1']:
                page.select_option('#side', side)
                for hour in ['12', '15', '17.5']:
                    page.select_option('#hour', hour)
                    decision = page.inner_text('#decision')
                    assert 'walk' in decision, decision
                    moves += int('rises' in decision)
                    params = parse_qs(urlparse(page.get_attribute('#route', 'href')).query)
                    pits = params['plant'][0].split(',')
                    assert len(set(pits)) == 6
                    if i == 4:
                        assert params['blocked'] == ['116'] and '116' not in pits
        assert 0 < moves < 30, moves
        saved = page.inner_text('#trade')
        page.goto(page.get_attribute('#share', 'href'))
        page.reload()
        expect(page.locator('#side')).to_have_value('1')
        expect(page.locator('#hour')).to_have_value('17.5')
        expect(page.locator('#site')).to_have_value('4')
        expect(page.locator('#trade')).to_have_text(saved)

        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
        browser.close()
        print('PASS', Path(__file__).stem)
finally:
    server.terminate()
    server.wait(timeout=10)
