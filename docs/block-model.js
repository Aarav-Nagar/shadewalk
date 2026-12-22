import { DEFAULTS, insideOutline, polygonShade, sun, ray, treeShade, value, optimize, evenBoth, evenOneSide } from './engine.js';

export const BIN = 0.5;
// Tree pits sit kerbward of each mapped path, about 0.75 m in from the kerb on both sides.
export const PIT_OFFSET = [2, -1.25];
export const spacingFor = species => Math.max(8, species.crown * 0.8);

function along(points, distance) {
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [nextX, nextY] = points[i];
    const length = Math.hypot(nextX - x, nextY - y);
    if (distance <= length && length > 0) {
      const dx = (nextX - x) / length, dy = (nextY - y) / length;
      return { x: x + distance * dx, y: y + distance * dy, dx, dy };
    }
    distance -= length;
  }
  return { x: points.at(-1)[0], y: points.at(-1)[1], dx: 1, dy: 0 };
}

export function sampleBlock(block) {
  const candidates = [], cells = [], lengths = [];
  for (const { side, points } of block.sidewalks) {
    const length = points.slice(1).reduce((total, [x, y], i) =>
      total + Math.hypot(x - points[i][0], y - points[i][1]), 0);
    lengths[side] = length;
    const samples = Math.ceil(length / 2);
    for (let index = 0; index < samples; index++) {
      const start = index * length / samples, end = (index + 1) * length / samples;
      cells.push({ ...along(points, (start + end) / 2), width: end - start, side });
    }
    for (let distance = 7, index = 1; distance <= length - 7; distance += 5, index++) {
      const p = along(points, distance), offset = PIT_OFFSET[side];
      const x = p.x - p.dy * offset, y = p.y + p.dx * offset;
      if (block.buildings.some(b => (b.roof || (b.base ?? 0) < 1.1) && insideOutline(x, y, b.outline))) continue;
      candidates.push({ id: side * 100 + index, side, distance, x, y, label: `${side ? 'S' : 'N'}${index}` });
    }
  }
  return { candidates, cells, lengths };
}

export function buildBlock(block, settings = {}) {
  const options = { ...DEFAULTS, latitude: block.latitude, day: block.day, ...settings };
  if (!(options.crown > 0 && options.treeHeight >= options.crown)) throw Error('The tree must be at least as tall as its crown.');
  const { candidates: allCandidates, cells, lengths } = sampleBlock(block);
  const buildings = block.buildings.map(b => {
    const x = b.outline.map(p => p[0]), y = b.outline.map(p => p[1]);
    return { ...b, bounds: [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)] };
  });
  const hits = [], minutes = new Float32Array(cells.length);
  for (let hour = options.from + BIN / 2; hour < options.to; hour += BIN) {
    const position = sun(options.latitude, options.day, hour);
    if (position.elevation <= 0) continue;
    const u = ray(90, position);
    for (let index = 0; index < cells.length; index++) {
      const p = cells[index];
      if (buildings.some(building => polygonShade(p.x, p.y, u, building))) continue;
      minutes[index] += BIN * 60;
      hits.push({ index, p, u });
    }
  }
  const candidates = allCandidates.filter(p => !options.blocked.includes(p.id));
  for (const candidate of candidates) {
    const covered = [];
    hits.forEach(({ p, u }, index) => {
      if (treeShade(p.x, p.y, candidate, u, options.crown, options.treeHeight)) covered.push(index);
    });
    candidate.covers = Int32Array.from(covered);
  }
  const weight = Float64Array.from(hits, ({ p }) =>
    (p.side ? 1 - options.footA : options.footA) * p.width / lengths[p.side] * BIN / (options.to - options.from));
  return { options, candidates, cells, lengths, minutes, hitCells: Uint16Array.from(hits, p => p.index),
    weight, before: weight.reduce((sum, w) => sum + w, 0) };
}

export function exposure(model, chosen) {
  const minutes = model.minutes.slice(), covered = new Uint8Array(model.weight.length);
  for (const candidate of chosen) for (const hit of candidate.covers) {
    if (covered[hit]) continue;
    covered[hit] = 1;
    minutes[model.hitCells[hit]] -= BIN * 60;
  }
  return minutes;
}

export function comparePlans(model) {
  const both = evenBoth(model), one = evenOneSide(model);
  const chosen = [optimize(model), both, one].reduce((best, plan) =>
    plan.length > best.length || (plan.length === best.length && value(model, plan) > value(model, best) + 1e-12) ? plan : best);
  return { chosen: chosen.map(p => p.id), best: value(model, chosen), both: value(model, both), one: value(model, one),
    bothCount: both.length, oneCount: one.length };
}
