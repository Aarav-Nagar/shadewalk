import { DEFAULTS, insideOutline, polygonShade, sun, ray, treeShade, value, optimize, evenBoth, evenOneSide, fits } from './engine.js';

export const BIN = 0.5;
export const spacingFor = species => Math.max(8, species.crown * 0.8);

const compass = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const compassName = (x, y) => compass[(Math.round(Math.atan2(x, -y) * 4 / Math.PI) + 8) % 8];
// The street's direction (from its first sidewalk) and what each side is called. y points south.
export function streetFrame(block) {
  const [[ax, ay], [bx, by]] = [block.sidewalks[0].points[0], block.sidewalks[0].points.at(-1)];
  const length = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / length, dy = (by - ay) / length;
  const sides = [compassName(dy, -dx), compassName(-dy, dx)];
  const short = sides.map(name => name.replace('north', 'N').replace('south', 'S').replace('east', 'E').replace('west', 'W').toUpperCase());
  return { dx, dy, length, sides, short };
}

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
  const candidates = [], cells = [], lengths = [], { sides, short } = streetFrame(block);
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
      const p = along(points, distance), offset = block.pitOffsets[side];   // puts the pit 0.75 m in from the kerb
      const x = p.x - p.dy * offset, y = p.y + p.dx * offset;
      if (block.buildings.some(b => (b.roof || (b.base ?? 0) < 1.1) && insideOutline(x, y, b.outline))) continue;
      candidates.push({ id: side * 100 + index, side, distance, x, y, label: `${short[side]}${index}`, sideName: sides[side] });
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
  const hits = [], hitHours = [], minutes = new Float32Array(cells.length);
  for (let hour = options.from + BIN / 2; hour < options.to; hour += BIN) {
    const position = sun(options.latitude, options.day, hour);
    if (position.elevation <= 0) continue;
    const u = ray(90, position);
    for (let index = 0; index < cells.length; index++) {
      const p = cells[index];
      if (buildings.some(building => polygonShade(p.x, p.y, u, building))) continue;
      minutes[index] += BIN * 60;
      hits.push({ index, p, u });
      hitHours.push(hour);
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
  return { options, candidates, cells, lengths, minutes, hitCells: Uint16Array.from(hits, p => p.index), hitHours: Float32Array.from(hitHours),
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

// A simple plan can fit fewer trees than the budget. Adding one never loses shade, so use them all.
function fill(model, plan) {
  const chosen = [...plan];
  while (chosen.length < model.options.trees) {
    const open = model.candidates.filter(c => !chosen.includes(c) && fits(c, chosen, model.options.spacing));
    if (!open.length) break;
    chosen.push(open.reduce((a, b) => value(model, [...chosen, b]) > value(model, [...chosen, a]) ? b : a));
  }
  return chosen;
}

// The added spot that shades the most path the visitor left sunny: which sidewalk, and its busiest half hour.
export function biggestAddition(model, mine, added) {
  const covered = new Set(mine.flatMap(c => [...c.covers]));
  let top = null;
  for (const spot of added) {
    const hours = new Map(), sides = [0, 0];
    let weight = 0, sun = 0;
    for (const hit of spot.covers) {
      if (covered.has(hit)) continue;
      const w = model.weight[hit], cell = model.hitCells[hit];
      weight += w;
      sun += w * model.minutes[cell];
      sides[model.cells[cell].side] += w;
      hours.set(model.hitHours[hit], (hours.get(model.hitHours[hit]) ?? 0) + w);
    }
    if (weight && (!top || weight > top.weight)) top = { id: spot.id, weight, side: sides[1] > sides[0] ? 1 : 0,
      hour: [...hours].reduce((a, b) => b[1] > a[1] ? b : a)[0], sunMinutes: Math.round(sun / weight) };
  }
  return top;
}

export function comparePlans(model) {
  const both = evenBoth(model), one = evenOneSide(model), search = optimize(model);
  // The search can stall below a simple plan. Then the simple plan is shown, and we say so.
  const winner = [search, both, one].reduce((best, plan) => value(model, plan) > value(model, best) + 1e-12 ? plan : best);
  const chosen = fill(model, winner);
  return { chosen: chosen.map(p => p.id), best: value(model, chosen), search: value(model, search),
    substituted: winner === search ? null : winner === both ? 'even on both sides' : 'even on the better side', both: value(model, both), one: value(model, one),
    bothCount: both.length, oneCount: one.length };
}

/**
 * Branch-and-bound single-window exact solver using submodular marginal upper bounds.
 * Returns { chosen, best, complete } matching fill() when fewer than `trees` pits fit.
 */
export function exactSingle(model, maxNodes = 400000) {
  const k = model.options.trees, sp = model.options.spacing;
  const seed = comparePlans(model);
  const seedSet = seed.chosen.map(id => model.candidates.find(c => c.id === id)).filter(Boolean);
  if (seedSet.length < k) return { chosen: seed.chosen, best: seed.best, complete: true };
  const list = model.candidates.map(c => ({ c, solo: value(model, [c]) })).sort((a, b) => b.solo - a.solo);
  let best = seedSet, bestVal = value(model, best), nodes = 0, complete = true;
  const pick = [], n = list.length;

  function dfs(idx) {
    if (++nodes > maxNodes) { complete = false; return; }
    const need = k - pick.length;
    if (!need) {
      const v = value(model, pick);
      if (v > bestVal + 1e-12) { bestVal = v; best = pick.slice(); }
      return;
    }
    if (n - idx < need) return;
    let ub = value(model, pick);
    for (let i = idx; i < idx + need; i++) ub += list[i].solo;
    if (ub <= bestVal + 1e-12) return;
    for (let i = idx; i <= n - need; i++) {
      let rem = value(model, pick);
      for (let j = i; j < i + need; j++) rem += list[j].solo;
      if (rem <= bestVal + 1e-12) break;
      const cand = list[i].c;
      if (!fits(cand, pick, sp)) continue;
      pick.push(cand);
      dfs(i + 1);
      pick.pop();
      if (!complete) return;
    }
  }
  dfs(0);
  return { chosen: best.map(p => p.id), best: bestVal, complete };
}

/**
 * Branch-and-bound three-bell minimax solver against exact/shortlist targets.
 * Minimizes worst shortfall across `bins`, breaking ties by all-day `day` shade.
 */
export function exactMinimax(bins, day, targets, seedPlan, maxNodes = 280000) {
  const k = bins[0].options.trees, sp = bins[0].options.spacing;
  if (!seedPlan || seedPlan.ids.length < k) return { best: seedPlan, complete: true };
  const byId = b => new Map(b.candidates.map(c => [c.id, c]));
  const bMaps = bins.map(byId), dMap = byId(day);
  const cands = bins[0].candidates.map(c => {
    const s = bins.map((b, t) => value(b, [bMaps[t].get(c.id)]));
    return { c, s, tot: s[0] + s[1] + s[2] };
  }).sort((a, b) => b.tot - a.tot);
  const n = cands.length;

  function evalIds(ids) {
    const shade = bins.map((b, t) => value(b, ids.map(id => bMaps[t].get(id))));
    const gaps = targets.map((g, t) => g - shade[t]);
    const loss = Math.max(...gaps), worst = gaps.findIndex(g => g > loss - 1e-10);
    return { ids, shade, loss, worst, day: value(day, ids.map(id => dMap.get(id))) };
  }
  function topSum(idx, need, t) {
    const arr = [];
    for (let i = idx; i < n; i++) arr.push(cands[i].s[t]);
    arr.sort((a, b) => b - a);
    let s = 0; for (let j = 0; j < need; j++) s += arr[j];
    return s;
  }

  let best = { ...seedPlan }, nodes = 0, complete = true;
  const pick = [];
  function dfs(idx) {
    if (++nodes > maxNodes) { complete = false; return; }
    const need = k - pick.length;
    if (!need) {
      const cur = evalIds(pick.map(p => p.id));
      if (cur.loss < best.loss - 1e-10 || (Math.abs(cur.loss - best.loss) <= 1e-10 && cur.day > best.day + 1e-10)) best = cur;
      return;
    }
    if (n - idx < need) return;
    const curIds = pick.map(p => p.id);
    for (let t = 0; t < bins.length; t++) {
      const ub = value(bins[t], curIds.map(id => bMaps[t].get(id))) + topSum(idx, need, t);
      if (targets[t] - ub > best.loss + 1e-10) return;
    }
    for (let i = idx; i <= n - need; i++) {
      const cand = cands[i].c;
      if (!fits(cand, pick, sp)) continue;
      pick.push(cand);
      dfs(i + 1);
      pick.pop();
      if (!complete) return;
    }
  }
  dfs(0);
  return { best, complete };
}
