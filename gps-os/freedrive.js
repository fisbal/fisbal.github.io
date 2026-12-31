/* GPS OS free mode: drive or walk with no destination.
   The same camera and 3D road as a trip, always on you: the street you are on, the town, the next cross street,
   your speed and the limit, and the restaurants and shops around. Everything on the card comes from the map pieces
   already on the phone, so it works without internet; only the town's name is asked online (Photon). */
(() => {
const S = window.gpsS, map = window.gpsMap, $ = id => document.getElementById(id);
if (!S || !map || !$('freeInfo')) return;
const L = window.gpsL || (a => a);
const KY = 110540, kx = p => Math.cos(p[1] * Math.PI / 180) * 111320;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY);
const brgOf = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;
const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const fmt = m => m >= 1000 ? gpsDec((m / 1000).toFixed(1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const set = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
// nearest point of a line
function near(c, p) {
  const k = kx(p); let b = null;
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - p[0]) * k, ay = (c[i][1] - p[1]) * KY, dx = (c[i + 1][0] - c[i][0]) * k, dy = (c[i + 1][1] - c[i][1]) * KY, q = dx * dx + dy * dy;
    if (!q) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)), d = Math.hypot(ax + t * dx, ay + t * dy);
    if (!b || d < b.d) b = { d, i, pt: [c[i][0] + t * (c[i + 1][0] - c[i][0]), c[i][1] + t * (c[i + 1][1] - c[i][1])], brg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
  }
  return b;
}

/* ---------- what is around, read once every 250 m from the map pieces in memory ---------- */
const FOOD = { restaurant: '🍴', fast_food: '🍔', cafe: '☕', bar: '🍺', beer: '🍺', bakery: '🥐', ice_cream: '🍦' };
const SIGHT = { attraction: '📸', viewpoint: '🌄', castle: '🏰', monument: '🗿', museum: '🏛️', gallery: '🖼️', art_gallery: '🖼️', ruins: '🏚️', zoo: '🦁', garden: '🌷', theme_park: '🎢', aquarium: '🐠' };
const ICON = { ...FOOD, ...SIGHT, grocery: '🛒', shop: '🛍️', clothing_store: '👕', fuel: '⛽', pharmacy: '💊', hospital: '🏥', lodging: '🛏️', cinema: '🎬', theatre: '🎭', library: '📚', bank: '🏦', park: '🌳', stadium: '🏟️' };
const IX = { at: null, t: 0, full: false, roads: [], names: [], pois: [], all: [] };
function index(me) {
  const now = performance.now();
  if (IX.at && dist(IX.at, me) < 250 && (IX.full || now - IX.t < 3000)) return;
  if (IX.at && now - IX.t < 1500) return;
  IX.t = now; const t0 = now;
  try {
    const srcs = map.getStyle ? map.style?.stylesheet?.sources || {} : {}, src = map.getSource('openmaptiles') ? 'openmaptiles' : Object.keys(srcs).find(k => srcs[k].type === 'vector');
    if (!src || !map.getSource(src)) { IX.roads = []; IX.names = []; IX.pois = []; IX.all = []; IX.at = me; IX.full = false; return; }
    const w = 700 / kx(me), h = 700 / KY, box = [me[0] - w, me[1] - h, me[0] + w, me[1] + h];
    const lines = (layer, filter, make) => { const out = [];
      for (const f of map.querySourceFeatures(src, { sourceLayer: layer, filter })) { const g = f.geometry; if (!/LineString/.test(g.type)) continue;
        for (const c of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
          let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of c) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
          if (c.length > 1 && x1 > box[0] && x0 < box[2] && y1 > box[1] && y0 < box[3]) out.push(make(c, f.properties, [x0, y0, x1, y1]));
        } }
      return out; };
    const roads = lines('transportation', ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'busway'], true, false], (c, pr, b) => ({ c, pr, b }));
    const names = lines('transportation_name', ['any', ['has', 'name'], ['has', 'ref']], (c, p, b) => ({ c, b, name: p.name || '', ref: String(p.ref || '').replace(/\s*;\s*/g, ' / '), cls: p.class }));
    const seen = new Set(), pois = [], all = []; // all: also toilets, water, stops… for the guide (guide.js)
    for (const f of map.querySourceFeatures(src, { sourceLayer: 'poi' })) {
      const p = f.properties; if (f.geometry.type === 'Point' && dist(f.geometry.coordinates, me) < 1500) all.push({ n: p.name || '', sub: p.subclass || p.class, at: f.geometry.coordinates });
      if (!p.name) continue; const k = ICON[p.subclass] ? p.subclass : p.class; if (!ICON[k] || f.geometry.type !== 'Point') continue;
      const at = f.geometry.coordinates, id = p.name + '|' + at[0].toFixed(4) + at[1].toFixed(4); if (seen.has(id) || dist(at, me) > 900) continue;
      seen.add(id); pois.push({ n: p.name, k, sub: p.subclass || p.class, at });
    }
    IX.roads = roads; IX.names = names; IX.pois = pois; IX.all = all; IX.at = me; IX.full = roads.length > 0 && map.areTilesLoaded(); last = null; IX.ms = Math.round(performance.now() - t0);
  } catch (e) { console.warn('free mode', e); }
}
const close = (x, p, m) => { const w = m / kx(p), h = m / KY; return x.b[2] > p[0] - w && x.b[0] < p[0] + w && x.b[3] > p[1] - h && x.b[1] < p[1] + h; };

/* ---------- the road under the car ---------- */
let last = null; // the road the car was last put on; kept at a red light, where the GPS wanders and gives no direction
function match(me) {
  index(me);
  const v = S.pos.spd || 0, h = S.pos.hdg, dir = h != null && !Number.isNaN(h) && v > 1.5 ? h : S.heading, tol = Math.max(18, Math.min(30, (S.pos.acc || 10) * 1.4));
  if (v < 3 || dir == null) {
    if (!match.on) return null;
    const m = near(match.on.c, me); if (!m || m.d > 15) return v < 1 ? null : (match.on = null);
    if (v < 0.7 && dist(m.pt, match.on.pt) < 12) return { ...match.on, held: true };
    const back = apart(m.brg, match.on.brg) > 90; return match.on = { ...m, brg: back ? (m.brg + 180) % 360 : m.brg, dir: back ? -1 : 1, c: match.on.c, pr: match.on.pr, held: true };
  }
  let best = null;
  for (const r of IX.roads) {
    if (!close(r, me, tol)) continue;
    const m = near(r.c, me); if (!m || m.d > tol) continue;
    const a = apart(m.brg, dir), back = a > 90, turn = back ? 180 - a : a; if (turn > 42) continue;
    const wrong = (r.pr.oneway === 1 && back) || (r.pr.oneway === -1 && !back);
    const s = m.d + turn / 4 + (wrong ? 15 : 0) + (r.pr.class === 'service' ? 5 : 0) + (r.pr.brunnel === 'tunnel' ? 6 : 0) - (last === r ? 4 : 0);
    if (!best || s < best.s) best = { ...m, s, r, brg: back ? (m.brg + 180) % 360 : m.brg, dir: back ? -1 : 1, c: r.c, pr: r.pr };
  }
  last = best?.r || null; return match.on = best;
}
// between two GPS fixes the car rolls on along its road (app.js glide), and turns into a bend as it comes
function walk(m, m0) { let i = m.i, p = m.pt, brg = m.brg, left = m0; const c = m.c;
  while (left > 0) { const j = m.dir > 0 ? i + 1 : i; if (j < 0 || j >= c.length) break;
    const d = dist(p, c[j]); if (d > 0.3) brg = brgOf(p, c[j]);
    if (d >= left) { const f = left / d; return { pt: [p[0] + (c[j][0] - p[0]) * f, p[1] + (c[j][1] - p[1]) * f], brg, i, left: 0 }; }
    left -= d; p = c[j]; i += m.dir; }
  const a = brg * Math.PI / 180; return { pt: [p[0] + Math.sin(a) * left / kx(p), p[1] + Math.cos(a) * left / KY], brg, i, left }; }
function ahead(v, dt, keep) {
  if (v < 0.7 || S.heading == null) return null;
  const m = S.freeLn;
  if (!m) { const a = S.heading * Math.PI / 180, p = [S.pos.lng, S.pos.lat]; return { pt: [p[0] + Math.sin(a) * v * dt / kx(p), p[1] + Math.cos(a) * v * dt / KY], brg: S.heading, on: null }; }
  const a = walk(m, v * dt), b = walk(m, v * dt + Math.max(6, Math.min(25, v + 5)));
  return { pt: keep(a.pt, a.brg, m.off), brg: a.brg, look: b.left > 0 ? a.brg : brgOf(a.pt, b.pt), on: null };
}

/* ---------- street, next cross street ---------- */
const F = { road: null, cand: null, t: 0, city: '', cityAt: null, cityT: 0, busy: false, km: 0, from: 0, prev: null, resume: false, sig: '' };
function street(me) {
  const m = S.freeLn, p = m ? m.pt : me, b = m ? m.brg : (S.pos.spd || 0) > 1 ? S.heading : null; let best = null;
  for (const n of IX.names) {
    if (S.mode === 'car' && n.cls === 'path') continue; if (!close(n, p, 45)) continue;
    const q = near(n.c, p); if (!q || q.d > (m ? 14 : 40)) continue;
    let t = b == null ? 0 : apart(q.brg, b); if (t > 90) t = 180 - t; if (m && t > 45) continue;
    const s = q.d + t / 6 - (F.road && n.name === F.road.name && n.ref === F.road.ref ? 5 : 0); if (!best || s < best.s) best = { s, n };
  }
  return best?.n || null;
}
// the next street that touches the one we are on, going our way
function crossing(road) {
  const m = S.freeLn; if (!m || !road || /motorway|trunk/.test(road.cls)) return null;
  const mine = IX.names.filter(n => n.name === road.name && n.ref === road.ref && close(n, m.pt, 30)).map(n => ({ n, q: near(n.c, m.pt) })).filter(x => x.q && x.q.d < 14).sort((a, b) => a.q.d - b.q.d)[0];
  if (!mine) return null;
  const dir = apart(mine.q.brg, m.brg) > 90 ? -1 : 1, c = mine.n.c, path = [mine.q.pt], S0 = [0]; let i = mine.q.i, sum = 0;
  while (sum < 450) { const j = dir > 0 ? i + 1 : i; if (j < 0 || j >= c.length) break; sum += dist(path[path.length - 1], c[j]); path.push(c[j]); S0.push(sum); i += dir; }
  if (path.length < 2) return null;
  let hit = null;
  for (const n of IX.names) {
    if (!n.name || n.name === road.name || /motorway|trunk|path|track|rail|ferry/.test(n.cls)) continue;
    if (!close(n, m.pt, 460)) continue;
    // both ways round: a side street ends on ours, or ours ends on it, or they cross
    const see = (at, d) => { if (d > 12 && d < 450 && (!hit || d < hit.d)) hit = { d, name: n.name }; };
    for (const e of n.c) { const q = near(path, e); if (q && q.d < 5) see(q.pt, S0[q.i] + dist(path[q.i], q.pt)); }
    for (let k = 1; k < path.length; k++) { if (hit && S0[k] > hit.d) break; const q = near(n.c, path[k]); if (q && q.d < 5) see(q.pt, S0[k]); }
  }
  return hit;
}
/* ---------- town (online, at most every 1.5 km; the last one stays when there is no signal nearby) ---------- */
async function town(me) {
  if (F.cityAt && dist(F.cityAt, me) > 8000) { F.city = ''; }
  if (F.busy || !navigator.onLine || Date.now() - F.cityT < 20000 || (F.city && F.cityAt && dist(F.cityAt, me) < 1500)) return;
  F.busy = true; F.cityT = Date.now();
  try {
    const p = (await (await fetch(`https://photon.komoot.io/reverse?lon=${me[0].toFixed(5)}&lat=${me[1].toFixed(5)}&limit=1${L('', '&lang=fr')}`, { signal: AbortSignal.timeout?.(8000) })).json()).features?.[0]?.properties;
    const city = p?.city || p?.town || p?.village || p?.county || (p?.type === 'city' ? p.name : ''), part = p?.district && p.district !== city ? p.district : '';
    if (city) { F.city = [part, city].filter(Boolean).join(', '); F.cityAt = me; }
  } catch {}
  F.busy = false;
}

/* ---------- places around ---------- */
function around(me) {
  const car = S.mode === 'car', moving = (S.pos.spd || 0) > 3, h = S.heading, max = car ? 800 : 400;
  const l = IX.pois.map(p => { const d = dist(me, p.at), b = brgOf(me, p.at), rel = h == null ? null : ((b - h + 540) % 360) - 180; return { ...p, d, b, rel }; })
    .filter(p => p.d < max && !(car && moving && p.rel != null && Math.abs(p.rel) > 95)); // while driving: only what is still ahead
  const hr = new Date().getHours(), w = k => SIGHT[k] ? (car ? 0.55 : 0.3) : !FOOD[k] ? 1 : /bar|beer/.test(k) ? (hr >= 17 || hr < 3 ? 0.6 : 2.5) : /cafe|bakery/.test(k) ? (hr < 17 && hr > 4 ? 0.5 : 0.9) : 0.55; // coffee in the morning, bars in the evening
  l.sort((a, b) => a.d * w(a.k) - b.d * w(b.k));
  const out = [], n = {}, by = new Set(); for (const p of l) { if (by.has(p.n)) continue; by.add(p.n); const g = FOOD[p.k] ? 'food' : SIGHT[p.k] ? 'sight' : p.k; n[g] = (n[g] || 0) + 1; if (n[g] > (g === 'food' || g === 'sight' ? 3 : 1)) continue; out.push(p); if (out.length >= 7) break; }
  return out;
}
const box = $('freeNear'); let shown = [];
function drawNear(me) {
  const l = around(me), sig = l.map(p => p.n + Math.round(p.d / 10) + (p.rel == null ? '' : Math.round(p.rel / 30))).join('|'); if (sig === F.sig) return;
  F.sig = sig;
  // the same places in the same order: only the distances and arrows change, so a tap never lands on another place
  if (l.length !== shown.length || l.some((p, i) => p.n !== shown[i].n || p.at[0] !== shown[i].at[0])) {
    box.textContent = '';
    l.forEach(p => { const b = document.createElement('button'), i = document.createElement('i'), n = document.createElement('b'), d = document.createElement('span'); b.type = 'button'; i.textContent = ICON[p.k]; n.textContent = p.n; b.append(i, n, d); box.append(b); });
    box.hidden = !l.length;
  }
  shown = l; l.forEach((p, i) => { box.children[i].lastChild.innerHTML = `<svg viewBox="0 0 24 24" style="transform:rotate(${Math.round(p.rel ?? p.b - map.getBearing())}deg)"><path d="M12 3 5 20l7-4 7 4L12 3Z"/></svg>${fmt(p.d)}`; });
}
box.addEventListener('click', e => { const b = e.target.closest('button'), p = b && shown[[...box.children].indexOf(b)]; if (!p) return;
  window.gpsShowPlace?.({ name: p.n, addr: window.gpsKind ? gpsKind(p.sub) : '', lng: p.at[0], lat: p.at[1] }); });

/* ---------- the card ---------- */
const DIRS = () => [L('north', 'nord'), L('northeast', 'nord-est'), L('east', 'est'), L('southeast', 'sud-est'), L('south', 'sud'), L('southwest', 'sud-ouest'), L('west', 'ouest'), L('northwest', 'nord-ouest')];
function tick(force) {
  if (!S.free) return;
  const now = performance.now(); if (!force && now - F.t < 450) return; F.t = now;
  for (const b of $('freeMode').children) { const on = String(b.dataset.free === S.mode); if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on); }
  const mins = Math.floor((Date.now() - F.from) / 60000);
  if (!S.pos) { const g = S.mode === 'plane' && window.gpsDepot?.blind(); set('freeRoad', g ? g[0] : L('Finding you…', 'Recherche de votre position…')); set('freeTown', g ? g[1] : L('Go near a window or outside', 'Approchez-vous d’une fenêtre ou sortez')); $('freeTown').hidden = false; size(); return; }
  const raw = S.raw ? [S.raw.lng, S.raw.lat] : [S.pos.lng, S.pos.lat], me = [S.pos.lng, S.pos.lat];
  // distance of this outing: only while really moving, so a parked phone adds nothing
  if (F.prev) { const d = dist(F.prev, raw); if (d > 400) F.prev = raw; else if ((S.pos.spd ?? 1) > 0.5 && d > Math.min(25, Math.max(10, (S.pos.acc || 5) * 1.6))) { F.km += d; F.prev = raw; } } else F.prev = raw;
  if (S.mode !== 'train' && S.mode !== 'plane' && (S.mode !== 'car' || !IX.at)) index(raw);
  const outing = () => { set('freeKm', F.km < 1000 ? Math.round(F.km / 10) * 10 + ' m' : gpsDec((F.km / 1000).toFixed(1)) + ' km'); set('freeMin', mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h ' + String(mins % 60).padStart(2, '0')); };
  const head = () => { const h = S.heading;
    town(raw); set('freeTown', F.city || ''); $('freeTown').hidden = !F.city;
    set('freeDir', h == null ? '' : L('Heading ', 'Vers ') + (h == null ? '' : L('', /^(est|ouest)/.test(DIRS()[Math.round(h / 45) % 8]) ? 'l’' : 'le ') + DIRS()[Math.round(h / 45) % 8]));
    $('freeArrow').firstElementChild.style.transform = `rotate(${Math.round((h || 0) - map.getBearing())}deg)`;
    outing(); };
  if (window.gpsDepot && (S.mode === 'train' || S.mode === 'plane')) { const c = gpsDepot.card(raw); if (c) { if (c === 'live') head(); else outing(); box.hidden = true; window.gpsHud.drawSpeed(); size(); return; } }
  if (S.mode === 'train' && window.gpsTrain) { gpsTrain.card(raw); head(); box.hidden = true; window.gpsHud.drawSpeed(); size(); return; } // the next stations (train.js)
  // a new street has to be seen twice in a row, so crossing one does not flash its name
  const n = street(raw), key = n ? n.name + '|' + n.ref : '', cur = F.road ? F.road.name + '|' + F.road.ref : null;
  if (key !== cur && (F.cand === key || cur == null)) F.road = n; F.cand = key;
  const r = F.road;
  set('freeRoad', r?.name || r?.ref || (!IX.names.length ? L('Loading the streets…', 'Chargement des rues…') : S.freeLn ? L('Unnamed road', 'Route sans nom') : L('Off the street', 'Hors de la rue')));
  const ref = r?.name && r.ref ? r.ref : ''; set('freeRef', ref); $('freeRef').hidden = !ref;
  head();
  const x = crossing(r); set('freeNext', x ? L('Next: ', 'Prochaine : ') + x.name + ' · ' + fmt(x.d) : ''); $('freeNext').hidden = !x;
  drawNear(me);
  if (navigator.onLine || window.gpsHud.SPD.limit) window.gpsHud.lookupLimit(raw[1], raw[0]); window.gpsHud.drawSpeed();
  size();
}
const size = () => { const v = $('hudTop').offsetHeight + 'px'; if (size.v !== v) document.body.style.setProperty('--hudTop', size.v = v); };
setInterval(() => tick(), 1000);

/* ---------- start, stop ---------- */
function start(mode, auto) {
  if (S.nav || S.free) return;
  window.gpsScout?.forget(); if (S.route) window.gpsEndRoute?.();
  window.gpsHud?.stop();
  if (S.mode !== mode) window.gpsSetMode(mode);
  document.activeElement?.blur?.();
  Object.assign(F, { road: null, cand: null, sig: '', resume: false }); if (!auto || !F.from) Object.assign(F, { km: 0, from: Date.now(), prev: null }); shown = []; box.textContent = ''; box.hidden = true; match.on = null; window.gpsTrain?.hide(); window.gpsTrain?.reset(); window.gpsDepot?.reset(); size.v = null;
  $('wmAsk')?.remove(); window.gpsFreeCam(true); tick(true);
  if (auto !== 'back') window.gpsToast(mode === 'train' ? L('Your train waits at the nearest station', 'Votre train attend à la gare la plus proche') : mode === 'plane' ? L('Your plane waits at the nearest airport', 'Votre avion attend à l’aéroport le plus proche') : auto ? L('Free drive: the map follows you. End stops it.', 'Conduite libre : la carte vous suit. Fin pour arrêter.')
    : mode === 'car' ? L('Free drive: the map follows you', 'Conduite libre : la carte vous suit') : L('Free walk: the map follows you', 'Marche libre : la carte vous suit'), 2600);
}
let quietTill = 0, fast = 0; // "End" is respected: no automatic start again until the car has been parked 2 minutes
function stop(byHand) { F.resume = false; if (byHand) { quietTill = Infinity; F.from = 0; } if (S.free) window.gpsFreeCam(false); if (byHand && !S.nav && !S.route && ['foot', 'train', 'plane'].includes(S.mode)) window.gpsSetMode('car'); } // ended by hand: your car is back
const pause = () => { if (S.free) { stop(); F.resume = true; } };
const resume = () => { if (F.resume && !S.route && !S.nav && !S.place && !window.gpsScout?.state.on) start(['foot', 'train', 'plane'].includes(S.mode) ? S.mode : 'car', 'back'); };
for (const b of document.querySelectorAll('#freeRow [data-free]')) b.addEventListener('click', () => start(b.dataset.free));
for (const b of $('freeMode').children) b.addEventListener('click', () => { if (S.mode === b.dataset.free) return; if (S.mode === 'train' || S.mode === 'plane') { shown = []; F.sig = ''; box.textContent = ''; } window.gpsSetMode(b.dataset.free); window.gpsTrain?.hide(); window.gpsTrain?.reset(); window.gpsDepot?.reset(); match.on = null; S.freeLn = null; F.road = null; window.gpsFollow(true); tick(true); });
$('freeFind').addEventListener('click', () => { stop(); F.resume = true; setTimeout(() => $('q').focus(), 60); });
// the search was opened from free mode and left empty: back to following
$('q').addEventListener('blur', () => setTimeout(() => { if (F.resume && !$('q').value.trim() && document.activeElement !== $('q')) resume(); }, 1200));

/* Driving off without a destination starts it by itself, as long as nothing else is open on the screen. */
let still = 0;
setInterval(() => {
  const v = S.pos?.spd || 0, now = Date.now();
  if (v < 1) { still ||= now; if (quietTill === Infinity && now - still > 120e3) quietTill = 0; } else still = 0;
  const busy = S.free || S.nav || S.route || S.place || !S.follow || S.mode !== 'car' || document.hidden || !$('layerMenu').hidden || !$('results').hidden || $('q').value.trim() || document.activeElement === $('q')
    || ['nearOn', 'safeOn', 'plOn', 'wxOn', 'scoutOn', 'backOn'].some(c => document.body.classList.contains(c)) || (S.pos?.acc || 99) > 40 || now < quietTill;
  fast = !busy && v > 6 ? fast + 1 : 0;
  if (fast >= 4) { fast = 0; start('car', true); }
}, 1000);

// a trip on foot chosen from free walk: free walk comes back on arrival
const trip = () => { const on = S.mode === 'foot' && (S.free || F.resume); stop(); F.resume = on; };
window.gpsFree = { SIGHT, read: index, trip, match, ahead, tick, road: () => F.road, start, stop, pause, resume, index: IX, state: F };
})();
