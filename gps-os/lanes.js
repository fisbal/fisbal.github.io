/* Real lanes: how many there are, which way each one turns, and the painted crosswalks (OpenStreetMap).
   All of Canada ships inside the app (world/lanes.pack, made by factory/gps-world/lanes.py), so it works with no signal.
   roads3d.js paints the roads from it and app.js puts the route line and the car in the same lanes: both use the widths
   worked out here, so the paint and the line always agree. Outside that area everything stays as it was. */
(() => {
const Z = 4096, WAYS = new Map(); // decoded map squares
const CLS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'], LW = [3.7, 3.7, 3.5, 3.4, 3.3, 3.2];
let P = null, opening = null;
const tile = (lng, lat) => [Math.floor((lng + 180) / 360 * Z), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * Z)];
const open = () => opening ||= (async () => {
  const r = await fetch('world/lanes.pack'); if (!r.ok) throw new Error('lanes missing');
  let b = new Uint8Array(await r.arrayBuffer());
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'GLN1') throw new Error('lanes damaged');
  const v = new DataView(b.buffer), n = v.getUint32(4, true), at = new Map(), wide = new Set(); let o = 8 + n * 12;
  for (let i = 0; i < n; i++) { const k = v.getUint32(8 + i * 12, true), w = v.getUint32(12 + i * 12, true), x = v.getUint32(16 + i * 12, true); at.set(k, [o, w, x]); o += w + x;
    wide.add((Math.floor(k / Z) >> 2) * 1024 + ((k % Z) >> 2)); }
  P = { b, v, at, wide }; dispatchEvent(new Event('gps-lanes')); return P;
})().catch(e => { console.warn('lanes', e); setTimeout(() => { opening = null; }, 60000); return null; });

function cell(k) { // one map square: { w: roads, x: crosswalks }
  let c = WAYS.get(k); if (c) return c;
  c = { w: [], x: [] }; const at = P.at.get(k);
  if (at) {
    const { b, v } = P; let o = at[0]; const end = o + at[1];
    const vi = () => { let r = 0, s = 0, y; do { y = b[o++]; r |= (y & 127) << s; s += 7; } while (y & 128); return (r >>> 1) ^ -(r & 1); };
    while (o < end) {
      const h = b[o++], q = b[o++], fb = b[o++], m = b[o++], n = q >> 2, f = fb & 15, bk = fb >> 4, i = h >> 4 & 7, one = !!(h & 1);
      const tf = q & 1 ? [...b.subarray(o, o += f)] : null, tb = q & 2 ? [...b.subarray(o, o += bk)] : null, len = vi(), l = [];
      let x = v.getInt32(o, true), y = v.getInt32(o + 4, true); o += 8; l.push([x / 1e5, y / 1e5]);
      for (let j = 1; j < len; j++) { x += vi(); y += vi(); l.push([x / 1e5, y / 1e5]); }
      if (h & 2) l.reverse(); // drawn against the traffic
      c.w.push({ c: l, ...layout(i, !!(h & 128), one, { n, f, b: bk, m, tf, tb, odd: !!(h & 8), single: !!(h & 4) }) });
    }
    for (const e = end + at[2]; o < e; o += 9) c.x.push([v.getInt32(o, true) / 1e6, v.getInt32(o + 4, true) / 1e6, b[o + 8]]);
  }
  WAYS.set(k, c); if (WAYS.size > 24) WAYS.delete(WAYS.keys().next().value); return c;
}
// the painted width: lanes of their usual width, plus a strip outside each edge line
function layout(i, ramp, one, s) {
  const lw = s.n === 1 ? (one ? (ramp ? 4.5 : 4) : 4.5) : LW[i];
  return { cls: CLS[i], ramp, one, ...s, lw, W: s.n * lw };
}
/* No lane count for this road in a covered area: two-way roads left out of the file simply have one lane each way, and
   one-way streets one lane. For other one-way roads the count is unknown, and no lane lines are painted at all. */
const DEF = new Map();
function def(cls, one, ramp) {
  const k = cls + one + ramp, i = CLS.indexOf(cls); if (i < 0) return null;
  if (!DEF.has(k)) DEF.set(k, !one ? layout(i, ramp, false, { n: 2, f: 1, b: 1, m: 0 }) : ramp || i === 5 ? layout(i, ramp, true, { n: 1, f: 1, b: 0, m: 0 })
    : { ...layout(i, ramp, true, { n: 2, f: 2, b: 0, m: 0 }), unknown: true });
  return DEF.get(k);
}
// crosswalks the online map knows and the file does not have yet: [lng, lat, kind], painted by roads3d.js like the others
const EXTRA = [];
function addCross(list) { let n = 0;
  for (const p of list) { const k = Math.cos(p[1] * Math.PI / 180) * 111320, same = q => Math.abs(q[0] - p[0]) * k < 3 && Math.abs(q[1] - p[1]) * 110540 < 3; let has = EXTRA.some(same);
    if (!has && P) around(p[0], p[1], c => { has = has || c.x.some(same); }); if (!has) { EXTRA.push(p); n++; } }
  if (EXTRA.length > 3000) EXTRA.splice(0, EXTRA.length - 3000); return n; }
const covered = (lng, lat) => { if (!P) return false; const [x, y] = tile(lng, lat); return P.wide.has((x >> 2) * 1024 + (y >> 2)); };
function around(lng, lat, fn) { const [x, y] = tile(lng, lat); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) fn(cell((x + i) * Z + y + j)); }
// everything within r metres, for the road painter
function near(lng, lat, r) {
  if (!P) { open(); return null; } if (!covered(lng, lat)) return null;
  const dx = r / (Math.cos(lat * Math.PI / 180) * 111320), dy = r / 110540, w = [], x = [];
  around(lng, lat, c => {
    for (const q of c.w) { let a = 1e9, b = 1e9, e = -1e9, f = -1e9; for (const p of q.c) { a = Math.min(a, p[0]); e = Math.max(e, p[0]); b = Math.min(b, p[1]); f = Math.max(f, p[1]); }
      if (a < lng + dx && e > lng - dx && b < lat + dy && f > lat - dy) w.push(q); }
    for (const p of c.x) if (Math.abs(p[0] - lng) < dx && Math.abs(p[1] - lat) < dy) x.push(p);
  });
  for (const p of EXTRA) if (Math.abs(p[0] - lng) < dx && Math.abs(p[1] - lat) < dy) x.push(p);
  const defs = {}; for (const c of CLS) for (const one of [true, false]) for (const ramp of [true, false]) defs[c + one + ramp] = def(c, one, ramp);
  return { w, x, defs };
}
/* The lanes for a car at p driving toward (dx, dy) metres on a road of this kind:
   left = where the first lane begins, metres right of the middle of the road; n lanes of lw metres; arrows per lane. */
let hot = null;
function at(p, dx, dy, cls, one, ramp) {
  if (!P || !covered(p[0], p[1])) return null;
  const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540, L = Math.hypot(dx, dy) || 1;
  if (!hot || Math.hypot((p[0] - hot.p[0]) * k, (p[1] - hot.p[1]) * ky) > 300) hot = { p, w: near(p[0], p[1], 450).w };
  let best = 6, way = null, back = false;
  for (const w of hot.w) { if (w.cls !== cls || w.one !== one || w.ramp !== ramp) continue;
    for (let i = 0; i + 1 < w.c.length; i++) {
      const ax = (w.c[i][0] - p[0]) * k, ay = (w.c[i][1] - p[1]) * ky, sx = (w.c[i + 1][0] - w.c[i][0]) * k, sy = (w.c[i + 1][1] - w.c[i][1]) * ky, sl = Math.hypot(sx, sy); if (sl < 0.01) continue;
      const cos = (sx * dx + sy * dy) / (sl * L); if ((one ? cos : Math.abs(cos)) < 0.85) continue;
      const t = Math.max(0, Math.min(1, -(ax * sx + ay * sy) / (sl * sl))), d = Math.hypot(ax + t * sx, ay + t * sy); if (d < best) { best = d; way = w; back = cos < 0; }
    } }
  way = way || def(cls, one, ramp); if (!way) return null;
  // the asphalt measured from the air (kerbs.js): roads3d.js moves the street there, and narrows lanes that would not fit
  const real = window.gpsKerbs?.at(p, dx / L, dy / L, /^(motorway|trunk|primary|secondary|tertiary)$/.test(cls) ? one ? 'one' : 'two' : null);
  if (real) { const seen = real.w > 2 && !way.unknown && way.n > 1, off = seen || real.w === 2 ? -real.m : (real.r - real.l) / 2, w = real.l + real.r - 0.3, k = seen ? real.w / way.lw : way.unknown || w >= way.W ? 1 : Math.max(0.8, w / way.W), l = lay(k !== 1 ? { ...way, lw: way.lw * k, W: way.W * k } : way, back); if (!l) return l; if ((seen || real.w === 2) && !one && !way.odd && !way.single) return { ...l, left: off + way.m * l.lw / 2 }; // from the painted middle line
    return { ...l, left: l.left + off }; }
  // the two directions drawn too close together: roads3d.js (apart) moves each one to its own side, by this much
  const away = one ? apart(p, dx / L, dy / L, way, k, ky) : 0;
  if (away) return { left: away - way.W / 2, n: way.f || way.n, lw: way.lw, turns: way.tf };
  return lay(way, back);
}
function lay(way, back) {
  if (way.single) return { left: -way.W / 2, n: 1, lw: way.W, turns: null };
  if (way.odd) return { left: 0, n: 1, lw: way.W / 2, turns: null };
  const n = back ? way.b : way.f; if (!n) return null;
  return { left: -way.W / 2 + ((back ? way.f : way.b) + way.m) * way.lw, n, lw: way.lw, turns: back ? way.tb : way.tf };
}
function apart(p, ux, uy, way, k, ky) {
  let bd = 1e9, bw = 0;
  for (const w of hot.w) { if (w === way || w.cls !== way.cls || !w.one || w.ramp) continue;
    for (let i = 0; i + 1 < w.c.length; i++) { const ax = (w.c[i][0] - p[0]) * k, ay = (w.c[i][1] - p[1]) * ky, sx = (w.c[i + 1][0] - w.c[i][0]) * k, sy = (w.c[i + 1][1] - w.c[i][1]) * ky, sl = Math.hypot(sx, sy); if (sl < 0.01 || (sx * ux + sy * uy) / sl > -0.9) continue;
      const t = Math.max(0, Math.min(1, -(ax * sx + ay * sy) / (sl * sl))), x = ax + t * sx, y = ay + t * sy, d = Math.hypot(x, y); if (d < bd && (d < 2 || (ux * y - uy * x) / d > 0.8)) { bd = d; bw = w.W / 2; } } }
  const need = way.W / 2 + bw + 0.2 - bd; return way.ramp || bd > 1e8 || need <= 0.1 ? 0 : Math.min(need / 2, 8);
}
// the lane to drive in when nothing else decides: the right-hand one that goes straight on
function keep(l) { let i = l.n - 1; if (l.turns) { let j = i; while (j >= 0 && l.turns[j] && !(l.turns[j] & 8)) j--; if (j >= 0) i = j; } return l.left + (i + 0.5) * l.lw; }
window.gpsLanes = { open, near, addCross, at, keep, covered, get ready() { return !!P; } };
open();
})();
