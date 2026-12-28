"""Run with Playwright installed: python tests/browser.py <screenshot folder> [main or a block id].

With no part named, everything runs in turn. Parts can run at the same time, each with its own PORT.
"""
import base64
import json
import os
import pathlib
import subprocess
import sys
import urllib.request

from playwright.sync_api import expect, sync_playwright

root = pathlib.Path(__file__).resolve().parents[1]
BLOCKS = [b['id'] for b in json.loads((root / 'docs/blocks/index.json').read_text())]
results = {b['id']: b for b in json.loads((root / 'eval/results.json').read_text())['realBlocks']}
part = sys.argv[2] if len(sys.argv) > 2 else 'all'
assert part in ('all', 'main', *BLOCKS), part
port = os.environ.get('PORT', '4191')
out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
url = f'http://127.0.0.1:{port}/'
server = subprocess.Popen(
    ['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': port},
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
  const { sampleBlock, streetFrame } = await import('./block-model.js');
  const { sun, ray, polygonShade, treeShade, insideOutline, EYE } = await import('./engine.js');
  const { species } = await import('./species.js');
  const id = new URLSearchParams(location.search).get('block');
  const block = await (await fetch(`./blocks/${id}.json`)).json();
  const { candidates, cells } = sampleBlock(block), { dx, dy } = streetFrame(block);
  const planted = new URLSearchParams(location.search).get('plant').split(',').map(Number);
  const trees = candidates.filter(c => planted.includes(c.id)), oak = species[1];
  const u = ray(90, sun(block.latitude, block.day, hour));
  const host = document.querySelector('#viewport'), box = host.getBoundingClientRect();
  const eye = JSON.parse(host.dataset.camera), { cut } = (await import('./scene.js')).viewOf(block);
  const shaded = (x, y) => block.buildings.some(b => polygonShade(x, y, u, b)) ||
    trees.some(t => treeShade(x, y, t, u, oak.crown, oak.treeHeight));
  const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + shot)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height), ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const result = { sun: 0, shade: 0, wrong: [] };
  for (const cell of cells) {
    for (const off of [cell.side ? 0.7 : -0.7, cell.side ? 1.6 : -1.6]) {   // towards the building side
      const x = cell.x - dy * off, y = cell.y + dx * off, expected = shaded(x, y);
      if ([[1.2, 0], [-1.2, 0], [0, 0.8], [0, -0.8]].some(([a, b]) => shaded(x + a, y + b) !== expected)) continue;
      if (trees.some(t => treeShade(x, y, t, eye, oak.crown, oak.treeHeight) || Math.hypot(x - t.x, y - t.y) < 3)) continue;   // behind a drawn tree
      // Skip samples a standing building or canopy covers, from above or from the camera.
      if (block.buildings.some(b => insideOutline(x, y, b.outline) || (!cut.has(b.id) && polygonShade(x, y, eye, b)))) continue;
      const [sx, sy] = host.screenAt(x, y, EYE), px = Math.round(sx + box.left), py = Math.round(sy + box.top);
      if (document.elementFromPoint(px, py)?.tagName !== 'CANVAS') continue;
      // Vote over a few pixels, so a thin painted roof edge crossing the sample does not decide it.
      const around = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].map(([a, b]) => ctx.getImageData(px + a, py + b, 1, 1).data);
      const [r, g, b] = around[0];
      if (g > r && g > b) continue;                     // leaves in front of the path
      const votes = around.reduce((n, [r, , b]) => n + (b > r + 20 ? 1 : r > b + 20 ? -1 : 0), 0);
      const drawn = votes > 1 ? true : votes < -1 ? false : null;
      if (drawn === expected) result[expected ? 'shade' : 'sun']++;
      else result.wrong.push({ x, y, expected, rgb: [r, g, b] });
    }
  }
  return result;
}"""


try:
    assert server.stdout.readline().strip() == f'http://127.0.0.1:{port}'
    assert urllib.request.urlopen(url).status == 200
    with sync_playwright() as p:
        exe = pathlib.Path(os.environ.get('LOCALAPPDATA', '')) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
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

        for width, height in [(1440, 900), (820, 1100), (390, 844)] if part in ('all', 'main') else []:
            context, page = open_page(width, height, reduced_motion='reduce')
            page.goto(url + '?block=phoenix-adams')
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

            page.goto(url + '?block=phoenix-adams')   # a fresh page for the revealed screenshot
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

        for block in BLOCKS if part == 'all' else [b for b in BLOCKS if b == part]:
            report = results[block]
            # First views and revealed views of every block, and the numbers on screen match the evaluation.
            for width, height in [(1440, 900), (820, 1100), (390, 844)]:
                context, page = open_page(width, height, reduced_motion='reduce')
                page.goto(f'{url}?block={block}')
                ready(page)
                fits_width(page)
                assert not small_text(page), small_text(page)
                expect(page.locator('#blocks a[aria-current=page]')).to_have_attribute('data-block', block)
                page.screenshot(path=str(out / f'{block}-{width}x{height}.png'))
                page.locator('#reveal').click()
                expect(page.locator('#best-result')).to_have_text(f"{report['search'] * 100:.1f}%")
                simple = bool(report['substituted'])
                expect(page.locator('#plan-title')).to_have_text('The simple plan' if simple else 'The search plan')
                if simple:
                    note = page.locator('#comparison-note').inner_text()
                    assert 'beats the search' in note and 'A tie' not in note, note
                    expect(page.locator('#summary')).to_contain_text('simple plan')
                expect(page.locator('#why')).not_to_be_empty()
                if width == 1440:
                    assert page.evaluate('(e => e.scrollHeight <= e.clientHeight)(document.querySelector("#plan"))'), block
                    page.screenshot(path=str(out / f'{block}-{width}x{height}-reveal.png'))
                context.close()

            # Every tree pit can be clicked in the home view.
            for width, height in [(1440, 900), (820, 1100)]:
                context, page = open_page(width, height, reduced_motion='reduce')
                page.goto(f'{url}?block={block}&plant=')
                ready(page)
                page.locator('#block').click()
                spots = page.locator('#spot option').evaluate_all('list => list.map(o => [Number(o.value), o.textContent])')
                for spot, label in spots:
                    page.locator('#viewport canvas').click(position=spot_at(page, spot))
                    expect(page.locator('#status')).to_have_text(f'{label.split(",")[0]} is blocked.')
                context.close()

            # The drawn shadows on both sidewalks agree with the scorer, read back from the pixels.
            context, page = open_page(1440, 900, reduced_motion='reduce')
            planted = ','.join(map(str, report['chosen'][:2]))
            for minutes in [600, 825, 990]:
                page.goto(f'{url}?block={block}&plant={planted}&overlay=off&time={minutes}')
                ready(page)
                page.wait_for_timeout(500)
                shot = base64.b64encode(page.screenshot()).decode()
                result = page.evaluate(SHADOW_CHECK, [shot, minutes / 60])
                assert result['wrong'] == [], (block, minutes, result)
                assert result['sun'] + result['shade'] >= 20, (block, minutes, result)
                print('shadow pixels', block, minutes, result['sun'], 'sun', result['shade'], 'shade')

            # The printed plan fits one page with nine trees.
            page.goto(f'{url}?block={block}&trees=9&view=search')
            ready(page)
            page.evaluate('window.print = () => {}')
            page.locator('#print').click()
            page.emulate_media(media='print')
            assert page.locator('#print-plan table tr').count() == 10, block
            pdf = page.pdf(format='Letter', prefer_css_page_size=True)
            assert b'/Count 1' in pdf, block
            (out / f'{block}-print.pdf').write_bytes(pdf)
            context.close()

        if part in BLOCKS:
            assert not errors, errors
            browser.close()
            print('Browser checks passed for', part)
            sys.exit()

        # The city links work from the keyboard and keep species, budget and time.
        context, page = open_page(1440, 900, reduced_motion='reduce')
        page.goto(url + '?species=red-maple&trees=4&time=900')
        ready(page)
        page.locator(f'#blocks a[data-block={BLOCKS[1]}]').focus()
        page.keyboard.press('Enter')
        page.wait_for_url(f'**block={BLOCKS[1]}**')
        ready(page)
        expect(page.locator('#species')).to_have_value('red-maple')
        expect(page.locator('#budget')).to_have_value('4')
        expect(page.locator('#clock')).to_have_text('15:00')
        context.close()

        # Phone: it starts close in, two fingers zoom, one finger slides along the street, a tap plants.
        context, page = open_page(390, 844, reduced_motion='reduce')
        page.goto(url + '?block=phoenix-adams')
        ready(page)
        client = context.new_cdp_session(page)

        def touch(kind, points):
            client.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [
                {'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(points)]})

        def gap():
            a, b = spot_at(page, 108), spot_at(page, 109)
            return ((a['x'] - b['x']) ** 2 + (a['y'] - b['y']) ** 2) ** 0.5

        assert gap() >= 44, gap()
        top = page.locator('#viewport').bounding_box()
        mid = top['y'] + 240
        before = gap()
        touch('touchStart', [(150, mid), (250, mid)])
        for step in range(1, 9):
            touch('touchMove', [(150 + step * 6, mid), (250 - step * 6, mid)])
        touch('touchEnd', [])
        page.wait_for_function('([g]) => { const h = document.querySelector("#viewport"), a = h.screenOf(108), b = h.screenOf(109); return Math.hypot(a[0]-b[0], a[1]-b[1]) < g * 0.8 }', arg=[before])
        page.locator('#view-reset').tap()
        start = spot_at(page, 108)['x']
        touch('touchStart', [(300, mid)])
        for step in range(1, 11):
            touch('touchMove', [(300 - step * 20, mid)])
        touch('touchEnd', [])
        page.wait_for_function('([x]) => document.querySelector("#viewport").screenOf(108)[0] < x - 80', arg=[start])
        ids = page.locator('#spot option').evaluate_all('list => list.map(o => Number(o.value)).filter(n => n >= 100)')
        visible = [i for i in ids if 30 < spot_at(page, i)['x'] < 320 and 140 < spot_at(page, i)['y'] < 300 and min(abs(i - 104), abs(i - 111)) > 1]        # trees need two spots between them
        assert visible, 'no spot in view after sliding'
        page.touchscreen.tap(spot_at(page, visible[-1])['x'] + top['x'], spot_at(page, visible[-1])['y'] + top['y'])
        expect(page.locator('#count')).to_have_text('3 of 6 trees planted')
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
