/* GPS OS speed guard: measures how fast this device really draws the map and picks the picture quality that keeps
   it smooth. Five levels, from everything on (0) to the plainest picture (4). The MAP IS THE SAME on levels 0 to 3: the same
   real road shapes, kerbs, 3D houses, trees and grass, so two phones side by side show the same place the same way:
     0 best      everything, 30 pictures a second while driving
     1 balanced  a little less sharp, 30 pictures a second, no hills in 3D, no moving dashes
     2 light     less sharp again, no weather animation or relief shading, fewer trees
     3 fastest   the least sharp, trees only close by, 20 pictures a second
     4 plain     flat roads and flat buildings, no trees or grass: only for a device that cannot keep up with 3, or by choice
   From level 2 the heaviest 3D cars are light copies (car3d.js): the car alone was three quarters of the work.
   Automatic (the default) works in three steps:
     - the very first start guesses from the memory and graphics chip,
     - every start then times a few real pictures of the map (the "speed test") and corrects the guess,
     - while you drive or move the map, the real pictures per second are counted: too few for 8 seconds → one level
       lighter at once. Moves by hand are counted apart and add up, however short they are: they need more pictures
       to feel smooth than the calm camera of a trip. Going back up only happens at a later start, never in the middle of a trip. */
(() => {
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const LEVELS = [
  { ratio: 9, gap: 33, slow: 21, hand: 34, limit: 22 },
  { ratio: 1.5, gap: 33, slow: 19, hand: 24, limit: 30 },
  { ratio: 1.2, gap: 33, slow: 15, hand: 16, limit: 42 },
  { ratio: 1, gap: 50, slow: 9, hand: 9, limit: 90 },
  { ratio: 1, gap: 50, slow: 0, hand: 0, limit: Infinity }
]; // sharpness (screen pixels per point), ms between pictures, too slow below this fps (on a trip, by hand), longest picture in the speed test (ms)
const MANUAL = { best: 0, balanced: 1, light: 2, fast: 3, plain: 4 };
const WEEK = 7 * 864e5;

/* first start: a guess, corrected by the speed test a few seconds later */
function guess() {
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl'), x = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = gl ? String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {}
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 2;
  if (/Adreno \(TM\) [3-5]\d\d|Adreno \(TM\) 6[01]\d|Mali-(4|T|G3|G5[127])|PowerVR/i.test(gpu)) return 2;
  if (/iPhone OS (9|1[0-6])_/.test(navigator.userAgent)) return 2; // iPhone X and older (2-3 GB): Safari tells neither memory nor chip, and closes a page that takes too much
  return (navigator.deviceMemory || 8) <= 3 || (navigator.hardwareConcurrency || 8) <= 2 ? 2 : 0;
}
let mode = store.get('quality', 'auto'); if (mode !== 'auto' && !(mode in MANUAL)) mode = 'auto';
let mem = store.get('speed', null); // { level, ms, fps, floor, floorAt }: what was learned about this device
const auto = () => mem?.level ?? (mem = { level: guess() }).level;
let level = mode === 'auto' ? auto() : MANUAL[mode], map = null, S = null;
const keep = () => store.set('speed', mem);
const floor = () => (mem?.floor && Date.now() - mem.floorAt < WEEK ? mem.floor : 0); // too slow on the road lately: do not go above this

/* ---------- applying a level ---------- */
const paint0 = new Map(); // layer → its own opacity, to put back
function dress() { // map layers that depend on the level; called again whenever layers are added
  if (!map?.style?._loaded) return;
  for (const id of map.getLayersOrder()) {
    const l = map.getLayer(id); if (!l || l.type !== 'fill-extrusion') continue;
    const house = l.sourceLayer === 'building' || id === 'houses-3d';
    if (!house) continue;
    try {
      // see-through walls are drawn twice; solid ones once
      if (!paint0.has(id)) paint0.set(id, map.getPaintProperty(id, 'fill-extrusion-opacity') ?? 1);
      const want = level ? 1 : paint0.get(id);
      if (JSON.stringify(map.getPaintProperty(id, 'fill-extrusion-opacity') ?? 1) !== JSON.stringify(want)) map.setPaintProperty(id, 'fill-extrusion-opacity', want);
      const vis = S.buildings && level < 4 ? 'visible' : 'none';
      if ((map.getLayoutProperty(id, 'visibility') || 'visible') !== vis) map.setLayoutProperty(id, 'visibility', vis);
    } catch {}
  }
  // the map's own flat footprints normally stop where the 3D buildings begin
  try { const b = map.getLayer('building'); if (b?.type === 'fill') { const max = level > 3 ? 24 : 14; if (b.maxzoom !== max) { map.setLayerZoomRange('building', 13, max);
    if (level > 3) { map.setPaintProperty('building', 'fill-color', S.style === 'neon' ? '#1d2947' : '#cfc8bb'); map.setPaintProperty('building', 'fill-outline-color', S.style === 'neon' ? '#34436e' : '#a8a193'); } } } } catch {} // darker than the ground: readable without walls
  try { const vis = S.buildings && level > 3 ? 'visible' : 'none'; if (map.getLayer('houses-flat') && map.getLayoutProperty('houses-flat', 'visibility') !== vis) map.setLayoutProperty('houses-flat', 'visibility', vis); } catch {}
}
function apply() {
  document.documentElement.classList.toggle('lite', level > 0);
  if (!map) return;
  // on automatic, a very sharp screen (3 or more pixels per point) is drawn at 2: hard to tell apart, half the work and heat
  const want = Math.min(devicePixelRatio || 1, mode === 'auto' ? Math.min(2, LEVELS[level].ratio) : LEVELS[level].ratio);
  if (Math.abs(map.getPixelRatio() - want) > 0.01) map.setPixelRatio(want);
  dress(); dispatchEvent(new Event('gps-perf')); show();
}
function set(n) { n = Math.max(0, Math.min(4, n)); if (n === level) return; level = n; if (mode === 'auto') { mem.level = n; keep(); } wins.length = hand.length = 0; handSum = slowRun = 0; apply(); }

/* ---------- the speed test: a few real pictures of the map, timed until the graphics chip has finished them ---------- */
function time() {
  const gl = map.painter.context.gl, px = new Uint8Array(4), t = [];
  for (let i = 0; i < 7; i++) { const a = performance.now(); map.redraw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - a);
    if (i > 1 && t[i] > 250) break; } // very slow: no need to make the person wait for all seven
  return t.slice(1).sort((a, b) => a - b)[t.length > 4 ? 1 : 0]; // the first one only warms up; the best ones show what the chip can do
}
function test() {
  if (mode !== 'auto' || !map || document.hidden || S.nav || S.free || map.isMoving()) return false;
  try {
    let ms = time();
    if (ms > LEVELS[level].limit) while (level < 4 && ms > LEVELS[level].limit) { set(level + 1); ms = time(); }
    else while (level > floor() && ms < LEVELS[level - 1].limit * 0.6) { // clearly fast: try the next nicer picture
      set(level - 1); const up = time(); if (up > LEVELS[level].limit) { set(level + 1); break; } ms = up; }
    mem.ms = Math.round(ms); keep(); show(); return true;
  } catch (e) { console.warn('speed test', e); return true; }
}

/* ---------- on the road: pictures per second, counted only while the map is moving ---------- */
const wins = [], hand = []; let handSum = 0, view = ''; let last = 0, sum = 0, n = 0, slowRun = 0, lastDrop = 0;
function frame() {
  const now = performance.now(), dt = now - last; last = now;
  const trip = (S.nav || S.free) && S.follow && window.gpsSmooth?.();
  if (!trip) { // by hand: only pictures where the map really moved (a finger resting on the glass is not a slow phone)
    const c = map.getCenter(), v = [c.lng, c.lat, map.getZoom(), map.getBearing(), map.getPitch()].join(), same = v === view; view = v; sum = n = 0;
    if (same || !map.isMoving() || document.hidden || dt > 1500 || now < 15000) return;
    hand.push(dt); handSum += Math.min(dt, 400); if (handSum < 4000) return;
    const fps = 1000 / hand.sort((a, b) => a - b)[hand.length >> 1]; hand.length = handSum = 0; // the middle one: a single hitch does not count
    return judge(fps, LEVELS[level].hand, now);
  }
  const moving = map.isMoving() || ((S.nav || S.free) && S.follow && window.gpsSmooth?.() && (S.pos?.spd || 0) > 2);
  if (!moving || document.hidden || dt > 1500 || now < 15000) { if (!moving) sum = n = 0; return; } // a pause, or still starting
  sum += dt; n++;
  if (sum < 4000) return;
  const fps = n * 1000 / sum; sum = n = 0; judge(fps, LEVELS[level].slow, now);
}
function judge(fps, slow, now) {
  wins.push(fps); if (wins.length > 30) wins.shift();
  if (mode !== 'auto') return show();
  mem.fps = Math.round(fps);
  slowRun = fps < slow ? slowRun + 1 : 0;
  if (slowRun >= 2 && level < 4 && now - lastDrop > 12000) { lastDrop = now; mem.floor = level + 1; mem.floorAt = Date.now(); set(level + 1); }
  show();
}
/* A real limit on the redraws of a trip. The camera kept to 30 pictures a second, but fading labels and the car asked for
   more in between, so the map was drawn at every screen refresh (up to 120 a second): a hot phone and an empty battery.
   Now those wait for the next camera picture. A finger on the map gets every picture. */
let pass = 0, drawnAt = 0, later = 0;
function limit() {
  const real = map.triggerRepaint.bind(map);
  map.on('render', () => { drawnAt = performance.now(); });
  map.triggerRepaint = () => {
    const now = performance.now(), wait = drawnAt + LEVELS[level].gap + 12 - now;
    if (now < pass || wait <= 0 || !((S.nav || S.free) && S.follow && window.gpsSmooth?.()) || window.LOOK?.held) { clearTimeout(later); later = 0; return real(); }
    if (!later) later = setTimeout(() => { later = 0; real(); }, wait);
  };
}
function attach(m, s) {
  map = m; S = s; limit();
  map.on('render', frame);
  map.on('style.load', () => { paint0.clear(); setTimeout(dress, 0); });
  apply();
  let tries = 0; // when the first picture is complete and nobody is touching the map
  const go = () => setTimeout(() => { if (!test() && mode === 'auto' && tries++ < 5) map.once('idle', go); }, 1200);
  map.once('idle', go);
}

/* ---------- Layers → Speed and picture quality ---------- */
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
const NAMES = () => fr() ? ['Plus belle image', 'Équilibré', 'Léger', 'Le plus rapide', 'Carte simple (à plat)'] : ['Best picture', 'Balanced', 'Light', 'Fastest', 'Simple map (flat)'];
let sel = null, note = null, head = null;
function show() {
  if (!sel) return;
  const N = NAMES(), f = wins.length ? Math.round(wins.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, wins.length)) : mode === 'auto' ? mem?.fps : 0;
  head.textContent = fr() ? 'Vitesse et qualité d\u2019image' : 'Speed and picture quality';
  sel.setAttribute('aria-label', head.textContent);
  [...sel.options].forEach((o, i) => { o.textContent = i ? N[i - 1] : fr() ? 'Automatique' : 'Automatic'; }); sel.value = mode;
  const using = fr() ? `En cours : ${N[level]}.` : `Now using: ${N[level]}.`;
  const seen = f ? (fr() ? ` Mesuré en mouvement : ${f} images par seconde.` : ` Measured while moving: ${f} pictures per second.`) : '';
  note.textContent = (mode === 'auto' ? (fr() ? 'L\u2019appli mesure la vitesse de cet appareil et s\u2019ajuste. ' : 'The app measures this device\u2019s speed and adjusts itself. ') : '') + using + seen;
}
function panel() {
  const at = document.getElementById('vehGrid')?.previousElementSibling; if (!at) return;
  head = document.createElement('h3'); const row = document.createElement('label'); row.className = 'field'; row.style.display = 'block';
  sel = document.createElement('select'); sel.id = 'optQuality'; for (const v of ['auto', ...Object.keys(MANUAL)]) sel.append(new Option(v, v)); row.append(sel);
  note = document.createElement('p'); note.id = 'qualityNote'; note.className = 'muted small';
  at.before(head, row, note);
  sel.addEventListener('change', () => { mode = sel.value; store.set('quality', mode); wins.length = 0; slowRun = 0;
    if (mode === 'auto') { mem = { level: guess() }; keep(); level = mem.level; apply(); map?.once('idle', () => setTimeout(test, 600)); map?.triggerRepaint(); } // measure again from the start
    else { level = MANUAL[mode]; apply(); } });
  document.getElementById('btnLayers')?.addEventListener('click', show);
  document.getElementById('optLang')?.addEventListener('change', () => setTimeout(show, 0));
  show();
}
panel();
document.documentElement.classList.toggle('lite', level > 0);
/* ---------- roads, water and parks as plain shapes ---------- */
// Same answer as map.querySourceFeatures without a filter, but every map tile is unpacked once and kept as long as the map
// keeps that tile. Several parts of the app ask for the same roads every few seconds, and each time cost a visible hitch.
const SEEN = new WeakMap();
const bound = (c, b) => { if (typeof c[0] !== 'number') { for (const q of c) bound(q, b); return; } if (c[0] < b[0]) b[0] = c[0]; if (c[0] > b[2]) b[2] = c[0]; if (c[1] < b[1]) b[1] = c[1]; if (c[1] > b[3]) b[3] = c[1]; };
function feats(src, layer) {
  try {
    const tm = map.style.tileManagers[src], out = [], had = new Set();
    for (const id of tm.getRenderableIds()) {
      const t = tm.getTileByID(id), key = t.tileID.canonical.key, ix = t.latestFeatureIndex; if (had.has(key)) continue; had.add(key); if (!ix?.rawTileData) continue;
      let per = SEEN.get(ix); if (!per) SEEN.set(ix, per = {});
      if (!per[layer]) { const l = []; t.querySourceFeatures(l, { sourceLayer: layer }); per[layer] = l.map(f => { const g = f.geometry, box = [180, 90, -180, -90]; bound(g.coordinates, box); return { id: f.id, properties: f.properties, geometry: g, tile: f.tile, box }; }); }
      for (const f of per[layer]) out.push(f);
    }
    return out;
  } catch { return map.querySourceFeatures(src, { sourceLayer: layer }); } // another map engine version: the slower, official way
}
window.gpsPerf = { attach, feats, dress, test, get level() { return level; }, get gap() { return LEVELS[level].gap; }, camera() { pass = performance.now() + 6; }, info: () => ({ mode, level, ...mem, wins: wins.slice(-5).map(x => +x.toFixed(1)) }) };
})();
