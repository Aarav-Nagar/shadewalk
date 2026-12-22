// Fetches blocks from OpenStreetMap into docs/blocks. Usage: node scripts/fetch-blocks.mjs [id ...]
// Downloads are cached (OSM_CACHE, or the temp folder), so a rerun does not ask the server again.
import { writeFileSync } from 'node:fs';
import { candidates, chosen } from './candidates.mjs';
import { download, toBlock } from './osm.mjs';

const blockDir = new URL('../docs/blocks/', import.meta.url);
for (const id of process.argv.length > 2 ? process.argv.slice(2) : chosen) {
  const spec = candidates.find(c => c.id === id);
  const block = toBlock(spec, download(spec));
  // Label the tallest named building near the street.
  block.landmark = spec.landmark ?? block.buildings
    .filter(b => b.name && !b.roof && b.outline.some(([x, y]) => Math.hypot(x, y) < 70))
    .sort((a, b) => b.height - a.height)[0]?.id;
  writeFileSync(new URL(`${id}.json`, blockDir), JSON.stringify(block) + '\n');
  console.log(`${block.city}, ${block.street}: ${block.buildings.length} footprints, ${block.roads.length} road lines.`);
}
writeFileSync(new URL('index.json', blockDir), JSON.stringify(chosen.map(id => {
  const { city, street } = candidates.find(c => c.id === id);
  return { id, city, street };
})) + '\n');
