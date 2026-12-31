/* What the road allows a truck or a bus: heights, weights, lengths, widths, "no trucks" streets (world/truck-ca.pack, made by
   factory/gps-world/truck.py). Only reading and measuring, no screen: used by the page (truck.js) and by the offline
   router (router-worker.js), so both follow exactly the same rules. */
self.GPSLAW = (() => {
const Z = 4096, HEIGHT = 1, WEIGHT = 2, LENGTH = 3, WIDTH = 4, BAN = 5, UNDER = 6;
const cx = lng => Math.floor((lng + 180) / 360 * Z), cy = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * Z);
async function open(bytes) {
  let b = new Uint8Array(bytes);
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'GTL1') throw new Error('truck file damaged');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), hl = v.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + hl))), n = v.getUint32(8 + hl, true), at = new Map(), cells = new Map();
  let q = 12 + hl, o = q + n * 8; for (let i = 0; i < n; i++, q += 8) { const len = v.getUint32(q + 4, true); at.set(v.getUint32(q, true), [o, o + len]); o += len; }
  function cell(k) { // one map square: { k: kind, v: value, d: direction, loc: deliveries allowed, c: line }
    let l = cells.get(k); if (l) return l; l = []; const e = at.get(k);
    if (e) for (let p = e[0]; p < e[1];) {
      const vi = () => { let r = 0, s = 0, y; do { y = b[p++]; r |= (y & 127) << s; s += 7; } while (y & 128); return (r >>> 1) ^ -(r & 1); };
      const h = b[p], val = v.getUint16(p + 1, true), m = b[p + 3]; let x = v.getInt32(p + 4, true), y = v.getInt32(p + 8, true); p += 12; const c = [[x / 1e5, y / 1e5]];
      for (let i = 1; i < m; i++) { x += vi(); y += vi(); c.push([x / 1e5, y / 1e5]); }
      l.push({ k: h & 15, d: h >> 4 & 3, loc: !!(h & 64), v: val, c });
    }
    if (cells.size > 3000) cells.clear(); cells.set(k, l); return l;
  }
  // every piece in a box [west, south, east, north]; a piece is filed under its first point, so one square more on each side
  function box(w, s, e, n) { const out = []; for (let x = cx(w) - 1; x <= cx(e) + 1; x++) for (let y = cy(n) - 1; y <= cy(s) + 1; y++) if (at.has(x * Z + y)) out.push(...cell(x * Z + y)); return out; }
  return { head, box, has: (lng, lat) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (at.has((cx(lng) + i) * Z + cy(lat) + j)) return true; return false; }, squares: at };
}
/* Does this piece stop this vehicle at this time? 0 = no, 1 = only to load, deliver or work there, 2 = never, 3 = a rule
   whose hours or trucks are not known ("some trucks only"). rig: kind, h and b in cm, w in 100 kg, l in 10 cm. */
function stops(law, p, rig, when) {
  switch (p.k) {
    case HEIGHT: return p.v < rig.h ? 2 : 0;
    case WEIGHT: return p.v < rig.w ? (p.loc ? 1 : 2) : 0;
    case LENGTH: return p.v < rig.l ? (p.loc ? 1 : 2) : 0;
    case WIDTH: return p.v < rig.b ? (p.loc ? 1 : 2) : 0;
    case BAN: {
      if (rig.kind !== 'truck') return 0; // a "no trucks" sign is not for a bus (Québec: a vehicle that carries people is not a truck)
      if (p.v === 0) return p.loc ? 1 : 2; if (p.v === 1) return 2;
      const w = law.head.win[p.v - 2]; if (!w) return 3; const [h0, h1, d0, d1] = w;
      if (h0 === 0 && h1 === 24 && !d0) return 3;
      const t = new Date(when), h = t.getHours() + t.getMinutes() / 60, d = (t.getMonth() + 1) * 100 + t.getDate();
      if (d0 && !(d0 <= d1 ? d >= d0 && d <= d1 : d >= d0 || d <= d1)) return 0;
      if (!(h0 <= h1 ? h >= h0 && h < h1 : h >= h0 || h < h1)) return 0;
      return p.loc ? 1 : 2;
    }
  }
  return 0;
}
const seasonal = p => p.k === BAN && p.v > 1;
/* A quick finder: is this point, on a road running this way (dx, dy metres), on one of the pieces? */
function finder(pieces, lat, tol = 5) {
  const kx = Math.cos(lat * Math.PI / 180) * 111320, ky = 110540, G = 40, grid = new Map(), key = (i, j) => i * 1048576 + j, segs = [];
  let ox = 0, oy = 0; if (pieces.length) { ox = Infinity; oy = Infinity; for (const p of pieces) for (const q of p.c) { ox = Math.min(ox, q[0]); oy = Math.min(oy, q[1]); } }
  const X = q => (q[0] - ox) * kx + 100, Y = q => (q[1] - oy) * ky + 100;
  for (const p of pieces) for (let i = 1; i < p.c.length; i++) {
    const ax = X(p.c[i - 1]), ay = Y(p.c[i - 1]), bx = X(p.c[i]), by = Y(p.c[i]), L = Math.hypot(bx - ax, by - ay); if (L < .01) continue;
    const s = { p, ax, ay, ux: (bx - ax) / L, uy: (by - ay) / L, L }, n = Math.ceil(L / G * 2); let last = -1; segs.push(s);
    for (let t = 0; t <= n; t++) { const gx = Math.floor((ax + (bx - ax) * t / n) / G), gy = Math.floor((ay + (by - ay) * t / n) / G); if (key(gx, gy) === last) continue; last = key(gx, gy); let l = grid.get(last); if (!l) grid.set(last, l = []); if (l[l.length - 1] !== s) l.push(s); }
  }
  return (q, dx, dy, max = tol) => { // the pieces here, each once
    if (!segs.length) return []; const x = X(q), y = Y(q), gx = Math.floor(x / G), gy = Math.floor(y / G), D = Math.hypot(dx, dy) || 1, out = [];
    for (let i = gx - 1; i <= gx + 1; i++) for (let j = gy - 1; j <= gy + 1; j++) for (const s of grid.get(key(i, j)) || []) {
      if (out.includes(s.p)) continue; const t = (x - s.ax) * s.ux + (y - s.ay) * s.uy; if (t < -3 || t > s.L + 3) continue;
      if (Math.abs((x - s.ax) * s.uy - (y - s.ay) * s.ux) > max) continue; const c = (s.ux * dx + s.uy * dy) / D; if (Math.abs(c) < .9 || (s.p.d === 1 && c < 0) || (s.p.d === 2 && c > 0)) continue;
      out.push(s.p);
    }
    return out;
  };
}
const kxy = lat => [Math.cos(lat * Math.PI / 180) * 111320, 110540];
/* The whole way, looked at every 4 m. Gives the stretches that matter, in order:
   { k, v, lvl (0 = fits, 1..3 as in stops), a, b (metres from the start), at: [lng, lat], end, loc }.
   A "deliveries only" street is fine at the two ends of a trip, never in between. */
const EDGE = 700, CROSS = 25; // CROSS: only passing a junction of such a street
function look(law, c, rig, t0 = Date.now(), secs = 0) {
  const far = 1.5, runs = new Map(), out = []; let total = 0; for (let i = 1; i < c.length; i++) { const [kx, ky] = kxy(c[i][1]); total += Math.hypot((c[i][0] - c[i - 1][0]) * kx, (c[i][1] - c[i - 1][1]) * ky); }
  // long trips: about 20 km at a time, so only the squares along the way are opened
  for (let i = 1, d = 0; i < c.length;) {
    const from = i, d0 = d; let w = 1e9, s = 1e9, e = -1e9, n = -1e9;
    for (; i < c.length && (i === from || d - d0 < 20000); i++) { const [kx, ky] = kxy(c[i][1]); d += Math.hypot((c[i][0] - c[i - 1][0]) * kx, (c[i][1] - c[i - 1][1]) * ky); for (const q of [c[i - 1], c[i]]) { w = Math.min(w, q[0]); e = Math.max(e, q[0]); s = Math.min(s, q[1]); n = Math.max(n, q[1]); } }
    const P = law.box(w, s, e, n).filter(p => p.k === UNDER || p.k === HEIGHT || (p.k !== BAN || rig.kind === 'truck') && stops(law, p, rig, t0) || (seasonal(p) && rig.kind === 'truck')); if (!P.length) continue;
    const [kx, ky] = kxy((s + n) / 2), find = finder(P, (s + n) / 2); let at = d0;
    for (let j = from; j < i; j++) {
      const a = c[j - 1], b = c[j], dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky, L = Math.hypot(dx, dy); if (L < .05) continue;
      for (let m = Math.min(2, L / 2); m < L; m += 4) {
        const q = [a[0] + (b[0] - a[0]) * m / L, a[1] + (b[1] - a[1]) * m / L];
        for (const p of find(q, dx, dy)) {
          const id = p.k + ':' + p.v + ':' + p.loc, r = runs.get(id), pos = at + m;
          if (r && pos - r.b < (p.k === UNDER || p.k === HEIGHT ? 25 : 60)) { r.b = pos; r.end = q; r.n++; continue; }
          const x = { k: p.k, v: p.v, loc: p.loc, p, a: pos, b: pos, at: q, end: q, n: 1 }; runs.set(id, x); out.push(x);
        }
      }
      at += L;
    }
  }
  for (const x of out) x.lvl = stops(law, x.p, rig, t0 + (total ? x.a / total : 0) * secs * 1000);
  let keep = out.filter(x => x.k === UNDER || x.k === HEIGHT || (x.lvl && (x.b - x.a > CROSS || x.k !== BAN))).sort((x, y) => x.a - y.a);
  // the "deliveries only" streets that lead away from the start, or up to the destination
  const soft = keep.filter(x => x.lvl === 1); let edge = 0; for (const x of soft) { if (x.a - edge > EDGE) break; x.near = 'start'; edge = Math.max(edge, x.b); }
  edge = total; for (const x of soft.slice().sort((x, y) => y.b - x.b)) { if (edge - x.b > EDGE) break; x.near = 'end'; edge = Math.min(edge, x.a); }
  // a plain "no trucks" sign on the very street of the start or the destination: only the sign says if a delivery may go there
  for (const x of keep) if (x.lvl === 2 && x.k === BAN && x.v === 0 && (x.a < 150 || x.b > total - 150)) { x.lvl = 3; x.home = 1; }
  // two carriageways above are one bridge
  keep = keep.filter((x, i) => x.k !== UNDER || !keep.some((y, j) => j < i && y.k === UNDER && x.a - y.b < 40 && x.a >= y.a));
  return { list: keep, total, bad: keep.filter(x => x.lvl === 2 || (x.lvl === 1 && !x.near)), soft: keep.filter(x => x.near), ask: keep.filter(x => x.lvl === 3), under: keep.filter(x => x.k === UNDER), tight: keep.filter(x => x.k === HEIGHT && !x.lvl && x.v - rig.h < 20) };
}
return { open, stops, finder, look, HEIGHT, WEIGHT, LENGTH, WIDTH, BAN, UNDER };
})();
