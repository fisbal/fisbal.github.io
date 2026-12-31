/* GPS OS · Nearby and Driver tools
   - Gas stations with LIVE official prices for Québec (Régie de l'énergie, "Régie essence Québec": every station must post
     its price, shown within 5 minutes) and the cheapest / best deal once the extra driving is counted.
     Outside Québec: stations from OpenStreetMap (no prices).
   - Food, parking (lots, garages, street parking, "where is my car", meter reminder), rest stops (haltes), EV charging (ev.js),
     around you, along the route ahead, or at your destination (parking).
   - Driver mode for ride, taxi and delivery drivers: shift timer, trips, earnings, km from GPS, fuel cost, net per hour,
     hotspots near you (airport, stations, nightlife, venues, hospitals, hotels...) ranked by how busy they usually are now,
     waiting spots near a hotspot, and a CSV log (mileage log for taxes).
   Free sources only: OpenStreetMap (Overpass), regieessencequebec.ca, FOSSGIS OSRM. Everything else stays on this device. */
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
const hav = (a, b) => { const R = 6371e3, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const fmtD = m => m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 10000 ? 0 : 1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const money = v => (fr() ? (Math.round(v * 100) / 100).toFixed(2).replace('.', ',') + ' $' : '$' + (Math.round(v * 100) / 100).toFixed(2));
const here = () => S.pos ? [S.pos.lng, S.pos.lat] : (c => [c.lng, c.lat])(map.getCenter());
const toast = (m, ms) => window.gpsToast?.(m, ms);
const say = t => { if (S.voice) window.gpsSay?.(t); };
const ROUTER = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';
const REGIE = 'https://regieessencequebec.ca/stations.geojson.gz';
// the same official file, copied by GitHub every half hour (.github/workflows/gas-prices.yml), for phones that can't open the first address
const REGIE2 = 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/gas-prices/stations.geojson.gz';

/* ---------------- categories ---------------- */
const CATS = [
  { k: 'gas', ic: '⛽', en: 'Gas', fr: 'Essence', color: '#0a5cff' },
  { k: 'ev', ic: '⚡', en: 'EV charge', fr: 'Recharge', color: '#12a150' },
  { k: 'food', ic: '🍔', en: 'Food', fr: 'Restos', color: '#ff6a00' },
  { k: 'grocery', ic: '🛒', en: 'Groceries', fr: 'Épicerie', color: '#2e9d3a' },
  { k: 'shop', ic: '🏬', en: 'Stores', fr: 'Magasins', color: '#c2185b' },
  { k: 'emerg', ic: '🚑', en: 'Emergency', fr: 'Urgence', color: '#e11d2e' },
  { k: 'park', ic: '🅿️', en: 'Parking', fr: 'Stationnement', color: '#3b5bdb' },
  { k: 'rest', ic: '🛣️', en: 'Rest stops', fr: 'Haltes', color: '#0f9d8a' },
  { k: 'driver', ic: '🚖', en: 'Driver', fr: 'Chauffeur', color: '#f5b301' }
];
const CAT = Object.fromEntries(CATS.map(c => [c.k, c]));
const T = {
  cat: store.get('nearCat', 'gas'), ctx: 'here', items: [], sel: null, busy: false, gen: 0,
  sub: 'all', brand: '', fuel: store.get('nearFuel', 'reg'), sort: store.get('nearSort', 'deal'), foodKind: 'all', freeOnly: false,
  fill: store.get('nearFill', 40), cons: store.get('drvCons', 8.5), info: '', origin: null
};

/* ---------------- Overpass (shared with navui.js, with mirrors) ---------------- */
// Overpass is free but often busy (429 "too many requests" / 504): own list of public servers, a time limit per try,
// two rounds with a pause, and results kept 15 min per area. If all are busy, Nominatim (OpenStreetMap search) answers instead.
const OVPS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
let ovpBest = 0; const ovpCache = new Map();
const wait = ms => new Promise(r => setTimeout(r, ms));
async function ovpTry(url, q, ms) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ac.signal });
    if (!r.ok) return null;
    const j = await r.json(); // a busy server can answer 200 with an error page: that is a failure too
    if (!j || !Array.isArray(j.elements) || (j.remark && /runtime error|timed out|out of memory/i.test(j.remark) && !j.elements.length)) return null;
    return j;
  } catch { return null; } finally { clearTimeout(t); }
}
async function ovp(q, fb) {
  const hit = ovpCache.get(q); if (hit && Date.now() - hit.t < 15 * 60e3) return hit.j;
  for (let round = 0; round < 2; round++) {
    for (let n = 0; n < OVPS.length; n++) {
      const i = (ovpBest + n) % OVPS.length, j = await ovpTry(OVPS[i], q, round ? 20000 : 8000);
      if (j) { ovpBest = i; ovpCache.set(q, { t: Date.now(), j }); return j; }
    }
    if (fb) break; // a backup exists: use it now rather than making the person wait
    if (round === 0) await wait(2000);
  }
  if (fb) { const j = await nomi(fb); if (j.elements.length) { j.fallback = true; return j; } }
  throw new Error('overpass unavailable');
}
// backup: Nominatim category search ("restaurant", "parking"...) inside a box around the point (1 request per second max)
async function nomi({ words, center, r }) {
  const dLat = r / 111320, dLng = r / (111320 * Math.cos(center[1] * Math.PI / 180)), out = [], seen = new Set();
  const box = [center[0] - dLng, center[1] + dLat, center[0] + dLng, center[1] - dLat].map(v => v.toFixed(5)).join(',');
  for (const w of words) {
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(w)}&viewbox=${box}&bounded=1&limit=40&extratags=1&addressdetails=1`);
      if (res.ok) for (const x of await res.json()) {
        const id = (x.osm_type || 'n')[0] + x.osm_id; if (seen.has(id)) continue; seen.add(id);
        const ad = x.address || {};
        out.push({ type: x.osm_type || 'node', id: x.osm_id, lat: +x.lat, lon: +x.lon, tags: { ...(x.extratags || {}), [x.category]: x.type, ...(x.name ? { name: x.name } : {}), ...(ad.road ? { 'addr:street': ad.road } : {}), ...(ad.house_number ? { 'addr:housenumber': ad.house_number } : {}) } });
      }
    } catch {}
    await wait(1100);
  }
  return { elements: out };
}
const elPos = e => e.center ? [e.center.lon, e.center.lat] : (e.lon != null ? [e.lon, e.lat] : null);

/* the route ahead of the car, sampled every ~400 m (for "along the route") */
function routeAhead(maxKm = 80) {
  const c = S.route?.geometry?.coordinates; if (!c?.length) return null;
  const me = here(); let best = 0, bd = Infinity;
  for (let i = 0; i < c.length; i += Math.max(1, Math.floor(c.length / 3000))) { const d = hav(me, c[i]); if (d < bd) { bd = d; best = i; } }
  const pts = [{ p: c[best], cum: 0 }]; let cum = 0, last = c[best], acc = 0;
  for (let i = best + 1; i < c.length && cum < maxKm * 1000; i++) {
    const d = hav(c[i - 1], c[i]); cum += d; acc += d;
    if (acc >= 400 || i === c.length - 1) { pts.push({ p: c[i], cum }); acc = 0; last = c[i]; }
  }
  return pts.length > 1 ? pts : null;
}
function alongInfo(pts, p) {
  let bd = Infinity, cum = 0;
  for (const s of pts) { const d = hav(s.p, p); if (d < bd) { bd = d; cum = s.cum; } }
  return { off: bd, along: cum };
}
function aroundClause(r, pts) {
  if (pts) return `(around:${r},${pts.slice(0, 220).map(s => s.p[1].toFixed(5) + ',' + s.p[0].toFixed(5)).join(',')})`;
  const [lng, lat] = here(); return `(around:${r},${lat.toFixed(5)},${lng.toFixed(5)})`;
}

/* ---------------- opening hours (common OSM forms) ---------------- */
const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
function openNow(oh, d = new Date()) {
  if (!oh) return null; oh = oh.trim();
  if (/^24\/7$/.test(oh)) return true;
  const today = d.getDay(), mins = d.getHours() * 60 + d.getMinutes();
  let res = false, any = false;
  const inDays = (part, day) => !part || part.split(',').filter(Boolean).some(seg => {
    const [a, b] = seg.split('-'), ia = DAYS.indexOf(a), ib = b ? DAYS.indexOf(b) : ia;
    if (ia < 0 || ib < 0) return false; return ia <= ib ? day >= ia && day <= ib : day >= ia || day <= ib;
  });
  for (const raw of oh.split(';')) {
    const r = raw.trim(); if (!r || /^(PH|SH)\b/.test(r)) continue;
    const m = r.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?)+)?\s*(.*)$/); if (!m) return null;
    const dayPart = m[1], tp = m[2].replace(/\s+/g, '');
    if (/^(off|closed)$/i.test(tp)) { if (inDays(dayPart, today)) { res = false; any = true; } continue; }
    const ranges = [...tp.matchAll(/(\d{1,2}):(\d\d)-(\d{1,2}):(\d\d)/g)]; if (!ranges.length) return null;
    let applies = false, hit = false;
    for (const g of ranges) {
      const s = +g[1] * 60 + +g[2], e = +g[3] * 60 + +g[4];
      if (inDays(dayPart, today)) { applies = true; if (e > s ? mins >= s && mins < e : mins >= s) hit = true; }
      if (e <= s && inDays(dayPart, (today + 6) % 7) && mins < e) { applies = true; hit = true; }
    }
    if (applies) { res = hit; any = true; }
  }
  return any ? res : false;
}

/* ---------------- gas: live Québec prices ---------------- */
let regie = null, regieAt = 0, regieTried = 0;
const fuelKey = t => /bio/i.test(t) ? 'bio' : /diesel/i.test(t) ? 'dsl' : /sup|prem|plus|inter/i.test(t) ? 'sup' : /gul|reg|ordin/i.test(t) ? 'reg' : t.toLowerCase();
const FUELS = { reg: ['Regular', 'Ordinaire'], sup: ['Super', 'Super'], dsl: ['Diesel', 'Diesel'], bio: ['Biodiesel', 'Biodiesel'] };
async function regieFile(url) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 12000);
  try {
    const r = await fetch(url, { cache: 'no-store', signal: ac.signal }); if (!r.ok) throw new Error(r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    const g = JSON.parse(buf[0] === 0x1f && buf[1] === 0x8b ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(buf));
    if (!g.features?.length) throw new Error('empty');
    return g;
  } finally { clearTimeout(t); }
}
async function loadRegie(force) {
  if (regie && !force && Date.now() - regieAt < 10 * 60e3) return regie;
  if (!force && !regie && Date.now() - regieTried < 15e3) return null;
  regieTried = Date.now();
  try {
    let g; try { g = await regieFile(REGIE); } catch (e) { console.warn('gas prices: main address failed', e); g = await regieFile(REGIE2); }
    const list = [];
    for (const f of g.features || []) {
      const c = f.geometry?.coordinates; if (!c) continue;
      const p = f.properties || {}, prices = {};
      for (const it of p.Prices || []) {
        if (!it?.GasType) continue;
        const v = it.IsAvailable === false || !it.Price ? null : parseFloat(String(it.Price).replace(/[^\d.,]/g, '').replace(',', '.'));
        prices[fuelKey(it.GasType)] = { label: it.GasType, v: v && v > 20 ? v : null };
      }
      const brand = p.brand || p.Brand;
      list.push({ id: 'q' + (f.id ?? p.id ?? list.length), name: p.Name || brand || 'Station', brand: brand && !/^aucun$/i.test(brand) ? brand : '', addr: [p.Address, p.City || p.Municipality].filter(Boolean).join(', '), lng: +c[0], lat: +c[1], prices, src: 'regie' });
    }
    regie = { list, at: g.metadata?.generated_at || null }; regieAt = Date.now();
    store.set('regieCache', { t: regieAt, at: regie.at, list }); // last good copy, for a weak connection
    return regie;
  } catch (e) {
    const c = store.get('regieCache', null);
    if (c && Date.now() - c.t < 24 * 3600e3) { regie = { list: c.list, at: c.at, stale: true }; regieAt = Date.now() - 9 * 60e3; return regie; }
    return null;
  }
}
const ago = iso => { const t = Date.parse(iso); if (!t) return ''; const m = Math.round((Date.now() - t) / 60e3);
  return m < 1 ? L('just now', 'à l\'instant') : m < 60 ? L(`${m} min ago`, `il y a ${m} min`) : L(`${Math.round(m / 60)} h ago`, `il y a ${Math.round(m / 60)} h`); };

/* ---------------- searching ---------------- */
async function search() {
  const gen = ++T.gen; T.busy = true; T.live = false; T.items = []; T.sel = null; T.info = L('Searching…', 'Recherche…'); render(); draw();
  const cat = T.cat, pts = T.ctx === 'route' ? routeAhead() : null;
  const dest = T.ctx === 'dest' ? S.route?.dest : null;
  const origin = dest ? [dest.lng, dest.lat] : here(); T.origin = origin;
  let items = [], info = '';
  try {
    if (T.cat === 'gas') ({ items, info } = await searchGas(pts, origin));
    else if (T.cat === 'driver') { items = []; }
    else if (T.cat === 'ev') ({ items, info } = await searchEv(origin));
    else items = await searchOsm(T.cat, pts, origin);
  } catch (e) { info = navigator.onLine ? L('The free map server is busy. Try again in a moment.', 'Le serveur de carte gratuit est occupé. Réessayez dans un instant.') : L('No internet connection.', 'Pas de connexion internet.'); }
  if (gen !== T.gen || cat !== T.cat) return;
  for (const it of items) {
    it.dist = hav(origin, [it.lng, it.lat]);
    if (pts && it.along == null) Object.assign(it, alongInfo(pts, [it.lng, it.lat]));
  }
  const fbInfo = /OpenStreetMap search|recherche OpenStreetMap/.test(T.info) ? T.info : '';
  T.items = items; T.busy = false; T.info = info || T.info;
  if (!info) T.info = items.length ? fbInfo : L('Nothing found here. Move the map or try another place.', 'Rien trouvé ici. Déplacez la carte ou essayez ailleurs.');
  sortItems(); render(); draw(); frame();
  if (cat === 'ev') liveEv(gen);
}
// show the results on the part of the map the panel does not cover
function pad() {
  const r = panel.getBoundingClientRect(), wide = innerWidth >= 760;
  if (window.gpsSide?.()) return { top: 50, bottom: 30, left: r.right + 30, right: 120 };
  return wide ? { top: 90, bottom: 60, left: r.right + 30, right: 80 } : { top: 100, bottom: innerHeight - r.top + 30, left: 40, right: 76 };
}
function unfollow() { if (S.free) { window.gpsFollow(false); map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); return; } S.follow = false; $('btnLocate')?.classList.remove('follow'); }
function frame(list) {
  if (S.nav || !T.open) return;
  const I = (list || visible()).slice(0, 8); if (!I.length) return;
  const o = T.origin || here(), b = new maplibregl.LngLatBounds(o, o);
  for (const it of I) b.extend([it.lng, it.lat]);
  unfollow();
  try { map.fitBounds(b, { padding: pad(), maxZoom: 16.5, duration: 1000 }); } catch {}
}

/* ---------------- electric car charging (ev.js) ---------------- */
const EV = () => window.gpsEV;
async function searchEv(origin) {
  const E = EV(), pts = T.ctx === 'route' ? routeAhead(4000) : null, f = await E?.find(pts, origin);
  if (!f) { const near = T.ctx === 'route' ? routeAhead() : null; return { items: await searchOsm('ev', near, origin), info: '' }; } // rest of the world
  return { items: f.items, info: f.items.length || !pts ? '' : L('No station right on this route. Try Around me or At destination.', 'Aucune borne sur ce trajet. Essayez Autour de moi ou À destination.') };
}
async function liveEv(gen) { // which ones are available now: asked after the list is on the screen
  const E = EV(); if (!E || E.state() !== 'on' || !T.items.every(it => it.ev)) return;
  T.live = true; render(); let w = 0;
  const show = () => { clearTimeout(w); w = setTimeout(() => { if (gen === T.gen) { render(); draw(); } }, 120); };
  const extra = await E.check(T.ctx === 'route' ? T.items.slice(0, 60) : T.items, T.origin, T.ctx === 'route', show, E.cfg.free ? (T.ctx === 'route' ? 12 : 20) : T.ctx === 'route' ? 6 : 8);
  if (gen !== T.gen) return;
  T.live = false; for (const it of extra) it.dist = hav(T.origin, [it.lng, it.lat]);
  if (extra.length) { T.items = [...T.items, ...extra]; sortItems(); }
  render(); draw(); if (E.cfg.free) frame();
}
const EVS = { free: ['Available', 'Disponible', 'ok'], busy: ['All in use', 'Tout occupé', 'no'], down: ['Out of service', 'Hors service', 'no'], unknown: ['Not known now', 'Inconnu en ce moment', 'muted'] };
const evKw = it => Math.max(0, ...Object.values(EV().live(it)?.by || {}).map(b => b.kw), ...it.plugs.filter(EV().mine).map(p => p.kw));
const evFast = it => it.plugs.some(p => EV().isFast(p) && EV().mine(p));
function evLine(it) {
  const E = EV(), v = E.live(it), bits = [], n = k => E.PLUG[k] || L('Ordinary outlet', 'Prise ordinaire');
  let first = '';
  if (v) { const s = EVS[v.s]; first = `<em class="${s[2]}">${L(s[0], s[1])}</em>` + (v.s === 'unknown' ? '' : ' · ' + Object.entries(v.by).map(([k, b]) => { const all = b.free + b.busy + b.down + b.unk; return all ? `${b.free} ${L('of', 'sur')} ${all} ${esc(n(k))}` : ''; }).filter(Boolean).join(' · ')) + '<br>'; }
  else if (E.state() === 'on' && !it.down && !T.live && T.asking !== it.id) first = `<em class="muted">${it.asked ? L('Not known now', 'Inconnu en ce moment') : L('Tap to check if it is available', 'Touchez pour vérifier si elle est disponible')}</em><br>`;
  else if (it.down) first = `<em class="no">${L('Reported not working', 'Signalée en panne')}</em><br>`;
  const by = {}; for (const p of it.plugs) { const b = by[p.k] ??= { q: 0, kw: 0 }; b.q += p.q; b.kw = Math.max(b.kw, p.kw); }
  // TomTom's count and power are fresher than the list's: where it answers, only its numbers are shown
  for (const k in by) { const b = v?.s !== 'unknown' && v?.by[k === 't' ? 'n' : k], kw = b?.kw || by[k].kw; if (b && !kw) continue; bits.push(`${!b && by[k].q ? by[k].q + ' × ' : ''}${esc(n(k))}${kw ? ` ${kw} kW` : ''}`); }
  const pr = E.price(it), cost = `<br><b class="evPrice${pr?.free ? ' ok' : pr ? '' : ' no'}">${pr ? esc(pr.t) : L('Price not known', 'Prix inconnu')}</b>`;
  if (it.net && !it.name.toLowerCase().includes(it.net.toLowerCase())) bits.push(esc(it.net));
  let more = '';
  if (it.id === T.sel) {
    const m = []; if (pr?.more) m.push(esc(pr.more)); else if (!pr) m.push(L('the price is on the station or in the network\'s app', 'le prix est sur la borne ou dans l’appli du réseau')); if (it.addr) m.push(esc(it.addr)); if (it.hours) m.push(it.hours === '24' ? L('Open 24 hours', 'Ouvert 24 h') : esc(it.hours));
    if (it.card) m.push(L('Needs the network\'s app or card', 'Appli ou carte du réseau nécessaire'));
    m.push(v ? L('Checked at ', 'Vérifié à ') + new Date(v.t).toLocaleTimeString(L([], 'fr-CA'), { hour: '2-digit', minute: '2-digit' }) + ' (TomTom)' : E.state() === 'on' && T.asking !== it.id ? L('This station does not share if it is available', 'Cette station ne dit pas si elle est disponible') : '');
    if (it.seen) m.push(L('Last confirmed ', 'Confirmée en ') + new Date(2000 + Math.floor(it.seen / 12), it.seen % 12, 1).toLocaleDateString(L('en-CA', 'fr-CA'), { month: 'long', year: 'numeric' }));
    more = '<br>' + m.filter(Boolean).join(' · ');
  }
  return first + bits.join(' · ') + cost + more;
}
function evInfo() { // the line above the list: what is known about "available now", and why not
  const E = EV(); if (!E || !T.items.length || !T.items[0].ev) return '';
  const st = E.state(), all = T.items.length, ok = T.items.filter(it => E.live(it)?.s === 'free').length;
  if (T.live) return `<span class="spin"></span> ${L('Checking which are available…', 'Vérification des bornes disponibles…')}`;
  if (st === 'nokey') return L('Which ones are available right now is not known. Check the network\'s app before you go.', 'On ne sait pas lesquelles sont disponibles en ce moment. Vérifiez dans l’appli du réseau avant de partir.');
  if (st === 'refused') return L('TomTom refused to give the live status with this key. The stations below are right, but not if they are available.', 'TomTom a refusé de donner l\'état en direct avec cette clé. Les stations ci-dessous sont bonnes, mais pas leur disponibilité.');
  if (st === 'offline') return L('No signal: stations from the saved list. Available or not needs a connection.', 'Pas de signal : stations de la liste enregistrée. La disponibilité demande une connexion.');
  if (st === 'spent') return L('This month\'s free live checks are used up. They come back on the 1st.', 'Les vérifications gratuites du mois sont épuisées. Elles reviennent le 1er.');
  return ok ? L(`${ok} available now among the stations checked. Tap another one to check it.`, `${ok} disponible${ok > 1 ? 's' : ''} parmi les stations vérifiées. Touchez une autre station pour la vérifier.`) : L('No station checked says it is available. Tap one to check it again.', 'Aucune station vérifiée ne se dit disponible. Touchez-en une pour la revérifier.');
}

async function searchGas(pts, origin) {
  const q = await loadRegie();
  let list = null, info = '';
  if (q) {
    const box = pts ? null : 9000;
    list = q.list.filter(s => box ? hav(origin, [s.lng, s.lat]) < box : true);
    if (pts) { list = list.filter(s => { const a = alongInfo(pts, [s.lng, s.lat]); return a.off < 1500; }); }
    if (list.length) {
      info = L(`Official live prices · Régie de l'énergie du Québec${q.at ? ' · updated ' + ago(q.at) : ''}`, `Prix officiels en direct · Régie de l'énergie du Québec${q.at ? ' · mis à jour ' + ago(q.at) : ''}`) + (q.stale ? L(' (saved copy)', ' (copie enregistrée)') : '');
      return { items: list.map(s => ({ ...s, kind: 'gas' })), info };
    }
  }
  // outside Québec (or the price feed is unreachable): stations from OpenStreetMap, without prices
  const j = await ovp(`[out:json][timeout:25];nwr[amenity=fuel]${aroundClause(pts ? 1200 : 7000, pts)};out center tags 150;`, { words: ['fuel'], center: origin, r: 7000 });
  const items = (j.elements || []).map(e => { const p = elPos(e); if (!p) return null; const t = e.tags || {};
    return { id: 'o' + e.id, kind: 'gas', name: t.name || t.brand || L('Gas station', 'Station-service'), brand: t.brand || '', addr: [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), lng: p[0], lat: p[1], prices: {}, tags: t, src: 'osm' }; }).filter(Boolean);
  info = q ? L('No price data here (official prices cover Québec). Stations from OpenStreetMap.', 'Pas de prix ici (les prix officiels couvrent le Québec). Stations d\'OpenStreetMap.')
    : L('Live prices unavailable right now. Stations from OpenStreetMap.', 'Prix en direct indisponibles pour le moment. Stations d\'OpenStreetMap.');
  return { items, info };
}

// a store chain by name (Costco, Walmart, Maxi…) within 30 km, or along the route
const brandQ = (pts, key) => { const b = T.brand.replace(/[^\p{L}\p{N} '&.-]/gu, ''), a = aroundClause(pts ? 2000 : 30000, pts);
  return `nwr[${key}][~"^(name|brand)$"~"${b}",i]${a};`; };
const BRANDS = {
  grocery: ['Maxi', 'IGA', 'Metro', 'Super C', 'Provigo', 'Costco', 'Walmart', 'Adonis'],
  shop: ['Costco', 'Walmart', 'Canadian Tire', 'Dollarama', 'Home Depot', 'Rona', 'Best Buy', 'Winners', 'Jean Coutu']
};
// filters under each tab: [value, English, French, test(tags)]
const SUBS = {
  grocery: [['all', 'All', 'Tout'], ['super', 'Supermarkets', 'Supermarchés', t => /supermarket|wholesale/.test(t.shop)], ['conv', 'Convenience', 'Dépanneurs', t => t.shop === 'convenience'], ['fresh', 'Bakery · butcher', 'Boulangerie · boucherie', t => /bakery|butcher|greengrocer|deli|seafood|cheese/.test(t.shop)], ['open', 'Open now', 'Ouvert', t => openNow(t.opening_hours) === true]],
  shop: [['all', 'All', 'Tout'], ['big', 'Big stores', 'Grandes surfaces', t => /department_store|wholesale|mall|variety_store/.test(t.shop)], ['hw', 'Hardware · auto', 'Quincaillerie · auto', t => /doityourself|hardware|car_parts|garden_centre/.test(t.shop)], ['elec', 'Electronics', 'Électronique', t => t.shop === 'electronics'], ['open', 'Open now', 'Ouvert', t => openNow(t.opening_hours) === true]],
  emerg: [['all', 'All', 'Tout'], ['er', 'Hospitals', 'Hôpitaux', t => t.amenity === 'hospital'], ['ph', 'Pharmacies', 'Pharmacies', t => t.amenity === 'pharmacy' || /pharmacy/.test(t.healthcare || '') || t.shop === 'chemist'], ['cl', 'Clinics', 'Cliniques', t => /clinic|doctors/.test(t.amenity || '') || /clinic|urgent_care/.test(t.healthcare || '')], ['pf', 'Police · fire', 'Police · pompiers', t => /police|fire_station/.test(t.amenity || '')]]
};
const TYPE = { supermarket: ['Supermarket', 'Supermarché'], wholesale: ['Warehouse club', 'Entrepôt'], convenience: ['Convenience store', 'Dépanneur'], bakery: ['Bakery', 'Boulangerie'], butcher: ['Butcher', 'Boucherie'], greengrocer: ['Fruits & vegetables', 'Fruiterie'], deli: ['Deli', 'Épicerie fine'], health_food: ['Health food', 'Produits naturels'], alcohol: ['Liquor store', 'SAQ / alcool'], seafood: ['Fish market', 'Poissonnerie'], cheese: ['Cheese shop', 'Fromagerie'],
  department_store: ['Department store', 'Grand magasin'], doityourself: ['Hardware & home', 'Quincaillerie'], hardware: ['Hardware', 'Quincaillerie'], mall: ['Shopping centre', 'Centre commercial'], variety_store: ['Dollar store', 'Magasin à rabais'], electronics: ['Electronics', 'Électronique'], car_parts: ['Auto parts', 'Pièces auto'], furniture: ['Furniture', 'Meubles'], sports: ['Sports', 'Sports'], clothes: ['Clothing', 'Vêtements'], pet: ['Pet store', 'Animalerie'], garden_centre: ['Garden centre', 'Jardinerie'], houseware: ['Housewares', 'Articles maison'], chemist: ['Pharmacy', 'Pharmacie'],
  hospital: ['Hospital', 'Hôpital'], clinic: ['Clinic', 'Clinique'], doctors: ['Doctors', 'Médecins'], pharmacy: ['Pharmacy', 'Pharmacie'], police: ['Police', 'Police'], fire_station: ['Fire station', 'Caserne de pompiers'], urgent_care: ['Urgent care', 'Soins urgents'] };
const typeOf = t => TYPE[t.shop] || TYPE[t.amenity] || TYPE[t.healthcare];
const OSMQ = {
  food: (pts, o) => `nwr[amenity~"^(restaurant|fast_food|cafe|food_court|ice_cream)$"]${aroundClause(pts ? 400 : 1500, pts)};`,
  park: (pts, o) => { const a = aroundClause(pts ? 300 : 900, pts);
    return `nwr[amenity=parking][access!~"^(private|no)$"]${a};way["parking:both"~"^(lane|street_side|on_kerb|half_on_kerb)$"]${a};way["parking:left"~"^(lane|street_side|on_kerb|half_on_kerb)$"]${a};way["parking:right"~"^(lane|street_side|on_kerb|half_on_kerb)$"]${a};way["parking:lane:both"~"^(parallel|diagonal|perpendicular)$"]${a};nwr[amenity=motorcycle_parking]${a};`; },
  rest: (pts, o) => `nwr[highway~"^(rest_area|services)$"]${aroundClause(pts ? 1500 : 40000, pts)};nwr[amenity=toilets][access!~"^(private|no|customers)$"]${aroundClause(pts ? 400 : 2500, pts)};`,
  grocery: (pts, o) => T.brand ? brandQ(pts, 'shop') : `nwr[shop~"^(supermarket|greengrocer|butcher|bakery|convenience|deli|health_food|wholesale|alcohol|seafood|cheese)$"]${aroundClause(pts ? 600 : 2500, pts)};`,
  shop: (pts, o) => T.brand ? brandQ(pts, 'shop') : `nwr[shop~"^(department_store|wholesale|doityourself|hardware|mall|variety_store|electronics|car_parts|furniture|sports|clothes|pet|garden_centre|houseware)$"][name]${aroundClause(pts ? 800 : 6000, pts)};`,
  emerg: (pts, o) => { const c = pts ? null : here();
    return `nwr[amenity=hospital]${pts ? aroundClause(3000, pts) : `(around:25000,${c[1].toFixed(5)},${c[0].toFixed(5)})`};nwr[amenity~"^(clinic|doctors|pharmacy|police|fire_station)$"]${aroundClause(pts ? 800 : 5000, pts)};nwr[healthcare~"^(pharmacy|clinic|urgent_care)$"]${aroundClause(pts ? 800 : 5000, pts)};nwr[shop=chemist]${aroundClause(pts ? 800 : 5000, pts)};`; },
  ev: (pts, o) => `nwr[amenity=charging_station][access!~"^(private|no)$"]${aroundClause(pts ? 1500 : 6000, pts)};`
};
async function searchOsm(cat, pts, origin) {
  // "parking" on a route = parking at the destination: that is where you need it
  const p = cat === 'park' && T.ctx === 'dest' ? null : pts;
  let q = OSMQ[cat](p, origin);
  if (cat === 'park' && T.ctx === 'dest') q = q.replace(/\(around:(\d+),[^)]+\)/g, (_, r) => `(around:${r},${origin[1].toFixed(5)},${origin[0].toFixed(5)})`);
  const FB = { food: [['restaurant', 'fast food', 'cafe'], 1500], park: [['parking'], 900], rest: [['rest area', 'toilets'], 8000], ev: [['charging station'], 6000], grocery: [T.brand ? [T.brand] : ['supermarket', 'convenience'], T.brand ? 30000 : 2500], shop: [T.brand ? [T.brand] : ['department store', 'hardware'], T.brand ? 30000 : 6000], emerg: [['hospital', 'pharmacy', 'clinic'], 8000] }[cat];
  const j = await ovp(`[out:json][timeout:25];(${q});out center tags 250;`, FB && { words: FB[0], center: origin, r: FB[1] });
  if (j.fallback) T.info = L('Map server busy: showing results from OpenStreetMap search.', 'Serveur de carte occupé : résultats de la recherche OpenStreetMap.');
  const seen = new Set();
  return (j.elements || []).map(e => { const pp = elPos(e); if (!pp) return null; const t = e.tags || {};
    const it = { id: e.type[0] + e.id, kind: cat, lng: pp[0], lat: pp[1], tags: t, name: t.name || '' };
    if (cat === 'park') {
      const street = !t.amenity; it.street = street;
      it.name = t.name || (street ? L('Street parking', 'Stationnement sur rue') + (t.name || t['addr:street'] ? '' : '') : t.parking === 'multi-storey' ? L('Parking garage', 'Stationnement étagé') : t.parking === 'underground' ? L('Underground parking', 'Stationnement souterrain') : t.amenity === 'motorcycle_parking' ? L('Motorcycle parking', 'Stationnement moto') : L('Parking lot', 'Stationnement'));
      if (street && e.tags?.name) it.name = L('Street parking · ', 'Sur rue · ') + e.tags.name;
      it.free = t.fee === 'no' || /^no$/.test(t['parking:both:fee'] || t['parking:fee'] || '');
      it.paid = t.fee === 'yes' || !!t['parking:both:fee']?.match(/yes/);
    }
    if (cat === 'rest') it.name = t.name || (t.highway === 'rest_area' ? L('Rest area', 'Halte routière') : t.highway === 'services' ? L('Service area', 'Aire de service') : L('Public toilets', 'Toilettes publiques'));
    if (cat === 'food') it.name = t.name || ({ fast_food: L('Fast food', 'Restauration rapide'), cafe: L('Café', 'Café'), ice_cream: L('Ice cream', 'Crème glacée') }[t.amenity] || L('Restaurant', 'Restaurant'));
    if (cat === 'ev') it.name = t.name || t.operator || t.network || L('Charging station', 'Borne de recharge');
    if (/grocery|shop|emerg/.test(cat)) { const ty = typeOf(t); it.name = t.name || t.brand || (ty ? L(ty[0], ty[1]) : ''); if (!it.name) return null; }
    const key = it.name + Math.round(pp[0] * 2000) + Math.round(pp[1] * 2000); if (seen.has(key)) return null; seen.add(key);
    return it; }).filter(Boolean);
}

/* ---------------- ranking ---------------- */
const price = it => it.prices?.[T.fuel]?.v ?? null;
// what a station really costs: pump price + the extra driving to reach it, spread over the fill (¢/L)
function dealCents(it) {
  const p = price(it); if (p == null) return null;
  const extraKm = T.ctx === 'route' && it.off != null ? 2 * it.off / 1000 * 1.3 : 2 * (it.dist || 0) / 1000 * 1.3;
  const litresBurned = extraKm * T.cons / 100;
  return p + litresBurned * p / Math.max(10, T.fill);
}
function sortItems() {
  const I = T.items;
  if (T.cat === 'gas') {
    const key = T.sort === 'price' ? it => price(it) ?? 1e9 : T.sort === 'deal' ? it => dealCents(it) ?? 1e9 : it => (T.ctx === 'route' ? it.along : it.dist) ?? 1e9;
    I.sort((a, b) => key(a) - key(b) || a.dist - b.dist);
    const ps = I.map(price).filter(v => v != null);
    T.min = ps.length ? Math.min(...ps) : null; T.avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null; T.max = ps.length ? Math.max(...ps) : null;
  } else if (T.ctx === 'route') I.sort((a, b) => a.along - b.along || a.off - b.off);
  else I.sort((a, b) => a.dist - b.dist);
}
function visible() {
  let I = T.items;
  if (T.cat === 'food' && T.foodKind !== 'all') I = I.filter(it => T.foodKind === 'open' ? openNow(it.tags?.opening_hours) === true : T.foodKind === 'drive' ? it.tags?.drive_through === 'yes' : T.foodKind === 'fast' ? /fast_food|food_court/.test(it.tags?.amenity) : T.foodKind === 'cafe' ? /cafe|ice_cream/.test(it.tags?.amenity) : it.tags?.amenity === 'restaurant');
  if (T.cat === 'park' && T.freeOnly) I = I.filter(it => it.free);
  if (T.cat === 'ev' && EV()?.cfg.free && EV().state() === 'on') I = I.filter(it => !it.ev || EV().live(it)?.s === 'free');
  const sub = SUBS[T.cat]?.find(x => x[0] === T.sub);
  if (sub?.[3]) I = I.filter(it => sub[3](it.tags || {}));
  return I.slice(0, 60);
}

/* ---------------- map layer: glossy pills with the price / name ---------------- */
const SRC = 'gpsnear';
const evPill = it => { const v = EV().live(it), kw = evKw(it), a = v?.s === 'free' ? '✓ ' : v?.s === 'busy' ? '✕ ' : ''; return a + (kw >= 20 ? kw + ' kW' : evFast(it) ? L('Fast', 'Rapide') : L('EV', 'VÉ')); /* the map font has no lightning */ };
const fc = () => ({ type: 'FeatureCollection', features: (T.open ? visible() : []).map((it, i) => {
  const pr = price(it), cheap = T.cat === 'gas' && pr != null && T.min != null && pr <= T.min + 0.05;
  const dear = T.cat === 'gas' && pr != null && T.max != null && T.max - T.min > 3 && pr >= T.max - (T.max - T.min) * 0.2;
  const label = T.cat === 'gas' ? (pr != null ? gpsDec(pr.toFixed(1)) + '¢' : (it.brand || '⛽').slice(0, 14)) : T.cat === 'park' ? (it.free ? 'P · ' + L('Free', 'Gratuit') : it.paid ? 'P · $' : 'P') : it.ev ? evPill(it) : (it.name || '').slice(0, 18);
  const ev = it.ev && (EV().live(it)?.s || (it.down ? 'down' : ''));
  const col = ev === 'free' ? 'green' : ev === 'busy' || ev === 'down' ? 'red' : it.ev ? 'evx' : it.hot ? 'hot' : cheap ? 'green' : dear ? 'red' : T.cat;
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [it.lng, it.lat] }, properties: { id: it.id, t: label, img: 'np-' + col, c: COLORS[col] || '#0a5cff', r: it.id === T.sel ? -1 : i } };
}) });
const COLORS = { gas: '#0a5cff', food: '#ff6a00', grocery: '#2e9d3a', shop: '#c2185b', emerg: '#e11d2e', park: '#3b5bdb', rest: '#0f9d8a', ev: '#12a150', evx: '#0e7c86', driver: '#f5b301', hot: '#f5b301', green: '#00a05a', red: '#d93025' };
function pill(color) {
  const s = 2, w = 48, h = 48, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const rr = (x, y, ww, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + ww, y, x + ww, y + hh, r); g.arcTo(x + ww, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + ww, y, r); g.closePath(); };
  g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 5; g.shadowOffsetY = 2;
  rr(4, 4, w - 8, h - 10, 14); g.fillStyle = '#fff'; g.fill(); g.shadowColor = 'transparent';
  rr(7, 7, w - 14, h - 16, 11); const gr = g.createLinearGradient(0, 7, 0, h - 9); gr.addColorStop(0, shade(color, 30)); gr.addColorStop(1, shade(color, -18)); g.fillStyle = gr; g.fill();
  rr(9, 8, w - 18, (h - 16) / 2.4, 8); g.fillStyle = 'rgba(255,255,255,.22)'; g.fill(); // gloss
  return { img: g.getImageData(0, 0, w, h), opt: { pixelRatio: s, stretchX: [[18, 30]], stretchY: [[18, 26]], content: [12, 10, 36, 34] } };
}
function shade(hex, p) { const n = parseInt(hex.slice(1), 16); const f = v => Math.max(0, Math.min(255, Math.round(v + (p / 100) * (p > 0 ? 255 - v : v)))); return '#' + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map(v => v.toString(16).padStart(2, '0')).join(''); }
function ensureLayers() {
  if (!map.getStyle?.()) return;
  try {
    for (const k of Object.keys(COLORS)) if (!map.hasImage('np-' + k)) { const p = pill(COLORS[k]); map.addImage('np-' + k, p.img, p.opt); }
    if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: fc() });
    if (!map.getLayer('near-dot')) map.addLayer({ id: 'near-dot', type: 'circle', source: SRC, paint: { 'circle-radius': 6, 'circle-color': ['get', 'c'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5, 'circle-pitch-alignment': 'map' } });
    if (!map.getLayer('near-pill')) map.addLayer({ id: 'near-pill', type: 'symbol', source: SRC, layout: {
      'text-field': ['get', 't'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-anchor': 'bottom', 'text-offset': [0, -0.9],
      'icon-image': ['get', 'img'], 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 8, 3, 8], 'icon-anchor': 'bottom', 'icon-offset': [0, -4],
      'symbol-sort-key': ['get', 'r'], 'text-allow-overlap': false, 'icon-allow-overlap': false, 'text-optional': false }, paint: { 'text-color': '#ffffff' } });
  } catch (e) { /* style still loading */ }
}
function draw() { ensureLayers(); map.getSource(SRC)?.setData(fc()); }
map.on('style.load', () => setTimeout(draw, 400));
for (const id of ['near-pill', 'near-dot']) {
  map.on('click', id, e => { const fid = e.features?.[0]?.properties?.id; if (fid) select(fid, true); });
  map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer'); map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
}

/* ---------------- panel ---------------- */
const panel = document.createElement('section'); panel.id = 'nearPanel'; panel.className = 'card'; panel.hidden = true; panel.setAttribute('aria-label', L('Nearby', 'À proximité'));
panel.innerHTML = `<div class="npHead"><b id="npTitle"></b><button id="npRefresh" class="npIcon" aria-label="${L('Refresh', 'Actualiser')}" title="${L('Refresh', 'Actualiser')}">&#8635;</button><button id="npClose" class="npIcon" aria-label="${L('Close', 'Fermer')}">&times;</button></div>
<div id="npStop" class="npCar" hidden></div><div id="npChips" role="tablist"></div><div id="npCtx" class="seg"></div><div id="npOpts"></div><p id="npInfo" class="muted small"></p><ul id="npList"></ul><div id="npDriver" hidden></div><div id="npPk" hidden></div>`;
document.body.appendChild(panel);
const fab = document.createElement('button'); fab.id = 'btnNear'; fab.className = 'fab'; fab.title = L('Nearby', 'À proximité'); fab.setAttribute('aria-label', L('Nearby: gas, electric charging, food, parking, driver tools', 'À proximité : essence, recharge électrique, restos, stationnement, outils du chauffeur'));
fab.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 3h8a1 1 0 0 1 1 1v7h1a2 2 0 0 1 2 2v3a1 1 0 0 0 2 0V8.4l-2.3-2.3 1.4-1.4 2.6 2.6c.2.2.3.5.3.7v8a3 3 0 0 1-6 0v-3h-1v6h1v2H3v-2h1V4a1 1 0 0 1 1-1Zm1 2v5h6V5H6Z"/></svg>';
$('tools').insertBefore(fab, $('btnLocate'));
fab.addEventListener('click', () => (T.open && !panel.classList.contains('pk') ? close() : open(T.cat === 'park' ? store.get('nearCat', 'gas') : undefined)));
$('npClose').addEventListener('click', close);
$('npRefresh').addEventListener('click', () => { if (T.cat === 'gas') loadRegie(true).then(search); else if (T.cat === 'driver') hotspots(true); else if (panel.classList.contains('pk')) window.gpsParking.look(); else search(); });

function open(cat, ctx) {
  T.open = true; panel.hidden = false; fab.classList.add('active'); document.body.classList.add('nearOn');
  $('layerMenu').hidden = true;
  if (cat) T.cat = cat;
  T.ctx = S.route && (S.nav || cat === 'ev') ? 'route' : 'here';
  if (T.cat === 'ev' && T.ctx === 'route' && (routeAhead()?.at(-1).cum || 0) < 10000) T.ctx = 'here'; // a short trip: the stations around are what helps
  if (T.cat === 'park' && S.route && !S.nav) T.ctx = 'dest';
  setCat(T.cat, ctx);
}
function close() { if (S.free) window.gpsFollow(true); else if (!S.nav) try { map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); } catch {} T.open = false; panel.hidden = true; fab.classList.remove('active'); $('btnPark')?.classList.remove('active'); window.gpsParking?.hide(); document.body.classList.remove('nearOn'); T.gen++; draw(); }
window.gpsNearby = { open, close, pad, unfollow, carMark, meter: setMeter, icons: ensureLayers, // for the parking helper (parking.js)
  lots: async o => { const c = T.ctx, i = T.info; T.ctx = 'dest'; try { return await searchOsm('park', null, o); } catch { return []; } finally { T.ctx = c; T.info = i; } } };

function setCat(k, ctx) {
  const pk = k === 'park' && ctx !== 'wait' && !!window.gpsParking; // the parking helper has its own page; ctx = where it looks
  panel.classList.toggle('pk', pk); $('npPk').hidden = !pk; $('btnPark')?.classList.toggle('active', pk); fab.classList.toggle('active', !pk);
  if (!pk) window.gpsParking?.hide();
  if (k !== T.cat) { T.sub = 'all'; T.brand = ''; }
  T.cat = k; if (!pk) store.set('nearCat', k);
  $('npTitle').textContent = pk ? L('Parking helper', 'Aide au stationnement') : k === 'driver' ? L('Driver mode', 'Mode chauffeur') : L('Nearby', 'À proximité');
  $('npChips').innerHTML = CATS.map(c => `<button role="tab" data-c="${c.k}" aria-selected="${c.k === k}" style="--cc:${c.color}"><span>${c.ic}</span>${L(c.en, c.fr)}</button>`).join('');
  for (const b of $('npChips').children) b.addEventListener('click', () => setCat(b.dataset.c));
  $('npChips').querySelector('[aria-selected=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  if (pk) { T.gen++; T.busy = false; T.items = []; T.sel = null; draw(); for (const i of ['npDriver', 'npList', 'npOpts', 'npInfo', 'npCtx']) $(i).hidden = true; renderStop(); window.gpsParking.show($('npPk'), ctx); return; }
  const drv = k === 'driver';
  $('npDriver').hidden = !drv; $('npList').hidden = drv; $('npOpts').hidden = drv;
  renderCtx(); renderOpts();
  $('npInfo').hidden = drv;
  if (drv) { T.gen++; T.busy = false; T.items = []; draw(); renderDriver(); hotspots(); }
  else search();
}
function renderStop() { // the stop of the trip under way, and the way to take it off
  const v = S.nav && S.route?.stop, el = $('npStop'); el.hidden = !v; if (!v) return;
  el.innerHTML = `<div class="npRow"><div class="npMain"><small>${L('Next stop', 'Prochain arrêt')}</small><b>${esc(v.name || '')}</b></div><button class="chip">${L('Remove', 'Retirer')}</button></div>`;
  el.querySelector('button').addEventListener('click', () => { el.hidden = true; window.gpsDropStop?.(); toast(L('Stop removed', 'Arrêt retiré')); });
}
function renderCtx() {
  renderStop();
  const has = !!S.route, opts = [['here', L('Around me', 'Autour de moi')]];
  if (has && T.cat !== 'driver') { if (T.cat !== 'park') opts.push(['route', L('On my route', 'Sur mon trajet')]); if (/park|ev/.test(T.cat)) opts.push(['dest', L('At destination', 'À destination')]); }
  if (T.ctx !== 'here' && !opts.some(o => o[0] === T.ctx)) T.ctx = 'here';
  $('npCtx').hidden = opts.length < 2;
  $('npCtx').innerHTML = opts.map(([v, t]) => `<button data-v="${v}" aria-pressed="${T.ctx === v}">${t}</button>`).join('');
  for (const b of $('npCtx').children) b.addEventListener('click', () => { T.ctx = b.dataset.v; renderCtx(); if (T.cat === 'ev') renderOpts(); search(); });
}
function seg(id, list, cur, on) { return `<div class="seg" id="${id}">${list.map(([v, t]) => `<button data-v="${v}" aria-pressed="${cur === v}">${t}</button>`).join('')}</div>`; }
function bindSeg(id, fn) { const el = $(id); if (el) for (const b of el.children) b.addEventListener('click', () => { for (const x of el.children) x.setAttribute('aria-pressed', String(x === b)); fn(b.dataset.v); }); }
function renderOpts() {
  const o = $('npOpts');
  if (T.cat === 'gas') {
    o.innerHTML = seg('npFuel', Object.entries(FUELS).filter(([k]) => k !== 'bio').map(([k, v]) => [k, L(v[0], v[1])]), T.fuel) +
      seg('npSort', [['deal', L('Best deal', 'Meilleur choix')], ['price', L('Cheapest', 'Moins cher')], ['near', L('Closest', 'Plus proche')]], T.sort);
    bindSeg('npFuel', v => { T.fuel = v; store.set('nearFuel', v); sortItems(); render(); draw(); });
    bindSeg('npSort', v => { T.sort = v; store.set('nearSort', v); sortItems(); render(); draw(); });
  } else if (T.cat === 'food') {
    o.innerHTML = seg('npFood', [['all', L('All', 'Tout')], ['open', L('Open now', 'Ouvert')], ['fast', L('Fast', 'Rapide')], ['drive', L('Drive-thru', 'Service auto')], ['cafe', L('Café', 'Café')]], T.foodKind);
    bindSeg('npFood', v => { T.foodKind = v; render(); draw(); });
  } else if (T.cat === 'park') {
    const car = store.get('parkedCar', null), meter = store.get('parkMeter', null);
    o.innerHTML = `<div class="npPark">${car ? `<div class="npCar"><b>🚗 ${L('Your car', 'Votre auto')}</b> <span class="muted">${L('parked', 'stationnée')} ${new Date(car.t).toLocaleTimeString(L([], 'fr-CA'), { hour: '2-digit', minute: '2-digit' })}${S.pos ? ' · ' + fmtD(hav(here(), [car.lng, car.lat])) : ''}</span>
      <div class="btnrow"><button class="primary" id="npWalk">${L('Walk back to it', 'Y retourner à pied')}</button><button class="ghost" id="npForget">${L('Forget', 'Oublier')}</button></div></div>`
      : `<button class="wide" id="npParked">📍 ${L('I parked here (remember my car)', 'Je suis stationné ici (retenir mon auto)')}</button>`}
      <div class="npMeter"><span class="muted small">${meter ? L('Meter reminder at ', 'Rappel parcomètre à ') + new Date(meter.end).toLocaleTimeString(L([], 'fr-CA'), { hour: '2-digit', minute: '2-digit' }) : L('Meter reminder:', 'Rappel parcomètre :')}</span>
      ${[30, 60, 120, 180].map(m => `<button class="chip" data-m="${m}">${m < 60 ? m + ' min' : m / 60 + ' h'}</button>`).join('')}${meter ? `<button class="chip" data-m="0">✕</button>` : ''}</div>
      <label class="row"><input type="checkbox" id="npFree" ${T.freeOnly ? 'checked' : ''}> ${L('Free parking only', 'Stationnement gratuit seulement')}</label></div>`;
    $('npParked')?.addEventListener('click', () => { const p = S.pos; if (!p) { toast(L('Turn on location first (target button).', 'Activez d\'abord la localisation (bouton cible).')); return; } store.set('parkedCar', { lng: p.lng, lat: p.lat, t: Date.now() }); carMark(); renderOpts(); toast(L('Car position saved. Find it here later.', 'Position de l\'auto enregistrée.')); });
    $('npForget')?.addEventListener('click', () => { store.set('parkedCar', null); carMark(); renderOpts(); });
    $('npWalk')?.addEventListener('click', () => { const c = store.get('parkedCar', null); if (!c) return; document.querySelector('#modeSeg [data-mode=foot]')?.click(); close(); window.gpsRouteTo?.({ name: L('Your car', 'Votre auto'), lng: c.lng, lat: c.lat }); });
    for (const b of o.querySelectorAll('.chip[data-m]')) b.addEventListener('click', () => setMeter(+b.dataset.m));
    $('npFree').addEventListener('change', e => { T.freeOnly = e.target.checked; render(); draw(); });
  } else if (SUBS[T.cat]) {
    const em = T.cat === 'emerg';
    o.innerHTML = (em ? `<a class="sos" href="tel:911">📞 ${L('Call 911', 'Appeler le 911')}</a><a class="sos info" href="tel:811">${L('Info-Santé 811 (nurse, 24/7)', 'Info-Santé 811 (infirmière, 24/7)')}</a>` : '') +
      (BRANDS[T.cat] ? `<div class="npBrands">${BRANDS[T.cat].map(b => `<button class="chip ${T.brand === b ? 'on' : ''}" data-b="${esc(b)}">${esc(b)}</button>`).join('')}</div>` : '') +
      `<div class="npSubs">${SUBS[T.cat].map(([v, en, f]) => `<button class="chip ${T.sub === v ? 'on' : ''}" data-v="${v}">${L(en, f)}</button>`).join('')}</div>`;
    for (const b of o.querySelectorAll('[data-b]')) b.addEventListener('click', () => { T.brand = T.brand === b.dataset.b ? '' : b.dataset.b; T.sub = 'all'; renderOpts(); search(); });
    for (const b of o.querySelectorAll('.npSubs [data-v]')) b.addEventListener('click', () => { T.sub = b.dataset.v; renderOpts(); render(); draw(); frame(); });
  } else if (T.cat === 'ev' && EV()) {
    const E = EV(), c = E.cfg; c.fast = T.evFast ?? T.ctx === 'route'; // on a trip, slow plugs are of little use unless asked for
    o.innerHTML = `<div class="npSubs">${E.state() === 'nokey' ? '' : `<button class="chip ${c.free ? 'on' : ''}" data-e="free">${L('Available now', 'Disponible')}</button>`}<button class="chip ${c.fast ? 'on' : ''}" data-e="fast">${L('Fast only', 'Rapide seulement')}</button>${Object.entries(E.PLUG).filter(([k]) => !/[tw]/.test(k)).map(([k, t]) => `<button class="chip ${c.plug === k ? 'on' : ''}" data-p="${k}">${esc(t)}</button>`).join('')}</div>`;
    for (const b of o.querySelectorAll('[data-p]')) b.addEventListener('click', () => { E.setPlug(c.plug === b.dataset.p ? 'any' : b.dataset.p); renderOpts(); search(); });
    o.querySelector('[data-e=fast]').addEventListener('click', () => { c.fast = !c.fast; T.evFast = c.fast; renderOpts(); search(); });
    o.querySelector('[data-e=free]')?.addEventListener('click', () => { c.free = !c.free; renderOpts(); search(); });
  } else o.innerHTML = '';
}

function detailLine(it) {
  const t = it.tags || {}, bits = [];
  if (it.kind === 'food') {
    const op = openNow(t.opening_hours); if (op === true) bits.push(`<em class="ok">${L('Open now', 'Ouvert')}</em>`); else if (op === false) bits.push(`<em class="no">${L('Closed', 'Fermé')}</em>`);
    if (t.cuisine) bits.push(esc(t.cuisine.split(';').slice(0, 2).map(x => gpsKind(x.trim())).join(', ')));
    if (t.drive_through === 'yes') bits.push(L('Drive-thru', 'Service à l\'auto'));
    if (t.amenity === 'fast_food') bits.push(L('Fast food', 'Rapide')); else if (t.amenity === 'cafe') bits.push(L('Café', 'Café'));
  } else if (it.kind === 'park') {
    if (it.free) bits.push(`<em class="ok">${L('Free', 'Gratuit')}</em>`); else if (it.paid) bits.push(`<em>${L('Paid', 'Payant')}</em>`);
    if (it.street) bits.push(L('On the street', 'Sur rue'));
    if (t.capacity) bits.push(`${esc(t.capacity)} ${L('spaces', 'places')}`);
    if (t.maxstay) bits.push(L('Max ', 'Max ') + esc(t.maxstay));
    if (t.access === 'customers') bits.push(L('Customers only', 'Clients seulement'));
    if (t.covered === 'yes' || /multi-storey|underground/.test(t.parking || '')) bits.push(L('Covered', 'Couvert'));
    if (t.opening_hours) { const op = openNow(t.opening_hours); if (op === false) bits.push(`<em class="no">${L('Closed now', 'Fermé')}</em>`); }
  } else if (it.kind === 'rest') {
    if (t.toilets === 'yes' || t.amenity === 'toilets') bits.push(L('Toilets', 'Toilettes'));
    if (t.fuel === 'yes') bits.push(L('Fuel', 'Essence')); if (t.food === 'yes' || t.restaurant === 'yes') bits.push(L('Food', 'Restos'));
    if (t.picnic_table === 'yes' || t.picnic === 'yes') bits.push(L('Picnic', 'Pique-nique'));
    if (t.opening_hours) { const op = openNow(t.opening_hours); if (op != null) bits.push(op ? `<em class="ok">${L('Open', 'Ouvert')}</em>` : `<em class="no">${L('Closed', 'Fermé')}</em>`); }
  } else if (it.ev) { return evLine(it);
  } else if (it.kind === 'ev') {
    const plugs = Object.keys(t).filter(k => /^socket:[^:]+$/.test(k) && t[k] !== 'no').map(k => k.slice(7).replace(/_/g, ' ').replace('type2 combo', 'CCS').replace('chademo', 'CHAdeMO').replace('type2', 'Type 2').replace('tesla supercharger', 'Tesla'));
    if (plugs.length) bits.push(esc(plugs.join(' · ')));
    if (t.capacity) bits.push(`${esc(t.capacity)} ${L('spots', 'places')}`);
    if (t.fee === 'no') bits.push(`<em class="ok">${L('Free', 'Gratuit')}</em>`);
    if (t.network || t.operator) bits.push(esc(t.network || t.operator));
  } else if (/grocery|shop|emerg/.test(it.kind)) {
    const ty = typeOf(t);
    if (t.emergency === 'yes' && t.amenity === 'hospital') bits.push(`<em class="no">${L('Emergency room', 'Urgence')}</em>`);
    if (ty && ty[0] !== it.name) bits.push(L(ty[0], ty[1]));
    if (t.brand && t.brand !== it.name) bits.push(esc(t.brand));
    if (/^24\/7$/.test(t.opening_hours || '')) bits.push(`<em class="ok">${L('Open 24/7', 'Ouvert 24 h')}</em>`);
    else { const op = openNow(t.opening_hours); if (op === true) bits.push(`<em class="ok">${L('Open now', 'Ouvert')}</em>`); else if (op === false) bits.push(`<em class="no">${L('Closed', 'Fermé')}</em>`); }
    if (t.dispensing === 'yes') bits.push(L('Prescriptions', 'Ordonnances'));
    const a = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '); if (a) bits.push(esc(a));
  } else if (it.kind === 'gas') {
    if (it.brand && it.brand !== it.name) bits.push(esc(it.brand));
    if (it.addr) bits.push(esc(it.addr));
  }
  return bits.join(' · ');
}
function where(it) {
  if (T.ctx === 'route' && it.along != null && it.off > it.along) return `${fmtD(it.off)} ${L('off route', 'du trajet')}`;
  if (T.ctx === 'route' && it.along != null) return `${fmtD(it.along)} ${L('ahead', 'devant')}${it.off > 150 ? ` · ${fmtD(it.off)} ${L('off route', 'du trajet')}` : ''}`;
  return fmtD(it.dist) + (T.ctx === 'dest' ? L(' from destination', ' de la destination') : '');
}
function render() {
  $('npInfo').innerHTML = T.cat === 'driver' ? '' : (T.busy ? `<span class="spin"></span> ` : '') + esc(T.info) + (T.cat === 'ev' && !T.busy ? evInfo() : '') + (T.cat === 'gas' && T.min != null && T.avg - T.min > 0.4 ? ` <b class="save">${L('Cheapest saves', 'Le moins cher économise')} ${money((T.avg - T.min) * T.fill / 100)} ${L('on', 'sur')} ${T.fill} L ${L('vs. average', 'vs la moyenne')}</b>` : '');
  if (T.cat === 'driver') return;
  const I = visible();
  $('npList').innerHTML = I.map((it, i) => {
    const pr = price(it), others = it.prices ? Object.entries(it.prices).filter(([k, v]) => k !== T.fuel && v.v != null).map(([k, v]) => `${esc(FUELS[k] ? L(FUELS[k][0], FUELS[k][1]) : v.label)} ${gpsDec(v.v.toFixed(1))}`).join(' · ') : '';
    const cheap = pr != null && T.min != null && pr <= T.min + 0.05;
    const deal = T.cat === 'gas' && T.sort === 'deal' && i === 0 && pr != null;
    return `<li data-id="${it.id}" class="${it.id === T.sel ? 'sel' : ''}"><div class="npRow"><span class="npBadge" style="--cc:${COLORS[cheap ? 'green' : it.ev && /busy|down/.test(EV().live(it)?.s || (it.down ? 'down' : '')) ? 'red' : it.ev && EV().live(it)?.s !== 'free' ? 'evx' : T.cat]}">${CAT[T.cat].ic}</span>
      <div class="npMain"><b>${esc(it.name)}${deal ? ` <i class="tag">${L('Best deal', 'Meilleur choix')}</i>` : cheap ? ` <i class="tag green">${L('Cheapest', 'Moins cher')}</i>` : ''}</b>
      <small>${detailLine(it)}</small><small class="muted">${where(it)}${others ? ' · ' + others : ''}</small></div>
      ${T.cat === 'gas' ? `<div class="npPrice ${cheap ? 'green' : ''}">${pr != null ? `${gpsDec(pr.toFixed(1))}<small>¢/L</small>` : '<small>–</small>'}</div>` : ''}</div>
      ${it.id === T.sel ? actions(it) : ''}</li>`;
  }).join('');
  for (const li of $('npList').children) li.addEventListener('click', e => { if (e.target.closest('button')) return; select(li.dataset.id, false); });
  bindActions();
}
function actions(it) {
  const t = it.tags || {}, nav = S.nav && S.route?.dest;
  return `<div class="btnrow npAct">${nav ? `<button class="primary" data-a="stop">${L('Add as a stop', 'Ajouter un arrêt')}</button>` : `<button class="primary" data-a="go">${L('Go', 'Y aller')}</button>`}
    ${t.phone || t['contact:phone'] ? `<a class="ghost btnlike" href="tel:${esc((t.phone || t['contact:phone']).split(';')[0].replace(/\s/g, ''))}">${L('Call', 'Appeler')}</a>` : ''}
    ${it.ev && EV().price(it)?.url ? `<a class="ghost btnlike" target="_blank" rel="noopener" href="${esc(EV().price(it).url)}">${L('Price list', 'Tarifs')}</a>` : ''}
    ${/^https?:\/\//i.test(t.website || t['contact:website'] || '') ? `<a class="ghost btnlike" target="_blank" rel="noopener" href="${esc(t.website || t['contact:website'])}">${L('Website', 'Site web')}</a>` : ''}</div>`;
}
function bindActions() {
  for (const b of $('npList').querySelectorAll('[data-a]')) b.addEventListener('click', () => {
    const it = T.items.find(x => x.id === T.sel); if (!it) return;
    if (it.ev) EV().aim(it);
    if (b.dataset.a === 'go') { close(); window.gpsRouteTo?.({ name: it.name, addr: it.addr || '', lng: it.lng, lat: it.lat }); }
    if (b.dataset.a === 'stop') addStop(it);
  });
}
function select(id, fromMap) {
  T.sel = T.sel === id && !fromMap ? null : id;
  if (T.cat === 'driver') { renderDriver(); return; }
  render(); draw();
  const it = T.items.find(x => x.id === id); if (!it) return;
  if (it.ev && T.sel === id && EV().state() === 'on') { T.asking = id; EV().one(it, true).then(() => { it.asked = true; if (T.asking === id) T.asking = null; if (T.cat === 'ev' && T.open) { render(); draw(); } }); render(); }
  if (!S.nav) { unfollow(); map.easeTo({ center: [it.lng, it.lat], zoom: Math.max(map.getZoom(), 15.5), padding: pad(), duration: 800 }); }
  if (fromMap) $('npList').querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
// stop on the way: me → stop → same destination (FOSSGIS OSRM), keeps guiding
async function addStop(it) {
  const d = S.route?.dest, p = S.pos; if (!d || !p) return;
  try {
    let j = window.gpsTruck?.rig() ? await gpsTruck.plan(p, d, { stop: it, quick: true }) : await fetch(`${ROUTER}${p.lng},${p.lat};${it.lng},${it.lat};${d.lng},${d.lat}?overview=full&geometries=geojson&steps=true`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()).catch(() => null);
    if (j?.code === 'Ok') { if (!j.rig) window.gpsTraffic?.openRoad(j.routes[0]); } else j = await window.gpsPlaces.planAvoid(p, d, it); // the second server
    window.gpsMarkStop?.(j.routes[0], { lng: it.lng, lat: it.lat, name: it.name }); S.backup = null; window.gpsTraffic?.show(null); // kept when the route is made again (app.js)
    window.gpsUseRoute?.(j.routes[0], true); close();
    const extra = Math.max(0, Math.round((j.routes[0].duration - (S.route?.duration || 0)) / 60));
    toast(`${L('Stop added', 'Arrêt ajouté')}: ${it.name}`); say(L(`Stop added: ${it.name}`, `Arrêt ajouté : ${it.name}`));
  } catch { toast(L('Could not add the stop. Try again.', 'Impossible d\'ajouter l\'arrêt.')); }
}

/* ---------------- parked car + meter reminder ---------------- */
let carMk = null;
function carMark() {
  const c = store.get('parkedCar', null);
  if (!c) { carMk?.remove(); carMk = null; return; }
  if (!carMk) { const el = document.createElement('div'); el.className = 'carPin'; el.innerHTML = '<span>🚗</span>'; el.title = L('Your car', 'Votre auto');
    el.addEventListener('click', () => open('park')); carMk = new maplibregl.Marker({ element: el, anchor: 'bottom' }); }
  carMk.setLngLat([c.lng, c.lat]).addTo(map);
}
let meterT = null;
function setMeter(min) {
  clearTimeout(meterT);
  if (!min) { store.set('parkMeter', null); renderOpts(); return; }
  store.set('parkMeter', { end: Date.now() + min * 60e3 }); armMeter(); renderOpts();
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {}
  toast(L('Reminder set: 10 minutes before the end.', 'Rappel réglé : 10 minutes avant la fin.'));
}
function armMeter() {
  const m = store.get('parkMeter', null); if (!m) return;
  const at = m.end - 10 * 60e3 - Date.now();
  clearTimeout(meterT);
  meterT = setTimeout(() => {
    const msg = L('Parking: 10 minutes left before you must move the car.', 'Stationnement : il reste 10 minutes avant de déplacer l’auto.');
    toast(msg, 9000); window.gpsSay?.(msg);
    try { if (Notification.permission === 'granted') new Notification('Kelali OS', { body: msg, icon: 'icons/icon-192.png' }); } catch {}
    store.set('parkMeter', null);
  }, Math.max(1000, at));
}

/* ---------------- driver mode (ride, taxi, delivery) ---------------- */
const DRV = store.get('drvShift', null) || null; let shift = DRV;
let hot = { list: [], at: 0, center: null };
const HOTD = {
  airport: ['Airport', 'Aéroport', '✈️'], station: ['Train / bus station', 'Gare / terminus', '🚉'], night: ['Nightlife area', 'Secteur bars', '🍸'],
  venue: ['Venue / events', 'Salle / événements', '🎟️'], hospital: ['Hospital', 'Hôpital', '🏥'], uni: ['University / college', 'Université / cégep', '🎓'],
  hotel: ['Hotel', 'Hôtel', '🏨'], mall: ['Shopping centre', 'Centre commercial', '🛍️'], stand: ['Taxi stand', 'Poste de taxi', '🚕']
};
const HOT = new Proxy(HOTD, { get: (o, k) => o[k] && [L(o[k][0], o[k][1]), o[k][2]] });
// how busy each kind of place usually is for pickups at this hour (typical patterns, not live data)
function busy(kind, d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60, w = d.getDay(), wk = w >= 1 && w <= 5, wkend = w === 0 || w === 6;
  const in_ = (a, b) => a <= b ? h >= a && h < b : h >= a || h < b;
  const nightOf = h < 6 ? (w + 6) % 7 : w;
  switch (kind) {
    case 'airport': return in_(5, 9) || in_(15, 23.5) ? 0.9 : in_(9, 15) ? 0.6 : 0.2;
    case 'station': return wk && (in_(6.5, 9.5) || in_(15.5, 19)) ? 0.85 : in_(9.5, 22) ? 0.45 : 0.15;
    case 'night': return (nightOf === 5 || nightOf === 6) && in_(22, 3.5) ? 1 : nightOf === 4 && in_(22, 2.5) ? 0.7 : in_(21, 2) ? 0.4 : 0.08;
    case 'venue': return in_(21.5, 23.8) ? (nightOf >= 4 ? 0.95 : 0.7) : in_(17.5, 19.5) ? 0.55 : 0.12;
    case 'hospital': return in_(6.5, 8) || in_(14.5, 16) || in_(22.5, 23.8) ? 0.7 : in_(8, 20) ? 0.45 : 0.25;
    case 'uni': return wk && (in_(7.5, 9.5) || in_(15.5, 18.5)) ? 0.75 : wk && in_(9.5, 15.5) ? 0.4 : 0.1;
    case 'hotel': return in_(5, 10) ? 0.8 : in_(16, 21) ? 0.5 : 0.25;
    case 'mall': return in_(11, 21) ? (wkend ? 0.7 : 0.5) : 0.05;
    case 'stand': return 0.5;
  }
  return 0.3;
}
async function hotspots(force) {
  const c = here();
  if (!force && hot.list.length && hot.center && hav(c, hot.center) < 2500 && Date.now() - hot.at < 30 * 60e3) { renderDriver(); return; }
  $('npHot') && ($('npHot').innerHTML = `<li class="muted"><span class="spin"></span> ${L('Finding hotspots…', 'Recherche des points chauds…')}</li>`);
  const R = 9000, a = `(around:${R},${c[1].toFixed(5)},${c[0].toFixed(5)})`;
  try {
    const j = await ovp(`[out:json][timeout:30];(nwr[aeroway=aerodrome][iata](around:40000,${c[1].toFixed(5)},${c[0].toFixed(5)});nwr[railway=station][name]${a};nwr[amenity=bus_station][name]${a};nwr[amenity=hospital][name]${a};nwr[amenity~"^(university|college)$"][name]${a};nwr[amenity~"^(bar|pub|nightclub)$"]${a};nwr[leisure=stadium][name]${a};nwr[amenity~"^(theatre|events_venue|conference_centre|casino|arts_centre)$"][name]${a};nwr[tourism=hotel][name]${a};nwr[shop=mall][name]${a};nwr[amenity=taxi]${a};);out center tags 900;`);
    const list = [], cells = new Map();
    for (const e of j.elements || []) {
      const p = elPos(e); if (!p) continue; const t = e.tags || {};
      let k = null;
      if (t.aeroway === 'aerodrome') k = 'airport';
      else if (t.railway === 'station' || t.amenity === 'bus_station') k = 'station';
      else if (/^(bar|pub|nightclub)$/.test(t.amenity)) { const key = Math.round(p[0] / 0.005) + ':' + Math.round(p[1] / 0.004); const cl = cells.get(key) || { n: 0, x: 0, y: 0, names: [] }; cl.n++; cl.x += p[0]; cl.y += p[1]; if (t.name && cl.names.length < 3) cl.names.push(t.name); cells.set(key, cl); continue; }
      else if (t.leisure === 'stadium' || /theatre|events_venue|conference_centre|casino|arts_centre/.test(t.amenity)) k = 'venue';
      else if (t.amenity === 'hospital') k = 'hospital';
      else if (/university|college/.test(t.amenity)) k = 'uni';
      else if (t.tourism === 'hotel') k = 'hotel';
      else if (t.shop === 'mall') k = 'mall';
      else if (t.amenity === 'taxi') k = 'stand';
      if (!k) continue;
      if (k === 'station' && /subway|light_rail|tram/.test(t.station || '') && !t['railway:ref']) continue; // metro stops: too many, low value
      list.push({ id: e.type[0] + e.id, kind: 'driver', hk: k, name: t.name || HOT[k][0], lng: p[0], lat: p[1], tags: t, hot: true });
    }
    for (const [key, cl] of cells) if (cl.n >= 3) list.push({ id: 'n' + key, kind: 'driver', hk: 'night', name: L(`Nightlife · ${cl.n} bars`, `Bars · ${cl.n} établissements`), sub: cl.names.join(', '), lng: cl.x / cl.n, lat: cl.y / cl.n, hot: true, n: cl.n });
    hot = { list, at: Date.now(), center: c };
    renderDriver(); frame(T.items.filter(h => h.dist < 6000).sort((a, b) => a.dist - b.dist).slice(0, 6)); return;
  } catch { hot = { list: [], at: 0, center: null }; $('npHot') && ($('npHot').innerHTML = `<li class="muted">${L('Map server busy. Tap ↻ to retry.', 'Serveur occupé. Touchez ↻.')}</li>`); return; }
  renderDriver();
}
function rankedHot() {
  const c = here(), now = new Date();
  for (const h of hot.list) { h.dist = hav(c, [h.lng, h.lat]); h.busy = Math.min(1, busy(h.hk, now) * (h.hk === 'night' ? Math.min(1.2, 0.7 + h.n / 20) : h.hk === 'hotel' ? 0.8 : 1)); h.rank = h.busy / (1 + h.dist / 5000); }
  // keep variety: at most 4 of a kind
  const per = {}, out = [];
  for (const h of hot.list.slice().sort((a, b) => b.rank - a.rank)) { per[h.hk] = (per[h.hk] || 0) + 1; if (per[h.hk] <= 4) out.push(h); if (out.length >= 14) break; }
  return out;
}
function shiftStats(s = shift) {
  if (!s) return null;
  const end = s.end || Date.now(), hours = (end - s.start) / 3600e3;
  const earn = s.trips.reduce((a, t) => a + (+t.fare || 0) + (+t.tip || 0), 0);
  const fuelPrice = cheapestLocal() ?? store.get('drvFuelPrice', 1.6);
  const fuel = s.km * T.cons / 100 * fuelPrice, net = earn - fuel;
  return { hours, earn, fuel, net, perH: hours > 0.05 ? net / hours : 0, perKm: s.km > 0.5 ? earn / s.km : 0, fuelPrice };
}
function cheapestLocal() {
  if (!regie) return null; const c = here(); let m = null;
  for (const s of regie.list) { const v = s.prices.reg?.v; if (v && hav(c, [s.lng, s.lat]) < 8000 && (m == null || v < m)) m = v; }
  return m != null ? m / 100 : null;
}
const hm = h => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
function renderDriver() {
  const el = $('npDriver'); if (!el || T.cat !== 'driver') return;
  const st = shiftStats(), trip = shift?.tripOn;
  el.innerHTML = `
  <div class="drvCard ${shift ? 'on' : ''}">
    ${shift ? `<div class="drvTop"><span class="live"></span><b>${L('On shift', 'En service')}</b><span class="muted">${L('since', 'depuis')} ${new Date(shift.start).toLocaleTimeString(L([], 'fr-CA'), { hour: '2-digit', minute: '2-digit' })}</span></div>
    <div class="drvGrid">
      <div><small>${L('Time', 'Temps')}</small><b>${hm(st.hours)}</b></div>
      <div><small>${L('Trips', 'Courses')}</small><b>${shift.trips.length}</b></div>
      <div><small>km</small><b>${gpsDec(shift.km.toFixed(1))}</b></div>
      <div><small>${L('Earned', 'Gagné')}</small><b>${money(st.earn)}</b></div>
      <div><small>${L('Fuel (est.)', 'Essence (est.)')}</small><b>−${money(st.fuel)}</b></div>
      <div class="hl"><small>${L('Net / hour', 'Net / heure')}</small><b>${money(st.perH)}</b></div>
    </div>
    ${trip ? `<div class="drvTrip"><b>${L('Trip in progress', 'Course en cours')}</b> · ${Math.round((Date.now() - trip.t0) / 60e3)} min · ${gpsDec((shift.km - trip.km0).toFixed(1))} km
      <div class="drvEnd"><label>${L('Fare', 'Tarif')} $<input id="drvFare" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00"></label><label>${L('Tip', 'Pourboire')} $<input id="drvTip" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00"></label></div>
      ${seg('drvType', [['ride', L('Ride', 'Course')], ['taxi', 'Taxi'], ['delivery', L('Delivery', 'Livraison')], ['other', L('Other', 'Autre')]], store.get('drvType', 'ride'))}
      <button class="wide" id="drvTripEnd">${L('End trip and save', 'Terminer et enregistrer')}</button></div>`
      : `<button class="wide" id="drvTripStart">▶ ${L('Start a trip (passenger / order on board)', 'Début de course (client / commande à bord)')}</button>`}
    <button class="wide ghost" id="drvShiftEnd">${L('End shift', 'Fin du quart')}</button>`
    : `<p class="muted">${L('For ride, taxi and delivery drivers. Start a shift: Kelali OS counts your time and kilometres, you add each trip\'s fare and tip, and it shows what you really make per hour after fuel.', 'Pour chauffeurs de covoiturage, taxi et livraison. Démarrez un quart : Kelali OS compte le temps et les km, vous ajoutez le tarif et le pourboire de chaque course, et il montre votre vrai gain par heure après l\'essence.')}</p>
    <button class="wide" id="drvShiftStart">▶ ${L('Start my shift', 'Commencer mon quart')}</button>`}
  </div>
  <h4>${L('Hotspots near you now', 'Points chauds près de vous')}<small class="muted"> · ${L('typical demand for this hour', 'demande habituelle à cette heure')}</small></h4>
  <ul id="npHot">${rankedHot().map(h => `<li data-id="${h.id}" class="${h.id === T.sel ? 'sel' : ''}"><div class="npRow"><span class="npBadge" style="--cc:#f5b301">${HOT[h.hk][1]}</span>
    <div class="npMain"><b>${esc(h.name)}</b><small>${HOT[h.hk][0]}${h.sub ? ' · ' + esc(h.sub) : ''}</small><small class="muted">${fmtD(h.dist)}</small></div>
    <div class="heat" title="${Math.round(h.busy * 100)}%">${[0.25, 0.5, 0.75, 0.95].map(v => `<i class="${h.busy >= v ? 'on' : ''}"></i>`).join('')}<small>${h.busy >= 0.75 ? L('Busy', 'Achalandé') : h.busy >= 0.45 ? L('Medium', 'Moyen') : L('Quiet', 'Calme')}</small></div></div>
    ${h.id === T.sel ? `<div class="btnrow npAct"><button class="primary" data-h="go">${L('Go', 'Y aller')}</button><button class="ghost" data-h="wait">${L('Waiting spots', 'Où attendre')}</button></div>` : ''}</li>`).join('') || `<li class="muted">${hot.at ? L('No hotspots found within 9 km.', 'Aucun point chaud dans 9 km.') : ''}</li>`}</ul>
  <details class="drvMore"><summary>${L('Settings and log', 'Réglages et registre')}</summary>
    <label class="field"><span>${L('Fuel use (L/100 km)', 'Consommation (L/100 km)')}</span><input id="drvCons" type="number" step="0.1" min="2" max="30" value="${T.cons}"></label>
    <label class="field"><span>${L('Fuel price if no live price ($/L)', 'Prix essence sans prix en direct ($/L)')}</span><input id="drvPrice" type="number" step="0.01" min="0.5" max="4" value="${store.get('drvFuelPrice', 1.6)}"></label>
    ${shiftHistoryHtml()}
    <button class="wide ghost" id="drvCsv">${L('Download my log (CSV, for taxes)', 'Télécharger mon registre (CSV, impôts)')}</button>
  </details>`;
  const on = (id, f) => $(id)?.addEventListener('click', f);
  on('drvShiftStart', () => { shift = { start: Date.now(), km: 0, trips: [], tripOn: null }; save(); say(L('Shift started. Drive safe.', 'Quart commencé. Bonne route.')); renderDriver(); chip(); });
  on('drvShiftEnd', () => { if (shift.tripOn && !confirmEnd()) return; shift.end = Date.now(); const hist = store.get('drvHist', []); hist.unshift(shift); store.set('drvHist', hist.slice(0, 200)); const s = shiftStats(shift);
    toast(`${L('Shift saved', 'Quart enregistré')}: ${money(s.earn)} · ${shift.km.toFixed(0)} km · ${money(s.perH)}/h`, 7000); shift = null; save(); renderDriver(); chip(); });
  on('drvTripStart', () => { shift.tripOn = { t0: Date.now(), km0: shift.km }; save(); renderDriver(); chip(); });
  on('drvTripEnd', () => { const tr = shift.tripOn; shift.trips.push({ t0: tr.t0, t1: Date.now(), km: +(shift.km - tr.km0).toFixed(2), fare: +($('drvFare').value || 0), tip: +($('drvTip').value || 0), type: store.get('drvType', 'ride') }); shift.tripOn = null; save(); renderDriver(); chip(); });
  bindSeg('drvType', v => store.set('drvType', v));
  $('drvCons')?.addEventListener('change', e => { T.cons = +e.target.value || 8.5; store.set('drvCons', T.cons); renderDriver(); });
  $('drvPrice')?.addEventListener('change', e => { store.set('drvFuelPrice', +e.target.value || 1.6); renderDriver(); });
  on('drvCsv', csv);
  for (const li of el.querySelectorAll('#npHot li[data-id]')) li.addEventListener('click', e => { if (e.target.closest('button')) return; T.sel = T.sel === li.dataset.id ? null : li.dataset.id; renderDriver(); drawHot();
    const h = hot.list.find(x => x.id === li.dataset.id); if (h && !S.nav) { unfollow(); map.easeTo({ center: [h.lng, h.lat], zoom: Math.max(map.getZoom(), 14.5), padding: pad(), duration: 800 }); } });
  for (const b of el.querySelectorAll('[data-h]')) b.addEventListener('click', () => { const h = hot.list.find(x => x.id === T.sel); if (!h) return;
    if (b.dataset.h === 'go') { close(); window.gpsRouteTo?.({ name: h.name, lng: h.lng, lat: h.lat }); }
    else waitingSpots(h); });
  drawHot();
}
const confirmEnd = () => { if (shift?.tripOn) { toast(L('End the trip in progress first.', 'Terminez d\'abord la course en cours.')); return false; } return true; };
function drawHot() { if (T.cat !== 'driver') return; T.items = rankedHot(); draw(); }
// legal places to wait near a hotspot: taxi stands and parking within ~600 m
async function waitingSpots(h) {
  T.cat = 'park'; setCat('park', 'wait');
  const gen = ++T.gen; T.busy = true; T.info = L(`Waiting spots near ${h.name}…`, `Où attendre près de ${h.name}…`); render();
  try {
    const a = `(around:700,${h.lat.toFixed(5)},${h.lng.toFixed(5)})`;
    const j = await ovp(`[out:json][timeout:25];(nwr[amenity=taxi]${a};nwr[amenity=parking][access!~"^(private|no)$"]${a};way["parking:both"~"^(lane|street_side)$"]${a};);out center tags 120;`);
    if (gen !== T.gen) return;
    T.items = (j.elements || []).map(e => { const p = elPos(e); if (!p) return null; const t = e.tags || {};
      return { id: e.type[0] + e.id, kind: 'park', lng: p[0], lat: p[1], tags: t, free: t.fee === 'no', paid: t.fee === 'yes', street: !t.amenity,
        name: t.amenity === 'taxi' ? '🚕 ' + (t.name || L('Taxi stand', 'Poste de taxi')) : t.name || (!t.amenity ? L('Street parking', 'Stationnement sur rue') : L('Parking lot', 'Stationnement')), dist: hav([h.lng, h.lat], p) }; }).filter(Boolean)
      .sort((a, b) => (b.tags.amenity === 'taxi') - (a.tags.amenity === 'taxi') || a.dist - b.dist);
    T.ctx = 'here'; T.info = L(`Places to wait near ${h.name} (distance from it)`, `Où attendre près de ${h.name} (distance de celui-ci)`);
  } catch { T.items = []; T.info = L('Map server busy. Try again.', 'Serveur occupé. Réessayez.'); }
  T.busy = false; render(); draw(); frame();
}
function shiftHistoryHtml() {
  const hist = store.get('drvHist', []).slice(0, 5); if (!hist.length) return '';
  return `<ul class="drvHist">${hist.map(s => { const st = shiftStats(s); return `<li><b>${new Date(s.start).toLocaleDateString(L([], 'fr-CA'), { weekday: 'short', month: 'short', day: 'numeric' })}</b> ${hm(st.hours)} · ${s.trips.length} ${L('trips', 'courses')} · ${s.km.toFixed(0)} km · ${money(st.earn)} · <b>${money(st.perH)}/h</b></li>`; }).join('')}</ul>`;
}
function csv() {
  const rows = [['shift_start', 'trip_start', 'trip_end', 'minutes', 'km', 'type', 'fare', 'tip', 'shift_km_total']];
  const all = [...(shift ? [shift] : []), ...store.get('drvHist', [])];
  const iso = t => new Date(t).toISOString().replace('T', ' ').slice(0, 16);
  for (const s of all) { if (!s.trips.length) rows.push([iso(s.start), '', '', '', '', 'no trips', '', '', s.km.toFixed(1)]);
    for (const t of s.trips) rows.push([iso(s.start), iso(t.t0), iso(t.t1), Math.round((t.t1 - t.t0) / 60e3), t.km, t.type, t.fare, t.tip, s.km.toFixed(1)]); }
  const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `gps-os-driver-log-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
}
function save() { store.set('drvShift', shift); }

// km from GPS while on shift (ignores jumps and poor fixes)
let lastFix = null;
setInterval(() => {
  const p = S.pos; if (!shift || !p) { lastFix = null; return; }
  if (p.acc > 40) return;
  const cur = [p.lng, p.lat];
  if (lastFix) { const d = hav(lastFix, cur); if (d < 6) return; if (d < 3000) shift.km += d / 1000; }
  lastFix = cur; save();
}, 3000);

// the little shift chip on the map: time · trips · earnings, tap to open Driver
const chipEl = document.createElement('button'); chipEl.id = 'shiftChip'; chipEl.hidden = true; document.body.appendChild(chipEl);
chipEl.addEventListener('click', () => open('driver'));
function chip() {
  if (!shift) { chipEl.hidden = true; return; }
  const st = shiftStats(); chipEl.hidden = false;
  chipEl.innerHTML = `<span class="live ${shift.tripOn ? 'trip' : ''}"></span>${shift.tripOn ? L('Trip', 'Course') + ' · ' + Math.round((Date.now() - shift.tripOn.t0) / 60e3) + ' min' : hm(st.hours)} · ${money(st.earn)}`;
}
setInterval(() => { chip(); if (T.open && T.cat === 'driver' && !document.activeElement?.closest?.('#npDriver input, #npDriver details')) renderDriver(); }, 30000);

/* keep the list fresh: gas prices every 10 min while open; "on my route" when the car has moved on */
let lastAuto = Date.now();
setInterval(() => {
  if (!T.open || T.busy || T.cat === 'driver') return;
  if ((T.cat === 'gas' && Date.now() - regieAt > 10 * 60e3) || (T.ctx === 'route' && Date.now() - lastAuto > 120e3)) { lastAuto = Date.now(); search(); }
}, 30000);

/* screen turned / app resumed: make sure the map is re-measured to the full screen (Android sometimes misses it) */
const refit = () => { for (const t of [60, 300, 900]) setTimeout(() => { try { map.resize(); } catch {} }, t); };
addEventListener('orientationchange', refit); screen.orientation?.addEventListener?.('change', refit);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refit(); });
window.visualViewport?.addEventListener('resize', refit);
setInterval(() => { const c = map.getContainer(), cv = map.getCanvas();
  if (Math.abs(c.clientWidth - cv.clientWidth) > 2 || Math.abs(c.clientHeight - cv.clientHeight) > 2) try { map.resize(); } catch {} }, 2000);

carMark(); armMeter(); chip();
if (store.get('nearCat', 'gas') === 'driver' && shift) T.cat = 'driver';
})();
