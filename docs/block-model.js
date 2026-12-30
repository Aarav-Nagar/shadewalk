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

// Keep the street order. After choosing pit i, all immediately following pits
// before next[i] are too close. A bend might introduce other conflicts later,
// so check every actual pair as well. A suffix table gives an upper bound:
// add the best remaining solo scores, ignoring shadow overlap and any later
// conflicts. Ignoring these can only overestimate achievable shade.
function streetSearch(model) {
  const { candidates: pits, options: { trees, spacing } } = model;
  const allowed = pits.map(p => pits.map(q => fits(p, [q], spacing)));
  const next = pits.map((_, i) => {
    let j = i + 1;
    while (j < pits.length && !allowed[i][j]) j++;
    return j;
  });
  function bounds(solo) {
    const table = Array.from({ length: trees + 1 }, () => new Float64Array(pits.length + 1));
    for (let count = 1; count <= trees; count++) {
      const row = table[count];
      row[pits.length] = -Infinity;
      for (let i = pits.length - 1; i >= 0; i--) {
        row[i] = Math.max(row[i + 1], solo[i] + table[count - 1][next[i]]);
      }
    }
    return table;
  }
  // Each window has its own ray numbers. Index by pit ID before sharing a search.
  function windowScores(window) {
    const lookup = new Map(window.candidates.map(c => [c.id, c]));
    const hits = pits.map(p => lookup.get(p.id).covers.filter(h => window.weight[h] > 0));
    const solo = hits.map(ids => ids.reduce((sum, h) => sum + window.weight[h], 0));
    const counts = new Uint16Array(window.weight.length);
    // No suffix can cover a ray whose last covering pit was skipped. This
    // second bound is useful on heavily shaded sidewalks with few sunny rays.
    const last = new Int32Array(window.weight.length).fill(-1);
    hits.forEach((indices, i) => { for (const h of indices) last[h] = i; });
    const usable = [];
    last.forEach((i, h) => { if (i >= 0) usable.push(h); });
    return {
      solo, upper: bounds(solo),
      available(start) {
        let sum = 0;
        for (const h of usable) if (!counts[h] && last[h] >= start) sum += window.weight[h];
        return sum;
      },
      add(i) {
        let gain = 0;
        for (const h of hits[i]) if (counts[h]++ === 0) gain += window.weight[h];
        return gain;
      },
      remove(i) { for (const h of hits[i]) counts[h]--; },
    };
  }
  return { pits, trees, allowed, next, bounds, windowScores };
}

// A greedy partial layout is no proof that the full budget is infeasible.
export function exactSingle(model, maxNodes = 400000) {
  const { pits, trees, allowed, next, windowScores } = streetSearch(model);
  const scores = windowScores(model), seed = comparePlans(model);
  let chosen = seed.chosen, high = chosen.length === trees ? seed.best : -Infinity;
  let nodes = 0, complete = true;
  const pick = [];
  function visit(start, total) {
    if (++nodes > maxNodes) { complete = false; return; }
    const need = trees - pick.length;
    if (total + scores.upper[need][start] <= high + 1e-12) return;
    if (need && total + scores.available(start) <= high + 1e-12) return;
    if (!need) { high = total; chosen = pick.map(i => pits[i].id); return; }
    for (let i = start; i <= pits.length - need; i++) {
      if (total + scores.upper[need][i] <= high + 1e-12) break;
      if (total + scores.solo[i] + scores.upper[need - 1][next[i]] <= high + 1e-12) continue;
      if (!pick.every(j => allowed[i][j])) continue;
      pick.push(i);
      visit(next[i], total + scores.add(i));
      scores.remove(i);
      pick.pop();
      if (!complete) return;
    }
  }
  visit(0, 0);
  return { chosen, best: Number.isFinite(high) ? high : seed.best, complete };
}

// Minimize worst bell shortfall, breaking ties by all-day shade. A single pit
// choice has to serve all three bells. Bounds on sums of windows can rule out
// layouts that appear promising when each bell is considered independently.
export function exactMinimax(bins, day, targets, seedPlan, maxNodes = 600000) {
  const { pits, trees, allowed, next, bounds, windowScores } = streetSearch(bins[0]);
  if (!seedPlan || seedPlan.ids.length !== trees) return { best: seedPlan, complete: false };
  const windows = bins.map(windowScores), full = windowScores(day);
  const joint = [[0,1,2],[0,1],[0,2],[1,2]].map(group => ({
    group, target: group.reduce((s,t) => s + targets[t], 0),
    upper: bounds(pits.map((_,i) => group.reduce((s,t) => s + windows[t].solo[i], 0))),
  }));
  const pick = [], totals = Array.from({ length: trees + 1 }, () => [0, 0, 0]);
  let best = { ...seedPlan }, nodes = 0, complete = true;
  const eps = 1e-10;
  function visit(start, allDay) {
    if (++nodes > maxNodes) { complete = false; return; }
    const depth = pick.length, need = trees - depth, shade = totals[depth];
    if (pits.length - start < need) return;
    let lower = -Infinity;
    for (let t = 0; t < 3; t++) {
      lower = Math.max(lower, targets[t] - (shade[t] + windows[t].upper[need][start]));
    }
    if (lower > best.loss + eps) return;
    if (!need) {
      if (lower < best.loss - eps || (Math.abs(lower - best.loss) <= eps && allDay > best.day + eps)) {
        const worst = targets.findIndex((g,t) => g - shade[t] > lower - eps);
        best = { ids: pick.map(i => pits[i].id), shade: shade.slice(), loss: lower, worst, day: allDay };
      }
      return;
    }
    for (const { group, target, upper } of joint) {
      let max = upper[need][start];
      for (const t of group) max += shade[t];
      lower = Math.max(lower, (target - max) / group.length);
    }
    if (lower > best.loss + eps) return;
    if (lower >= best.loss - eps && allDay + full.upper[need][start] <= best.day + eps) return;
    for (let i = start; i <= pits.length - need; i++) {
      if (!pick.every(j => allowed[i][j])) continue;
      for (let t = 0; t < 3; t++) totals[depth + 1][t] = shade[t] + windows[t].add(i);
      pick.push(i);
      visit(next[i], allDay + full.add(i));
      full.remove(i);
      for (const w of windows) w.remove(i);
      pick.pop();
      if (!complete) return;
    }
  }
  visit(0, 0);
  return { best, complete };
}
