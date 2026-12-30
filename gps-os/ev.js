/* GPS OS · electric car charging stations (used by the "EV charge" tab of tools.js)
   - Where they are: world/ev-ca.pack and ev-us.pack, every public station of Canada and the United States with plugs, speed,
     price and hours (official government list + Open Charge Map, built by factory/gps-ev/build.mjs). Works with no signal.
     A newer list, made every week by GitHub on the branch "ev-stations", replaces them by itself. Elsewhere: OpenStreetMap.
   - Which are available right now: TomTom, only on a device that holds a key (see traffic.js; nobody is asked for one). The free plan gives about
     2,500 questions a month, so only the closest stations are asked, answers are kept 3 minutes, and a counter stops before the end.
   Rule: what is not known is shown as not known. Never call a station available without a fresh answer. */
(() => {
const S = window.gpsS; if (!S) return;
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const L = (en, fr) => window.gpsL(en, fr);
const kx = lat => Math.cos(lat * Math.PI / 180) * 111320, KY = 110540;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx((a[1] + b[1]) / 2), (b[1] - a[1]) * KY);
const PLUG = { j: 'J1772', c: 'CCS', n: 'NACS (Tesla)', m: 'CHAdeMO', t: 'NACS (Tesla)', w: '' }; // w = ordinary outlet
const cfg = { plug: store.get('evPlug', 'any'), fast: null, free: false };
const mine = p => cfg.plug === 'any' || p.k === cfg.plug || (cfg.plug === 'n' && p.k === 't'); // t = slow Tesla wall charger, same plug
const isFast = p => 'cnm'.includes(p.k);

/* ---------------- the list on the device ---------------- */
const RAW = 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/ev-stations/', packs = {};
async function read(buf) {
  const j = JSON.parse(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
  if (j.v !== 1 || !(j.x?.length > 1000)) throw new Error('bad list');
  let y = 0; for (let i = 0; i < j.y.length; i++) { y += j.y[i]; j.y[i] = y; } // latitudes, small to large
  return j;
}
function load(cc) { return packs[cc] ??= (async () => {
  const file = `ev-${cc}.pack`; let best = null;
  try { const r = await (await caches.open('gpsos-ev')).match(RAW + file); if (r) best = await read(await r.arrayBuffer()); } catch {}
  if (!best || Date.now() - Date.parse(best.made) > 30 * 864e5) try { const r = await fetch('world/' + file); if (r.ok) { const b = await read(await r.arrayBuffer()); if (!best || b.made > best.made) best = b; } } catch {}
  if (!best) packs[cc] = null; // tried again next time
  else setTimeout(() => refresh(cc, best.made), 4000);
  return best;
})(); }
async function refresh(cc, made) { // once a week, quietly; the new list is used the next time the app opens
  if (!navigator.onLine || Date.now() - Date.parse(made) < 8 * 864e5 || Date.now() - store.get('evAsk_' + cc, 0) < 864e5) return;
  store.set('evAsk_' + cc, Date.now());
  try {
    const r = await fetch(RAW + `ev-${cc}.pack`, { cache: 'no-store' }); if (!r.ok) return;
    const buf = await r.arrayBuffer(), j = await read(buf); if (j.made <= made) return;
    await (await caches.open('gpsos-ev')).put(RAW + `ev-${cc}.pack`, new Response(buf));
  } catch {}
}
// which lists a place needs (generous near the border; the wrong one costs a little time, never a wrong answer)
const inCA = ([x, y]) => x > -142 && x < -52 && y > 41.5;
const inUS = ([x, y]) => (x > -125 && x < -66 && y > 24 && y < (x < -94 ? 49.6 : x < -83 ? 49 : x < -71 ? 45.8 : 47.8)) || (x > -180 && x < -129 && y > 50) || (x > -161 && x < -154 && y > 18 && y < 23);

function item(P, i, cc) {
  const plugs = P.p[i].split(' ').map(s => { const [k, q, kw] = s.split(':'); return { k, q: +q, kw: +kw }; }).sort((a, b) => 'cnmtjw'.indexOf(a.k) - 'cnmtjw'.indexOf(b.k) || b.kw - a.kw);
  return { id: 'e' + cc + i, kind: 'ev', ev: true, lng: P.x[i] / 1e5, lat: P.y[i] / 1e5, name: P.n[i] || P.nets[P.o[i]] || L('Charging station', 'Borne de recharge'), addr: P.s[i], net: P.nets[P.o[i]], plugs, cost: P.c[i], hours: P.h[i], card: !!(P.f[i] & 1), down: !!(P.f[i] & 2), seen: P.t[i], tags: {} };
}
const fits = it => it.plugs.some(p => mine(p) && (!cfg.fast || isFast(p)));
const okRow = s => (cfg.plug === 'any' || s.startsWith(cfg.plug + ':') || s.includes(' ' + cfg.plug + ':') || (cfg.plug === 'n' && !cfg.fast && /(^| )t:/.test(s))) && (!cfg.fast || (cfg.plug === 'any' ? /(^| )[cnm]:/.test(s) : /[cnm]/.test(cfg.plug)));
function low(a, v) { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m] < v) l = m + 1; else h = m; } return l; }

// pts = the road ahead [{p, cum}] or null; null answer = this part of the world is not in the lists
async function find(pts, origin) {
  await loadPrices();
  const probe = pts ? pts.filter((_, i) => i % 40 === 0 || i === pts.length - 1).map(s => s.p) : [origin], want = [];
  if (probe.some(inCA)) want.push('ca'); if (probe.some(inUS)) want.push('us');
  const L2 = (await Promise.all(want.map(async cc => [cc, await load(cc)]))).filter(x => x[1]); if (!L2.length) return null;
  const out = []; let any = false;
  if (pts) {
    const near = Math.max(400, Math.min(2000, pts[pts.length - 1].cum * 0.15)); // how far from the road still counts as "on the route": little on a short trip
    // the road in squares of about 3 km, so that a long trip is not compared point by point with every station
    const G = 0.03, grid = new Map(), key = (x, y) => Math.floor(x / G) * 1e5 + Math.floor(y / G); let y0 = 90, y1 = -90;
    for (const s of pts) { const k = key(...s.p); (grid.get(k) || grid.set(k, []).get(k)).push(s); y0 = Math.min(y0, s.p[1]); y1 = Math.max(y1, s.p[1]); }
    for (const [cc, P] of L2) for (let i = low(P.y, (y0 - G) * 1e5), e = low(P.y, (y1 + G) * 1e5); i < e; i++) {
      if (!okRow(P.p[i])) continue; const p = [P.x[i] / 1e5, P.y[i] / 1e5]; let off = near, along = -1;
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const s of grid.get(key(p[0] + a * G, p[1] + b * G)) || []) { const d = dist(s.p, p); if (d < off) { off = d; along = s.cum; } }
      if (along >= 0) out.push(Object.assign(item(P, i, cc), { off, along }));
    }
    any = true;
  } else for (const r of [25000, 120000]) {
    out.length = 0; const dy = r / KY, dx = r / kx(origin[1]);
    for (const [cc, P] of L2) for (let i = low(P.y, (origin[1] - dy) * 1e5), e = low(P.y, (origin[1] + dy) * 1e5); i < e; i++) {
      const x = P.x[i] / 1e5; if (Math.abs(x - origin[0]) > dx) continue; any = true;
      if (okRow(P.p[i])) { const d = dist(origin, [x, P.y[i] / 1e5]); if (d < r) out.push([d, P, i, cc]); }
    }
    out.sort((a, b) => a[0] - b[0]); out.splice(60); if (out.length >= 5) break;
  }
  if (!any) return null;
  if (pts && out.length > 60) { // a long trip: the best ones of each part of the road, not the first 60 of the town where it starts
    const end = pts[pts.length - 1].cum || 1, parts = Array.from({ length: 20 }, () => []), best = it => Math.max(...it.plugs.map(p => isFast(p) ? p.kw || 50 : 5)) + Math.min(12, it.plugs.reduce((n, p) => n + p.q, 0)) * 5 - it.off / 20 - (it.down ? 100 : 0);
    for (const it of out) parts[Math.min(19, Math.floor(it.along / end * 20))].push([best(it), it]);
    for (const a of parts) a.sort((p, q) => q[0] - p[0]);
    const pick = []; for (let n = 0; pick.length < 60 && n < 60; n++) for (const a of parts) if (a[n] && pick.length < 60) pick.push(a[n][1]);
    out.length = 0; out.push(...pick);
  }
  const made = L2.map(x => x[1].made).sort()[0];
  return { made, items: pts ? out.sort((a, b) => a.along - b.along) : out.map(([, P, i, cc]) => item(P, i, cc)) };
}

/* ---------------- prices ---------------- */
// Official price lists of the networks that publish one (world/ev-prices.json, read by hand from their own pages, each with its
// address and year; a newer copy comes with the weekly list). Other stations: the price written in the station list, with its
// year when it is old. Nothing known: said so. TomTom's free plan gives no price.
let prices = null;
async function loadPrices() {
  if (prices) return; prices = { nets: {} };
  const get = async u => { const j = await (await fetch(u, { signal: AbortSignal.timeout(8000) })).json(); if (j.v === 1 && (!prices.asOf || j.asOf > prices.asOf)) prices = j; };
  try { await get('world/ev-prices.json'); } catch {}
  const old = store.get('evPrices', null); if (old?.v === 1 && old.asOf > (prices.asOf || '')) prices = old;
  if (navigator.onLine && Date.now() - store.get('evPriceAsk', 0) > 3 * 864e5) { store.set('evPriceAsk', Date.now()); get(RAW + 'ev-prices.json').then(() => store.set('evPrices', prices)).catch(() => {}); }
}
const num = v => { const t = v.toFixed(2); return window.gpsI18n?.lang?.startsWith('fr') ? t.replace('.', ',') : t; };
const span = q => { if (!q.lo) return L('Usually up to $', 'Habituellement jusqu’à ') + num(q.hi) + L('/', ' $/') + q.u; const f = L('en', 'fr') === 'fr', a = num(q.lo) + (q.hi ? L(' to ', ' à ') + (f ? '' : '$') + num(q.hi) : ''); return (f ? a + ' $' : '$' + a) + '/' + q.u; };
// { t: price, more: what else to know, url, free } for the plug and speed chosen, or null
function price(it) {
  const net = it.net || '';
  const N = Object.entries(prices?.nets || {}).find(([k]) => net.toLowerCase().startsWith(k.toLowerCase()))?.[1];
  const list = it.plugs.filter(mine), dc = list.some(isFast), now = new Date(), months = (now.getFullYear() - 2000) * 12 + now.getMonth();
  if (N) {
    const kw = Math.max(0, ...list.filter(isFast).map(p => p.kw), ...(dc ? Object.entries(live(it)?.by || {}).filter(([k]) => 'cnm'.includes(k)).map(([, b]) => b.kw) : []));
    const q = dc ? (kw && N.dc?.find(x => kw <= x.max)) || N.dcAny : !it.cost && N.l2;
    if (q) return { t: span(q) + (now.getFullYear() > N.year ? ` (${N.year})` : ''), more: [L(q.en || '', q.fr || ''), N.tax ? L('taxes included', 'taxes incluses') : N.tax === false ? L('plus tax', 'plus taxes') : ''].filter(Boolean).join(', '), url: N.url };
  }
  let c = it.cost || ''; if (/^[\d.,]*$/.test(c) || (c === 'Free' && dc && /tesla/i.test(net))) c = '';
  if (!c) return null;
  const y = it.seen && months - it.seen > 18 ? ` (${2000 + Math.floor(it.seen / 12)})` : '';
  return c === 'Free' ? { t: L('No charge', 'Gratuit') + y, free: !y } : { t: (it.brief = c.split(';')[0].slice(0, 40)) + y, more: c.length > it.brief.length ? c : '' };
}

/* ---------------- available right now (TomTom, only with a key on the device) ---------------- */
const TT = 'https://api.tomtom.com/search/2/', KEEP = 3 * 60e3, MONTH = 2300, AUTO = 1900;
const ids = new Map(), asked = new Map(), answers = new Map(); // station → TomTom's id, places already searched, id → { t, r }
let refused = ''; // the key that TomTom said no to
const key = () => window.gpsRoads?.tomtom === false ? '' : store.get('ttKey', '') || ''; // the switch: roadinfo.js
const used = () => { const m = new Date().toISOString().slice(0, 7), u = store.get('evUse', null); return u?.m === m ? u.n : 0; };
const spend = () => store.set('evUse', { m: new Date().toISOString().slice(0, 7), n: used() + 1 });
const state = () => !navigator.onLine ? 'offline' : !key() ? 'nokey' : refused === key() ? 'refused' : used() >= MONTH ? 'spent' : 'on';
async function ask(path) {
  if (state() !== 'on') throw new Error(state());
  const k = key(); spend();
  const r = await fetch(`${TT}${path}&key=${encodeURIComponent(k)}`, { signal: AbortSignal.timeout(9000) });
  if (r.status === 401 || r.status === 403) { refused = k; throw new Error('refused'); }
  if (!r.ok) throw new Error('TomTom ' + r.status);
  return r.json();
}
const KIND = t => /CCS|Combo/i.test(t) ? 'c' : /chademo/i.test(t) ? 'm' : /tesla|nacs|J3400/i.test(t) ? 'n' : /Type1|J1772/i.test(t) ? 'j' : /Type2/i.test(t) ? 'j' : 'w';
// TomTom's stations around a point, each tied to the closest one of our list (never two of ours to the same one)
async function look(c, radius, items, add) {
  const k = c.map(v => v.toFixed(3)).join() + ':' + Math.round(radius / 1000);
  if (!asked.has(k)) asked.set(k, ask(`nearbySearch/.json?lat=${c[1].toFixed(5)}&lon=${c[0].toFixed(5)}&radius=${Math.round(radius)}&limit=100&categorySet=7309`).then(j => j.results || []).catch(e => { asked.delete(k); throw e; }));
  const res = (await asked.get(k)).filter(r => r.position), pairs = [], tid = r => r.dataSources?.chargingAvailability?.id || '';
  for (const it of items) { if (ids.has(it.id)) continue; for (const r of res) { const d = dist([it.lng, it.lat], [r.position.lon, r.position.lat]); if (d < 120) pairs.push([d + (sameNet(it, r) ? 0 : 60), it, r]); } }
  const taken = new Set(ids.values()), got = new Set(); pairs.sort((a, b) => a[0] - b[0]);
  for (const [, it, r] of pairs) { const id = tid(r); if (!id || got.has(it) || taken.has(id)) continue; got.add(it); taken.add(id); ids.set(it.id, id); }
  if (!add) return [];
  // stations TomTom knows and our list does not
  return res.filter(r => tid(r) && !taken.has(tid(r)) && !items.some(it => dist([it.lng, it.lat], [r.position.lon, r.position.lat]) < 120)).map(r => {
    const n = {}; for (const x of r.chargingPark?.connectors || []) { const q = KIND(x.connectorType || '') + ':' + Math.round(x.ratedPowerKW || 0); n[q] = (n[q] || 0) + 1; }
    ids.set('t' + tid(r), tid(r));
    return { id: 't' + tid(r), kind: 'ev', ev: true, lng: r.position.lon, lat: r.position.lat, name: r.poi?.name || L('Charging station', 'Borne de recharge'), addr: r.address?.freeformAddress || '', net: r.poi?.brands?.[0]?.name || '', plugs: Object.keys(n).map(q => { const [k, kw] = q.split(':'); return { k, q: 0, kw: +kw }; }), cost: '', hours: '', tags: r.poi?.phone ? { phone: r.poi.phone } : {} };
  }).filter(it => it.plugs.length && fits(it));
}
const sameNet = (it, r) => { const w = (it.net || '').toLowerCase().split(' ')[0], s = ((r.poi?.name || '') + ' ' + (r.poi?.brands || []).map(b => b.name).join(' ')).toLowerCase(); return !!w && s.includes(w); };
async function status(it, fresh) {
  const id = ids.get(it.id); if (!id) return null;
  const a = answers.get(id); if (a && Date.now() - a.t < (fresh ? 30e3 : KEEP)) return a;
  const j = await ask(`chargingAvailability.json?chargingAvailability=${encodeURIComponent(id)}`);
  const v = { t: Date.now(), c: (j.connectors || []).map(x => ({ k: KIND(x.type || ''), total: x.total || 0, cur: x.availability?.current || {}, lv: x.availability?.perPowerLevel || [] })) };
  answers.set(id, v); return v;
}
// what it means for this driver: only the plug (and speed) chosen above the list counts
function live(it) {
  const a = answers.get(ids.get(it.id)); if (!a || Date.now() - a.t > 2 * KEEP) return null;
  const by = {};
  for (const x of a.c) {
    if (cfg.plug !== 'any' && x.k !== cfg.plug) continue; if (cfg.fast && !'cnm'.includes(x.k)) continue;
    const b = by[x.k] ??= { free: 0, busy: 0, down: 0, unk: 0, kw: 0 }, c = x.cur;
    b.kw = Math.max(b.kw, ...x.lv.map(l => Math.round(l.powerKW || 0)));
    b.free += c.available || 0; b.busy += (c.occupied || 0) + (c.reserved || 0); b.down += c.outOfService || 0; b.unk += c.unknown || 0;
  }
  const sum = f => Object.values(by).reduce((n, b) => n + b[f], 0), free = sum('free'), busy = sum('busy');
  return { t: a.t, by, s: free ? 'free' : sum('unk') || !(busy + sum('down')) ? 'unknown' : busy ? 'busy' : 'down' };
}
// asks about the first stations of the list; draw() after each answer. Gives back the stations our list did not have.
async function check(items, origin, route, draw, auto = 8) {
  if (state() !== 'on' || !items.length && route) return [];
  if (used() >= AUTO) auto = 3; // the month's free questions are almost gone: keep them for taps
  let extra = [];
  try {
    if (!route) { const r = Math.min(50000, Math.max(3000, ...items.slice(0, 15).map(it => dist(origin, [it.lng, it.lat]) + 300))); extra = await look(origin, r, items, true); }
    else for (const it of items.slice(0, Math.min(auto, 12))) if (!ids.has(it.id)) await look([it.lng, it.lat], 300, [it], false);
    const all = [...items, ...extra].filter(it => ids.has(it.id));
    if (!route) all.sort((a, b) => dist(origin, [a.lng, a.lat]) - dist(origin, [b.lng, b.lat]));
    const todo = all.slice(0, auto); let i = 0;
    await Promise.all([0, 1, 2].map(async () => { while (i < todo.length) { const it = todo[i++]; try { await status(it); draw(); } catch { if (state() !== 'on') return; } } }));
  } catch {}
  return extra;
}
async function one(it, fresh) { // the station that was tapped
  if (state() !== 'on') return null;
  try { if (!ids.has(it.id)) await look([it.lng, it.lat], 300, [it], false); return await status(it, fresh); } catch { return null; }
}

/* ---------------- on the way to a station: say it when it fills up ---------------- */
let goal = null;
const aim = it => { goal = it ? { ...it, s: live(it)?.s } : null; };
setInterval(async () => {
  if (!goal || !S.nav || !S.pos || document.hidden && !S.nav) return;
  const at = [goal.lng, goal.lat], d = S.route?.dest, st = S.route?.stop;
  if (![d, st].some(p => p && dist([p.lng, p.lat], at) < 80)) { goal = null; return; }
  const far = dist([S.pos.lng, S.pos.lat], at); if (far > 15000 || far < 250 || Date.now() - (goal.t || 0) < 4 * 60e3) return;
  goal.t = Date.now(); const g = goal; await one(g, true); const s = live(g)?.s; if (g !== goal || !s || s === g.s) return;
  const was = g.s; g.s = s; let m = '';
  if (s === 'busy') m = L(`${g.name}: every plug is in use right now`, `${g.name} : toutes les bornes sont occupées en ce moment`);
  else if (s === 'down') m = L(`${g.name}: the chargers are reported out of service`, `${g.name} : les bornes sont signalées hors service`);
  else if (s === 'free' && (was === 'busy' || was === 'down')) m = L(`${g.name}: a plug is available again`, `${g.name} : une borne est de nouveau disponible`);
  if (m) { window.gpsToast?.(m, 9000); if (S.voice) window.gpsSay?.(m); }
}, 30000);

window.gpsEV = { cfg, PLUG, mine, find, price, check, one, live, state, aim, isFast, setPlug(v) { cfg.plug = v; store.set('evPlug', v); },
  // typed in the search box: "charging station", "borne", "recharge", "supercharger"…
  match: q => /^(ev|e\.?v\.? ?ch|bornes?( |$)|recharge|charg(er|ing|eur)|electric (car|veh|ch)|superch|super ?chargeur|station.{0,6}(de )?(recharge|charg)|circuit.?[ée]l)/i.test(q) ? [{ name: L('⚡ Charging stations near you', '⚡ Bornes de recharge près de vous'), addr: L('Plugs, speed, and which are available now', 'Prises, vitesse, et lesquelles sont disponibles'), act: () => window.gpsNearby?.open('ev') }] : [] };
})();
