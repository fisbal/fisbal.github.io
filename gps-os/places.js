/* GPS OS · My places and preferences
   - Home, Work and School: one tap from the chips under the search box to get directions.
   - Friends and Favourites: any number, each with its own name ("Marc", "Mom", "Gym").
   - Save any place from its card (☆ Save), from your current position, from a search, or by tapping the map.
   - Remembers where you go: recent destinations, and places where you stay a while (learned on this device only),
     with a hint like "Looks like Home" so you can save it in one tap.
   - Smart start: when you open the app it offers the trip you most likely want ("Going home? 18 min").
   - Route preferences: avoid tolls, highways or ferries (car routes then come from Valhalla, FOSSGIS server).
   Home is the same one the "Lost? Get help" panel uses (gpsos.home). Everything stays in this browser/phone. */
(() => {
const map = window.gpsMap, S = window.gpsS; if (!map || !S) return;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
const L = (en, f) => (fr() && f ? f : en), PIN = /^(Dropped pin|Repère placé)$/;
const toast = (m, ms) => window.gpsToast?.(m, ms);
const hav = (a, b) => { const R = 6371e3, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(Math.min(1, x))); };
const fmtD = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', fr() ? ',' : '.') + ' km' : Math.max(1, Math.round(m / 10) * 10) + ' m';
const fmtT = s => { const t = Math.round(s / 60), h = Math.floor(t / 60), m = t % 60; return h ? `${h} h ${m} min` : `${Math.max(1, m)} min`; };
const ll = p => [p.lng, p.lat];
const me = () => (S.pos ? [S.pos.lng, S.pos.lat] : null);
const PHOTON = 'https://photon.komoot.io';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const OSRM = m => `https://routing.openstreetmap.de/routed-${m === 'foot' || m === 'bike' ? m : 'car'}/route/v1/driving/`;

const KIND = {
  home: { i: '🏠', en: 'Home', fr: 'Maison', c: '#0a5cff' },
  work: { i: '💼', en: 'Work', fr: 'Travail', c: '#7a3cff' },
  school: { i: '🎓', en: 'School', fr: 'École', c: '#ff7a00' },
  friend: { i: '👥', en: 'Friend', fr: 'Ami', c: '#00a05a' },
  fav: { i: '⭐', en: 'Favourite', fr: 'Favori', c: '#d9a400' }
};
const kname = k => L(KIND[k].en, KIND[k].fr);
const ONE = ['home', 'work', 'school']; // one of each

/* ---------- data ---------- */
const P = {
  list: store.get('places', []),
  recent: store.get('recent', []),
  visits: store.get('visits', []),
  prefs: Object.assign({ avoidTolls: false, avoidHighways: false, avoidFerries: false, onMap: true, learn: true, smart: true }, store.get('prefs', {})),
  pending: null // { kind, label } while the person picks a spot for a place
};
const saveList = () => store.set('places', P.list);
const savePrefs = () => store.set('prefs', P.prefs);
function home() {
  const h = store.get('home', null); if (!Array.isArray(h)) return null;
  const i = store.get('homeInfo', {});
  return { id: 'home', kind: 'home', label: '', name: i.name || '', addr: i.addr || '', lng: h[0], lat: h[1] };
}
const all = () => { const h = home(); return [...(h ? [h] : []), ...P.list]; };
const one = k => (k === 'home' ? home() : P.list.find(p => p.kind === k));
const byId = id => all().find(p => p.id === id);
const title = p => (ONE.includes(p.kind) ? kname(p.kind) : p.label || p.name || kname(p.kind));
const sub = p => { const m = me(); return [ONE.includes(p.kind) || p.label ? p.name : '', p.addr, m ? fmtD(hav(m, ll(p))) : ''].filter(Boolean).join(' · ') || `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`; };
const savedAt = r => all().find(p => hav(ll(p), ll(r)) < 30);
const round6 = v => +(+v).toFixed(6);

function setPlace(kind, r, label) {
  const at = { name: r.name && !PIN.test(r.name) ? r.name : '', addr: r.addr || '', lng: round6(r.lng), lat: round6(r.lat) };
  if (kind === 'home') {
    store.set('home', [at.lng, at.lat]); store.set('homeInfo', { name: at.name, addr: at.addr });
  } else {
    if (ONE.includes(kind)) P.list = P.list.filter(p => p.kind !== kind);
    P.list = P.list.filter(p => !(p.kind === kind && hav(ll(p), ll(at)) < 30));
    P.list.push({ id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), kind, label: (label || '').trim(), ...at, t: Date.now() });
    saveList();
  }
  toast(`${KIND[kind].i} ${L('Saved', 'Enregistré')}: ${label?.trim() || kname(kind)}`);
  refresh();
}
function removePlace(p) {
  if (p.kind === 'home') { localStorage.removeItem('gpsos.home'); localStorage.removeItem('gpsos.homeInfo'); }
  else { P.list = P.list.filter(x => x.id !== p.id); saveList(); }
  refresh();
}
function went(dest) { // remember where the person asked to go
  if (!dest || !isFinite(dest.lng) || !isFinite(dest.lat)) return;
  const r = P.recent.find(x => hav(ll(x), ll(dest)) < 60);
  if (r) { r.n = (r.n || 1) + 1; r.t = Date.now(); if (dest.name && !PIN.test(dest.name)) r.name = dest.name; }
  else P.recent.unshift({ name: dest.name || '', addr: dest.addr || '', lng: round6(dest.lng), lat: round6(dest.lat), t: Date.now(), n: 1 });
  P.recent.sort((a, b) => b.t - a.t); P.recent = P.recent.slice(0, 30); store.set('recent', P.recent);
}
// typed text that matches a saved place ("home", "maison", "marc") shows it first in the search list
function match(q) {
  // accents and hyphens do not matter: "872 rue philippe paradis" finds "872 Rue Philippe-Paradis"
  const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-\u2019',.\s]+/g, ' ').trim();
  q = plain(q); if (q.length < 2) return [];
  const hit = s => plain(s).includes(q);
  return all().filter(p => hit(title(p)) || hit(p.name) || hit(KIND[p.kind].en) || hit(KIND[p.kind].fr) || hit(p.label))
    .slice(0, 4).map(p => ({ name: `${KIND[p.kind].i} ${title(p)}`, addr: [p.name, p.addr].filter(Boolean).join(', ') || L('Saved place', 'Lieu enregistré'), lng: p.lng, lat: p.lat }));
}
function go(p) {
  closeAll();
  window.gpsRouteTo?.({ name: title(p), addr: p.addr, lng: p.lng, lat: p.lat });
}

/* ---------- route preferences (car): avoid tolls / highways / ferries through Valhalla ---------- */
const avoiding = () => S.mode === 'car' && (P.prefs.avoidTolls || P.prefs.avoidHighways || P.prefs.avoidFerries);
const avoids = () => avoiding() ? { tolls: P.prefs.avoidTolls, highways: P.prefs.avoidHighways } : null; // the offline planner follows them too
function avoidText() {
  if (!avoiding()) return '';
  const w = [P.prefs.avoidTolls && L('tolls', 'péages'), P.prefs.avoidHighways && L('highways', 'autoroutes'), P.prefs.avoidFerries && L('ferries', 'traversiers')].filter(Boolean);
  return L('Avoiding ', 'Évite ') + w.join(', ');
}
// also the second directions server for every mode, when the first one is down (app.js); stop: a place to pass by
async function planAvoid(from, dest, stop = null, mode = 'car', more = {}) {
  const big = mode === 'car' && window.gpsTruck?.costing(), o = big ? { ...big.options } : {}, kind = mode === 'foot' ? 'pedestrian' : mode === 'bike' ? 'bicycle' : big ? big.costing : 'auto', road = kind === 'auto' || kind === 'truck';
  if (road && P.prefs.avoidTolls) { o.use_tolls = 0; o.exclude_tolls = true; }
  if (road && P.prefs.avoidHighways) o.use_highways = 0;
  if (road && P.prefs.avoidFerries) { o.use_ferry = 0; o.exclude_ferries = true; }
  const h = window.gpsStartBrg, way = h != null ? { heading: Math.round(h) % 360, heading_tolerance: 60 } : {}; // start the way you drive
  const body = { locations: [{ lon: from.lng, lat: from.lat, ...way }, ...(stop ? [{ lon: stop.lng, lat: stop.lat }] : []), { lon: dest.lng, lat: dest.lat }], costing: kind, costing_options: { [kind]: o }, format: 'osrm', shape_format: 'geojson', ...more,
    directions_options: { units: 'kilometers', language: fr() ? 'fr-FR' : 'en-US' } };
  const j = await (await fetch(VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(body)), { signal: AbortSignal.timeout(10000) })).json();
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.message || 'no route');
  return j;
}

/* ---------- styles (kept here so the shared style.css stays untouched) ---------- */
const css = document.createElement('style');
css.textContent = `
#plChips{display:flex;gap:8px;overflow-x:auto;padding:8px 2px 4px;scrollbar-width:none;max-width:calc(100vw - 84px)}
#plChips::-webkit-scrollbar{display:none}
@media (min-width:760px){#plChips{width:max-content;max-width:calc(100vw - 290px)}}
#plChips button,.plChip{flex:none;display:flex;align-items:center;gap:6px;height:38px;padding:0 14px 0 10px;border-radius:19px;font-weight:700;font-size:14px;white-space:nowrap;background:var(--panel);box-shadow:0 3px 12px rgba(0,0,0,.16);backdrop-filter:blur(8px)}
#plChips button span{font-size:17px}
#plChips button.unset{color:var(--muted);font-weight:600}
#plChips button.unset b{font-weight:600}
#results:not([hidden])~#plChips,#plDrop:not([hidden])~#plChips{display:none}
body.nav #plChips,body.hudOn #plChips,body.nearOn #plChips,body.safeOn #plChips,body.plOn #plChips,body.nav #plSmart,body.hudOn #plSmart{display:none}
#plDrop{margin:8px 0 0;padding:6px;border-radius:var(--r);max-height:60vh;overflow:auto;background:var(--panel);box-shadow:var(--shadow);backdrop-filter:blur(8px)}
#plDrop h4{margin:8px 10px 2px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.plRow{display:flex;align-items:center;gap:12px;padding:8px 8px;border-radius:12px;cursor:pointer}
.plRow:hover{background:light-dark(#eef3ff,#1d2a44)}
.plBadge{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;font-size:20px;background:linear-gradient(160deg,color-mix(in srgb,var(--cc) 75%,#fff),var(--cc));box-shadow:inset 0 1px 0 rgba(255,255,255,.4),0 3px 10px color-mix(in srgb,var(--cc) 35%,transparent)}
.plBadge.grey{--cc:#8a94a3}
.plMain{flex:1}
.plMain b{display:block;font-weight:700;line-height:1.25}
.plMain small{display:block;font-size:13px;line-height:1.35;color:var(--muted);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.plMain em{font-style:normal;font-weight:700;color:var(--green)}
.plBtns{display:flex;gap:6px;flex:none}
.plBtns button{height:36px;padding:0 12px;border-radius:18px;font-weight:700;font-size:14px;background:light-dark(#eef1f5,#1b2029)}
.plBtns button.go{background:var(--blue);color:#fff}
.plBtns button.dots{width:36px;padding:0;font-size:20px;line-height:1}
#plPanel{position:fixed;z-index:7;left:8px;right:8px;bottom:calc(8px + var(--safe-b));max-height:72vh;overflow:auto;border-radius:22px;padding:12px 14px 14px;overscroll-behavior:contain}
.android #plPanel{bottom:calc(8px + max(var(--safe-b), 44px))}
@media (min-width:760px){#plPanel{left:16px;right:auto;bottom:auto;top:calc(80px + var(--safe-t));width:400px;max-height:calc(100vh - 110px)}}
#plPanel h3{margin:14px 4px 4px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
#plPanel .plHint{margin:2px 4px 6px;font-size:13px;color:var(--muted)}
#plPanel .plAdd{display:block;width:100%;text-align:left;padding:10px 12px;border-radius:12px;font-weight:700;color:var(--blue)}
#plPanel .plPref{display:flex;align-items:center;gap:10px;padding:9px 6px;border-bottom:1px solid var(--line);font-weight:600}
#plPanel .plPref:last-child{border-bottom:0}
#plPanel .plPref input{width:22px;height:22px;accent-color:var(--blue);flex:none}
#plPanel .plPref small{display:block;font-weight:500;font-size:12px;color:var(--muted)}
#plSet{position:fixed;z-index:9;left:8px;right:8px;bottom:calc(8px + var(--safe-b));border-radius:22px;padding:14px 16px 16px;max-height:80vh;overflow:auto}
.android #plSet{bottom:calc(8px + max(var(--safe-b), 44px))}
@media (min-width:760px){#plSet{left:50%;right:auto;bottom:auto;top:50%;transform:translate(-50%,-50%);width:400px}}
#plSet .plKinds{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
#plSet .plKinds button{display:flex;align-items:center;gap:6px;height:40px;padding:0 14px 0 10px;border-radius:20px;font-weight:700;background:light-dark(#eef1f5,#1b2029)}
#plSet .plKinds button[aria-pressed=true]{background:var(--cc);color:#fff;box-shadow:0 4px 14px color-mix(in srgb,var(--cc) 45%,transparent)}
#plSet input[type=text]{width:100%;height:46px;border-radius:12px;border:1.5px solid var(--line);background:transparent;color:var(--ink);font:inherit;padding:0 12px;margin:4px 0 10px}
#plSet .plWhere{display:grid;gap:8px;margin-top:8px}
#plSet .plWhere button{display:flex;align-items:center;gap:10px;min-height:48px;padding:0 14px;border-radius:14px;font-weight:700;background:light-dark(#eef1f5,#1b2029);text-align:left}
#plSet .plWhere button span{font-size:20px}
#plSave{margin-left:6px}
#plPick{position:fixed;z-index:8;left:50%;transform:translateX(-50%);top:calc(76px + var(--safe-t));display:flex;align-items:center;gap:10px;padding:10px 10px 10px 16px;border-radius:999px;font-weight:700;background:var(--panel);box-shadow:var(--shadow);max-width:calc(100vw - 24px)}
#plPick button{height:34px;padding:0 12px;border-radius:17px;background:light-dark(#eef1f5,#1b2029);font-weight:700}
#plSmart{display:flex;align-items:center;gap:10px;margin-top:8px;padding:8px 8px 8px 10px;border-radius:18px;background:var(--panel);box-shadow:var(--shadow);backdrop-filter:blur(8px);max-width:calc(100vw - 84px);animation:plIn .35s ease-out}
#plSmart .plMain b{font-size:15px}
#plSmart .plMain small{-webkit-line-clamp:2}
#plSmart .x{flex:none;width:44px;height:44px;border-radius:50%;font-size:26px;line-height:1;font-weight:700;color:inherit;background:light-dark(#e6eaf0,#2b3444)}
@media (max-width:759px){#plSmart{position:fixed;z-index:8;left:12px;right:12px;bottom:calc(20px + var(--safe-b));margin:0;max-width:none;padding:12px}#plSmart .go{height:44px;padding:0 20px;font-size:16px}#plSmart .plMain b{font-size:17px}}
@media (min-width:760px){body:not(.nav):not(.hudOn) #sheet{top:calc(130px + var(--safe-t));max-height:calc(100vh - 160px)}body.plSmartOn:not(.nav):not(.hudOn) #sheet{top:calc(194px + var(--safe-t));max-height:calc(100vh - 224px)}}
@keyframes plIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
.plMark{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-size:17px;cursor:pointer;background:linear-gradient(160deg,color-mix(in srgb,var(--cc) 70%,#fff),var(--cc));border:2.5px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,.35)}
body.nav .plMark{display:none}
body.neon #plChips button,body.neon #plSmart{box-shadow:0 0 0 1px rgba(47,211,255,.25),0 6px 20px rgba(0,0,0,.6)}
body.neon .plMark{box-shadow:0 0 14px var(--cc)}
`;
document.head.appendChild(css);

/* ---------- chips under the search box + quick list when the search box is empty ---------- */
const top = $('top');
const chips = document.createElement('div'); chips.id = 'plChips'; chips.setAttribute('role', 'toolbar'); chips.setAttribute('aria-label', L('My places', 'Mes lieux'));
const drop = document.createElement('div'); drop.id = 'plDrop'; drop.hidden = true;
top.appendChild(drop); top.appendChild(chips);
function renderChips() {
  chips.innerHTML = ONE.map(k => { const p = one(k);
    return `<button data-chip="${k}" class="${p ? '' : 'unset'}" style="--cc:${KIND[k].c}" title="${p ? esc(sub(p)) : L('Set ', 'Définir ') + kname(k)}"><span>${KIND[k].i}</span><b>${p ? '' : '+ '}${kname(k)}</b></button>`; }).join('')
    + `<button data-chip="friend"><span>${KIND.friend.i}</span><b>${L('Friends', 'Amis')}</b></button>`
    + `<button data-chip="all"><span>⭐</span><b>${L('My places', 'Mes lieux')}</b></button>`;
}
chips.addEventListener('click', e => {
  const b = e.target.closest('button[data-chip]'); if (!b) return;
  const k = b.dataset.chip;
  if (k === 'all') return openPanel();
  if (k === 'friend') return openPanel('friend');
  const p = one(k); p ? go(p) : askWhere(k);
});
// a mouse can move the chip row too: the wheel scrolls it sideways, and it can be dragged (PC / small windows)
chips.addEventListener('wheel', e => { if (chips.scrollWidth <= chips.clientWidth) return; chips.scrollLeft += e.deltaY || e.deltaX; e.preventDefault(); }, { passive: false });
let dragX = null, dragged = false;
chips.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' || chips.scrollWidth <= chips.clientWidth) return; dragX = [e.clientX, chips.scrollLeft]; dragged = false; });
addEventListener('pointermove', e => { if (!dragX) return; const dx = e.clientX - dragX[0]; if (Math.abs(dx) > 5) { dragged = true; chips.scrollLeft = dragX[1] - dx; } });
addEventListener('pointerup', () => { dragX = null; });
chips.addEventListener('click', e => { if (dragged) { dragged = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
// long-press a chip to change or remove it
let lpT;
chips.addEventListener('pointerdown', e => { const b = e.target.closest('button[data-chip]'); if (!b || !ONE.includes(b.dataset.chip)) return; lpT = setTimeout(() => { lpT = 'done'; const p = one(b.dataset.chip); p ? openSet({ place: p }) : askWhere(b.dataset.chip); }, 600); });
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) chips.addEventListener(ev, () => { if (lpT !== 'done') clearTimeout(lpT); });
chips.addEventListener('click', e => { if (lpT === 'done') { lpT = null; e.stopImmediatePropagation(); } }, true);

function rowHTML(p, acts, badge) {
  const k = KIND[p.kind] || KIND.fav;
  return `<div class="plRow" data-go="${p.id || ''}" data-ll="${p.lng},${p.lat}" data-n="${esc(p.name || title(p))}" data-a="${esc(p.addr || '')}">
    <span class="plBadge${badge === 'grey' ? ' grey' : ''}" style="--cc:${k.c}">${badge && badge !== 'grey' ? badge : k.i}</span>
    <div class="plMain"><b>${esc(p.kind ? title(p) : p.name || p.addr)}</b><small>${p.kind ? esc(sub(p)) : esc([p.addr, me() ? fmtD(hav(me(), ll(p))) : ''].filter(Boolean).join(' · '))}</small></div>
    ${acts || ''}</div>`;
}
function renderDrop() {
  const saved = all(), m = me();
  const rec = P.recent.filter(r => !saved.some(p => hav(ll(p), ll(r)) < 60)).slice(0, 5);
  let h = '';
  if (saved.length) h += `<h4>${L('My places', 'Mes lieux')}</h4>` + saved.slice(0, 8).map(p => rowHTML(p)).join('');
  if (rec.length) h += `<h4>${L('Recent', 'Récents')}</h4>` + rec.map(r => rowHTML(r, '', '🕘')).join('');
  if (!home()) h = `<div class="plRow" data-open="1"><span class="plBadge" style="--cc:#0a5cff">🏠</span><div class="plMain"><b>${L('Save Home, Work and School', 'Enregistrez Maison, Travail et École')}</b><small>${L('Then one tap gets you directions', 'Puis un seul toucher pour l\u2019itinéraire')}</small></div></div>` + h;
  drop.innerHTML = h; void m;
}
const q = $('q');
function syncDrop() { const show = document.activeElement === q && !q.value.trim() && !S.nav && !S.free; if (show) renderDrop(); drop.hidden = !show; }
q.addEventListener('focus', syncDrop); q.addEventListener('input', syncDrop);
q.addEventListener('blur', () => setTimeout(syncDrop, 180));
drop.addEventListener('pointerdown', e => e.preventDefault()); // keep focus so the tap lands
drop.addEventListener('click', e => {
  const r = e.target.closest('.plRow'); if (!r) return;
  q.blur(); drop.hidden = true;
  if (r.dataset.open) return openPanel();
  const p = byId(r.dataset.go); if (p) return go(p);
  const [lng, lat] = r.dataset.ll.split(',').map(Number);
  window.gpsShowPlace?.({ name: r.dataset.n || L('Recent place', 'Lieu récent'), addr: r.dataset.a, lng, lat });
});

/* ---------- ☆ Save on the place card ---------- */
const saveBtn = document.createElement('button'); saveBtn.id = 'plSave'; saveBtn.className = 'ghost'; saveBtn.type = 'button';
$('btnClosePlace')?.before(saveBtn);
function syncSaveBtn() {
  const r = S.place, shown = !$('placeCard').hidden;
  if (P.pending && !shown && P.pending.seen) P.pending = null; // closed without saving: forget the request
  if (!r || !shown) return;
  if (P.pending) { P.pending.seen = true; saveBtn.className = 'primary'; saveBtn.textContent = `${KIND[P.pending.kind].i} ${L('Set', 'Définir')} ${P.pending.label || kname(P.pending.kind)}`; return; }
  const p = savedAt(r); saveBtn.className = 'ghost';
  saveBtn.textContent = p ? `${KIND[p.kind].i} ${title(p)}` : `☆ ${L('Save', 'Enregistrer')}`;
}
new MutationObserver(syncSaveBtn).observe($('placeCard'), { attributes: true, attributeFilter: ['hidden'] });
new MutationObserver(syncSaveBtn).observe($('placeName'), { childList: true, characterData: true, subtree: true });
saveBtn.addEventListener('click', () => {
  const r = S.place; if (!r) return;
  if (P.pending) { const { kind, label } = P.pending; P.pending = null; setPlace(kind, r, label); syncSaveBtn(); return; }
  const p = savedAt(r); openSet(p ? { place: p } : { at: r });
});

/* ---------- save / edit sheet ---------- */
const setEl = document.createElement('section'); setEl.id = 'plSet'; setEl.className = 'card'; setEl.hidden = true; setEl.setAttribute('aria-label', L('Save place', 'Enregistrer le lieu'));
document.body.appendChild(setEl);
let SET = null;
function openSet(o) { // o.place = edit a saved place, o.at = save a spot, o.kind = preselect
  setEl.onclick = null;
  SET = { place: o.place || null, at: o.at || o.place, kind: o.kind || o.place?.kind || 'fav', label: o.place?.label || '' };
  renderSet(); setEl.hidden = false;
}
function closeSet() { setEl.hidden = true; SET = null; }
function renderSet() {
  const s = SET, at = s.at, named = !ONE.includes(s.kind);
  setEl.innerHTML = `<div class="npHead"><b>${s.place ? L('Edit place', 'Modifier le lieu') : L('Save this place', 'Enregistrer ce lieu')}</b><button class="npIcon" data-x aria-label="${L('Close', 'Fermer')}">&times;</button></div>
  <p class="muted" style="margin:0 2px">${esc([at.name, at.addr].filter(Boolean).join(', ') || `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`)}</p>
  <div class="plKinds">${Object.keys(KIND).map(k => `<button data-k="${k}" style="--cc:${KIND[k].c}" aria-pressed="${k === s.kind}"><span>${KIND[k].i}</span>${kname(k)}</button>`).join('')}</div>
  ${named ? `<label class="muted small">${s.kind === 'friend' ? L('Friend\u2019s name', 'Nom de l\u2019ami') : L('Name', 'Nom')}<input type="text" id="plLabel" maxlength="40" value="${esc(s.label || (s.kind === 'fav' && !s.place ? at.name || '' : ''))}" placeholder="${s.kind === 'friend' ? L('e.g. Marc, Mom, Julie', 'ex. Marc, Maman, Julie') : L('e.g. Gym, Grocery, Cottage', 'ex. Gym, Épicerie, Chalet')}"></label>` : ''}
  ${ONE.includes(s.kind) && one(s.kind) && (!s.place || s.place.kind !== s.kind) ? `<p class="muted small" style="margin:0 2px 8px">${L('This replaces your current', 'Remplace votre')} ${kname(s.kind)}: ${esc(sub(one(s.kind)))}</p>` : ''}
  <div class="btnrow"><button class="primary" data-ok>${L('Save', 'Enregistrer')}</button>${s.place ? `<button class="ghost" data-del style="color:var(--red)">${L('Remove', 'Retirer')}</button>` : ''}<button class="ghost" data-x>${L('Cancel', 'Annuler')}</button></div>`;
  setTimeout(() => { const i = $('plLabel'); if (i && s.kind === 'friend' && !i.value) i.focus(); }, 50);
}
setEl.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t || !SET) return;
  if (t.dataset.k) { SET.label = $('plLabel')?.value ?? SET.label; SET.kind = t.dataset.k; renderSet(); return; }
  if ('x' in t.dataset) return closeSet();
  if ('del' in t.dataset) { const p = SET.place; closeSet(); removePlace(p); toast(L('Removed', 'Retiré')); syncSaveBtn(); return; }
  if ('ok' in t.dataset) {
    const label = $('plLabel')?.value || '';
    if (SET.kind === 'friend' && !label.trim()) { $('plLabel')?.focus(); toast(L('Add your friend\u2019s name', 'Ajoutez le nom de l\u2019ami')); return; }
    const { place, at, kind } = SET; closeSet();
    if (place && place.kind !== 'home' && kind !== 'home' && !ONE.includes(kind)) { // rename / change list in place
      Object.assign(P.list.find(x => x.id === place.id) || {}, { kind, label: label.trim() }); saveList(); refresh(); toast(L('Saved', 'Enregistré'));
    } else { if (place && place.kind !== kind) removePlace(place); setPlace(kind, at, label); }
    syncSaveBtn();
  }
});

/* ---------- "where is it?" for a place not set yet ---------- */
function askWhere(kind, label) {
  SET = null; setEl.hidden = false;
  const m = me();
  setEl.innerHTML = `<div class="npHead"><b>${KIND[kind].i} ${L('Set', 'Définir')} ${esc(label || kname(kind))}</b><button class="npIcon" data-x aria-label="${L('Close', 'Fermer')}">&times;</button></div>
  ${kind === 'friend' && !label ? `<label class="muted small">${L('Friend\u2019s name', 'Nom de l\u2019ami')}<input type="text" id="plLabel" maxlength="40" placeholder="${L('e.g. Marc, Mom, Julie', 'ex. Marc, Maman, Julie')}"></label>` : ''}
  <div class="plWhere">
    <button data-w="here"${m ? '' : ' disabled style="opacity:.5"'}><span>📍</span>${L('I\u2019m here now', 'Je suis ici')}${m && S.pos.acc ? ` <small class="muted">±${Math.round(S.pos.acc)} m</small>` : ''}</button>
    <button data-w="search"><span>🔍</span>${L('Search the address', 'Chercher l\u2019adresse')}</button>
    <button data-w="map"><span>👆</span>${L('Tap the spot on the map', 'Toucher l\u2019endroit sur la carte')}</button>
  </div>`;
  setEl.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if ('x' in b.dataset) { setEl.onclick = null; return closeSet(); }
    const w = b.dataset.w; if (!w) return;
    const lab = label || $('plLabel')?.value?.trim() || '';
    if (kind === 'friend' && !lab) { $('plLabel')?.focus(); toast(L('Add your friend\u2019s name', 'Ajoutez le nom de l\u2019ami')); return; }
    setEl.onclick = null; closeSet(); closePanel();
    if (w === 'here') { const p = S.pos; setPlace(kind, { name: '', addr: '', lng: p.lng, lat: p.lat }, lab); fillAddr(kind, lab); }
    else if (w === 'search') { P.pending = { kind, label: lab }; q.value = ''; q.focus(); toast(L('Type the address, pick it, then tap “Set”', 'Tapez l\u2019adresse, choisissez-la, puis « Définir »'), 5000); }
    else pickOnMap(kind, lab);
  };
}
async function reverse(lng, lat) {
  try { const p = (await (await fetch(`${PHOTON}/reverse?lon=${lng}&lat=${lat}&limit=1`)).json()).features?.[0]?.properties;
    if (p) return { name: p.name || [p.housenumber, p.street].filter(Boolean).join(' '), addr: [p.name ? [p.housenumber, p.street].filter(Boolean).join(' ') : '', p.city || p.town || p.village, p.state].filter(Boolean).join(', ') }; } catch {}
  return null;
}
async function fillAddr(kind, label) { // add the street address to a place saved from GPS or a map tap
  const p = kind === 'home' ? home() : P.list.filter(x => x.kind === kind && (x.label || '') === (label || '')).pop(); if (!p) return;
  const a = await reverse(p.lng, p.lat); if (!a) return;
  if (kind === 'home') store.set('homeInfo', a); else { Object.assign(p, a); saveList(); }
  refresh();
}
const pickBar = document.createElement('div'); pickBar.id = 'plPick'; pickBar.hidden = true; document.body.appendChild(pickBar);
function pickOnMap(kind, label) {
  pickBar.innerHTML = `<span>${KIND[kind].i} ${L('Tap the map where', 'Touchez la carte où se trouve')} ${esc(label || kname(kind))} ${L('is', '')}</span><button>${L('Cancel', 'Annuler')}</button>`;
  pickBar.hidden = false; map.getCanvas().style.cursor = 'crosshair';
  const done = () => { pickBar.hidden = true; map.getCanvas().style.cursor = ''; map.off('click', onTap); };
  const onTap = e => { done(); setPlace(kind, { name: '', addr: '', lng: e.lngLat.lng, lat: e.lngLat.lat }, label); fillAddr(kind, label); };
  pickBar.querySelector('button').onclick = done;
  setTimeout(() => map.on('click', onTap), 50);
}

/* ---------- My places panel ---------- */
const panel = document.createElement('section'); panel.id = 'plPanel'; panel.className = 'card'; panel.hidden = true; panel.setAttribute('aria-label', L('My places', 'Mes lieux'));
document.body.appendChild(panel);
function openPanel(focus) {
  window.gpsNearby?.close?.(); window.gpsSafety?.close?.();
  panel.hidden = false; document.body.classList.add('plOn'); renderPanel();
  if (focus) setTimeout(() => panel.querySelector(`[data-sec="${focus}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
}
function closePanel() { panel.hidden = true; document.body.classList.remove('plOn'); }
function closeAll() { closePanel(); closeSet(); drop.hidden = true; }
const btns = (p, setKind) => setKind ? `<div class="plBtns"><button data-act="set" data-k="${setKind}">${L('Set', 'Définir')}</button></div>`
  : `<div class="plBtns"><button class="go" data-act="go" data-id="${p.id}">${L('Go', 'Aller')}</button><button class="dots" data-act="edit" data-id="${p.id}" aria-label="${L('Edit', 'Modifier')}">⋯</button></div>`;
function guess(v) { // what a place you often stay at probably is
  const night = [...v.h.slice(20), ...v.h.slice(0, 6)].reduce((a, b) => a + b, 0), day = v.h.slice(8, 17).reduce((a, b) => a + b, 0);
  if (v.n >= 3 && night / v.n >= 0.5 && !home()) return 'home';
  if (v.n >= 3 && v.wk / v.n >= 0.7 && day / v.n >= 0.6 && !one('work')) return 'work';
  return null;
}
function renderPanel() {
  const saved = all(), friends = P.list.filter(p => p.kind === 'friend'), favs = P.list.filter(p => p.kind === 'fav');
  const often = P.visits.filter(v => v.n >= 2 && !saved.some(p => hav(ll(p), ll(v)) < 120)).sort((a, b) => b.n - a.n).slice(0, 5);
  const rec = P.recent.slice(0, 8);
  const pr = P.prefs, chk = (k, en, f, sen, sf) => `<label class="plPref"><input type="checkbox" data-pref="${k}"${pr[k] ? ' checked' : ''}><span>${L(en, f)}${sen ? `<small>${L(sen, sf)}</small>` : ''}</span></label>`;
  panel.innerHTML = `<div class="npHead"><b>${L('My places', 'Mes lieux')}</b><button class="npIcon" data-act="close" aria-label="${L('Close', 'Fermer')}">&times;</button></div>
  ${ONE.map(k => { const p = one(k); return p ? rowHTML(p, btns(p)) : rowHTML({ kind: k, id: '', lng: 0, lat: 0, name: '', addr: '' }, btns(null, k), 'grey').replace(/<small>.*?<\/small>/, `<small>${L('Not set yet', 'Pas encore défini')}</small>`); }).join('')}
  <h3 data-sec="friend">${KIND.friend.i} ${L('Friends', 'Amis')}</h3>
  ${friends.map(p => rowHTML(p, btns(p))).join('') || `<p class="plHint">${L('Save where your friends and family live, then go there in one tap.', 'Enregistrez où vivent vos amis et votre famille, puis allez-y en un toucher.')}</p>`}
  <button class="plAdd" data-act="set" data-k="friend">+ ${L('Add a friend\u2019s place', 'Ajouter le lieu d\u2019un ami')}</button>
  <h3 data-sec="fav">${KIND.fav.i} ${L('Favourites', 'Favoris')}</h3>
  ${favs.map(p => rowHTML(p, btns(p))).join('') || `<p class="plHint">${L('Tap ☆ Save on any place to keep it here.', 'Touchez ☆ Enregistrer sur un lieu pour le garder ici.')}</p>`}
  <button class="plAdd" data-act="set" data-k="fav">+ ${L('Add a favourite', 'Ajouter un favori')}</button>
  ${often.length ? `<h3>🧠 ${L('Places you go often', 'Lieux fréquents')}</h3><p class="plHint">${L('Learned on this device from where you stay a while.', 'Appris sur cet appareil là où vous restez un moment.')}</p>` + often.map((v, i) => { const g = guess(v);
    return rowHTML({ ...v, name: v.name || L('Unnamed place', 'Lieu sans nom') }, `<div class="plBtns"><button class="go" data-act="vsave" data-i="${P.visits.indexOf(v)}" data-g="${g || 'fav'}">${g ? KIND[g].i + ' ' + kname(g) : '☆ ' + L('Save', 'Enregistrer')}</button></div>`, '📍').replace('</small>', ` · <em>${v.n}× ${g ? '· ' + L('looks like ', 'semble être ') + kname(g) : ''}</em></small>`); void i; }).join('') : ''}
  ${rec.length ? `<h3>🕘 ${L('Recent', 'Récents')}</h3>` + rec.map((r, i) => rowHTML(r, `<div class="plBtns"><button class="go" data-act="rgo" data-i="${i}">${L('Go', 'Aller')}</button><button class="dots" data-act="rsave" data-i="${i}" aria-label="${L('Save', 'Enregistrer')}">☆</button></div>`, '🕘')).join('') + `<button class="plAdd" data-act="clearrec" style="color:var(--muted)">${L('Clear recent places', 'Effacer les récents')}</button>` : ''}
  <h3>⚙️ ${L('Preferences', 'Préférences')}</h3>
  ${chk('avoidTolls', 'Avoid tolls', 'Éviter les péages', 'Car routes', 'Itinéraires en voiture')}
  ${chk('avoidHighways', 'Avoid highways', 'Éviter les autoroutes', 'Takes local roads instead', 'Prend les routes locales')}
  ${chk('avoidFerries', 'Avoid ferries', 'Éviter les traversiers')}
  ${chk('smart', 'Suggest my next trip', 'Suggérer mon prochain trajet', 'Home in the evening, Work or School in the morning', 'Maison le soir, Travail ou École le matin')}
  ${chk('onMap', 'Show my places on the map', 'Afficher mes lieux sur la carte')}
  ${chk('learn', 'Remember places I go', 'Mémoriser les lieux où je vais', 'Stays private on this device', 'Reste privé sur cet appareil')}
  ${P.visits.length ? `<button class="plAdd" data-act="clearvis" style="color:var(--muted)">${L('Forget learned places', 'Oublier les lieux appris')}</button>` : ''}`;
}
panel.addEventListener('change', e => {
  const k = e.target.dataset.pref; if (!k) return;
  P.prefs[k] = e.target.checked; savePrefs();
  if (k === 'onMap') drawMarks();
  if (k.startsWith('avoid')) { toast(avoidText() || L('Fastest routes, no avoidances', 'Itinéraires les plus rapides, sans évitement')); if (S.route?.dest && !S.nav && S.mode === 'car') window.gpsRouteTo?.(S.route.dest, true); }
});
panel.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) { const r = e.target.closest('.plRow'); if (r && r.dataset.go) { const p = byId(r.dataset.go); if (p) { closePanel(); window.gpsShowPlace?.({ name: title(p), addr: p.addr, lng: p.lng, lat: p.lat }); } } return; }
  const a = b.dataset.act, p = b.dataset.id ? byId(b.dataset.id) : null;
  if (a === 'close') closePanel();
  else if (a === 'go' && p) go(p);
  else if (a === 'edit' && p) openSet({ place: p });
  else if (a === 'set') askWhere(b.dataset.k);
  else if (a === 'rgo') { const r = P.recent[+b.dataset.i]; closePanel(); window.gpsRouteTo?.({ name: r.name, addr: r.addr, lng: r.lng, lat: r.lat }); }
  else if (a === 'rsave') openSet({ at: P.recent[+b.dataset.i] });
  else if (a === 'vsave') { const v = P.visits[+b.dataset.i]; openSet({ at: v, kind: b.dataset.g }); }
  else if (a === 'clearrec') { P.recent = []; store.set('recent', []); renderPanel(); }
  else if (a === 'clearvis') { P.visits = []; store.set('visits', []); renderPanel(); }
});

/* ---------- my places on the map ---------- */
let marks = [];
function drawMarks() {
  for (const m of marks) m.remove(); marks = [];
  if (!P.prefs.onMap) return;
  for (const p of all()) {
    const el = document.createElement('div'); el.className = 'plMark'; el.style.setProperty('--cc', KIND[p.kind].c); el.textContent = KIND[p.kind].i; el.title = title(p);
    el.addEventListener('click', e => { e.stopPropagation(); window.gpsShowPlace?.({ name: title(p), addr: [p.name, p.addr].filter(Boolean).join(', '), lng: p.lng, lat: p.lat }); });
    marks.push(new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map));
  }
}
function refresh() { renderChips(); drawMarks(); if (!panel.hidden) renderPanel(); if (!drop.hidden) renderDrop(); }
let homeSig = localStorage.getItem('gpsos.home');
setInterval(() => { const h = localStorage.getItem('gpsos.home'); if (h !== homeSig) { homeSig = h; refresh(); } }, 4000); // Home set from the Lost? panel

/* ---------- remember places where you stay a while (on this device only) ---------- */
const V = { at: null, since: 0, logged: false };
setInterval(() => {
  if (!P.prefs.learn || !S.pos || (S.pos.acc || 99) > 80) return;
  const here = [S.pos.lng, S.pos.lat], now = Date.now();
  if (!V.at || hav(V.at, here) > 80) { V.at = here; V.since = now; V.logged = false; return; }
  if (!V.logged && now - V.since > 8 * 60e3) { V.logged = true; logVisit(V.at, V.since); }
}, 30000);
async function logVisit(at, since) {
  const d = new Date(since), h = d.getHours(), wk = d.getDay() % 6 !== 0 ? 1 : 0;
  let v = P.visits.find(x => hav(ll(x), at) < 120);
  if (v) { v.n++; v.h[h]++; v.wk += wk; v.last = since; }
  else { v = { lng: round6(at[0]), lat: round6(at[1]), n: 1, h: Array(24).fill(0), wk, first: since, last: since, name: '', addr: '' }; v.h[h] = 1; P.visits.push(v); }
  P.visits.sort((a, b) => b.n - a.n || b.last - a.last); P.visits = P.visits.slice(0, 40);
  store.set('visits', P.visits);
  if (!v.name && navigator.onLine) { const a = await reverse(v.lng, v.lat); if (a) { Object.assign(v, a); store.set('visits', P.visits); } }
  const g = guess(v);
  if (g && !all().some(p => hav(ll(p), ll(v)) < 120)) toast(`🧠 ${L('You stay here often. Looks like', 'Vous restez souvent ici. Semble être')} ${kname(g)}: ${L('save it in My places', 'enregistrez-le dans Mes lieux')}`, 6000);
}

/* ---------- smart start: "Going home? 18 min" ---------- */
let smartDone = false;
const smart = document.createElement('div'); smart.id = 'plSmart'; smart.hidden = true;
// phones: at the bottom, by the thumb, clear of the round buttons and the search; wide screens: under the search box
const seatSmart = () => { const p = innerWidth < 760 ? document.body : top; if (smart.parentNode !== p) p.appendChild(smart); };
seatSmart(); addEventListener('resize', seatSmart);
// only when parked: a car still rolling, a trip or a place on screen, or another question on the map all wait
const parked = () => (S.pos?.spd || 0) < 1 && !S.nav && !S.free && !S.route && !S.place && !document.getElementById('wmAsk');
// the time the trip itself will show: same planner, live traffic and preferences as "Go"
async function tripTime(from, t, how) {
  const plain = async () => { const m = how === 'foot' || how === 'bike' ? how : 'car', j = await (await fetch(`${OSRM(m)}${from.lng},${from.lat};${t.lng},${t.lat}?overview=false&steps=true`, { signal: AbortSignal.timeout(10000) })).json();
    return j.code !== 'Ok' ? null : m === 'car' ? window.gpsTraffic?.openRoad(j.routes[0]) || j.routes[0] : j.routes[0]; };
  if (how === 'foot' || how === 'bike') return plain();
  const best = (P.prefs.avoidTolls || P.prefs.avoidHighways || P.prefs.avoidFerries ? planAvoid(from, t) : window.gpsTraffic.plan(from, t)).then(j => j.routes[0]);
  return await Promise.race([best, new Promise(r => setTimeout(r, 8000))]).catch(() => null) || plain();
}
async function suggest() {
  if (smartDone || !P.prefs.smart || !S.pos || !parked() || window.gpsParking?.back()) return; // the car is parked elsewhere: that way is offered first
  smartDone = true;
  const m = me(), d = new Date(), h = d.getHours(), weekday = d.getDay() % 6 !== 0, far = p => p && hav(m, ll(p)) > 500;
  const H = home(), W = one('work'), Sc = one('school');
  let t = null;
  if (weekday && h >= 5 && h < 9 && far(Sc) && !(W && hav(m, ll(W)) < 500)) t = Sc;
  if (!t && weekday && h >= 5 && h < 11 && far(W)) t = W;
  if (!t && (h >= 14 || h < 5) && far(H)) t = H;
  if (!t && H && hav(m, ll(H)) > 2000) t = H;
  if (!t) return;
  const ask = { home: L('Going home?', 'On rentre ?'), work: L('Going to work?', 'Au travail ?'), school: L('Going to school?', 'À l\u2019école ?') }[t.kind];
  let eta = '', how = 'car';
  try {
    const from = { lng: m[0], lat: m[1] }, r = await tripTime(from, t, how = window.gpsTripMode?.(from, t) || 'car');
    if (how === 'transit' || how === 'train' || how === 'plane') how = 'car'; // the card gives the drive
    if (r) eta = `${fmtT(r.duration)} ${{ car: window.gpsTruck?.by || L('by car', 'en auto'), foot: L('on foot', 'à pied'), bike: L('by bike', 'à vélo') }[how]} · ${L('arrive ', 'arrivée ')}${window.gpsClockIn(r.duration)} · ${fmtD(r.distance)}`;
  } catch {}
  if (!parked()) { smartDone = false; return; }
  smart.innerHTML = `<span class="plBadge" style="--cc:${KIND[t.kind].c}">${KIND[t.kind].i}</span><div class="plMain"><b>${ask}</b><small>${esc(eta || sub(t))}</small></div><div class="plBtns"><button class="go">${L('Go', 'Aller')}</button></div><button class="x" aria-label="${L('Dismiss', 'Ignorer')}">&times;</button>`;
  smart.hidden = false; document.body.classList.add('plSmartOn');
  const hide = () => { smart.hidden = true; document.body.classList.remove('plSmartOn'); };
  smart.querySelector('.go').onclick = () => { hide(); if (how === 'car' && S.mode !== 'car') window.gpsSetMode?.('car'); go(t); }; // the way the card says
  smart.querySelector('.x').onclick = hide;
  // × closes it; it also makes way for a chosen trip or place, and when the car drives off
  const iv = setInterval(() => { if (smart.hidden || !parked()) { clearInterval(iv); hide(); } }, 400);
}
// asked once each time you come back to the app parked (a red light is not parked: stopped for 5 s at opening, 60 s after driving)
let stillFrom = 0, drove = false, awayAt = 0;
setInterval(() => {
  if (!S.pos) return; const now = Date.now();
  if (!parked()) { if ((S.pos.spd || 0) >= 1) drove = true; stillFrom = 0; return; }
  stillFrom ||= now; if (now - stillFrom >= (drove ? 60e3 : 4e3)) suggest();
}, 1000);
document.addEventListener('visibilitychange', () => { const now = Date.now();
  if (document.hidden) awayAt = now; else if (awayAt && now - awayAt > 20 * 60e3) { smartDone = false; stillFrom = 0; drove = false; } });

renderChips(); drawMarks();
window.gpsPlaces = { went, match, avoids, avoiding, avoidText, planAvoid, open: openPanel, close: closePanel, home, all, title, save: at => openSet({ at }) };
})();
