import { DEFAULTS, LENGTH, WIDTH, PIT_STEP, WALK, sun, ray, wallShade, treeShade, build, value, optimize, evenBoth, evenOneSide, pits } from './engine.js';
import { species } from './species.js';
import results from './results.js';
const $ = s => document.querySelector(s), form = $('#form'), map = $('#map'), g = map.getContext('2d');
const pct = x => (100 * x).toFixed(1) + '%', blocked = new Set(), pad = 20, roof = 55, k = 10;   // k: pixels per metre
const compass = b => ['north', 'north-east', 'east', 'south-east', 'south'][Math.round(b / 45)];
form.species.innerHTML = species.map(s => `<option value="${s.id}">${s.name}</option>`).join(''); form.species.value = 'willow-oak';
let model, layouts, shown = 'best', o;

function read() {
  const f = form.elements, s = species.find(x => x.id === f.species.value), n = name => Number(f[name].value);
  o = { ...DEFAULTS, trees: n('trees'), bearing: n('bearing'), latitude: n('latitude'), heightA: n('heightA'), heightB: n('heightB'), footA: n('footA') / 100, day: n('day'),
    crown: s.crown, treeHeight: s.treeHeight, spacing: Math.max(8, Math.ceil(s.crown * 0.8 / PIT_STEP) * PIT_STEP), blocked: [...blocked] };
  $('#o-trees').value = $('#h-trees').value = o.trees; $('#o-bearing').value = `${compass(o.bearing)}, ${o.bearing}°`; $('#o-latitude').value = o.latitude + '°';
  $('#o-heightA').value = o.heightA + ' m'; $('#o-heightB').value = o.heightB + ' m'; $('#o-footA').value = Math.round(o.footA * 100) + '%';
  model = build(o);
  layouts = { best: ['Shadewalk’s pick', optimize(model)], one: ['Even, on the better side', evenOneSide(model)], both: ['Even, on both sides', evenBoth(model)], none: ['No trees', []] };
  const top = Math.max(0.001, value(model, layouts.best[1]));
  $('#layouts').innerHTML = Object.entries(layouts).map(([id, [name, trees]]) => { const v = value(model, trees);
    return `<label><input type="radio" name="layout" value="${id}" ${id === shown ? 'checked' : ''}><span>${name}</span><span class="track"><span class="bar" style="display:block;width:${100 * v / top}%"></span></span><b>${pct(v)}</b></label>`; }).join('');
  const best = value(model, layouts.best[1]), one = value(model, layouts.one[1]), both = value(model, layouts.both[1]), placed = layouts.best[1].length;
  $('#verdict').textContent = placed < o.trees ? `Only ${placed} trees fit at ${o.spacing} m apart.`
    : `Without trees, walkers are in the sun ${pct(model.before)} of the time. This plan cuts that to ${pct(model.before - best)}. ` +
      (best < 0.0005 ? 'The buildings already do the shading here.' : best / one < 1.02 ? 'Even spacing on the better side does almost as well.' : best / both < 1.02 ? 'Even spacing on both sides does almost as well.' : `That is ${Math.round(100 * (best / Math.max(one, both) - 1))}% more shade than the best evenly spaced plan.`);
  draw();
}
function draw() {
  const hour = Number($('#hour').value), s = sun(o.latitude, o.day, hour), u = ray(o.bearing, s), trees = layouts[shown][1], top = roof;
  $('#clock').value = `${Math.floor(hour)}:${String(Math.round(hour % 1 * 60)).padStart(2, '0')}`;
  g.fillStyle = '#d9cfb9'; g.fillRect(0, 0, map.width, map.height);
  const X = x => pad + x * k, Y = y => top + y * k;
  g.fillStyle = '#f3dfae'; g.fillRect(X(0), Y(0), LENGTH * k, WIDTH * k); g.fillStyle = '#dcd6c8'; g.fillRect(X(0), Y(4), LENGTH * k, 12 * k);
  g.strokeStyle = '#fff'; g.setLineDash([18, 16]); g.lineWidth = 2; g.beginPath(); g.moveTo(X(0), Y(10)); g.lineTo(X(LENGTH), Y(10)); g.stroke(); g.setLineDash([]);
  g.fillStyle = 'rgba(38,48,66,.5)'; const step = 0.2;
  for (let y = step / 2; y < WIDTH; y += step) {
    if (wallShade(y, u, o.heightA, o.heightB)) { g.fillRect(X(0), Y(y - step / 2), LENGTH * k, step * k); continue; }
    for (const [a, b] of runs(x => trees.some(t => treeShade(x, y, t, u, o.crown, o.treeHeight)), step)) g.fillRect(X(a), Y(y - step / 2), (b - a) * k, step * k);
  }
  g.fillStyle = '#8c8069'; g.fillRect(0, 0, map.width, top); g.fillRect(0, Y(WIDTH), map.width, map.height);
  g.fillStyle = '#fff'; g.font = '600 15px "Segoe UI",sans-serif'; g.textBaseline = 'middle';
  g.fillText(`Buildings, ${o.heightA} m`, X(0), top / 2); g.fillText(`Buildings, ${o.heightB} m`, X(0), Y(WIDTH) + (map.height - Y(WIDTH)) / 2);
  for (const p of pits()) { const off = blocked.has(p.id); g.lineWidth = 2; g.strokeStyle = off ? '#a32a1c' : 'rgba(60,60,40,.55)';
    if (off) { g.beginPath(); g.moveTo(X(p.x) - 5, Y(p.y) - 5); g.lineTo(X(p.x) + 5, Y(p.y) + 5); g.moveTo(X(p.x) + 5, Y(p.y) - 5); g.lineTo(X(p.x) - 5, Y(p.y) + 5); g.stroke(); } else g.strokeRect(X(p.x) - 4, Y(p.y) - 4, 8, 8); }
  for (const t of trees) { g.beginPath(); g.arc(X(t.x), Y(t.y), o.crown / 2 * k, 0, 7); g.fillStyle = 'rgba(47,107,60,.55)'; g.fill(); g.strokeStyle = '#1f4d2a'; g.lineWidth = 2; g.stroke(); g.beginPath(); g.arc(X(t.x), Y(t.y), 4, 0, 7); g.fillStyle = '#4a3220'; g.fill(); }
  arrow(map.width - 60, top / 2, -o.bearing * Math.PI / 180, 'N', '#fff'); arrow(map.width - 170, top / 2, Math.atan2(u[1], u[0]), 'Sun', '#ffd77a');
}
function runs(test, step) { const out = []; let from = null; for (let x = step / 2; x < LENGTH + step; x += step) { const on = x < LENGTH && test(x); if (on && from === null) from = x - step / 2; if (!on && from !== null) { out.push([from, x - step / 2]); from = null; } } return out; }
function arrow(x, y, a, text, color) { g.save(); g.fillStyle = g.strokeStyle = color; g.fillText(text, x + 24, y); g.translate(x, y); g.rotate(a); g.lineWidth = 3; g.beginPath(); g.moveTo(-15, 0); g.lineTo(10, 0); g.stroke(); g.beginPath(); g.moveTo(17, 0); g.lineTo(6, -7); g.lineTo(6, 7); g.fill(); g.restore(); }

form.addEventListener('input', read); form.addEventListener('submit', e => e.preventDefault()); $('#hour').addEventListener('input', () => { stop(); draw(); });
$('#layouts').addEventListener('change', e => { shown = e.target.value; draw(); });
map.addEventListener('click', e => {
  const r = map.getBoundingClientRect(), x = ((e.clientX - r.left) * map.width / r.width - pad) / k, y = ((e.clientY - r.top) * map.height / r.height - roof) / k;
  const p = pits().map(p => [Math.hypot(p.x - x, p.y - y), p.id]).sort((a, b) => a[0] - b[0])[0];
  if (p[0] < 3) { blocked.has(p[1]) ? blocked.delete(p[1]) : blocked.add(p[1]); read(); }
});
$('#clear').addEventListener('click', () => { blocked.clear(); read(); });
let timer = null; const stop = () => { clearInterval(timer); timer = null; $('#play').textContent = 'Play the day'; };
$('#play').addEventListener('click', () => { if (timer) return stop(); const h = $('#hour'); if (+h.value >= 18) h.value = 9; $('#play').textContent = 'Pause';
  timer = setInterval(() => { h.value = +h.value + 0.25; draw(); if (+h.value >= 18) stop(); }, 180); });

const q = results.random200, ratios = results.sensitivity.map(s => s.ratio), sc = results.searchCheck;
$('#found').innerHTML = `
<p><strong>Plant east–west streets first.</strong> The same trees gave ${Math.min(...ratios).toFixed(1)} to ${Math.max(...ratios).toFixed(1)} times as much shade there as on north–south streets, in all ${ratios.length} settings we tried.</p>
<p><strong>Then pick the right side.</strong> On ${q.streets} random streets, Shadewalk’s plan gave a median of ${Math.round(100 * q.medianGainOverBoth)}% more shade than splitting trees evenly between both sides.</p>
<p><strong>Exact spacing matters little.</strong> Even spacing on the better side usually tied with Shadewalk. Our search beat it by more than 10% on only ${q.gainOverOneAbove10pct} of ${q.streets} streets. The better side depends on the street, so check it first.</p>
<p>In ${sc.cases} small cases, the search found the same score as trying every possible layout in ${sc.same}.</p>`;
const c = results.bearings, x = i => 50 + i * 48, y = v => 220 - v * 500;
$('#chart').innerHTML = [0, .1, .2, .3, .4].map(v => `<line x1="40" x2="620" y1="${y(v)}" y2="${y(v)}" stroke="#cfc7b4"/><text x="34" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join('') +
  c.map((b, i) => `<rect x="${x(i)}" y="${y(b.best)}" width="34" height="${220 - y(b.best)}" fill="${b.bearing > 70 && b.bearing < 110 ? '#2f6b3c' : '#9db88f'}"/><text x="${x(i) + 17}" y="238" text-anchor="middle">${b.bearing}°</text>`).join('') +
  `<text x="${x(0) + 17}" y="258" text-anchor="middle">north–south</text><text x="${x(6) + 17}" y="258" text-anchor="middle">east–west</text>`;
$('#tables').innerHTML = `<details><summary>All ${ratios.length} settings</summary><div class="scroll"><table><tr><th>Changed</th><th>To</th><th class="n">East–west</th><th class="n">North–south</th><th class="n">Ratio</th></tr>${results.sensitivity.map(s => `<tr><td>${s.name}</td><td>${s.label}</td><td class="n">${pct(s.eastWest)}</td><td class="n">${pct(s.northSouth)}</td><td class="n">${s.ratio.toFixed(1)}</td></tr>`).join('')}</table></div></details>`;
$('#species').innerHTML = `<tr><th>Tree</th><th class="n">Height used</th><th class="n">Crown used</th><th>Published range</th></tr>` + species.map(s => `<tr><td>${s.name}, <i>${s.latin}</i></td><td class="n">${s.treeHeight} m</td><td class="n">${s.crown} m</td><td><a href="${s.source}">${s.range}</a></td></tr>`).join('');
read();
