/* GPS OS city guide, inside free walk (and free drive while parked): a helper for someone new in town.
   It suggests one thing at a time, on a small card that leaves by itself, and never insists: a "no" keeps that kind of
   suggestion away for an hour, two "no" end them for this outing, and one button turns it off for good.
   Places come from the map on the phone (no internet needed); stories of landmarks come from Wikipedia (CC BY-SA). */
(() => {
const S = window.gpsS, map = window.gpsMap, F = window.gpsFree, $ = id => document.getElementById(id), box = $('guide'), row = $('guideRow');
if (!S || !F || !box) return;
const L = window.gpsL || (a => a);
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const kx = p => Math.cos(p[1] * Math.PI / 180) * 111320, dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a), (b[1] - a[1]) * 110540);
const fmt = m => m >= 1000 ? gpsDec((m / 1000).toFixed(1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const onFoot = m => Math.max(1, Math.round(m / 75)) + ' min';
const me = () => S.raw ? [S.raw.lng, S.raw.lat] : S.pos ? [S.pos.lng, S.pos.lat] : null;

/* ---------- pace ---------- */
const G = { on: store.get('guide', true), next: 0, no: 0, quiet: {}, told: new Set(store.get('guideTold', [])), card: null, timer: 0, wiki: [], wikiAt: null, wikiT: 0, busy: false, base: null, startAt: 0 };
const PACE = window.gpsGuidePace || { first: 40e3, gap: 6 * 60e3, show: 25e3 }; // (the test makes it faster)
const tell = k => { G.told.add(k); if (G.told.size > 400) G.told = new Set([...G.told].slice(-300)); store.set('guideTold', [...G.told]); };

/* ---------- the card ---------- */
function hide() { clearTimeout(G.timer); if (!G.card) return; G.card = null; box.hidden = true; document.body.classList.remove('guideOn'); }
function show(c) { // c: { kind, icon, img, title, text, to, more, link, asked }
  hide(); G.card = c; box.textContent = '';
  const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const top = el('div', 'gTop'), pic = el('div', 'gPic', c.icon); top.append(pic);
  if (c.img && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(c.img)) { const im = new Image(); im.alt = ''; im.onload = () => { pic.textContent = ''; pic.append(im); }; im.src = c.img; }
  const main = el('div', 'gMain'); main.append(el('small', '', c.over), el('b', '', c.title)); top.append(main);
  const x = el('button', 'gX', '×'); x.type = 'button'; x.setAttribute('aria-label', L('No thanks', 'Non merci')); x.onclick = () => { const k = c.kind, asked = c.asked; hide(); if (!asked) refuse(k); }; top.append(x); box.append(top);
  if (c.text) { const p = el('p', '', c.text[0].toUpperCase() + c.text.slice(1)); box.append(p); }
  const btns = el('div', 'gBtns');
  if (c.to) { const b = el('button', 'go', L('Take me there', 'M’y amener')); b.type = 'button'; b.onclick = () => { hide(); walkTo(c.to); }; btns.append(b); }
  if (c.say) { const b = el('button', '', L('Listen', 'Écouter')); b.type = 'button'; b.onclick = () => { stay(120e3); window.gpsSay(c.say, true); }; btns.append(b); }
  if (c.more) { const b = el('button', '', L('Another one', 'Un autre')); b.type = 'button'; b.onclick = c.more; btns.append(b); }
  if (c.link) { const a = el('a', '', L('Wikipedia', 'Wikipédia')); a.href = c.link; a.target = '_blank'; a.rel = 'noopener'; btns.append(a); }
  if (btns.children.length) box.append(btns);
  box.hidden = false; document.body.classList.add('guideOn'); document.body.style.setProperty('--gh', box.offsetHeight + 'px');
  stay(c.asked ? 90e3 : PACE.show);
}
const stay = ms => { clearTimeout(G.timer); G.timer = setTimeout(hide, ms); };
function refuse(kind) { G.no++; G.quiet[kind] = Date.now() + 3600e3; G.next = Date.now() + PACE.gap * 2;
  if (G.no === 2) window.gpsToast(L('OK, no more suggestions on this outing. The buttons at the top still help.', 'D’accord, plus de suggestions pour cette sortie. Les boutons du haut restent là.'), 4200); }
box.addEventListener('pointerdown', () => stay(G.card?.asked ? 90e3 : 60e3)); // being read: do not take it away
// on foot, straight to the walking directions; free walk comes back by itself on arrival
async function walkTo(d) {
  if (S.mode !== 'foot') window.gpsSetMode('foot'); S.modeAt = Date.now(); // chosen on purpose: stay on foot
  await window.gpsRouteTo({ name: d.name, addr: d.addr || '', lng: d.at[0], lat: d.at[1] });
  if (S.route && !S.nav) $('btnGo').click(); else if (!S.route) F.resume();
}

/* ---------- landmarks (Wikipedia, asked again after 500 m) ---------- */
const DULL = /\b(road|street|avenue|boulevard|highway|route|station|stop|school|constituency|riding|electoral|company|corporation|newspaper|radio|television|neighbou?rhood|borough|ward|suburb|city|town|municipality|census|attack|shooting|murder|massacre|crash|fire|disaster|rue|autoroute|gare|ecole|circonscription|entreprise|societe|journal|quartier|arrondissement|ville|municipalite|attentat|fusillade|meurtre|accident|incendie|restaurant|bistro|cafe)\b/i;
// only what the thing is counts, not where: "Hotel in Quebec City" is a hotel, not a city
const dull = w => DULL.test(w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/,|\s(?:in|of|at|on|near|from|a|au|aux|en|dans|sur|de|du|des)\s/i)[0]);
async function askWiki(p) {
  if (G.busy || !navigator.onLine || Date.now() - G.wikiT < 30e3 || (G.wikiAt && dist(G.wikiAt, p) < 500)) return;
  G.busy = true; G.wikiT = Date.now();
  const lang = String(window.gpsI18n?.lang || 'en').slice(0, 2);
  try {
    const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', generator: 'geosearch', ggscoord: p[1].toFixed(4) + '|' + p[0].toFixed(4), ggsradius: '900', ggslimit: '20',
      prop: 'coordinates|extracts|pageimages|description', colimit: '20', exintro: '1', explaintext: '1', exsentences: '2', exlimit: '20', piprop: 'thumbnail', pithumbsize: '160', pilimit: '20' });
    const j = await (await fetch(`https://${lang}.wikipedia.org/w/api.php?${q}`, { signal: AbortSignal.timeout?.(10000) })).json();
    G.wiki = (j.query?.pages || []).map(w => ({ id: lang + w.pageid, name: w.title, at: w.coordinates?.[0] && [w.coordinates[0].lon, w.coordinates[0].lat], text: String(w.extract || '').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim(), what: w.description || '', img: w.thumbnail?.source, link: `https://${lang}.wikipedia.org/?curid=${w.pageid}` }))
      .filter(w => w.at && w.text.length > 40 && !dull(w.what)); // no street, school or tragedy: places worth a look
    G.wikiAt = p;
  } catch { G.wikiT = Date.now() + 90e3; } // busy or no signal: ask again in 2 minutes, not sooner
  G.busy = false;
}
function landmark(p) {
  const w = G.wiki.filter(w => !G.told.has(w.id)).map(w => ({ ...w, d: dist(p, w.at) })).filter(w => w.d < 180).sort((a, b) => a.d - (a.img ? 60 : 0) - b.d + (b.img ? 60 : 0))[0];
  if (!w) return null;
  return { kind: 'story', key: w.id, icon: '🏛️', img: w.img, over: L('Near you · ', 'Près de vous · ') + fmt(w.d), title: w.name, text: w.text.length > 260 ? w.text.slice(0, 250).replace(/\s\S*$/, '') + '…' : w.text, link: w.link, say: w.name + '. ' + w.text, to: w.d > 60 ? w : null };
}

/* ---------- sights on the map: what a visitor looks for first ---------- */
function sight(p) {
  const l = F.index.pois.filter(q => F.SIGHT[q.k] && !G.told.has('p' + q.n)).map(q => ({ ...q, d: dist(p, q.at) })).filter(q => q.d < 600).sort((a, b) => a.d - b.d), q = l[0]; if (!q) return null;
  const c = { kind: 'sight', key: 'p' + q.n, icon: F.SIGHT[q.k], over: L('Worth a look · ', 'À voir · ') + fmt(q.d), title: q.n, text: [kind(q), onFoot(q.d) + L(' on foot', ' à pied')].filter(Boolean).join(' · '), to: { name: q.n, at: q.at } };
  if (l.length > 1) c.more = () => { tell(c.key); const n = sight(me()); if (n) { tell(n.key); show(n); } else hide(); };
  return c;
}

/* ---------- a place that fits the time of day (map on the phone) ---------- */
function moment(h) {
  if (h >= 6.5 && h < 10.5) return { k: ['cafe', 'bakery'], icon: '☕', t: L('Good morning! A coffee nearby?', 'Bon matin ! Un café tout près ?') };
  if (h >= 11.5 && h < 14) return { k: ['restaurant', 'fast_food', 'cafe'], icon: '🍴', t: L('Lunch time nearby?', 'Dîner tout près ?') };
  if (h >= 14 && h < 17.5) return { k: ['park', 'ice_cream', 'cafe'], icon: '🌳', t: L('A little break nearby?', 'Une petite pause tout près ?') };
  if (h >= 17.5 && h < 21) return { k: ['restaurant'], icon: '🍽️', t: L('Dinner nearby?', 'Souper tout près ?') };
  if (h >= 21 || h < 1) return { k: ['bar', 'beer', 'theatre', 'cinema'], icon: '🎶', t: L('An evening out nearby?', 'Une sortie ce soir, tout près ?') };
  return null;
}
function timely(p) {
  const d = new Date(), m = moment(d.getHours() + d.getMinutes() / 60); if (!m) return null;
  const l = F.index.pois.filter(q => q.n && m.k.includes(q.k) && !G.told.has('p' + q.n)).map(q => ({ ...q, d: dist(p, q.at) })).filter(q => q.d < 500).sort((a, b) => a.d - b.d);
  const q = l[0]; if (!q) return null;
  const c = { kind: 'place', key: 'p' + q.n, icon: m.icon, over: m.t, title: q.n, text: [kind(q), onFoot(q.d) + L(' on foot', ' à pied') + ' · ' + fmt(q.d)].filter(Boolean).join(' · ') + L('. Opening hours not known.', '. Heures d’ouverture non connues.'), to: { name: q.n, at: q.at } };
  if (l.length > 1) c.more = () => { tell(c.key); const n = timely(me()); if (n) { tell(n.key); show(n); } else hide(); };
  return c;
}
const kind = q => { const s = q.sub && window.gpsKind ? gpsKind(q.sub) : ''; return s ? s[0].toUpperCase() + s.slice(1) : ''; };

/* ---------- the way back ---------- */
const parked = () => { const c = store.get('parkedCar', null); return c && Date.now() - c.t < 864e5 ? { at: [c.lng, c.lat], car: true } : null; };
const base = () => parked() || G.base;
const baseName = b => b.car ? L('Your car', 'Votre auto') : L('Where you started', 'Votre point de départ');
function wayBack(p) {
  const b = base(); if (!b || Date.now() - G.startAt < 45 * 60e3) return null; const d = dist(p, b.at); if (d < 400) return null;
  if (window.gpsWeather?.isDay?.() !== false && Date.now() - G.startAt < 2 * 3600e3) return null; // after dark, or after two hours
  return { kind: 'back', key: 'back' + G.startAt, icon: '↩️', over: L('Whenever you are ready', 'Quand vous voudrez'), title: L('Back to ', 'Retour : ') + baseName(b).replace(/^./, c => L(c.toLowerCase(), c)), text: L('About ', 'Environ ') + onFoot(d * 1.3) + L(' on foot', ' à pied') + ' · ' + fmt(d), to: { name: baseName(b), at: b.at } };
}

/* ---------- basics: asked with one tap ---------- */
const NEED = [
  { k: 'sights', i: '📸', t: () => L('Sights', 'À voir'), m: q => q.n && F.SIGHT[q.sub], o: '["tourism"~"^(attraction|museum|viewpoint|gallery|zoo|aquarium)$"]["name"]' },
  { k: 'toilets', i: '🚻', t: () => L('Toilets', 'Toilettes'), m: q => q.sub === 'toilets', o: '["amenity"="toilets"]["access"!~"private|no|customers"]' },
  { k: 'water', i: '💧', t: () => L('Water', 'Eau potable'), m: q => q.sub === 'drinking_water', o: '["amenity"="drinking_water"]' },
  { k: 'pharmacy', i: '💊', t: () => L('Pharmacy', 'Pharmacie'), m: q => q.sub === 'pharmacy', o: '["amenity"="pharmacy"]' },
  { k: 'transit', i: '🚌', t: () => L('Transit stop', 'Arrêt de transport'), m: q => /^(bus_stop|bus_station|station|subway|tram_stop|halt|subway_entrance)$/.test(q.sub), o: '["highway"="bus_stop"]' },
  { k: 'atm', i: '🏧', t: () => L('Cash', 'Argent'), m: q => q.sub === 'atm' || q.sub === 'bank', o: '["amenity"~"^(atm|bank)$"]' },
  { k: 'info', i: 'ℹ️', t: () => L('Tourist info', 'Info touristique'), m: q => q.sub === 'information', o: '["tourism"="information"]["information"="office"]' }
];
let asking = 0;
async function find(n) {
  const p = me(); if (!p) return; const my = ++asking, skip = find.last === n.k && G.card?.asked ? find.seen : []; find.last = n.k;
  const put = q => { find.seen = [...skip, q.at.join()]; const d = dist(p, q.at);
    show({ kind: 'need', asked: true, icon: n.i, over: L('Nearest · ', 'Le plus proche · ') + fmt(d), title: q.n || n.t(), text: (n.k === 'sights' ? kind(q) + ' · ' : q.n ? n.t() + ' · ' : '') + L('about ', 'environ ') + onFoot(d * 1.3) + L(' on foot', ' à pied') + (n.k === 'toilets' || n.k === 'water' ? L('. May be closed at night or in winter.', '. Peut être fermé la nuit ou l’hiver.') : ''), to: { name: q.n || n.t(), at: q.at }, more: () => find(n) }); };
  const pick = l => l.filter(q => !skip.includes(q.at.join())).sort((a, b) => dist(p, a.at) - dist(p, b.at))[0];
  const near = pick(F.index.all.filter(n.m)); if (near) return put(near);
  if (navigator.onLine) {
    show({ kind: 'need', asked: true, icon: n.i, over: n.t(), title: L('Looking around…', 'Recherche aux alentours…') });
    try {
      const j = await (await window.gpsOverpass(`[out:json][timeout:10];nwr(around:2500,${p[1].toFixed(5)},${p[0].toFixed(5)})${n.o};out center 60;`)).json(); if (my !== asking || !S.free) return;
      const q = pick((j.elements || []).map(e => ({ n: e.tags?.name || '', at: [e.lon ?? e.center?.lon, e.lat ?? e.center?.lat] })).filter(q => q.at[0] != null)); if (q) return put(q);
    } catch {}
    if (my !== asking || !S.free) return;
  }
  show({ kind: 'need', asked: true, icon: n.i, over: n.t(), title: skip.length ? L('No other one found', 'Aucun autre trouvé') : L('None found nearby', 'Rien trouvé tout près'), text: navigator.onLine ? L('The free map does not know every one. Try again a bit farther.', 'La carte libre ne les connaît pas tous. Réessayez un peu plus loin.') : L('No internet: only the map saved on this device was searched.', 'Pas d’Internet : seule la carte enregistrée a été consultée.') });
}
const btn = (i, t, f, cls) => { const b = document.createElement('button'), e = document.createElement('i'), s = document.createElement('b'); b.type = 'button'; if (cls) b.className = cls; e.textContent = i; s.textContent = t; b.append(e, s); b.addEventListener('click', f); row.append(b); return b; };
const back = btn('↩️', '', () => { const b = base(); if (b) walkTo({ name: baseName(b), at: b.at }); });
for (const n of NEED) btn(n.i, n.t(), () => find(n));
const sw = btn('💡', '', () => { G.on = !G.on; store.set('guide', G.on); if (G.on) { G.no = 0; G.quiet = {}; G.next = Date.now() + 3000; } else if (!G.card?.asked) hide(); label(); });
const label = () => { sw.lastChild.textContent = G.on ? L('Suggestions: on', 'Suggestions : oui') : L('Suggestions: off', 'Suggestions : non'); sw.setAttribute('aria-pressed', String(G.on)); }; label();

/* ---------- once a second ---------- */
let was = false, mode = '', parkT = 0;
setInterval(() => {
  const now = Date.now(), p = me();
  if (!S.free) { if (was) hide(); was = false; return; }
  if (!was) { was = true; if (G.startAt !== F.state.from) { // a new outing
    Object.assign(G, { startAt: F.state.from, no: 0, quiet: {}, base: null }); mode = ''; G.next = now + PACE.first; } else G.next = Math.max(G.next, now + PACE.first); }
  if (!p) return;
  if (S.mode !== mode) { if (S.mode === 'foot' && (!G.base || mode === 'car')) G.base = { at: p, car: mode === 'car' }; mode = S.mode; hide(); } // left the car here, or started here
  const foot = S.mode === 'foot', b = base(), t = b && dist(p, b.at) > 60 ? baseName(b) + ' · ' + fmt(dist(p, b.at)) : ''; back.hidden = !t; if (t && back.lastChild.textContent !== t) back.lastChild.textContent = t;
  if ((S.pos.spd || 0) > 1) parkT = 0; else parkT ||= now;
  if (!G.on || G.no >= 2 || document.hidden) return;
  if (!foot && now - parkT < 45e3) { if (G.card && !G.card.asked && !parkT) hide(); return; } // never while driving, nor at a red light
  if (!foot && !parkT) return;
  askWiki(p);
  if (G.card || now < G.next || !S.follow || ['nearOn', 'safeOn', 'plOn', 'wxOn', 'backOn'].some(c => document.body.classList.contains(c))) return;
  // sights first; a meal or a coffee takes its turn after two of them, at the right hour
  for (const make of G.row >= 2 ? [wayBack, timely, landmark, sight] : [wayBack, landmark, sight, timely]) { const c = make(p); if (!c || G.told.has(c.key) || (G.quiet[c.kind] || 0) > now) continue; tell(c.key); G.row = c.kind === 'place' ? 0 : (G.row || 0) + 1; G.next = now + PACE.gap; show(c); return; }
}, 1000);
window.gpsGuide = { base, baseName, state: G, hide, find, need: NEED };
})();
