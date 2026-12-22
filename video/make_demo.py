"""Record the narrated demo from the local page.

    python video/make_demo.py <output.mp4>   record the video (Windows, uses the built-in computer voice)
    python video/make_demo.py --check        build the narration, check its length and click through the scenes

Every number spoken comes from eval/results.json.
"""
import json, os, pathlib, re, subprocess, sys, tempfile, time, wave

from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parents[1]
check = sys.argv[1] == '--check'
tmp = pathlib.Path(tempfile.mkdtemp())
results = json.loads((root / 'eval/results.json').read_text())
tucson, austin, la, phoenix = (next(b for b in results['realBlocks'] if b['id'] == i)
                               for i in ('tucson-stone', 'austin-congress', 'la-spring', 'phoenix-adams'))


def pct(number):
    return f'{number * 100:.1f} percent'


def row(block, assumption, value):
    return next(r for r in block['sensitivity'] if r['assumption'] == assumption and r['value'] == value)


myrtle = row(tucson, 'Tree species', 'crapemyrtle')
crowd = row(la, 'Walkers on the first side', '0.7')
heights = max(r['shortfall'] for b in results['realBlocks'] for r in b['sensitivity']
              if r['assumption'].startswith('Height') and 'shortfall' in r)

LINES = [
    f"These shadows are crossing {tucson['street']} in Tucson on the fifteenth of July. "
    "Buildings shade parts of the walk for a few hours, then the sun moves on.",
    "A city has money for a few street trees. Which planting spots should get them? "
    "Shadewalk scores a plan by the share of walking time it moves from sun to shade, on both sidewalks, from nine to six.",
    f"Before any planting, walkers here are in the sun {pct(tucson['before'])} of the time. "
    f"The {tucson['sides'][0]} sidewalk gets {tucson['sunMinutes'][0]} minutes of sun a day, and the "
    f"{tucson['sides'][1]} sidewalk gets {tucson['sunMinutes'][1]}. So the choice is not obvious. "
    "You can plant on the map, or block a spot that has a driveway.",
    f"Now reveal the search. With six willow oaks it moves {pct(tucson['best'])} of walking time into shade. "
    f"Even spacing on the better side gets {pct(tucson['one'])}, and even spacing on both sides gets {pct(tucson['both'])}. "
    "The page also says where the search planted and you did not.",
    f"The tree matters. With crapemyrtles, the best plan moves only {pct(myrtle['best'])}, "
    f"and keeping the oak spots would give up {pct(myrtle['shortfall'])} of that.",
    f"In Austin, on Congress Avenue, the search gets {pct(austin['best'])} and the better side rule gets "
    f"{pct(austin['one'])}, so the simple rule is nearly as good. On Spring Street in Los Angeles the search gets "
    f"{pct(la['best'])} against {pct(la['one'])}. If seven in ten walkers use one side there, the old spots give up "
    f"{pct(crowd['shortfall'])} of what a new search finds.",
    f"In Phoenix the search does not win. Mapped canopies already cover the north sidewalk. The search alone found "
    f"{pct(phoenix['search'])}, and simple even spacing found {pct(phoenix['one'])}. The page shows the simple plan and says so.",
    f"We checked the search against every possible layout on a smaller version of each block. Changing the assumed "
    f"building and canopy heights cost the chosen plan at most {pct(heights)}. Limits remain. Crowns are solid spheres, "
    "the ground is flat, and pipes, wires, driveways and existing trees are missing. A city would need to survey every spot.",
    "Claude Code and OpenAI Codex models wrote the code at Aarav Nagar's request. This narration is a computer voice. "
    "Shadewalk. Put the shade where people walk.",
]
for block in (tucson, austin, la, phoenix):          # the script must not claim a check that failed
    assert block['searchCheck']['search'] == block['searchCheck']['exact'], block['id']
assert austin['best'] >= austin['one'] and phoenix['substituted']


def narrate():
    ps = ['Add-Type -AssemblyName System.Speech', '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer']
    for i, line in enumerate(LINES):
        ps += [f"$s.SetOutputToWaveFile('{tmp / f'{i}.wav'}')", "$s.Speak('%s')" % line.replace("'", "''")]
    (tmp / 'say.ps1').write_text('\n'.join(ps + ['$s.Dispose()']), encoding='utf-8-sig')
    subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(tmp / 'say.ps1')], check=True)
    lengths = []
    for i in range(len(LINES)):
        with wave.open(str(tmp / f'{i}.wav')) as sound:
            lengths.append(sound.getnframes() / sound.getframerate() + 0.6)
    return lengths


durations = narrate()
print('narration', round(sum(durations), 1), 's', flush=True)
assert 125 <= sum(durations) <= 170, 'narration must be 125 to 170 seconds'

port = '4193'
url = f'http://127.0.0.1:{port}/'
server = subprocess.Popen(['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': port}, stdout=subprocess.PIPE, text=True)
try:
    server.stdout.readline()
    with sync_playwright() as p:
        exe = pathlib.Path(os.environ.get('LOCALAPPDATA', '')) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
        browser = p.chromium.launch(executable_path=str(exe) if exe.exists() else None,
                                    args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] if check else [])
        size = {'width': 1440, 'height': 900}
        record = {} if check else {'record_video_dir': str(tmp / 'v'), 'record_video_size': size}
        context = browser.new_context(viewport=size, **record)
        page = context.new_page()

        def ready(query):
            page.goto(url + query)
            page.wait_for_selector('#reveal:not([disabled])', timeout=60000)

        def pause(seconds):
            if not check:
                time.sleep(seconds)

        def scroll(selector):
            page.locator(selector).evaluate("e => e.scrollIntoView({ behavior: 'smooth', block: 'start' })")
            pause(1)

        def play_day():
            page.locator('#hour').fill('540')
            page.locator('#play').click()

        def plant():
            page.locator('#play').click()
            page.locator('#hour').fill('825')
            page.locator('#spot').select_option(index=20)
            page.locator('#apply-spot').click()

        def reveal():
            page.locator('#reveal').click()

        def species():
            page.locator('#species').select_option('crapemyrtle')

        def cities():
            ready('?block=austin-congress&view=search&time=825')
            pause(durations[5] / 2 - 2)
            ready('?block=la-spring&view=search&time=825')

        steps = [play_day, lambda: None, plant, reveal, species, cities,
                 lambda: ready('?block=phoenix-adams&view=search&time=825'), lambda: scroll('#findings-title'),
                 lambda: page.evaluate("scrollTo({ top: 0, behavior: 'smooth' })")]
        ready('?time=540')
        start, at = time.monotonic(), 0.0
        for step, duration in zip(steps, durations):
            step()
            at += duration
            late = time.monotonic() - start - at
            if late > 0.3 and not check:
                print('late by', round(late, 1), 's')
            pause(max(0, -late))
        total = time.monotonic() - start
        raw = None if check else page.video.path()
        context.close()
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)

if check:
    print('smoke check passed; no video recorded')
    sys.exit()

import imageio_ffmpeg

out, ff = pathlib.Path(sys.argv[1]).resolve(), imageio_ffmpeg.get_ffmpeg_exe()
inputs = [part for i in range(len(LINES)) for part in ('-i', str(tmp / f'{i}.wav'))]
mix = ''.join(f'[{i}]apad=pad_dur=0.6[a{i}];' for i in range(len(LINES)))
mix += ''.join(f'[a{i}]' for i in range(len(LINES))) + f'concat=n={len(LINES)}:v=0:a=1[a]'
subprocess.run([ff, '-y', '-loglevel', 'error', *inputs, '-filter_complex', mix, '-map', '[a]', '-ar', '44100',
                str(tmp / 'all.wav')], check=True)
info = subprocess.run([ff, '-i', raw], capture_output=True, text=True).stderr
h, m, s = re.search(r'Duration: (\d+):(\d+):([\d.]+)', info).groups()
skip = max(0, int(h) * 3600 + int(m) * 60 + float(s) - total)
subprocess.run([ff, '-y', '-loglevel', 'error', '-ss', f'{skip:.2f}', '-i', raw, '-i', str(tmp / 'all.wav'),
                '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
                '-movflags', '+faststart', str(out)], check=True)
print('saved', out, out.stat().st_size)
