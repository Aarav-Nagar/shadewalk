import * as T from './vendor/three.module.min.js';
import { crownShape, insideOutline, ray, sun, EYE } from './engine.js';
import { streetFrame } from './block-model.js';

// Sunlit surfaces are warm, shade is blue-violet. Each entry is [in sun, in shade].
const palette = {
  lot: ['#ffcd55', '#6d6ac0'], road: ['#f39a4d', '#47459a'], walk: ['#fff0bb', '#8b89d8'],
  kerb: ['#fffaf0', '#b4b2ea'], paint: ['#ffffff', '#c3c1f0'], roof: ['#ffeeb8', '#9c99dc'],
  wall: ['#ffbd6b', '#55509f'], canopy: ['#fffbe8', '#8481c8'], trunk: ['#b8543a', '#4a2f73'],
  plot: ['#ffe39a', '#8f8bd2'],
};
const sky = '#eef3fb';
const heat = ['#27237a', '#7a4fc0', '#ef5f93', '#ffc233', '#e8540c'].map(n => new T.Color(n));
const leaves = {
  'willow-oak': ['#5c9e3b', '#23566b'], 'red-maple': ['#2f8a4e', '#1c4a6e'],
  'lacebark-elm': ['#8cae2c', '#2e5a6a'], crapemyrtle: ['#f2589c', '#7a3589'],
};
const sunTint = { value: new T.Color('#ffffff') };      // warmer or cooler through the day
const haze = { value: new T.Color(sky) };
const point = (x, y, height = 0) => new T.Vector3(x, height, y);

// A surface with two chosen colours, one for sun and one for shade, that fades with distance.
function surface(name, { wall = false, opacity = 1, colors = palette[name], fade = true } = {}) {
  const material = new T.MeshLambertMaterial({ color: colors[0], flatShading: true, transparent: opacity < 1,
    opacity, depthWrite: opacity === 1 });
  const shade = { value: new T.Color(colors[1]) };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { uShade: shade, uSun: sunTint, uHaze: haze });
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vPlace;\nvoid main() {')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `#include <shadowmask_pars_fragment>
uniform vec3 uShade; uniform vec3 uSun; uniform vec3 uHaze; varying vec3 vPlace;
void main() {`)
      .replace('#include <opaque_fragment>', `
float facing = dot(normal, directionalLights[0].direction);
float lit = smoothstep(-0.02, 0.08, facing) * getShadowMask();
vec3 tone = mix(uShade, diffuseColor.rgb * uSun * (0.8 + 0.2 * smoothstep(0.1, 0.75, facing)), lit);
${wall ? 'tone *= mix(0.74, 1.0, smoothstep(0.0, 4.5, vPlace.y));' : ''}
${fade ? 'tone = mix(tone, uHaze, smoothstep(58.0, 165.0, length(vPlace.xz)) * 0.88);' : ''}
gl_FragColor = vec4(tone, diffuseColor.a);`);
  };
  material.customProgramCacheKey = () => `surface-${wall}-${fade}`;
  return material;
}

export function buildingGeometry(building) {
  const shape = new T.Shape(building.outline.map(([x, y]) => new T.Vector2(x, -y)));
  const base = building.base ?? 0;
  const geometry = new T.ExtrudeGeometry(shape, { depth: building.height - base, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, base, 0);
  return geometry;
}

const sphere = new T.SphereGeometry(1, 48, 32);
const unseen = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: T.DoubleSide });

// The sphere that casts the scored shadow.
export function crownMesh(tree, species, material = unseen) {
  const shape = crownShape(tree, species.crown, species.treeHeight);
  const mesh = new T.Mesh(sphere, material);
  mesh.position.copy(point(shape.x, shape.y, shape.height));
  mesh.scale.setScalar(shape.radius);
  return mesh;
}

export function heatColor(minutes, maximum) {
  const step = T.MathUtils.clamp(minutes / maximum, 0, 1) * (heat.length - 1);
  return heat[Math.floor(step)].clone().lerp(heat[Math.ceil(step)], step % 1);
}

const clump = new T.IcosahedronGeometry(1, 1);
const limb = new T.CylinderGeometry(0.55, 1, 1, 7);
// form: number of clumps, clump size (share of crown radius) and size of the hidden core
const forms = {
  'willow-oak': { count: 46, size: 0.23, core: 0.58 },
  'red-maple': { count: 32, size: 0.29, core: 0.62 },
  'lacebark-elm': { count: 60, size: 0.18, core: 0.52 },
  crapemyrtle: { count: 34, size: 0.25, core: 0.48 },
};
const looks = new Map();
function look(id) {
  if (!looks.has(id)) {
    const [lit, shade] = leaves[id];
    const tint = amount => '#' + new T.Color(lit).offsetHSL(0, 0, amount).getHexString();
    looks.set(id, {
      leaf: [-0.05, 0, 0.07].map(a => surface('leaf', { colors: [tint(a), shade], fade: false })),
      green: surface('leaf', { colors: ['#6da53c', '#27546d'], fade: false }),
      trunk: surface('trunk', { fade: false }),
    });
  }
  return looks.get(id);
}

function branch(from, to, radius, material) {
  const mesh = new T.Mesh(limb, material), along = to.clone().sub(from);
  mesh.position.copy(from).addScaledVector(along, 0.5);
  mesh.scale.set(radius, along.length(), radius);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), along.normalize());
  return mesh;
}

// Visible leaves and trunk fill the scored sphere but cast nothing; an unseen sphere casts the shadow.
export function treeGroup(tree, species) {
  const group = new T.Group(), foliage = new T.Group(), wood = new T.Group();
  foliage.name = 'foliage';
  const { radius: r, height } = crownShape(tree, species.crown, species.treeHeight);
  const centre = point(tree.x, tree.y, height), form = forms[species.id], tones = look(species.id);
  let state = (tree.id ?? 0) * 7919 + 17;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  const add = (offset, size, material) => {
    const mesh = new T.Mesh(clump, material);
    mesh.position.copy(centre).add(offset);
    mesh.scale.setScalar(size);
    mesh.rotation.set(random() * 6, random() * 6, random() * 6);
    foliage.add(mesh);
  };
  add(new T.Vector3(0, r * 0.12, 0), r * form.core, tones.leaf[0]);
  const spin = random() * 6, fit = 0.95 + random() * 0.05;   // no two trees quite the same size
  for (let i = 0; i < form.count; i++) {                 // spiral over the sphere, so no side is bare
    const up = 1 - 2 * (i + 0.5) / form.count;
    if (up < -0.72) continue;                            // the underside stays open, so the trunk shows
    const around = i * 2.39996 + spin + random() * 0.5, flat = Math.sqrt(1 - up * up);
    const size = r * form.size * (0.65 + random() * 0.6);
    const out = (r - size - (i % 3 ? random() * r * 0.16 : 0)) * fit;
    const bloom = species.id === 'crapemyrtle' && i % 4 === 2;
    add(new T.Vector3(Math.cos(around) * flat * out, up * out, Math.sin(around) * flat * out), size * fit,
      bloom ? tones.green : tones.leaf[up > 0.35 ? 2 : up > -0.3 ? 1 : 0]);
  }
  const stems = species.id === 'crapemyrtle' ? 3 : 1;
  for (let i = 0; i < stems; i++) {
    const turn = i * Math.PI * 2 / stems + spin, lean = stems > 1 ? r * 0.3 : 0;
    const top = point(tree.x + Math.cos(turn) * lean, tree.y + Math.sin(turn) * lean, height - r * 0.3);
    wood.add(branch(point(tree.x + Math.cos(turn) * lean * 0.2, tree.y + Math.sin(turn) * lean * 0.2),
      top, (0.24 + species.crown * 0.03) / Math.sqrt(stems), tones.trunk));
    for (const side of [-1, 1]) wood.add(branch(point(tree.x, tree.y, (height - r) * 0.75),
      point(tree.x + Math.cos(turn + side) * r * 0.55, tree.y + Math.sin(turn + side) * r * 0.55, height - r * 0.25),
      0.11, tones.trunk));
  }
  const caster = crownMesh(tree, species);
  caster.name = 'caster';
  caster.castShadow = true;
  group.add(caster, foliage, wood);
  return group;
}

// The home view looks across the street from one side, turned a little. Buildings on that side are
// drawn as low footprints so they never hide the sidewalk.
const turn = 0.36, homeTilt = 0.95;
export function viewOf(block) {
  const { dx, dy, length, sides } = streetFrame(block);
  const beside = sign => block.buildings.filter(b => !b.roof && b.outline.every(([x, y]) => (x * -dy + y * dx) * sign > 4));
  const bulk = list => list.filter(b => b.outline.some(([x, y]) => Math.hypot(x, y) < 90))
    .reduce((sum, b) => sum + Math.min(b.height, 60), 0);
  const sign = bulk(beside(1)) <= bulk(beside(-1)) ? 1 : -1;     // cut the side with less to lose
  const toward = [-dy * sign, dx * sign];
  const camera = [toward[0] * Math.cos(turn) + dx * sign * Math.sin(turn), toward[1] * Math.cos(turn) + dy * sign * Math.sin(turn)];
  const across = block.sidewalks.reduce((sum, s) => sum + Math.abs(s.points[0][0] * -dy + s.points[0][1] * dx), 0) + 5;
  return { dx, dy, length, sides, sign, across, side: Math.atan2(toward[0], -toward[1]),
    angle: Math.atan2(camera[0], -camera[1]), heading: Math.atan2(dy, dx), cut: new Set(beside(sign).map(b => b.id)) };
}
const stub = 0.7;                                        // drawn height of a cut building, in metres

// Windows as thin painted bands, so the faces of a tall building read as floors.
function addWindows(scene, building, material) {
  const ring = building.outline, base = building.base ?? 0;
  if (building.roof || building.height - base < 7) return;
  const area = ring.reduce((sum, [x, y], i) => {
    const [a, b] = ring[(i + 1) % ring.length];
    return sum + x * b - a * y;
  }, 0);
  const sign = area >= 0 ? 1 : -1, coords = [];
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i], [ex, ey] = ring[(i + 1) % ring.length];
    const width = Math.hypot(ex - x, ey - y);
    if (width < 8) continue;
    const dx = (ex - x) / width, dy = (ey - y) / width;
    const a = x + sign * dy * 0.05, b = y - sign * dx * 0.05;
    for (let level = base + 3; level < building.height - 1.6; level += building.height > 46 ? 5 : 3.6) {
      const u = [a + dx * 1.4, level, b + dy * 1.4], v = [a + dx * (width - 1.4), level, b + dy * (width - 1.4)];
      const up = [u[0], level + 0.85, u[2]], vp = [v[0], level + 0.85, v[2]];
      coords.push(...u, ...v, ...up, ...v, ...vp, ...up);
    }
  }
  if (!coords.length) return;
  const bands = new T.BufferGeometry();
  bands.setAttribute('position', new T.Float32BufferAttribute(coords, 3));
  bands.computeVertexNormals();
  const mesh = new T.Mesh(bands, material);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

function flat(x, y, dx, dy, length, width, material, height) {
  const mesh = new T.Mesh(new T.PlaneGeometry(length, width), material);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.x = -Math.PI / 2;
  mesh.rotation.y = -Math.atan2(dy, dx);
  mesh.position.copy(point(x, y, height));
  mesh.receiveShadow = true;
  return mesh;
}

// Kerbs, carriageways, then paint. Kerbs sit under every road, so junctions join cleanly.
function addStreets(scene, block, street) {
  const kerb = surface('kerb'), road = surface('road'), paint = surface('paint');
  for (const { segments, width } of block.roads) for (const [[x, y], [ex, ey]] of segments) {
    const length = Math.hypot(ex - x, ey - y);
    if (!length) continue;
    const dx = (ex - x) / length, dy = (ey - y) / length, mx = (x + ex) / 2, my = (y + ey) / 2;
    scene.add(flat(mx, my, dx, dy, length + 1.1, width + 1.1, kerb, 0.02),
      flat(mx, my, dx, dy, length + 0.5, width, road, 0.04));
    if (width < 8) continue;
    for (let at = 3; at < length - 3; at += 7)          // dashed centre line
      scene.add(flat(x + dx * at, y + dy * at, dx, dy, 3, 0.3, paint, 0.06));
  }
  // Crosswalks at the two ends of the studied block, set just inside each sidewalk.
  const ends = block.sidewalks[0].points, { dx, dy } = street, half = block.roadWidth / 2 - 0.8;
  for (const [[x, y], inward] of [[ends[0], 1], [ends.at(-1), -1]]) {
    const along = x * dx + y * dy + inward * 1.6;
    for (let across = -half; across <= half; across += 1.4)
      scene.add(flat(dx * along - dy * across, dy * along + dx * across, dx, dy, 3, 0.65, paint, 0.08));
  }
}

function treePit(spot, heading) {
  const pit = new T.Group();
  const paint = color => new T.MeshBasicMaterial({ color });
  const part = (w, h, color, lift, turn = 0) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), paint(color));
    mesh.rotation.set(-Math.PI / 2, 0, turn);
    mesh.position.y = lift;
    pit.add(mesh);
    return mesh;
  };
  part(2.3, 2.3, '#1d1b52', 0);
  part(2, 2, '#ffffff', 0.01);
  const soil = part(1.6, 1.6, '#ffffff', 0.02);
  const plus = [part(1.05, 0.3, '#1d1b52', 0.03), part(0.3, 1.05, '#1d1b52', 0.03)];
  const cross = [part(2, 0.4, '#ffffff', 0.04, Math.PI / 4), part(2, 0.4, '#ffffff', 0.04, -Math.PI / 4)];
  pit.position.copy(point(spot.x, spot.y, EYE + 0.08));
  pit.rotation.y = -heading;
  pit.userData.spot = spot.id;
  pit.userData.paint = status => {
    soil.material.color.set({ open: '#fff0bb', planted: '#2f7d46', search: '#2f7d46', blocked: '#1d1b52' }[status]);
    for (const mark of plus) mark.visible = status === 'open';
    for (const mark of cross) mark.visible = status === 'blocked';
  };
  return pit;
}

// Camera: the block is framed inside the part of the canvas that no panel covers.
export function frame(width, height, insets, view, angle, tilt, zoom) {
  const free = { w: Math.max(120, width - insets.left - insets.right), h: Math.max(120, height - insets.top - insets.bottom) };
  const c = Math.abs(Math.cos(angle - view.side)), s = Math.abs(Math.sin(angle - view.side));
  const need = { w: (view.length + 5) * c + view.across * s + 6, h: ((view.length + 5) * s + view.across * c) * Math.sin(tilt) + 14 };
  const unit = Math.max(need.w / free.w, need.h / free.h) / zoom;     // metres per pixel
  const cx = insets.left + free.w / 2, cy = insets.top + free.h / 2;
  return { left: -cx * unit, right: (width - cx) * unit, top: cy * unit, bottom: -(height - cy) * unit, unit };
}
// On a phone the view starts close enough that neighbouring tree pits are 44 px apart.
function startZoom(width, height, insets, view) {
  if (width > 640) return 1;
  return Math.max(1, frame(width, height, insets, view, view.angle, homeTilt, 1).unit * 9.6);
}

export function makeScene(host, block, layout, onSpot, reducedMotion, insetsOf, onTouch, focus) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: true });
  const view = viewOf(block);
  if (!gl) return makeFallback(host, block, layout, onSpot, insetsOf, view);
  const renderer = new T.WebGLRenderer({ canvas, context: gl, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.setClearColor(sky);
  host.prepend(canvas);

  const scene = new T.Scene();
  const camera = new T.OrthographicCamera();
  const target = point(0, 0, 3);
  const reach = 1500;                                    // far enough to hold towers down the street
  const sunLight = new T.DirectionalLight(0xffffff, 1);
  sunLight.castShadow = true;
  const texels = Math.min(innerWidth, innerHeight) < 700 ? 2048 : 4096;
  sunLight.shadow.mapSize.set(texels, texels);
  sunLight.shadow.camera.left = sunLight.shadow.camera.bottom = -165;
  sunLight.shadow.camera.right = sunLight.shadow.camera.top = 165;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = reach * 2;
  sunLight.shadow.bias = -0.00005;
  sunLight.shadow.normalBias = 0.05;
  scene.add(sunLight, sunLight.target, flat(0, 0, 1, 0, 1800, 1800, surface('lot'), 0));
  addStreets(scene, block, view);

  const roof = surface('roof'), wall = surface('wall', { wall: true }), canopy = surface('canopy', { opacity: 0.2 });
  const windows = surface('window', { colors: ['#b9728c', '#3b3584'] });
  windows.side = T.DoubleSide;
  const canopyEdge = new T.LineBasicMaterial({ color: '#ffffff' });
  const parapet = new T.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 });
  const plot = surface('plot'), plotEdge = new T.LineBasicMaterial({ color: '#d9702f' });
  const solid = [];
  let flats = 0;
  const size = b => Math.abs(b.outline.reduce((s, [x, y], i) => {
    const [a, c] = b.outline[(i + 1) % b.outline.length];
    return s + x * c - a * y;
  }, 0));
  const nested = part => [...block.buildings.filter(b => view.cut.has(b.id)), ...whole].some(b => b.id !== part.id && size(b) > size(part) &&
    insideOutline(...part.outline.reduce(([x, y], [a, c]) => [x + a / part.outline.length, y + c / part.outline.length], [0, 0]), b.outline));
  // Near side: a building drawn from its parts gets one footprint, its own outline.
  const whole = (block.outlines ?? []).filter(b => b.outline.every(([x, y]) => (x * -view.dy + y * view.dx) * view.sign > 4));
  const footprint = (outline, lift) => {
    const low = buildingGeometry({ outline, height: stub + lift, base: 0 });
    scene.add(new T.Mesh(low, plot));
    scene.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(outline.map(([x, y]) => point(x, y, stub + 0.2))), plotEdge));
  };
  whole.forEach((b, i) => footprint(b.outline, 0.17 + (i % 20) * 0.003));
  for (const building of block.buildings) {
    const geometry = buildingGeometry(building);
    if (view.cut.has(building.id)) {                     // a low footprint; the full height still casts
      const caster = new T.Mesh(geometry, unseen);
      caster.castShadow = true;
      scene.add(caster);
      if (!nested(building)) footprint(building.outline, (flats++ % 40) * 0.004);   // none for parts inside another
      continue;
    }
    const mass = new T.Mesh(geometry, building.roof ? canopy : [roof, wall]);
    mass.castShadow = true;
    mass.receiveShadow = !building.roof;
    if (building.roof) scene.add(new T.LineSegments(new T.EdgesGeometry(geometry, 25), canopyEdge));
    else {
      solid.push(mass);
      scene.add(new T.LineSegments(new T.EdgesGeometry(geometry, 25), parapet));
    }
    scene.add(mass);
    addWindows(scene, building, windows);
  }
  // Sidewalks lie at chest height, the height the score checks, so their shadows are the scored shadows.
  const walk = surface('walk');
  const cells = layout.cells.map(p => {
    scene.add(flat(p.x, p.y, p.dx, p.dy, p.width + 0.06, 4.3, walk, EYE));
    // The stripe sits on the building side of the path, clear of the tree pits.
    const away = p.side ? 1.05 : -1.05;
    const band = flat(p.x - p.dy * away, p.y + p.dx * away, p.dx, p.dy, p.width + 0.04, 1.6, new T.MeshBasicMaterial(), EYE + 0.04);
    scene.add(band);
    return band;
  });
  const pits = layout.candidates.map(p => {
    const pit = treePit(p, view.heading);
    scene.add(pit);
    return pit;
  });
  const place = block.buildings.find(b => b.id === block.landmark && !view.cut.has(b.id));
  const landmark = place && document.createElement('span');
  let anchor;
  if (landmark) {
    const [x, y] = place.outline.reduce(([sx, sy], [px, py]) => [sx + px, sy + py], [0, 0])
      .map(n => n / place.outline.length);
    anchor = point(x, y, place.height + 0.1);
    landmark.className = 'landmark';
    landmark.textContent = place.name;
    host.append(landmark);
  }
  const trees = new T.Group();
  scene.add(trees);
  const hit = new T.Raycaster();
  let rect = host.getBoundingClientRect(), gesture;
  const half = view.length / 2;
  const home = () => {
    const z = startZoom(rect.width, rect.height, insetsOf(), view);
    return { zoom: z, pan: z > 1.2 ? T.MathUtils.clamp(focus(), -half, half) : 0 };
  };
  let idealAngle = view.angle, idealTilt = homeTilt, { zoom: idealZoom, pan: idealPan } = home();
  let angle = idealAngle, tilt = idealTilt, zoom = idealZoom, pan = idealPan, pending = 0, state, moved = false;
  const pointers = new Map();

  function draw() {
    pending = 0;
    const ease = reducedMotion ? 1 : 0.29;
    angle += (idealAngle - angle) * ease;
    tilt += (idealTilt - tilt) * ease;
    zoom += (idealZoom - zoom) * ease;
    pan += (idealPan - pan) * ease;
    const { unit, ...bounds } = frame(rect.width, rect.height, insetsOf(), view, angle, tilt, zoom);
    Object.assign(camera, bounds, { near: 1, far: 1200 });
    target.set(view.dx * pan, 3, view.dy * pan);
    camera.position.set(500 * Math.sin(angle) * Math.cos(tilt), 500 * Math.sin(tilt), -500 * Math.cos(angle) * Math.cos(tilt)).add(target);
    camera.lookAt(target);
    host.dataset.camera = JSON.stringify([Math.sin(angle) * Math.cos(tilt), -Math.cos(angle) * Math.cos(tilt), Math.sin(tilt)]);
    host.style.setProperty('--north', `${Math.atan2(Math.sin(angle), Math.cos(angle) * Math.sin(tilt)) * 180 / Math.PI}deg`);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    if (landmark) {
      const p = anchor.clone().project(camera);
      const x = (p.x + 1) * rect.width / 2, y = (1 - p.y) * rect.height / 2, edge = insetsOf();
      landmark.hidden = x < edge.left + 90 || x > rect.width - edge.right - 90 || y < edge.top + 20 || y > rect.height - edge.bottom - 20;
      landmark.style.left = `${x}px`;
      landmark.style.top = `${y}px`;
    }
    if (Math.abs(idealAngle - angle) + Math.abs(idealTilt - tilt) + Math.abs(idealZoom - zoom) + Math.abs(idealPan - pan) / 20 > 0.002) redraw();
  }
  function redraw() { if (!pending) pending = requestAnimationFrame(draw); }
  new ResizeObserver(() => {
    rect = host.getBoundingClientRect();
    if (rect.width && rect.height) {
      if (!moved) { const start = home(); idealZoom = zoom = start.zoom; idealPan = pan = start.pan; }
      renderer.setSize(rect.width, rect.height, false);
      draw();
    }
  }).observe(host);

  const screen = position => {
    const p = position.clone().project(camera);
    return [(p.x + 1) * rect.width / 2, (1 - p.y) * rect.height / 2];
  };
  // Where a spot, or a height above it, appears on screen. The browser test clicks these points.
  host.screenOf = (id, lift = 0) => {
    const at = pits.find(p => p.userData.spot === id).position.clone();
    at.y += lift;
    return screen(at);
  };
  host.screenAt = (x, y, height) => screen(point(x, y, height));

  function pick(event) {
    rect = host.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * 2 - 1;
    const y = 1 - (event.clientY - rect.top) / rect.height * 2;
    const radius = event.pointerType === 'touch' ? 22 : 14;
    const nearest = pits.map(pit => {
      const [sx, sy] = screen(pit.position);
      return { pit, gap: Math.hypot(event.clientX - rect.left - sx, event.clientY - rect.top - sy) };
    }).sort((a, b) => a.gap - b.gap)[0];
    hit.setFromCamera(new T.Vector2(x, y), camera);
    const tree = hit.intersectObjects(trees.children, true)[0];
    const building = hit.intersectObjects(solid, false)[0];
    if (tree && (!building || tree.distance < building.distance)) {
      let object = tree.object;
      while (object.userData.spot === undefined) object = object.parent;
      onSpot(object.userData.spot);
      return;
    }
    if (nearest.gap > radius) return;
    const p = nearest.pit.position.clone().project(camera);
    hit.setFromCamera(new T.Vector2(p.x, p.y), camera);
    const cover = hit.intersectObjects(solid, false)[0];
    if (!cover || cover.distance > hit.ray.origin.distanceTo(nearest.pit.position)) onSpot(nearest.pit.userData.spot);
  }
  function zoomBy(factor) {
    moved = true;
    idealZoom = T.MathUtils.clamp(idealZoom * factor, 0.62, 7);
    redraw();
  }
  function panBy(metres) {
    moved = true;
    idealPan = T.MathUtils.clamp(idealPan + metres, -half, half);
    redraw();
  }
  // Drag distance on screen, turned into metres along the street.
  function panPixels(dx, dy) {
    const a = screen(point(view.dx * pan, view.dy * pan, EYE)), b = screen(point(view.dx * (pan + 10), view.dy * (pan + 10), EYE));
    const ux = (b[0] - a[0]) / 10, uy = (b[1] - a[1]) / 10;
    panBy(-(dx * ux + dy * uy) / (ux * ux + uy * uy || 1));
    idealPan = T.MathUtils.clamp(idealPan, -half, half);
    pan = idealPan;
  }
  const middle = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  canvas.addEventListener('pointerdown', e => {
    onTouch();
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) gesture = { x: e.clientX, y: e.clientY, moved: false };
    if (pointers.size === 2) { gesture.last = middle(); gesture.moved = true; }
  });
  canvas.addEventListener('pointermove', e => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const now = middle();
      if (now.gap > 0 && gesture.last.gap > 0) zoomBy(now.gap / gesture.last.gap);
      panPixels(now.x - gesture.last.x, now.y - gesture.last.y);
      gesture.last = now;
    } else if (gesture.moved || Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 8) {
      gesture.moved = true;
      // A finger slides along the street (up and down scrolls the page). A mouse orbits, or slides with Shift.
      if (e.pointerType === 'touch' || e.shiftKey) panPixels(e.clientX - previous.x, e.clientY - previous.y);
      else {
        moved = true;
        idealAngle -= (e.clientX - previous.x) * 0.007;
        idealTilt = T.MathUtils.clamp(idealTilt + (e.clientY - previous.y) * 0.006, 0.55, 1.48);
        redraw();
      }
    }
  });
  canvas.addEventListener('pointerup', e => {
    if (!pointers.delete(e.pointerId)) return;
    if (!gesture.moved && pointers.size === 0) pick(e);
  });
  canvas.addEventListener('pointercancel', e => pointers.delete(e.pointerId));
  canvas.addEventListener('wheel', e => {
    if (!e.ctrlKey && document.activeElement !== canvas) return;
    e.preventDefault();
    zoomBy(Math.exp(-e.deltaY * 0.002));
  }, { passive: false });
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', '3D street map. Arrow keys orbit, Shift with arrow keys slides along the street, plus and minus zoom. The planting spot menu selects any spot.');
  canvas.addEventListener('keydown', e => {
    if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.shiftKey && e.key === 'ArrowLeft') panBy(-8 * view.sign);
    else if (e.shiftKey && e.key === 'ArrowRight') panBy(8 * view.sign);
    else if (e.key === 'ArrowLeft') idealAngle -= 0.18;
    else if (e.key === 'ArrowRight') idealAngle += 0.18;
    else if (e.key === 'ArrowUp') idealTilt = Math.min(1.48, idealTilt + 0.12);
    else if (e.key === 'ArrowDown') idealTilt = Math.max(0.55, idealTilt - 0.12);
    else return;
    moved = true;
    onTouch();
    e.preventDefault();
    redraw();
  });

  const low = new T.Color(), noon = new T.Color('#ffffff');
  function setTime(hour) {
    const position = sun(block.latitude, block.day, hour), direction = ray(90, position);
    sunLight.position.copy(point(direction[0] * reach, direction[1] * reach, direction[2] * reach));
    low.set(hour < 12 ? '#dce6ff' : '#ffb27a');          // cool mornings, warm evenings
    sunTint.value.copy(low).lerp(noon, T.MathUtils.smoothstep(position.elevation, 12, 65));
    redraw();
  }
  return {
    kind: '3d',
    setTime,
    zoomBy,
    redraw,
    resetView() {
      moved = false;
      idealAngle = view.angle;
      idealTilt = homeTilt;
      ({ zoom: idealZoom, pan: idealPan } = home());
      redraw();
    },
    show(spot) {                                         // slide a spot chosen from the menu into view
      const [x] = screen(point(spot.x, spot.y, EYE)), edge = insetsOf();
      if (x < edge.left + 20 || x > rect.width - edge.right - 20) {
        idealPan = T.MathUtils.clamp(spot.x * view.dx + spot.y * view.dy, -half, half);
        redraw();
      }
    },
    update(next) {
      state = next;
      for (const pit of pits) pit.userData.paint(state.status(pit.userData.spot));
      trees.clear();
      for (const spot of layout.candidates.filter(p => state.active.includes(p.id))) {
        const tree = treeGroup(spot, state.species);
        tree.userData.spot = spot.id;
        trees.add(tree);
      }
      cells.forEach((cell, i) => {
        cell.visible = state.overlay && Boolean(state.minutes);
        if (cell.visible) cell.material.color.copy(heatColor(state.minutes[i], state.maxMinutes));
      });
      redraw();
    },
  };
}

function makeFallback(host, block, layout, onSpot, insetsOf, view) {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Flat street map. Use the planting spot menu to select a spot.');
  host.prepend(canvas);
  let hour = 14, state, rect, scale, origin, zoom = 1;
  const toward = [Math.sin(view.side), -Math.cos(view.side)], right = [toward[1], -toward[0]];
  const flatly = (x, y) => [x * right[0] + y * right[1], x * toward[0] + y * toward[1]];
  const coordinate = (x, y) => flatly(x, y).map((n, i) => origin[i] + n * scale);
  host.style.setProperty('--north', `${Math.atan2(-right[1], toward[1]) * 180 / Math.PI}deg`);
  host.screenOf = id => { const p = layout.candidates.find(c => c.id === id); return coordinate(p.x, p.y); };
  function path(points) {
    ctx.beginPath();
    points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...coordinate(x, y)));
  }
  function draw() {
    if (!rect || !state) return;
    const dpr = Math.min(devicePixelRatio, 2), edge = insetsOf();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    const free = [rect.width - edge.left - edge.right, rect.height - edge.top - edge.bottom];
    scale = Math.min(free[0] / (view.length + 14), free[1] / (view.across + 28)) * zoom;
    origin = [edge.left + free[0] / 2, edge.top + free[1] / 2];
    ctx.fillStyle = palette.lot[0];
    ctx.fillRect(0, 0, rect.width, rect.height);
    for (const { segments, width } of block.roads) for (const segment of segments) {
      path(segment);
      ctx.lineWidth = width * scale;
      ctx.strokeStyle = palette.road[0];
      ctx.stroke();
    }
    const u = ray(90, sun(block.latitude, block.day, hour));
    const shadows = new Path2D();
    const addShadow = points => {
      const piece = new Path2D();
      const screen = points.map(([x, y]) => coordinate(x, y));
      const turn = screen.reduce((s, [x, y], i) => { const [a, b] = screen[(i + 1) % screen.length]; return s + x * b - a * y; }, 0);
      if (turn < 0) screen.reverse();                     // one winding, so overlaps fill once
      screen.forEach(([x, y], i) => piece[i ? 'lineTo' : 'moveTo'](x, y));
      piece.closePath();
      shadows.addPath(piece);
    };
    const shift = (x, y, h) => [x - u[0] * (h - EYE) / u[2], y - u[1] * (h - EYE) / u[2]];
    for (const b of block.buildings) {
      const base = Math.max(EYE, b.base);
      addShadow(b.outline.map(([x, y]) => shift(x, y, b.height)));
      b.outline.forEach(([x, y], index) => {
        const [a, c] = b.outline[(index + 1) % b.outline.length];
        addShadow([shift(x, y, base), shift(a, c, base), shift(a, c, b.height), shift(x, y, b.height)]);
      });
    }
    for (const p of layout.candidates.filter(p => state.active.includes(p.id))) {
      const crown = crownShape(p, state.species.crown, state.species.treeHeight);
      const at = shift(p.x, p.y, crown.height);
      const oval = new Path2D();
      oval.ellipse(...coordinate(...at), crown.radius * scale / u[2], crown.radius * scale, Math.atan2(...flatly(u[0], u[1]).reverse()), 0, Math.PI * 2);
      shadows.addPath(oval);
    }
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = palette.road[1];
    ctx.fill(shadows);
    ctx.globalAlpha = 1;
    for (const b of block.buildings) {
      path(b.outline);
      ctx.closePath();
      ctx.globalAlpha = b.roof ? 0.3 : 1;
      ctx.fillStyle = palette.roof[0];
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = palette.wall[0];
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    layout.cells.forEach((p, i) => {
      const away = p.side ? 1.7 : -1.7, x = p.x - p.dy * away, y = p.y + p.dx * away;    // clear of the pits
      path([[x - p.dx * p.width / 2, y - p.dy * p.width / 2], [x + p.dx * p.width / 2, y + p.dy * p.width / 2]]);
      ctx.strokeStyle = state.overlay && state.minutes ? heatColor(state.minutes[i], state.maxMinutes).getStyle() : palette.walk[0];
      ctx.lineWidth = 1.6 * scale;
      ctx.stroke();
    });
    for (const p of layout.candidates) {
      const [x, y] = coordinate(p.x, p.y), planted = state.active.includes(p.id), status = state.status(p.id);
      ctx.beginPath();
      if (planted) ctx.arc(x, y, state.species.crown / 2 * scale, 0, Math.PI * 2);
      else ctx.rect(x - 1.3 * scale, y - 1.3 * scale, 2.6 * scale, 2.6 * scale);
      ctx.fillStyle = planted ? leaves[state.species.id][0] : status === 'blocked' ? '#1d1b52' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = status === 'blocked' ? '#ffffff' : '#1d1b52';
      ctx.stroke();
    }
  }
  new ResizeObserver(() => { rect = host.getBoundingClientRect(); draw(); }).observe(host);
  canvas.addEventListener('click', e => {
    const bounds = canvas.getBoundingClientRect();
    const ranked = layout.candidates.map(p => {
      const [x, y] = coordinate(p.x, p.y);
      return { p, distance: Math.hypot(e.clientX - bounds.left - x, e.clientY - bounds.top - y) };
    }).sort((a, b) => a.distance - b.distance);
    if (ranked[0]?.distance < Math.max(14, scale * 2.5)) onSpot(ranked[0].p.id);
  });
  return {
    kind: '2d',
    update(next) { state = next; draw(); },
    setTime(next) { hour = next; draw(); },
    redraw: draw,
    show() {},
    zoomBy(factor) { zoom = T.MathUtils.clamp(zoom * factor, 0.7, 2.3); draw(); },
    resetView() { zoom = 1; draw(); },
  };
}
