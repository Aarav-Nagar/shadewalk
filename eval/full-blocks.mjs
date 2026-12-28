// Run with node eval/full-blocks.mjs from the repository. No network or solver required.
// Verify the layout choice, conditional on the site's input geometry, rays and weights.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildBlock, comparePlans, sampleBlock, spacingFor } from '../docs/block-model.js';
import { value, fits } from '../docs/engine.js';
import { species } from '../docs/species.js';

const eps = 1e-10;
const r = n => +n.toFixed(9);
const read = f => JSON.parse(readFileSync(new URL('../docs/blocks/' + f + '.json', import.meta.url)));
export function enumerate(model, reference) {
  const { candidates: pits, weight, options: { trees, spacing } } = model;
  // Each pair must pass the same geometric constraint as the interactive tool.
  const allowed = pits.map(c => pits.map(o => fits(c, [o], spacing)));
  const counts = new Uint16Array(weight.length);
  const choice = [];
  let layouts = 0, better = 0, equal = 0, best = -Infinity, winners = 0, witness;
  function visit(start, score) {
    if (choice.length === trees) {
      layouts++;
      if (score > reference + eps) better++;
      if (Math.abs(score - reference) <= eps) equal++;
      if (score > best + eps) {
        best = score;
        winners = 1;
        witness = choice.map(i => pits[i]);
      } else if (Math.abs(score - best) <= eps) winners++;
      return;
    }
    // Increasing indices visit each unordered layout once. No score-based pruning.
    outer: for (let i = start; i <= pits.length - (trees - choice.length); i++) {
      for (const j of choice) if (!allowed[i][j]) continue outer;
      let next = score;
      for (const k of pits[i].covers) if (counts[k]++ === 0) next += weight[k];
      choice.push(i);
      visit(i + 1, next);
      choice.pop();
      for (const k of pits[i].covers) counts[k]--;
    }
  }
  visit(0, 0);
  if (!witness) throw Error('No layout can fit this budget');
  assert.equal(counts.some(Boolean), false);
  assert(Math.abs(value(model, witness) - best) <= eps);
  return { layouts, better, equal, best: r(best), winners, witness: witness.map(p => p.label) };
}

export function audit(id, blocked = []) {
  const block = read(id), oak = species.find(s => s.id === 'willow-oak');
  const pits = sampleBlock(block).candidates;
  const model = buildBlock(block, { footA: .5, trees: 6, treeHeight: oak.treeHeight,
    crown: oak.crown, spacing: spacingFor(oak), blocked: blocked.map(l => pits.find(c => c.label === l).id) });
  const plans = comparePlans(model);
  const shown = plans.chosen.map(k => model.candidates.find(c => c.id === k));
  assert.equal(shown.length, model.options.trees);
  assert(shown.every((c, i) => fits(c, shown.slice(0, i), model.options.spacing)));
  const result = enumerate(model, plans.best);
  assert(result.equal > 0 && result.best + 1e-9 >= plans.best);
  return { id, blocked, pits: model.candidates.length, both: r(plans.both), one: r(plans.one),
    search: r(plans.search), shown: r(plans.best), shownPits: shown.map(p => p.label), ...result };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = read('index').map(({ id }) => audit(id));
  results.push(audit('tucson-stone', ['W16']));
  console.log(JSON.stringify(results, null, 2));
}
