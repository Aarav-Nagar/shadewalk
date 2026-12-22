"""Run with Playwright installed: python tests/browser.py <screenshot folder>."""
import base64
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


def spot_at(page, spot, lift=0):
    x, y = page.evaluate('([id, lift]) => document.querySelector("#viewport").screenOf(id, lift)', [spot, lift])
    return {'x': x, 'y': y}


def ready(page):
    expect(page.locator('#reveal')).to_be_enabled(timeout=30000)
    page.evaluate('document.fonts.ready')


def fits_width(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def small_text(page):
    return page.evaluate('''() => [...document.querySelectorAll('body *:not(svg):not(option):not(script)')]
      .filter(e => e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
        && parseFloat(getComputedStyle(e).fontSize) < 14)
      .map(e => e.tagName + '.' + e.className)''')


SHADOW_CHECK = """async ([shot, hour]) => {
  const { sampleBlock } = await import('./block-model.js');
  const { sun, ray, polygonShade, treeShade, EYE } = await import('./engine.js');
  const { species } = await import('./species.js');
  const block = await (await fetch('./blocks/phoenix-adams.json')).json();
  const { candidates, cells } = sampleBlock(block);
  const trees = candidates.filter(c => c.id === 104 || c.id === 111), oak = species[1];
  const u = ray(90, sun(block.latitude, block.day, hour));
  const shaded = (x, y) => block.buildings.some(b => polygonShade(x, y, u, b)) ||
    trees.some(t => treeShade(x, y, t, u, oak.crown, oak.treeHeight));
  const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + shot)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height), ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const host = document.querySelector('#viewport'), box = host.getBoundingClientRect();
  const result = { sun: 0, shade: 0, wrong: [] };
  for (const cell of cells.filter(c => c.side === 1)) {
    for (const off of [0, 1.4]) {                      // the path centre and its building side
      const x = cell.x, y = cell.y + off, expected = shaded(x, y);
      if ([[1, 0], [-1, 0], [0, 0.6], [0, -0.6]].some(([dx, dy]) => shaded(x + dx, y + dy) !== expected)) continue;
      const [sx, sy] = host.screenAt(x, y, EYE), px = Math.round(sx + box.left), py = Math.round(sy + box.top);
      if (document.elementFromPoint(px, py)?.tagName !== 'CANVAS') continue;
      const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
      if (g > r && g > b) continue;                     // leaves in front of the path
      const drawn = b > r + 20 ? true : r > b + 20 ? false : null;
      if (drawn === expected) result[expected ? 'shade' : 'sun']++;
      else result.wrong.push({ x, y, expected, rgb: [r, g, b] });
    }
  }
  return result;
}"""


try:
    assert server.stdout.readline().strip() == 'http://127.0.0.1:4191'
    assert urllib.request.urlopen(url).status == 200
    with sync_playwright() as p:
        exe = pathlib.Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
        launcher = dict(executable_path=str(exe)) if exe.exists() else {}
        browser = p.chromium.launch(**launcher, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        errors = []

        def open_page(width, height, **options):
            context = browser.new_context(
                viewport={'width': width, 'height': height}, has_touch=width == 390, is_mobile=width == 390,
                permissions=['clipboard-read', 'clipboard-write'], **options)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('response', lambda r: r.status >= 400 and errors.append(f'{r.status} {r.url}'))
            return context, page

        for width, height in [(1440, 900), (820, 1100), (390, 844)]:
            context, page = open_page(width, height, reduced_motion='reduce')
            page.goto(url)
            expect(page.locator('#viewport')).to_have_attribute('data-view', '3d')
            ready(page)
            count = page.locator('#count')
            expect(count).to_have_text('2 of 6 trees planted')
            expect(page.locator('#play')).to_have_attribute('aria-label', 'Play day')
            expect(page.locator('#clock')).to_have_text('13:45')
            fits_width(page)
            assert not small_text(page), small_text(page)
            stage = page.locator('.stage').bounding_box()
            assert stage['height'] >= height / 2, stage
            page.screenshot(path=str(out / f'{width}x{height}.png'))

            canvas = page.locator('#viewport canvas')
            if width == 390:
                page.touchscreen.tap(**spot_at(page, 108))
                expect(count).to_have_text('3 of 6 trees planted')
                page.locator('#undo').tap()
            else:
                canvas.click(position=spot_at(page, 108))
                expect(count).to_have_text('3 of 6 trees planted')
                page.locator('#undo').click()
            expect(count).to_have_text('2 of 6 trees planted')

            page.goto(url)                        # a fresh page for the revealed screenshot
            ready(page)
            before = page.locator('#summary').inner_text()
            page.locator('#reveal').click()
            expect(page.locator('#comparison')).to_be_visible()
            assert page.locator('#summary').inner_text() != before
            box = page.locator('#plan').bounding_box()
            if width == 1440:
                assert box['y'] + box['height'] <= height, box
                assert page.evaluate('(e => e.scrollHeight <= e.clientHeight)(document.querySelector("#plan"))')
            fits_width(page)
            page.screenshot(path=str(out / f'{width}x{height}-reveal.png'), full_page=width < 1100)

            if width == 1440:
                # Planting after a reveal keeps the comparison and returns the map to your own trees.
                page.locator('#spot').select_option('115')
                page.locator('#apply-spot').press('Enter')
                expect(count).to_have_text('3 of 6 trees planted')
                expect(page.locator('#comparison')).to_be_visible()
                page.locator('#undo').click()
                # A planted tree can be removed by clicking its crown.
                canvas.click(position=spot_at(page, 104, 10))
                expect(count).to_have_text('1 of 6 trees planted')
                page.locator('#undo').click()
                # Undo after changing species and budget.
                page.locator('#species').select_option('crapemyrtle')
                page.locator('#budget').select_option('3')
                page.locator('#undo').click()
                expect(page.locator('#budget')).to_have_value('6')
                page.locator('#undo').click()
                expect(page.locator('#species')).to_have_value('willow-oak')
                # Keyboard orbit and zoom on the map.
                start = spot_at(page, 108)
                canvas.focus()
                page.keyboard.press('ArrowLeft')
                page.wait_for_function('([x]) => Math.abs(document.querySelector("#viewport").screenOf(108)[0] - x) > 2', arg=[start['x']])
                turned = spot_at(page, 108)
                page.keyboard.press('+')
                page.wait_for_function('([x]) => Math.abs(document.querySelector("#viewport").screenOf(108)[0] - x) > 2', arg=[turned['x']])
                page.locator('#view-reset').click()
                # Block, share, reload from the link, reset and undo.
                page.locator('#block').click()
                page.locator('#spot').select_option('111')
                page.locator('#apply-spot').click()
                expect(count).to_have_text('1 of 6 trees planted')
                ready(page)
                page.locator('#share').click()
                link = page.evaluate('navigator.clipboard.readText()')
                assert 'plant=104' in link and 'blocked=111' in link and 'time=825' in link and 'compare=1' in link, link
                page.goto(link)
                ready(page)
                expect(count).to_have_text('1 of 6 trees planted')
                expect(page.locator('#comparison')).to_be_visible()
                page.locator('#reset').click()
                expect(page.locator('#summary')).to_contain_text('With no new trees')
                page.locator('#undo').click()
                expect(count).to_have_text('1 of 6 trees planted')
                page.locator('#play').click()
                expect(page.locator('#clock')).not_to_have_text('13:45', timeout=15000)
                page.locator('#play').click()
                page.locator('#hour').fill('960')
                expect(page.locator('#clock')).to_have_text('16:00')
                page.evaluate('window.print = () => {}')
                page.locator('#print').click()
                assert 'S4' in page.locator('#print-plan').text_content()
                page.emulate_media(media='print')
                pdf = page.pdf()
                assert b'/Count 1' in pdf
            context.close()

        # Every tree pit can be clicked in the home view.
        for width, height in [(1440, 900), (820, 1100)]:
            context, page = open_page(width, height, reduced_motion='reduce')
            page.goto(url + '?plant=')
            ready(page)
            page.locator('#block').click()
            spots = page.locator('#spot option').evaluate_all('list => list.map(o => [Number(o.value), o.textContent])')
            for spot, label in spots:
                page.locator('#viewport canvas').click(position=spot_at(page, spot))
                expect(page.locator('#status')).to_have_text(f'{label.split(",")[0]} is blocked.')
            context.close()

        # The drawn shadows on the south sidewalk agree with the scorer, read back from the pixels.
        context, page = open_page(1440, 900, reduced_motion='reduce')
        for minutes in [600, 825, 990]:
            page.goto(f'{url}?plant=104,111&overlay=off&time={minutes}')
            ready(page)
            page.wait_for_timeout(500)
            shot = base64.b64encode(page.screenshot()).decode()
            result = page.evaluate(SHADOW_CHECK, [shot, minutes / 60])
            assert result['wrong'] == [], result
            assert result['sun'] >= 3 and result['shade'] >= 3, result
            print('shadow pixels', minutes, result['sun'], 'sun', result['shade'], 'shade')
        context.close()

        # Normal motion: the day sweeps once, then stays put.
        context, page = open_page(1440, 900)
        page.goto(url)
        expect(page.locator('body')).to_have_attribute('data-sweep', 'running', timeout=30000)
        expect(page.locator('#clock')).not_to_have_text('13:45', timeout=15000)
        expect(page.locator('body')).to_have_attribute('data-sweep', 'done', timeout=60000)
        expect(page.locator('#clock')).to_have_text('13:45')
        page.wait_for_timeout(700)
        expect(page.locator('#clock')).to_have_text('13:45')
        page.reload()
        expect(page.locator('body')).to_have_attribute('data-sweep', 'running', timeout=30000)
        page.locator('#hour').fill('600')
        expect(page.locator('body')).to_have_attribute('data-sweep', 'done')
        expect(page.locator('#clock')).to_have_text('10:00')
        context.close()
        assert not errors, errors
        browser.close()

        browser = p.chromium.launch(**launcher, args=['--disable-webgl'])
        page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
        page.goto(url)
        expect(page.locator('#viewport')).to_have_attribute('data-view', '2d')
        ready(page)
        page.locator('#viewport canvas').click(position=spot_at(page, 108))
        expect(page.locator('#count')).to_have_text('3 of 6 trees planted')
        page.locator('#spot').select_option('115')
        page.locator('#apply-spot').click()
        expect(page.locator('#count')).to_have_text('4 of 6 trees planted')
        fits_width(page)
        page.screenshot(path=str(out / 'no-webgl.png'))
        browser.close()
    print('Browser checks passed at 1440, 820 and 390 px, including the WebGL fallback.')
finally:
    server.terminate()
    server.wait(timeout=10)
