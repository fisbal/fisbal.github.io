/* GPS OS 3D vehicles: real, detailed car models drawn live on the map with three.js (MIT).
   Models (see README credits):
   - models/ferrari.glb: Ferrari 458 Italia by vicent091036 (Sketchfab), as shipped in the three.js examples.
   - models/concept.glb: Car Concept, Khronos glTF Sample Assets, by Eric Chadwick, CC BY 4.0 (from a CC0 model by Unity Fan).
   - models/gwagon.glb: "Mercedes Benz G-class W263" and models/porsche.glb: "Porsche 911 (930) Turbo 1975", both by Lexyc16,
     models/sedan.glb: "Mercedes E Class W212" by better_peter, models/electric.glb: "Tesla M3 model" by wintrez,
     models/mustang.glb: "'67 Mustang" by nickbroad, models/mini.glb: "British compact car" and models/suv.glb: "Generic SUV",
     both by DanielZhabotinsky, models/van.glb: "Suzuki Carry Minivan" by ProPolyModels (all Sketchfab, CC BY 4.0, made like the next ones).
   - models/jeep.glb: "JEEP COMPASS 2021" by fazt.3ds (Sketchfab), CC BY 4.0.
   - models/pickup.glb: "The all new Isuzu D'Max 2021 Model." by mynameisjohn, models/citybus.glb: "Bus" by Mentailst,
     models/schoolbus.glb: "School Bus" by Macaroniii, models/boxtruck.glb: "Light Commercial Truck '07" by DanielZhabotinsky,
     models/bigtruck.glb: "Autotruck" by webuild, models/trailer.glb: "Truck Trailer" by cmitche1 (all Sketchfab, CC BY 4.0,
     simplified, repainted, brand names removed; made by factory/gps-vehicles/build.mjs, in metres and mirrored for the map).
   - models/walker.glb: "X Bot" animated person (walk / run / idle) from mixamo.com, as shipped in the three.js examples.
     Shown when walking or taking transit, repainted glossy white with blue joints, animated by your real speed.
   - models/train.glb: "Amtrak Cities Sprinter" by Mavis_Ow (Sketchfab), CC BY 4.0, repainted in GPS OS black and gold.
   - models/coach.glb: "Budd Amfleet 1" by scaxfphi876 (Sketchfab), CC BY 4.0, simplified and repainted, emblem removed.
   - models/railcar.glb, railcar-mid.glb: "RABe523" (Stadler FLIRT) by hotdoghans (Sketchfab), CC BY 4.0, simplified and repainted
     white and yellow; its bogies come from the coach above, its pantograph from the locomotive above.
   - models/plane.glb: the MartinB Air airliner of our own Sky Control 3D.
   Exposes window.Car3D once loaded and fires a 'car3d-ready' event. */
import * as THREE from './three/three.module.js'; // plain addresses, no import map: iOS before 16.4 has none
import { GLTFLoader } from './three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from './three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from './three/addons/environments/RoomEnvironment.js';

const KINDS = {
  // one entry per style; paint = its first colour, the person can choose another (setColour). flip = made in metres and mirrored for the map
  // px = size on screen (84 for a car): long vehicles are drawn longer, but not wider than their lane
  sport:    { label: 'Sport',    model: 'ferrari', paint: 0xb3000f },
  concept:  { label: 'Concept',  model: 'concept', paint: 0xb80006 },
  porsche:  { label: '911',      model: 'porsche', paint: 0xf2f2ee, px: 82, flip: true },
  mustang:  { label: 'Mustang',  model: 'mustang', paint: 0x0a2f8a, px: 86, flip: true },
  sedan:    { label: 'Sedan',    model: 'sedan', paint: 0xa9b0b8, px: 87, flip: true },
  electric: { label: 'Electric', model: 'electric', paint: 0xb3000f, px: 86, flip: true },
  mini:     { label: 'Mini',     model: 'mini', paint: 0x0f4a2c, px: 74, flip: true },
  gclass:   { label: 'G-Class',  model: 'gwagon', paint: 0x2a2e33, px: 86, flip: true },
  suv:      { label: 'SUV',      model: 'suv', paint: 0xc8641e, px: 83, flip: true },
  jeep:     { label: 'Jeep',     model: 'jeep', paint: 0xf4f4f2 },
  van:      { label: 'Van',      model: 'van', paint: 0xf2f3f4, px: 78, flip: true },
  pickup:   { label: 'Pickup',   model: 'pickup', paint: 0xf4f4f2, px: 98, flip: true },
  taxi:     { label: 'Taxi',     model: 'sedan', paint: 0xffb300, px: 87, flip: true, taxi: true },
  police:   { label: 'Police',   model: 'sedan', paint: 0x0b1220, px: 87, flip: true, police: true },
  bus:      { label: 'City bus', model: 'citybus', paint: 0x084e96, px: 165, flip: true },
  school:   { label: 'School bus', model: 'schoolbus', px: 158, flip: true }, // always yellow, as the law asks
  boxtruck: { label: 'Delivery', model: 'boxtruck', paint: 0xf2f3f4, px: 108, flip: true },
  bigtruck: { label: 'Big truck', model: 'bigtruck', paint: 0x9c0812, px: 112, flip: true, tow: 'trailer' }, // pulls a trailer that follows it in the turns
  holo:     { label: 'Hologram', model: 'ferrari', paint: 0x5fd8ff, holo: true },
  walker:  { label: 'Walker',   model: 'walker', person: true },
  train:   { label: 'Train',    model: 'railcar', ride: true }, // two driving cars and two cars between them, each on its own piece of track
  plane:   { label: 'Plane',    model: 'plane', ride: true }
};
/* The colours people chose: { style: number }. Without one, a style has its own paint. */
const mine = {}, paintOf = k => mine[k] ?? KINDS[k]?.paint;
const BASE = new URL('.', import.meta.url).href;
const v3 = () => new THREE.Vector3();

/* ---------- loading ---------- */
const draco = new DRACOLoader().setDecoderPath(BASE + 'three/addons/draco/');
const loader = new GLTFLoader().setDRACOLoader(draco);
const cache = {}, RIDE = { train: 1, coach: 1, railcar: 1, 'railcar-mid': 1, plane: 1 };
/* The three heaviest cars (150 000 to 360 000 triangles, most of the whole picture) have a light copy (32 000 to 80 000) for
   slower devices, made by factory/gps-vehicles/lite.mjs: the same car at the size it has on the map. */
const LITE = { ferrari: 1, jeep: 1, concept: 1 }, light = name => !!LITE[name] && (window.gpsPerf?.level || 0) > 1;
function loadModel(name, small = light(name)) {
  const file = small ? name + '-lite' : name;
  if (!cache[file]) cache[file] = loader.loadAsync(BASE + `models/${file}.glb`).catch(e => { if (!small) throw e; return loader.loadAsync(BASE + `models/${name}.glb`); }).then(g => name === 'walker' ? person(g) : RIDE[name] ? ride(g.scene, name) : normalise(g.scene, name));
  return cache[file];
}
let aoTex;
const ao = () => aoTex || (aoTex = new THREE.TextureLoader().load(BASE + 'models/ferrari_ao.png'));

/* Centre the car, wheels on the ground, nose pointing +z, sizes in metres. */
function normalise(root, name) {
  const wrap = new THREE.Group(); wrap.add(root); wrap.updateMatrixWorld(true);
  let size = new THREE.Box3().setFromObject(wrap).getSize(v3());
  if (size.x > size.z) { root.rotation.y = Math.PI / 2; wrap.updateMatrixWorld(true); }
  const zOf = n => { const o = root.getObjectByName(n); return o ? new THREE.Box3().setFromObject(o).getCenter(v3()).z : null; };
  const hz = zOf(name === 'ferrari' ? 'lights' : 'BodyWindshield'), tz = zOf(name === 'ferrari' ? 'lights_red' : 'BodyTaillightsPanels');
  if (hz != null && tz != null && hz < tz) { root.rotation.y += Math.PI; wrap.updateMatrixWorld(true); }
  const box = new THREE.Box3().setFromObject(wrap), c = box.getCenter(v3());
  size = box.getSize(v3());
  root.position.x -= c.x; root.position.z -= c.z; root.position.y -= box.min.y;
  if (name === 'concept') { const p = root.getObjectByName('License Plate'); if (p) p.visible = false; }
  // simpler glass: transmission needs an extra render pass we cannot do inside the map
  wrap.traverse(o => {
    if (!o.isMesh) return;
    const swap = m => (m && m.transmission > 0 ? new THREE.MeshPhysicalMaterial({ color: 0x1a222c, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.55, clearcoat: 1 }) : m);
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });
  const REAL = { jeep: 4.4 };
  if (REAL[name]) { const f = REAL[name] / size.z; root.scale.multiplyScalar(f); root.position.multiplyScalar(f); size.multiplyScalar(f); }
  wrap.userData = { length: size.z, width: size.x, height: size.y, model: name };
  return wrap;
}

/* The train, its coaches and the airliner: made in metres, nose to +z, standing on y = 0. Each gets a soft shadow. */
let softTex;
function ride(root, name) {
  const wrap = new THREE.Group(); wrap.add(root); wrap.updateMatrixWorld(true);
  const box = new THREE.Box3(); root.traverse(o => { if (o.isMesh && !/^joint/.test(o.name)) box.expandByObject(o); }); // the joint reaches into the next car
  const size = box.getSize(v3());
  if (!softTex) { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.shadowColor = '#000'; g.shadowBlur = 16; g.shadowOffsetX = 256; g.fillStyle = '#000'; g.fillRect(-238, 14, 92, 100); softTex = new THREE.CanvasTexture(c); }
  const shade = (w, l, z, y, a) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ map: softTex, color: 0x000000, transparent: true, opacity: a, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.position.set(0, y, z); m.renderOrder = -1; m.userData.a = a; shades.push(m); wrap.add(m); }, shades = [];
  if (name === 'plane') { shade(5.5, size.z * 1.05, 0, 0.02, 0.34); shade(size.x * 1.02, 6.5, -0.5, 0.02, 0.3); } else shade(size.x * 1.7, size.z * 1.03, 0, 0.03, 0.6);
  wrap.userData = { length: size.z, width: size.x, height: size.y, model: name, ride: name === 'railcar' ? 'train' : name, shades };
  return wrap;
}

/* An animated person: 1.8 m tall, facing +z, glossy white with blue joints (like a premium map's walking figure). */
function person(g) {
  const root = g.scene, wrap = new THREE.Group(); wrap.add(root);
  const size = new THREE.Box3().setFromObject(root).getSize(v3()), f = 1.8 / size.y;
  root.scale.multiplyScalar(f);
  const skin = new THREE.MeshPhysicalMaterial({ color: 0xf4f6fa, metalness: 0.1, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 });
  const joints = new THREE.MeshPhysicalMaterial({ color: 0x0a5cff, metalness: 0.35, roughness: 0.3, clearcoat: 1, emissive: 0x0a2a80, emissiveIntensity: 0.35 });
  root.traverse(o => { if (o.isMesh) { o.material = /joint/i.test(o.material?.name || '') ? joints : skin; o.frustumCulled = false; } });
  const sh = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.01; wrap.add(sh);
  const mixer = new THREE.AnimationMixer(root), act = {};
  for (const n of ['idle', 'walk', 'run']) { const c = g.animations.find(a => a.name.toLowerCase() === n); if (c) { act[n] = mixer.clipAction(c); act[n].play(); act[n].weight = n === 'idle' ? 1 : 0; } }
  // `length` drives the on-screen size: a person reads well a bit smaller than a car
  wrap.userData = { length: 1.15, width: 0.6, height: 1.8, model: 'walker', person: true, mixer, act };
  return wrap;
}

/* ---------- dressing a model as a given vehicle ---------- */
let glowTex;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return (glowTex = new THREE.CanvasTexture(c));
}
function glow(color, size, x, y, z) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.scale.set(size, size, size); s.position.set(x, y, z); return s;
}
/* Where each model's lamps are (metres, for one side): headlight, front signal, rear light, rear signal. */
const LAMPS = {
  ferrari: { head: [0.66, 0.62, 1.92], fsig: [0.92, 0.72, 1.6], tail: [0.66, 0.84, -2.14], rsig: [0.84, 0.84, -2.08] },
  concept: { head: [0.72, 0.82, 2.04], fsig: [0.86, 0.8, 1.9], tail: [0.55, 1.13, -2.02], rsig: [0.86, 1.13, -1.86] },
  sedan: { head: [0.76, 0.74, 2.16], fsig: [0.88, 0.74, 2.02], tail: [0.66, 0.86, -2.33], rsig: [0.8, 0.86, -2.2] },
  electric: { head: [0.68, 0.72, 2.0], fsig: [0.62, 0.46, 2.2], tail: [0.6, 0.92, -2.2], rsig: [0.72, 0.86, -2.12] },
  mustang: { head: [0.72, 0.6, 2.2], fsig: [0.79, 0.66, 2.16], tail: [0.4, 0.78, -2.32], rsig: [0.7, 0.78, -2.32] },
  porsche: { head: [0.62, 0.67, 1.84], fsig: [0.6, 0.37, 2.06], tail: [0.5, 0.5, -2.08], rsig: [0.66, 0.55, -1.94] },
  gwagon: { head: [0.66, 0.92, 2.28], fsig: [0.8, 1.16, 2.0], tail: [0.66, 0.72, -2.15], rsig: [0.82, 0.72, -2.13] },
  mini: { head: [0.55, 0.68, 1.63], fsig: [0.6, 0.47, 1.62], tail: [0.6, 0.62, -1.67], rsig: [0.6, 0.53, -1.67] },
  suv: { head: [0.6, 0.74, 2.02], fsig: [0.7, 0.72, 1.96], tail: [0.62, 0.86, -2.07], rsig: [0.68, 1.0, -2.0] },
  van: { head: [0.48, 0.94, 1.63], fsig: [0.48, 0.64, 1.67], tail: [0.66, 0.88, -1.57], rsig: [0.66, 1.03, -1.55] },
  jeep: { head: [0.7, 1.0, 2.05], fsig: [0.84, 0.92, 1.95], tail: [0.62, 1.12, -2.1], rsig: [0.82, 1.12, -2.0] },
  pickup: { head: [0.72, 1.05, 2.62], fsig: [0.78, 0.76, 2.52], tail: [0.84, 1.18, -2.66], rsig: [0.84, 0.95, -2.66] },
  citybus: { head: [0.87, 1.0, 6.02], fsig: [1.13, 1.0, 5.92], tail: [1.14, 0.92, -6.0], rsig: [1.14, 1.24, -6.0] },
  schoolbus: { head: [0.88, 1.0, 5.32], fsig: [1.02, 1.12, 5.1], tail: [0.98, 1.6, -5.5], rsig: [0.76, 1.6, -5.5] },
  boxtruck: { head: [0.85, 0.85, 3.36], fsig: [1.02, 0.86, 3.25], tail: [0.95, 0.66, -3.42], rsig: [0.72, 0.66, -3.42] },
  bigtruck: { head: [0.83, 1.2, 3.86], fsig: [1.02, 1.2, 3.8] },
  trailer: { tail: [1.05, 0.94, -5.52], rsig: [1.0, 1.33, -5.52] }
};
/* The big truck pulls its trailer by a pin on its back axles: where the pin is on the truck, and on the trailer how far
   it stands from the middle and from the axles (metres). */
const TOW = { pin: -2.5, own: 4.6, axle: 8.1 };
/* The light the car throws on the road, painted once: two low beams that widen, melt together and fade out ahead,
   and a soft red pool behind the car, and the amber flash of a turn signal beside it. One flat picture each: next to nothing to draw, so it stays on at every speed level. */
const BEAM = { w: 15, l: 25, y0: -0.6 }, POOL = { w: 4.2, l: 3.4 }, FLASH = 3.6;
function lightPicture(w, h, f) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), im = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const [R, G, B, v] = f((x + 0.5) / w, 1 - (y + 0.5) / h), k = Math.max(0, Math.min(1, v) ** 0.72 + Math.min(1, v * 40) * (Math.random() - 0.5) / 128); // a little noise: no visible steps in the fade
    im.data[i] = R * k; im.data[i + 1] = G * k; im.data[i + 2] = B * k; im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function roadLights() {
  const lay = (tex, w, l, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ map: tex, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    m.rotation.set(-Math.PI / 2, 0, Math.PI); m.position.set(0, 0.04, z); m.frustumCulled = false; return m;
  };
  const beam = lightPicture(128, 256, (u, v) => {
    const x = (u - 0.5) * BEAM.w, z = v * BEAM.l + BEAM.y0; if (z <= 0) return [0, 0, 0, 0];
    const spread = 0.36 + z * 0.14, far = 1 - v, one = s => Math.exp(-(((x - s * (0.68 + z * 0.035)) / spread) ** 2));
    const rise = Math.min(1, z / 1.6), fall = far * far * (0.4 + 0.6 / (1 + z * 0.16)), edge = Math.min(1, (0.5 - Math.abs(u - 0.5)) * 8);
    return [255, 238, 205, (one(-1) + one(1)) * 0.92 * rise * fall * edge];
  });
  const red = lightPicture(64, 64, (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2; return [255, 22, 14, d < 1 ? 0.36 * (1 - d) ** 1.8 : 0]; });
  const amber = lightPicture(64, 64, (u, v) => { const d = Math.hypot(u - 0.5, v - 0.5) * 2; return [255, 140, 0, d < 1 ? 0.85 * (1 - d) ** 1.5 : 0]; });
  // the circle around the car: a crisp line with a soft glow, lying on the road so the car stands on it
  const c = document.createElement('canvas'); c.width = c.height = 256; const q = c.getContext('2d');
  q.strokeStyle = '#fff'; for (const [w, a] of [[26, 0.07], [18, 0.1], [11, 0.16], [5, 1]]) { q.lineWidth = w; q.globalAlpha = a; q.beginPath(); q.arc(128, 128, 112, 0, 7); q.stroke(); }
  const line = new THREE.CanvasTexture(c); line.colorSpace = THREE.SRGBColorSpace; line.anisotropy = 4;
  const ring = lay(line, 1, 1, 0); ring.material = new THREE.MeshBasicMaterial({ map: line, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }); ring.renderOrder = -1;
  // the same circle, invisible: it only marks its place, so that street names written on the road go under the circle too
  const mark = lay(line, 1, 1, 0); mark.material = new THREE.MeshBasicMaterial({ map: line, alphaTest: 0.35, colorWrite: false, side: THREE.DoubleSide }); mark.visible = false;
  const g = new THREE.Group(); g.add(lay(beam, BEAM.w, BEAM.l, 0), lay(red, POOL.w, POOL.l, 0), lay(amber, FLASH, FLASH, 0), lay(amber, FLASH, FLASH, 0), ring, mark); return g; // headlights, red pool, signal front and rear, circle, its mark
}
const emissive = (c, i = 4) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i });

function dress(base, kind, tail, towed) {
  if (base.userData.ride) { // lamps only: white in front, red at the back of the last coach, brighter in the dark
    const car = base.clone(true), { length: L, width: W, model: m } = base.userData, two = [-1, 1]; car.userData = { ...base.userData };
    const lamp = (c, s, x, y, z, dark) => { const g = glow(c, s, x, y, z); if (dark) { g.userData.dark = 1; g.visible = false; } car.add(g); };
    if (m === 'train') for (const s of two) { lamp(0xfff3d6, 0.9, s * 0.95, 1.75, L / 2 + 0.05); lamp(0xfff3d6, 2.6, s * 0.95, 1.75, L / 2 + 0.1, true); }
    if (m === 'coach') for (const s of two) { const g = glow(0xff2a1a, 1.1, s * (W / 2 - 0.35), 1.5, -L / 2 - 0.05); g.userData.last = 1; car.add(g); }
    if (m === 'railcar') for (const s of two) { // discs fixed to the nose: white in front, red at the back
      const disc = (c, d, z, dark) => { const g = new THREE.Mesh(new THREE.PlaneGeometry(d, d), new THREE.MeshBasicMaterial({ map: glowTexture(), color: c, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })); g.position.set(s * 0.95, 1.6, z); if (dark) { g.userData.dark = 1; g.visible = false; } car.add(g); };
      if (tail) { disc(0xff1408, 0.7, L / 2 - 0.35); disc(0xff1408, 1.3, L / 2 - 0.3, true); } else { disc(0xfff6e0, 0.7, L / 2 - 0.35); disc(0xfff3d6, 2, L / 2 - 0.3, true); }
    }
    if (tail) for (const o of car.children) { o.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI)); } // the last car looks back
    if (m === 'plane') for (const [c, x] of [[0xff2a2a, 1], [0x2aff5a, -1]]) lamp(c, 2.4, x * W / 2 * 0.98, 2.9, -4.5, true);
    return car;
  }
  if (base.userData.person) return base; // animated, used as is (skinned meshes are not cloned)
  const k = KINDS[kind], paint = paintOf(kind), skin = [], car = base.clone(true), { length: L, width: W, height: H } = base.userData;
  car.userData = { ...base.userData, skin }; // skin = what takes the chosen colour
  if (base.userData.model === 'ferrari') {
    const body = new THREE.MeshPhysicalMaterial({ color: paint ?? 0xb3000f, metalness: 0.9, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03 });
    const details = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.45 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0d1218, metalness: 0.3, roughness: 0, transparent: true, opacity: 0.6, clearcoat: 1 });
    const set = (n, m) => { const o = car.getObjectByName(n); if (o) o.material = m; };
    set('body', body); set('glass', glass); if (!k.holo) skin.push(body);
    for (const n of ['rim_fl', 'rim_fr', 'rim_rr', 'rim_rl', 'trim']) set(n, details);
  }
  if (base.userData.model === 'jeep') {
    const body = new THREE.MeshPhysicalMaterial({ color: paint ?? 0xf4f4f2, metalness: 0.6, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 });
    car.traverse(o => { if (o.isMesh && o.material && o.material.name === '00_-_BODY') o.material = body; }); skin.push(body);
  }
  if (base.userData.model === 'concept') car.traverse(o => { if (o.isMesh && o.material?.name === 'Paint 1 Carmine') { o.material = skin[0] || o.material.clone(); if (!skin.length) { skin.push(o.material); o.material.color.set(paint); } } });
  if (k.flip && paint != null) {
    const body = map => { const m = new THREE.MeshPhysicalMaterial({ color: paint, map, metalness: 0.5, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide }); skin.push(m); return m; }, made = new Map();
    car.traverse(o => { if (o.isMesh && o.material?.name === 'paint') { const t = o.material.map || null; if (!made.has(t)) made.set(t, body(t)); o.material = made.get(t); } }); // the bus keeps its panel lines (a grey picture)
  }
  // realistic contact shadow under the car
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.42, L * 1.15), new THREE.MeshBasicMaterial({ map: ao(), blending: THREE.MultiplyBlending, toneMapped: false, transparent: true, premultipliedAlpha: true, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.01; sh.renderOrder = 2; car.add(sh);
  if (towed) { // the trailer turns around its pin
    const t = towed.clone(true), pin = new THREE.Group(), s2 = sh.clone(), Q = towed.userData;
    s2.geometry = new THREE.PlaneGeometry(Q.width * 1.42, Q.length * 1.1); t.add(s2); t.position.z = -TOW.own; pin.position.z = TOW.pin; pin.add(t); car.add(pin);
    car.userData.pin = pin; car.userData.box = t; car.userData.back = TOW.own + Q.length / 2; // from the pin to the rear doors
  }
  const rear = car.userData.box || car, bat = towed ? LAMPS.trailer : null; // who carries the rear lamps
  // lamps: small by day, brighter in the dark
  const at = { ...(LAMPS[base.userData.model] || LAMPS.ferrari), ...bat };
  for (const s of [-1, 1]) {
    car.add(glow(0xdcecff, 0.42, s * at.head[0], at.head[1], at.head[2]));
    rear.add(glow(0xff2a2a, 0.4, s * at.tail[0], at.tail[1], at.tail[2]));
  }
  const roofY = H * 0.985, roofZ = -0.25; // on the roof
  if (k.taxi) {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.17, 0.24), emissive(0xfff0b0, 1.4)); sign.position.set(0, roofY + 0.08, roofZ); car.add(sign);
    car.add(glow(0xffe58a, 1.1, 0, roofY + 0.12, roofZ));
  }
  if (k.police) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 0.24), new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.6, roughness: 0.3 }));
    bar.position.set(0, roofY + 0.05, roofZ); car.add(bar);
    for (const [x, c, f] of [[-0.3, 0xff1a1a, 0], [0.3, 0x1a55ff, 1]]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.1, 0.22), emissive(c, 5)); l.position.set(x, roofY + 0.12, roofZ); l.userData.flash = f; car.add(l);
      const g = glow(c, 1.8, x, roofY + 0.2, roofZ); g.userData.flash = f; car.add(g);
    }
  }
  if (k.holo) {
    const meshes = []; car.traverse(o => { if (o.isMesh && o !== sh && !o.isSprite) meshes.push(o); });
    const glassy = new THREE.MeshBasicMaterial({ color: new THREE.Color(paint).multiplyScalar(0.45), transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    const line = new THREE.LineBasicMaterial({ color: paint, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    skin.push(glassy, line);
    for (const o of meshes) {
      o.material = glassy;
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 28), line); o.add(e);
    }
    car.traverse(o => { if (o.isSprite) o.visible = false; });
  }
  const lit = (o, key, v, on = car) => { o.userData[key] = v; o.visible = false; on.add(o); };
  for (const s of [-1, 1]) {
    lit(glow(0xeaf3ff, 0.8, s * at.head[0], at.head[1], at.head[2] + 0.05), 'dark', 1);
    lit(glow(0xff1a14, 0.62, s * at.tail[0], at.tail[1], at.tail[2] - 0.05), 'dark', 1, rear);
    // turn signals, front and rear (the map mirrors the model: on screen +x is the car's right side): an amber lamp and its glow
    for (const [p, z, on] of [[at.fsig, 0.04, car], [at.rsig, -0.04, rear]]) {
      const lamp = glow(0xff9500, 0.7, s * p[0], p[1], p[2] + z); lamp.material.blending = THREE.NormalBlending; lamp.renderOrder = 3;
      lit(lamp, 'signal', s > 0 ? 'right' : 'left', on);
      const halo = glow(0xff8a00, 1.9, s * p[0], p[1], p[2] + z); halo.renderOrder = 4; halo.material.depthTest = false; lit(halo, 'signal', s > 0 ? 'right' : 'left', on);
    }
  }
  return car;
}

/* ---------- map layer ---------- */
function create(map) {
  const st = { kind: 'sport', lng: null, lat: null, hdg: 0, shown: { lng: null, lat: null, hdg: 0 }, visible: false, speed: 0, t: 0, dark: false, signal: '', signalAt: 0, movedAt: 0, lamps: [] };
  let renderer, scene, camera, car, envRT, want = 0, road = null, roadScene = null;
  const layer = {
    id: 'gpsos-car3d', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      camera = new THREE.Camera(); scene = new THREE.Scene();
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      const pm = new THREE.PMREMGenerator(renderer); envRT = pm.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envRT.texture; pm.dispose();
      renderer.resetState();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.4));
      const sun = new THREE.DirectionalLight(0xfff3e0, 2.4); sun.position.set(30, 60, 20); scene.add(sun);
      if (car) scene.add(car);
    },
    onRemove() { try { envRT?.dispose(); renderer?.dispose(); } catch {} renderer = null; },
    render(gl, args) {
      try { others(args); } catch (e) { if (!st.err2) console.error('trains', e); st.err2 = e; }
      try { draw(args); } catch (e) { if (!st.err) console.error('car3d', e); st.err = e; }
      if (far?.on) try { others(args, true); } catch {}
    }
  };
  /* Bridges are drawn after the car (so it can pass under them), and would cover the beam and the circle of a car driving ON one.
     There they are drawn by a small layer of its own, kept above the bridge layers. */
  const beamLayer = { id: 'gpsos-car-beam', type: 'custom', renderingMode: '3d', render() {
    if (st.ramp == null || !st.visible || !road || !renderer) return;
    const flat = v => { for (const m of road.children) m.material.depthTest = v; };
    flat(false); // the ramp is made of small steps that would cut these up: draw them over it, then the car over them
    try { renderer.resetState(); renderer.render(roadScene, camera); renderer.clearDepth(); renderer.render(scene, camera); } catch {}
    flat(true);
  } };
  function onTop(now) {
    if (now - (st.topAt || 0) < 700) return; st.topAt = now;
    setTimeout(() => { try {
      const id = beamLayer.id; if (!map.getLayer(id)) return map.addLayer(beamLayer);
      const ids = map.getLayersOrder(), me = ids.indexOf(id);
      if (ids.some((x, i) => i > me && /^(r3d-|route-top|flatb-)/.test(x))) map.moveLayer(id);
    } catch {} }, 0);
  }
  const BLINK = 420; // ms on, ms off: about 70 flashes a minute, like a real car
  /* The road ahead may climb a bridge ramp: the beam leans with it, and is not cut by it. null = level road ahead. */
  function slope(s, scale) {
    if (!window.gpsDeckAt) return null;
    const a = s.hdg * Math.PI / 180, k = 111320 * Math.cos(s.lat * Math.PI / 180); let top = s.lift > 0.05 ? 0 : null;
    for (const d of [6, 12, 20].map(x => x * scale)) { const h = window.gpsDeckAt(s.lng + Math.sin(a) * d / k, s.lat + Math.cos(a) * d / 110540, s.hdg); if (h > 0.05 || top != null) top = Math.max(top ?? -1, (h - s.lift) / d); }
    return top == null ? null : Math.max(-0.1, Math.min(0.1, top));
  }
  /* The train: a locomotive and its coaches, each turned and raised with its own piece of track (train.js). */
  const GAP = 0.9;
  function layTrain(s, scale) {
    const all = car.children, n = 1 + [3, 3, 2, 1][Math.min(3, window.gpsPerf?.level || 0)], cars = [...all.slice(0, n - 1), all[all.length - 1]]; let back = 0; // always a driving car at each end
    if (st.lit !== st.dark) { st.lit = st.dark; car.traverse(o => { if (o.material?.name === 'pane') { o.material.emissive.set(0xffd08a); o.material.emissiveIntensity = st.dark ? 0.55 : 0; } }); } // lights on inside at night
    const want = cars.map((c, i) => { const L = c.userData.length; const at = back + (i ? L / 2 : 0); back = at + L / 2 + GAP; return [at * scale, L * 0.36 * scale]; });
    const at = window.gpsTrain ? window.gpsTrain.pose(s.lng, s.lat, s.hdg, want) : want.map(([b]) => ({ pt: [s.lng, s.lat], hdg: s.hdg, h: 0, tilt: 0 }));
    const k = 111320 * Math.cos(s.lat * Math.PI / 180);
    for (const c of all) c.visible = false;
    cars.forEach((c, i) => { const q = at[i]; c.visible = true;
      c.scale.set(-scale, scale, scale); c.rotation.order = 'YXZ'; c.rotation.set(-q.tilt, -q.hdg * Math.PI / 180 + Math.PI, 0);
      c.position.set((q.pt[0] - s.lng) * k, q.h, -(q.pt[1] - s.lat) * 110540); });
    const now = performance.now(); // which cars are under a road bridge: asked 4 times a second
    if (window.gpsTrain?.hidden && !(now - st.lowAt < 250)) { st.lowAt = now; st.low = window.gpsTrain.hidden(s.lng, s.lat, s.hdg, want, at); }
    st.row = cars; return at[0];
  }
  /* The trailer of the big truck: its axles roll straight after the pin, like a real one, so it cuts the corner in a turn. */
  function pull(s, scale, P) {
    const k = 111320 * Math.cos(s.lat * Math.PI / 180), a = s.hdg * Math.PI / 180, pin = [s.lng + Math.sin(a) * TOW.pin * scale / k, s.lat + Math.cos(a) * TOW.pin * scale / 110540];
    let q = st.axle && Math.atan2((pin[0] - st.axle[0]) * k, (pin[1] - st.axle[1]) * 110540), off = q == null ? 0 : ((q - a) * 180 / Math.PI % 360 + 540) % 360 - 180;
    if (!st.axle || Math.hypot((pin[0] - st.axle[0]) * k, (pin[1] - st.axle[1]) * 110540) > 4 * TOW.axle * scale) off = 0; // just shown, or moved far away at once: straight behind
    off = Math.max(-70, Math.min(70, off)); q = a + off * Math.PI / 180;
    st.axle = [pin[0] - Math.sin(q) * TOW.axle * scale / k, pin[1] - Math.cos(q) * TOW.axle * scale / 110540];
    P.pin.rotation.y = q - a; return q - a;
  }
  /* Real trains passing by (trains.js): standing in the map like the houses, so houses hide them. Your own vehicle forgets all
     heights when it is drawn; theirs are written again after it (after = true), so the bridges, drawn last, cover only what is under them. */
  let far = null, farAsk = 0, blank = null;
  function look(cam, args, lng, lat, alt) { // the map's camera, for things placed in metres around this point
    const full = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(new THREE.Matrix4().fromArray(map.transform.getMatrixForModel([lng, lat], alt)));
    const eye = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(full.clone().invert()); // the real eye position, for the reflections
    if (Math.abs(eye.w) > 1e-12) cam.position.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w); else cam.position.set(0, 0, 0);
    cam.updateMatrixWorld(true); cam.projectionMatrix = full.multiply(cam.matrixWorld);
  }
  function others(args, after) {
    const list = window.gpsTrains?.near; if (!renderer || !list?.length) { if (far) far.on = false; return; }
    if (!far) { if (farAsk++) return; Promise.all([loadModel('train'), loadModel('coach')]).then(([a, b]) => {
      const g = new THREE.Group(); g.add(dress(a, 'train'), ...[1, 2, 3].map(() => dress(b, 'train'))); g.traverse(o => { if (o.userData.dark) o.visible = false; });
      const sc = new THREE.Scene(); sc.add(g, new THREE.HemisphereLight(0xffffff, 0x445566, 1.4)); const sun = new THREE.DirectionalLight(0xfff3e0, 2.4); sun.position.set(30, 60, 20); sc.add(sun);
      far = { cam: new THREE.Camera(), sc, g, depth: new THREE.MeshBasicMaterial({ colorWrite: false }) }; map.triggerRepaint(); }).catch(() => { setTimeout(() => { farAsk = 0; }, 30e3); }); return; }
    if (!after) far.on = false;
    const cars = far.g.children, n = window.gpsPerf?.level ? 3 : 4;
    for (const t of list) {
      const lat = t.pt[1], k = 111320 * Math.cos(lat * Math.PI / 180), mpp = 78271.517 * Math.cos(lat * Math.PI / 180) / Math.pow(2, map.getZoom()), scale = Math.min(2.2, Math.max(1, 30 * mpp / cars[0].userData.length));
      if (!after) { let back = 0; const p = t.place(cars.slice(0, n).map((c, i) => { const l = c.userData.length, a = back + (i ? l / 2 : 0); back = a + l / 2 + GAP; return [a * scale, l * 0.36 * scale]; })); if (!p) continue; t.set = p; let alt = 0; try { alt = map.queryTerrainElevation(p.pt) || 0; } catch {} t.alt = alt; }
      if (!t.set) continue; const p = t.set;
      cars.forEach((c, i) => { const q = p.at[i]; c.visible = i < n; if (!q) return; c.scale.set(-scale, p.low[i] ? 1 : scale, scale); c.rotation.order = 'YXZ'; c.rotation.set(-q.tilt, -q.hdg * Math.PI / 180 + Math.PI, 0); // under a bridge: never taller than real
        c.position.set((q.pt[0] - p.pt[0]) * k, q.h, -(q.pt[1] - p.pt[1]) * 110540); for (const o of c.children) if (o.userData.last) o.visible = i === n - 1; else if (o.userData.dark) o.visible = st.dark; });
      far.sc.environment = envRT.texture; far.sc.overrideMaterial = after ? far.depth : null; look(far.cam, args, p.pt[0], p.pt[1], t.alt); renderer.resetState(); renderer.render(far.sc, far.cam); far.on = true;
    }
  }
  function draw(args) {
    if (!renderer || !car || st.lng == null || !st.visible) return;
    const s = st.shown;
    if (s.lng == null) Object.assign(s, { lng: st.lng, lat: st.lat, hdg: st.hdg });
    s.lng += (st.lng - s.lng) * 0.18; s.lat += (st.lat - s.lat) * 0.18;
    const dh = ((st.hdg - s.hdg + 540) % 360) - 180; s.hdg = (s.hdg + dh * 0.18 + 360) % 360;
    let alt = 0; try { alt = map.queryTerrainElevation([s.lng, s.lat]) || 0; } catch {}
    // sit on the raised 3D road slab, or on a bridge deck when driving over one (eased, so ramps look smooth)
    const rides = car.userData.ride, D = window.gpsCarDeck && rides !== 'plane' ? window.gpsCarDeck(s.lng, s.lat, s.hdg) : null, deck = D && !rides ? D.h : 0;
    s.lift = s.lift == null ? deck : s.lift + (deck - s.lift) * 0.12;
    alt += (rides ? 0 : window.gpsRoadLift || 0) + s.lift;
    const mpp = 78271.517 * Math.cos(s.lat * Math.PI / 180) / Math.pow(2, map.getZoom());
    // a readable size when zoomed out; in the low driving view the car sits close to the eye, so it needs less
    const px = rides === 'plane' ? 140 : rides ? 60 : (KINDS[st.of]?.px || 84) * (map.getPitch() > 66 ? 72 / 84 : 1), scale = Math.max(1, (px * mpp) / car.userData.length);
    const P = car.userData, train = P.ride === 'train', head = train ? layTrain(s, scale) : null;
    if (!train) car.scale.set(-scale, scale, scale); // undo the mirror in getMatrixForModel so faces are not culled
    if (!train) car.rotation.y = -s.hdg * Math.PI / 180 + Math.PI;
    if (P.ride === 'plane') { // on the ground, or in the air with its nose up (takeoff.js): the shadow stays down there and fades
      const f = st.fly, e = f?.now ? 1 : 0.12; s.tip = (s.tip || 0) + ((f?.pitch || 0) - (s.tip || 0)) * e; const h = f?.h || 0;
      car.rotation.order = 'YXZ'; car.rotation.x = -s.tip * Math.PI / 180; car.position.y = h + Math.abs(s.tip) * 0.06 * scale;
      for (const o of P.shades || []) { o.position.y = 0.02 - h / scale; o.material.opacity = o.userData.a * Math.max(0, 1 - h / 60); o.visible = o.material.opacity > 0.01 && Math.abs(s.tip) < 6; }
    }
    const bend = P.pin ? pull(s, scale, P) : 0;
    const now = performance.now();
    if (P.person) {
      // idle when standing, walk, then run, blended by the real GPS speed; stride matches the speed
      const dt = Math.min(0.1, st.t ? (now - st.t) / 1000 : 0), v = st.speed || 0;
      const w = v < 0.4 ? [1, 0, 0] : v < 2.6 ? [0, 1, 0] : [0, 0, 1];
      ['idle', 'walk', 'run'].forEach((n, i) => { const a = P.act[n]; if (a) a.weight += (w[i] - a.weight) * Math.min(1, dt * 5); });
      P.mixer.timeScale = v < 0.4 ? 1 : v < 2.6 ? Math.max(0.7, Math.min(1.5, v / 1.4)) : Math.max(0.8, Math.min(1.6, v / 3.5));
      P.mixer.update(dt);
    }
    st.t = now;
    const on = Math.floor((now - st.signalAt) / BLINK) % 2 === 0;
    for (const o of st.lamps) { const u = o.userData;
      if (u.flash != null) o.visible = (Math.floor(now / 350) % 2) === u.flash;
      else if (u.dark) o.visible = st.dark;
      else o.visible = on && u.signal === st.signal; }
    const full = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(new THREE.Matrix4().fromArray(map.transform.getMatrixForModel([s.lng, s.lat], alt)));
    // Recover the real eye position so reflections and shading see the car from the map's camera.
    const eye = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(full.clone().invert());
    if (Math.abs(eye.w) > 1e-12) camera.position.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w); else camera.position.set(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.projectionMatrix = full.multiply(camera.matrixWorld);
    renderer.resetState();
    if (train) { // at night its lamps light the track ahead
      if (st.dark) { if (!road) { roadScene = new THREE.Scene(); road = roadLights(); roadScene.add(road); }
        road.scale.set(-scale, scale, scale); road.rotation.set(0, -head.hdg * Math.PI / 180 + Math.PI, 0); road.children.forEach((m, i) => { m.visible = !i; });
        const m = road.children[0]; m.position.set(0, head.h / scale + 0.1, P.length / 2 + BEAM.l / 2 + BEAM.y0); m.rotation.x = -Math.PI / 2; renderer.render(roadScene, camera); }
      st.ramp = null;
    } else if (!P.ride) { // these lie on the road, before the depth is cleared: buildings and trees hide them
      if (!road) { roadScene = new THREE.Scene(); road = roadLights(); roadScene.add(road); }
      road.scale.copy(car.scale); road.rotation.set(0, car.rotation.y, 0);
      const nose = P.length / 2, up = st.ramp = P.person || (D && D.under) ? null : slope(s, scale), lean = (s.lean = (s.lean || 0) + ((up || 0) - (s.lean || 0)) * 0.2);
      const [beam, red, front, rear, ring, mark] = road.children, dark = st.dark && !P.person, side = (st.signal === 'left' ? -1 : 1) * (P.width / 2 + 0.25), flash = !!st.signal && on && !P.person;
      // above the kerbs and medians, which stand up to 16 cm over the asphalt: any lower and they cut through the circle
      const high = Math.max(up == null ? 0.04 : 0.1, 0.3 / scale);
      const end = (x, z) => { if (!P.pin) return [x, z - nose]; const c = Math.cos(bend), n = Math.sin(bend), b = z - P.back; return [x * c + b * n, TOW.pin - x * n + b * c]; }; // a spot at the very back, also behind a trailer that is turned
      const put = (m, show, x, z) => { m.visible = show; m.position.set(x, high + lean * z, z); m.rotation.x = -Math.PI / 2 - lean; };
      put(beam, dark, 0, nose + BEAM.l / 2 + BEAM.y0); put(red, dark, ...end(0, -0.3));
      put(front, flash, side, nose - 0.5); put(rear, flash, ...end(side, 0.5)); put(ring, true, 0, 0); put(mark, false, 0, 0);
      const round = P.length * (P.person ? 0.9 : P.length > 9 ? 1.12 : 1.36); ring.scale.set(round, round, 1); // closer around a bus mark.scale.copy(ring.scale); ring.material.color.set(document.body.classList.contains('neon') ? 0xff7828 : 0x0a5cff);
      if (up == null) renderer.render(roadScene, camera); else onTop(now);
    } else st.ramp = null;
    renderer.clearDepth(); // your vehicle always stays visible, even beside tall buildings
    if (train && st.low?.includes(true)) { // all cars are drawn, then only the heights of those outside are kept: the bridge covers the others
      const some = v => { st.row.forEach((c, i) => { c.visible = !!st.low[i] === v; }); renderer.render(scene, camera); };
      some(true); some(false); renderer.clearDepth(); scene.overrideMaterial = blank ||= new THREE.MeshBasicMaterial({ colorWrite: false }); some(false); scene.overrideMaterial = null; for (const c of st.row) c.visible = true;
    } else renderer.render(scene, camera);
    if (!P.ride && st.ramp == null) { road.children.forEach((m, i) => { m.visible = i === 5; }); renderer.render(roadScene, camera); }
    // the car is drawn larger than life, so it stood taller than the bridges: near a bridge it passes under, forget its
    // height, and the bridge (drawn after it) covers it
    if (!train && D && D.under && s.lift < 0.3) renderer.clearDepth();
    // Ask for another frame only while the vehicle is still moving on screen. Redrawing the whole map all the time,
    // even parked, kept the phone's graphics chip at full load: hot, then slow.
    clearTimeout(st.wake);
    const left = Math.abs(st.lng - s.lng) + Math.abs(st.lat - s.lat), turn = Math.abs(((st.hdg - s.hdg + 540) % 360) - 180);
    if (P.ride === 'plane' && Math.abs((st.fly?.pitch || 0) - (s.tip || 0)) > 0.05) map.triggerRepaint();
    if (left > 2e-7 || turn > 0.2 || Math.abs(deck - s.lift) > 0.01 || (P.person && st.speed >= 0.4)) map.triggerRepaint();
    else if (P.person) st.wake = setTimeout(() => map.triggerRepaint(), 80); // standing still: a calm idle move
    // waiting at the light with the signal on: a few redraws a second, and none after two minutes without moving
    else if (st.signal && now - st.movedAt < 120e3) st.wake = setTimeout(() => map.triggerRepaint(), BLINK - ((now - st.signalAt) % BLINK) + 5);
    else if (st.flashing) st.wake = setTimeout(() => map.triggerRepaint(), 350 - (now % 350) + 5); // police lights
  }
  async function setKind(kind) {
    st.kind = KINDS[kind] ? kind : 'sport';
    const ticket = ++want, sort = k => KINDS[k].ride || KINDS[k].person ? k : 'car';
    if (car && st.of && sort(st.of) !== sort(st.kind)) { scene?.remove(car); car = null; st.car = null; } // a train is never shown as the car it was a moment ago
    const small = light(KINDS[st.kind].model), base = await loadModel(KINDS[st.kind].model, small);
    if (ticket !== want) return;
    const tow = KINDS[st.kind].tow ? await loadModel(KINDS[st.kind].tow) : null; if (ticket !== want) return;
    let next = dress(base, st.kind, false, tow); st.axle = null;
    if (st.kind === 'train') { // a driving car, two cars, and a driving car that looks back
      const mid = await loadModel('railcar-mid'); if (ticket !== want) return;
      const all = new THREE.Group(); all.userData = { ...next.userData }; all.add(next, dress(mid, 'train'), dress(mid, 'train'), dress(base, 'train', true)); next = all; st.lit = null;
    }
    if (scene) { if (car) scene.remove(car); scene.add(next); }
    car = next; st.car = car; st.of = st.kind; st.small = small; st.flashing = false; st.lamps = [];
    car.traverse(o => { const u = o.userData; if (u.flash != null) st.flashing = true; if (u.flash != null || u.dark || u.signal) st.lamps.push(o); });
    window.gpsCarRing?.(); map.triggerRepaint();
  }
  addEventListener('gps-perf', () => { if (car && st.of === st.kind && light(KINDS[st.kind].model) !== st.small) setKind(st.kind).catch(e => console.warn('car3d', e)); });
  return {
    layer, st, setKind,
    repaint(kind) { // a new colour for what is on screen, at once and without loading anything
      if (kind !== st.of || !car) return; const c = paintOf(kind), s = car.userData.skin || []; if (c == null) return;
      s.forEach((m, i) => { m.color.set(c); if (KINDS[kind].holo && !i) m.color.multiplyScalar(0.45); }); map.triggerRepaint();
    },
    setSpeed(v) { st.speed = v || 0; },
    setDark(v) { if (st.dark !== !!v) { st.dark = !!v; if (st.visible) map.triggerRepaint(); } }, // headlights
    setSignal(side) { if (st.signal === side) return; st.signal = side; st.signalAt = st.movedAt = performance.now(); if (st.visible) map.triggerRepaint(); }, // '', 'left' or 'right'
    setPose(lng, lat, hdg, exact) { // exact: already smooth (the driving camera), so no easing and no extra pictures
      if (st.visible && st.lng != null && Math.abs(lng - st.lng) + Math.abs(lat - st.lat) < 1e-7 && (hdg == null || Math.abs(((hdg - st.hdg + 540) % 360) - 180) < 0.05)) return; // same spot: no new picture
      st.movedAt = performance.now(); st.lng = lng; st.lat = lat; if (hdg != null) st.hdg = hdg; st.visible = true; if (exact) Object.assign(st.shown, { lng: st.lng, lat: st.lat, hdg: st.hdg }); map.triggerRepaint(); },
    hide() { st.visible = false; map.triggerRepaint(); }
  };
}

/* Pictures of each vehicle for the picker (used once to make models/thumbs/*.png). */
async function thumbnails(size = 320, only, paint) { // paint: all of them in this colour
  const c = document.createElement('canvas'); c.width = size; c.height = Math.round(size * 0.75);
  const r = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.toneMapping = THREE.ACESFilmicToneMapping;
  const sc = new THREE.Scene(), pm = new THREE.PMREMGenerator(r);
  sc.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const out = {};
  for (const k of Object.keys(KINDS).filter(k => !KINDS[k].person && !KINDS[k].ride && (!only || only.includes(k)))) {
    const was = mine[k]; if (paint != null) mine[k] = paint;
    const K = KINDS[k], v = dress(await loadModel(K.model, false), k, false, K.tow && await loadModel(K.tow)), L = v.userData.length; mine[k] = was;
    if (K.flip) v.scale.x = -1; // made mirrored for the map
    const cam = new THREE.PerspectiveCamera(28, 4 / 3, 0.1, 200);
    cam.position.set(L * 1.1, L * 0.62, L * 1.2); cam.lookAt(0, 0.45, 0);
    if (K.flip) { // long and tall ones: fill the picture exactly
      cam.updateMatrixWorld(true); v.updateMatrixWorld(true); const b = new THREE.Box2(), q = v3(); v.traverse(o => { const p = o.isMesh && o.geometry.attributes.position; if (p && !/Plane/.test(o.geometry.type)) for (let i = 0; i < p.count; i += 3) { q.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).project(cam); b.expandByPoint(q); } });
      const c = b.getCenter(new THREE.Vector2()), z = b.getSize(new THREE.Vector2()), f = Math.min(1.84 / z.x, 1.84 / z.y);
      cam.projectionMatrix.premultiply(new THREE.Matrix4().makeScale(f, f, 1).setPosition(-c.x * f, -c.y * f - (0.9 - z.y * f / 2) * 0.35, 0)); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    sc.add(v); r.setClearColor(0x060a16, k === 'holo' ? 1 : 0); r.clear(); r.render(sc, cam); out[k] = c.toDataURL('image/png'); sc.remove(v);
  }
  r.dispose();
  return out;
}

/* c = a number, or null for the style's own paint. */
function setColour(kind, c) { mine[kind] = c ?? undefined; }

window.Car3D = { KINDS, setColour, create, thumbnails, THREE, loadModel };
window.dispatchEvent(new Event('car3d-ready'));
