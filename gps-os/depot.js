/* GPS OS: where the train and the plane wait before you choose a destination.
   Train mode at home put a train across the houses. Now the train stands on its own track at the nearest passenger station,
   and the plane on the runway of the nearest airport, while a blue dot keeps your real position. The card says how far it is
   and offers the trip there: on foot when it is close, by car when it is far. Once you really ride (or fly), it follows you.
   Stations: world/stations.pack (OpenStreetMap through Overture). Airports: airports.json (OurAirports), read by modes.js.
   A trip by plane has three parts, for everyone: your car (or a walk) to the airport with every turn, the plane that waits there
   and follows you once you fly, then a car again from the airport where you land. The flight is remembered in between (W), also
   when the phone was off during the flight.
   window.gpsDepot; app.js draws the train or the plane where at() says. */
(() => {
const S = window.gpsS, map = window.gpsMap, $ = id => document.getElementById(id);
if (!S || !map || !window.gpsTrain) return;
const L = window.gpsL || (a => a), KY = 110540, kx = p => Math.cos(p[1] * Math.PI / 180) * 111320;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx([0, (a[1] + b[1]) / 2]), (b[1] - a[1]) * KY);
const brgOf = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;
const fmt = m => m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 9950 ? 0 : 1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const mins = s => s < 3570 ? Math.max(1, Math.round(s / 60)) + ' min' : Math.floor(Math.round(s / 60) / 60) + ' h ' + String(Math.round(s / 60) % 60).padStart(2, '0');
const FAR = 200e3, HERE = 250, near = () => S.mode === 'plane' ? 1500 : HERE; // metres: further than this there is nothing to offer; closer than this you are there

/* ---------- the stations and airports around ---------- */
let list = null;
const stations = () => list ??= (async () => {
  const r = await fetch('world/stations.pack'); if (!r.ok) throw new Error('stations ' + r.status);
  const j = JSON.parse(await new Response(new Blob([await r.arrayBuffer()]).stream().pipeThrough(new DecompressionStream('gzip'))).text()); if (j.v !== 1) throw new Error('bad list');
  let y = 0; for (let i = 0; i < j.y.length; i++) j.y[i] = y += j.y[i]; return j;
})().catch(e => { list = null; throw e; });
async function around(mode, me) { // nearest first; a station nobody wrote a train or a network for counts as twice as far
  if (mode === 'plane') { const l = await gpsModes.airportsNear(me), t = (await stations().catch(() => null))?.t || {}; return l.map(a => ({ n: a.name, at: [a.lng, a.lat], door: t[a.iata] && t[a.iata].map(v => v / 1e5), // where its terminal is, for the drive
    d: dist(me, [a.lng, a.lat]) })); }
  const j = await stations(), Y = me[1] * 1e5, X = me[0] * 1e5, k = Math.cos(me[1] * Math.PI / 180), span = FAR / 1.1; let a = 0, z = j.y.length; const out = [];
  while (a < z) { const m = (a + z) >> 1; if (j.y[m] < Y - span) a = m + 1; else z = m; }
  for (; a < j.y.length && j.y[a] < Y + span; a++) { if (Math.abs(j.x[a] - X) * k > span) continue; const at = [j.x[a] / 1e5, j.y[a] / 1e5], d = dist(me, at); if (d < FAR) out.push({ n: L(j.e[a] || j.n[a], j.e[a] || j.n[a]), at, d, s: d * (j.s[a] === '1' ? 1 : 2) + (j.s[a] === '1' ? 0 : 500) }); }
  return out.sort((p, q) => p.s - q.s).slice(0, 12);
}

/* ---------- where it waits ---------- */
const D = { mode: null, spot: null, list: [], i: 0, from: null, busy: false, none: false, tried: 0, hits: 0, go: false, since: 0, rail: 0, slow: 0, hand: false, times: null, sig: '' };
let going = null; // the trip to the station or the airport: its mode comes back on arrival
const active = () => S.free && !S.nav && (S.mode === 'train' || S.mode === 'plane');
const me = () => S.raw ? [S.raw.lng, S.raw.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null;
function reset() { Object.assign(D, { mode: S.mode, spot: null, list: [], i: 0, from: null, none: false, bad: false, tried: 0, t0: 0, hits: 0, go: false, rail: 0, slow: 0, hand: false, times: null, sig: '' }); chips = []; }
async function seek(p) {
  if (D.busy) return; D.busy = true; const mode = S.mode;
  try { let l = await around(mode, p); if (mode === 'plane' && W && dist(p, W.A.at) < 100e3) l = [{ n: W.A.n, at: W.A.at, door: W.A.door, d: dist(p, W.A.at) }]; // your flight leaves from this one
    if (mode !== D.mode || D.go) return; D.from = p;
    if (D.spot && l.length) { const cur = dist(p, D.spot.at); D.list = l; if (D.hand || l[0].n === D.spot.n || l[0].d > cur * 0.7) { D.spot.d = cur; return; } } // while you drive there it does not jump from one to the next
    D.list = l; D.i = 0; D.t0 = 0; D.none = !l.length; D.next = l[0] || null; settle(); }
  catch (e) { console.warn('depot', e); D.bad = true; } finally { D.busy = false; }
}
function settle() { // the track or the runway comes with its piece of map: asked again until it is there
  const x = D.next; if (!x || !active()) return; D.t0 ||= performance.now();
  const r = S.mode === 'plane' ? gpsTrain.runway(x.at) : gpsTrain.berth(x.at), late = performance.now() - D.t0 > 9000;
  if (r === 'wait' && !late) return;
  if (!r && !D.hand && D.i + 1 < D.list.length) { D.next = D.list[++D.i]; D.t0 = 0; return settle(); } // no track there: a closed line
  D.next = null; D.t0 = 0; const ok = r && r !== 'wait' && r !== 'bad';
  D.spot = { n: x.n, at: x.at, door: x.door, pt: ok ? r.pt : x.at, brg: ok ? r.brg : 0, rough: !ok }; D.times = null; D.sig = ''; times(); window.gpsFollow?.(true); window.gpsFree?.tick(true);
}
/* Are you on board? app.js asks at every GPS fix, before it puts the train on the track under you. true: no, it waits at its station. */
function fix(p) {
  if (!active()) { if (D.mode) { D.mode = null; reset(); D.mode = null; } return false; }
  if (D.mode !== S.mode) reset();
  if (S.mode === 'plane' && S.pos.spd == null && !S.pos.est) { // some phones give no speed in a plane: from one position to the next
    const o = D.was, dt = o ? (S.pos.t - o.t) / 1000 : 0; if (!o || dt > 300) D.was = { p, t: S.pos.t }; else if (dt >= 2) { const m = dist(o.p, p); D.vv = m / dt < 400 && m > (S.pos.acc || 0) ? m / dt : 0; if (D.vv > 5) S.heading = D.hh = brgOf(o.p, p); D.was = { p, t: S.pos.t }; }
    S.pos.spd = D.vv || 0; if (D.vv > 5) S.pos.hdg = D.hh; }
  const v = S.pos.spd || 0, h = S.pos.hdg, now = Date.now();
  if (D.go) {
    if (S.mode === 'plane') { if (W?.B && v > 45) { const o = W.last; W.last = { t: now, left: Math.round(globe(p, W.B.at)), v: Math.round(v) }; if (!o || now - (W.kept || 0) > 30000) { W.kept = now; keep(); } }
      D.slow = v < 25 ? D.slow + 1 : 0; if (D.slow < 10) return false; }
    else { if (gpsTrain.path) { D.rail = now; return false; } if (now - D.rail < (v > 5 ? Math.min(180e3, D.rail - D.since) : 0) + 10e3) return false; }
    const m = S.mode; reset(); D.mode = m; // got off
  }
  const on = S.mode === 'plane' ? v > 45 : v > 2.5 && h != null && !Number.isNaN(h) && gpsTrain.probe(p, h);
  if (on) D.hits++; else if (S.mode === 'plane' || v > 2.5) D.hits = Math.max(0, D.hits - 2);
  if (D.hits >= (S.mode === 'plane' ? 3 : D.spot ? 8 : 4)) { const m = S.mode; reset(); D.mode = m; D.go = true; D.since = D.rail = now; gpsTrain.reset(); gpsTrain.hide(); return false; }
  if (!D.spot && D.hits && v > 2.5) return true; // moving along a track: a moment to be sure, before a station is looked for
  if (!D.from || dist(D.from, p) > 2000) { if (now - D.tried > 1500) { D.tried = now; seek(p); } }
  return true;
}
function open() { // once the map around the station is there
  const s = D.spot; if (!s || s.seen || s.rough || S.mode !== 'train') return; s.t0 ||= performance.now(); if (dist(map.getCenter().toArray(), s.pt) > 900 || !map.areTilesLoaded() && performance.now() - s.t0 < 12000) return;
  s.seen = true; const r = gpsTrain.outside(105); if (r) { s.pt = r.pt; s.brg = r.brg; }
}
function again() { // its piece of map was not saved and there was no signal: it shows as soon as there is one
  const s = D.spot; if (!navigator.onLine || performance.now() - (s.tried || 0) < 3000) return; s.tried = performance.now();
  const r = S.mode === 'plane' ? gpsTrain.runway(s.at) : gpsTrain.berth(s.at); if (r?.pt) { s.pt = r.pt; s.brg = r.brg; s.rough = false; times(); }
}
setInterval(() => { if (!active() || !S.pos) return; if (D.next) settle(); else if (D.spot?.rough) again(); else open(); if (D.mode !== S.mode) fix(me()); else if (!D.go && !D.hits && !D.from && !D.busy && Date.now() - D.tried > 1500) { D.tried = Date.now(); seek(me()); } }, 400); // a phone lying still sends few positions
// null: the marker is where you are. { wait }: still looking (nothing is drawn). Else the place on the track or the runway.
const at = () => !active() || D.go || !S.pos ? null : D.spot && !D.spot.rough ? { pt: D.spot.pt, brg: D.spot.brg } : { pt: me(), brg: S.heading ?? 0, wait: true };

/* ---------- your own place: the blue dot ---------- */
const el = document.createElement('div'); el.className = 'me'; el.id = 'meHere'; el.innerHTML = '<s></s><s></s><b></b><i></i>'; let dot = null;
function you() {
  const q = at(), p = q && me(); if (!p) { if (dot) { dot.remove(); dot = null; } return; }
  if (!dot) { dot = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(p).addTo(map); dot.p = p; }
  else if (dot.p[0] !== p[0] || dot.p[1] !== p[1]) dot.setLngLat(dot.p = p);
}
setInterval(you, 500);

/* ---------- how to get there ---------- */
const guess = (d, foot) => foot ? d : 120 + d * 1.35 / (d < 8000 ? 9 : d < 40000 ? 15 : 24); // seconds, without internet: streets are 1.3 times longer than a straight line, 1.3 m/s on foot
async function times() {
  const s = D.spot, p = me(); if (!s || !p || D.hand && !s) return; const d = dist(p, s.at), T = D.times = { p, d, car: guess(d), foot: guess(d, true), est: true, n: s.n };
  if (!navigator.onLine || d < near()) return;
  const ask = async how => { const j = await (await fetch(`https://routing.openstreetmap.de/routed-${how}/route/v1/driving/${p[0].toFixed(5)},${p[1].toFixed(5)};${(s.door || s.at)[0].toFixed(5)},${(s.door || s.at)[1].toFixed(5)}?overview=false`, { signal: AbortSignal.timeout?.(9000) })).json(); const r = j.routes?.[0]; if (!r) throw 0; return r.duration; };
  const [car, foot] = await Promise.allSettled([ask('car'), d < 6000 ? ask('foot') : Promise.reject()]);
  if (car.value) T.car = car.value; if (foot.value) T.foot = foot.value; T.est = !car.value; if (D.times === T) { D.sig = ''; window.gpsFree?.tick(true); }
}
const WALK = 25 * 60, WALKMAX = 60 * 60; // a walk up to 25 min comes first, up to an hour it stays a choice
function ways() { const T = D.times; if (!T || T.d < near() || D.spot?.door && dist(T.p, D.spot.door) < 500) return []; const w = []; if (T.foot <= WALKMAX) w.push('foot'); if (T.d > 500) w.push('car'); if (T.foot > WALK) w.reverse(); return w; }
function leave(how) {
  const s = D.spot; if (!s) return; const go = s.door || s.at; going = { mode: S.mode, at: go }; const to = { name: title(s.n, S.mode), addr: '', lng: go[0], lat: go[1], hub: true };
  window.gpsFree.stop(); window.gpsSetMode(how); window.gpsRouteTo(to);
}
// app.js: a trip has just ended at its destination
function arrived(d) {
  if (W?.stage === 'go' && d.pk && dist(W.A.to, [d.pk.lng, d.pk.lat]) <= 60) W.hold = Date.now() + 30 * 60e3; // parked: the walk to the door is next
  if (W?.stage === 'go' && dist(W.A.to, [d.lng, d.lat]) <= 60) { W.stage = 'wait'; W.seen = Date.now(); keep(); if (!W.it) going ||= { mode: 'plane', at: W.A.to }; }
  if (!going || !d) return; if (dist(going.at, [d.lng, d.lat]) > 60) { if (!d.pk) going = null; return; } // a parking first: the walk to the station follows
  const m = going.mode; going = null; setTimeout(() => { if (!S.nav && !S.free && !S.route && !S.place) window.gpsFree.start(m); }, 2500);
}

/* ---------- a trip by plane: car, plane, car ---------- */
// stage: new (waiting for the position), go (on the way to the airport), wait (at the airport, or flying), land (looking for the way from the other airport)
const store = { get() { try { return JSON.parse(localStorage.getItem('gpsos.flight')); } catch { return null; } }, set(v) { try { v ? localStorage.setItem('gpsos.flight', JSON.stringify(v)) : localStorage.removeItem('gpsos.flight'); } catch {} } };
let W = store.get(), fresh = !!W, busy = false; if (W && !(Date.now() < W.till && W.A?.to && (W.B || W.it) && W.dest)) { W = null; store.set(null); }
if (W) { W.seen = 0; W.calm = 0; W.line = false; }
const keep = () => store.set(W), drop = () => { if (W?.line && !S.route) gpsModes.clear(); W = null; going = null; store.set(null); };
const globe = (a, b) => { const r = Math.PI / 180, h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2; return 12742e3 * Math.asin(Math.min(1, Math.sqrt(h))); }; // the long way over the sea
// no satellite in the cabin: where the flight should be by now
function guessed() { const l = W?.last; if (!l || W.stage !== 'wait' || Date.now() - l.t > 6 * 3600e3) return null; const left = Math.max(0, l.left - Math.max(l.v, l.left > 300e3 ? 200 : 60) * (Date.now() - l.t) / 1000); return left < 5000 ? 0 : left; }
const near5 = m => (m >= 20e3 ? Math.round(m / 1e4) * 10 : Math.round(m / 1000)) + ' km';
const window5 = () => L('No GPS: move closer to the window', 'Sans GPS : approchez-vous du hublot');
// freedrive.js, when no position came yet since the app was opened
const blind = () => { const g = guessed(); return g == null ? null : [g ? '≈ ' + near5(g) + L(' to ', ' jusqu’à ') + W.B.city : L('Almost at ', 'Presque à ') + W.B.city, window5()]; };
const port = x => ({ n: x.a.name, city: `${(x.a.city || x.a.name).replace(/ \(.*/, '')} (${x.a.iata})`, iata: x.a.iata, at: [x.a.lng, x.a.lat] });
// app.js: Start was pressed. true: it is a flight, taken care of here
function board() {
  const f = gpsModes.flight, r = S.route, a = r?.trip?.kind === 'transit' && S.mode === 'train' && gpsModes.access;
  if (a) { const on = a.it.legs.filter(x => x.mode !== 'WALK'), l = on[0], rail = on.filter(x => /RAIL|LONG_DISTANCE|SUBURBAN/.test(x.mode)), end = (rail.length ? rail : on).reduce((p, q) => q.duration > p.duration ? q : p); // the longest train names the trip
    W = { stage: 'new', A: { n: a.name, at: a.at, to: a.at }, it: { ...a.it, st: null }, say: `${new Date(l.startTime).toLocaleTimeString(L('en-CA', 'fr-CA'), { hour: 'numeric', minute: '2-digit' })} → ${end.to.name}`, dest: { ...r.dest }, till: +new Date(a.it.endTime) + 3 * 3600e3, seen: Date.now() }; fresh = false; keep();
    if (S.pos) begin(); else window.gpsFree.start('train'); return true; }
  if (r?.trip?.kind !== 'plane' || !f) return false;
  let dest; try { dest = JSON.parse(JSON.stringify(r.dest)); } catch { dest = { lng: r.dest.lng, lat: r.dest.lat, name: r.dest.name }; }
  const A = port(f.A), B = port(f.B); A.door = f.doorA || null; A.to = A.door || A.at;
  W = { stage: 'new', A, B, dest, way: f.way, fly: f.fly, till: Date.now() + f.total * 1000 + 12 * 3600e3, seen: Date.now(), calm: 0 }; fresh = false; keep();
  if (S.pos) begin(); else window.gpsFree.start('plane'); // it asks for the position
  return true;
}
async function begin() {
  if (busy) return; busy = true; const w = W;
  try {
    const p = me(), d = dist(p, w.A.to);
    if (!w.it && w.A.iata === w.B.iata) { w.stage = 'land'; await land(); return; }
    if (w.it ? d < 300 : (S.pos.spd || 0) > 45 || dist(p, w.A.at) < 1500 || d < 300) { wait(); return; } // at the airport, or already in the air
    w.stage = 'go'; keep(); window.gpsFree.stop(); if (S.route) window.gpsEndRoute(); window.gpsSetMode(d < (w.it ? 1500 : 1000) ? 'foot' : 'car'); going = w.it ? null : { mode: 'plane', at: w.A.to };
    await window.gpsRouteTo({ name: w.A.n, addr: '', lng: w.A.to[0], lat: w.A.to[1], hub: true }, true);
    if (W !== w) return; w.seen = Date.now();
    if (S.route && !S.nav) $('btnGo').click(); else if (!S.nav) { if (w.it) { drop(); return; } wait(); } // no way found: the plane shows where the airport is
  } finally { busy = false; }
}
async function ride() { // at the station: the train trip itself, from here
  const w = W; window.gpsFree.stop(); if (S.route) window.gpsEndRoute(); window.gpsSetMode('train'); await gpsModes.take(w.it, w.dest); if (W !== w) return;
  if (S.route) { drop(); if (!S.nav) $('btnGo').click(); } else { W.tried = Date.now(); if (++W.n > 3) drop(); }
}
function wait() { W.stage = 'wait'; W.seen = Date.now(); W.n = 0; keep(); if (W.it) return ride(); window.gpsFree.stop(); if (S.route) window.gpsEndRoute(); window.gpsFree.start('plane'); }
async function land() { // the way from the airport to the real destination, with its Start button; no signal yet: tried again
  const w = W, d = w.dest; w.tried = Date.now(); window.gpsFree.stop(); if (S.route) window.gpsEndRoute();
  window.gpsSetMode(dist(me(), [d.lng, d.lat]) < 1000 ? 'foot' : 'car'); await window.gpsRouteTo(d);
  if (W !== w) return; if (S.route) { drop(); const t = L(`Welcome to ${w.B.city.replace(/ \(.*/, '')}. Press Start when you are ready to go.`, `Bienvenue à ${w.B.city.replace(/ \(.*/, '')}. Touchez Départ quand vous êtes prêt.`); window.gpsToast(t, 9000); window.gpsSay?.(t); } else { keep(); setTimeout(() => window.gpsToast(L('No way to your destination without internet yet. It comes as soon as there is a signal.', 'Pas encore d’itinéraire sans Internet. Il arrive dès qu’il y a du signal.'), 8000), 5600); }
}
setInterval(async () => {
  if (!W || busy) return; const now = Date.now(), p = me(); if (now > W.till) return drop();
  if (!p) { if (W.stage === 'wait' && W.last && fresh && !S.free && !S.nav && !S.route && performance.now() > 9000) { fresh = false; W.seen = now; window.gpsFree.start('plane'); } return; }
  if (W.stage === 'new') return begin();
  const v = S.pos.spd || 0, b = W.B ? dist(p, W.B.at) : 1e9, to = S.route?.dest, mine = to && (dist(W.A.to, [to.lng, to.lat]) <= 60 || to.pk && dist(W.A.to, [to.pk.lng, to.pk.lat]) <= 60);
  if (S.route && !mine) return drop(); // another trip was chosen
  // landed: standing still at the other airport. Also right after the phone was off for the whole flight
  if (W.stage !== 'land') { W.calm = b < 8000 && b < dist(p, W.A.at) && v < 2 && !S.nav ? W.calm + 1 : 0; if (W.calm >= 8) { W.stage = 'land'; W.tried = 0; keep(); } }
  if (W.stage === 'land') { if (now - (W.tried || 0) > 20000 && (!(W.n > 1) || navigator.onLine)) { W.n = (W.n || 0) + 1; busy = true; try { await land(); } finally { busy = false; } } return; }
  if (W.it && W.stage === 'wait' && !S.route && !S.nav) { if (now - (W.tried || 0) > 15000 && now - (W.seen || 0) > 1500) { W.n ||= 0; busy = true; try { await ride(); } finally { busy = false; } } return; }
  const air = !W.it && S.free && S.mode === 'plane';
  if (air && !W.line) { W.line = true; gpsModes.flightLine(W.A, W.B); } else if (!air && W.line) { W.line = false; if (!S.route) gpsModes.clear(); }
  if (W.stage === 'go' && air) { W.stage = 'wait'; keep(); }
  if (S.nav || S.route || S.free && !W.it || now < (W.hold || 0) || S.place || window.gpsFree.state.resume) { W.seen = now; fresh = false; return; }
  W.seen ||= now; const idle = now - W.seen;
  if (fresh && W.stage === 'go' && idle < 25000 && !/^(null)?$/.test(localStorage.getItem('gpsos.trip') || '')) return; // app.js is bringing the drive back
  if (fresh && (W.stage === 'wait' || dist(p, W.A.at) < 5000 || !W.it && v > 60 || idle > 45000)) { if (idle > 2500) { fresh = false; if (W.stage === 'wait' || dist(p, W.A.at) < 5000 || !W.it && v > 60) wait(); else drop(); } } // the app was opened again
  else if (!fresh && idle > 6000) drop(); // you ended it
}, 1000);

/* ---------- a bus or train trip under way comes back when the app is opened again ---------- */
{ const KEY = 'gpsos.ride', put = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch {} };
  let old = null, on = null, since = performance.now(); try { old = JSON.parse(localStorage.getItem(KEY)); } catch {} if (old && !(Date.now() < old.till && old.it?.legs && old.dest)) { old = null; put(null); }
  setInterval(() => {
    const t = S.nav && S.route?.trip?.kind === 'transit' ? S.route.trip : null;
    if (t) { old = null; if (on !== t) { on = t; put({ it: { ...t.it, st: null }, dest: { ...S.route.dest }, mode: S.mode, till: +new Date(t.it.endTime) + 2 * 3600e3 }); } return; }
    if (on && !S.nav) { on = null; put(null); return; } // ended, or arrived
    if (!old || W || !S.pos && performance.now() - since < 10000) return; const o = old; old = null; if (S.nav || S.route || S.place || S.free && S.mode !== 'train' && (S.pos?.spd || 0) < 1) { put(null); return; }
    window.gpsFree.stop(); window.gpsSetMode(o.mode); const k = gpsModes.resume(o.it, o.dest); if (!k) return put(null);
    window.gpsToast(L('Your trip goes on', 'Votre trajet continue'), 3000); $('btnGo').click(); S.stepIdx = k; window.showStep?.();
  }, 2000); }

/* ---------- the card (freedrive.js calls it) ---------- */
const box = $('trainStops') || document.body, set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
const title = (n, mode) => mode === 'plane' || /\b(gare|station|terminal|terminus|estaci[oó]n|bahnhof|stazione)\b|駅|역|站/i.test(n) ? n : L(n + ' station', 'Gare ' + n);
let chips = [];
function card(p) { // true: the card is written
  if (!active()) return false; const plane = S.mode === 'plane';
  if (D.go) { if (!plane) return false;
    const lost = W && (S.pos.est || performance.now() - S.fixAt > 25000) ? guessed() : null;
    if (lost != null) { const [a, b] = blind(); set('freeRoad', a); set('freeNext', b); $('freeNext').hidden = false; $('freeTown').hidden = $('freeRef').hidden = true; box.hidden = true; return 'live'; }
    if (W) { const left = globe(p, W.B.at), v = S.pos.spd || 0, t = new Date(Date.now() + (left / (v > 100 ? v : 230) + 600) * 1000);
      set('freeRoad', fmt(left) + L(' to ', ' jusqu’à ') + W.B.city); set('freeNext', L('Lands about ', 'Atterrit vers ') + t.toLocaleTimeString(L('en-CA', 'fr-CA'), { hour: 'numeric', minute: '2-digit' })); $('freeNext').hidden = false; $('freeTown').hidden = $('freeRef').hidden = true; box.hidden = true; return 'live'; }
    const a = D.air; if (!D.airT || Date.now() - D.airT > 20000) { D.airT = Date.now(); around('plane', p).then(l => { D.air = l[0] || null; }).catch(() => {}); }
    set('freeRoad', L('In flight', 'En vol')); set('freeNext', a ? L('Nearest airport: ', 'Aéroport le plus proche : ') + a.n : ''); $('freeNext').hidden = !a; $('freeRef').hidden = true; box.hidden = true; return 'live'; }
  const s = D.spot, d = s ? dist(p, s.at) : 0, there = s && (d < near() || !!s.door && dist(p, s.door) < 500); if (s) s.d = d;
  $('freeRef').hidden = true; $('freeTown').hidden = !s; $('freeNext').hidden = false;
  if (!s) {
    set('freeRoad', D.none ? plane ? L('No airport around', 'Aucun aéroport autour') : L('No station around', 'Aucune gare autour') : D.bad ? L('List not loaded', 'Liste non chargée') : plane ? L('Finding the nearest airport…', 'Recherche de l’aéroport le plus proche…') : L('Finding the nearest station…', 'Recherche de la gare la plus proche…'));
    set('freeNext', D.none ? L('Nothing within 200 km of you', 'Rien à moins de 200 km de vous') : D.bad ? L('Check the internet and try again', 'Vérifiez Internet et réessayez') : ''); $('freeNext').hidden = !$('freeNext').textContent; set('freeDir', ''); box.hidden = true; return true; }
  set('freeRoad', title(s.n, S.mode)); set('freeTown', there ? L('You are here', 'Vous y êtes') : fmt(d) + L(' from you', ' de vous')); set('freeDir', '');
  set('freeNext', W ? L(`Flight to ${W.B.city} · ${mins(W.fly)}`, `Vol vers ${W.B.city} · ${mins(W.fly)}`) : L('Where are you going?', 'Où allez-vous ?'));
  $('freeArrow').firstElementChild.style.transform = `rotate(${Math.round((there ? s.brg : brgOf(p, s.at)) - map.getBearing())}deg)`;
  if (D.times && (dist(D.times.p, p) > 400 || (there !== D.times.d < near() && !(there && s.door)))) times();
  const T = D.times, l = []; for (const how of ways()) l.push({ how, i: how === 'foot' ? '🚶' : '🚗', n: how === 'foot' ? L('Walk there', 'Y aller à pied') : L('Drive there', 'Y aller en auto'), t: (T.est ? '≈ ' : '') + mins(T[how]) });
  const sv = plane && W?.way && window.gpsWorld?.way?.state(W.way); if (sv && !sv.ok && navigator.onLine) l.push({ save: true, i: '💾', n: L('Save for the flight', 'Enregistrer pour le vol'), t: sv.going ? sv.pct + ' %' : sv.mb + L(' MB', ' Mo') });
  if (plane && W && window.gpsShow?.can()) l.push({ show: true, i: '🛫', n: L('Take off', 'Décoller'), t: '' });
  l.push({ find: true, i: '🔍', n: W ? L('Another destination', 'Une autre destination') : L('Choose a destination', 'Choisir une destination'), t: '' });
  let n = 0; for (const x of [...D.list].sort((a, b) => a.d - b.d)) { if (x.n === s.n || n >= 3 || x.d > (plane ? 150e3 : 60e3)) continue; n++; l.push({ x, i: plane ? '✈️' : '🚉', n: x.n, t: fmt(dist(p, x.at)) }); }
  const sig = l.map(c => c.n + c.t).join('|') + s.n; if (sig !== D.sig || box.hidden) {
    if (l.length !== box.children.length || l.some((c, i) => c.n !== chips[i]?.n)) { box.textContent = ''; for (const c of l) { const b = document.createElement('button'), i = document.createElement('i'), t = document.createElement('b'), e = document.createElement('span'); b.type = 'button'; b.append(i, t, e); box.append(b); } box.scrollLeft = 0; }
    l.forEach((c, k) => { const b = box.children[k], [i, t, e] = b.children; i.textContent = c.i; t.textContent = c.n; e.textContent = c.t; b.classList.toggle('go', k === 0 && !!c.how); });
    chips = l; D.sig = sig; box.hidden = false; }
  return true;
}
box.addEventListener('click', e => { // before train.js, whose chips are the wake-up
  if (!at()) return; e.stopImmediatePropagation(); const b = e.target.closest('button'), c = b && chips[[...box.children].indexOf(b)]; if (!c) return;
  if (c.save) { window.gpsWorld.way.save(); D.sig = ''; } else if (c.show) window.gpsShow.start(); else if (c.how) leave(c.how); else if (c.find) $('freeFind').click(); else if (c.x) { D.hand = true; D.spot = null; D.times = null; D.t0 = 0; D.next = c.x; D.sig = ''; settle(); window.gpsFree.tick(true); }
}, true);

/* ---------- runways and taxiways up close: their usual real width (45 m and 18 m) and the dashed middle line ---------- */
function runways() {
  try {
    const l = map.getLayer('aeroway_runway'); if (!l) return; const kpx = 2 ** 14 / (78271.517 * Math.cos(map.getCenter().lat * Math.PI / 180)), w = m => ['interpolate', ['exponential', 2], ['zoom'], 11, m > 30 ? 3 : 0.5, 14, m * kpx, 22, m * kpx * 256];
    map.setPaintProperty('aeroway_runway', 'line-width', w(45)); if (map.getLayer('aeroway_taxiway')) map.setPaintProperty('aeroway_taxiway', 'line-width', w(18));
    if (!map.getLayer('runway-middle')) { const all = map.getStyle().layers, i = Math.max(...['aeroway_runway', 'aeroway_taxiway'].map(id => all.findIndex(x => x.id === id)));
      map.addLayer({ id: 'runway-middle', type: 'line', source: l.source, 'source-layer': 'aeroway', minzoom: 14.5, filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']], paint: { 'line-color': S.style === 'neon' ? '#8fa0c8' : '#ffffff', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 0.9 * kpx, 22, 0.9 * kpx * 256], 'line-dasharray': [33, 22] } }, all[i + 1]?.id); }
  } catch (e) { console.warn('depot runways', e); }
}
map.on('style.load', () => setTimeout(runways, 80)); if (map.isStyleLoaded?.()) runways(); else map.once('load', runways);

// the stations a train trip can start from, nearest first, with the time to get there. None: you are at a station already
async function starts(p) {
  const l = (await around('train', p)).filter(x => x.d < 120e3).slice(0, 3); if (!l.length || l[0].d < 300) return [];
  return l.filter(x => x.d < l[0].d * 3 + 5000).map(x => ({ name: title(x.n, 'train'), at: x.at, d: x.d, how: x.d < 1500 ? 'foot' : 'car', secs: guess(x.d, x.d < 1500) }));
}
const door = async iata => { const t = (await stations()).t?.[iata]; return t ? t.map(v => v / 1e5) : null; };
window.gpsDepot = { at, fix, card, arrived, reset, around, board, blind, door, after: () => W?.stage !== 'go' ? '' : W.it ? `🚆 ${L('then', 'puis')} ${W.say}` : `✈ ${L('then', 'puis')} ${W.A.iata} → ${W.B.iata}`, starts, get flight() { return W; }, get state() { return D; }, get going() { return going; } };
})();
