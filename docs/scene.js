import * as T from './vendor/three.module.min.js';
import { crownShape, ray, sun, EYE } from './engine.js';

const sand = '#e3d5bb', asphalt = '#a19885';
const heat = [0x295c51, 0x80a586, 0xf2cd87, 0xc57846].map(n => new T.Color(n));
const statusColor = { open: 0xf8efd9, planted: 0x284f40, blocked: 0x994a31, search: 0x3c748a };
const treeColors = { 'willow-oak': 0x4d733d, 'red-maple': 0xa65938, 'lacebark-elm': 0x688942, crapemyrtle: 0xaa627f };
const fill = color => new T.MeshLambertMaterial({ color });
const sphere = new T.SphereGeometry(1, 40, 24);
const point = (x, y, height = 0) => new T.Vector3(x, height, y);

export function buildingGeometry(building) {
  const shape = new T.Shape(building.outline.map(([x, y]) => new T.Vector2(x, -y)));
  const base = building.base ?? 0;
  const geometry = new T.ExtrudeGeometry(shape, { depth: building.height - base, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, base, 0);
  return geometry;
}

export function crownMesh(tree, species, material) {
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

function strip(x, y, dx, dy, length, width, material, height) {
  const mesh = new T.Mesh(new T.PlaneGeometry(length, width), material);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.x = -Math.PI / 2;
  mesh.rotation.y = -Math.atan2(dy, dx);
  mesh.position.copy(point(x, y, height));
  return mesh;
}

function treeGroup(tree, species, highlight) {
  const group = new T.Group();
  const color = treeColors[species.id];
  const shape = crownShape(tree, species.crown, species.treeHeight);
  const crown = crownMesh(tree, species, fill(color));
  crown.castShadow = true;
  crown.receiveShadow = true;
  group.add(crown);
  const stemHeight = shape.height;
  const stem = new T.Mesh(new T.CylinderGeometry(0.13, 0.28, stemHeight, 8), fill(0x776045));
  stem.position.copy(point(tree.x, tree.y, stemHeight / 2));
  group.add(stem);
  const foliage = new T.MeshLambertMaterial({ color: new T.Color(color).multiplyScalar(1.23), flatShading: true });
  const detail = new T.IcosahedronGeometry(1, 1);
  for (const [x, y, z, size] of [[0.38, 0.44, 0.31, 0.39], [-0.5, 0.34, 0.09, 0.39], [0.04, 0.63, -0.28, 0.37]]) {
    const tuft = new T.Mesh(detail, foliage);
    tuft.position.set(tree.x + x * shape.radius, shape.height + y * shape.radius, tree.y + z * shape.radius);
    tuft.scale.setScalar(size * shape.radius);
    tuft.receiveShadow = true;
    group.add(tuft);
  }
  if (highlight) {
    const ring = new T.Mesh(new T.RingGeometry(1.8, 2.1, 24), new T.MeshBasicMaterial({ color: statusColor.search, side: T.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(point(tree.x, tree.y, 0.15));
    group.add(ring);
  }
  return group;
}

function addFacade(scene, building, material) {
  const ring = building.outline, base = building.base ?? 0;
  if (building.height - base < 7) return;
  const area = ring.reduce((sum, [x, y], i) => {
    const [a, b] = ring[(i + 1) % ring.length];
    return sum + x * b - a * y;
  }, 0);
  const sign = area >= 0 ? 1 : -1;
  const coords = [];
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i], [ex, ey] = ring[(i + 1) % ring.length];
    const width = Math.hypot(ex - x, ey - y);
    if (width < 8) continue;
    const dx = (ex - x) / width, dy = (ey - y) / width;
    const a = x + sign * dy * 0.04, b = y - sign * dx * 0.04;
    for (let level = base + 3.1; level < building.height - 1; level += building.height > 46 ? 5 : 3.7) {
      const u = [a + dx * 1.4, level, b + dy * 1.4];
      const v = [a + dx * (width - 1.4), level, b + dy * (width - 1.4)];
      const up = [u[0], level + 0.45, u[2]], vp = [v[0], level + 0.45, v[2]];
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

export function makeScene(host, block, layout, onSpot, reducedMotion) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl) return makeFallback(host, block, layout, onSpot);
  const renderer = new T.WebGLRenderer({ canvas, context: gl, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.setClearColor(sand);
  host.prepend(canvas);

  const scene = new T.Scene();
  const camera = new T.OrthographicCamera();
  const target = point(0, 0, 3);
  const sunLight = new T.DirectionalLight(0xffecd2, 1.9);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = sunLight.shadow.camera.bottom = -155;
  sunLight.shadow.camera.right = sunLight.shadow.camera.top = 155;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 690;
  sunLight.shadow.bias = -0.00015;
  sunLight.shadow.normalBias = 0.025;
  scene.add(sunLight, sunLight.target, new T.HemisphereLight(0xfff8e9, 0xa9aaa0, 1.6));
  const ground = strip(0, 0, 1, 0, 1800, 1800, fill(sand), 0);
  ground.receiveShadow = true;
  scene.add(ground);

  const roadMaterial = fill(asphalt);
  for (const { segments, width } of block.roads) for (const [[x, y], [ex, ey]] of segments) {
    const length = Math.hypot(ex - x, ey - y);
    if (!length) continue;
    const road = strip((x + ex) / 2, (y + ey) / 2, (ex - x) / length, (ey - y) / length, length + 0.45, width, roadMaterial, 0.035);
    road.receiveShadow = true;
    scene.add(road);
  }
  const roof = fill(0xece1cb), wall = fill(0xb8aa94);
  const buildingMeshes = [];
  const windowMaterial = fill(0x8d8b7f);
  windowMaterial.side = T.DoubleSide;
  const edges = new T.LineBasicMaterial({ color: 0x776e5d, transparent: true, opacity: 0.25 });
  for (const building of block.buildings) {
    const geometry = buildingGeometry(building);
    const mass = new T.Mesh(geometry, [roof, wall]);
    mass.castShadow = mass.receiveShadow = true;
    buildingMeshes.push(mass);
    scene.add(mass);
    addFacade(scene, building, windowMaterial);
    scene.add(new T.LineSegments(new T.EdgesGeometry(geometry, 25), edges));
  }
  const sidewalk = fill(0xefe7d6);
  const cells = layout.cells.map(p => {
    const path = strip(p.x, p.y, p.dx, p.dy, p.width + 0.1, 2.9, sidewalk, 0.08);
    path.receiveShadow = true;
    const band = strip(p.x, p.y, p.dx, p.dy, p.width + 0.04, 2.05, new T.MeshBasicMaterial(), EYE);
    scene.add(path, band);
    return band;
  });
  const markers = layout.candidates.map(p => {
    const marker = new T.Mesh(new T.CircleGeometry(1.21, 24),
      new T.MeshBasicMaterial({ color: statusColor.open, side: T.DoubleSide }));
    marker.rotation.x = -Math.PI / 2;
    marker.position.copy(point(p.x, p.y, 0.29));
    marker.userData.spot = p.id;
    const outline = new T.Mesh(new T.RingGeometry(1.21, 1.49, 24),
      new T.MeshBasicMaterial({ color: 0x394c3f, side: T.DoubleSide }));
    marker.add(outline);
    scene.add(marker);
    return marker;
  });
  const place = block.buildings.find(b => b.id === block.landmark);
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
  let idealAngle = 2.74, idealTilt = 1.23, idealZoom = 1;
  let angle = idealAngle, tilt = idealTilt, zoom = idealZoom, frame = 0, state;
  let rect = host.getBoundingClientRect(), gesture;
  const pointers = new Map();

  function draw() {
    frame = 0;
    const ease = reducedMotion ? 1 : 0.29;
    angle += (idealAngle - angle) * ease;
    tilt += (idealTilt - tilt) * ease;
    zoom += (idealZoom - zoom) * ease;
    const ratio = rect.width / rect.height;
    const view = Math.max(93, 142 / ratio) / zoom;
    Object.assign(camera, { left: -view * ratio / 2, right: view * ratio / 2, top: view / 2, bottom: -view / 2,
      near: 1, far: 850 });
    camera.position.set(250 * Math.sin(angle) * Math.cos(tilt), 250 * Math.sin(tilt), -250 * Math.cos(angle) * Math.cos(tilt));
    camera.lookAt(target);
    host.style.setProperty('--north', `${Math.atan2(Math.sin(angle), Math.cos(angle) * Math.sin(tilt)) * 180 / Math.PI}deg`);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    if (landmark) {
      const p = anchor.clone().project(camera);
      landmark.hidden = Math.abs(p.x) > 0.78 || Math.abs(p.y) > 0.84;
      landmark.style.left = `${(p.x + 1) * 50}%`;
      landmark.style.top = `${(1 - p.y) * 50}%`;
    }
    if (Math.abs(idealAngle - angle) + Math.abs(idealTilt - tilt) + Math.abs(idealZoom - zoom) > 0.002) redraw();
  }
  function redraw() { if (!frame) frame = requestAnimationFrame(draw); }
  new ResizeObserver(() => {
    rect = host.getBoundingClientRect();
    if (rect.width && rect.height) {
      renderer.setSize(rect.width, rect.height, false);
      redraw();
    }
  }).observe(host);

  function pick(event) {
    const x = (event.clientX - rect.left) / rect.width * 2 - 1;
    const y = 1 - (event.clientY - rect.top) / rect.height * 2;
    hit.setFromCamera(new T.Vector2(x, y), camera);
    const tree = hit.intersectObjects(trees.children, true)[0];
    const building = hit.intersectObjects(buildingMeshes, false)[0];
    if (tree && (!building || tree.distance < building.distance)) {
      onSpot(tree.object.parent.userData.spot);
      return;
    }
    const radius = event.pointerType === 'touch' ? 18 : 10;
    const ranked = markers.map(marker => {
      const position = marker.position.clone().project(camera);
      return { marker, position, gap: Math.hypot((x - position.x) * rect.width / 2, (y - position.y) * rect.height / 2) };
    }).filter(item => item.gap <= radius).sort((a, b) => a.gap - b.gap);
    for (const { marker, position } of ranked) {
      hit.setFromCamera(new T.Vector2(position.x, position.y), camera);
      const occlusion = hit.intersectObjects(buildingMeshes, false)[0];
      if (!occlusion || occlusion.distance > hit.ray.origin.distanceTo(marker.position)) {
        onSpot(marker.userData.spot);
        return;
      }
    }
  }
  function zoomBy(factor) {
    idealZoom = T.MathUtils.clamp(idealZoom * factor, 0.62, 2.3);
    redraw();
  }
  function distance() {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) gesture = { x: e.clientX, y: e.clientY, moved: false };
    if (pointers.size === 2) { gesture.pinch = distance(); gesture.moved = true; }
  });
  canvas.addEventListener('pointermove', e => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const gap = distance();
      if (gap > 0 && gesture.pinch > 0) zoomBy(gap / gesture.pinch);
      gesture.pinch = gap;
    } else if (gesture.moved || Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 5) {
      gesture.moved = true;
      idealAngle -= (e.clientX - previous.x) * 0.007;
      idealTilt = T.MathUtils.clamp(idealTilt + (e.clientY - previous.y) * 0.006, 0.5, 1.48);
      redraw();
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
  canvas.setAttribute('aria-label', '3D street map. Use arrow keys to orbit, plus and minus to zoom. Use the planting spot menu to select a spot.');
  canvas.addEventListener('keydown', e => {
    if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key === 'ArrowLeft') idealAngle -= 0.18;
    else if (e.key === 'ArrowRight') idealAngle += 0.18;
    else if (e.key === 'ArrowUp') idealTilt = Math.min(1.48, idealTilt + 0.12);
    else if (e.key === 'ArrowDown') idealTilt = Math.max(0.5, idealTilt - 0.12);
    else return;
    e.preventDefault();
    redraw();
  });

  function setTime(hour) {
    const direction = ray(90, sun(block.latitude, block.day, hour));
    sunLight.position.copy(point(direction[0] * 320, direction[1] * 320, direction[2] * 320));
    redraw();
  }
  return {
    kind: '3d',
    setTime,
    zoomBy,
    resetView() { idealAngle = 2.74; idealTilt = 1.23; idealZoom = 1; redraw(); },
    update(next) {
      state = next;
      for (const marker of markers) marker.material.color.set(statusColor[state.status(marker.userData.spot)]);
      for (const child of [...trees.children]) {
        trees.remove(child);
        child.traverse(obj => {
          if (!obj.isMesh) return;
          obj.material.dispose();
          if (obj.geometry !== sphere) obj.geometry.dispose();
        });
      }
      for (const spot of layout.candidates.filter(p => state.active.includes(p.id))) {
        const tree = treeGroup(spot, state.species, state.search);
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

function makeFallback(host, block, layout, onSpot) {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  canvas.setAttribute('aria-label', 'Flat street map. Use the planting spot menu to select a spot.');
  host.prepend(canvas);
  let hour = 14, state, rect, scale, zoom = 1;
  const coordinate = (x, y) => [rect.width / 2 + x * scale, rect.height / 2 + y * scale];
  function outline(points) {
    ctx.beginPath();
    points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...coordinate(x, y)));
  }
  function draw() {
    if (!rect || !state) return;
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    scale = Math.min(rect.width / 134, rect.height / 99) * zoom;
    ctx.fillStyle = sand;
    ctx.fillRect(0, 0, rect.width, rect.height);
    for (const { segments, width } of block.roads) for (const segment of segments) {
      outline(segment);
      ctx.lineWidth = width * scale;
      ctx.strokeStyle = asphalt;
      ctx.stroke();
    }
    const u = ray(90, sun(block.latitude, block.day, hour));
    ctx.fillStyle = 'rgba(65,57,46,.2)';
    for (const b of block.buildings) {
      const shift = (x, y, h) => [x - u[0] * (h - EYE) / u[2], y - u[1] * (h - EYE) / u[2]];
      outline(b.outline.map(([x, y]) => shift(x, y, b.height)));
      ctx.fill();
      b.outline.forEach(([x, y], index) => {
        const [a, c] = b.outline[(index + 1) % b.outline.length];
        outline([shift(x, y, b.base), shift(a, c, b.base), shift(a, c, b.height), shift(x, y, b.height)]);
        ctx.fill();
      });
    }
    for (const p of layout.candidates.filter(p => state.active.includes(p.id))) {
      const crown = crownShape(p, state.species.crown, state.species.treeHeight);
      const shift = (crown.height - EYE) / u[2];
      const [sx, sy] = coordinate(p.x - u[0] * shift, p.y - u[1] * shift);
      ctx.beginPath();
      ctx.ellipse(sx, sy, crown.radius * scale / u[2], crown.radius * scale, Math.atan2(u[1], u[0]), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const b of block.buildings) {
      outline(b.outline);
      ctx.closePath();
      ctx.fillStyle = '#ddd0b7';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#a49984';
      ctx.stroke();
    }
    layout.cells.forEach((p, i) => {
      outline([[p.x - p.dx * p.width / 2, p.y - p.dy * p.width / 2], [p.x + p.dx * p.width / 2, p.y + p.dy * p.width / 2]]);
      ctx.strokeStyle = state.overlay && state.minutes ? heatColor(state.minutes[i], state.maxMinutes).getStyle() : '#f4ead7';
      ctx.lineWidth = 2 * scale;
      ctx.stroke();
    });
    for (const p of layout.candidates) {
      const [x, y] = coordinate(p.x, p.y);
      ctx.beginPath();
      ctx.arc(x, y, (state.active.includes(p.id) ? state.species.crown / 2 : 1.35) * scale, 0, Math.PI * 2);
      ctx.fillStyle = new T.Color(statusColor[state.status(p.id)]).getStyle();
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#394c3f';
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
    if (ranked[0]?.distance < Math.max(12, scale * 2.5)) onSpot(ranked[0].p.id);
  });
  return {
    kind: '2d',
    update(next) { state = next; draw(); },
    setTime(next) { hour = next; draw(); },
    zoomBy(factor) { zoom = T.MathUtils.clamp(zoom * factor, 0.7, 2.3); draw(); },
    resetView() { zoom = 1; draw(); },
  };
}
