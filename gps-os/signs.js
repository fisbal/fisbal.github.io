/* Stop signs: only real ones (OpenStreetMap highway=stop), standing on the driver's side of the road they are on.
   navui.js downloads them together with the traffic lights (one question for both) and hands them over with gpsStops.add().
     - looking at the map: every stop sign, one per approach,
     - driving without a trip: only the signs facing you,
     - on a trip: only the signs on your route, in your direction, plus the painted stop line.
   A sign on the street you cross is never shown while driving: it is not for you.
   Quebec signs read ARRÊT; elsewhere STOP, ALTO or PARE. */
(() => {
const map = window.gpsMap; if (!map) return;
const all = new Map();          // OSM node id → { p, dir (way you are driving when it faces you, null = unknown), at (sign position), w (word), hidden }
let sig = '', routeRef = null, onRoute = new Map(), shown = [];
const kx = lat => Math.cos(lat * Math.PI / 180) * 111320, KY = 110540;
const brg = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a[1]), (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a[1]), (b[1] - a[1]) * KY);
const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const NOCAR = /^(footway|cycleway|path|pedestrian|steps|corridor|track|bridleway|construction|proposed|platform)$/;

/* ---------- which language is on the sign ---------- */
// outline of Quebec: Ottawa River, Vermont/New York/Maine line, New Brunswick, Labrador
const QC = [[-79.52, 51.5], [-79.52, 47.55], [-79.43, 47.1], [-79.18, 46.84], [-79.11, 46.69], [-78.7, 46.32], [-77.68, 46.19], [-76.7, 45.72], [-76.35, 45.515], [-76.1, 45.518], [-75.9, 45.405], [-75.76, 45.412], [-75.715, 45.425], [-75.695, 45.445], [-75.6, 45.467],
  [-75.34, 45.535], [-75.0, 45.59], [-74.64, 45.63], [-74.39, 45.565], [-74.47, 45.3], [-74.32, 45.19], [-74.66, 45.0], [-71.5, 45.01], [-71.4, 45.23], [-70.83, 45.24], [-70.25, 45.95], [-70.0, 46.7], [-69.23, 47.46],
  [-69.05, 47.43], [-69.05, 47.3], [-68.9, 47.18], [-68.38, 47.35], [-68.38, 47.92], [-67.6, 48.0], [-66.95, 47.89], [-66.35, 48.07], [-65.0, 47.9], [-61.0, 47.1], [-61.0, 49.5], [-57.1, 51.4], [-57.1, 52.0], [-63.8, 52.0], [-67.0, 52.9], [-67.0, 55.0], [-64.5, 60.4], [-79.5, 62.6]];
function inside(p, poly) { let r = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) r = !r; } return r; }
function word([x, y]) {
  if (inside([x, y], QC)) return 'ARRÊT';
  // Mexico (south of the Rio Grande line) and Central America, then South America (not the Guianas) and Puerto Rico
  if (x > -118 && x < -77 && y > 7.2 && y < 32.5 && !(x > -86 && y > 18.6) && (y < 25.8 || (x < -106.5 && y < 31.3) || (x < -101.5 && y < 28.9) || (x < -99.6 && y < 27.4)) && !(x > -97.3 && y > 22)) return 'ALTO';
  if ((x > -82 && x < -34 && y < 12.5 && !(x > -61.4 && x < -51.6 && y > 2)) || (x > -67.4 && x < -65.2 && y > 17.8 && y < 18.6)) return 'PARE';
  return 'STOP';
}

/* ---------- the sign: red octagon, white border, on a short post ---------- */
function icon(text) {
  const R = 30, W = 72, H = 96, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), cx = W / 2, cy = 34;
  const oct = r => { g.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } g.closePath(); };
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(cx, H - 4, 11, 3.5, 0, 0, 7); g.fill();
  g.fillStyle = '#8b9097'; g.fillRect(cx - 2.5, cy, 5, H - 5 - cy); g.fillStyle = '#c9cdd2'; g.fillRect(cx - 2.5, cy, 2, H - 5 - cy);
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 4; g.shadowOffsetY = 1.5; g.fillStyle = '#fff'; oct(R + 2); g.fill();
  g.shadowColor = 'transparent'; g.fillStyle = '#c8102e'; oct(R - 1); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let px = 22; do { g.font = `800 ${px}px "Arial Narrow", "Roboto Condensed", Roboto, Arial, sans-serif`; px -= 0.5; } while (g.measureText(text).width > 46 && px > 9);
  g.fillText(text, cx, cy + 1);
  return g.getImageData(0, 0, W, H);
}
function ensure() {
  for (const t of ['ARRÊT', 'STOP', 'ALTO', 'PARE']) if (!map.hasImage('stop-' + t)) map.addImage('stop-' + t, icon(t), { pixelRatio: 2 });
  if (!map.getSource('stopsigns')) map.addSource('stopsigns', { type: 'geojson', data: fc() });
  if (!map.getLayer('stopsigns')) map.addLayer({ id: 'stopsigns', type: 'symbol', source: 'stopsigns', minzoom: 15,
    layout: { 'icon-image': ['concat', 'stop-', ['get', 'w']], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport',
      'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.45, 17, 0.8, 19, 1.15] },
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 15.5, 1] } }, map.getLayer('tlights') ? 'tlights' : undefined);
}
const fc = () => ({ type: 'FeatureCollection', features: shown.map(s => ({ type: 'Feature', properties: { w: s.w }, geometry: { type: 'Point', coordinates: s.at } })) });

/* ---------- reading OpenStreetMap: which way does each sign face? ---------- */
const RANK = ['service', 'living_street', 'residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
const rank = w => { const c = (w.tags?.highway || '').replace('_link', ''), i = RANK.indexOf(c); return i === 1 || i === 3 || i < 0 ? 2 : i; }; // side streets are equal
const go = (p, b, m) => [p[0] + Math.sin(b * Math.PI / 180) * m / kx(p[1]), p[1] + Math.cos(b * Math.PI / 180) * m / KY];
function read(s, ways) {
  const p = [s.lon, s.lat], t = s.tags || {}, arms = []; // arms: roads leaving the sign, with the length to the end of that road
  let fwd = null, clash = false, oneway = false, lanes = 0;
  for (const w of ways) {
    const i = w.nodes.indexOf(s.id), g = w.geometry; if (i < 0 || !g?.[i]) continue;
    const at = k => [g[k].lon, g[k].lat], len = (k, d) => { let L = 0; for (; g[k + d] && L < 400; k += d) L += dist(at(k), at(k + d)); return L; };
    const ow = /^(yes|1|true)$/.test(w.tags?.oneway || '') || w.tags?.junction === 'roundabout';
    if (i > 0) arms.push({ b: brg(p, at(i - 1)), L: len(i, -1), in: true, k: rank(w) });
    if (i < g.length - 1) arms.push({ b: brg(p, at(i + 1)), L: len(i, 1), in: !ow, k: rank(w) });
    const f = i > 0 ? brg(at(i - 1), p) : brg(p, at(i + 1)); // direction of travel along the way as it was drawn
    if (fwd != null && diff(f, fwd) > 60) clash = true; fwd = fwd ?? f;
    oneway = oneway || ow; lanes = Math.max(lanes, +(w.tags?.lanes) || 0);
  }
  if (!arms.length) return [];
  const w = word(p); let dir = null;
  if (arms.length > 2) { // mapped on the junction itself (4 in 10 in Quebec City): one sign on each road that must stop there
    // everybody at an all-way stop or where all the roads are equal; else the smaller road, or the one that ends there
    const top = Math.max(...arms.map(a => a.k)), equal = arms.every(a => a.k === top), stem = a => arms.length === 3 && !arms.some(o => o !== a && diff(o.b, a.b) > 140);
    const must = arms.filter(a => a.in && (t.stop === 'all' || a.k < top || (equal && (stem(a) || (arms.length > 3 && t.stop !== 'minor')))));
    if (!must.length) return [{ p, dir: null, at: p, w, hidden: true }]; // not sure who stops: on the map, never while driving
    return must.map(a => { const q = go(p, a.b, Math.min(9, a.L / 2)), d = (a.b + 180) % 360; return { p: q, dir: d, at: go(q, d + 90, 5.2), w }; });
  }
  {
    const d = String(t.direction || '').toLowerCase(), deg = parseFloat(d);
    if (d === 'forward' && !clash) dir = fwd;
    else if (d === 'backward' && !clash) dir = (fwd + 180) % 360;
    else if (d !== 'both' && !Number.isNaN(deg)) dir = (deg + 180) % 360;           // the way the sign faces: you drive toward it
    else if (d !== 'both' && oneway && !clash) dir = fwd;
    else if (d !== 'both' && arms.length === 2) {                                   // no direction given: the sign stands just before the end of the road
      const [a, b] = arms[0].L < arms[1].L ? arms : [arms[1], arms[0]]; if (a.L < 35 && b.L > a.L * 1.5) dir = a.b; }
  }
  // on the right kerb: half the road plus a little
  return [{ p, dir, at: dir != null ? go(p, dir + 90, (lanes ? lanes * 3.4 / 2 : 3.6) + 1.6) : p, w }];
}
function add(elements) { // Overpass answer: stop nodes + the roads they stand on
  const ways = elements.filter(e => e.type === 'way' && e.nodes && !NOCAR.test(e.tags?.highway || '')), by = new Map();
  for (const w of ways) for (const n of w.nodes) { const l = by.get(n); if (l) l.push(w); else by.set(n, [w]); }
  const out = [];
  for (const e of elements) if (e.type === 'node' && e.tags?.highway === 'stop') read(e, by.get(e.id) || []).forEach((s, i) => out.push([e.id + (i ? '/' + i : ''), s]));
  put(out); return out;
}
// signs that ship with the app: [id, place, code], the code is explained in factory/gps-world/signs.mjs
function packed(list) { put(list.map(([id, p, c]) => { const dir = c < 240 ? c * 1.5 : null; return [id, { p, dir, at: dir != null ? go(p, dir + 90, 5.2) : p, w: word(p), hidden: c === 251 }]; })); }
function put(list) { let n = 0; for (const [id, s] of list) if (!all.has(id)) { all.set(id, s); n++; } if (n) refresh(); }

/* ---------- which ones to show now ---------- */
function crossings(S) { // junctions along the route (online routes list them)
  const o = []; for (const st of S.route.steps || []) for (const x of st.intersections || []) if ((x.bearings || []).length > 2) o.push(x.location); return o;
}
let cross = [];
function facesRoute(s, S, near) { // is this sign on our road, for our direction?
  const c = S.route.geometry.coordinates, k = kx(s.p[1]); let b = null;
  for (const i of near) {
    const ax = (c[i][0] - s.p[0]) * k, ay = (c[i][1] - s.p[1]) * KY; if (ax > 3000 || ax < -3000 || ay > 3000 || ay < -3000) continue;
    const dx = (c[i + 1][0] - c[i][0]) * k, dy = (c[i + 1][1] - c[i][1]) * KY, L = dx * dx + dy * dy; if (!L) continue;
    const u = -(ax * dx + ay * dy) / L, t = Math.max(0, Math.min(1, u)), d = Math.hypot(ax + t * dx, ay + t * dy);
    // beside this piece of the route, not beyond its end: when we turn, the sign across the corner is for the other road
    if (d > 9 || Math.abs(u - t) * Math.sqrt(L) > 3) continue;
    const h = brg(c[i], c[i + 1]); if (s.dir != null && diff(h, s.dir) > 50) continue; // this part of the route goes another way
    if (!b || d < b.d) b = { d, h };
  }
  if (!b || s.hidden) return false;
  if (s.dir != null) return true;
  let best = null; for (const x of cross) { const d = dist(s.p, x); if (d < 40 && (!best || d < best.d)) best = { d, x }; }
  return best && best.d > 1 ? diff(brg(s.p, best.x), b.h) < 90 : false; // the junction must be ahead of us, not behind; not sure = not shown
}
function refresh() {
  const S = window.gpsS; if (!S) return;
  const nav = !!(S.nav && S.route), car = S.mode === 'car', free = !nav && car && S.follow && S.movedOnce && S.heading != null;
  if ((S.nav ? S.route : null) !== routeRef) { routeRef = S.nav ? S.route : null; onRoute = new Map(); cross = nav ? crossings(S) : []; }
  const k = nav ? 'n' + (S.pos ? Math.round(S.pos.lng * 100) + ',' + Math.round(S.pos.lat * 100) : '') : free ? 'f' + Math.round(S.heading / 30) % 12 : 'a';
  const now = k + '|' + all.size + '|' + S.mode; if (now === sig && routeRef === refresh.ref) return;
  sig = now; refresh.ref = routeRef;
  const list = []; let part = null; // the pieces of the trip near the car, found once: a long trip has 100,000 of them
  const near = () => { if (part) return part; const c = S.route.geometry.coordinates, k = S.pos ? kx(S.pos.lat) : 0; part = [];
    for (let i = 0; i < c.length - 1; i++) if (!S.pos || (Math.abs(c[i][0] - S.pos.lng) * k < 7500 && Math.abs(c[i][1] - S.pos.lat) * KY < 7500)) part.push(i); return part; };
  for (const [id, s] of all) {
    if (nav) {
      if (!car || (S.pos && dist(s.p, [S.pos.lng, S.pos.lat]) > 4000)) continue;
      if (!onRoute.has(id)) onRoute.set(id, facesRoute(s, S, near())); if (!onRoute.get(id)) continue;
    } else if (free && (s.dir == null ? s.hidden : diff(s.dir, S.heading) > 60)) continue;
    list.push(s);
  }
  if (list.length === shown.length && list.every((s, i) => s === shown[i])) return; // same signs: leave the map alone
  shown = list; map.getSource('stopsigns')?.setData(fc());
  dispatchEvent(new CustomEvent('gps-stops', { detail: nav ? shown : [] })); // navui paints the stop lines
}
map.on('style.load', () => setTimeout(ensure, 350));
if (map.isStyleLoaded()) ensure(); else map.once('idle', ensure);
// while driving the map moves every frame: look at most once a second
let t = 0; map.on('moveend', () => { if (!t) t = setTimeout(() => { t = 0; refresh(); }, 1000); });
window.gpsStops = { add, put, packed, refresh, word, shown: () => shown, list: () => [...all.values()], count: () => all.size };
})();
