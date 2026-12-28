import { DEFAULTS, fits, insideOutline, value } from './engine.js';
import { biggestAddition, exposure, sampleBlock, spacingFor, streetFrame } from './block-model.js';
import { makeScene, viewOf } from './scene.js';
import { species } from './species.js';
import results from './results.js';

const $ = id => document.getElementById(id);
const percent = number => (number * 100).toFixed(1) + '%';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const url = new URL(location.href);
const params = url.searchParams;
const load = async name => {
  const response = await fetch(new URL(`./blocks/${name}.json`, import.meta.url));
  if (!response.ok) {
    $('status').textContent = 'The street data could not be loaded. Reload the page to try again.';
    throw Error('Street data could not be loaded.');
  }
  return response.json();
};
const blocks = await load('index');
const blockId = blocks.some(b => b.id === params.get('block')) ? params.get('block') : blocks[0].id;
const block = await load(blockId);
const layout = sampleBlock(block);
const street = streetFrame(block);
const byId = new Map(layout.candidates.map(p => [p.id, p]));
// Two starting trees on the near sidewalk, so the first view has something to move. Phoenix keeps its pair.
const nearest = layout.candidates.filter(p => p.side === (viewOf(block).sign > 0 ? 1 : 0)).map(p => p.id);
const opening = blockId === 'phoenix-adams' ? [104, 111] : [0.38, 0.62].map(f => nearest[Math.floor(nearest.length * f)]);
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
for (const id of params.has('plant') ? readIds('plant') : opening) {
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
const links = blocks.map(item => {
  const link = Object.assign(document.createElement('a'), { textContent: item.city.split(',')[0], title: `${item.street}, ${item.city}` });
  link.dataset.block = item.id;
  if (item.id === blockId) link.setAttribute('aria-current', 'page');
  return link;
});
$('blocks').replaceChildren(...links);
function linkBlocks() {                                  // species, budget and time travel; spots do not
  for (const link of links) {
    const to = new URL(location.pathname, location.href);
    for (const [key, item] of Object.entries({ block: link.dataset.block, species: state.species, trees: state.budget,
      time: Math.round(time) })) to.searchParams.set(key, item);
    link.href = to;
  }
}
const total = block.buildings.length;
const count = test => block.buildings.filter(test).length;
const share = n => `${n} (${Math.round(n / total * 100)}%)`;
const tagged = count(b => b.heightSource === 'height'), levels = count(b => b.heightSource === 'levels');
const canopies = count(b => b.roof && b.heightSource === 'default'), plain = total - tagged - levels - canopies;
$('height-info').textContent = `Of ${total} mapped footprints and building parts near this street, ${share(tagged)} have a tagged height. ${share(levels)} are estimated from a tagged floor count at ${block.levelHeight} m per floor. The other ${share(total - tagged - levels)} are assumed: ${block.defaultHeight} m for ${plain} buildings and ${block.roofHeight} m for ${canopies} open canopies.`;
const report = results.realBlocks.find(r => r.id === block.id);
const range = (assumption, key) => report.sensitivity.filter(r => r.assumption === assumption)
  .map(r => `${percent(r[key])} at ${r.value}`).join(', ');
$('canopy-info').textContent = report ? `Buildings with mapped heights cast part of ${Math.round(report.knownHeightShareOfShade * 100)}% of the shade on these sidewalks; the rest comes only from assumed ones. With six willow oaks, walking time in the sun before planting is ${range('Height of untagged buildings', 'before')} for untagged buildings${canopies ? `, and ${range('Height of open canopies', 'before')} for open canopies` : ''}.` : '';
const notes = [];
const covered = layout.cells.filter(c => block.buildings.some(b => b.roof && insideOutline(c.x, c.y, b.outline))).length;
if (covered > layout.cells.length / 10) notes.push(`Assumes open canopies ${block.roofHeight} m high.`);
$('canopy-note').textContent = notes.join(' ');
const nearSide = street.sides[viewOf(block).sign > 0 ? 1 : 0];
$('cut-info').textContent = `Buildings on the ${nearSide} side of the street are drawn as low footprints so you can see the sidewalks; they still cast their full shadows.`;
for (const s of species) $('species').add(new Option(s.name, s.id));
for (const count of budgets) $('budget').add(new Option(count, count));
for (const p of layout.candidates) $('spot').add(new Option(`${p.label}, ${p.sideName} side`, p.id));
// The parts of the map hidden behind the title and controls, so the block is framed in what is left.
function insets() {
  const box = $('viewport').getBoundingClientRect();
  if ($('viewport').closest('.stage')?.classList.contains('wide3d')) return { left: 16, right: 16, top: 24, bottom: 96 };
  if (box.width >= 1100) return { left: 16, right: 344, top: 190, bottom: 98 };
  if (box.width > 640) return { left: 10, right: 60, top: 165, bottom: 112 };
  return { left: 4, right: 4, top: 145, bottom: 130 };
}
// On a phone the view opens on the middle of the planted stretch.
const along = p => p.x * street.dx + p.y * street.dy;
const focus = () => state.manual.length
  ? state.manual.reduce((sum, id) => sum + along(byId.get(id)), 0) / state.manual.length : 0;
const scene = makeScene($('viewport'), block, layout, interact, reduced, insets, () => stopSweep(), focus);
$('viewport').dataset.view = scene.kind;
$('fallback').hidden = scene.kind === '3d';
$('zoom-in').onclick = () => { stopSweep(); scene.zoomBy(1.22); };
$('zoom-out').onclick = () => scene.zoomBy(1 / 1.22);
$('view-reset').onclick = () => scene.resetView();
$('view-wide').onclick = () => {
  const stage = $('viewport').closest('.stage');
  const open = stage.classList.toggle('wide3d');
  $('view-wide').setAttribute('aria-pressed', String(open));
  $('view-wide').setAttribute('aria-label', open ? 'Show panels' : 'Focus 3D view');
  scene.resetView();
};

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
// When a simple plan beats the search, the map shows that plan and calls it what it is.
const shownName = () => plans?.substituted ? 'simple plan' : 'search plan';
function comparison(manualScore) {
  const visible = revealed && Boolean(plans);
  $('comparison').hidden = !visible;
  $('plan').classList.toggle('revealed', visible);
  $('reveal').disabled = !plans;
  $('reveal').textContent = !plans ? 'Calculating shade…' : !revealed ? 'Reveal the search plan'
    : showSearch ? 'Show my trees on the map' : `Show the ${shownName()} on the map`;
  $('reveal').setAttribute('aria-expanded', String(visible));
  if (!visible) return;
  const rows = [['my', manualScore], ['best', plans.search], ['both', plans.both], ['one', plans.one]];
  const widest = Math.max(...rows.map(r => r[1]), 1e-9);
  for (const [name, score] of rows) {
    $(`${name}-result`).textContent = percent(score);
    $(`${name}-result`).parentElement.style.setProperty('--share', `${score / widest * 100}%`);
  }
  const text = [];
  const ties = [['even spacing on the better side', plans.one], ['even spacing on both sides', plans.both]]
    .filter(([, score]) => !plans.substituted && percent(score) === percent(plans.best)).map(([name]) => name);
  if (ties.length) text.push(`A tie: ${ties.join(' and ')} does as well as the search here.`);
  if (state.manual.length < plans.chosen.length) {
    const gap = plans.chosen.length - state.manual.length;
    text.push(`Not a level comparison: you planted ${trees(state.manual.length)} (${percent(manualScore / Math.max(1, state.manual.length))} per tree vs ${percent(plans.best / Math.max(1, plans.chosen.length))} per tree). Plant ${trees(gap)} more for an equal ${plans.chosen.length}-tree match.`);
  } else if (state.manual.length !== plans.chosen.length) {
    text.push(`Your plan uses ${trees(state.manual.length)}. The ${shownName()} uses ${plans.chosen.length}.`);
  }
  if (plans.bothCount !== plans.chosen.length || plans.oneCount !== plans.chosen.length) text.push(
    `With this spacing and blocking, the both-sides plan fits ${plans.bothCount} trees and the better-side plan fits ${plans.oneCount}.`);
  if (plans.substituted) text.unshift(`Spacing ${plans.substituted.replace('even ', 'trees evenly ')} beats the search here, so the map shows that simple plan.`);
  $('comparison-note').textContent = text.join(' ');
  $('why').textContent = why(manualScore);
}
const clock = hour => formatTime(Math.round(hour * 60));
const list = items => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
// One sentence on the largest difference between your spots and the plan shown.
function why(manualScore) {
  const model = models.get(geometryKey(selectedSpecies()));
  const added = plans.chosen.filter(id => !state.manual.includes(id));
  const other = plans.substituted ? 'simple plan' : 'search';
  if (!added.length) return `You picked the same spots as the ${other}.`;
  if (!state.manual.length) return `Plant some trees to see where your choice and the ${other} differ.`;
  if (manualScore > plans.best + 0.0005) return 'Your plan beats the search, which is not guaranteed to find the best one.';
  if (percent(manualScore) === percent(plans.best)) return `You used different spots and did as well as the ${other}.`;
  const spots = ids => model.candidates.filter(c => ids.includes(c.id));
  const top = biggestAddition(model, spots(state.manual), spots(added));
  if (!top) return '';
  return `The biggest difference is ${byId.get(top.id).label}, which shades the ${street.sides[top.side]} sidewalk most around ${clock(top.hour)}, on a stretch that gets ${top.sunMinutes} minutes of sun a day.`;
}
const trees = n => `${n} ${n === 1 ? 'tree' : 'trees'}`;
function summary(model, ids) {                          // one sentence and one bar: the whole walk, sun and shade
  if (!model) return;
  const moved = value(model, model.candidates.filter(p => ids.includes(p.id)));
  const left = Math.max(0, model.before - moved);
  const whose = showSearch && plans ? `The ${shownName()}’s ${trees(ids.length)}` : `Your ${trees(ids.length)}`;
  const verb = ids.length === 1 && !(showSearch && plans) ? 'cuts' : 'cut';
  const strong = text => Object.assign(document.createElement('strong'), { textContent: text });
  if (ids.length) $('summary').replaceChildren(`${whose} ${verb} walking time in the sun from ${percent(model.before)} to `, strong(percent(left)), '.');
  else $('summary').replaceChildren('With no new trees, walkers are in the sun ', strong(percent(model.before)), ' of the time.');
  const sunny = side => {                               // average minutes in sun before planting
    const at = model.cells.map((c, i) => [c, model.minutes[i]]).filter(([c]) => c.side === side);
    return Math.round(at.reduce((sum, [, m]) => sum + m, 0) / at.length);
  };
  const title = name => name[0].toUpperCase() + name.slice(1);
  $('sides').replaceChildren(...[`${title(street.sides[0])} sidewalk: ${sunny(0)} minutes of sun a day.`,
    `${title(street.sides[1])} sidewalk: ${sunny(1)} minutes.`].map(text => Object.assign(document.createElement('span'), { textContent: text })));
  $('plan-title').textContent = showSearch && plans ? `The ${shownName()}` : 'Your planting plan';
  const parts = [1 - model.before, moved, left];
  [...$('walk').children].forEach((part, i) => { part.style.width = `${parts[i] * 100}%`; });
  $('walk').setAttribute('aria-label', `Walking time: ${percent(parts[0])} shade already, ${percent(moved)} shaded by the trees, ${percent(left)} still in sun.`);
  document.querySelector('.walk-key .gained').textContent = showSearch && plans ? `${shownName()} trees`.replace('search plan', 'search') : 'from your trees';
}
function update() {
  requestPlans();
  const s = selectedSpecies(), model = models.get(geometryKey(s));
  const active = showSearch && plans ? plans.chosen : state.manual;
  const chosen = ids => model.candidates.filter(p => ids.includes(p.id));
  const minutes = model && exposure(model, chosen(active));
  scene.update({ species: s, active, overlay: $('overlay').checked, minutes, maxMinutes: max - min,
    status: id => state.blocked.includes(id) ? 'blocked' : active.includes(id) ? showSearch ? 'search' : 'planted' : 'open' });
  $('count').textContent = `${showSearch && plans ? 'Your own plan: ' : ''}${state.manual.length} of ${state.budget} trees planted`;
  summary(model, active);
  $('species').value = state.species;
  linkBlocks();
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
$('spot').onchange = () => scene.show(byId.get(Number($('spot').value)));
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
  if (showSearch && matchMedia('(max-width: 1099px)').matches) {
    $('viewport').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
  }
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
$('hour').addEventListener('change', linkBlocks);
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
  for (const [key, item] of Object.entries({ block: blockId, species: state.species, trees: state.budget, plant: state.manual.join(','),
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
// A top-down plan for paper: sidewalks, every spot, and the chosen ones numbered.
function planDrawing(ids) {
  const svg = (name, attributes, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, item] of Object.entries(attributes)) node.setAttribute(key, item);
    if (text) node.textContent = text;
    return node;
  };
  const turned = p => [p.x * street.dx + p.y * street.dy, -p.x * street.dy + p.y * street.dx];
  const half = street.length / 2 + 8;
  const rows = block.sidewalks.map(s => turned({ x: s.points[0][0], y: s.points[0][1] })[1]);
  const top = Math.min(...rows) - 7, height = Math.max(...rows) - top + 7;
  const drawing = svg('svg', { viewBox: `${-half} ${top} ${half * 2} ${height}`, role: 'img', 'aria-label': 'Plan of the block seen from above' });
  drawing.append(svg('rect', { x: -half, y: -block.roadWidth / 2, width: half * 2, height: block.roadWidth, fill: '#e4e4ee' }));
  for (const [side, row] of rows.entries()) {
    drawing.append(svg('line', { x1: -half + 6, x2: half - 6, y1: row, y2: row, stroke: '#1d1b52', 'stroke-width': 0.4 }),
      svg('text', { x: -half + 1, y: row + (side ? 5 : -3), 'font-size': 2.4 }, `${street.sides[side]} sidewalk`));
  }
  drawing.append(svg('text', { x: 0, y: 1.3, 'font-size': 2.6, 'text-anchor': 'middle' }, block.street));
  for (const spot of layout.candidates) {
    const [x, y] = turned(spot), order = ids.indexOf(spot.id);
    if (order < 0) drawing.append(svg('rect', { x: x - 0.7, y: y - 0.7, width: 1.4, height: 1.4, fill: 'none', stroke: '#1d1b52', 'stroke-width': 0.25 }));
    else drawing.append(svg('circle', { cx: x, cy: y, r: 2.4, fill: '#2f7d46' }),
      svg('text', { x, y: y + 1.1, 'font-size': 3, fill: 'white', 'text-anchor': 'middle', 'font-weight': 700 }, order + 1));
  }
  return drawing;
}
$('print').onclick = () => {
  const s = selectedSpecies(), model = models.get(geometryKey(s));
  const searchShown = showSearch && plans;
  const ids = [...searchShown ? plans.chosen : state.manual].sort((a, b) => along(byId.get(a)) - along(byId.get(b)));
  const score = model && value(model, model.candidates.filter(p => ids.includes(p.id)));
  const section = $('print-plan');
  section.replaceChildren();
  const line = (tag, str, parent = section) => { const node = document.createElement(tag); node.textContent = str; parent.append(node); return node; };
  line('h1', `${block.street}: ${searchShown ? shownName() : 'planting plan'}`);
  line('p', `${block.city}, ${block.limits}. ${ids.length} of ${state.budget} trees, ${s.name} (${s.latin}). Modeled on ${seasonDate}, ${formatTime(min)} to ${formatTime(max)} solar time.`);
  line('p', model ? `This plan cuts walking time in the sun from ${percent(model.before)} to ${percent(Math.max(0, model.before - score))}.` : 'The shade result is still calculating.').className = 'headline';
  section.append(planDrawing(ids));
  const table = line('table', ''), head = line('tr', '', table);
  for (const text of ['Tree', 'Spot', 'Sidewalk', `Metres from the ${block.startStreet} end`]) line('th', text, head);
  ids.forEach((id, i) => {
    const spot = byId.get(id), row = line('tr', '', table);
    for (const text of [i + 1, spot.label, spot.sideName, Math.round(spot.distance)]) line('td', text, row);
  });
  if (plans) line('p', `Walking time moved into shade: this plan ${percent(score ?? 0)}, search ${percent(plans.search)}, even on both sides ${percent(plans.both)}, even on the better side ${percent(plans.one)}.`);
  line('h2', 'Check before planting');
  line('p', 'The spots have not been surveyed. Solid mature crowns, flat ground and equal traffic on both sidewalks are assumed. Existing trees, pipes, wires, driveways and soil are not included.');
  line('p', $('height-info').textContent);
  line('p', 'Map data © OpenStreetMap contributors, openstreetmap.org/copyright');
  window.print();
};
// Findings below the scene, written from the evaluation file.
function findings() {
  const all = results.realBlocks;
  const table = $('findings-table');
  const row = (cells, tag = 'td') => {
    const tr = document.createElement('tr');
    cells.forEach((text, i) => tr.append(Object.assign(document.createElement(i ? tag : 'th'), { textContent: text })));
    table.append(tr);
  };
  table.replaceChildren();
  row(['Block', 'Search', 'Even, better side', 'Even, both sides'], 'th');
  for (const r of all) row([r.city.split(',')[0], percent(r.search), percent(r.one), percent(r.both)]);
  const city = r => r.city.split(',')[0];
  const wins = all.filter(r => !r.ties.length && !r.substituted), tied = all.filter(r => r.ties.length || r.substituted);
  $('finding-ties').textContent = `${wins.length ? `The search does better than both simple plans in ${list(wins.map(city))}. ` : ''}${tied.map(r =>
    r.substituted ? `In ${city(r)} the search reached ${percent(r.search)}, just under ${r.substituted === 'even on both sides' ? percent(r.both) : percent(r.one)} for even spacing ${r.substituted.slice(5)}, so the page shows the simple plan.`
      : `${city(r)} is a tie with ${list(r.ties.map(t => 'even spacing ' + t.slice(5)))}.`).join(' ')}`;
  const worst = (r, names) => r.sensitivity.filter(x => names.includes(x.assumption) && x.shortfall !== undefined && !x.tooClose)
    .reduce((a, b) => b.shortfall > a.shortfall ? b : a);
  const heights = Math.max(...all.map(r => worst(r, ['Height of untagged buildings', 'Height of one floor', 'Height of open canopies']).shortfall));
  $('finding-heights').textContent = `Changing the assumed heights costs the chosen plan at most ${percent(heights)} of the shade the search could get with those heights.`;
  const kerb = all.map(r => `${city(r)} ${percent(worst(r, ['Tree pits moved towards the sidewalk']).shortfall)}`);
  $('finding-kerb').textContent = `Where the pits can go also matters. Road widths are mostly not mapped. Moving every pit up to 3 m towards the sidewalk, or 1.5 m away, and keeping the same spots gives up at most: ${kerb.join(', ')}.`;
  const changes = all.map(r => {
    const x = worst(r, ['Tree species', 'Walkers on the first side']);
    const what = x.assumption === 'Tree species' ? `a ${x.value.replace('-', ' ')} is planted instead`
      : `${Math.round(Number(x.value) * 100)}% of walkers use the ${r.sides[0]} side`;
    return `In ${city(r)}, keeping these spots when ${what} gives up ${percent(x.shortfall)}.`;
  });
  $('finding-changes').textContent = `The species and where people walk matter more. ${changes.join(' ')} Run the search again when either changes.`;
}
findings();
setTime();
update();
$('overlay').addEventListener('change', stopSweep);
for (const id of ['species', 'budget', 'spot']) $(id).addEventListener('focus', stopSweep);
if (!reduced && !params.has('time')) openingSweep();
