import test from 'node:test';
import assert from 'node:assert/strict';
import { sun, ray, wallShade, treeShade, build, value, optimize, exact, evenBoth, evenOneSide, WIDTH, EYE, LENGTH } from '../docs/engine.js';
import { compareWalkers } from '../docs/walkers.js';
test('the same six trees yield different picks for two crowds', () => {
  const plans = { day: { shade: [.2, .3, .4] }, bell: { shade: [.1, .5, .3] }, flex: { shade: [.4, .3, .3] } };
  assert.deepEqual(compareWalkers(plans, 100, [80, 10, 10]), {
    walks: 100, mean: { day: 23, bell: 16, flex: 38 }, winners: ['flex'] });
  assert.deepEqual(compareWalkers(plans, 100, [1, 8, 1]).winners, ['bell']);
  assert.deepEqual(compareWalkers(plans, 100, [0, 0, 1]).winners, ['day']);
  for (const counts of [[0,0,0], [-2,1,2], [0,1.5,0], [NaN,3,2], [4,3], [Number.MAX_SAFE_INTEGER,1,2]])
    assert.equal(compareWalkers(plans, 100, counts), null);
  assert.deepEqual(compareWalkers({a: {shade:[.4,0,0]}, b:{shade:[.4001,0,0]}}, 100, [1,0,0]).winners, ['a','b']);
});
test('a greedy dead end is not a proof that two trees cannot fit', () => {
  const candidates = [0, 5, 10].map((x, id) => ({ x, id, side:0, covers: [id] }));
  const model = { options: { trees:2, spacing:8 }, candidates, weight: [.1,.7,.1], lengths:[10,10] };
  assert.deepEqual(comparePlans(model).chosen, [1]);
  assert.deepEqual(exactSingle(model), { chosen:[0,2], best:.2, complete:true });
  assert.equal(exactSingle(model, 0).complete, false);
});
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);
test('branch bounds match an independent enumeration with overlaps, bends, empty rays and day ties', () => {
  let state = 625;
  const random = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 2**32;
  for (let caseId = 0; caseId < 55; caseId++) {
    const pits = Array.from({length:9}, (_,i) => ({
      id: (i*17+5)%31, x: Math.floor(i/2)*4, y: i%2*5, side: i%2, distance: Math.floor(i/2)*4
    })).filter((_,i) => i !== caseId%10);
    const make = (offset) => ({
      options: {trees:3,spacing:5}, lengths: [17,17],
      candidates: pits.slice(offset).concat(pits.slice(0,offset)).map(p => ({...p,
        covers: Array.from({length:13}, (_,i) => i).filter(() => random()<.26)})),
      weight: Array.from({length:13}, () => caseId%7===0 && offset!==3 ? 0 : Math.floor(random()*4)/40)
    });
    const bins=[make(0),make(1),make(2)], day=make(3), layouts=[];
    for (const a of pits) for (const b of pits) for (const c of pits) {
      if (a.id>=b.id || b.id>=c.id || !fits(b,[a],5) || !fits(c,[a,b],5)) continue;
      const ids=[a.id,b.id,c.id];
      const total=m=>value(m, m.candidates.filter(p=>ids.includes(p.id)));
      layouts.push({ids,shade:bins.map(total),day:total(day)});
    }
    const targets=bins.map((_,i)=>Math.max(...layouts.map(p=>p.shade[i])));
    bins.forEach((bin,i)=>{
      const found=exactSingle(bin);
      assert.ok(found.complete);
      assert.equal(found.chosen.length,3);
      near(found.best,targets[i],1e-10);
    });
    for(const layout of layouts) layout.loss=Math.max(...targets.map((g,i)=>g-layout.shade[i]));
    const expected=layouts.reduce((a,b)=>Math.abs(a.loss-b.loss)<1e-10?(a.day>=b.day?a:b):a.loss<b.loss?a:b);
    const result=exactMinimax(bins,day,targets,layouts[0]);
    assert.ok(result.complete);
    near(result.best.loss,expected.loss,1e-10);
    near(result.best.day,expected.day,1e-10);
    assert.equal(exactMinimax(bins,day,targets,layouts[0],0).complete,false);
  }
});

test('noon sun height matches 90 - latitude + declination', () => {
  near(sun(33.75, 172, 12).elevation, 90 - 33.75 + 23.45, 0.05);     // June solstice
  near(sun(33.75, 355, 12).elevation, 90 - 33.75 - 23.45, 0.05);     // December solstice
  near(sun(0, 81, 12).elevation, 90, 0.5);                           // equinox at the equator
});
test('the sun rises due east and is due south at noon at the equinox', () => {
  near(sun(40, 81, 6).azimuth, 90, 0.5); near(sun(40, 81, 6).elevation, 0, 0.5); near(sun(40, 81, 12).azimuth, 180, 0.01);
  assert.ok(sun(40, 81, 15).azimuth > 180);
});
test('the ray is a unit vector with +y clockwise from +x', () => {
  const u = ray(90, { azimuth: 180, elevation: 30 });                // street runs east, sun due south
  near(Math.hypot(...u), 1, 1e-12); near(u[0], 0, 1e-12); assert.ok(u[1] > 0);
});
test('a wall shadow ends at height / tan(elevation)', () => {
  const u = ray(90, { azimuth: 180, elevation: 45 }), H = 8;         // reach = 8 - 1.1 = 6.9 m from face B
  assert.equal(wallShade(WIDTH - (H - EYE) + 0.01, u, 0, H), true);
  assert.equal(wallShade(WIDTH - (H - EYE) - 0.01, u, 0, H), false);
});
test('with the sun overhead a tree shades exactly its crown', () => {
  const t = { x: 50, y: 5 };
  assert.equal(treeShade(53.9, 5, t, [0, 0, 1], 8, 12), true); assert.equal(treeShade(54.1, 5, t, [0, 0, 1], 8, 12), false);
});
test('a low sun moves the shadow by centre height / tan(elevation)', () => {
  const u = ray(90, { azimuth: 90, elevation: 45 }), t = { x: 50, y: 5 }, shift = 12 - 4 - EYE;   // sun in the east, shadow falls west
  assert.equal(treeShade(50 - shift, 5, t, u, 8, 12), true); assert.equal(treeShade(50 + shift, 5, t, u, 8, 12), false);
});
test('adding a tree never reduces shade, and later trees add no more than earlier ones', () => {
  const m = build(), [a, b, c] = [m.candidates[3], m.candidates[4], m.candidates[5]], v = x => value(m, x);
  assert.ok(v([a, b]) >= v([a])); assert.ok(v([a, b, c]) - v([a, b]) <= v([a, c]) - v([a]) + 1e-12);
});
test('shade gained never exceeds the sun there was, and the count and spacing rules hold', () => {
  for (const bearing of [0, 30, 60, 90, 135]) {
    const m = build({ bearing, trees: 8, blocked: [2, 3, 110] }), s = optimize(m);
    assert.equal(s.length, 8); assert.ok(value(m, s) <= m.before + 1e-9);
    assert.ok(!s.some(c => [2, 3, 110].includes(c.id)));
    for (const p of s) for (const q of s) if (p !== q && p.side === q.side) assert.ok(Math.abs(p.x - q.x) >= 8);
    assert.ok(value(m, s) >= value(m, evenOneSide(m)) - 1e-9); assert.ok(value(m, s) >= value(m, evenBoth(m)) - 1e-9);
  }
});
test('the search matches a full check of every layout on a small case', () => {
  const blocked = [...Array(30).keys()].flatMap(i => i % 3 ? [i, 100 + i] : []), m = build({ trees: 3, blocked });
  near(value(m, optimize(m)), value(m, exact(m)), 1e-9);
});
test('mirroring the street gives the same answer', () => {
  const a = build({ bearing: 90, footA: 0.7, heightA: 6, heightB: 12 }), b = build({ bearing: 270, footA: 0.3, heightA: 12, heightB: 6 });
  near(a.before, b.before, 1e-9); near(value(a, optimize(a)), value(b, optimize(b)), 0.002);
});
test('bad tree sizes are refused', () => assert.throws(() => build({ crown: 12, treeHeight: 8 })));
import { readFileSync } from 'node:fs';
import * as Three from '../docs/vendor/three.module.min.js';
import { buildingGeometry, crownMesh, treeGroup, frame, viewOf } from '../docs/scene.js';
import { buildBlock, comparePlans, exactMinimax, exactSingle, biggestAddition, compassName, exposure, sampleBlock, spacingFor, streetFrame } from '../docs/block-model.js';
import { polygonShade, fits, insideOutline } from '../docs/engine.js';
import { species } from '../docs/species.js';

const phoenix = JSON.parse(readFileSync(new URL('../docs/blocks/phoenix-adams.json', import.meta.url)));
const oak = species[1];

test('a concave building casts from its actual footprint, including overhangs', () => {
  const outline = [[0, 0], [8, 0], [8, 2], [2, 2], [2, 8], [0, 8]];
  const b = { outline, height: 9, base: 3 };
  assert.equal(polygonShade(5, 5, [0, 0, 1], b), false);
  assert.equal(polygonShade(1, 5, [0, 0, 1], b), true);
  assert.equal(polygonShade(-4, 5, [1, 0, 1], b), true);
  assert.equal(polygonShade(-9, 5, [1, 0, 1], b), false);
  assert.equal(polygonShade(-1, 5, [1, 0, 0.1], b), false);
});

test('Phoenix scoring rays agree with the real block and crown meshes at chest height', () => {
  const material = new Three.MeshBasicMaterial({ side: Three.DoubleSide });
  const buildingMeshes = phoenix.buildings.map(b => new Three.Mesh(buildingGeometry(b), material));
  const { candidates, cells } = sampleBlock(phoenix);
  const trees = [candidates[3], candidates.at(-5)];
  const treeMeshes = trees.map(p => crownMesh(p, oak, material));
  const caster = new Three.Raycaster();
  for (const mesh of [...buildingMeshes, ...treeMeshes]) mesh.updateMatrixWorld();
  for (const hour of [9.25, 12.25, 14.75, 17.25]) {
    const u = ray(90, sun(phoenix.latitude, phoenix.day, hour));
    const direction = new Three.Vector3(u[0], u[2], u[1]);
    for (const p of cells) {
      caster.set(new Three.Vector3(p.x, EYE, p.y), direction);
      const message = `at ${hour}, (${p.x}, ${p.y})`;
      assert.equal(phoenix.buildings.some(b => polygonShade(p.x, p.y, u, b)),
        caster.intersectObjects(buildingMeshes, false).length > 0, `building ${message}`);
      assert.equal(trees.some(tree => treeShade(p.x, p.y, tree, u, oak.crown, oak.treeHeight)),
        caster.intersectObjects(treeMeshes, false).length > 0, `crown ${message}`);
    }
  }
});

test('Phoenix exposure and score use the same samples, while plans respect blocked spots and spacing', () => {
  const options = { crown: oak.crown, treeHeight: oak.treeHeight, spacing: spacingFor(oak), blocked: [4, 111] };
  const model = buildBlock(phoenix, options);
  const plans = comparePlans(model);
  const chosen = plans.chosen.map(id => model.candidates.find(c => c.id === id));
  assert.equal(chosen.length, model.options.trees);
  assert.ok(chosen.every((c, i) => !options.blocked.includes(c.id) && fits(c, chosen.slice(0, i), options.spacing)));
  const minutes = exposure(model, chosen);
  const exposureGain = minutes.reduce((sum, current, index) => {
    const cell = model.cells[index];
    return sum + (model.minutes[index] - current) * cell.width / model.lengths[cell.side] / 2;
  }, 0) / ((model.options.to - model.options.from) * 60);
  near(exposureGain, value(model, chosen), 1e-9);
  assert.ok(plans.best + 1e-9 >= Math.max(plans.both, plans.one));
});

test('each drawn tree stays close to its scored sphere, and only that sphere casts a shadow', () => {
  for (const kind of species) {
    const tree = { id: 7, x: 3, y: -4 };
    const group = treeGroup(tree, kind);
    group.updateMatrixWorld(true);
    const sphere = crownMesh(tree, kind), centre = sphere.position, radius = kind.crown / 2;
    let far = 0;
    const reach = [-Infinity, -Infinity, -Infinity, -Infinity, -Infinity, -Infinity];
    group.getObjectByName('foliage').traverse(part => {
      if (!part.isMesh) return;
      assert.equal(part.castShadow, false);
      const corners = part.geometry.getAttribute('position');
      const copies = part.isInstancedMesh ? part.count : 1, place = new Three.Matrix4();
      for (let n = 0; n < copies * corners.count; n++) {
        const v = new Three.Vector3().fromBufferAttribute(corners, n % corners.count);
        if (part.isInstancedMesh) { part.getMatrixAt(Math.floor(n / corners.count), place); v.applyMatrix4(place); }
        v.applyMatrix4(part.matrixWorld).sub(centre);
        far = Math.max(far, v.length() / radius);
        v.toArray().forEach((n, axis) => {
          reach[axis] = Math.max(reach[axis], n / radius);
          reach[axis + 3] = Math.max(reach[axis + 3], -n / radius);
        });
      }
    });
    assert.ok(far <= 1.001, `${kind.id} leaves reach ${far} radii`);
    // reach is [+x, +up, +z, -x, -up, -z]. The underside is left open so the trunk shows: at least 0.6 there.
    assert.ok(reach.every((n, i) => n >= (i === 4 ? 0.6 : 0.8)), `${kind.id} leaves fill the sphere: ${reach}`);
    const casters = [];
    group.traverse(part => { if (part.castShadow) casters.push(part); });
    assert.equal(casters.length, 1);
    near(casters[0].position.distanceTo(centre), 0, 1e-9);
    near(casters[0].scale.x, radius, 1e-9);
  }
});

test('open canopies stand clear of walkers and no tree spot lies under one', () => {
  const canopies = phoenix.buildings.filter(b => b.roof);
  assert.ok(canopies.length > 0);
  assert.ok(canopies.every(b => b.base > EYE && b.height > b.base));
  for (const spot of sampleBlock(phoenix).candidates)
    for (const [dx, dy] of [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]])     // trunk at least 0.6 m clear
      assert.ok(!canopies.some(b => insideOutline(spot.x + dx, spot.y + dy, b.outline)), spot.label);
  assert.equal(sampleBlock(phoenix).candidates.filter(c => c.side === 0).length, sampleBlock({ ...phoenix, buildings: [] }).candidates.filter(c => c.side === 0).length);
  // Straight down, a canopy shades; well clear of it sideways, a low ray passes underneath.
  const roof = { outline: [[0, 0], [10, 0], [10, 4], [0, 4]], height: 4, base: 3.7 };
  assert.equal(polygonShade(5, 2, [0, 0, 1], roof), true);
  assert.equal(polygonShade(5, 2, [0, Math.cos(0.2), Math.sin(0.2)], roof), false);
});

test('the camera frames the block inside the uncovered part of the screen', () => {
  const area = { left: 20, right: 385, top: 150, bottom: 140 };
  const street = viewOf(phoenix);
  const view = frame(1440, 900, area, street, street.angle, 0.95, 1);
  const unit = (view.right - view.left) / 1440;
  near((view.top - view.bottom) / 900, unit, 1e-12);
  near(-view.left / unit, 20 + (1440 - 405) / 2, 1e-9);    // the block centre lands mid free area
  near(view.top / unit, 150 + (900 - 290) / 2, 1e-9);
});

const index = JSON.parse(readFileSync(new URL('../docs/blocks/index.json', import.meta.url)));
for (const { id } of index) {
  const block = JSON.parse(readFileSync(new URL(`../docs/blocks/${id}.json`, import.meta.url)));
  test(`${id}: pits sit by the kerb, rays match the meshes, and plans obey the rules`, () => {
    const street = streetFrame(block), layout = sampleBlock(block);
    assert.notEqual(street.sides[0], street.sides[1]);
    for (const spot of layout.candidates) {
      const fromCentre = Math.abs(spot.x * -street.dy + spot.y * street.dx);
      near(fromCentre, block.roadWidth / 2 + 0.75, 0.45);
    }
    const material = new Three.MeshBasicMaterial({ side: Three.DoubleSide });
    // Only buildings within reach of the sidewalks at this hour are meshed, to keep the check quick.
    const caster = new Three.Raycaster();
    const meshes = block.buildings.map(b => new Three.Mesh(buildingGeometry(b), material));
    for (const mesh of meshes) mesh.updateMatrixWorld();
    for (const hour of [9.25, 12.25, 17.25]) {
      const u = ray(90, sun(block.latitude, block.day, hour)), direction = new Three.Vector3(u[0], u[2], u[1]);
      layout.cells.filter((_, i) => i % 3 === 0).forEach(p => {
        caster.set(new Three.Vector3(p.x, EYE, p.y), direction);
        assert.equal(block.buildings.some(b => polygonShade(p.x, p.y, u, b)),
          caster.intersectObjects(meshes, false).length > 0, `${hour} (${p.x}, ${p.y})`);
      });
    }
    const model = buildBlock(block, { crown: oak.crown, treeHeight: oak.treeHeight, spacing: spacingFor(oak) });
    const plans = comparePlans(model);
    const chosen = plans.chosen.map(n => model.candidates.find(c => c.id === n));
    assert.ok(chosen.every((c, i) => fits(c, chosen.slice(0, i), model.options.spacing)));
    assert.ok(plans.best + 1e-9 >= Math.max(plans.both, plans.one, plans.search));
    assert.equal(plans.substituted !== null, plans.search + 1e-12 < Math.max(plans.both, plans.one));
    assert.equal(biggestAddition(model, chosen, chosen), null);
    const top = biggestAddition(model, [], chosen);
    assert.ok(chosen.some(c => c.id === top.id) && top.sunMinutes > 0 && top.hour > 9 && top.hour < 18);
  });
}

test('sides are named by compass direction', () => {
  assert.equal(compassName(0, -1), 'north');
  assert.equal(compassName(1, 1), 'southeast');
  assert.equal(compassName(-1, 0), 'west');
  assert.deepEqual(streetFrame(phoenix).sides, ['north', 'south']);
});

test('the results table in the README matches the evaluation file', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const { realBlocks } = JSON.parse(readFileSync(new URL('../eval/results.json', import.meta.url)));
  const percent = n => `${(n * 100).toFixed(1)}%`;
  assert.equal(realBlocks.length, index.length);
  for (const b of realBlocks) {
    const row = `| ${b.city.split(',')[0]}, ${b.street} | ${percent(b.before)} | ${percent(b.search)} | ${percent(b.one)} | ${percent(b.both)} | ${b.substituted ? 'simple rule' : b.ties.length ? 'tie' : 'search'} |`;
    assert.ok(readme.includes(row), row);
  }
});

test('exactSingle and exactMinimax agree with exhaustive enumeration and support scaled canopies', () => {
  const tucson = JSON.parse(readFileSync(new URL('../docs/blocks/tucson-stone.json', import.meta.url)));
  const m = buildBlock(tucson, { trees: 6, crown: oak.crown, treeHeight: oak.treeHeight, spacing: spacingFor(oak), day: 253, from: 15.0, to: 15.5, footA: 1 });
  const ex = exactSingle(m);
  assert.equal(ex.complete, true);
  near(ex.best, value(m, exact(m)), 1e-12);
  const young = buildBlock(tucson, { trees: 6, crown: oak.crown * 0.45, treeHeight: oak.treeHeight * 0.45, spacing: spacingFor(oak), day: 253, from: 15.0, to: 15.5, footA: 1 });
  assert.ok(exactSingle(young).best < ex.best);
  const bins = [14.0, 14.5, 15.0].map(h => buildBlock(tucson, { trees: 6, crown: oak.crown, treeHeight: oak.treeHeight, spacing: spacingFor(oak), day: 253, from: h, to: h + 0.5, footA: 1 }));
  const targets = bins.map(b => exactSingle(b).best);
  const seedIds = comparePlans(bins[1]).chosen;
  const seedShade = bins.map(b => value(b, seedIds.map(id => b.candidates.find(c => c.id === id))));
  const seedLoss = Math.max(...targets.map((g, i) => g - seedShade[i]));
  const mm = exactMinimax(bins, buildBlock(tucson, { trees: 6, crown: oak.crown, treeHeight: oak.treeHeight, spacing: spacingFor(oak) }), targets, { ids: seedIds, shade: seedShade, loss: seedLoss, worst: 0, day: 0 });
  assert.equal(mm.complete, true);
  assert.ok(mm.best.loss <= seedLoss + 1e-12);
});
