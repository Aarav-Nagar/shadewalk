// Shade geometry and tree placement for one straight street. No dependencies.
// x runs along the street (metres). y runs across it, from building face A (0) to face B (WIDTH).
// `bearing` is the compass direction of +x. +y points 90 degrees clockwise from it.
const RAD = Math.PI / 180;
export const LENGTH = 120, WIDTH = 20, WALK = [2, 18], PIT_Y = [3.3, 16.7];
export const PIT_STEP = 4, POINT_STEP = 2, EYE = 1.1;   // EYE: height of a walker's chest
export const DEFAULTS = {
  latitude: 33.75, day: 196, bearing: 90, heightA: 8, heightB: 8, trees: 6, spacing: 8,
  crown: 9, treeHeight: 11, footA: 0.5, from: 9, to: 18, blocked: [],
};

export function sun(latitude, day, hour) {              // hour is solar time; Cooper's declination formula
  const dec = 23.45 * Math.sin(RAD * 360 * (284 + day) / 365) * RAD, lat = latitude * RAD, h = 15 * (hour - 12) * RAD;
  const s = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  const elevation = Math.asin(Math.max(-1, Math.min(1, s)));
  const east = -Math.cos(dec) * Math.sin(h);
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(h);
  return { elevation: elevation / RAD, azimuth: (Math.atan2(east, north) / RAD + 360) % 360 };
}
export function ray(bearing, position) {                // unit vector towards the sun, in street coordinates
  const a = (position.azimuth - bearing) * RAD, e = position.elevation * RAD;
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
}
export function wallShade(y, u, heightA, heightB) {     // each side is one continuous row of buildings
  if (u[2] <= 0) return true;
  if (Math.abs(u[1]) < 1e-9) return false;
  const t = (u[1] > 0 ? WIDTH - y : -y) / u[1];
  return EYE + t * u[2] < (u[1] > 0 ? heightB : heightA);
}
export function treeShade(x, y, tree, u, crown, treeHeight) {   // the crown is a sphere at the top of the tree
  const r = crown / 2, c = [tree.x - x, tree.y - y, treeHeight - r - EYE];
  const along = c[0] * u[0] + c[1] * u[1] + c[2] * u[2];
  return along > 0 && c[0] ** 2 + c[1] ** 2 + c[2] ** 2 - along ** 2 < r * r;
}
export const pits = () => [0, 1].flatMap(side =>
  Array.from({ length: LENGTH / PIT_STEP }, (_, i) => ({ id: side * 100 + i, side, x: (i + 0.5) * PIT_STEP, y: PIT_Y[side] })));

// Work out which sunny (place, time) pairs each pit would shade.
export function build(options = {}) {
  const o = { ...DEFAULTS, ...options };
  if (!(o.crown > 0 && o.treeHeight >= o.crown)) throw Error('The tree must be at least as tall as its crown.');
  const spots = [];
  for (let hour = o.from; hour <= o.to + 1e-9; hour += 0.5) {
    const s = sun(o.latitude, o.day, hour), u = ray(o.bearing, s);
    if (s.elevation <= 3) continue;                     // skip the first and last minutes of daylight
    for (const side of [0, 1]) for (let x = POINT_STEP / 2; x < LENGTH; x += POINT_STEP)
      spots.push({ x, y: WALK[side], side, u, w: side ? 1 - o.footA : o.footA, sunny: !wallShade(WALK[side], u, o.heightA, o.heightB) });
  }
  const all = spots.reduce((s, p) => s + p.w, 0), sunny = spots.filter(p => p.sunny && p.w > 0);
  const weight = Float64Array.from(sunny, p => p.w / all);
  const candidates = pits().filter(p => !o.blocked.includes(p.id));
  for (const c of candidates) c.covers = Int32Array.from(sunny.flatMap((p, i) => treeShade(p.x, p.y, c, p.u, o.crown, o.treeHeight) ? [i] : []));
  return { options: o, candidates, weight, before: weight.reduce((s, w) => s + w, 0) };
}
export function value(model, chosen) {                  // share of walking time moved from sun to shade
  const hit = new Uint8Array(model.weight.length); let total = 0;
  for (const c of chosen) for (const i of c.covers) if (!hit[i]) { hit[i] = 1; total += model.weight[i]; }
  return total;
}
const fits = (c, chosen, spacing) => chosen.every(o => o.side !== c.side || Math.abs(o.x - c.x) >= spacing - 1e-9);

export function optimize(model) {                       // greedy choice, then swaps until none helps
  const { trees, spacing } = model.options; let chosen = [];
  const best = (base) => {
    let pick = null, top = -1;
    for (const c of model.candidates) if (!base.includes(c) && fits(c, base, spacing)) { const v = value(model, [...base, c]); if (v > top + 1e-12) { top = v; pick = c; } }
    return [pick, top];
  };
  while (chosen.length < trees) { const [c] = best(chosen); if (!c) break; chosen.push(c); }
  for (let moved = true, now = value(model, chosen); moved;) {
    moved = false;
    for (let i = 0; i < chosen.length; i++) {
      const rest = chosen.filter((_, j) => j !== i), [c, v] = best(rest);
      if (c && v > now + 1e-9) { chosen = [...rest, c]; now = v; moved = true; }
    }
  }
  return chosen;
}
export function exact(model) {                          // tries every layout; small cases only
  const { trees, spacing } = model.options; let top = -1, winner = [];
  (function go(start, chosen) {
    if (chosen.length === trees) { const v = value(model, chosen); if (v > top) { top = v; winner = chosen; } return; }
    for (let i = start; i < model.candidates.length; i++) if (fits(model.candidates[i], chosen, spacing)) go(i + 1, [...chosen, model.candidates[i]]);
  })(0, []);
  return winner;
}
function spread(model, side, count) {                   // evenly spaced, moved to the nearest open pit
  const chosen = [];
  for (let k = 0; k < count; k++) {
    const want = (k + 0.5) * LENGTH / count;
    const open = model.candidates.filter(c => c.side === side && fits(c, chosen, model.options.spacing)).sort((a, b) => Math.abs(a.x - want) - Math.abs(b.x - want));
    if (open[0]) chosen.push(open[0]);
  }
  return chosen;
}
export const evenBoth = model => [...spread(model, 0, Math.ceil(model.options.trees / 2)), ...spread(model, 1, Math.floor(model.options.trees / 2))];
export function evenOneSide(model) {                    // the simple rule: even spacing on whichever side works better
  const a = spread(model, 0, model.options.trees), b = spread(model, 1, model.options.trees);
  return value(model, a) >= value(model, b) ? a : b;
}
