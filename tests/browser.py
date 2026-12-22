"""Usage: python tests/browser.py <screenshot folder>. Checks the page at three widths."""
import os, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parents[1]; out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
server = subprocess.Popen(['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': '4189'}, stdout=subprocess.DEVNULL); time.sleep(1)
try:
    with sync_playwright() as p:
        exe = pathlib.Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
        b = p.chromium.launch(executable_path=str(exe) if exe.exists() else None); errors = []
        for w in (1280, 820, 390):
            page = b.new_page(viewport={'width': w, 'height': 900}); page.on('pageerror', lambda e: errors.append(str(e))); page.goto('http://127.0.0.1:4189/')
            assert page.locator('#layouts input').count() == 4
            assert page.evaluate('document.documentElement.scrollWidth - innerWidth') <= 0, w
            page.screenshot(path=str(out / f'{w}.png'), full_page=True)
            if w == 1280:
                page.screenshot(path=str(out / 'hero.png'))
                best = lambda: page.locator('#layouts b').first.inner_text()
                a = best(); page.select_option('[name=species]', 'crapemyrtle'); assert best() != a; page.select_option('[name=species]', 'willow-oak'); assert best() == a
                page.locator('[name=bearing]').fill('0'); assert best() != a and 'north, 0' in page.locator('#o-bearing').inner_text(); page.locator('[name=bearing]').fill('90')
                page.locator('#map').scroll_into_view_if_needed(); box = page.locator('#map').bounding_box(); s = box['width'] / 1240
                for x in range(2, 120, 4):  # block the whole top side
                    page.mouse.click(box['x'] + (20 + x * 10) * s, box['y'] + (55 + 33) * s)
                assert best() != a; page.click('#clear'); assert best() == a
                page.check('#layouts input[value=none]'); page.click('#play'); time.sleep(0.8); assert page.locator('#clock').inner_text() != '14:00'
                for heights in ('0', '24'): page.locator('[name=heightA]').fill(heights); page.locator('[name=heightB]').fill(heights)
            page.close()
        assert not errors, errors; print('browser checks passed'); b.close()
finally: server.terminate()
