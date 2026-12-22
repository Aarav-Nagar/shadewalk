import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const bounds = [33.4469, -112.0763, 33.4501, -112.0700];
const origin = [33.449312, -112.073185];
const box = bounds.join(',');
const boundsForMap = [bounds[1], bounds[0], bounds[3], bounds[2]].join(',');
const query = `[out:json][timeout:25];(way["building"](${box});way["building:part"](${box});way["highway"](${box}););out geom;`;
const endpoints = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const download = url => JSON.parse(execFileSync('curl', [
  '--fail', '--silent', '--show-error', '--location', '--max-time', '35', '--user-agent', 'Shadewalk/2.0', url,
], { encoding: 'utf8', maxBuffer: 12 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
const sidewalkIds = [1093994929, 1093034794];
let data, source;
for (const endpoint of endpoints) {
  try {
    const result = download(`${endpoint}?data=${encodeURIComponent(query)}`);
    if (result.remark || !sidewalkIds.every(id => result.elements.some(e => e.id === id))) continue;
    data = result;
    source = endpoint;
    break;
  } catch (error) {
    console.warn(`${endpoint}: ${error.stderr?.trim() || 'invalid response'}`);
  }
}
if (!data) {
  source = 'https://api.openstreetmap.org/api/0.6/map.json';
  console.warn('Using the OpenStreetMap map API for the same bounds.');
  data = download(`${source}?bbox=${boundsForMap}`);
}
const nodes = new Map(data.elements.filter(e => e.type === 'node').map(n => [n.id, n]));
const ways = data.elements.filter(e => e.type === 'way' && e.tags);
const local = ({ lat, lon }) => [
  +((lon - origin[1]) * 111195 * Math.cos(origin[0] * Math.PI / 180)).toFixed(2),
  +((origin[0] - lat) * 111195).toFixed(2),
];
function path(way) {
  const points = way.geometry ?? way.nodes?.map(id => nodes.get(id));
  return points?.length >= 2 && points.every(Boolean) ? points.map(local) : [];
}
function metres(text) {
  const match = text?.trim().match(/^(\d+(?:\.\d+)?)\s*(m|ft)?$/i);
  return match ? Number(match[1]) * (match[2]?.toLowerCase() === 'ft' ? 0.3048 : 1) : null;
}
const defaultHeight = 9, roofHeight = 4, roofDepth = 0.3;   // building=roof is a canopy open underneath
const buildings = ways.flatMap(way => {
  const t = way.tags;
  if (!t.building && !t['building:part']) return [];
  const outline = path(way);
  if (outline.length < 4 || outline[0].some((v, i) => v !== outline.at(-1)[i])) return [];
  outline.pop();
  const boxInside = (axis, min, max) =>
    Math.min(...outline.map(p => p[axis])) <= max && Math.max(...outline.map(p => p[axis])) >= min;
  if (!boxInside(0, -155, 155) || !boxInside(1, -140, 155)) return [];
  const heightTag = metres(t.height);
  const levels = Number(t['building:levels']);
  const roof = t.building === 'roof' || t['building:part'] === 'roof';
  const height = heightTag || (levels > 0 ? levels * 3 : roof ? roofHeight : defaultHeight);
  const base = metres(t.min_height) ?? (roof ? height - roofDepth : (Number(t['building:min_level']) || 0) * 3);
  if (base >= height) return [];
  return [{ id: way.id, ...(t.name && { name: t.name }), outline, height: +height.toFixed(2), base: +base.toFixed(2), ...(roof && { roof }),
    heightSource: heightTag ? 'height' : levels > 0 ? 'levels' : 'default' }];
});
const roadWidths = { primary: 15, secondary: 13, tertiary: 10, residential: 10, service: 4, living_street: 6, pedestrian: 5 };
const roads = ways.flatMap(way => {
  const width = metres(way.tags.width) || roadWidths[way.tags.highway];
  const points = width ? path(way) : [];
  const segments = [];
  for (let i = 1; i < points.length; i++) {
    const segment = [points[i - 1], points[i]];
    if (segment.every(p => Math.abs(p[0]) > 230 || Math.abs(p[1]) > 225)) continue;
    segments.push(segment);
  }
  return segments.length ? [{ id: way.id, ...(way.tags.name && { name: way.tags.name }), segments, width }] : [];
});
const sidewalks = sidewalkIds.map((id, side) => {
  const way = ways.find(w => w.id === id);
  if (!way) throw Error(`Missing mapped sidewalk ${id}`);
  const points = path(way);
  if (points[0][0] > points.at(-1)[0]) points.reverse();
  return { id, side, points };
});
const block = {
  id: 'phoenix-adams', city: 'Phoenix, Arizona', street: 'East Adams Street', limits: 'Central Avenue to 1st Street',
  latitude: origin[0], longitude: origin[1], day: 196, landmark: 209130146, source, bounds,
  dataDate: data.osm3s?.timestamp_osm_base ?? new Date().toISOString(),
  defaultHeight, roofHeight, buildings, roads, sidewalks,
};
await writeFile(new URL('../docs/blocks/phoenix-adams.json', import.meta.url), JSON.stringify(block) + '\n');
console.log(`${block.street}: ${buildings.length} footprints, ${roads.length} road lines, ${sidewalks.length} mapped sidewalks.`);
