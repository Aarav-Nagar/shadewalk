// Turns an OpenStreetMap download into a Shadewalk block. Shared by fetch-blocks.mjs and survey-blocks.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cache = process.env.OSM_CACHE ?? join(tmpdir(), 'osm-extracts');
const metresPerDegree = 111195;
export const DEFAULT_HEIGHT = 9, LEVEL_HEIGHT = 3, ROOF_HEIGHT = 4, ROOF_DEPTH = 0.3;
const roadWidths = { primary: 15, secondary: 13, tertiary: 10, unclassified: 10, residential: 10, service: 4, living_street: 6, pedestrian: 5 };
const LOW_SUN = Math.tan(12 * Math.PI / 180);   // a building this far out, per metre of height, can still reach the block

// The OpenStreetMap map API, cached on disk. The download has no user or project details in it.
export function download({ id, centre: [lat, lon] }) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, `${id}.json`);
  if (!existsSync(file)) {
    const box = [lon - 0.0048, lat - 0.004, lon + 0.0048, lat + 0.004].map(n => n.toFixed(5)).join(',');
    const text = execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--max-time', '90',
      '--user-agent', 'map-extract-script/1.0', `https://api.openstreetmap.org/api/0.6/map.json?bbox=${box}`],
      { encoding: 'utf8', maxBuffer: 80 * 1024 * 1024 });
    writeFileSync(file, JSON.stringify({ fetched: new Date().toISOString(), ...JSON.parse(text) }));
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function metres(text) {
  const match = text?.trim().match(/^(\d+(?:\.\d+)?)\s*(m|ft|')?$/i);
  return match ? Number(match[1]) * (/ft|'/i.test(match[2] ?? '') ? 0.3048 : 1) : null;
}
const area = ring => Math.abs(ring.reduce((s, [x, y], i) => {
  const [a, b] = ring[(i + 1) % ring.length];
  return s + x * b - a * y;
}, 0)) / 2;
function inside([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) hit = !hit;
  }
  return hit;
}
// Join the member ways of a multipolygon into closed rings.
function rings(pieces) {
  const left = pieces.map(p => [...p]), closed = [];
  while (left.length) {
    const ring = left.shift();
    while (ring[0] !== ring.at(-1)) {
      const i = left.findIndex(p => p[0] === ring.at(-1) || p.at(-1) === ring.at(-1));
      if (i < 0) break;
      const next = left.splice(i, 1)[0];
      if (next[0] !== ring.at(-1)) next.reverse();
      ring.push(...next.slice(1));
    }
    if (ring.length > 3 && ring[0] === ring.at(-1)) closed.push(ring.slice(0, -1));
  }
  return closed;
}

function buildingsFrom(elements, local, outlines) {
  const ways = new Map(elements.filter(e => e.type === 'way').map(w => [w.id, w]));
  const isBuilding = t => t && ((t.building && t.building !== 'no') || (t['building:part'] && t['building:part'] !== 'no'));
  const raw = [];
  for (const way of ways.values())
    if (isBuilding(way.tags) && way.nodes.length > 3 && way.nodes[0] === way.nodes.at(-1))
      raw.push({ id: way.id, tags: way.tags, outline: way.nodes.slice(0, -1).map(local) });
  for (const relation of elements.filter(e => e.type === 'relation' && isBuilding(e.tags) && e.tags.type === 'multipolygon')) {
    const outer = relation.members.filter(m => m.type === 'way' && m.role !== 'inner').map(m => ways.get(m.ref)?.nodes).filter(Boolean);
    rings(outer).forEach((ring, i) => raw.push({ id: relation.id * 100 + i, tags: relation.tags, outline: ring.map(local) }));
  }
  const part = b => Boolean(b.tags['building:part']) && !b.tags.building;
  const parts = raw.filter(part);
  // A whole-building outline gives way to its parts when they cover it, so a podium does not become a tower.
  const covered = b => !part(b) && !(parts.filter(p => {
    const centre = p.outline.reduce(([x, y], [a, c]) => [x + a / p.outline.length, y + c / p.outline.length], [0, 0]);
    return inside(centre, b.outline);
  }).reduce((sum, p) => sum + area(p.outline), 0) < 0.8 * area(b.outline));
  // Outlines replaced by their parts are kept for drawing only; they cast and score nothing.
  outlines.push(...raw.filter(covered).map(b => ({ id: b.id, outline: b.outline }))
    .filter(b => b.outline.some(([x, y]) => Math.hypot(x, y) < 190)));
  return raw.filter(b => !covered(b)).flatMap(({ id, tags: t, outline }) => {
    const roof = t.building === 'roof' || t['building:part'] === 'roof';
    const tagged = metres(t.height), levels = Number(t['building:levels']);
    const height = tagged || (levels > 0 ? levels * LEVEL_HEIGHT : roof ? ROOF_HEIGHT : DEFAULT_HEIGHT);
    const base = metres(t.min_height) ?? (roof ? height - ROOF_DEPTH : (Number(t['building:min_level']) || 0) * LEVEL_HEIGHT);
    if (base >= height) return [];
    // Buildings too far away to reach the sidewalks at the lowest sun we model are left out.
    const nearest = Math.min(...outline.map(([x, y]) => Math.hypot(x, y)));
    if (nearest > Math.max(190, 80 + height / LOW_SUN)) return [];
    return [{ id, ...(t.name && { name: t.name }), outline, height: +height.toFixed(2), base: +base.toFixed(2),
      ...(roof && { roof }), heightSource: tagged ? 'height' : levels > 0 ? 'levels' : 'default' }];
  });
}

export function toBlock(spec, data) {
  const nodes = new Map(data.elements.filter(e => e.type === 'node').map(n => [n.id, n]));
  const ways = data.elements.filter(e => e.type === 'way' && e.tags);
  const named = (name, way) => way.tags.highway && way.tags.name === name;
  // The block runs between the two places where the cross streets meet it.
  const meet = cross => {
    const own = new Set(ways.filter(w => named(spec.street, w)).flatMap(w => w.nodes));
    const theirs = ways.filter(w => named(cross, w)).flatMap(w => w.nodes);
    const shared = theirs.filter(n => own.has(n)).map(n => nodes.get(n));
    if (!shared.length) throw Error(`${spec.id}: ${spec.street} does not meet ${cross}`);
    const near = n => Math.hypot((n.lat - spec.centre[0]), (n.lon - spec.centre[1]) * Math.cos(spec.centre[0] * Math.PI / 180));
    return shared.sort((a, b) => near(a) - near(b))[0];
  };
  const ends = spec.sidewalkIds ? null : [meet(spec.from), meet(spec.to)];
  const origin = spec.origin ?? [(ends[0].lat + ends[1].lat) / 2, (ends[0].lon + ends[1].lon) / 2].map(n => +n.toFixed(6));
  const local = id => {
    const { lat, lon } = nodes.get(id);
    return [+((lon - origin[1]) * metresPerDegree * Math.cos(origin[0] * Math.PI / 180)).toFixed(2),
      +((origin[0] - lat) * metresPerDegree).toFixed(2)];
  };
  const outlines = [];
  const widthOf = way => metres(way.tags.width) || roadWidths[way.tags.highway];
  const roads = ways.flatMap(way => {
    const width = widthOf(way);
    if (!width || way.tags.area === 'yes') return [];
    const points = way.nodes.filter(n => nodes.has(n)).map(local), segments = [];
    for (let i = 1; i < points.length; i++) {
      const segment = [points[i - 1], points[i]];
      if (!segment.every(p => Math.abs(p[0]) > 260 || Math.abs(p[1]) > 260)) segments.push(segment);
    }
    return segments.length ? [{ id: way.id, ...(way.tags.name && { name: way.tags.name }), segments, width }] : [];
  });
  const roadWidth = Math.max(...ways.filter(w => named(spec.street, w)).map(widthOf).filter(Boolean));
  const roadWidthSource = ways.some(w => named(spec.street, w) && metres(w.tags.width)) ? 'tagged' : 'class default';
  const pitLine = roadWidth / 2 + 0.75;
  let sidewalks, pitOffsets = spec.pitOffsets, mappedShare = [1, 1];
  if (spec.sidewalkIds) {
    sidewalks = spec.sidewalkIds.map((id, side) => {
      const points = ways.find(w => w.id === id).nodes.map(local);
      if (points[0][0] > points.at(-1)[0]) points.reverse();
      return { id, side, points };
    });
  } else {
    let [a, b] = ends.map(n => local(n.id));
    let dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.abs(dx) >= Math.abs(dy) ? dx < 0 : dy < 0) { [a, b] = [b, a]; dx = -dx; dy = -dy; }  // point east, or south
    const length = Math.hypot(dx, dy);
    dx /= length; dy /= length;
    const normal = [dy, -dx];                            // towards side 0: north of an eastbound street
    const found = [[], []];
    for (const way of ways.filter(w => w.tags.footway === 'sidewalk' || (w.tags.highway === 'footway' && w.tags.footway !== 'crossing'))) {
      const points = way.nodes.filter(n => nodes.has(n)).map(local);
      for (let i = 1; i < points.length; i++) {
        const [px, py] = points[i - 1], [qx, qy] = points[i], run = Math.hypot(qx - px, qy - py);
        if (!run || Math.abs(((qx - px) * dx + (qy - py) * dy) / run) < 0.94) continue;
        const at = [(px - a[0]) * dx + (py - a[1]) * dy, (qx - a[0]) * dx + (qy - a[1]) * dy].sort((m, n) => m - n);
        const from = Math.max(0, at[0]), to = Math.min(length, at[1]);
        const off = ((px + qx) / 2 - a[0]) * normal[0] + ((py + qy) / 2 - a[1]) * normal[1];
        if (to > from && Math.abs(off) > pitLine && Math.abs(off) < 20) found[off > 0 ? 0 : 1].push({ off: Math.abs(off), from, to });
      }
    }
    // Each sidewalk is drawn straight, at the middle distance of the mapped pieces on that side.
    const inset = 9, lateral = found.map((pieces, side) => {
      if (!pieces.length) throw Error(`${spec.id}: no mapped sidewalk on side ${side}`);
      const sorted = [...pieces].sort((m, n) => m.off - n.off), half = sorted.reduce((s, p) => s + p.to - p.from, 0) / 2;
      let sum = 0;
      return sorted.find(p => (sum += p.to - p.from) >= half).off;
    });
    mappedShare = found.map(pieces => {
      let covered = 0;
      let total = 0;
      for (let t = inset + 0.5; t < length - inset; t++) {
        covered += pieces.some(p => t >= p.from && t <= p.to);
        total++;
      }
      return +(covered / total).toFixed(2);
    });
    sidewalks = [0, 1].map(side => ({ side, points: [inset, length - inset].map(t => [
      +(a[0] + dx * t + normal[0] * lateral[side] * (side ? -1 : 1)).toFixed(2),
      +(a[1] + dy * t + normal[1] * lateral[side] * (side ? -1 : 1)).toFixed(2)]) }));
    if (lateral.some(l => l - pitLine < 0.9)) throw Error(`${spec.id}: no room for tree pits between kerb and sidewalk (${lateral})`);
    pitOffsets = [+(lateral[0] - pitLine).toFixed(2), +(pitLine - lateral[1]).toFixed(2)];
  }
  // Which cross street is at the start of the sidewalk lines.
  const startStreet = spec.sidewalkIds ? spec.from
    : (() => { const [x, y] = sidewalks[0].points[0], near = n => Math.hypot(local(n.id)[0] - x, local(n.id)[1] - y);
      return near(ends[0]) < near(ends[1]) ? spec.from : spec.to; })();
  return {
    id: spec.id, city: spec.city, street: spec.street, limits: `${spec.from} to ${spec.to}`,
    startStreet, latitude: origin[0], longitude: origin[1], day: 196, landmark: spec.landmark,
    source: 'https://api.openstreetmap.org/api/0.6/map.json', dataDate: data.fetched,
    defaultHeight: DEFAULT_HEIGHT, levelHeight: LEVEL_HEIGHT, roofHeight: ROOF_HEIGHT, roadWidth, roadWidthSource, pitOffsets,
    mappedSidewalkShare: mappedShare, buildings: buildingsFrom(data.elements, local, outlines), outlines, roads, sidewalks,
  };
}
