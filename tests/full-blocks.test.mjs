import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exact, value, fits } from '../docs/engine.js';
import { buildBlock, comparePlans, spacingFor } from '../docs/block-model.js';
import { species } from '../docs/species.js';
import { enumerate, audit } from '../eval/full-blocks.mjs';
const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
const report = read('eval/full-blocks.json');
const oak = species.find(s => s.id === 'willow-oak');
const eq = (x, y) => assert(Math.abs(x - y) < 1e-9, x + ' does not match ' + y);

test('all recorded winners fit and reproduce the score in the public scoring engine', () => {
  assert.deepEqual(report.slice(0,4).map(d => d.id), read('docs/blocks/index.json').map(b => b.id));
  for (const row of report) {
    const data = read('docs/blocks/' + row.id + '.json');
    const m = buildBlock(data, {trees:6, crown:oak.crown, treeHeight:oak.treeHeight, spacing:spacingFor(oak)});
    m.candidates = m.candidates.filter(p => !row.blocked.includes(p.label));
    const winner = row.witness.map(l => m.candidates.find(c => c.label === l));
    assert.equal(new Set(winner).size, 6);
    assert(winner.every((c,i) => c && fits(c,winner.slice(0,i),m.options.spacing)));
    eq(value(m,winner),row.best);
    const plan = comparePlans(m);
    for (const k of ['search','one','both']) eq(plan[k], row[k]);
    eq(plan.best,row.shown);
    // Cross-check against the original slower enumerator on a sparse version of each street.
    m.options.trees = 3;
    m.candidates = m.candidates.filter((c,i) => i % 3 === 0);
    const known = value(m,exact(m));
    const checked = enumerate(m,known);
    eq(checked.best,known);
    assert.equal(checked.better,0);
    assert.equal(checked.equal,checked.winners);
  }
});
test('Tucson counts match the independent two-side non-adjacent placement formula', () => {
  function choose(n,k) { let p = 1; for (let j=1;j<=k;j++) p=p*(n-j+1)/j; return p; }
  for (const row of report.filter(item => item.id === 'tucson-stone')) {
    const west = 16 - row.blocked.length;
    let count = 0;
    for (let k=0;k<=6;k++) count += choose(16-k+1,k)*choose(west-(6-k)+1,6-k);
    assert.equal(row.layouts,count);
    assert.deepEqual(audit(row.id,row.blocked),row);
  }
});
test('ties, double coverage and impossible budgets', () => {
  const candidates = [0,1,2].map(i => ({x: 10*i, side:0, covers:[0,i+1], label:String(i)}));
  const m = { candidates, weight:[.1,.2,.2,.2], options:{spacing:8,trees:2}};
  assert.deepEqual(enumerate(m,.5), {layouts:3, better:0, equal:3, best:.5, winners:3, witness:['0','1']});
  m.options.trees = 4;
  assert.throws(() => enumerate(m,0),/No layout/);
});
