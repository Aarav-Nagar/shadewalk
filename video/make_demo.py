"""Record the narrated demo from the local page. Usage: python video/make_demo.py <output.mp4>"""
import os, pathlib, re, subprocess, sys, tempfile, time, wave
import imageio_ffmpeg
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parents[1]; out = pathlib.Path(sys.argv[1]).resolve(); tmp = pathlib.Path(tempfile.mkdtemp()); ff = imageio_ffmpeg.get_ffmpeg_exe()
LINES = [
 "A town can afford six street trees. Where should they go? A tree in the wrong spot can spend the afternoon shading a wall or an empty road. Shadewalk picks the spots that shade the most people walking.",
 "This is a street seen from above. Grey areas are shadows from trees and buildings. As the day plays, the sun moves and the shadows sweep across the sidewalks. The model checks both sidewalks every two metres, from nine in the morning to six in the evening.",
 "With no trees, walkers on this street are in the sun ninety two percent of the time. Shadewalk's plan cuts that to sixty two percent. The page compares it with two simple plans: even spacing on both sides, and even spacing on the better side.",
 "Real streets have driveways and hydrants. Click a planting spot to block it, and the plan moves its trees right away.",
 "Now change the tree. A small crapemyrtle gives much less shade than a willow oak. The sizes come from ranges published by North Carolina State Extension.",
 "Turn the street to run north to south, and the same six oaks do far less. In all twenty four settings we tried, trees gave between one point seven and three times as much shade on east to west streets. So plant those first.",
 "We also tested two hundred random streets. Shadewalk's plan gave a median of twenty one percent more shade than splitting trees between both sides. But even spacing on the better side usually tied with it. So the side matters, and exact spacing matters little.",
 "In sixty small cases we tried every possible layout, and the search always found the best score. The model still has limits. The streets are made up, crowns are solid spheres, and pipes, wires and soil are left out. A city would need to check a real site.",
 "Claude Code wrote the software at Aarav Nagar's request, and this narration is computer generated. Shadewalk. Put the shade where people walk.",
]
ps = ['Add-Type -AssemblyName System.Speech', '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer']
for i, t in enumerate(LINES): ps += [f"$s.SetOutputToWaveFile('{tmp / f'{i}.wav'}')", "$s.Speak('%s')" % t.replace("'", "''")]
(tmp / 'say.ps1').write_text('\n'.join(ps + ['$s.Dispose()']), encoding='utf-8-sig')
subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(tmp / 'say.ps1')], check=True)
def length(p):
    with wave.open(str(p)) as w: return w.getnframes() / w.getframerate()
dur = [length(tmp / f'{i}.wav') + 0.6 for i in range(len(LINES))]; print('narration', round(sum(dur), 1), 's', flush=True); assert 122 < sum(dur) < 176
port = '4190'; server = subprocess.Popen(['node', 'serve.mjs'], cwd=root, env={**os.environ, 'PORT': port}, stdout=subprocess.DEVNULL); time.sleep(1)
try:
    with sync_playwright() as p:
        exe = pathlib.Path(os.environ['LOCALAPPDATA']) / 'ms-playwright/chromium-1255/chrome-win64/chrome.exe'
        ctx = p.chromium.launch(executable_path=str(exe) if exe.exists() else None).new_context(viewport={'width': 1280, 'height': 720}, record_video_dir=str(tmp / 'v'), record_video_size={'width': 1280, 'height': 720})
        page = ctx.new_page(); page.goto(f'http://127.0.0.1:{port}/'); page.wait_for_selector('#layouts input')
        for top in (300, 0): page.evaluate('t => scrollTo({ top: t, behavior: "instant" })', top); time.sleep(0.6)  # the recorder needs a repaint to use the full frame
        start = time.monotonic(); at = 0.0
        def end(i):
            global at
            at += dur[i]; late = time.monotonic() - start - at
            if late > 0.3: print('late in', i, round(late, 1))
            time.sleep(max(0, -late))
        def see(what, gap=20):
            page.evaluate("([w, g]) => scrollTo({ top: scrollY + document.querySelector(w).getBoundingClientRect().top - g, behavior: 'smooth' })", [what, gap]); time.sleep(0.9)
        def slide(name, value):
            page.eval_on_selector(f'[name={name}]', "(e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }", str(value))
        end(0)
        see('.stage'); page.locator('#hour').fill('9')
        for _ in range(2): page.click('#play'); time.sleep(7.4)
        end(1)
        page.locator('#hour').fill('14')
        for v in ('none', 'best', 'both', 'one', 'best'): page.check(f'#layouts input[value={v}]'); time.sleep(2.6)
        end(2)
        box = page.locator('#map').bounding_box(); s = box['width'] / 1240
        for x in (50, 70, 34, 18): page.mouse.click(box['x'] + (20 + x * 10) * s, box['y'] + 88 * s); time.sleep(1.2)
        end(3)
        page.click('#clear'); page.select_option('[name=species]', 'crapemyrtle'); time.sleep(dur[4] * 0.55); page.select_option('[name=species]', 'willow-oak'); end(4)
        for b in range(85, -1, -5): slide('bearing', b); time.sleep(0.15)
        time.sleep(4); see('figure', 60); end(5)
        slide('bearing', 90); see('#findings', 30); end(6)
        see('#model h3', 60); end(7)
        page.evaluate("scrollTo({top:0,behavior:'smooth'})"); end(8); time.sleep(0.5)
        raw = page.video.path(); total = time.monotonic() - start; ctx.close()
finally: server.terminate()
args = []
for i in range(len(LINES)): args += ['-i', str(tmp / f'{i}.wav')]
mix = ''.join(f'[{i}]apad=pad_dur=0.6[a{i}];' for i in range(len(LINES))) + ''.join(f'[a{i}]' for i in range(len(LINES))) + f'concat=n={len(LINES)}:v=0:a=1[a]'
subprocess.run([ff, '-y', '-loglevel', 'error', *args, '-filter_complex', mix, '-map', '[a]', '-ar', '44100', str(tmp / 'all.wav')], check=True)
info = subprocess.run([ff, '-i', raw], capture_output=True, text=True).stderr; h, m, s = re.search(r'Duration: (\d+):(\d+):([\d.]+)', info).groups()
skip = max(0, int(h) * 3600 + int(m) * 60 + float(s) - total)
subprocess.run([ff, '-y', '-loglevel', 'error', '-ss', f'{skip:.2f}', '-i', raw, '-i', str(tmp / 'all.wav'), '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', str(out)], check=True)
print('saved', out, out.stat().st_size)
