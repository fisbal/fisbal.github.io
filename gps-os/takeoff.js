/* GPS OS: take-off and landing.
   1. The show: from the flight's card, or while your plane waits at the airport, one tap and the plane rolls down the real runway,
      takes off, flies the arc and lands on the runway of the other airport (about 35 seconds; a tap closes it).
   2. The real flight: the nose goes up or down with the height the phone's GPS gives, and the map stays close near the ground.
   window.gpsShow; car3d.js draws the plane with st.fly = { h: metres above the ground, pitch, roll }. */
(() => {
const S = window.gpsS, map = window.gpsMap, $ = id => document.getElementById(id);
if (!S || !map || !window.gpsTrain || !window.gpsModes) return;
const L = window.gpsL || (a => a), R = Math.PI / 180, KY = 110540, kx = p => Math.cos(p[1] * R) * 111320;
const go = (p, brg, m) => [p[0] + Math.sin(brg * R) * m / kx(p), p[1] + Math.cos(brg * R) * m / KY];
const brgOf = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY) / R + 360) % 360;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, f) => a + (b - a) * f, soft = x => (x = clamp(x, 0, 1), x * x * (3 - 2 * x)), softer = x => (x = clamp(x, 0, 1), x * x * x * (x * (6 * x - 15) + 10));
const turn = (a, b) => ((b - a + 540) % 360) - 180;

/* ---------- the show ---------- */
let X = null;
const T1 = 14, T2 = 9, T3 = 13, ROLL = 7.5; // seconds: take-off, the way over, landing
async function strip(at, brg, ms) { // the runway comes with its piece of map; without it (no signal) the middle of the airport and the way of the flight
  for (const t0 = performance.now(); ;) { let r = null; try { r = gpsTrain.runway(at); } catch {} if (r && r.pt) return { pt: r.pt, brg: r.brg, len: r.len || 2500 };
    if (r !== 'wait' || performance.now() - t0 > ms) return { pt: go(at, brg, -1200), brg, len: 2500, rough: true }; await new Promise(q => setTimeout(q, 250)); }
}
// where the plane is: seconds since the start of each part
function takeoff(t) {
  const D = Math.min(1500, X.a.len * 0.6), v = 2 * D / ROLL, up = Math.max(0, t - ROLL), s = t < ROLL ? D * (t / ROLL) ** 2 : D + v * up, h = up < 2 ? 11 * up * up : 44 + 44 * (up - 2) + 7 * (up - 2) ** 2;
  return { pt: go(X.a.pt, X.a.brg, s), brg: X.a.brg, h, pitch: 13 * soft((t - ROLL + 0.9) / 1.6) };
}
function landing(t) { // three degrees down, nose up a little before the wheels touch, then the brakes
  const touch = 7.5, v = 330, down = Math.min(500, X.b.len * 0.18), left = touch - t, far = Math.max(0, left), run = Math.min(1500, X.b.len * 0.6), k = clamp(-left / (T3 - touch), 0, 1);
  return { pt: go(X.b.pt, X.b.brg, left > 0 ? down - v * far : down + run * (1 - (1 - k) ** 2)), brg: X.b.brg, h: far > 1 ? 9 + (far - 1) * 24 : 9 * far * far, pitch: left > 0 ? mix(4.5, -2, soft((left - 1.2) / 1.6)) : 4.5 * (1 - soft(-left / 1.3)) };
}
const near = h => clamp(17 - Math.log2(1 + h / 45) * 1.15, 11, 17); // the higher, the wider the view
function frame(now) {
  if (!X) return; X.raf = requestAnimationFrame(frame); const gap = window.gpsPerf?.gap || 0; if (gap && now - X.last < gap - 6) return;
  const dt = Math.min(0.1, (now - X.last) / 1000); X.last = now; if (!X.wait) { let r = 1; if (X.part === 1 && X.t > T1 + T2 * 0.8 && X.held < 5 && !map.areTilesLoaded()) { r = 0.3; X.held += dt; } X.t += dt * r; } // a slow phone sees all of it, only longer; the map of the other airport gets a moment to load
  let q, z, p, b, part; const t = X.t;
  if (t < T1) { part = 0; q = takeoff(t); z = near(q.h); p = 62; b = q.brg - 32 * soft((t - 2) / 7); }
  else if (t < T1 + T2) { part = 1; const u = (t - T1) / T2, e = softer(u) * (X.way.length - 1), i = Math.min(X.way.length - 2, Math.floor(e)), f = e - i, A = X.way[i], B = X.way[i + 1], w = brgOf(A, B), zoom = Math.abs(2 * u - 1) ** 2.2;
    const edge = u < 0.5 ? [X.a.brg, soft(u / 0.16)] : [X.b.brg, soft((1 - u) / 0.16)]; q = { pt: [mix(A[0], B[0], f), mix(A[1], B[1], f)], brg: edge[0] + turn(edge[0], w) * edge[1], h: X.top * (u < 0.5 ? 1 - soft(u / 0.2) : 0) + X.app * (u > 0.5 ? 1 - soft((1 - u) / 0.2) : 0), pitch: u < 0.5 ? 13 * (1 - soft(u / 0.25)) : -2 * soft((u - 0.75) / 0.2) };
    z = mix(X.zMid, u < 0.5 ? near(X.top) : near(X.app), zoom); p = mix(25, 62, zoom); b = u < 0.5 ? mix(X.a.brg - 32, X.a.brg - 32 + turn(X.a.brg - 32, 0), soft(u / 0.45)) : turn(0, X.b.brg + 28) * soft((u - 0.55) / 0.45); }
  else if (t < T1 + T2 + T3 + 1.5) { part = 2; const s = Math.min(T3, t - T1 - T2); q = landing(s); z = near(q.h * 1.0); p = 62; b = q.brg + 28 * (1 - soft((s - 5) / 6)); }
  else return stop();
  if (part !== X.part) { X.part = part; say(part); try { map.setProjection({ type: part === 1 ? 'globe' : 'mercator' }); } catch {} } // the way over on the round earth: no edge at the date line
  X.z = X.z == null ? z : mix(z, X.z, Math.exp(-dt / 0.25));
  const C = window.gpsCar; if (C) { C.st.fly = { h: q.h, pitch: q.pitch, roll: 0, now: true }; C.setPose(q.pt[0], q.pt[1], (q.brg + 360) % 360, true); }
  const H = innerHeight, W = innerWidth, low = W > H ? 0.1 : 0.22; map.jumpTo({ center: q.pt, zoom: X.z, pitch: p, bearing: b, padding: { top: Math.round(H * low), bottom: 0, left: 0, right: 0 } });
}
function say(part) {
  const f = X.f; X.el.querySelector('b').textContent = [L('Take-off', 'Décollage'), L('In flight', 'En vol'), L('Landing', 'Atterrissage')][part];
  X.el.querySelector('span').textContent = [f.A.city, `${f.A.iata} → ${f.B.iata}`, f.B.city][part];
}
const flight = () => { const w = window.gpsDepot?.flight, f = gpsModes.flight; if (S.route?.trip?.kind === 'plane' && f) { const p = x => ({ iata: x.a.iata, city: `${(x.a.city || x.a.name).replace(/ \(.*/, '')} (${x.a.iata})`, at: [x.a.lng, x.a.lat] }); return { A: p(f.A), B: p(f.B) }; } return w && !w.it ? { A: w.A, B: w.B } : null; };
const can = () => !!(window.gpsCar && !S.nav && flight());
async function start() {
  if (X || !can()) return; const f = flight(), way = gpsModes.arc(f.A.at, f.B.at), c = map.getCenter();
  const el = document.createElement('div'); el.id = 'flyShow'; el.innerHTML = '<div><b></b><span></span></div><button type="button"></button>'; el.lastChild.textContent = '✕'; el.lastChild.setAttribute('aria-label', L('Close', 'Fermer')); el.addEventListener('click', stop); document.body.append(el);
  X = { f, el, t: 0, part: -1, held: 0, last: performance.now(), z: null, wait: true, back: { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() }, free: S.free };
  const me = X; S.show = true; document.body.classList.add('flyShow'); el.querySelector('b').textContent = L('Getting on the runway…', 'Mise en place sur la piste…');
  try { map.stop(); map.setProjection({ type: 'mercator' }); if (map.getLayer('trip-plane')) map.setLayoutProperty('trip-plane', 'visibility', 'none'); } catch {}
  const bw = way[way.length - 1], [a, b] = await Promise.all([strip(f.A.at, brgOf(way[0], way[1]), 7000), strip(f.B.at, brgOf(way[way.length - 2], bw), 7000)]);
  if (X !== me) return; X.a = a; X.b = { ...b, pt: [b.pt[0] + Math.round((bw[0] - b.pt[0]) / 360) * 360, b.pt[1]] }; // the same side of the date line as the arc
  X.top = takeoff(T1).h; X.app = landing(0).h; X.way = gpsModes.arc(takeoff(T1).pt, landing(0).pt); const last = X.way[X.way.length - 1], turnX = Math.round((last[0] - X.b.pt[0]) / 360) * 360; X.b.pt[0] += turnX;
  const lenKm = X.way.slice(1).reduce((s, p, i) => s + Math.hypot((p[0] - X.way[i][0]) * kx(p), (p[1] - X.way[i][1]) * KY), 0) / 1000; X.zMid = clamp(Math.log2(40000 / Math.max(100, lenKm)) + (innerWidth > 900 ? 0.8 : 0.1), 1.6, 9);
  window.gpsDrawMe?.(); X.raf = requestAnimationFrame(frame);
  // the runway is on the screen before the engines start
  const t0 = performance.now(), ready = () => { if (X !== me) return; if (window.gpsCar.st.of === 'plane' && (map.areTilesLoaded() || performance.now() - t0 > 6000) && performance.now() - t0 > 900) { X.wait = false; } else setTimeout(ready, 200); }; ready();
}
function stop() {
  if (!X) return; const x = X; X = null; cancelAnimationFrame(x.raf); x.el.remove(); S.show = false; document.body.classList.remove('flyShow'); if (window.gpsCar) window.gpsCar.st.fly = null;
  try { if (map.getLayer('trip-plane')) map.setLayoutProperty('trip-plane', 'visibility', 'visible'); if (!S.free && !S.nav) map.setProjection({ type: 'globe' }); } catch {}
  map.jumpTo(x.back); window.gpsDrawMe?.(); if (S.free) window.gpsFollow?.(true);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
addEventListener('keydown', e => { if (e.key === 'Escape') stop(); });
setInterval(() => { if (X && (S.nav || (S.pos?.spd || 0) > 25 || (X.free ? !S.free : !S.route))) stop(); }, 500);

/* ---------- the real flight ---------- */
const A = { alt: null, t: 0, vs: 0, ground: null };
const flying = () => S.free && S.mode === 'plane' && !!window.gpsDepot?.state.go;
function agl() { const a = S.pos?.alt; if (a == null) return null; let g = null; try { g = map.getTerrain() ? map.queryTerrainElevation([S.pos.lng, S.pos.lat]) : null; } catch {} return Math.max(0, a - (g ?? A.ground ?? 0)); }
setInterval(() => {
  const C = window.gpsCar, p = S.pos; if (S.show || !C || !p) return; const v = p.spd || 0;
  if (!flying()) { if (C.st.fly) { C.st.fly = null; map.triggerRepaint(); } A.alt = null; A.vs = 0; if (p.alt != null && S.mode === 'plane' && v < 30) A.ground = p.alt; return; }
  if (p.alt == null || p.est) return; if (p.t !== A.t) { const dt = (p.t - A.t) / 1000; if (A.alt != null && dt > 0 && dt < 15) A.vs += (clamp((p.alt - A.alt) / dt, -40, 40) - A.vs) * 0.35; A.alt = p.alt; A.t = p.t; if (Math.hypot(A.vs) < 1 && v < 60) A.ground = p.alt; }
  const climb = Math.atan2(A.vs, Math.max(50, v)) / R, was = C.st.fly?.pitch ?? 0, pitch = clamp(climb > 1 ? climb * 1.6 : climb < -1 ? climb * 0.5 : 0, -5, 15); // a plane going down keeps its nose nearly level
  if (Math.abs(pitch - was) > 0.4 || !C.st.fly) { C.st.fly = { h: 0, pitch, roll: 0 }; map.triggerRepaint(); }
}, 1000);
const zoom = () => { const h = flying() ? agl() : null, w = window.gpsWorld?.way; if (!navigator.onLine && w && S.pos && (h == null || h > 1500) && !w.roads([S.pos.lng, S.pos.lat])) return 5.6; return h == null ? 8.5 : clamp(16.2 - Math.log2(1 + h / 60) * 1.05, 8.5, 16.2); }; // app.js: how close the camera follows
window.gpsShow = { start, stop, can, zoom, get state() { return X; } };
})();
