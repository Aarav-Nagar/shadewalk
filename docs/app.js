import { DEFAULTS, fits, value } from './engine.js';
import { exposure, sampleBlock, spacingFor } from './block-model.js';
import { makeScene } from './scene.js';
import { species } from './species.js';
import results from './results.js';

const $ = id => document.getElementById(id);
const percent = number => (number * 100).toFixed(1) + '%';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const response = await fetch(new URL('./blocks/phoenix-adams.json', import.meta.url));
if (!response.ok) {
  $('status').textContent = 'The street data could not be loaded. Reload the page to try again.';
  throw Error('Street data could not be loaded.');
}
const block = await response.json();
const layout = sampleBlock(block);
const byId = new Map(layout.candidates.map(p => [p.id, p]));
const url = new URL(location.href);
const params = url.searchParams;
const initialSpecies = species.find(s => s.id === params.get('species')) ?? species[1];
const budgets = [3, 4, 5, 6, 7, 8, 9];
const min = DEFAULTS.from * 60, max = DEFAULTS.to * 60;
const readIds = name => [...new Set((params.get(name) ?? '').split(',').filter(Boolean).map(Number))].filter(id => byId.has(id));
const state = {
  species: initialSpecies.id,
  budget: budgets.includes(Number(params.get('trees'))) ? Number(params.get('trees')) : 6,
  manual: [],
  blocked: readIds('blocked'),
};
for (const id of params.has('plant') ? readIds('plant') : [104, 111]) {
  if (state.manual.length < state.budget && !state.blocked.includes(id) && byId.has(id) &&
      fits(byId.get(id), state.manual.map(id => byId.get(id)), spacingFor(initialSpecies))) state.manual.push(id);
}
const history = [];
let mode = 'plant', showSearch = params.get('view') === 'search', plans, requestId = 0, previousRequest;
let revealed = showSearch || params.get('compare') === '1';
$('overlay').checked = params.get('overlay') !== 'off';
const models = new Map();
let time = params.has('time') && Number.isFinite(Number(params.get('time')))
  ? Math.min(max, Math.max(min, Math.round(Number(params.get('time'))))) : 13 * 60 + 45;
const restTime = time;
let playing = false, animation = 0, lastTick = 0, sweep = 0;
const worker = new Worker(new URL('./model-worker.js', import.meta.url), { type: 'module' });

$('street').textContent = block.street;
$('extent-short').textContent = block.limits;
const date = new Date(Date.UTC(2025, 0, block.day));
const seasonDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date);
$('solar-date').textContent = `${seasonDate}, solar time`;
$('extent').href = `https://www.openstreetmap.org/#map=19/${block.latitude}/${block.longitude}`;
$('scale-max').textContent = `${max - min} minutes`;
const total = block.buildings.length;
const count = test => block.buildings.filter(test).length;
const share = n => `${n} (${Math.round(n / total * 100)}%)`;
const tagged = count(b => b.heightSource === 'height'), levels = count(b => b.heightSource === 'levels');
const canopies = count(b => b.roof && b.heightSource === 'default'), plain = total - tagged - levels - canopies;
$('height-info').textContent = `Of ${total} mapped footprints and building parts, ${share(tagged)} have a tagged height. ${share(levels)} are estimated from a tagged floor count at 3 m per floor. The other ${share(total - tagged - levels)} are assumed: ${block.defaultHeight} m for ${plain} buildings and ${block.roofHeight} m for ${canopies} open canopies.`;
const canopyCheck = results.realBlocks.find(r => r.id === block.id)?.canopySensitivity;
if (canopyCheck) {
  const list = key => canopyCheck.map(c => `${percent(c[key])} at ${c.roofHeight} m`).join(', ');
  const same = new Set(canopyCheck.map(c => percent(c.best))).size === 1;
  $('canopy-info').textContent = `The map marks open canopies but not their height, so we treat each as a thin roof you can walk under. That height matters: walkers are in the sun before planting ${list('before')}. With six willow oaks the search moves ${same ? `${percent(canopyCheck[0].best)} of walking time into shade under all three heights` : list('best')}.`;
}
for (const s of species) $('species').add(new Option(s.name, s.id));
for (const count of budgets) $('budget').add(new Option(count, count));
for (const p of layout.candidates) $('spot').add(new Option(`${p.label}, ${p.side ? 'south' : 'north'} side`, p.id));
// The parts of the map hidden behind the title and controls, so the block is framed in what is left.
function insets() {
  const box = $('viewport').getBoundingClientRect();
  if (box.width >= 1100) return { left: 20, right: 385, top: 170, bottom: 140 };
  if (box.width > 640) return { left: 10, right: 60, top: 90, bottom: 120 };
  return { left: 4, right: 4, top: 100, bottom: 135 };
}
const scene = makeScene($('viewport'), block, layout, interact, reduced, insets, () => stopSweep());
$('viewport').dataset.view = scene.kind;
$('fallback').hidden = scene.kind === '3d';
$('zoom-in').onclick = () => { stopSweep(); scene.zoomBy(1.22); };
$('zoom-out').onclick = () => scene.zoomBy(1 / 1.22);
$('view-reset').onclick = () => scene.resetView();

function selectedSpecies() { return species.find(s => s.id === state.species); }
function geometryKey(s) { return JSON.stringify([s.crown, s.treeHeight, block.day]); }
function requestPlans() {
  const s = selectedSpecies();
  const settings = { day: block.day, crown: s.crown, treeHeight: s.treeHeight, spacing: spacingFor(s),
    trees: state.budget, blocked: state.blocked };
  const key = JSON.stringify(settings);
  if (key === previousRequest) return;
  plans = undefined;
  worker.postMessage({ id: ++requestId, settings, ...(requestId === 1 && { block }) });
  previousRequest = key;
}
function announce(message) { $('status').textContent = message; }
worker.onmessage = ({ data }) => {
  if (data.prepared) models.set(data.geometryKey, data.prepared);
  if (data.id !== requestId) return;
  if (data.error) { announce('The shade calculation failed. Reload the page to try again.'); return; }
  plans = data.plans;
  update();
};
worker.onerror = () => announce('The shade calculation failed. Reload the page to try again.');

function record() {
  history.push(structuredClone(state));
  if (history.length > 40) history.shift();
}
function interact(id) {
  const spot = byId.get(id);
  if (!spot) return;
  stopSweep();
  $('spot').value = String(id);
  if (showSearch) showSearch = false;
  if (mode === 'block') {
    record();
    if (state.blocked.includes(id)) {
      state.blocked = state.blocked.filter(p => p !== id);
      announce(`${spot.label} is open again.`);
    } else {
      state.blocked.push(id);
      state.manual = state.manual.filter(p => p !== id);
      announce(`${spot.label} is blocked.`);
    }
  } else if (state.blocked.includes(id)) {
    announce(`${spot.label} is blocked. Use Block spots to reopen it.`);
  } else if (state.manual.includes(id)) {
    record();
    state.manual = state.manual.filter(p => p !== id);
    announce(`Tree removed from ${spot.label}.`);
  } else if (state.manual.length >= state.budget) {
    announce('Your tree budget is full. Remove a tree or raise the budget.');
  } else if (!fits(spot, state.manual.map(p => byId.get(p)), spacingFor(selectedSpecies()))) {
    announce(`Leave at least ${spacingFor(selectedSpecies()).toFixed(1).replace(/\.0$/, '')} m between trees.`);
  } else {
    record();
    state.manual.push(id);
    announce(`Tree planted at ${spot.label}.`);
  }
  update();
}
function comparison(manualScore) {
  const visible = revealed && Boolean(plans);
  $('comparison').hidden = !visible;
  $('reveal').disabled = !plans;
  $('reveal').textContent = !plans ? 'Calculating shade…' : !revealed ? 'Reveal the search plan'
    : showSearch ? 'Show my trees on the map' : 'Show the search plan on the map';
  $('reveal').setAttribute('aria-expanded', String(visible));
  if (!visible) return;
  const rows = [['my', manualScore], ['best', plans.best], ['both', plans.both], ['one', plans.one]];
  const widest = Math.max(...rows.map(r => r[1]), 1e-9);
  for (const [name, score] of rows) {
    $(`${name}-result`).textContent = percent(score);
    $(`${name}-result`).parentElement.style.setProperty('--share', `${score / widest * 100}%`);
  }
  const text = [];
  const ties = [['even spacing on the better side', plans.one], ['even spacing on both sides', plans.both]]
    .filter(([, score]) => percent(score) === percent(plans.best)).map(([name]) => name);
  if (ties.length) text.push(`A tie: ${ties.join(' and ')} does as well as the search here.`);
  if (state.manual.length !== plans.chosen.length) text.push(`Your plan uses ${trees(state.manual.length)}. The search plan uses ${plans.chosen.length}.`);
  if (plans.bothCount !== plans.chosen.length || plans.oneCount !== plans.chosen.length) text.push(
    `With this spacing and blocking, the both-sides plan fits ${plans.bothCount} trees and the better-side plan fits ${plans.oneCount}.`);
  $('comparison-note').textContent = text.join(' ');
}
const trees = n => `${n} ${n === 1 ? 'tree' : 'trees'}`;
function summary(model, ids) {                          // one sentence and one bar: the whole walk, sun and shade
  if (!model) return;
  const moved = value(model, model.candidates.filter(p => ids.includes(p.id)));
  const left = Math.max(0, model.before - moved);
  const whose = showSearch && plans ? `The search plan’s ${trees(ids.length)}` : `Your ${trees(ids.length)}`;
  const verb = ids.length === 1 && !(showSearch && plans) ? 'cuts' : 'cut';
  const strong = text => Object.assign(document.createElement('strong'), { textContent: text });
  if (ids.length) $('summary').replaceChildren(`${whose} ${verb} walking time in the sun from ${percent(model.before)} to `, strong(percent(left)), '.');
  else $('summary').replaceChildren('With no new trees, walkers are in the sun ', strong(percent(model.before)), ' of the time.');
  const sunny = side => {                               // average minutes in sun before planting
    const at = model.cells.map((c, i) => [c, model.minutes[i]]).filter(([c]) => c.side === side);
    return Math.round(at.reduce((sum, [, m]) => sum + m, 0) / at.length);
  };
  $('sides').textContent = `With no new trees, from ${formatTime(min)} to ${formatTime(max)} the north sidewalk gets ${sunny(0)} minutes of sun and the south gets ${sunny(1)}, if its open canopies are ${block.roofHeight} m high.`;
  $('plan-title').textContent = showSearch && plans ? 'The search plan' : 'Your planting plan';
  const parts = [1 - model.before, moved, left];
  [...$('walk').children].forEach((part, i) => { part.style.width = `${parts[i] * 100}%`; });
  $('walk').setAttribute('aria-label', `Walking time: ${percent(parts[0])} shade already, ${percent(moved)} shaded by the trees, ${percent(left)} still in sun.`);
  document.querySelector('.walk-key .gained').textContent = showSearch && plans ? 'search trees' : 'from your trees';
}
function update() {
  requestPlans();
  const s = selectedSpecies(), model = models.get(geometryKey(s));
  const active = showSearch && plans ? plans.chosen : state.manual;
  const chosen = ids => model.candidates.filter(p => ids.includes(p.id));
  const minutes = model && exposure(model, chosen(active));
  scene.update({ species: s, active, overlay: $('overlay').checked, minutes, maxMinutes: max - min,
    status: id => state.blocked.includes(id) ? 'blocked' : active.includes(id) ? showSearch ? 'search' : 'planted' : 'open' });
  $('count').textContent = `${state.manual.length} of ${state.budget} trees planted`;
  summary(model, active);
  $('species').value = state.species;
  $('budget').value = state.budget;
  $('plant').setAttribute('aria-pressed', String(mode === 'plant'));
  $('block').setAttribute('aria-pressed', String(mode === 'block'));
  $('apply-spot').textContent = mode === 'plant' ? 'Plant' : 'Toggle';
  $('undo').disabled = history.length === 0;
  $('reset').disabled = state.manual.length === 0 && state.blocked.length === 0;
  comparison(model ? value(model, chosen(state.manual)) : 0);
}
$('plant').onclick = () => { mode = 'plant'; showSearch = false; announce('Select a spot to add or remove a tree.'); update(); };
$('block').onclick = () => { mode = 'block'; showSearch = false; announce('Select a spot to block or reopen it.'); update(); };
$('apply-spot').onclick = () => interact(Number($('spot').value));
$('overlay').onchange = update;
$('species').onchange = () => {
  record();
  state.species = $('species').value;
  const kept = [];
  for (const id of state.manual) if (fits(byId.get(id), kept.map(p => byId.get(p)), spacingFor(selectedSpecies()))) kept.push(id);
  if (kept.length < state.manual.length) announce('Removed trees too close together for the new species.');
  state.manual = kept;
  update();
};
$('budget').onchange = () => {
  record();
  state.budget = Number($('budget').value);
  if (state.manual.length > state.budget) announce('Removed the most recently placed trees to fit the budget.');
  state.manual = state.manual.slice(0, state.budget);
  update();
};
$('undo').onclick = () => { Object.assign(state, history.pop()); showSearch = false; announce('Undid the last change.'); update(); };
$('reset').onclick = () => { record(); state.manual = []; state.blocked = []; showSearch = false; announce('Cleared trees and blocked spots.'); update(); };
$('reveal').onclick = () => {
  stopSweep();
  showSearch = !revealed || !showSearch;
  revealed = true;
  update();
};
const formatTime = mins => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
Object.assign($('hour'), { min, max, step: 1, value: time });
$('early').textContent = formatTime(min);
$('late').textContent = formatTime(max);
function setTime() {
  const rounded = Math.round(time);
  $('hour').value = rounded;
  $('hour').setAttribute('aria-valuetext', `${formatTime(rounded)} solar time`);
  $('clock').textContent = formatTime(rounded);
  scene.setTime(time / 60);
}
function tick(now) {
  if (!playing) return;
  if (lastTick && now - lastTick < 33) { animation = requestAnimationFrame(tick); return; }
  if (lastTick) time += Math.min(now - lastTick, 85) * 0.017;
  if (time > max) time = min;
  lastTick = now;
  setTime();
  animation = requestAnimationFrame(tick);
}
function play(enabled) {
  stopSweep();
  playing = enabled;
  cancelAnimationFrame(animation);
  lastTick = 0;
  $('play').setAttribute('aria-label', enabled ? 'Pause day' : 'Play day');
  if (enabled) animation = requestAnimationFrame(tick);
}
// The one piece of motion the page starts itself: the day passes once, then the sun settles back.
function openingSweep() {
  const day = 5500, back = 1300;
  let start;
  const ease = t => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
  const step = now => {
    start ??= now;
    const t = now - start;
    time = t < day ? min + (max - min) * ease(t / day)
      : max + (restTime - max) * ease(Math.min(1, (t - day) / back));
    setTime();
    sweep = t < day + back ? requestAnimationFrame(step) : 0;
    if (!sweep) document.body.dataset.sweep = 'done';
  };
  document.body.dataset.sweep = 'running';
  sweep = requestAnimationFrame(step);
}
function stopSweep() {
  if (!sweep) return;
  cancelAnimationFrame(sweep);
  sweep = 0;
  document.body.dataset.sweep = 'done';
}
$('play').onclick = () => play(!playing);
$('hour').oninput = () => { play(false); time = Number($('hour').value); setTime(); };
function shareUrl() {
  const link = new URL(location.pathname, location.href);
  for (const [key, item] of Object.entries({ species: state.species, trees: state.budget, plant: state.manual.join(','),
    blocked: state.blocked.join(','), time: Math.round(time),
    ...(showSearch && { view: 'search' }), ...(revealed && !showSearch && { compare: 1 }), ...(!$('overlay').checked && { overlay: 'off' }) })) link.searchParams.set(key, item);
  return link;
}
$('share').onclick = async () => {
  const link = shareUrl().href;
  try {
    await navigator.clipboard.writeText(link);
    announce('Plan link copied.');
  } catch {
    window.prompt('Copy this link to share your planting plan.', link);
  }
};
$('print').onclick = () => {
  const s = selectedSpecies(), model = models.get(geometryKey(s));
  const ids = showSearch && plans ? plans.chosen : state.manual;
  const score = model && value(model, model.candidates.filter(p => ids.includes(p.id)));
  const section = $('print-plan');
  section.replaceChildren();
  const line = (tag, str) => { const node = document.createElement(tag); node.textContent = str; section.append(node); };
  line('h1', `Shadewalk ${showSearch && plans ? 'search plan' : 'planting plan'}`);
  line('p', `${block.street}, ${block.city}, ${block.limits}.`);
  line('p', `Modeled on ${seasonDate}, ${formatTime(min)}–${formatTime(max)} solar time.`);
  line('h2', 'Planting spots');
  line('p', `${ids.length} of ${state.budget} trees, ${s.name}.`);
  for (const spot of ids.map(id => byId.get(id)).sort((a, b) => a.id - b.id)) {
    line('p', `${spot.label}: ${spot.side ? 'south' : 'north'} sidewalk, about ${Math.round(spot.distance)} m from the west end of the mapped sidewalk.`);
  }
  line('h2', 'Result');
  line('p', model ? `${percent(score)} of modeled walking time moves from sun to shade.` : 'The shade result is still calculating.');
  line('h2', 'Limits');
  line('p', 'Solid mature crowns, flat ground and equal traffic on both sides. The spots have not been surveyed. Existing trees, pipes, wires and soil are excluded.');
  line('p', $('height-info').textContent);
  line('p', $('canopy-info').textContent);
  line('p', '© OpenStreetMap contributors, openstreetmap.org/copyright');
  window.print();
};
setTime();
update();
$('overlay').addEventListener('change', stopSweep);
for (const id of ['species', 'budget', 'spot']) $(id).addEventListener('focus', stopSweep);
if (!reduced && !params.has('time')) openingSweep();
