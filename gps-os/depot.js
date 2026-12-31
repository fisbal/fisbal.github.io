/* GPS OS: where the train and the plane wait before you choose a destination.
   Train mode at home put a train across the houses. Now the train stands on its own track at the nearest passenger station,
   and the plane on the runway of the nearest airport, while a blue dot keeps your real position. The card says how far it is
   and offers the trip there: on foot when it is close, by car when it is far. Once you really ride (or fly), it follows you.
   Stations: world/stations.pack (OpenStreetMap through Overture). Airports: airports.json (OurAirports), read by modes.js.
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
  try { const l = await around(mode, p); if (mode !== D.mode || D.go) return; D.from = p;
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
  const v = S.pos.spd || 0, h = S.pos.hdg, now = Date.now();
  if (D.go) {
    if (S.mode === 'plane') { D.slow = v < 25 ? D.slow + 1 : 0; if (D.slow < 10) return false; }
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
function ways() { const T = D.times; if (!T || T.d < near()) return []; const w = []; if (T.foot <= WALKMAX) w.push('foot'); if (T.d > 500) w.push('car'); if (T.foot > WALK) w.reverse(); return w; }
function leave(how) {
  const s = D.spot; if (!s) return; const go = s.door || s.at; going = { mode: S.mode, at: go }; const to = { name: title(s.n, S.mode), addr: '', lng: go[0], lat: go[1], hub: true };
  window.gpsFree.stop(); window.gpsSetMode(how); window.gpsRouteTo(to);
}
// app.js: a trip has just ended at its destination
function arrived(d) {
  if (!going || !d) return; if (dist(going.at, [d.lng, d.lat]) > 60) { if (!d.pk) going = null; return; } // a parking first: the walk to the station follows
  const m = going.mode; going = null; setTimeout(() => { if (!S.nav && !S.free && !S.route && !S.place) window.gpsFree.start(m); }, 2500);
}

/* ---------- the card (freedrive.js calls it) ---------- */
const box = $('trainStops') || document.body, set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
const title = (n, mode) => mode === 'plane' || /\b(gare|station|terminal|terminus|estaci[oó]n|bahnhof|stazione)\b|駅|역|站/i.test(n) ? n : L(n + ' station', 'Gare ' + n);
let chips = [];
function card(p) { // true: the card is written
  if (!active()) return false; const plane = S.mode === 'plane';
  if (D.go) { if (!plane) return false;
    const a = D.air; if (!D.airT || Date.now() - D.airT > 20000) { D.airT = Date.now(); around('plane', p).then(l => { D.air = l[0] || null; }).catch(() => {}); }
    set('freeRoad', L('In flight', 'En vol')); set('freeNext', a ? L('Nearest airport: ', 'Aéroport le plus proche : ') + a.n : ''); $('freeNext').hidden = !a; $('freeRef').hidden = true; box.hidden = true; return 'live'; }
  const s = D.spot, d = s ? dist(p, s.at) : 0, there = s && d < near(); if (s) s.d = d;
  $('freeRef').hidden = true; $('freeTown').hidden = !s; $('freeNext').hidden = false;
  if (!s) {
    set('freeRoad', D.none ? plane ? L('No airport around', 'Aucun aéroport autour') : L('No station around', 'Aucune gare autour') : D.bad ? L('List not loaded', 'Liste non chargée') : plane ? L('Finding the nearest airport…', 'Recherche de l’aéroport le plus proche…') : L('Finding the nearest station…', 'Recherche de la gare la plus proche…'));
    set('freeNext', D.none ? L('Nothing within 200 km of you', 'Rien à moins de 200 km de vous') : D.bad ? L('Check the internet and try again', 'Vérifiez Internet et réessayez') : ''); $('freeNext').hidden = !$('freeNext').textContent; set('freeDir', ''); box.hidden = true; return true; }
  set('freeRoad', title(s.n, S.mode)); set('freeTown', there ? L('You are here', 'Vous y êtes') : fmt(d) + L(' from you', ' de vous')); set('freeDir', '');
  set('freeNext', L('Where are you going?', 'Où allez-vous ?'));
  $('freeArrow').firstElementChild.style.transform = `rotate(${Math.round((there ? s.brg : brgOf(p, s.at)) - map.getBearing())}deg)`;
  if (D.times && (dist(D.times.p, p) > 400 || (there !== D.times.d < near()))) times();
  const T = D.times, l = []; for (const how of ways()) l.push({ how, i: how === 'foot' ? '🚶' : '🚗', n: how === 'foot' ? L('Walk there', 'Y aller à pied') : L('Drive there', 'Y aller en auto'), t: (T.est ? '≈ ' : '') + mins(T[how]) });
  l.push({ find: true, i: '🔍', n: L('Choose a destination', 'Choisir une destination'), t: '' });
  let n = 0; for (const x of [...D.list].sort((a, b) => a.d - b.d)) { if (x.n === s.n || n >= 3 || x.d > (plane ? 150e3 : 60e3)) continue; n++; l.push({ x, i: plane ? '✈️' : '🚉', n: x.n, t: fmt(dist(p, x.at)) }); }
  const sig = l.map(c => c.n + c.t).join('|') + s.n; if (sig !== D.sig || box.hidden) {
    if (l.length !== box.children.length || l.some((c, i) => c.n !== chips[i]?.n)) { box.textContent = ''; for (const c of l) { const b = document.createElement('button'), i = document.createElement('i'), t = document.createElement('b'), e = document.createElement('span'); b.type = 'button'; b.append(i, t, e); box.append(b); } box.scrollLeft = 0; }
    l.forEach((c, k) => { const b = box.children[k], [i, t, e] = b.children; i.textContent = c.i; t.textContent = c.n; e.textContent = c.t; b.classList.toggle('go', k === 0 && !!c.how); });
    chips = l; D.sig = sig; box.hidden = false; }
  return true;
}
box.addEventListener('click', e => { // before train.js, whose chips are the wake-up
  if (!at()) return; e.stopImmediatePropagation(); const b = e.target.closest('button'), c = b && chips[[...box.children].indexOf(b)]; if (!c) return;
  if (c.how) leave(c.how); else if (c.find) $('freeFind').click(); else if (c.x) { D.hand = true; D.spot = null; D.times = null; D.t0 = 0; D.next = c.x; D.sig = ''; settle(); window.gpsFree.tick(true); }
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

window.gpsDepot = { at, fix, card, arrived, reset, around, get state() { return D; }, get going() { return going; } };
})();
