import { DEFAULTS, fits, value } from './engine.js';
import { exposure, sampleBlock, spacingFor } from './block-model.js';
import { makeScene } from './scene.js';
import { species } from './species.js';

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
$('overlay').checked = params.get('overlay') !== 'off';
const models = new Map();
let time = params.has('time') && Number.isFinite(Number(params.get('time')))
  ? Math.min(max, Math.max(min, Math.round(Number(params.get('time'))))) : 13 * 60 + 45;
let playing = false, animation = 0, lastTick = 0;
const worker = new Worker(new URL('./model-worker.js', import.meta.url), { type: 'module' });

$('street').textContent = block.street;
$('city').textContent = block.city;
const date = new Date(Date.UTC(2025, 0, block.day));
const seasonDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date);
$('solar-date').textContent = `${seasonDate} · Solar time`;
$('extent').textContent = block.limits;
$('extent').href = `https://www.openstreetmap.org/#map=19/${block.latitude}/${block.longitude}`;
$('scale-max').textContent = `${max - min} min`;
const counts = { height: 0, levels: 0, default: 0 };
for (const building of block.buildings) counts[building.heightSource]++;
const { height: direct, levels, default: defaults } = counts;
const footprintCount = block.buildings.length;
const taggedShare = Math.round(direct / footprintCount * 100);
$('height-info').textContent = `Of ${footprintCount} mapped footprints and building parts, ${direct} (${taggedShare}%) have an explicit height tag. We estimate heights for ${levels} from mapped floor counts at 3 m per floor and use ${block.defaultHeight} m for the other ${defaults}. The sidewalk paths come from OpenStreetMap.`;
for (const s of species) $('species').add(new Option(s.name, s.id));
for (const count of budgets) $('budget').add(new Option(count, count));
for (const p of layout.candidates) $('spot').add(new Option(`${p.label} · ${p.side ? 'South' : 'North'} side`, p.id));
const scene = makeScene($('viewport'), block, layout, interact, reduced);
$('viewport').dataset.view = scene.kind;
$('fallback').hidden = scene.kind === '3d';
$('zoom-in').onclick = () => scene.zoomBy(1.22);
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
  const visible = showSearch && Boolean(plans);
  $('comparison').hidden = !visible;
  $('reveal').disabled = !plans;
  $('reveal').textContent = !plans ? 'Calculating shade…' : visible ? 'Back to your plan' : 'Reveal the search plan';
  $('reveal').setAttribute('aria-expanded', String(visible));
  if (!visible) return;
  $('my-result').textContent = percent(manualScore);
  $('best-result').textContent = percent(plans.best);
  $('both-result').textContent = percent(plans.both);
  $('one-result').textContent = percent(plans.one);
  const text = [];
  if (state.manual.length !== plans.chosen.length) text.push(`Your plan uses ${state.manual.length} trees. The search plan uses ${plans.chosen.length}.`);
  if (plans.bothCount !== plans.chosen.length || plans.oneCount !== plans.chosen.length) text.push(
    `With these spacing and blocking rules, the both-sides plan uses ${plans.bothCount} trees and the better-side plan uses ${plans.oneCount}.`);
  const tied = [plans.one, plans.both].some(n => percent(n) === percent(plans.best));
  if (tied) text.push('An even-spacing plan ties the search at the precision shown.');
  if (!text.length) text.push('The map now shows the search plan.');
  $('comparison-note').textContent = text.join(' ');
}
function update() {
  requestPlans();
  const s = selectedSpecies(), model = models.get(geometryKey(s));
  const active = showSearch && plans ? plans.chosen : state.manual;
  const chosen = ids => model.candidates.filter(p => ids.includes(p.id));
  const minutes = model && exposure(model, chosen(active));
  scene.update({ species: s, active, search: showSearch, overlay: $('overlay').checked, minutes, maxMinutes: max - min,
    status: id => state.blocked.includes(id) ? 'blocked' : active.includes(id) ? showSearch ? 'search' : 'planted' : 'open' });
  $('count').textContent = `${state.manual.length} of ${state.budget} trees`;
  $('score').textContent = model ? percent(value(model, chosen(state.manual))) : '—';
  $('before').textContent = model ? percent(model.before) : '—';
  $('after').textContent = model ? percent(Math.max(0, model.before - value(model, chosen(state.manual)))) : '—';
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
$('reveal').onclick = () => { showSearch = !showSearch; update(); };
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
  playing = enabled;
  cancelAnimationFrame(animation);
  lastTick = 0;
  $('play').textContent = enabled ? '❚❚' : '▶';
  $('play').setAttribute('aria-label', enabled ? 'Pause day' : 'Play day');
  if (enabled) animation = requestAnimationFrame(tick);
}
$('play').onclick = () => play(!playing);
$('hour').oninput = () => { play(false); time = Number($('hour').value); setTime(); };
function shareUrl() {
  const link = new URL(location.pathname, location.href);
  for (const [key, item] of Object.entries({ species: state.species, trees: state.budget, plant: state.manual.join(','),
    blocked: state.blocked.join(','), time: Math.round(time),
    ...(showSearch && { view: 'search' }), ...(!$('overlay').checked && { overlay: 'off' }) })) link.searchParams.set(key, item);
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
  line('h1', `Shadewalk · ${showSearch && plans ? 'Search plan' : 'Planting plan'}`);
  line('p', `${block.street}, ${block.city} · ${block.limits}`);
  line('p', `Modeled on ${seasonDate}, ${formatTime(min)}–${formatTime(max)} solar time.`);
  line('h2', 'Planting spots');
  line('p', `${ids.length} of ${state.budget} trees · ${s.name}`);
  for (const spot of ids.map(id => byId.get(id)).sort((a, b) => a.id - b.id)) {
    line('p', `${spot.label} · ${spot.side ? 'South' : 'North'} sidewalk, about ${Math.round(spot.distance)} m from the west end of the mapped sidewalk.`);
  }
  line('h2', 'Result');
  line('p', model ? `${percent(score)} of modeled walking time moves from sun to shade.` : 'The shade result is still calculating.');
  line('h2', 'Limits');
  line('p', 'Solid mature crowns, flat ground and equal traffic on both sides. The spots have not been surveyed. Existing trees, pipes, wires and soil are excluded.');
  line('p', $('height-info').textContent);
  line('p', '© OpenStreetMap contributors · openstreetmap.org/copyright');
  window.print();
};
setTime();
update();
if (!reduced && !params.has('time')) play(true);
