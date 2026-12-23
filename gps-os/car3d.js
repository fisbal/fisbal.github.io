/* GPS OS 3D vehicles: real, detailed car models drawn live on the map with three.js (MIT).
   Models (see README credits):
   - models/ferrari.glb: Ferrari 458 Italia by vicent091036 (Sketchfab), as shipped in the three.js examples.
   - models/concept.glb: Car Concept, Khronos glTF Sample Assets, by Eric Chadwick, CC BY 4.0 (from a CC0 model by Unity Fan).
   - models/gclass.glb: "Mercedes-Benz G-Class Free Download" by slowpoly (Sketchfab), CC BY 4.0.
   - models/jeep.glb: "JEEP COMPASS 2021" by fazt.3ds (Sketchfab), CC BY 4.0.
   - models/walker.glb: "X Bot" animated person (walk / run / idle) from mixamo.com, as shipped in the three.js examples.
     Shown when walking or taking transit, repainted glossy white with blue joints, animated by your real speed.
   Exposes window.Car3D once loaded and fires a 'car3d-ready' event. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const KINDS = {
  sport:   { label: 'Sport',    model: 'ferrari', paint: 0xb3000f },
  black:   { label: 'Black',    model: 'ferrari', paint: 0x07080a },
  pearl:   { label: 'Pearl',    model: 'ferrari', paint: 0xf2f2ee },
  blue:    { label: 'Blue',     model: 'ferrari', paint: 0x0a3d9e },
  taxi:    { label: 'Taxi',     model: 'ferrari', paint: 0xffb300, taxi: true },
  police:  { label: 'Police',   model: 'ferrari', paint: 0x0b1220, police: true },
  concept: { label: 'Concept',  model: 'concept' },
  gclass:  { label: 'G-Class',  model: 'gclass' },
  jeep:    { label: 'Jeep',     model: 'jeep', paint: 0xf4f4f2 },
  jeepblk: { label: 'Jeep Black', model: 'jeep', paint: 0x0a0b0d },
  jeepred: { label: 'Jeep Red', model: 'jeep', paint: 0x8e0a12 },
  holo:    { label: 'Hologram', model: 'ferrari', holo: true },
  walker:  { label: 'Walker',   model: 'walker', person: true }
};
const BASE = new URL('.', import.meta.url).href;
const v3 = () => new THREE.Vector3();

/* ---------- loading ---------- */
const draco = new DRACOLoader().setDecoderPath(BASE + 'three/addons/draco/');
const loader = new GLTFLoader().setDRACOLoader(draco);
const cache = {};
function loadModel(name) {
  if (!cache[name]) cache[name] = loader.loadAsync(BASE + `models/${name}.glb`).then(g => name === 'walker' ? person(g) : normalise(g.scene, name));
  return cache[name];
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
  const REAL = { gclass: 4.87, jeep: 4.4 };
  if (REAL[name]) { const f = REAL[name] / size.z; root.scale.multiplyScalar(f); root.position.multiplyScalar(f); size.multiplyScalar(f); }
  wrap.userData = { length: size.z, width: size.x, height: size.y, model: name };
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
const emissive = (c, i = 4) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i });

function dress(base, kind) {
  if (base.userData.person) return base; // animated, used as is (skinned meshes are not cloned)
  const k = KINDS[kind], car = base.clone(true), { length: L, width: W, height: H } = base.userData;
  car.userData = { ...base.userData };
  if (base.userData.model === 'ferrari') {
    const body = new THREE.MeshPhysicalMaterial({ color: k.paint ?? 0xb3000f, metalness: 0.9, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03 });
    const details = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.45 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0d1218, metalness: 0.3, roughness: 0, transparent: true, opacity: 0.6, clearcoat: 1 });
    const set = (n, m) => { const o = car.getObjectByName(n); if (o) o.material = m; };
    set('body', body); set('glass', glass);
    for (const n of ['rim_fl', 'rim_fr', 'rim_rr', 'rim_rl', 'trim']) set(n, details);
  }
  if (base.userData.model === 'jeep') {
    const body = new THREE.MeshPhysicalMaterial({ color: k.paint ?? 0xf4f4f2, metalness: 0.6, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 });
    car.traverse(o => { if (o.isMesh && o.material && o.material.name === '00_-_BODY') o.material = body; });
  }
  // realistic contact shadow under the car
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.42, L * 1.15), new THREE.MeshBasicMaterial({ map: ao(), blending: THREE.MultiplyBlending, toneMapped: false, transparent: true, premultipliedAlpha: true, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.01; sh.renderOrder = 2; car.add(sh);
  // light glow
  const lightY = H * 0.5;
  for (const s of [-1, 1]) {
    car.add(glow(0xdcecff, 0.42, s * (W / 2 - 0.3), lightY, L / 2 + 0.05));
    car.add(glow(0xff2a2a, 0.4, s * (W / 2 - 0.3), lightY + 0.05, -L / 2 + 0.05));
  }
  const roofY = H * 0.86, roofZ = -0.75; // on the rear deck, behind the seats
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
    const skin = new THREE.MeshBasicMaterial({ color: 0x0b5fa8, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    const line = new THREE.LineBasicMaterial({ color: 0x5fd8ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const o of meshes) {
      o.material = skin;
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 28), line); o.add(e);
    }
    car.traverse(o => { if (o.isSprite) o.visible = false; });
  }
  return car;
}

/* ---------- map layer ---------- */
function create(map) {
  const st = { kind: 'sport', lng: null, lat: null, hdg: 0, shown: { lng: null, lat: null, hdg: 0 }, visible: false, speed: 0, t: 0 };
  let renderer, scene, camera, car, envRT, want = 0;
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
    render(gl, args) { try { draw(args); } catch (e) { if (!st.err) console.error('car3d', e); st.err = e; } }
  };
  function draw(args) {
    if (!renderer || !car || st.lng == null || !st.visible) return;
    const s = st.shown;
    if (s.lng == null) Object.assign(s, { lng: st.lng, lat: st.lat, hdg: st.hdg });
    s.lng += (st.lng - s.lng) * 0.18; s.lat += (st.lat - s.lat) * 0.18;
    const dh = ((st.hdg - s.hdg + 540) % 360) - 180; s.hdg = (s.hdg + dh * 0.18 + 360) % 360;
    let alt = 0; try { alt = map.queryTerrainElevation([s.lng, s.lat]) || 0; } catch {}
    // sit on the raised 3D road slab, or on a bridge deck when driving over one (eased, so ramps look smooth)
    const D = window.gpsCarDeck ? window.gpsCarDeck(s.lng, s.lat, s.hdg) : null, deck = D ? D.h : 0;
    s.lift = s.lift == null ? deck : s.lift + (deck - s.lift) * 0.12;
    alt += (window.gpsRoadLift || 0) + s.lift;
    const mpp = 78271.517 * Math.cos(s.lat * Math.PI / 180) / Math.pow(2, map.getZoom());
    // a readable size when zoomed out; in the low driving view the car sits close to the eye, so it needs less
    const px = map.getPitch() > 66 ? 72 : 84, scale = Math.max(1, (px * mpp) / car.userData.length);
    car.scale.set(-scale, scale, scale); // undo the mirror in getMatrixForModel so faces are not culled
    car.rotation.y = -s.hdg * Math.PI / 180 + Math.PI;
    const now = performance.now();
    const P = car.userData;
    if (P.person) {
      // idle when standing, walk, then run, blended by the real GPS speed; stride matches the speed
      const dt = Math.min(0.1, st.t ? (now - st.t) / 1000 : 0), v = st.speed || 0;
      const w = v < 0.4 ? [1, 0, 0] : v < 2.6 ? [0, 1, 0] : [0, 0, 1];
      ['idle', 'walk', 'run'].forEach((n, i) => { const a = P.act[n]; if (a) a.weight += (w[i] - a.weight) * Math.min(1, dt * 5); });
      P.mixer.timeScale = v < 0.4 ? 1 : v < 2.6 ? Math.max(0.7, Math.min(1.5, v / 1.4)) : Math.max(0.8, Math.min(1.6, v / 3.5));
      P.mixer.update(dt);
    }
    st.t = now;
    car.traverse(o => { if (o.userData.flash != null) o.visible = (Math.floor(now / 350) % 2) === o.userData.flash; });
    const full = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(new THREE.Matrix4().fromArray(map.transform.getMatrixForModel([s.lng, s.lat], alt)));
    // Recover the real eye position so reflections and shading see the car from the map's camera.
    const eye = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(full.clone().invert());
    if (Math.abs(eye.w) > 1e-12) camera.position.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w); else camera.position.set(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.projectionMatrix = full.multiply(camera.matrixWorld);
    renderer.resetState();
    renderer.clearDepth(); // your vehicle always stays visible, even beside tall buildings
    renderer.render(scene, camera);
    // the car is drawn larger than life, so it stood taller than the bridges: near a bridge it passes under, forget its
    // height, and the bridge (drawn after it) covers it
    if (D && D.under && s.lift < 0.3) renderer.clearDepth();
    // Ask for another frame only while the vehicle is still moving on screen. Redrawing the whole map all the time,
    // even parked, kept the phone's graphics chip at full load: hot, then slow.
    clearTimeout(st.wake);
    const left = Math.abs(st.lng - s.lng) + Math.abs(st.lat - s.lat), turn = Math.abs(((st.hdg - s.hdg + 540) % 360) - 180);
    if (left > 2e-7 || turn > 0.2 || Math.abs(deck - s.lift) > 0.01 || (P.person && st.speed >= 0.4)) map.triggerRepaint();
    else if (P.person) st.wake = setTimeout(() => map.triggerRepaint(), 80); // standing still: a calm idle move
    else if (st.flashing) st.wake = setTimeout(() => map.triggerRepaint(), 350 - (now % 350) + 5); // police lights
  }
  async function setKind(kind) {
    st.kind = KINDS[kind] ? kind : 'sport';
    const ticket = ++want;
    const base = await loadModel(KINDS[st.kind].model);
    if (ticket !== want) return;
    const next = dress(base, st.kind);
    if (scene) { if (car) scene.remove(car); scene.add(next); }
    car = next; st.car = car; st.flashing = false; car.traverse(o => { if (o.userData.flash != null) st.flashing = true; });
    map.triggerRepaint();
  }
  return {
    layer, st, setKind,
    setSpeed(v) { st.speed = v || 0; },
    setPose(lng, lat, hdg, exact) { // exact: already smooth (the driving camera), so no easing and no extra pictures
      if (st.visible && st.lng != null && Math.abs(lng - st.lng) + Math.abs(lat - st.lat) < 1e-7 && (hdg == null || Math.abs(((hdg - st.hdg + 540) % 360) - 180) < 0.05)) return; // same spot: no new picture
      st.lng = lng; st.lat = lat; if (hdg != null) st.hdg = hdg; st.visible = true; if (exact) Object.assign(st.shown, { lng: st.lng, lat: st.lat, hdg: st.hdg }); map.triggerRepaint(); },
    hide() { st.visible = false; map.triggerRepaint(); }
  };
}

/* Pictures of each vehicle for the picker (used once to make models/thumbs/*.png). */
async function thumbnails(size = 320) {
  const c = document.createElement('canvas'); c.width = size; c.height = Math.round(size * 0.75);
  const r = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.toneMapping = THREE.ACESFilmicToneMapping;
  const sc = new THREE.Scene(), pm = new THREE.PMREMGenerator(r);
  sc.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const out = {};
  for (const k of Object.keys(KINDS).filter(k => !KINDS[k].person)) {
    const v = dress(await loadModel(KINDS[k].model), k), L = v.userData.length;
    const cam = new THREE.PerspectiveCamera(28, 4 / 3, 0.1, 200);
    cam.position.set(L * 1.1, L * 0.62, L * 1.2); cam.lookAt(0, 0.45, 0);
    sc.add(v); r.setClearColor(0x060a16, k === 'holo' ? 1 : 0); r.clear(); r.render(sc, cam); out[k] = c.toDataURL('image/png'); sc.remove(v);
  }
  r.dispose();
  return out;
}

window.Car3D = { KINDS, create, thumbnails, THREE, loadModel };
window.dispatchEvent(new Event('car3d-ready'));
