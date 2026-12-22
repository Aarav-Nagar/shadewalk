// Compares placement rules over many made-up streets. Writes eval/results.json. Takes under a minute.
import { readFileSync, writeFileSync } from 'node:fs';
import { build, value, optimize, exact, evenBoth, evenOneSide, fits, pits } from '../docs/engine.js';
import { species } from '../docs/species.js';
import { buildBlock, comparePlans, spacingFor, streetFrame } from '../docs/block-model.js';
let state = 20261222; const rng = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
const mean = a => a.reduce((s, x) => s + x, 0) / a.length, r4 = x => +x.toFixed(4), r6 = x => +x.toFixed(6), med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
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
// Real blocks. Heights that are not mapped are assumptions, so each is varied and the plan re-scored.
const blockDir = new URL('../docs/blocks/', import.meta.url);
const trial = (block, settings, keep) => {
  const chosenSpecies = species.find(s => s.id === (settings.species ?? 'willow-oak'));
  const model = buildBlock(block, { crown: chosenSpecies.crown, treeHeight: chosenSpecies.treeHeight,
    spacing: spacingFor(chosenSpecies), trees: settings.trees ?? 6, footA: settings.footA ?? 0.5 });
  const plans = comparePlans(model);
  const kept = keep && value(model, model.candidates.filter(c => keep.includes(c.id)));
    const spots = keep ? model.candidates.filter(c => keep.includes(c.id)) : [];
  const tooClose = spots.some((c, i) => !fits(c, spots.slice(0, i), model.options.spacing));
  return { model, plans, row: { ...(tooClose && { tooClose }), before: r6(model.before), best: r6(plans.best), both: r6(plans.both), one: r6(plans.one),
    ...(keep && { basePlan: r6(kept), shortfall: r6(plans.best ? Math.max(0, 1 - kept / plans.best) : 0) }) } };
};
const assume = (block, { other = block.defaultHeight, floor = block.levelHeight, roof = block.roofHeight }) => ({ ...block,
  buildings: block.buildings.map(b => {
    if (b.heightSource === 'height') return b;
    const height = b.heightSource === 'levels' ? b.height * floor / block.levelHeight : b.roof ? roof : other;
    const base = b.roof ? height - (b.height - b.base) : Math.min(b.base, height - 0.1);
    return { ...b, height, base };
  }) });
const realBlocks = JSON.parse(readFileSync(new URL('index.json', blockDir))).map(({ id }) => {
  const block = JSON.parse(readFileSync(new URL(`${id}.json`, blockDir)));
  const { model, plans, row } = trial(block, {});
  const count = test => block.buildings.filter(test).length;
  const tagged = count(b => b.heightSource === 'height'), fromLevels = count(b => b.heightSource === 'levels');
  const sunMinutes = [0, 1].map(side => {
    const list = [...model.minutes].filter((_, i) => model.cells[i].side === side);
    return Math.round(mean(list));
  });
  const small = { ...model, candidates: model.candidates.filter((_, index) => index % 3 === 0), options: { ...model.options, trees: 3 } };
  const searchCheck = { candidates: small.candidates.length, trees: 3,
    search: r6(value(small, optimize(small))), exact: r6(value(small, exact(small))) };
  const ties = [['even on the better side', plans.one], ['even on both sides', plans.both]]
    .filter(([, v]) => Math.abs(v - plans.best) < 0.0005).map(([name]) => name);
  const vary = (assumption, unit, values, change) => values.map(v => ({ assumption, value: `${v}${unit}`, ...change(v) }));
  const run = (changed, settings = {}) => trial(changed, settings, plans.chosen).row;
  const fresh = settings => trial(block, settings).row;   // a different budget has no comparable base plan
  const sensitivity = [
    ...vary('Height of untagged buildings', ' m', [6, 9, 15], other => run(assume(block, { other }))),
    ...vary('Height of one floor', ' m', [3, 3.5, 4], floor => run(assume(block, { floor }))),
    ...vary('Height of open canopies', ' m', [4, 6, 9], roof => run(assume(block, { roof }))),
    // Road widths are mostly class defaults, and the pits follow the kerb, so move the pits.
    ...vary('Tree pits moved towards the sidewalk', ' m', [-1.5, 1.5, 3], shift => run({ ...block,
      pitOffsets: block.pitOffsets.map((offset, side) => Math.sign(offset) * Math.max(0.6, Math.abs(offset) - shift)) })),
    ...vary('Tree species', '', species.map(s => s.id), id => run(block, { species: id })),
    ...vary('Tree budget', ' trees', [3, 6, 9], trees => fresh({ trees })),
    ...vary('Walkers on the first side', '', [0.3, 0.5, 0.7], footA => run(block, { footA })),
  ];
  return { id, city: block.city, street: block.street, bearing: Math.round((Math.atan2(streetFrame(block).dx, -streetFrame(block).dy) * 180 / Math.PI + 360) % 180),
    sides: streetFrame(block).sides, sunMinutes, ...row, search: r6(plans.search), substituted: plans.substituted, ties,
    betterSide: evenOneSide(model)[0].side, roadWidth: block.roadWidth, roadWidthSource: block.roadWidthSource,
    chosenPerSide: [0, 1].map(side => plans.chosen.filter(n => model.candidates.find(c => c.id === n).side === side).length),
    chosen: plans.chosen, labels: plans.chosen.map(n => model.candidates.find(c => c.id === n).label),
    bothCount: plans.bothCount, oneCount: plans.oneCount, candidates: model.candidates.length, sampleCells: model.cells.length,
    footprints: block.buildings.length, tagged, fromLevels, defaulted: block.buildings.length - tagged - fromLevels,
    canopies: count(b => b.roof), mappedSidewalkShare: block.mappedSidewalkShare, dataDate: block.dataDate,
    searchCheck, sensitivity };
});
const survey = JSON.parse(readFileSync(new URL('./block-survey.json', import.meta.url)));
for (const b of realBlocks) b.knownHeightShareOfShade = survey.find(x => x.id === b.id).knownHeightShareOfShade;
const results = { realBlocks, random200, searchCheck: { cases, same, worstShortfall: r4(worst) }, bearings, sensitivity, youth };
writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(results, null, 1) + '\n');
writeFileSync(new URL('../docs/results.js', import.meta.url), 'export default ' + JSON.stringify(results) + ';\n');
console.log(JSON.stringify({ random200, searchCheck: results.searchCheck, youth }, null, 1)); console.table(bearings); console.table(sensitivity);

console.table(realBlocks.map(({ id, before, best, search, substituted, both, one, ties, sunMinutes }) =>
  ({ id, before, best, search, substituted, both, one, ties: ties.join(', '), sun: sunMinutes.join('/') })));
for (const b of realBlocks) console.log(b.id, b.searchCheck.search, b.searchCheck.exact, 'largest shortfall of the base plan:',
  Math.max(...b.sensitivity.map(r => r.shortfall ?? 0)));
