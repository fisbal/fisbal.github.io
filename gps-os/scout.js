/* GPS OS look around + bring me back.
   Look around: the map lets go of you, so you can explore a street, a district or another city before going there.
   Drag the map, or go along the roads with the arrows; the card names the street under the mark, how far it is from
   you, and the restaurants, sights and shops around it.
   Bring me back: one tap to a place you know (your car, where you started, your trail, your saved places), to a
   well-known place of the area (its centre, station, tourist office…) or to help (hospital, police, pharmacy).
   Everything is read from the map pieces themselves, saved or online, so both work with no signal on a saved map.
   The map cannot tell whether a place is safe or open: the app never says that it is. */
(() => {
const S = window.gpsS, map = window.gpsMap, F = window.gpsFree, PK = self.GPSPK, $ = id => document.getElementById(id);
if (!S || !map || !F || !PK) return;
const L = window.gpsL || (a => a);
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } } };
const KY = 110540, kx = p => Math.cos(p[1] * Math.PI / 180) * 111320, dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY);
const brgOf = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a), (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360, apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const fmt = m => m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 10000 ? 0 : 1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const walkMin = m => Math.max(1, Math.round(m * 1.3 / 75)); // streets are longer than the straight line
const me = () => S.raw ? [S.raw.lng, S.raw.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null;
const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; if (t === 'button') e.type = 'button'; return e; };
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

/* ---------- names around a point, from the zoom 14 map pieces (saved on the device, or online) ---------- */
const TILES = new Map();
function piece(x, y) {
  const k = x + '/' + y; let p = TILES.get(k); if (p) { TILES.delete(k); TILES.set(k, p); return p; }
  const tpl = map.getSource('openmaptiles')?.tiles?.[0]?.replace('gpsos://', 'https://') || 'https://tiles.openfreemap.org/planet/_/{z}/{x}/{y}.pbf';
  p = window.gpsWorld.load(tpl.replace('{z}', 14).replace('{x}', x).replace('{y}', y), AbortSignal.timeout?.(20000)).then(b => PK.names(b, 14, x, y).map(f => ({ n: f.n, c: f.c, l: f.l, at: [f.x, f.y] })));
  TILES.set(k, p); p.catch(() => TILES.delete(k)); if (TILES.size > 40) TILES.delete(TILES.keys().next().value);
  return p;
}
async function names(p, r) { // { list, miss }: everything named within r metres
  const n = 16384, xy = q => { const a = q[1] * Math.PI / 180; return [(q[0] + 180) / 360 * n, (1 - Math.asinh(Math.tan(a)) / Math.PI) / 2 * n]; };
  const [x0, y0] = xy([p[0] - r / kx(p), p[1] + r / KY]).map(Math.floor), [x1, y1] = xy([p[0] + r / kx(p), p[1] - r / KY]).map(Math.floor), jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) jobs.push(piece((x + n) % n, y));
  const got = await Promise.allSettled(jobs), list = [];
  for (const g of got) if (g.status === 'fulfilled') for (const f of g.value) { const d = dist(p, f.at); if (d <= r) list.push({ ...f, d }); }
  return { list: list.sort((a, b) => a.d - b.d), miss: got.every(g => g.status === 'rejected') };
}

/* ---------- what counts as what ---------- */
const FOOD = { restaurant: '🍴', fast_food: '🍔', food_court: '🍔', cafe: '☕', bakery: '🥐', ice_cream: '🍦', bar: '🍺', pub: '🍺', biergarten: '🍺' };
const SIGHT = { ...F.SIGHT, park: '🌳', beach: '🏖️', nature_reserve: '🌿', national_park: '🌿', theatre: '🎭', marketplace: '🧺', arts_centre: '🎨', artwork: '🗿' };
const STAY = { hotel: '🛏️', hostel: '🛏️', guest_house: '🛏️', motel: '🛏️', bed_and_breakfast: '🛏️', camp_site: '⛺', chalet: '🛏️' };
const SHOP = { supermarket: '🛒', grocery: '🛒', convenience: '🏪', mall: '🛍️', department_store: '🛍️', clothes: '👕', gift: '🎁', souvenir: '🎁', pharmacy: '💊', fuel: '⛽', bank: '🏦', atm: '🏧', hospital: '🏥', clinic: '🏥', police: '🚓', bus_station: '🚌', station: '🚉' };
const GROUPS = [
  { k: 'all', i: '✨', t: () => L('Everything', 'Tout') }, { k: 'food', i: '🍴', t: () => L('Food', 'Restos'), m: FOOD }, { k: 'sight', i: '📸', t: () => L('Sights', 'À voir'), m: SIGHT },
  { k: 'stay', i: '🛏️', t: () => L('Hotels', 'Hôtels'), m: STAY }, { k: 'shop', i: '🛒', t: () => L('Shops and services', 'Commerces et services'), m: SHOP }];
const groupOf = c => GROUPS.find(g => g.m?.[c]);

/* ---------- look around ---------- */
const X = { on: false, back: false, kind: 'all', seq: 0, brg: 0, marks: [], t: 0, going: 0 };
const box = el('section', 'card'); box.id = 'scout'; box.hidden = true; box.setAttribute('aria-label', L('Look around', 'Explorer'));
const mark = el('div'); mark.id = 'scoutMark'; mark.hidden = true; mark.setAttribute('aria-hidden', 'true');
mark.innerHTML = '<svg viewBox="0 0 40 52"><path d="M20 50C16 40 4 32 4 19a16 16 0 0 1 32 0c0 13-12 21-16 31Z" fill="#0a5cff" stroke="#fff" stroke-width="3"/><circle cx="20" cy="19" r="6" fill="#fff"/></svg>';
const head = el('div', 'scHead'), txt = el('div', 'scTxt'), title = el('b'), sub = el('small'), shut = el('button', 'scX', '×'); shut.setAttribute('aria-label', L('Stop looking around', 'Arrêter d’explorer'));
txt.append(title, sub); head.append(el('i', '', '🔭'), txt, shut);
const kinds = el('div', 'scKinds'), row = el('div', 'scRow'), foot = el('div', 'scFoot'), pad = el('div', 'scPad');
const arrow = (d, label, f) => { const b = el('button'); b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`; b.setAttribute('aria-label', label); b.title = label; b.addEventListener('click', f); pad.append(b); return b; };
arrow('M20 18v-5a5 5 0 0 0-5-5H5M9 4 5 8l4 4', L('Turn left', 'Tourner à gauche'), () => turn(-1));
arrow('M12 20V5M6 11l6-6 6 6', L('Go along this road', 'Avancer sur cette route'), () => go()).className = 'fwd';
arrow('M4 18v-5a5 5 0 0 1 5-5h10M15 4l4 4-4 4', L('Turn right', 'Tourner à droite'), () => turn(1));
const dir = el('button', 'scGo', L('Directions', 'Itinéraire')), home = el('button', 'scMe', L('Back to me', 'Revenir à moi')); foot.append(pad, dir, home);
for (const g of GROUPS) { const b = el('button', '', `${g.i} ${g.t()}`); b.dataset.k = g.k; b.addEventListener('click', () => { X.kind = g.k; paintKinds(); drawPlaces(); }); kinds.append(b); }
const paintKinds = () => { for (const b of kinds.children) b.setAttribute('aria-pressed', String(b.dataset.k === X.kind)); };
box.append(head, kinds, row, foot); document.body.append(mark, box);

const centre = () => { const c = map.getCenter(); return [c.lng, c.lat]; };
const seat = () => { const c = map.project(map.getCenter()); mark.style.left = c.x + 'px'; mark.style.top = c.y + 'px'; };
// the mark stays in the middle of the part of the map that is free: above the card on a phone, beside it on a wide screen
function pads() {
  const r = box.getBoundingClientRect(), side = r.width < innerWidth * 0.62;
  return side ? { left: Math.round(r.right), right: 0, top: 0, bottom: 0 } : { left: 0, right: 0, top: 70, bottom: Math.round(innerHeight - r.top) };
}
function open(at) { // at: [lng, lat], or nothing for where the map is now
  if (S.nav) return;
  if (S.route) window.gpsEndRoute?.();
  hideBack(); window.gpsNearby?.close(); window.gpsSafety?.close(); window.gpsPlaces?.close(); $('layerMenu').hidden = true;
  F.pause(); // free drive or walk waits, and comes back afterwards
  if (S.place) { X.on = true; $('btnClosePlace').click(); }
  X.on = true; X.back = false; if (S.follow) window.gpsFollow(false);
  $('wmAsk')?.remove(); document.body.classList.add('scoutOn'); box.hidden = mark.hidden = false; paintKinds(); X.brg = map.getBearing(); X.sig = '';
  title.textContent = L('Drag the map to look around', 'Glissez la carte pour explorer'); sub.textContent = '';
  const far = at || me() && dist(centre(), me()) > 300 && !X.kept ? at || me() : null; X.kept = false;
  map.easeTo({ center: far || centre(), zoom: Math.max(16, Math.min(17.4, map.getZoom())), pitch: 50, padding: pads(), duration: 700 });
  seat(); clearTimeout(X.t); X.t = setTimeout(look, 800);
}
function leave() { X.on = false; X.seq++; clearTimeout(X.t); box.hidden = mark.hidden = true; document.body.classList.remove('scoutOn'); for (const m of X.marks) m.remove(); X.marks = []; }
function close() { // back to where you are
  if (!X.on) return; leave(); X.back = false; map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 0 });
  if (S.pos) { window.gpsFollow(true); if (F.state.resume) F.resume(); else map.easeTo({ center: [S.pos.lng, S.pos.lat], zoom: 16.5, duration: 700 }); }
}
// a place or a route was opened from here: closing it comes back to the same spot
const hold = () => { if (X.on) { X.back = true; X.at = centre(); leave(); map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 0 }); } };
const again = () => { if (X.on) return true; if (!X.back || S.nav) return false; X.kept = true; open(X.at); return true; };
shut.addEventListener('click', close); home.addEventListener('click', close);
addEventListener('gps-follow', e => { if (e.detail && X.on) { leave(); X.back = false; F.resume(); } }); // the target button

map.on('move', () => { if (X.on) seat(); });
map.on('moveend', () => { if (!X.on) return; clearTimeout(X.t); X.t = setTimeout(look, 350); });
addEventListener('resize', () => { if (X.on) setTimeout(() => { if (X.on) map.easeTo({ padding: pads(), duration: 0 }); seat(); }, 250); });

const nearLine = (c, p) => { const k = kx(p); let b = null;
  for (let i = 1; i < c.length; i++) { const ax = (c[i - 1][0] - p[0]) * k, ay = (c[i - 1][1] - p[1]) * KY, dx = (c[i][0] - c[i - 1][0]) * k, dy = (c[i][1] - c[i - 1][1]) * KY, q = dx * dx + dy * dy; if (!q) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)), d = Math.hypot(ax + t * dx, ay + t * dy); if (!b || d < b.d) b = { d, pt: [c[i - 1][0] + t * (c[i][0] - c[i - 1][0]), c[i - 1][1] + t * (c[i][1] - c[i - 1][1])], brg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 }; }
  return b; };
const within = (r, p, m) => { const w = m / kx(p), h = m / KY; return r.b[2] > p[0] - w && r.b[0] < p[0] + w && r.b[3] > p[1] - h && r.b[1] < p[1] + h; };
const nearest = (l, p, m) => { let b = null; for (const r of l) { if (!within(r, p, m)) continue; const q = nearLine(r.c, p); if (q && q.d <= m && (!b || q.d < b.d)) b = { ...q, r }; } return b; };

const DIRS = () => L(['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'], ['au nord', 'au nord-est', 'à l’est', 'au sud-est', 'au sud', 'au sud-ouest', 'à l’ouest', 'au nord-ouest']);
async function look() { // the map came to rest: what is here?
  const my = ++X.seq, p = centre(), m = me(); F.read(p);
  const st = nearest(F.index.names, p, 45)?.r, d = m && dist(m, p);
  X.street = st ? st.name || st.ref : '';
  const got = await names(p, 900); if (my !== X.seq || !X.on) return;
  X.list = got.list; X.miss = got.miss;
  const town = X.list.find(f => f.l === 'place' && /^(city|town|village|suburb|neighbourhood|quarter|hamlet)$/.test(f.c))?.n || '';
  X.town = town;
  title.textContent = X.street || town || (got.miss ? L('This part of the map is not saved', 'Cette partie de la carte n’est pas enregistrée') : map.getZoom() < 13 ? L('Zoom in to see the streets', 'Rapprochez-vous pour voir les rues') : L('Off the street', 'Hors de la rue'));
  sub.textContent = [X.street ? town : '', d == null ? '' : d < 40 ? L('You are here', 'Vous êtes ici') : fmt(d) + ' ' + DIRS()[Math.round(brgOf(m, p) / 45) % 8] + L(' of you', ' de vous'), d > 40 && d < 4000 ? L('about ', 'environ ') + walkMin(d) + L(' min on foot', ' min à pied') : ''].filter(Boolean).join(' · ');
  drawPlaces();
}
function pick() {
  const by = new Set(), n = {}, out = [], room = { food: 6, sight: 5, stay: 2, shop: 3 };
  for (const f of X.list || []) { const g = f.l === 'poi' || f.l === 'park' ? groupOf(f.l === 'park' && !SIGHT[f.c] ? 'park' : f.c) : null; if (!g || (X.kind !== 'all' && g.k !== X.kind)) continue;
    if (by.has(f.n)) continue; by.add(f.n); n[g.k] = (n[g.k] || 0) + 1; if (X.kind === 'all' && n[g.k] > room[g.k]) continue;
    out.push({ ...f, i: g.m[f.c] || g.m.park }); if (out.length >= 14) break; }
  return out;
}
const show = f => window.gpsShowPlace?.({ name: f.n, addr: [cap(gpsKind(f.c)), X.town].filter(Boolean).join(' · '), lng: f.at[0], lat: f.at[1] });
function drawPlaces() {
  const l = pick(), sig = X.kind + l.map(f => f.n + Math.round(f.d / 20)).join('|') + !!X.miss; if (sig === X.sig && X.marks.length) return; X.sig = sig;
  for (const m of X.marks) m.remove(); X.marks = []; row.textContent = ''; row.scrollLeft = 0;
  if (!l.length) { row.append(el('p', '', X.miss ? L('Save this area on Wi-Fi first (Layers, Offline maps).', 'Enregistrez d’abord cette zone en Wi-Fi (Couches, Cartes hors ligne).') : L('Nothing of this kind on the map right here. Move a bit farther.', 'Rien de ce genre sur la carte ici. Déplacez-vous un peu.'))); return; }
  for (const f of l) {
    const b = el('button'), t = el('span'); t.append(el('b', '', f.n), el('small', '', `${cap(gpsKind(f.c))} · ${fmt(f.d)}`)); b.append(el('i', '', f.i), t); b.addEventListener('click', () => show(f)); row.append(b);
    const k = el('button', 'scPin', f.i); k.title = f.n; k.setAttribute('aria-label', f.n); k.addEventListener('click', e => { e.stopPropagation(); show(f); }); X.marks.push(new maplibregl.Marker({ element: k }).setLngLat(f.at).addTo(map));
  }
}
dir.addEventListener('click', async () => {
  const p = centre(), n = X.street || X.town || L('The spot you chose', 'Le point choisi'); if (dir.disabled) return;
  dir.disabled = true; dir.textContent = L('Finding the way…', 'Recherche…');
  try { await window.gpsRouteTo({ name: n, addr: X.street ? X.town || '' : '', lng: p[0], lat: p[1] }); } finally { dir.disabled = false; dir.textContent = L('Directions', 'Itinéraire'); }
});

/* along the roads, a stretch at a time: always the road that goes on straightest */
const ways = (p, m) => { const out = []; for (const r of F.index.roads) { if (!within(r, p, m)) continue; const q = nearLine(r.c, p); if (q && q.d <= m) for (const b of [q.brg, (q.brg + 180) % 360]) out.push({ b, d: q.d, pt: q.pt, r }); } return out; };
const step = (p, b, m) => [p[0] + Math.sin(b * Math.PI / 180) * m / kx(p), p[1] + Math.cos(b * Math.PI / 180) * m / KY];
const onRoad = p => { F.read(p); return nearest(F.index.roads, p, 120)?.pt; };
const noRoad = () => window.gpsToast(map.getZoom() < 14 ? L('Zoom in to follow the roads', 'Rapprochez-vous pour suivre les routes') : L('No road here. Drag the map to one.', 'Pas de route ici. Glissez la carte vers une route.'), 2600);
function go() {
  if (performance.now() < X.going) return;
  let p = onRoad(centre()), b = map.getBearing(), n = 0; if (!p) return noRoad();
  const best = (l, tol) => l.filter(w => apart(w.b, b) < tol).sort((a, c) => a.d * 3 + apart(a.b, b) - c.d * 3 - apart(c.b, b))[0];
  const w0 = best(ways(p, 6), 91); if (!w0) return noRoad(); b = w0.b;
  for (; n < 15; n++) { const q = step(p, b, 9), w = best(ways(q, 7), 65); if (!w) break; p = w.pt; b = w.b; }
  if (!n) { window.gpsToast(L('The road ends here. Turn to go on.', 'La route finit ici. Tournez pour continuer.'), 2400); return; }
  X.going = performance.now() + 900; map.easeTo({ center: p, bearing: b, zoom: Math.max(17, map.getZoom()), pitch: 60, duration: 900, easing: t => t });
}
function turn(side) { // the next road to that side; in the middle of a block, that is turning around
  const p = onRoad(centre()); if (!p) return noRoad();
  const b = map.getBearing(), l = ways(p, 14).map(w => ({ ...w, a: ((w.b - b) * side + 720) % 360 })).filter(w => w.a > 25 && w.a < 335).sort((a, c) => a.a - c.a)[0]; if (!l) return noRoad();
  map.easeTo({ center: l.pt, bearing: l.b, zoom: Math.max(17, map.getZoom()), pitch: 60, duration: 600 });
}

/* ---------- bring me back ---------- */
const sheet = el('section', 'card'); sheet.id = 'backSheet'; sheet.hidden = true; sheet.setAttribute('aria-label', L('Bring me back', 'Ramenez-moi')); document.body.append(sheet);
const hideBack = () => { sheet.hidden = true; document.body.classList.remove('backOn'); };
let ask = 0;
const HOME_NEAR = 20e3; // home comes first when it is this close
const PLACE_I = { home: '🏠', work: '💼', school: '🎓', friend: '👥', fav: '⭐' };
const NOT_CARE = /physio|dent|kin[eéa]|massage|v[eé]t|est[eéh]|podia|optom|chiro|prenatal|psych|fertil/i; // a "clinic" that cannot help with an injury
const nearName = (l, re, ok = () => true) => l.find(f => f.l === 'poi' && re.test(f.c) && ok(f));
// none on the map right around: the saved maps as far as they go, then OpenStreetMap when online
async function farther(re, what, p) {
  const s = await window.gpsWorld.closest?.(c => re.test(c), p, 60).catch(() => null); if (s) return s;
  if (!navigator.onLine || !window.gpsOverpass) return null;
  try {
    const q = `[out:json][timeout:8];nwr(around:25000,${p[1].toFixed(4)},${p[0].toFixed(4)})[${what === 'hotel' ? 'tourism' : 'amenity'}=${what}];out center tags 40;`, j = await Promise.race([window.gpsOverpass(q).then(r => r.json()), new Promise(r => setTimeout(r, 9000))]);
    return (j?.elements || []).map(e => ({ n: e.tags?.name || cap(gpsKind(what)), at: [e.lon ?? e.center?.lon, e.lat ?? e.center?.lat] })).filter(e => e.at[0] != null).sort((a, b) => dist(p, a.at) - dist(p, b.at))[0] || null;
  } catch { return null; }
}
async function showBack() {
  if (!S.pos) { $('btnLocate').click(); window.gpsToast(L('Finding you first. Try again in a moment.', 'Je vous cherche d’abord. Réessayez dans un instant.'), 3500); return; }
  const my = ++ask, p = me(), T = {};
  if (X.on) close();
  window.gpsNearby?.close(); window.gpsSafety?.close(); window.gpsPlaces?.close(); window.gpsGuide?.hide();
  sheet.textContent = ''; sheet.hidden = false; sheet.scrollTop = 0; document.body.classList.add('backOn');
  const h = el('div', 'bsHead'), x = el('button', 'scX', '×'); x.setAttribute('aria-label', L('Close', 'Fermer')); x.onclick = hideBack; h.append(el('b', '', L('Bring me back', 'Ramenez-moi')), x); sheet.append(h);
  const sec = t => { const d = el('div', 'bsSec'); d.hidden = true; d.append(el('h3', '', t)); sheet.append(d); return d; };
  const safe = sec(L('Home, help and shelter', 'Maison, aide et abri')), mine = sec(L('Where you were, and your places', 'D’où vous venez, et vos lieux')), known = sec(L('Well-known places here', 'Lieux connus du coin'));
  const line = (to, i, name, what, at, run, slot) => { const d = at ? dist(p, at) : 0, b = el('button', 'bsRow'), t = el('span'); t.append(el('b', '', name), el('small', '', [what, at && fmt(d), at && d < 4000 && S.mode !== 'car' ? walkMin(d) + L(' min on foot', ' min à pied') : ''].filter(Boolean).join(' · ')));
    b.append(el('i', '', i), t, el('em', '', L('Go', 'Aller'))); b.onclick = () => { hideBack(); run ? run() : bring({ name, at }); }; slot ? slot.replaceWith(b) : to.append(b); to.hidden = false; };
  // these rows keep their place while the map is read, so a tap never lands on another one
  const slots = {}, slot = (k, i, name) => { const d = el('div', 'bsRow wait'), t = el('span'); t.append(el('b', '', name), el('small', '', L('Looking…', 'Recherche…'))); d.append(el('i', '', i), t); slots[k] = { d, i, name }; safe.append(d); safe.hidden = false; };
  const fill = (k, f) => { const o = slots[k]; if (f) line(safe, o.i, f.n, f.n === o.name ? '' : o.name, f.at, null, o.d); else o.d.querySelector('small').textContent = L('None found on the map around here', 'Aucun sur la carte aux alentours'); };
  // yours: kept on the phone, so they are there at once
  const b = window.gpsGuide?.base(); if (b && dist(p, b.at) > 60) line(mine, b.car ? '🚗' : '🚩', window.gpsGuide.baseName(b), '', b.at);
  const tr = window.gpsSafety?.trail() || 0; if (S.mode === 'foot' && tr > 80) line(mine, '👣', L('Back the way you came', 'Par le même chemin'), L('your trail, ', 'votre trace, ') + fmt(tr), null, () => { window.gpsSafety.back(); if (S.route && !S.nav) $('btnGo').click(); });
  const own = (window.gpsPlaces?.all() || []).map(q => ({ q, d: dist(p, [q.lng, q.lat]) })).filter(o => o.d > 60).sort((a, c) => a.d - c.d), close2 = own.filter(o => o.d < 150e3 && !(o.q.kind === 'home' && o.d < HOME_NEAR)).slice(0, 5), hm = own.find(o => o.q.kind === 'home' && o.d < HOME_NEAR);
  if (hm) line(safe, '🏠', L('Home', 'Maison'), hm.q.addr || '', [hm.q.lng, hm.q.lat]);
  for (const { q } of close2) line(mine, PLACE_I[q.kind] || '⭐', window.gpsPlaces.title(q), q.addr || '', [q.lng, q.lat]);
  slot('hosp', '🏥', L('Hospital', 'Hôpital')); slot('clinic', '🩺', L('Clinic', 'Clinique')); slot('police', '🚓', L('Police', 'Police')); slot('hotel', '🛏️', L('Hotel', 'Hôtel'));
  const keep = el('button', 'bsKeep', L('📌 Remember where I am now', '📌 Retenir où je suis')); keep.onclick = () => { hideBack(); window.gpsPlaces.save({ name: '', addr: '', lng: p[0], lat: p[1] }); }; mine.append(keep); mine.hidden = false;
  const wait = el('p', 'muted small', L('Looking at the map around you…', 'Lecture de la carte autour de vous…')); sheet.append(wait);
  const got = await names(p, 3000).catch(() => ({ list: [], miss: true })); if (my !== ask || sheet.hidden) return;
  const l = got.list, used = new Set(), add = (to, i, what, f) => { if (!f || used.has(f.n)) return; used.add(f.n); line(to, i, f.n, what, f.at); };
  const c = ['city', 'town', 'village', 'hamlet'].map(k => l.find(f => f.l === 'place' && f.c === k)).find(Boolean); // the biggest one around
  if (c) line(known, '🏙️', L('Centre of ', 'Centre de ') + c.n, '', c.at);
  add(known, 'ℹ️', L('Tourist information', 'Info touristique'), nearName(l, /^information$/, f => /tour|visit|info|bureau|centre|center|ict/i.test(f.n)));
  add(known, '🚉', L('Station', 'Gare'), nearName(l, /^(station|bus_station|ferry_terminal)$/));
  add(known, '📸', L('Sight', 'À voir'), nearName(l, /^(attraction|museum|castle)$/));
  add(known, '🧺', L('Market', 'Marché'), nearName(l, /^marketplace$/)); add(known, '🏛️', L('Town hall', 'Hôtel de ville'), nearName(l, /^townhall$/));
  if (known.children.length < 5) add(known, '🛍️', L('Shopping centre', 'Centre commercial'), nearName(l, /^(mall|department_store)$/));
  if (known.children.length < 5) add(known, '🌳', L('Park', 'Parc'), l.find(f => (f.l === 'poi' || f.l === 'park') && f.c === 'park'));
  const hs = (await window.gpsSafety?.hospitals?.() || []).map(q => ({ n: q.name, at: q.ll, d: dist(p, q.ll) })).filter(q => q.d < 60e3).sort((a, d) => a.d - d.d)[0]; if (my !== ask || sheet.hidden) return;
  const by = re => nearName(l, re), HOTEL = /^(hotel|hostel|motel|guest_house)$/, found = [[hs, by(/^hospital$/)].filter(Boolean).sort((a, d) => a.d - d.d)[0], nearName(l, /^(clinic|doctors)$/, f => !NOT_CARE.test(f.n)),
    l.filter(f => f.l === 'poi' && f.c === 'police').sort((a, d) => a.d - (/poli[cz]/i.test(a.n) ? 800 : 0) - d.d + (/poli[cz]/i.test(d.n) ? 800 : 0))[0], by(HOTEL)]; // a real police post before an office of investigators
  await Promise.all([['hosp', /^hospital$/, 'hospital'], ['clinic', /^(clinic|doctors)$/, 'clinic'], ['police', /^police$/, 'police'], ['hotel', HOTEL, 'hotel']].map(async ([k, re, what], i) => { const f = found[i] || await farther(re, what, p); if (my === ask) fill(k, f); }));
  if (my !== ask || sheet.hidden) return;
  const sos = el('button', 'bsKeep', L('🆘 Lost? Call or text my position', '🆘 Perdu ? Appeler ou envoyer ma position')); sos.onclick = () => { hideBack(); window.gpsSafety?.open(); }; wait.before(sos);
  wait.textContent = got.miss ? L('The map around you is not saved, so only your own places are listed.', 'La carte autour de vous n’est pas enregistrée : seuls vos lieux sont listés.') : L('From the free map. It does not know whether a place is open or safe right now.', 'Selon la carte libre. Elle ne sait pas si un lieu est ouvert ou sûr en ce moment.');
}
async function bring(t) { // straight to the directions; with no route, the arrow that needs no signal
  const d = dist(me() || t.at, t.at);
  if (S.nav) window.gpsEndRoute();
  const m = ['car', 'foot', 'bike'].includes(S.mode) ? S.mode : d < 2500 ? 'foot' : 'car'; if (m !== S.mode) window.gpsSetMode(m); if (m === 'foot' && d < 8000) S.modeAt = Date.now();
  const old = S.route; await window.gpsRouteTo({ name: t.name, addr: '', lng: t.at[0], lat: t.at[1] });
  if (S.route && S.route !== old) { if (!S.nav) $('btnGo').click(); return; }
  window.gpsSafety?.aim({ name: t.name, ll: t.at }); window.gpsToast(L('No route here: follow the red arrow, it needs no signal.', 'Pas d’itinéraire ici : suivez la flèche rouge, sans signal.'), 5500); F.resume();
}

/* ---------- the buttons: position card, free walk and drive, place card ---------- */
const put = (to, cls, i, t, f, first) => { const b = el('button', cls); b.append(el('i', '', i), el(to.id === 'guideRow' ? 'b' : 'span', '', t)); b.addEventListener('click', f); first ? to.prepend(b) : to.append(b); return b; };
const lookT = L('Look around', 'Explorer'), backT = L('Bring me back', 'Ramenez-moi');
put($('freeRow'), 'soft', '🔭', lookT, () => open()); put($('freeRow'), 'soft', '↩️', backT, showBack);
put($('guideRow'), 'always', '↩️', backT, showBack, true); put($('guideRow'), 'always still', '🔭', lookT, () => open(), true);
const pl = el('button', 'ghost', '🔭 ' + L('Look around there', 'Explorer autour')); pl.id = 'btnScout'; pl.addEventListener('click', () => { const r = S.place; if (r) open([r.lng, r.lat]); }); $('placeCard').append(pl);
// at the wheel, the map stays on the road: looking around is for when the car has stopped
setInterval(() => { const v = S.mode === 'car' && (S.pos?.spd || 0) > 2; if (v !== X.roll) document.body.classList.toggle('rolling', X.roll = v); }, 1000);
window.gpsScout = { open, close, hold, again, forget: () => { X.back = false; }, back: showBack, hideBack, go, turn, names, state: X };
})();
