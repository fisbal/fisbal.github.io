/* GPS OS speed memory: how fast each road really goes, learned from your own drives.
   - Each direction of a road has its own memory: a jam towards the city never slows the way out.
   - A road is told from the one beside it by where it lies (12 m) and which way it runs (40°), so it needs no road name and
     works without a trip open. During a trip the position on the route is used, which is exact.
   - One drive counts once, however long it stood at the light. A speed is used after two drives around the same hour.
   - It holds seconds and metres, not an average of speeds: that gives the time a road really takes, red lights included.
   Only this device's own GPS feeds it, never a traffic service. This memory never leaves the device. */
(() => {
'use strict';
const S = window.gpsS; if (!S) return;
const KEY = 'gpsos.speeds', SIDE = 12, TURN = 40, DRIVES = 2, KEEP = 15, MAX_ROADS = 12000, MAX_TEXT = 1.2e6;
const KY = 110540, rad = Math.PI / 180, kx = lat => Math.cos(lat * rad) * 111320;
const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180);
const cell = (lng, lat) => Math.round(lat * 1800) + ':' + Math.round(lng * 1300); // ~60 m squares
const week = d => (d.getDay() % 6 === 0 ? 24 : 0);
const day = () => Math.floor(Date.now() / 864e5);
// cell → [[lng, lat, direction, last day used, { hour (24 more on weekends): [seconds, metres, drives] }], …]
let mem = {}, dirty = false;
try { const m = JSON.parse(localStorage.getItem(KEY)); if (m && typeof m === 'object' && !Array.isArray(m)) mem = m; } catch {}

/* metres sideways from a remembered road piece to a point. The direction halfway between the two is used: right on curves too */
function side(r, lng, lat, brg) {
  const mid = (r[2] + ((brg - r[2] + 540) % 360 - 180) / 2) * rad;
  return (lng - r[0]) * kx(lat) * Math.cos(mid) - (lat - r[1]) * KY * Math.sin(mid);
}
function near(lng, lat, brg) { // the remembered pieces of this road, this way, the closest first
  const x = Math.cos(brg * rad) * SIDE / kx(lat), y = -Math.sin(brg * rad) * SIDE / KY, cells = new Set([cell(lng, lat), cell(lng + x, lat + y), cell(lng - x, lat - y)]), out = [];
  for (const c of cells) for (const r of mem[c] || []) if (apart(r[2], brg) <= TURN) { const s = Math.abs(side(r, lng, lat, brg)); if (s <= SIDE) out.push([s, r]); }
  return out.length > 1 ? out.sort((a, b) => a[0] - b[0]) : out;
}
/* metres per second on this road, this way, around this hour. null = not known yet */
function at(lng, lat, brg, d = new Date()) {
  const h = d.getHours(), we = week(d); let t = 0, m = 0, n = 0;
  for (const [, r] of near(lng, lat, brg)) { // a road along the border of two squares is remembered in both: one drive stays one drive
    let k = 0;
    for (const [x, f] of [[h, 1], [(h + 23) % 24, 0.5], [(h + 1) % 24, 0.5]]) { const v = r[4][we + x]; if (v) { t += v[0] * f; m += v[1] * f; k += v[2]; } }
    n = Math.max(n, k);
  }
  return n >= DRIVES && t > 0 && m > 0 ? m / t : null;
}

/* ---------- learning while you drive ---------- */
let last = null, wait = 0, fast = 0, cur = null, brg = null, mark = null; const open = new Map(); // road pieces of the drive going on
const r1 = x => Math.round(x * 10) / 10;
function close(now, all) {
  for (const [r, p] of open) {
    if (!all && (r === cur || now - p.seen < 60e3)) continue; // the GPS wobbles over a border: still the same drive
    open.delete(r); if (p.m < 1) continue;
    if (!p.old) { const c = cell(r[0], r[1]); (mem[c] ||= []).push(r); }
    else { // the road's place gets surer with every drive
      const s = p.side / p.k * 0.25, a = r[2] * rad; r[0] = +(r[0] + s * Math.cos(a) / kx(r[1])).toFixed(6); r[1] = +(r[1] - s * Math.sin(a) / KY).toFixed(6);
    }
    const v = r[4][p.h] ||= [0, 0, 0];
    if (v[2] >= KEEP) { v[0] *= (KEEP - 1) / KEEP; v[1] *= (KEEP - 1) / KEEP; v[2] = KEEP - 1; } // old drives fade
    v[0] = r1(v[0] + p.t); v[1] = r1(v[1] + p.m); v[2]++; r[3] = day(); dirty = true;
  }
}
function add(lng, lat, b, m, t, when) {
  window.gpsShare?.road(lng, lat, b, m, t, when); // off for everyone, see share.js
  let r = null;
  // the piece being driven, also when it is new and not in the memory yet
  const c = cell(lng, lat);
  for (const [o, p] of open) if (p.c === c && apart(o[2], b) <= TURN && Math.abs(side(o, lng, lat, b)) <= SIDE) { r = o; break; }
  if (!r) {
    const old = near(lng, lat, b)[0]?.[1]; r = old || [+lng.toFixed(6), +lat.toFixed(6), Math.round(b) % 360, day(), {}];
    if (!open.has(r)) { const d = new Date(when); open.set(r, { t: 0, m: 0, side: 0, k: 0, old: !!old, c, h: week(d) + d.getHours() }); }
  }
  const p = open.get(r); p.t += t; p.m += m; p.side += side(r, lng, lat, b); p.k++; p.seen = when; cur = r;
}
const stop = () => { last = mark = brg = null; wait = 0; cur = null; };
function feed(p) {
  const now = p.t || Date.now();
  if (S.mode !== 'car' || p.est || p.pinned || (p.acc || 99) > 25) { stop(); return; }
  let lng = p.lng, lat = p.lat, on = false, b = null;
  if (S.nav && S.snapped && S.snapPt && !S.aside && !S.wrong && S.routeIdx != null) {
    const c = S.route?.geometry?.coordinates, i = S.routeIdx, q = S.snapPt, a = c?.[i], z = c?.[i + 1];
    if (a && z && Math.hypot((q[0] - lng) * kx(lat), (q[1] - lat) * KY) <= SIDE) {
      lng = q[0]; lat = q[1]; on = true; b = (Math.atan2((z[0] - a[0]) * kx(lat), (z[1] - a[1]) * KY) / rad + 360) % 360;
    }
  }
  const spd = p.spd == null || isNaN(p.spd) ? null : p.spd, was = last, dt = was ? (now - was.t) / 1000 : 0;
  if (was && dt < 0.3) return; // the same fix again
  last = { lng, lat, on, spd, t: now };
  if (!was || dt > 6) { wait = 0; cur = brg = null; mark = [lng, lat]; close(now); return; }
  const dx = (lng - was.lng) * kx(lat), dy = (lat - was.lat) * KY, d = Math.hypot(dx, dy);
  if (d / dt > 70 || on !== was.on && d > 40) { wait = 0; brg = null; mark = [lng, lat]; return; } // a jump, not a drive
  const m = on && was.on || spd == null || was.spd == null ? d : (spd + was.spd) / 2 * dt;
  if ((spd ?? d / dt) > 3.5) fast = now;
  if (m / dt < 0.7) { wait += dt; close(now); return; } // standing: counted once the car goes on
  // which way: the route, the step just made, or the phone's own answer. Crawling without one: over the last 8 m
  const mx = (lng - mark[0]) * kx(lat), my = (lat - mark[1]) * KY;
  if (d >= 4 || Math.hypot(mx, my) >= 8) { brg = d >= 4 ? (Math.atan2(dx, dy) / rad + 360) % 360 : (Math.atan2(mx, my) / rad + 360) % 360; mark = [lng, lat]; }
  if (b == null || !was.on) b = d >= 4 ? brg : p.hdg != null && !isNaN(p.hdg) ? p.hdg : wait ? null : brg;
  if (b == null) { if (wait) wait += dt; close(now); return; }
  // a long stop is parking, not a red light, and walking away with the app in car mode is not a slow road
  const parked = wait > (S.nav ? 150 : 90); if (parked && (spd ?? d / dt) <= 3.5) fast = 0;
  if (!S.nav && now - fast > 600e3) { wait = 0; close(now); return; }
  if (wait) { if (!parked) add(was.lng, was.lat, b, 0, wait, now); wait = 0; }
  const n = Math.max(1, Math.ceil(d / 15));
  for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; add(was.lng + (lng - was.lng) * f, was.lat + (lat - was.lat) * f, b, m / n, dt / n, now); }
  close(now);
}
let seen = null;
setInterval(() => { const p = S.pos; if (p && p !== seen) { seen = p; feed(p); } else close(Date.now()); }, 1000);

/* ---------- keeping it ---------- */
const all = () => Object.values(mem).reduce((n, l) => n + l.length, 0);
function trim(max) { // the roads not driven for the longest time go first
  const days = []; for (const l of Object.values(mem)) for (const r of l) days.push(r[3]);
  if (days.length <= max) return;
  days.sort((a, b) => b - a); const from = days[max - 1]; let left = max;
  for (const pass of [r => r[3] > from, r => r[3] === from]) for (const l of Object.values(mem)) for (const r of l) if (pass(r)) r[5] = left-- > 0;
  for (const c of Object.keys(mem)) { mem[c] = mem[c].filter(r => r[5]).map(r => r.slice(0, 5)); if (!mem[c].length) delete mem[c]; }
}
function save() {
  if (!dirty) return; dirty = false;
  try {
    trim(MAX_ROADS); let s = JSON.stringify(mem);
    if (s.length > MAX_TEXT) { trim(Math.floor(all() * MAX_TEXT / s.length * 0.9)); s = JSON.stringify(mem); }
    localStorage.setItem(KEY, s);
  } catch {}
}
setInterval(save, 60e3);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
window.addEventListener('pagehide', () => { close(Date.now(), true); save(); });

window.gpsSpeeds = { at, feed, save, end: () => { close(Date.now(), true); stop(); }, get count() { return all(); } };
})();
