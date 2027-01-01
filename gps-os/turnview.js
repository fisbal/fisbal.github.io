/* Turns seen from far (Martin, 2027-01-01): before a turn, or several turns close together, the driving camera steps
   back until the whole manoeuvre fits on the screen (the exit, the lights, the bridge after it), and the blue line
   flashes. At the turn itself the usual close view is back ("we go back to our normal and nice view", same day).
   app.js (glide) asks for the view at every picture; here it is worked out 5 times a second. Car trips only. */
(() => {
const S = window.gpsS, map = window.gpsMap; if (!S || !map) return;
const PITCH = 56, TOP = 0.54;      // far view: a little steeper than the normal 60°, the car lower on the screen
const FAR = 15.3;                  // never further than this: the 3D roads stop at zoom 15
const SECS = 30, NEAR = 350, MAX = 900; // starts about 30 s before the turn, 350 to 900 m
const JOIN = 450, LONG = 1300;     // the next turn belongs to the same picture when it comes within 450 m
const back = () => Math.max(70, (S.pos.spd || 0) * 6); // this close to the turn: the usual view again (the glide down takes about 3 s)
const AFTER = 70;                  // metres of road shown after the last turn
let on = (() => { try { return localStorage.getItem('gpsos.turnsFar') !== 'false'; } catch { return true; } })();
const real = s => { const m = s?.maneuver, t = m?.type || ''; // a turn to make: not a name change, a merge or going straight on
  return /ramp|fork|roundabout|rotary/.test(t) || /^(turn|continue|end of road)$/.test(t) && /left|right|uturn/.test(m.modifier || ''); };
const dist = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180) * 111320; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110540); };

/* the turns to show now: { here, turns: [metres along the route] } or null */
let was = false; // the far view is on
let next = null, route = null, passed = 0; // the turn ahead (metres along the route), and when the one before it was made
function ahead() {
  const R = S.route; if (!on || !S.nav || S.mode !== 'car' || !R || R.trip || !S.snapped || !S.snapPt || S.routeIdx == null || S.aside || S.wrong || S.offCount) return null;
  window.gpsToTurn(R, S.stepIdx); const at = R.turnAt; if (!at || !R.cum) return null; // gpsToTurn has measured the turns
  const here = R.cum[S.routeIdx] + dist(R.geometry.coordinates[S.routeIdx], S.snapPt), turns = [];
  for (let k = Math.max(1, S.stepIdx); k < R.steps.length - 1; k++) {
    if (at[k] == null || at[k] < here - 3 || !real(R.steps[k])) { if (at[k] - here > LONG) break; continue; }
    if (!turns.length) {
      if (next !== at[k]) { passed = next == null || R !== route ? 0 : performance.now(); next = at[k]; route = R; }
      const p = R.steps[S.stepIdx - 1], road = p?.duration > 0 ? p.distance / p.duration : 14, start = Math.max(NEAR, Math.min(MAX, Math.max(S.pos.spd || 0, road) * SECS));
      if (at[k] - here > (was ? start * 1.1 : start)) return null;
    } else if (at[k] - turns[turns.length - 1] > JOIN || at[k] - here > LONG || turns.length > 3) break;
    turns.push(at[k]);
  }
  return turns.length ? { R, here, turns } : null;
}
/* Closest zoom that keeps the route up to `to` metres on the free part of the screen, car at its usual place. */
function fit(A, to, me, brg, pad, pitch) {
  const W = innerWidth, H = innerHeight, side = window.gpsSide?.() || 0, D = H / 2 / Math.tan(map.getVerticalFieldOfView() * Math.PI / 360);
  const ax = (pad.left + W - pad.right) / 2, ay = (pad.top + H - pad.bottom) / 2, card = document.getElementById('hudTop')?.getBoundingClientRect(), then = document.getElementById('hudThen')?.getBoundingClientRect(),
    beside = side || !card || card.right < ax - 60; // sideways and on a PC the card sits beside the road, not above it
  const up = Math.max(H * 0.2, ay - (beside ? 0 : Math.max(card.bottom, then?.height ? then.bottom : 0)) - 24), down = Math.max(20, H - ay - (side ? 24 : 96)), left = Math.max(60, ax - (side || (beside && card ? card.right : 0)) - 24), right = Math.max(60, W - ax - 70);
  const sn = Math.sin(pitch * Math.PI / 180), cs = Math.cos(pitch * Math.PI / 180), b = brg * Math.PI / 180, kx = Math.cos(me[1] * Math.PI / 180) * 111320;
  const c = A.R.geometry.coordinates, cum = A.R.cum; let s = 1e3; // s: screen pixels per metre at the car
  const see = p => { const e = (p[0] - me[0]) * kx, n = (p[1] - me[1]) * 110540, x = e * Math.cos(b) - n * Math.sin(b), y = e * Math.sin(b) + n * Math.cos(b);
    const lim = (size, room, lean) => { const q = size * D - room * y * lean; if (size > 0 && q > 0) s = Math.min(s, room * D / q); };
    if (y > 0) { const q = y * (D * cs - up * sn); if (q > 0) s = Math.min(s, up * D / q); } else if (y < 0) s = Math.min(s, down * D / (-y * (D * cs + down * sn)));
    lim(x, right, sn); lim(-x, left, sn); };
  for (let i = S.routeIdx + 1; i < c.length; i++) { if (cum[i] > to) { const f = (to - cum[i - 1]) / Math.max(0.01, cum[i] - cum[i - 1]); if (f > 0) see([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f]); break; } see(c[i]); }
  return Math.log2(s * 40075016.7 * Math.cos(me[1] * Math.PI / 180) / 512);
}
let T = null, last = 0, near = 0, room = false; const want = [];
/* For the driving camera: null = the usual view, else { zoom, pitch, top, w }. w: 0 usual view … 1 far view. */
function view(now, me, brg, usual, pad, pitch) {
  if (now - last < 200) return T; last = now;
  const A = ahead(); near = A && A.turns[0] - A.here; flash(A && near > 15, now); // just after a turn: a few seconds of the usual view first, and no step back at all when the next turn is right there
  was = !!A && near > back() && (was || (!passed || now - passed > 3000) && near > back() * (passed ? 2.2 : 1.3)); 
  if (was !== room) { room = was; document.body.classList.toggle('turnFar', was); } // the junction picture makes room on a phone, and is back at the turn (style.css)
  if (!was) { want.length = 0; return T = null; }
  const side = window.gpsSide?.(), north = S.northUp, p = side || north ? pitch : PITCH, top = side || north ? pad.top : Math.round(innerHeight * TOP), spc = { ...pad, top };
  let z = 0, n = A.turns.length; // too many turns for one picture: the last ones wait
  for (; n; n--) { z = fit(A, A.turns[n - 1] + AFTER, me, brg, spc, p); if (z >= FAR + 0.2 || n === 1) break; }
  // in a bend the picture swings round: only step further back when that is needed for 1.4 s in a row
  want.push(z); if (want.length > 7) want.shift(); if (want.length < 5) return T; z = Math.max(FAR, ...want); if (z >= usual) return T = null;
  if (T && Math.abs(z - T.zoom) < 0.03) z = T.zoom; // a position that trembles at a red light must not redraw the map
  const w = Math.min(1, (usual - z) / 0.4);
  return T = { zoom: z, w, pitch: pitch + (p - pitch) * w, top: pad.top + (top - pad.top) * w };
}

/* The flashing: a light line over the blue one, its opacity goes up and down once a second. Only the opacity changes, the
   map fades it by itself and no tile is made again. Waiting at a light it stops after 8 s and the map rests. */
let lit = null, moved = 0;
function shine(v) {
  if (v === lit) return; lit = v;
  for (const [id, k] of [['route-flash', 'line-opacity'], ['route-top-flash', 'fill-extrusion-opacity']]) if (map.getLayer(id)) try { map.setPaintProperty(id, k, v); } catch {}
}
map.on('style.load', () => { lit = null; });
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let seen = false;
function flash(A, now) {
  if (!A) { seen = false; return shine(0); }
  if (!seen || (S.pos.spd || 0) > 1) moved = now; seen = true;
  shine(now - moved > 8000 ? 0 : calm.matches ? 0.5 : now % 1000 < 500 ? 0.9 : 0);
}
setInterval(() => { if (lit && !S.nav || performance.now() - last > 1500 && (lit || was)) { seen = was = room = false; T = null; document.body.classList.remove('turnFar'); shine(0); } }, 1000); // the trip ended

const box = document.getElementById('optTurns');
if (box) { box.checked = on; box.addEventListener('change', () => { on = box.checked; try { localStorage.setItem('gpsos.turnsFar', String(on)); } catch {} last = 0; }); }
window.gpsTurnView = { view, get now() { return T; }, get on() { return on; }, get lit() { return lit; } };
})();
