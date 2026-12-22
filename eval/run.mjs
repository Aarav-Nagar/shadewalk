// Compares placement rules over many made-up streets. Writes eval/results.json. Takes under a minute.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build, value, optimize, exact, evenBoth, evenOneSide, pits } from '../docs/engine.js';
import { species } from '../docs/species.js';
import { buildBlock, comparePlans, spacingFor } from '../docs/block-model.js';
let state = 20261222; const rng = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
const mean = a => a.reduce((s, x) => s + x, 0) / a.length, r4 = x => +x.toFixed(4), med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const size = s => ({ crown: s.crown, treeHeight: s.treeHeight, spacing: Math.max(8, Math.ceil(s.crown * 0.8 / 4) * 4) });
const oak = size(species[1]);
function compare(o) {
  const m = build(o), chosen = optimize(m), best = value(m, chosen), both = value(m, evenBoth(m)), one = value(m, evenOneSide(m));
  return { before: m.before, best, both, one, sideB: chosen.filter(c => c.side).length / chosen.length };
}
function randomStreet() {                                // 200 streets with random settings and blocked pits
  const s = species[Math.floor(rng() * 4)], ids = pits().map(p => p.id);
  return { bearing: rng() * 180, heightA: 4 + rng() * 14, heightB: 4 + rng() * 14, footA: 0.3 + rng() * 0.4, trees: 3 + Math.floor(rng() * 4), latitude: 25 + rng() * 20, blocked: ids.filter(() => rng() < 0.35), ...size(s) };
}
const streets = Array.from({ length: 200 }, () => compare(randomStreet()));
const gain = k => streets.map(s => s.best / s[k] - 1);
const random200 = {
  streets: 200, before: r4(mean(streets.map(s => s.before))), best: r4(mean(streets.map(s => s.best))), one: r4(mean(streets.map(s => s.one))), both: r4(mean(streets.map(s => s.both))),
  medianGainOverBoth: r4(med(gain('both'))), medianGainOverOne: r4(med(gain('one'))), gainOverOneAbove10pct: gain('one').filter(x => x > 0.1).length, gainOverBothAbove10pct: gain('both').filter(x => x > 0.1).length,
};
let same = 0, worst = 0; const cases = 60;               // check the search against every possible layout
for (let i = 0; i < cases; i++) {
  const o = { ...randomStreet(), trees: 3 }; o.blocked = pits().map(p => p.id).filter(() => rng() < 0.6);
  const m = build(o), a = value(m, optimize(m)), b = value(m, exact(m)); if (b - a < 1e-9) same++; worst = Math.max(worst, 1 - a / b);
}
const base = { bearing: 90, ...oak };
const bearings = Array.from({ length: 12 }, (_, i) => ({ bearing: i * 15, ...(({ before, best, both, one }) => ({ before: r4(before), best: r4(best), both: r4(both), one: r4(one) }))(compare({ ...base, bearing: i * 15 })) }));
const vary = (name, list) => list.map(([label, o]) => {
  const ew = compare({ ...base, ...o }), ns = compare({ ...base, ...o, bearing: 0 });
  return { name, label, eastWest: r4(ew.best), northSouth: r4(ns.best), ratio: +(ew.best / ns.best).toFixed(2), northSideShare: r4(1 - ew.sideB) };
});
const sensitivity = [
  ...vary('Latitude', [25, 33.75, 40, 47].map(x => [`${x}°`, { latitude: x }])),
  ...vary('Date', [['Jun 21', 172], ['Jul 15', 196], ['Aug 31', 243]].map(([l, d]) => [l, { day: d }])),
  ...vary('Building height', [4, 8, 12, 18].map(h => [`${h} m`, { heightA: h, heightB: h }])),
  ...vary('Hours', [['9–18', 9, 18], ['11–16', 11, 16], ['7–19', 7, 19]].map(([l, a, b]) => [l, { from: a, to: b }])),
  ...vary('Species', species.map(s => [s.name, size(s)])),
  ...vary('North-side walkers', [0.3, 0.5, 0.7].map(f => [`${f * 100}%`, { footA: f }])),
  ...vary('Trees', [3, 6, 9].map(t => [`${t}`, { trees: t }])),
];
const young = { crown: oak.crown / 2, treeHeight: oak.treeHeight / 2 }, grown = optimize(build(base)), small = build({ ...base, ...young }), bestSmall = optimize(small);
const youth = { matureLayoutWhenSmall: r4(value(small, small.candidates.filter(c => grown.some(g => g.id === c.id)))), bestWhenSmall: r4(value(small, bestSmall)), smallLayoutWhenMature: 0, bestWhenMature: r4(value(build(base), grown)) };
{ const m = build(base); youth.smallLayoutWhenMature = r4(value(m, m.candidates.filter(c => bestSmall.some(g => g.id === c.id)))); }
const blockDir = new URL('../docs/blocks/', import.meta.url);
const realBlocks = readdirSync(blockDir).filter(name => name.endsWith('.json')).sort().map(name => {
  const block = JSON.parse(readFileSync(new URL(name, blockDir)));
  const model = buildBlock(block, { ...oak, spacing: spacingFor(species[1]) });
  const result = comparePlans(model);
  const { candidates, cells } = model;
  const tagged = block.buildings.filter(building => building.heightSource === 'height').length;
  const fromLevels = block.buildings.filter(building => building.heightSource === 'levels').length;
  const small = { ...model, candidates: candidates.filter((_, index) => index % 3 === 0),
    options: { ...model.options, trees: 3 } };
  const searchCheck = { candidates: small.candidates.length, trees: small.options.trees,
    search: r4(comparePlans(small).best), exact: r4(value(small, exact(small))) };
  // Canopy heights are not mapped, so report what the search gets under other assumptions.
  const canopySensitivity = [block.roofHeight, 6, block.defaultHeight].map(roofHeight => {
    const raised = buildBlock({ ...block, buildings: block.buildings.map(b => b.roof && b.heightSource === 'default'
      ? { ...b, height: roofHeight, base: roofHeight - (b.height - b.base) } : b) }, { ...oak, spacing: spacingFor(species[1]) });
    const plans = comparePlans(raised);
    return { roofHeight, before: r4(raised.before), best: r4(plans.best), both: r4(plans.both), one: r4(plans.one) };
  });
  const canopies = block.buildings.filter(b => b.roof).length;
  return { id: block.id, canopies, canopySensitivity, before: r4(model.before), ...result, best: r4(result.best), both: r4(result.both),
    one: r4(result.one), candidates: candidates.length, sampleCells: cells.length,
    footprints: block.buildings.length, tagged, fromLevels, defaulted: block.buildings.length - tagged - fromLevels,
    searchCheck };
});
const results = { realBlocks, random200, searchCheck: { cases, same, worstShortfall: r4(worst) }, bearings, sensitivity, youth };
writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(results, null, 1) + '\n');
writeFileSync(new URL('../docs/results.js', import.meta.url), 'export default ' + JSON.stringify(results) + ';\n');
console.log(JSON.stringify({ random200, searchCheck: results.searchCheck, youth }, null, 1)); console.table(bearings); console.table(sensitivity);

console.table(realBlocks.map(({ chosen, searchCheck, canopySensitivity, ...rest }) => rest));
for (const b of realBlocks) console.table(b.canopySensitivity);
