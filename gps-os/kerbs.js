/* GPS OS real streets: how wide the asphalt really is and where it really lies, kerb to kerb, measured every few metres in
   the Government of Canada's laser survey from the air (CanElevation point clouds, Open Government Licence - Canada).
   One small file per city (world/city/*.kerbs, made by factory/gps-world/kerbs.py and kerbs_pack.py). roads3d.js draws the
   streets from it, and lanes.js puts the route line and the car on the same asphalt. Elsewhere nothing changes. */
(() => {
const Z = 16384, OPEN = new Map(), CELL = new Map(); let index = null, known = null;
const tile = (lng, lat) => [(lng + 180) / 360 * Z, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * Z];
const geo = (x, y) => [x / Z * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / Z))) * 180 / Math.PI];
const list = () => index ||= fetch('world/city/index.json').then(r => { if (!r.ok) throw Error('cities missing'); return r.json(); }).then(l => { known = Object.entries(l).filter(e => e[1][5]); }).catch(e => { console.warn('kerbs', e); setTimeout(() => { index = null; }, 30000); });
function open(id) {
  if (OPEN.has(id)) return; const c = { at: null }; OPEN.set(id, c); if (OPEN.size > 2) OPEN.delete(OPEN.keys().next().value);
  fetch(`world/city/${id}.kerbs`).then(r => { if (!r.ok) throw Error('missing'); return r.arrayBuffer(); }).then(buf => {
    const b = new Uint8Array(buf), v = new DataView(buf); if (String.fromCharCode(...b.subarray(0, 4)) !== 'GKB2') throw Error('damaged');
    const n = v.getUint32(4, true), at = new Map(); let p = 8 + n * 8; for (let i = 0; i < n; i++) { const l = v.getUint32(12 + i * 8, true); at.set(v.getUint32(8 + i * 8, true), [p, l]); p += l; }
    if (p !== b.length) throw Error('damaged'); c.b = b; c.at = at; dispatchEvent(new Event('gps-kerbs'));
  }).catch(e => { console.warn('kerbs', id, e); setTimeout(() => { if (OPEN.get(id) === c) OPEN.delete(id); }, 60000); });
}
// one zoom-14 square: its streets, each { c: points, l: asphalt to the left of the line [m], r: to the right,
// m: middle of the painted lanes, left of the line, w: width of one lane (0 = not readable, 1 = no line painted) }; null = not here yet
function cell(x, y) {
  const k = x * Z + y; let c = CELL.get(k); if (c) return c.w; if (!known) { list(); return null; }
  const id = known.find(([, [a, b, c, d]]) => x >= a && x < c && y >= b && y < d)?.[0]; if (!id) return []; const C = OPEN.get(id); if (!C) { open(id); return null; } if (!C.at) return null;
  const e = C.at.get(k); if (!e) return []; CELL.set(k, c = { w: null }); if (CELL.size > 30) CELL.delete(CELL.keys().next().value);
  new Response(new Blob([C.b.subarray(e[0], e[0] + e[1])]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer().then(u => {
    const b = new Uint8Array(u), w = []; let p = 0; const vi = () => { let r = 0, s = 0, q; do { q = b[p++]; r |= (q & 127) << s; s += 7; } while (q & 128); return r; }, zz = () => { const r = vi(); return (r >>> 1) ^ -(r & 1); };
    while (p < b.length) { const n = vi(), o = { c: [], l: [], r: [], m: [], w: [] }; let X = 0, Y = 0, L = 0, R = 0, M = 0, W = 0; for (let i = 0; i < n; i++) { X += zz(); Y += zz(); L += zz(); R += zz(); M += zz(); W += zz(); o.c.push(geo(x + X / 8192, y + Y / 8192)); o.l.push(L / 10); o.r.push(R / 10); o.m.push(M / 10); o.w.push(W > 2 ? W / 100 : W); } w.push(o); }
    c.w = w; dispatchEvent(new Event('gps-kerbs'));
  }).catch(e => { console.warn('kerbs', e); CELL.delete(k); });
  return null;
}
function near(lng, lat, r) {
  const dx = r / (Math.cos(lat * Math.PI / 180) * 111320), dy = r / 110540, [x0, y0] = tile(lng - dx, lat + dy), [x1, y1] = tile(lng + dx, lat - dy), o = [];
  for (let x = Math.floor(x0); x <= x1; x++) for (let y = Math.floor(y0); y <= y1; y++) for (const w of cell(x, y) || []) if (w.c.some((p, i) => Math.abs(p[0] - lng) < dx && Math.abs(p[1] - lat) < dy)) o.push(w);
  return o;
}
// the asphalt at p for a road running toward (ux, uy): { l, r: metres to the left and right of the line, m, w: as above } or null
let hot = null;
function at(p, ux, uy) {
  if (!known) { list(); return null; } const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540;
  if (!hot || hot.t < performance.now() - 5000 || Math.hypot((p[0] - hot.p[0]) * k, (p[1] - hot.p[1]) * ky) > 250) hot = { p, t: performance.now(), w: near(p[0], p[1], 400) };
  let best = 3, o = null;
  for (const w of hot.w) for (let i = 0; i + 1 < w.c.length; i++) {
    const ax = (w.c[i][0] - p[0]) * k, ay = (w.c[i][1] - p[1]) * ky, sx = (w.c[i + 1][0] - w.c[i][0]) * k, sy = (w.c[i + 1][1] - w.c[i][1]) * ky, l = Math.hypot(sx, sy); if (l < 0.01) continue;
    const cos = (sx * ux + sy * uy) / l; if (Math.abs(cos) < 0.9) continue; const t = Math.max(0, Math.min(1, -(ax * sx + ay * sy) / (l * l))), d = Math.hypot(ax + t * sx, ay + t * sy); if (d >= best) continue; best = d;
    const L = w.l[i] + (w.l[i + 1] - w.l[i]) * t, R = w.r[i] + (w.r[i + 1] - w.r[i]) * t; a = w.w[i], b = w.w[i + 1], W = a > 2 && b > 2 ? a + (b - a) * t : t < 0.5 ? a : b, M = (a > 2 && b > 2 ? w.m[i] + (w.m[i + 1] - w.m[i]) * t : t < 0.5 ? w.m[i] : w.m[i + 1]) * (cos > 0 ? 1 : -1); o = cos > 0 ? { l: L, r: R, m: M, w: W } : { l: R, r: L, m: M, w: W }; }
  return o;
}
list();
// inside a measured city? There a small street whose paint could not be read has no centre line: 97 of 100 have none
const inside = (lng, lat) => { if (!known) { list(); return false; } const [x, y] = tile(lng, lat); return known.some(([, [a, b, c, d]]) => x >= a && x < c && y >= b && y < d); };
// the round turning spaces at the end of dead-end streets: [lng, lat, radius m, radius of the green island or 0]
const TURN = new Map();
function turns(lng, lat, r) {
  if (!known) { list(); return []; } const [x, y] = tile(lng, lat), id = known.find(([, [a, b, c, d]]) => x >= a && x < c && y >= b && y < d)?.[0]; if (!id) return [];
  if (!TURN.has(id)) { TURN.set(id, []); fetch(`world/city/${id}.turns.json`).then(q => { if (!q.ok) throw Error('missing'); return q.json(); }).then(l => { TURN.set(id, l); dispatchEvent(new Event('gps-kerbs')); }).catch(e => { console.warn('turns', id, e); setTimeout(() => TURN.delete(id), 60000); }); }
  const dx = r / (Math.cos(lat * Math.PI / 180) * 111320), dy = r / 110540; return TURN.get(id).filter(t => Math.abs(t[0] - lng) < dx && Math.abs(t[1] - lat) < dy);
}
window.gpsKerbs = { near, at, inside, turns };
})();
