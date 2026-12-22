// Describes every candidate street WITHOUT planting anything: no search is run or imported here,
// so blocks cannot be picked by how well the search does. Writes eval/block-survey.json.
import { writeFileSync } from 'node:fs';
import { candidates } from './candidates.mjs';
import { download, toBlock } from './osm.mjs';
import { buildBlock, exposure } from '../docs/block-model.js';
import { polygonShade, ray, sun } from '../docs/engine.js';

const survey = candidates.map(spec => {
  try {
    const block = toBlock(spec, download(spec));
    const model = buildBlock(block, {});
    const minutes = exposure(model, []);
    const sides = [0, 1].map(side => {
      const list = model.cells.flatMap((c, i) => c.side === side ? [minutes[i]] : []);
      const mean = list.reduce((s, m) => s + m, 0) / list.length;
      return { sunMinutes: Math.round(mean), spread: Math.round(Math.sqrt(list.reduce((s, m) => s + (m - mean) ** 2, 0) / list.length)) };
    });
    let shaded = 0, known = 0;                          // how much of the sidewalk shade rests on mapped heights
    for (let hour = 9.25; hour < 18; hour += 0.5) {
      const u = ray(90, sun(block.latitude, block.day, hour));
      for (const p of model.cells) {
        const over = block.buildings.filter(b => polygonShade(p.x, p.y, u, b));
        if (!over.length) continue;
        shaded++;
        if (over.some(b => b.heightSource !== 'default')) known++;
      }
    }
    const [a, b] = block.sidewalks[0].points;
    const knownShare = shaded ? +(known / shaded).toFixed(2) : 1;
    const fails = [
      ...(Math.min(...block.mappedSidewalkShare) < 0.7 ? ['sidewalk mapped along less than 70% of a side'] : []),
      ...(Math.min(...sides.map(s => s.sunMinutes)) < 90 ? ['a sidewalk gets less than 90 minutes of sun'] : []),
      ...(knownShare < 0.8 ? ['less than 80% of shade involves a mapped height'] : []),
    ];
    return { passes: !fails.length, fails, roadWidth: block.roadWidth, roadWidthSource: block.roadWidthSource, id: spec.id, city: spec.city, street: spec.street,
      bearing: Math.round((Math.atan2(b[0] - a[0], a[1] - b[1]) * 180 / Math.PI + 360) % 180),
      lengthMetres: Math.round(model.lengths[0]), spots: model.candidates.length, sides,
      mappedSidewalkShare: block.mappedSidewalkShare, footprints: block.buildings.length,
      knownHeightShareOfFootprints: +(block.buildings.filter(x => x.heightSource !== 'default').length / block.buildings.length).toFixed(2),
      knownHeightShareOfShade: knownShare };
  } catch (error) {
    return { id: spec.id, city: spec.city, street: spec.street, passes: false, fails: [error.message] };
  }
});
writeFileSync(new URL('../eval/block-survey.json', import.meta.url), JSON.stringify(survey, null, 1) + '\n');
console.table(survey.map(({ sides, mappedSidewalkShare, city, fails, ...s }) => ({ ...s, fails: fails.join('; '), sun: sides?.map(x => x.sunMinutes).join('/'), spread: sides?.map(x => x.spread).join('/'), mapped: mappedSidewalkShare?.join('/') })));
