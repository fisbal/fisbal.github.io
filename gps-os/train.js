/* GPS OS Train mode, for passengers.
   The railway lines and the stations come from the map pieces the app already uses (zoom 12: every main line, with the
   station names), so it works from the saved maps too, without internet. The train is put on its own track, the coaches
   follow the curves behind it, and the next stations of the line come with their distance and an estimated time.
   A tap on a station is a wake-up: voice, vibration and a message before the train gets there.
   window.gpsTrain; the 3D train itself is drawn by car3d.js, the camera and the marker by app.js. */
(() => {
const S = window.gpsS, map = window.gpsMap, $ = id => document.getElementById(id);
if (!S || !map) return;
const L = window.gpsL || (a => a);
const KY = 110540, kx = p => Math.cos(p[1] * Math.PI / 180) * 111320;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY);
const brgOf = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;
const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const fmt = m => m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 9950 ? 0 : 1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const mins = s => s < 3570 ? Math.max(1, Math.round(s / 60)) + ' min' : Math.floor(Math.round(s / 60) / 60) + ' h ' + String(Math.round(s / 60) % 60).padStart(2, '0');

/* ---------- reading one map piece: railway lines and stations only ---------- */
const Z = 12, N2 = 2 ** Z;
function read(b, tx, ty) {
  let p = 0; const lines = [], stops = [], runs = [], td = new TextDecoder();
  const vi = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c >= 128); return v; };
  const fields = (end, fn) => { while (p < end) { const t = vi(), w = t & 7, s = p; fn(t >> 3, w); if (p === s) { if (w === 0) vi(); else if (w === 1) p += 8; else if (w === 2) { const l = vi(); p += l; } else p += 4; } } };
  const span = () => { const l = vi(), s = p; p += l; return [s, p]; }, str = () => { const [s, e] = span(); return td.decode(b.subarray(s, e)); }, zz = n => (n >>> 1) ^ -(n & 1);
  fields(b.length, (f, w) => {
    if (f !== 3 || w !== 2) return;
    const [ls, le] = span(); p = ls; let name = '', ext = 4096; const keys = [], vals = [], feats = [];
    fields(le, g => {
      if (g === 1) { name = str(); if (!/^(transportation|poi|aeroway)$/.test(name)) p = le; }
      else if (g === 3) keys.push(str()); else if (g === 5) ext = vi(); else if (g === 2) feats.push(span());
      else if (g === 4) { const [s, e] = span(); p = s; let v = null; fields(e, h => { if (h === 1) v = str(); else if (h === 4 || h === 5) v = vi(); else if (h === 6) v = zz(vi()); else if (h === 7) v = vi(); }); vals.push(v); p = e; }
    });
    p = le; if (!/^(transportation|poi|aeroway)$/.test(name)) return;
    const at = (x, y) => [(tx + x / ext) / N2 * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + y / ext) / N2))) * 180 / Math.PI];
    for (const [fs, fe] of feats) {
      p = fs; const t = {}; let geo = null, type = 0;
      fields(fe, g => { if (g === 2) { const [s, e] = span(); p = s; while (p < e) { const k = vi(), v = vi(); t[keys[k]] = vals[v]; } } else if (g === 3) type = vi(); else if (g === 4) geo = span(); });
      const rail = name === 'transportation', air = name === 'aeroway'; if (!geo || (air ? t.class !== 'runway' || type !== 2 : rail ? t.class !== 'rail' : t.class !== 'railway' || !/^(station|halt)$/.test(t.subclass || ''))) { p = fe; continue; }
      p = geo[0]; let x = 0, y = 0, l = null; const parts = [];
      while (p < geo[1]) { const c = vi(), id = c & 7; if (id === 7) continue; for (let i = c >> 3; i > 0; i--) { x += zz(vi()); y += zz(vi()); if (id === 1) parts.push(l = []); l.push(at(x, y)); } }
      p = fe;
      if (air) { for (const c of parts) if (c.length > 1 && dist(c[0], c[c.length - 1]) > 300) runs.push(c); continue; }
      if (!rail) { const n = L(t.name || t['name:latin'], t['name:fr'] || t.name || t['name:latin']); if (n && parts[0]) stops.push({ n, at: parts[0][0] }); continue; }
      for (const c of parts) if (c.length > 1) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of c) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); } lines.push({ c, b: [x0, y0, x1, y1], pr: t }); }
    }
  });
  return { lines, stops, runs };
}
const T = new Map(); // "x/y" -> { lines, stops } | { wait } | { bad, t }
const tileOf = p => [Math.floor((p[0] + 180) / 360 * N2), Math.floor((1 - Math.asinh(Math.tan(p[1] * Math.PI / 180)) / Math.PI) / 2 * N2)];
function source() { for (const id of Object.keys(map.style?.sourceCaches || map.style?.tileManagers || {})) { const u = map.getSource(id)?.tiles?.[0]; if (u && /openfreemap\.org\/planet\//.test(u)) return u.replace('gpsos://', 'https://'); } return 'https://tiles.openfreemap.org/planet/_/{z}/{x}/{y}.pbf'; }
let ver = 0; // goes up when a piece arrives
function piece(p) {
  const [x, y] = tileOf(p), k = x + '/' + y, h = T.get(k);
  if (h && (h.lines || h.wait || performance.now() - h.t < 15000)) return h.lines ? h : null;
  T.set(k, { wait: true });
  const url = source().replace('{z}', Z).replace('{x}', x).replace('{y}', y);
  (window.gpsWorld ? gpsWorld.load(url) : fetch(url).then(r => r.arrayBuffer()).then(b => new Uint8Array(b)))
    .then(b => { T.set(k, read(b instanceof Uint8Array ? b : new Uint8Array(b), x, y)); ver++; if (T.size > 60) for (const q of T.keys()) { if (T.size <= 40) break; if (T.get(q).lines) T.delete(q); } })
    .catch(() => T.set(k, { bad: true, t: performance.now() }));
  return null;
}

/* ---------- the track ---------- */
function near(c, p, a = 0, z = c.length - 1) {
  const k = kx(p); let b = null;
  for (let i = Math.max(0, a); i < Math.min(z, c.length - 1); i++) {
    const ax = (c[i][0] - p[0]) * k, ay = (c[i][1] - p[1]) * KY, dx = (c[i + 1][0] - c[i][0]) * k, dy = (c[i + 1][1] - c[i][1]) * KY, q = dx * dx + dy * dy; if (!q) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)), d = Math.hypot(ax + t * dx, ay + t * dy);
    if (!b || d < b.d) b = { d, i, t, pt: [c[i][0] + t * (c[i + 1][0] - c[i][0]), c[i][1] + t * (c[i + 1][1] - c[i][1])], brg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
  }
  return b;
}
const close = (l, p, m) => { const w = m / kx(p), h = m / KY; return l.b[2] > p[0] - w && l.b[0] < p[0] + w && l.b[3] > p[1] - h && l.b[1] < p[1] + h; };
// the way a line goes over its next 40 m from a point, and how much of it is left (up to 40 m)
function lead(c, m, dir) { let p = m.pt, i = m.i, left = 40; while (left > 0) { const j = dir > 0 ? i + 1 : i; if (j < 0 || j >= c.length) break; const d = dist(p, c[j]); if (d >= left) { const f = left / d; p = [p[0] + (c[j][0] - p[0]) * f, p[1] + (c[j][1] - p[1]) * f]; left = 0; break; } left -= d; p = c[j]; i += dir; } return { brg: brgOf(m.pt, p), len: 40 - left }; }
/* Follow the track from the end of a trace: line after line, always the straightest way on (a train does not turn). */
function extend(tr, want) {
  for (let n = 0; tr.len < want && n < 400; n++) {
    const { l, dir } = tr, c = l.c; let last = tr.pts[tr.pts.length - 1];
    for (let j = dir > 0 ? tr.i + 1 : tr.i; j >= 0 && j < c.length; j += dir) { const d = dist(last, c[j]); if (d > 0.3) { tr.brg = brgOf(last, c[j]); tr.len += d; tr.pts.push(last = c[j]); } tr.i = dir > 0 ? j : j - 1; if (tr.len >= want + 3000) return true; }
    const a = tr.brg * Math.PI / 180, on = [last[0] + Math.sin(a) * 25 / kx(last), last[1] + Math.cos(a) * 25 / KY], A = piece(last), B = piece(on);
    if (!A || !B) return false; // the next piece of map is on its way
    let best = null;
    for (const R of [7, 25]) { if (best) break; // a second, wider look: the map can have a small hole in a line
     for (const q of A === B ? [A] : [A, B]) for (const x of q.lines) {
      if (x === l || !close(x, last, R + 1)) continue;
      const m = near(x.c, last); if (!m || m.d > R) continue;
      for (const w of [1, -1]) { const g = lead(x.c, m, w); if (g.len < 1.5) continue; const t = apart(g.brg, tr.brg); if (t > (R > 7 ? 15 : g.len < 12 ? 45 : 32)) continue;
        const s = t + m.d * 2 + (x.pr.service ? 25 : 0) - (g.len < 40 ? 0 : 3); if (!best || s < best.s) best = { s, x, m, w }; }
     } }
    if (!best || (tr.seen.get(best.x) || 0) > 2) { tr.end = true; return true; }
    tr.seen.set(best.x, (tr.seen.get(best.x) || 0) + 1); tr.l = best.x; tr.dir = best.w; tr.i = best.m.i;
  }
  return true;
}
const trace = (l, m, dir) => ({ l, dir, i: m.i, pts: [m.pt], len: 0, brg: dir > 0 ? m.brg : (m.brg + 180) % 360, seen: new Map([[l, 1]]) });
const AHEAD = 40000, FAR = 250000, BEHIND = 500; // more than 40 km only while few stations are known
let P = null; // the track under and ahead of the train: { c, cum, s, i, fw, bw, stops }
function lay(l, m, dir, guess) {
  const fw = trace(l, m, dir), bw = trace(l, m, -dir); extend(bw, BEHIND); extend(fw, 4000);
  P = { fw, bw, guess, off: 0, back: 0, drift: 0, stops: [], sig: '' }; build();
}
function build() { const at0 = P.fw.pts[0], b = P.bw.pts.slice(1).reverse(); P.c = b.concat(P.fw.pts); P.nb = b.length; P.n = P.fw.pts.length; P.cum = [0]; for (let i = 1; i < P.c.length; i++) P.cum.push(P.cum[i - 1] + dist(P.c[i - 1], P.c[i])); if (P.s == null) { P.s = P.cum[P.nb]; P.i = P.nb; } P.at0 = at0; }
function grow() { // called at each GPS fix: more track ahead, and what is far behind is forgotten
  if (P.bw.len < BEHIND && !P.bw.end && P.bw.pts.length < 900) { const n = P.bw.pts.length; extend(P.bw, BEHIND); if (P.bw.pts.length > n) { const at = P.c[P.i], f = P.s - P.cum[P.i]; build(); P.i = Math.max(0, P.c.indexOf(at)); P.s = P.cum[P.i] + f; } }
  if (!P.fw.end && P.cum[P.cum.length - 1] - P.s < (P.stops.filter(x => x.s > P.s).length < 5 ? FAR : AHEAD)) { const n = P.fw.pts.length; extend(P.fw, P.fw.len + 12000); for (let i = n; i < P.fw.pts.length; i++) { P.cum.push(P.cum[P.cum.length - 1] + dist(P.c[P.c.length - 1], P.fw.pts[i])); P.c.push(P.fw.pts[i]); } }
  if (P.s > 6000) { let k = 0; while (P.cum[k + 1] < P.s - 1500) k++; const o = P.cum[k]; P.c = P.c.slice(k); P.cum = P.cum.slice(k).map(v => v - o); P.s -= o; P.i -= k; P.bw.end = true; P.stops.forEach(x => { x.s -= o; }); }
}
const avg = { v: 0, t: 0 }; // average speed of the last minutes, stops included: the base of the arrival times
function match(me) {
  const v = S.pos.spd || 0, h = S.pos.hdg, dir = h != null && !Number.isNaN(h) && v > 2 ? h : null, tol = Math.max(28, Math.min(70, (S.pos.acc || 10) * 1.6)), now = performance.now();
  if (S.pos.spd != null) { const dt = avg.t ? Math.min(20, (now - avg.t) / 1000) : 0; avg.v += (v - avg.v) * (1 - Math.exp(-dt / (v > avg.v ? 45 : 150))); } avg.t = now;
  if (P) {
    let a = P.i, z = P.i; while (a > 0 && P.cum[a] > P.s - 400) a--; while (z < P.c.length - 1 && P.cum[z] < P.s + 1200 + v * 20) z++;
    const m = near(P.c, me, a, z + 1), turn = m && dir != null ? apart(m.brg, dir) : 0;
    P.back = turn > 115 ? P.back + 1 : 0; P.off = !m || m.d > tol || (turn > 45 && turn <= 115) ? P.off + 1 : 0;
    // a line that leaves ours: the GPS slowly slides off, and another track is clearly closer
    P.drift = m && m.d > 11 && dir != null && (S.pos.acc || 99) < 20 ? P.drift + 1 : 0;
    if (P.back >= (P.guess ? 1 : 3)) { const q = find(me, dir, tol); if (q) lay(q.l, q.m, q.dir); else P = null; }
    else if (P.off >= 3 || P.drift >= 4) { const q = find(me, dir ?? m?.brg ?? S.heading, tol); if (q && (P.off >= 3 || q.m.d < m.d - 6)) lay(q.l, q.m, q.dir); else if (P.off >= 3) P = null; else P.drift = 0; }
    else if (m && m.d <= tol) { if (dir != null) P.guess = false; const s = P.cum[m.i] + dist(P.c[m.i], m.pt);
      if (!(v < 0.5 && Math.abs(s - P.s) < 25)) { P.i = m.i; P.s = s; grow(); return hold(m); } } // at a station the GPS wanders: the train does not
    if (P) { grow(); const at = put(P.s); return hold({ pt: at.pt, i: P.i, brg: at.brg, d: 0 }); }
  }
  const q = find(me, dir, dir == null ? Math.max(45, tol) : tol); if (!q) return null;
  lay(q.l, q.m, q.dir, dir == null); const at = put(P.s); return hold({ pt: at.pt, i: P.i, brg: at.brg, d: q.m.d });
}
const hold = m => ({ pt: m.pt, i: m.i, brg: m.brg, d: m.d, c: P.c, dir: 1, off: 0, held: true, pr: { class: 'rail' } });
function find(me, dir, tol) {
  const q = piece(me); if (!q) return null; let best = null; const hint = dir ?? S.heading;
  for (const l of q.lines) { if (!close(l, me, tol)) continue; const m = near(l.c, me); if (!m || m.d > tol) continue;
    let t = hint == null ? 0 : apart(m.brg, hint); const back = t > 90; if (back) t = 180 - t; if (dir != null && t > 40) continue;
    const s = m.d + (dir != null ? t / 3 : 0) + (l.pr.service ? 12 : 0); if (!best || s < best.s) best = { s, l, m, dir: back ? -1 : 1 }; }
  return best;
}
// a point of the track, by its distance along it (straight on past either end)
function put(s, i = P.i) {
  const { c, cum } = P, n = c.length - 1; while (i > 0 && cum[i] > s) i--; while (i < n - 1 && cum[i + 1] <= s) i++;
  const f = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1); return { pt: [c[i][0] + (c[i + 1][0] - c[i][0]) * f, c[i][1] + (c[i + 1][1] - c[i][1]) * f], brg: brgOf(c[i], c[i + 1]), i };
}
/* Where each vehicle of the train stands: cars = [[metres behind the nose of the train, half the distance between its two
   bogies]]. Each one rests on the track with both ends, so the train bends through the curves. */
function pose(lng, lat, hdg, cars) {
  const p = [lng, lat]; let s = null, i = 0;
  if (P && P.c.length > 1) { let a = P.i, z = P.i; while (a > 0 && P.cum[a] > P.s - 600) a--; while (z < P.c.length - 1 && P.cum[z] < P.s + 1800) z++; const m = near(P.c, p, a, z + 1); if (m && m.d < 40) { i = m.i; s = P.cum[i] + dist(P.c[i], m.pt); } }
  return cars.map(([back, half]) => {
    if (s == null) { const a = hdg * Math.PI / 180; return { pt: [lng - Math.sin(a) * back / kx(p), lat - Math.cos(a) * back / KY], hdg, h: 0, tilt: 0 }; }
    const A = put(s - back + half, i).pt, B = put(s - back - half, i).pt, hA = height(A), hB = height(B);
    return { pt: [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], hdg: brgOf(B, A), h: (hA + hB) / 2, tilt: Math.atan2(hA - hB, 2 * half) };
  });
}
/* Which cars go under a road bridge? Each one on its own: the locomotive can be out on the other side while the last coach
   is still before it, and a car up on its own railway bridge is never hidden by a road beside or below it. */
function hidden(lng, lat, hdg, cars, at) {
  if (!window.gpsDeckAt || !window.gpsRoads3d?.on) { const f = !!window.gpsFlatOver && !window.gpsRoads3d?.on; return at.map(q => f && window.gpsFlatOver(q.pt[0], q.pt[1])); }
  const D = []; for (let d = -60; d <= (cars[cars.length - 1]?.[0] || 0) + 60; d += 6) D.push([d, 1]);
  const up = pose(lng, lat, hdg, D).map(q => { const h = window.gpsDeckAt(q.pt[0], q.pt[1], null); return h > 2.5 && h > q.h + 2; });
  return cars.map(([back, half]) => D.some(([d], i) => up[i] && Math.abs(d - back) < half + 45));
}
// the raised track of a 3D railway bridge and its embankments (roads3d.js), 0 on the ground
function height(p) {
  const R = window.gpsRoads3d?.on && window.gpsRailH; if (!R || !R.length) return 0; const k = kx(p); let d1 = 7, h1 = 0;
  for (const q of R) { const y = (q[1] - p[1]) * KY; if (y > 7 || y < -7) continue; const d = Math.hypot((q[0] - p[0]) * k, y); if (d < d1) { d1 = d; h1 = q[2]; } }
  return h1;
}

/* ---------- stations ahead ---------- */
function stations() {
  if (!P) return []; const sig = ver + '|' + P.c.length + '|' + P.fw.end; 
  if (P.sig !== sig) { P.sig = sig; const c = P.c; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of c) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    const out = [], end = c[c.length - 1];
    for (const t of T.values()) for (const st of t.stops || []) { if (st.at[0] < x0 - 0.004 || st.at[0] > x1 + 0.004 || st.at[1] < y0 - 0.003 || st.at[1] > y1 + 0.003) continue;
      const m = near(c, st.at); if (!m || m.d > (P.fw.end && dist(end, st.at) < 350 ? 350 : 110)) continue; const s = P.cum[m.i] + dist(c[m.i], m.pt);
      if (!out.some(o => o.n === st.n && Math.abs(o.s - s) < 900)) out.push({ n: st.n, at: st.at, s }); }
    P.stops = out.sort((a, b) => a.s - b.s); }
  return P.stops;
}
const secs = d => avg.v > 4 ? d / Math.max(avg.v, (S.pos?.spd || 0) * 0.6, 6) : null;
function next(max = 6) { if (!P) return []; return stations().filter(x => x.s > P.s - ((S.pos?.spd || 0) < 4 ? 150 : 15)).slice(0, max).map(x => { const d = Math.max(0, x.s - P.s); return { ...x, d, t: secs(d) }; }); }

/* ---------- the card of Train mode (freedrive.js calls it) ---------- */
const box = document.createElement('div'); box.id = 'trainStops'; box.hidden = true; $('freeNear')?.after(box);
const set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
let shown = [];
function card(me) {
  const l = next(), v = S.pos?.spd || 0, here = l[0] && l[0].d < 180 && v < 4 ? l[0] : null, a = l[0], waiting = !P && !T.get(tileOf(me).join('/'))?.lines;
  set('freeRoad', a ? a.n : P ? L('On the tracks', 'Sur la voie ferrée') : waiting ? L('Looking for the tracks…', 'Recherche de la voie ferrée…') : L('No track here', 'Aucune voie ferrée ici'));
  set('freeNext', here ? L('You are at the station', 'Vous êtes à la gare') : a ? L('Next station · ', 'Prochaine gare · ') + fmt(a.d) + (a.t != null ? L(' · about ', ' · environ ') + mins(a.t) : '') : P ? L('No station close ahead', 'Aucune gare proche devant') : waiting ? '' : L('Your train shows as soon as you are on one', 'Votre train apparaît dès que vous êtes à bord'));
  $('freeNext').hidden = !$('freeNext').textContent; $('freeRef').hidden = true;
  const q = l.slice(0, 6), same = q.length === shown.length && q.every((x, i) => x.n === shown[i].n);
  if (!same) { box.textContent = ''; q.forEach(() => { const b = document.createElement('button'), i = document.createElement('i'), n = document.createElement('b'), s = document.createElement('span'); b.type = 'button'; b.append(i, n, s); box.append(b); }); }
  shown = q; box.hidden = !q.length;
  q.forEach((x, k) => { const b = box.children[k], on = !!wake && wake.n === x.n, [i, n, s] = b.children, t = x.t != null ? mins(x.t) : fmt(x.d);
    if (i.textContent !== (on ? '🔔' : '🚉')) i.textContent = on ? '🔔' : '🚉'; if (n.textContent !== x.n) n.textContent = x.n; if (s.textContent !== t) s.textContent = t;
    if (b.getAttribute('aria-pressed') !== String(on)) { b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', L('Wake me before ', 'Me réveiller avant ') + x.n); } });
}

/* ---------- wake me before my station ---------- */
let wake = null;
box.addEventListener('click', e => { const b = e.target.closest('button'), x = b && shown[[...box.children].indexOf(b)]; if (!x) return;
  if (wake?.n === x.n) { wake = null; window.gpsToast?.(L('Wake-up off', 'Réveil annulé'), 2200); }
  else { wake = { n: x.n, at: x.at, rang: 0, t: 0 }; window.gpsToast?.(L(`I will wake you before ${x.n}. Keep the app open.`, `Je vous réveille avant ${x.n}. Gardez l’appli ouverte.`), 4500); }
  window.gpsFree?.tick(true); });
setInterval(() => {
  if (!wake || !S.pos) return; if (!aboard() && !window.gpsFree?.state.resume) { wake = null; return; }
  const x = P && stations().find(q => q.n === wake.n), d = x ? x.s - P.s : dist([S.pos.lng, S.pos.lat], wake.at), t = secs(d);
  if (d < -400) { wake = null; return; }
  if (!wake.rang && !(d < 1800 || (t != null && t < 150))) return;
  if (Date.now() - wake.t < 9000) return; wake.t = Date.now(); wake.rang++;
  const msg = L(`Get ready, ${wake.n} is coming up`, `Préparez-vous, ${wake.n} approche`);
  window.gpsSay?.(msg); try { navigator.vibrate?.([500, 200, 500, 200, 900]); } catch {} window.gpsToast?.('🔔 ' + msg, 8000);
  if (wake.rang >= 3) { wake = null; window.gpsFree?.tick(true); }
}, 1000);

/* ---------- the tracks up close: a bed of stones, sleepers and two steel rails (real width, 1.435 m) ----------
   Only main map lines on the ground; the 3D bridges have their own rails (roads3d.js), and slow phones keep the simple line. */
const MINE = ['rail-bed', 'rail-ties', 'rail-steel'], FROM = 15.6;
function tracks() {
  if (!map.getStyle?.()) return;
  const want = S.style !== 'satellite' && S.style !== 'hybrid' && !((window.gpsPerf?.level || 0) > 1), have = !!map.getLayer(MINE[0]);
  try {
    const old = map.getStyle().layers.filter(l => l.type === 'line' && /_rail/.test(l.id) && !/^(tunnel|bridge)/.test(l.id) && l['source-layer'] === 'transportation'); if (!old.length) return;
    if (want === have) return;
    for (const l of old) map.setLayerZoomRange(l.id, l.minzoom || 0, want ? FROM : 24);
    if (!want) { for (const id of MINE) map.removeLayer(id); return; }
    const N = S.style === 'neon', kpx = 2 ** 14 / (78271.517 * Math.cos(map.getCenter().lat * Math.PI / 180)), w = (m, least = 0) => ['interpolate', ['exponential', 2], ['zoom'], 14, Math.max(least, m * kpx), 22, m * kpx * 256];
    const all = map.getStyle().layers, last = all.findIndex(l => l.id === old[old.length - 1].id), before = all[last + 1]?.id;
    const add = (id, paint, minzoom) => map.addLayer({ id, type: 'line', source: old[0].source, 'source-layer': 'transportation', minzoom, filter: ['all', ['==', ['get', 'class'], 'rail'], ['!', ['has', 'brunnel']]], layout: { 'line-join': 'round', 'line-cap': 'butt' }, paint }, before);
    add('rail-bed', { 'line-color': N ? '#262b38' : '#9b958a', 'line-width': w(3.6, 0.8) }, FROM);
    add('rail-ties', { 'line-color': N ? '#4a5268' : '#6a6259', 'line-width': w(2.5), 'line-dasharray': [0.14, 0.24], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16.8, 0, 17.4, 1] }, 16.8);
    add('rail-steel', { 'line-color': N ? '#b4bfe2' : '#4b4f57', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 15.6, 0.7, 17, 0.8, 22, 0.12 * kpx * 256], 'line-gap-width': w(1.435) }, FROM);
  } catch (e) { console.warn('tracks', e); }
}
map.on('style.load', () => setTimeout(tracks, 60)); if (map.isStyleLoaded?.()) tracks(); else map.once('load', tracks);
addEventListener('gps-perf', tracks);

/* ---------- somebody else's train (trains.js): the same track following, on a path of its own ---------- */
function other(at, hdg, ahead) { // null: no track there, or its piece of map is still on its way
  const mine = P; P = null;
  try { const q = find(at, hdg, 90); if (!q) return null; lay(q.l, q.m, q.dir); const all = extend(P.fw, ahead); build(); P.all = all; P.s = P.cum[P.nb]; P.i = P.nb; return P; } finally { P = mine; }
}
// where its cars are now, d metres further along that path, and which of them are under a road bridge
function otherPose(Q, d, cars) {
  const mine = P; P = Q;
  try { Q.s = Math.min(Q.cum[Q.cum.length - 1], Q.cum[Q.nb] + d); const h = put(Q.s, Q.nb); Q.i = h.i; const at = pose(h.pt[0], h.pt[1], h.brg, cars); return { pt: h.pt, brg: h.brg, at, low: hidden(h.pt[0], h.pt[1], h.brg, cars, at) }; } finally { P = mine; }
}

/* ---------- waiting at a station or an airport (depot.js) ---------- */
const probe = (me, dir) => !!find(me, dir, Math.max(14, Math.min(28, (S.pos.acc || 10) * 1.2))); // narrow: many streets run beside a track
const bad = at => !!T.get(tileOf(at).join('/'))?.bad;
let BT = null;
// the train on the track of a station: 'wait' while the map comes, null when no track is there, else { pt, brg }
function berth(at) {
  if (!BT || BT.at !== at || BT.P !== P) {
    const q = piece(at); if (!q) return bad(at) ? 'bad' : 'wait'; let best = null;
    for (const l of q.lines) { if (!close(l, at, 260)) continue; const m = near(l.c, at); if (!m || m.d > 260) continue; const s = m.d + (l.pr.service ? 40 : 0); if (!best || s < best.s) best = { s, l, m }; }
    if (!best) return null; lay(best.l, best.m, 1); BT = { at, P, l: best.l, m: best.m, t: performance.now() };
  }
  const a = extend(P.bw, BEHIND), b = extend(P.fw, BEHIND); if (!(a && b) && performance.now() - BT.t < 6000) return 'wait';
  if (P.fw.len < 180 && P.bw.len > P.fw.len + 100) { lay(BT.l, BT.m, -1); extend(P.bw, BEHIND); extend(P.fw, BEHIND); } // the end of the line: it faces the way out
  P.s = null; build(); const end = P.cum[P.cum.length - 1]; P.s = Math.max(2, Math.min(end - 4, Math.max(P.cum[P.nb] + 45, Math.min(110, end - 4)))); const r = put(P.s, 0); P.i = r.i; BT.P = P; return r;
}
// a station whose tracks run under its own roof or under other buildings: the train comes out into the open, up to 600 m further on
function outside(len) {
  if (!P || !P.c.length) return null; const near1 = P.c[P.i], src = Object.keys(map.style?.sourceCaches || map.style?.tileManagers || {}).find(id => /openfreemap\.org\/planet/.test(map.getSource(id)?.tiles?.[0] || '')) || 'openmaptiles', rings = [];
  for (const f of map.querySourceFeatures(src, { sourceLayer: 'building' })) for (const g of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : []) {
    const r = g[0]; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of r) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); } if (dist([Math.max(x0, Math.min(x1, near1[0])), Math.max(y0, Math.min(y1, near1[1]))], near1) < 900) rings.push({ r, x0, y0, x1, y1 }); }
  const roof = p => rings.some(({ r, x0, y0, x1, y1 }) => { if (p[0] < x0 || p[0] > x1 || p[1] < y0 || p[1] > y1) return false; let on = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) on = !on; return on; });
  const end = P.cum[P.cum.length - 1] - 4, under = new Map(), is = s => { const k = Math.round(s / 6); if (!under.has(k)) under.set(k, roof(put(Math.max(0, k * 6)).pt)); return under.get(k); };
  for (let s = P.s; s <= Math.min(end, P.s + 600); s += 6) { let hit = false; for (let b = 0; b <= len && !hit; b += 6) hit = is(s - b); if (!hit) { const r = put(s); P.s = s; P.i = r.i; return r; } }
  return null; // underground, or a hall longer than that: it stays where the station is
}
// a plane lined up on the longest runway of an airport
function runway(at) {
  const [x, y] = tileOf(at), all = []; let open = 0;
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const p = [(x + dx + 0.5) / N2 * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + dy + 0.5) / N2))) * 180 / Math.PI], q = piece(p); if (!q) { if (!bad(p)) open++; else if (!dx && !dy) return 'bad'; continue; } for (const c of q.runs) if (dist(c[0], at) < 5000) all.push(c); }
  if (open) return 'wait'; let best = null; for (const c of all) { const len = dist(c[0], c[c.length - 1]); if (!best || len > best.len) best = { len, c }; }
  if (!best) return null; const a = best.c[0], z = best.c[best.c.length - 1], f = 90 / best.len; return { pt: [a[0] + (z[0] - a[0]) * f, a[1] + (z[1] - a[1]) * f], brg: brgOf(a, z), len: best.len };
}

/* ---------- are you on a train now? ---------- */
const riding = () => S.nav && (S.mode === 'train' || S.mode === 'transit') && window.gpsModes?.riding?.() === 'train';
const aboard = () => (S.mode === 'train' && S.free && !S.nav) || !!riding();
const isTrain = () => aboard(); // the marker is a train (before a trip it is you, on foot; depot.js puts the train at its station)
window.gpsTrain = { aboard, isTrain, other, otherPose, match, probe, berth, outside, runway, pose, hidden, height, card, next, stations, reset: () => { P = null; avg.v = 0; avg.t = 0; }, hide: () => { box.hidden = true; shown = []; box.textContent = ''; }, get path() { return P; }, get wake() { return wake; }, tiles: T, read };
})();
