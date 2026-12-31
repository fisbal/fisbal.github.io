/* GPS OS · Lost? Get help (made for walkers: lost in a forest, on a trail, in a strange city)
   - Where am I, as precise as the phone can be: fixes are averaged while you stand still (weighted by their accuracy),
     shown as coordinates (decimal and degrees-minutes-seconds), a plus code (Open Location Code, open standard,
     works without internet) and the accuracy in metres, plus the nearest road when online.
   - Tell someone exactly where you are: call 911 (112 outside North America) with your coordinates on screen to read out,
     text your position to your emergency contact (a plain SMS works with no data), or share it with any app.
   - Get back to safety: a breadcrumb trail is saved on the phone while you walk, and "Take me back" guides you along it
     in reverse, offline. Go home or to the nearest hospital: a walking route (paths and trails from OpenStreetMap)
     when there is internet or a saved offline area, and a compass arrow with the distance that always works, even
     with no signal at all. Nearest hospitals are remembered for offline use.
   Free and private: everything stays on this phone; the hospital list comes from OpenStreetMap (Overpass). */
(() => {
const map = window.gpsMap, S = window.gpsS; if (!map || !S) return;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
const L = (en, f) => (fr() && f ? f : en);
const toast = (m, ms) => window.gpsToast?.(m, ms);
const hav = (a, b) => { const R = 6371e3, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(Math.min(1, x))); };
const brg = (a, b) => { const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r), x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r); return (Math.atan2(y, x) / r + 360) % 360; };
const fmtD = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', fr() ? ',' : '.') + ' km' : Math.max(1, Math.round(m)) + ' m';
const compass = b => (fr() ? ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'])[Math.round(b / 45) % 8];

/* ---------- plus code (Open Location Code, open standard by Google, Apache 2.0 spec) ---------- */
const OLC = '23456789CFGHJMPQRVWX';
function plusCode(lat, lng) {
  // integer arithmetic at the 11-digit resolution (about 3 x 3 m): lat in 1/40000°, lng in 1/32000°
  let la = Math.floor((Math.min(89.9999999, Math.max(-90, lat)) + 90) * 40000 + 1e-7), lo = Math.floor((((lng + 180) % 360 + 360) % 360) * 32000 + 1e-7);
  const grid = OLC[(la % 5) * 4 + (lo % 4)]; la = Math.floor(la / 5); lo = Math.floor(lo / 4);
  let pairs = '';
  for (let i = 0; i < 5; i++) { pairs = OLC[la % 20] + OLC[lo % 20] + pairs; la = Math.floor(la / 20); lo = Math.floor(lo / 20); }
  return pairs.slice(0, 8) + '+' + pairs.slice(8) + grid;
}
const dms = (v, pos, neg) => { const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60), s = ((a - d) * 60 - m) * 60; return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`; };

/* ---------- precise position: average the fixes while you stand still ---------- */
const P = { buf: [], lastT: 0, best: null, battery: null };
function feed() {
  const p = S.pos; if (!p || (p.t === P.lastT && !p.pinned === !P.pinned && !p.pinned)) return; P.lastT = p.t;
  if (!p.pinned !== !P.pinned) { P.buf = []; P.pinned = p.pinned; }
  const raw = S.raw ? [S.raw.lng, S.raw.lat] : [p.lng, p.lat], acc = Math.max(1, p.acc || 50), now = Date.now();
  if (P.buf.length && ((p.spd || 0) > 0.6 || hav(raw, [P.buf[P.buf.length - 1].lng, P.buf[P.buf.length - 1].lat]) > Math.max(12, acc))) P.buf = []; // moving: start again
  P.buf.push({ lng: raw[0], lat: raw[1], acc, t: now, alt: p.alt });
  P.buf = P.buf.filter(x => now - x.t < 90e3 && x.acc < 100).slice(-90);
  let w = 0, x = 0, y = 0, best = Infinity, alt = null;
  for (const f of P.buf) { const k = 1 / (f.acc * f.acc); w += k; x += f.lng * k; y += f.lat * k; best = Math.min(best, f.acc); if (f.alt != null) alt = f.alt; }
  const n = P.buf.length;
  // averaging lowers the random scatter (about 1/sqrt(n)) but not the bias of the satellites in view: never claim
  // better than half the best single fix
  P.best = n ? { lng: x / w, lat: y / w, acc: Math.max(best * 0.5, best / Math.sqrt(n)), n, alt, raw: best } : null;
  if (p.pinned) P.best = { lng: p.lng, lat: p.lat, acc, n: 1, alt: null, raw: acc, pinned: true }; // placed by hand on a PC: not a measurement, so never averaged
  trail(raw, acc);
  if (U.open) renderWhere();
  if (B.target) beeline();
}
setInterval(feed, 1000);
navigator.getBattery?.().then(b => { const up = () => { P.battery = Math.round(b.level * 100); }; up(); b.addEventListener('levelchange', up); }).catch(() => {});

/* ---------- breadcrumb trail (saved on the phone) ---------- */
const T = { pts: store.get('trail', []), rec: store.get('trailRec', true), dirty: false };
function trail(p, acc) {
  if (!T.rec || acc > 40 || !(S.mode === 'foot' || S.mode === 'bike' || U.open)) return;
  const last = T.pts[T.pts.length - 1];
  if (last && Date.now() - last[2] > 6 * 3600e3) T.pts = []; // a new outing after 6 hours
  if (!last || hav(p, last) >= Math.max(8, acc * 0.6)) { T.pts.push([+p[0].toFixed(6), +p[1].toFixed(6), Date.now()]); if (T.pts.length > 6000) T.pts.splice(0, T.pts.length - 6000); T.dirty = true; drawTrail(); }
}
setInterval(() => { if (T.dirty) { T.dirty = false; store.set('trail', T.pts); } }, 5000);
const trailLen = () => { let d = 0; for (let i = 1; i < T.pts.length; i++) d += hav(T.pts[i - 1], T.pts[i]); return d; };
function ensureLayers() {
  try {
    if (!map.getSource('gpsos-safety')) map.addSource('gpsos-safety', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!map.getLayer('safety-trail')) map.addLayer({ id: 'safety-trail', type: 'line', source: 'gpsos-safety', filter: ['==', ['get', 'k'], 'trail'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ff7a00', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 18, 6], 'line-dasharray': [0.1, 1.8], 'line-opacity': 0.95 } });
    if (!map.getLayer('safety-beeline')) map.addLayer({ id: 'safety-beeline', type: 'line', source: 'gpsos-safety', filter: ['==', ['get', 'k'], 'beeline'], layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#e11d2e', 'line-width': 3, 'line-dasharray': [2, 1.5] } });
    if (!map.getLayer('safety-target')) map.addLayer({ id: 'safety-target', type: 'circle', source: 'gpsos-safety', filter: ['==', ['get', 'k'], 'target'],
      paint: { 'circle-radius': 8, 'circle-color': '#e11d2e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  } catch {}
}
map.on('style.load', () => setTimeout(() => { ensureLayers(); drawTrail(); }, 80));
if (map.isStyleLoaded?.()) ensureLayers(); else map.once('load', ensureLayers);
function drawTrail() {
  ensureLayers();
  const fs = [];
  if (T.pts.length > 1 && (U.open || S.mode === 'foot' || B.target)) fs.push({ type: 'Feature', properties: { k: 'trail' }, geometry: { type: 'LineString', coordinates: T.pts.map(p => [p[0], p[1]]) } });
  if (B.target && P.best) fs.push({ type: 'Feature', properties: { k: 'beeline' }, geometry: { type: 'LineString', coordinates: [[P.best.lng, P.best.lat], B.target.ll] } },
    { type: 'Feature', properties: { k: 'target' }, geometry: { type: 'Point', coordinates: B.target.ll } });
  map.getSource('gpsos-safety')?.setData({ type: 'FeatureCollection', features: fs });
}

/* ---------- take me back: the trail in reverse, as a walking route with turns ---------- */
function simplify(pts, tol = 6) {
  if (pts.length < 3) return pts;
  const k = Math.cos(pts[0][1] * Math.PI / 180) * 111320, xy = p => [p[0] * k, p[1] * 110540];
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(), A = xy(pts[a]), Bp = xy(pts[b]); let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const p = xy(pts[i]), dx = Bp[0] - A[0], dy = Bp[1] - A[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / L2)) : 0, d = Math.hypot(p[0] - A[0] - t * dx, p[1] - A[1] - t * dy); if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function takeMeBack() {
  if (T.pts.length < 2 || trailLen() < 20) { toast(L('No trail yet: it is saved while you walk with location on.', 'Pas encore de trace : elle s\u2019enregistre quand vous marchez avec la localisation.'), 5000); return; }
  const me = P.best ? [P.best.lng, P.best.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null; if (!me) { needLocation(); return; }
  // walk back from the closest point of the trail to its start
  let bi = T.pts.length - 1, bd = Infinity; T.pts.forEach((p, i) => { const d = hav(me, p); if (d < bd) { bd = d; bi = i; } });
  const back = simplify([me, ...T.pts.slice(0, bi + 1).reverse().map(p => [p[0], p[1]])]);
  const steps = [], word = d => d === 'left' ? L('Turn left', 'Tournez à gauche') : d === 'right' ? L('Turn right', 'Tournez à droite') : d === 'slight left' ? L('Keep left', 'Restez à gauche') : d === 'slight right' ? L('Keep right', 'Restez à droite') : L('Turn around', 'Faites demi-tour');
  const seg = i => hav(back[i], back[i + 1]);
  steps.push({ maneuver: { type: 'depart', modifier: 'straight', location: back[0] }, name: L('Back along your trail', 'Retour sur votre trace'), text: bd < 20 ? L('Walk back along your trail', 'Revenez sur vos pas') : L(`Walk ${fmtD(bd)} to your trail, then follow it back`, `Marchez ${fmtD(bd)} jusqu\u2019à votre trace, puis suivez-la`), icon: '↩', distance: seg(0), duration: seg(0) / 1.3 });
  for (let i = 1; i < back.length - 1; i++) {
    const t = ((brg(back[i], back[i + 1]) - brg(back[i - 1], back[i]) + 540) % 360) - 180, a = Math.abs(t);
    if (a < 35) { steps[steps.length - 1].distance += seg(i); steps[steps.length - 1].duration += seg(i) / 1.3; continue; }
    const mod = a > 150 ? 'uturn' : a < 60 ? (t < 0 ? 'slight left' : 'slight right') : (t < 0 ? 'left' : 'right');
    steps.push({ maneuver: { type: 'turn', modifier: mod, location: back[i] }, name: L('Your trail', 'Votre trace'), text: word(mod) + L(' on your trail', ' sur votre trace'), icon: mod.includes('left') ? '↰' : mod.includes('right') ? '↱' : '↶', distance: seg(i), duration: seg(i) / 1.3 });
  }
  steps.push({ maneuver: { type: 'arrive', modifier: 'straight', location: back[back.length - 1] }, name: L('Where you started', 'Votre point de départ'), text: L('You are back where you started', 'Vous êtes revenu au point de départ'), icon: '⚑', distance: 0, duration: 0 });
  let dist = 0; for (let i = 1; i < back.length; i++) dist += hav(back[i - 1], back[i]);
  window.gpsSetMode?.('foot');
  window.gpsSetTrip?.({ geometry: { type: 'LineString', coordinates: back }, distance: dist, duration: dist / 1.3, legs: [{ steps }] },
    { lng: me[0], lat: me[1] }, { name: L('Trail start', 'Début de la trace'), lng: back[back.length - 1][0], lat: back[back.length - 1][1] }, L('Back along your own trail (works offline)', 'Retour par votre trace (fonctionne hors ligne)'));
  aim({ name: L('Trail start', 'Début de la trace'), ll: back[back.length - 1] });
  close();
}

/* ---------- compass arrow to a place: works with no signal at all ---------- */
const B = { target: null, el: null };
function aim(t) { B.target = t; ensureBeeline(); beeline(); drawTrail(); }
function ensureBeeline() {
  if (B.el) return;
  B.el = document.createElement('div'); B.el.id = 'beeline'; B.el.hidden = true;
  B.el.innerHTML = `<div class="blArrow"><svg viewBox="0 0 64 64"><path d="M32 4 52 56 32 45 12 56Z" fill="#fff" stroke="#e11d2e" stroke-width="3" stroke-linejoin="round"/></svg></div><div class="blTxt"><b id="blDist"></b><span id="blName"></span><small id="blHint"></small></div><button id="blClose" aria-label="${L('Close', 'Fermer')}">&times;</button>`;
  document.body.appendChild(B.el);
  $('blClose').addEventListener('click', () => { B.target = null; B.el.hidden = true; drawTrail(); });
}
function beeline() {
  if (!B.target || !B.el) return;
  const me = P.best ? [P.best.lng, P.best.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null;
  B.el.hidden = false;
  if (!me) { $('blDist').textContent = '…'; $('blName').textContent = B.target.name; $('blHint').textContent = L('Waiting for your position', 'En attente de votre position'); return; }
  const d = hav(me, B.target.ll), b = brg(me, B.target.ll), h = S.heading;
  const rel = h != null ? b - h : b - (map.getBearing() || 0);
  B.el.querySelector('.blArrow').style.transform = `rotate(${rel}deg)`;
  $('blDist').textContent = fmtD(d); $('blName').textContent = B.target.name;
  $('blHint').textContent = d < 25 ? L('You are there', 'Vous y êtes') : h != null ? L(`Straight line, ${compass(b)} (${Math.round(b)}°). Turn until the arrow points up.`, `En ligne droite, ${compass(b)} (${Math.round(b)}°). Tournez jusqu\u2019à ce que la flèche pointe vers le haut.`)
    : L(`Straight line, ${compass(b)} (${Math.round(b)}°) on the map.`, `En ligne droite, ${compass(b)} (${Math.round(b)}°) sur la carte.`);
  drawTrail();
}
map.on('rotate', () => { if (B.target && S.heading == null) beeline(); });
setInterval(() => { if (B.target) beeline(); }, 700);

/* ---------- nearest hospitals: from OpenStreetMap, remembered for offline use ---------- */
const H = { list: store.get('hosp', null), busy: false };
async function hospitals(force) {
  const me = S.pos ? [S.pos.lng, S.pos.lat] : null; if (!me || H.busy || !navigator.onLine) return H.list?.items || [];
  if (!force && H.list && hav(me, H.list.at) < 15e3 && Date.now() - H.list.t < 3 * 864e5) return H.list.items;
  H.busy = true;
  try {
    const q = `[out:json][timeout:20];(nwr[amenity=hospital](around:60000,${me[1].toFixed(5)},${me[0].toFixed(5)});nwr[healthcare=hospital](around:60000,${me[1].toFixed(5)},${me[0].toFixed(5)}););out center tags 60;`;
    const r = window.gpsOverpass ? await window.gpsOverpass(q) : await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q) });
    const j = await r.json(), seen = new Set();
    const items = (j.elements || []).map(e => ({ name: e.tags?.name || L('Hospital', 'Hôpital'), ll: e.center ? [e.center.lon, e.center.lat] : [e.lon, e.lat], er: e.tags?.emergency === 'yes', phone: e.tags?.phone || e.tags?.['contact:phone'] || '' }))
      .filter(h => h.ll[0] != null && h.tags !== 'no' && !seen.has(h.name) && seen.add(h.name));
    H.list = { at: me, t: Date.now(), items }; store.set('hosp', H.list);
  } catch {} finally { H.busy = false; }
  return H.list?.items || [];
}
// quietly keep the list fresh while online, so it is there when the signal is gone
setInterval(() => { if (S.pos && navigator.onLine && (S.mode === 'foot' || U.open)) hospitals(); }, 60e3);

/* ---------- panel ---------- */
const U = { open: false, addr: '', addrAt: null };
const panel = document.createElement('section'); panel.id = 'safePanel'; panel.className = 'card'; panel.hidden = true; panel.setAttribute('aria-label', L('Lost? Get help', 'Perdu ? Aide'));
document.body.appendChild(panel);
const fab = document.createElement('button'); fab.id = 'btnSafe'; fab.className = 'fab'; fab.title = L('Lost? Get help', 'Perdu ? Aide');
fab.setAttribute('aria-label', L('Lost? Get help: exact position, SOS, take me back', 'Perdu ? Aide : position exacte, SOS, me ramener'));
fab.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M5.6 5.6l3.6 3.6M18.4 5.6l-3.6 3.6M5.6 18.4l3.6-3.6M18.4 18.4l-3.6-3.6" stroke="#e11d2e" stroke-width="2.6" stroke-linecap="round"/></svg>';
$('tools').insertBefore(fab, $('btnLocate'));
fab.addEventListener('click', () => (U.open ? close() : open()));
const sosNum = () => { const p = S.pos; return p && p.lng < -30 && p.lng > -170 ? '911' : '112'; }; // 911 in the Americas, 112 elsewhere (works on mobiles in most countries)
function needLocation() { $('btnLocate')?.click(); toast(L('Turning on location…', 'Activation de la localisation…')); }
function open() {
  U.open = true; panel.hidden = false; fab.classList.add('active'); document.body.classList.add('safeOn');
  if (!S.pos) needLocation();
  window.gpsNearby?.close?.();
  render(); drawTrail(); hospitals().then(() => U.open && renderPlaces());
}
function close() { U.open = false; panel.hidden = true; fab.classList.remove('active'); document.body.classList.remove('safeOn'); drawTrail(); }
window.gpsSafety = { open, close, plusCode, aim, hospitals: () => hospitals(), back: takeMeBack, trail: () => (T.pts.length > 1 ? trailLen() : 0) };

function message() {
  const b = P.best; if (!b) return '';
  const ll = `${b.lat.toFixed(6)}, ${b.lng.toFixed(6)}`;
  return L(`I need help. My exact position: ${ll} (${b.pinned ? "marked by hand on the map" : `±${Math.round(b.acc)} m`}). Plus code ${plusCode(b.lat, b.lng)}. ${U.addr ? 'Near ' + U.addr + '. ' : ''}Map: https://www.openstreetmap.org/?mlat=${b.lat.toFixed(6)}&mlon=${b.lng.toFixed(6)}#map=18/${b.lat.toFixed(5)}/${b.lng.toFixed(5)} · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${P.battery != null ? ` · battery ${P.battery}%` : ''} (sent from TruVoie OS)`,
    `J\u2019ai besoin d\u2019aide. Ma position exacte : ${ll} (${b.pinned ? "placée à la main sur la carte" : `±${Math.round(b.acc)} m`}). Plus code ${plusCode(b.lat, b.lng)}. ${U.addr ? 'Près de ' + U.addr + '. ' : ''}Carte : https://www.openstreetmap.org/?mlat=${b.lat.toFixed(6)}&mlon=${b.lng.toFixed(6)}#map=18/${b.lat.toFixed(5)}/${b.lng.toFixed(5)} · ${new Date().toLocaleTimeString('fr-CA', { hour: 'numeric', minute: '2-digit' })}${P.battery != null ? ` · batterie ${P.battery} %` : ''} (envoyé par TruVoie OS)`);
}
function render() {
  const c = store.get('sosContact', '');
  panel.innerHTML = `<div class="npHead"><b>${L('Lost? Get help', 'Perdu ? Aide')}</b><button id="sfClose" class="npIcon" aria-label="${L('Close', 'Fermer')}">&times;</button></div>
  <div id="sfWhere" class="sfWhere"></div>
  <div class="sfSos">
    <a id="sfCall" class="sfBtn red" href="tel:${sosNum()}"><svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1Z" fill="currentColor"/></svg><b>${L('Call', 'Appeler')} ${sosNum()}</b></a>
    <button id="sfText" class="sfBtn"><svg viewBox="0 0 24 24"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8l-4 4V5a1 1 0 0 1 1-1Z" fill="currentColor"/></svg><b>${L('Text my position', 'Texto de ma position')}</b></button>
    <button id="sfShare" class="sfBtn"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3" fill="currentColor"/><circle cx="6" cy="12" r="3" fill="currentColor"/><circle cx="18" cy="19" r="3" fill="currentColor"/><path d="M8.6 10.7l6.8-4M8.6 13.3l6.8 4" stroke="currentColor" stroke-width="2"/></svg><b>${L('Share', 'Partager')}</b></button>
  </div>
  <label class="sfContact">${L('Emergency contact (number)', 'Contact d\u2019urgence (numéro)')}<span class="sfNumRow"><input id="sfNum" type="tel" inputmode="tel" placeholder="+1 514 555 0123" value="${esc(c)}">${canPick() ? `<button id="sfPick" class="ghost" type="button">${L('Contacts', 'Contacts')}</button>` : ''}</span>${store.get('sosName', '') ? `<small id="sfWho">${esc(store.get('sosName', ''))}</small>` : '<small id="sfWho"></small>'}</label>
  ${window.gpsWatch?.supported() ? `<div class="sfWatch"><label><input id="sfWatch" type="checkbox"${window.gpsWatch.on ? ' checked' : ''}> ⌚ ${L('My watch: turns, alerts and SOS', 'Ma montre : virages, alertes et SOS')}</label><button id="sfOnWatch" class="ghost" type="button">${L('Position on watch', 'Position sur la montre')}</button></div>` : ''}
  <h3 class="sfH">${L('Get me to safety', 'Me mettre en sécurité')}</h3>
  <div id="sfPlaces"></div>
  <div class="sfTrail"><label><input id="sfRec" type="checkbox"${T.rec ? ' checked' : ''}> ${L('Save my trail while I walk', 'Enregistrer ma trace quand je marche')}</label><button id="sfClear" class="ghost">${L('Clear trail', 'Effacer la trace')}</button></div>
  <p class="muted small">${L('Tip: for the most precise position, stand still in the open (away from cliffs and big trees) for 20 to 30 seconds. Save your area in Offline maps before a hike: the map, trails and routes then work with no signal.', 'Astuce : pour la position la plus précise, restez immobile à découvert (loin des falaises et grands arbres) 20 à 30 secondes. Enregistrez la zone dans Cartes hors ligne avant une randonnée : carte, sentiers et itinéraires fonctionnent alors sans signal.')}</p>`;
  $('sfClose').addEventListener('click', close);
  $('sfNum').addEventListener('change', e => { store.set('sosContact', e.target.value.trim()); store.set('sosName', ''); $('sfWho').textContent = ''; });
  $('sfPick')?.addEventListener('click', pickContact);
  $('sfWatch')?.addEventListener('change', e => window.gpsWatch.setOn(e.target.checked));
  $('sfOnWatch')?.addEventListener('click', async () => {
    if (!window.gpsWatch.on) { await window.gpsWatch.setOn(true); const w = $('sfWatch'); if (w) w.checked = true; }
    const b = P.best; if (!b) { toast(L('Waiting for your position…', 'En attente de votre position…')); return; }
    window.gpsWatch.show(`${b.lat.toFixed(6)}, ${b.lng.toFixed(6)}`, `±${Math.round(b.acc)} m · ${plusCode(b.lat, b.lng)}${U.addr ? '\n' + U.addr : ''}`, true);
    toast(L('Sent to your watch', 'Envoyé à votre montre'));
  });
  $('sfText').addEventListener('click', () => {
    const m = message(); if (!m) { toast(L('Waiting for your position…', 'En attente de votre position…')); return; }
    const n = ($('sfNum').value || '').replace(/[^\d+]/g, ''); store.set('sosContact', $('sfNum').value.trim());
    location.href = `sms:${n}?body=${encodeURIComponent(m)}`;
  });
  $('sfShare').addEventListener('click', async () => {
    const m = message(); if (!m) { toast(L('Waiting for your position…', 'En attente de votre position…')); return; }
    try { if (navigator.share) { await navigator.share({ text: m }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(m); toast(L('Position copied', 'Position copiée')); } catch { prompt('', m); }
  });
  $('sfRec').addEventListener('change', e => { T.rec = e.target.checked; store.set('trailRec', T.rec); });
  $('sfClear').addEventListener('click', () => { T.pts = []; store.set('trail', []); drawTrail(); renderPlaces(); });
  renderWhere(); renderPlaces();
}
/* emergency contact from the phone's own contacts: the Android app's picker, or the browser's Contact Picker */
const canPick = () => !!(window.MBNative?.pickContact || navigator.contacts?.select);
function setContact(name, num) {
  if (!num) return;
  store.set('sosContact', num); store.set('sosName', name || '');
  if ($('sfNum')) $('sfNum').value = num; if ($('sfWho')) $('sfWho').textContent = name || '';
}
window.__mbContact = (name, num) => setContact(name, num);
async function pickContact() {
  if (window.MBNative?.pickContact) { MBNative.pickContact(); return; }
  try { const [c] = await navigator.contacts.select(['name', 'tel'], { multiple: false }); if (c) setContact(c.name?.[0], c.tel?.[0]); } catch {}
}
async function nearestRoad(b) {
  if (!navigator.onLine || (U.addrAt && hav(U.addrAt, [b.lng, b.lat]) < 60)) return;
  U.addrAt = [b.lng, b.lat];
  try {
    const j = await (await fetch(`https://photon.komoot.io/reverse?lon=${b.lng}&lat=${b.lat}&limit=1`)).json(), p = j.features?.[0]?.properties;
    if (p) { U.addr = [p.name || [p.housenumber, p.street].filter(Boolean).join(' '), p.city || p.county].filter(Boolean).join(', '); const d = j.features[0].geometry?.coordinates; if (d) U.addrD = hav([b.lng, b.lat], d); renderWhere(); }
  } catch {}
}
function renderWhere() {
  const el = $('sfWhere'); if (!el) return;
  const b = P.best;
  if (!b) { el.innerHTML = `<p class="sfWait">${L('Finding your exact position…', 'Recherche de votre position exacte…')}</p>`; return; }
  const grade = b.pinned ? ['#f5a300', L('The spot you set on this PC', 'Le point que vous avez placé sur ce PC')] : b.acc <= 5 ? ['#12a150', L('Very precise', 'Très précise')] : b.acc <= 15 ? ['#7bc043', L('Precise', 'Précise')] : b.acc <= 40 ? ['#f5a300', L('Fair', 'Moyenne')] : ['#e11d2e', L('Rough: move into the open', 'Approximative : allez à découvert')];
  el.innerHTML = `<div class="sfLL"><b>${b.lat.toFixed(6)}</b><b>${b.lng.toFixed(6)}</b></div>
    <div class="sfDms">${dms(b.lat, 'N', 'S')} &nbsp; ${dms(b.lng, 'E', fr() ? 'O' : 'W')}</div>
    <div class="sfRow"><span class="sfAcc" style="--g:${grade[0]}">${b.pinned ? '' : `±${b.acc < 10 ? gpsDec(b.acc.toFixed(1)) : Math.round(b.acc)} m · `}${grade[1]}</span><span class="sfPlus">${plusCode(b.lat, b.lng)}</span></div>
    <div class="sfMeta">${b.pinned ? L('Move it if you are somewhere else', 'Déplacez-le si vous êtes ailleurs') : b.n > 1 ? L(`Averaged over ${b.n} fixes`, `Moyenne de ${b.n} positions`) : L('Stand still to sharpen it', 'Restez immobile pour l\u2019affiner')}${b.alt != null ? ` · ${L('altitude', 'altitude')} ${Math.round(b.alt)} m` : ''}${P.battery != null ? ` · ${L('battery', 'batterie')} ${P.battery}%` : ''}</div>
    ${U.addr ? `<div class="sfAddr">${L('Near', 'Près de')} ${esc(U.addr)}${U.addrD > 150 ? ` (${fmtD(U.addrD)})` : ''}</div>` : ''}`;
  nearestRoad(b);
}
function renderPlaces() {
  const el = $('sfPlaces'); if (!el) return;
  const me = P.best ? [P.best.lng, P.best.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null, home = store.get('home', null), rows = [];
  const tl = trailLen();
  rows.push(`<div class="sfPlace"><i>↩</i><div><b>${L('Take me back', 'Ramenez-moi')}</b><small>${T.pts.length > 1 ? L(`Along my trail · ${fmtD(tl)} walked`, `Par ma trace · ${fmtD(tl)} parcourus`) : L('No trail saved yet', 'Aucune trace pour l\u2019instant')}</small></div><button class="primary" data-act="back"${T.pts.length > 1 ? '' : ' disabled'}>${L('Go', 'Aller')}</button></div>`);
  if (home) rows.push(`<div class="sfPlace"><i>🏠</i><div><b>${L('Home', 'Maison')}</b><small>${me ? fmtD(hav(me, home)) + ' · ' + compass(brg(me, home)) : ''}</small></div><button data-act="arrow" data-ll="${home}" data-n="${L('Home', 'Maison')}" class="ghost">${L('Arrow', 'Flèche')}</button><button class="primary" data-act="walk" data-ll="${home}" data-n="${L('Home', 'Maison')}">${L('Walk', 'Marcher')}</button></div>`);
  rows.push(`<div class="sfPlace small"><i>📍</i><div><small>${home ? L('Home is saved on this phone', 'La maison est enregistrée sur ce téléphone') : L('Save home to be guided back anytime', 'Enregistrez la maison pour y être guidé')}</small></div><button class="ghost" data-act="sethome">${home ? L('Set home here again', 'Redéfinir ici') : L('Set home here', 'Maison ici')}</button></div>`);
  const hs = (H.list?.items || []).map(h => ({ ...h, d: me ? hav(me, h.ll) : 0 })).sort((a, b) => (b.er - a.er) * 0 + a.d - b.d).slice(0, 3);
  if (hs.length) for (const h of hs) rows.push(`<div class="sfPlace"><i>🏥</i><div><b>${esc(h.name)}</b><small>${fmtD(h.d)} · ${compass(me ? brg(me, h.ll) : 0)}${h.er ? ' · ' + L('emergency', 'urgence') : ''}${H.list && !navigator.onLine ? ' · ' + L('saved list', 'liste enregistrée') : ''}</small></div><button data-act="arrow" data-ll="${h.ll}" data-n="${esc(h.name)}" class="ghost">${L('Arrow', 'Flèche')}</button><button class="primary" data-act="walk" data-ll="${h.ll}" data-n="${esc(h.name)}">${L('Walk', 'Marcher')}</button></div>`);
  else rows.push(`<div class="sfPlace small"><i>🏥</i><div><small>${H.busy ? L('Looking for hospitals…', 'Recherche d\u2019hôpitaux…') : navigator.onLine ? L('No hospital found within 60 km', 'Aucun hôpital à moins de 60 km') : L('Hospitals appear here once you have been online here', 'Les hôpitaux s\u2019affichent après un passage en ligne ici')}</small></div></div>`);
  el.innerHTML = rows.join('');
}
panel.addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const act = b.dataset.act, ll = b.dataset.ll ? b.dataset.ll.split(',').map(Number) : null, name = b.dataset.n;
  if (act === 'back') takeMeBack();
  if (act === 'sethome') { const me = P.best ? [P.best.lng, P.best.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null; if (!me) { needLocation(); return; } store.set('home', [+me[0].toFixed(6), +me[1].toFixed(6)]); toast(L('Home saved on this phone', 'Maison enregistrée sur ce téléphone')); renderPlaces(); }
  if (act === 'arrow') { aim({ name, ll }); close(); }
  if (act === 'walk') {
    // a walking route on paths and trails (online, or from a saved offline area); the compass arrow stays on as a backup
    window.gpsSetMode?.('foot'); aim({ name, ll });
    window.gpsRouteTo?.({ name, lng: ll[0], lat: ll[1] }); close();
  }
});
})();
