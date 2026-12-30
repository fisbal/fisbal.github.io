/* Parking lots: real paved surfaces with one kerb around them, where the map used to draw their lanes as little streets.
   OpenStreetMap's own outlines. All of Canada and Costa Rica ship inside the app (world/lots.pack, made by
   factory/gps-world/lots.py), so it works with no signal; elsewhere they are asked from Overpass once per place and kept while
   the app is open. Painted stalls only where someone mapped them: none are invented.
   Here: the flat picture (every zoom, every phone). roads3d.js builds the raised one from the same shapes. */
(() => {
const map = window.gpsMap, Z = 16384, G = 4096, CELLS = new Map(), WEB = new Map();
let P = null, opening = null;
const px = lng => (lng + 180) / 360, py = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
const open = () => opening ||= (async () => {
  const r = await fetch('world/lots.pack'); if (!r.ok) throw new Error('lots missing');
  let b = new Uint8Array(await r.arrayBuffer());
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'GLT1') throw new Error('lots damaged');
  const v = new DataView(b.buffer), c = v.getUint32(4, true), n = v.getUint32(8, true), full = new Set(), at = new Map(); let o = 12;
  for (let i = 0; i < c; i++, o += 4) full.add(v.getUint32(o, true));
  let p = o + n * 8; for (let i = 0; i < n; i++, o += 8) { const len = v.getUint32(o + 4, true); at.set(v.getUint32(o, true), [p, len]); p += len; }
  P = { b, full, at }; dispatchEvent(new Event('gps-lots'));
})().catch(e => { console.warn('lots', e); setTimeout(() => { opening = null; }, 60000); });
const put = (l, k, r) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of r) { a = Math.min(a, q[0]); c = Math.max(c, q[0]); b = Math.min(b, q[1]); d = Math.max(d, q[1]); } l.push({ k, c: [r], bb: [a, b, c, d] }); };
function cell(k) { // one map square: [{ k: kind, c: rings, bb }]
  let l = CELLS.get(k); if (l) return l; l = []; const a = P.at.get(k);
  if (a) { const X = Math.floor(k / Z), Y = k % Z, b = P.b; let o = a[0]; const end = o + a[1];
    const num = () => { let r = 0, s = 0, y; do { y = b[o++]; r |= (y & 127) << s; s += 7; } while (y & 128); return r; }, step = () => { const r = num(); return (r >>> 1) ^ -(r & 1); };
    while (o < end) { const h = num(), n = h >> 3, kind = h & 7, r = []; let x = 0, y = 0;
      for (let i = 0; i < n; i++) { x += step(); y += step(); r.push([(X + x / G) / Z * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (Y + y / G) / Z))) * 180 / Math.PI]); }
      r.push(r[0]); if (kind === 4) l[l.length - 1]?.c.push(r); else put(l, kind, r); } }
  CELLS.set(k, l); if (CELLS.size > 40) CELLS.delete(CELLS.keys().next().value); return l;
}
const covered = (lng, lat) => !!P && P.full.has(Math.floor(px(lng) * 1024) * 1024 + Math.floor(py(lat) * 1024));
// outside the file: the USA and the rest of the world, one square of about 1.5 km at a time
const SIDE = /^(street_side|lane|layby|shoulder|on_kerb|half_on_kerb)$/, EARTH = /^(unpaved|gravel|dirt|compacted|ground|fine_gravel|sand|pebblestone|earth|rock)$/;
let asking = 0;
function web(X, Y) {
  const k = X + ':' + Y, had = WEB.get(k); if (Array.isArray(had)) return had; if (had || asking > 1 || !navigator.onLine || !window.gpsOverpass) return [];
  WEB.set(k, 'wait'); asking++; const lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / Z))) * 180 / Math.PI, bb = [lat(Y + 1), X / Z * 360 - 180, lat(Y), (X + 1) / Z * 360 - 180].map(v => v.toFixed(5)).join(',');
  Promise.resolve(gpsOverpass(`[out:json][timeout:20];way["amenity"~"^parking(_space)?$"]["parking"!~"multi-storey|underground|rooftop|carports|garage|sheds"](${bb});out tags geom;`)).then(r => r.json()).then(j => {
    if (j.remark) throw new Error(j.remark); const l = [];
    for (const e of j.elements || []) { const r = (e.geometry || []).map(g => [g.lon, g.lat]), t = e.tags || {}; if (r.length < 4 || r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1] || t.surface === 'grass') continue;
      put(l, t.amenity === 'parking_space' ? 3 : SIDE.test(t.parking) ? 2 : EARTH.test(t.surface) ? 1 : 0, r); }
    WEB.set(k, l); if (WEB.size > 60) WEB.delete(WEB.keys().next().value); if (l.length) dispatchEvent(new Event('gps-lots'));
  }).catch(() => setTimeout(() => WEB.delete(k), 30000)).finally(() => { asking--; });
  return [];
}
// every lot that reaches into the square of 2r metres around a point
function near(lng, lat, r) {
  if (!P) { open(); return []; }
  const dx = r / (Math.cos(lat * Math.PI / 180) * 111320), dy = r / 110540, out = [], seen = new Set(), inside = covered(lng, lat), m = 0.15; // a big lot can start a little outside
  const x0 = Math.floor(px(lng - dx) * Z - m), x1 = Math.floor(px(lng + dx) * Z + m), y0 = Math.floor(py(lat + dy) * Z - m), y1 = Math.floor(py(lat - dy) * Z + m);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const s of inside ? cell(x * Z + y) : web(x, y))
    if (s.bb[0] < lng + dx && s.bb[2] > lng - dx && s.bb[1] < lat + dy && s.bb[3] > lat - dy && !seen.has(s.c[0][0].join())) { seen.add(s.c[0][0].join()); out.push(s); }
  return out;
}
window.gpsLots = { near, covered, get ready() { return !!P; } };

// ---------- the flat picture ----------
const SRC = 'lots', none = { type: 'FeatureCollection', features: [] }; let at = null, timer = 0;
function layers() {
  if (map.getLayer('lots-fill')) return true; const S = window.gpsS || {}, N = S.style === 'neon'; if (!map.getLayer('drv-asphalt-0-1')) return false;
  if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: none, tolerance: 0.2 });
  const before = map.getStyle().layers.find(l => l.id.startsWith('drv-'))?.id, op = ['interpolate', ['linear'], ['zoom'], 14.2, 0, 15, 1];
  map.addLayer({ id: 'lots-fill', type: 'fill', source: SRC, minzoom: 14.2, filter: ['!=', ['get', 'k'], 3], paint: { 'fill-color': ['match', ['get', 'k'], 1, N ? '#1a1d29' : '#bdb4a2', N ? '#1f273b' : '#63676d'], 'fill-opacity': op } }, before);
  at = null; return true;
}
function draw() {
  timer = 0; try {
    if (!map.style?._loaded || map.getZoom() < 14.2 || !layers()) return; if (!P) { open(); return; }
    const c = map.getCenter(), k = Math.cos(c.lat * Math.PI / 180) * 111320; if (at && at[2] === map.style && Math.hypot((c.lng - at[0]) * k, (c.lat - at[1]) * 110540) < 500) return;
    at = [c.lng, c.lat, map.style];
    map.getSource(SRC).setData({ type: 'FeatureCollection', features: near(c.lng, c.lat, 1500).filter(s => s.k !== 3).map(s => ({ type: 'Feature', properties: { k: s.k }, geometry: { type: 'Polygon', coordinates: s.c } })) });
  } catch (e) { console.warn('lots', e); }
}
const soon = () => { if (!timer) timer = setTimeout(draw, 500); };
map.on('moveend', soon); map.on('style.load', () => { at = null; soon(); }); map.on('idle', () => { if (!map.getLayer('lots-fill')) soon(); });
addEventListener('gps-lots', () => { at = null; soon(); }); soon();
})();
