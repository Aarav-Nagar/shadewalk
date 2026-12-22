"""Run with Playwright installed: python tests/browser.py <screenshot folder>."""
import os
import pathlib
import subprocess
import sys
import urllib.request

from playwright.sync_api import expect, sync_playwright

root = pathlib.Path(__file__).resolve().parents[1]
out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
url = 'http://127.0.0.1:4191/'
server = subprocess.Popen(
    ['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': '4191'},
    stdout=subprocess.PIPE, text=True,
)
try:
    assert server.stdout.readline().strip() == 'http://127.0.0.1:4191'
    assert urllib.request.urlopen(url).status == 200
    with sync_playwright() as p:
        exe = pathlib.Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
        launcher = dict(executable_path=str(exe)) if exe.exists() else {}
        browser = p.chromium.launch(**launcher, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        errors = []
        for width, height in [(1440, 900), (820, 900), (390, 844)]:
            context = browser.new_context(
                viewport={'width': width, 'height': height}, reduced_motion='reduce',
                has_touch=width == 390, is_mobile=width == 390,
                permissions=['clipboard-read', 'clipboard-write'],
            )
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(url)
            expect(page.locator('#viewport')).to_have_attribute('data-view', '3d')
            expect(page.locator('#reveal')).to_be_enabled()
            expect(page.locator('#count')).to_have_text('2 of 6 trees')
            expect(page.locator('#play')).to_have_attribute('aria-label', 'Play day')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
            page.locator('#hour').fill('840')
            page.locator('#hour').blur()
            if width != 820:
                page.screenshot(path=str(out / f'{width}x{height}.png'))
            expect(page.locator('#clock')).to_have_text('14:00')
            if width == 390:
                page.touchscreen.tap(86, 362)
                expect(page.locator('#count')).to_have_text('3 of 6 trees')
            if width == 1440:
                page.locator('#viewport canvas').click(position={'x': 211, 'y': 235})
                expect(page.locator('#count')).to_have_text('3 of 6 trees')
                page.locator('#undo').click()
                expect(page.locator('#count')).to_have_text('2 of 6 trees')
                initial = page.locator('#score').inner_text()
                page.locator('#spot').select_option('115')
                page.locator('#apply-spot').press('Enter')
                expect(page.locator('#count')).to_have_text('3 of 6 trees')
                assert page.locator('#score').inner_text() != initial
                page.locator('#undo').click()
                expect(page.locator('#score')).to_have_text(initial)
                page.locator('#block').click()
                page.locator('#spot').select_option('111')
                page.locator('#apply-spot').click()
                expect(page.locator('#count')).to_have_text('1 of 6 trees')
                expect(page.locator('#reveal')).to_be_enabled()
                page.locator('#reveal').click()
                expect(page.locator('#comparison')).to_be_visible()
                page.locator('#share').click()
                link = page.evaluate('navigator.clipboard.readText()')
                assert 'plant=104' in link and 'blocked=111' in link and 'time=840' in link and 'view=search' in link, link
                page.goto(link)
                expect(page.locator('#count')).to_have_text('1 of 6 trees')
                expect(page.locator('#comparison')).to_be_visible()
                page.locator('#reset').click()
                expect(page.locator('#score')).to_have_text('0.0%')
                page.locator('#undo').click()
                expect(page.locator('#count')).to_have_text('1 of 6 trees')
                page.locator('#play').click()
                expect(page.locator('#clock')).not_to_have_text('14:00')
                page.locator('#play').click()
                page.evaluate('window.print = () => {}')
                page.locator('#print').click()
                assert 'S4' in page.locator('#print-plan').text_content()
                page.emulate_media(media='print')
                pdf = page.pdf()
                assert b'/Count 1' in pdf
            context.close()
        assert not errors, errors
        browser.close()
        browser = p.chromium.launch(**launcher, args=['--disable-webgl'])
        page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
        page.goto(url)
        expect(page.locator('#viewport')).to_have_attribute('data-view', '2d')
        expect(page.locator('#reveal')).to_be_enabled()
        page.locator('#spot').select_option('115')
        page.locator('#apply-spot').click()
        expect(page.locator('#count')).to_have_text('3 of 6 trees')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        browser.close()
    print('Browser checks passed at 1440, 820 and 390 px, including the WebGL fallback.')
finally:
    server.terminate()
    server.wait(timeout=10)
