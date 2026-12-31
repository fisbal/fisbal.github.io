/* GPS OS · Parking helper (the round P button, and the "Parking" tab of tools.js)
   Answers: where can I leave the car, is it allowed for as long as I stay, until when, what does it cost, how far is the walk.
   - Montréal: world/park-mtl.pack, every parking sign of the city and every paid space with its price (factory/gps-parking/montreal.py).
   - Canada: world/park-ca.pack, lots, garages and marked street parking, plus hotels, airports and stations to look around (places.py).
   Both work with no signal; a newer copy made every week on the branch "parking" replaces them by itself. Elsewhere: OpenStreetMap, live.
   - A planned trip looks for parking at its end by itself and asks once if it is needed.
   Rules: nobody publishes which spaces are empty, so that is never claimed. What is not known is said to be not known. A piece of kerb
   whose signs were not understood is not shown at all. The sign on the street always wins, and the app says so. */
(() => {
const map = window.gpsMap, S = window.gpsS; if (!map || !S) return;
const $ = id => document.getElementById(id), L = (en, fr) => window.gpsL(en, fr), isFr = () => L('en', 'fr') === 'fr';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const KY = 111200, kx = lat => Math.cos(lat * Math.PI / 180) * 111320, dist = (a, b) => Math.hypot((b[0] - a[0]) * kx((a[1] + b[1]) / 2), (b[1] - a[1]) * KY);
const fmtD = m => m >= 1000 ? gpsDec((m / 1000).toFixed(1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const money = v => { const t = v.toFixed(2); return isFr() ? t.replace('.', ',') + ' $' : '$' + t; };
const walkMin = m => Math.max(1, Math.round(m * 1.25 / 78)); // streets are longer than a straight line; 4.7 km/h
const toast = (m, ms) => window.gpsToast?.(m, ms), MIN = 60e3, DAY = 864e5;

/* ---------------- the lists on the device ---------------- */
const RAW = 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/parking/', packs = {};
async function read(buf) {
  const j = JSON.parse(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
  if (j.v !== 1 || !(j.kerbs || j.lots)) throw new Error('bad list');
  for (const a of [j.lots?.y, j.hubs?.y]) if (a) { let y = 0; for (let i = 0; i < a.length; i++) a[i] = y += a[i]; }
  if (j.kerbs) { // squares of about 220 m, so that a look around one place reads only a few streets
    const g = j.grid = new Map(), put = (x, y, v) => { const k = Math.floor(x / 300) * 1e5 + Math.floor(y / 200); let l = g.get(k); if (!l) g.set(k, l = []); if (l[l.length - 1] !== v) l.push(v); };
    j.kerbs.forEach((k, i) => { let x = 0, y = 0; for (let q = 2; q < k.length; q += 2) { const X = x, Y = y; x += k[q]; y += k[q + 1]; const n = q === 2 ? 0 : Math.ceil(Math.hypot(k[q] / 150, k[q + 1] / 100)); for (let s = 0; s <= n; s++) put(n ? X + (x - X) * s / n : x, n ? Y + (y - Y) * s / n : y, i); } });
    j.paid.forEach((p, i) => put(p[1], p[2], -1 - i));
  }
  return j;
}
const load = name => packs[name] ??= (async () => {
  const file = `park-${name}.pack`; let best = null;
  try { const r = await (await caches.open('gpsos-park')).match(RAW + file); if (r) best = await read(await r.arrayBuffer()); } catch {}
  if (!best || Date.now() - Date.parse(best.made) > 21 * DAY) try { const r = await fetch('world/' + file); if (r.ok) { const b = await read(await r.arrayBuffer()); if (!best || b.made > best.made) best = b; } } catch {}
  if (!best) packs[name] = null; else setTimeout(() => refresh(name, best.made), 5000);
  return best;
})();
async function refresh(name, made) { // quietly, once a day at most while the list is a week old; used the next time the app opens
  if (!navigator.onLine || Date.now() - Date.parse(made) < 7 * DAY || Date.now() - store.get('parkAsk_' + name, 0) < DAY) return;
  store.set('parkAsk_' + name, Date.now());
  try { const r = await fetch(RAW + `park-${name}.pack`, { cache: 'no-store' }); if (!r.ok) return; const buf = await r.arrayBuffer(), j = await read(buf); if (j.made > made) await (await caches.open('gpsos-park')).put(RAW + `park-${name}.pack`, new Response(buf)); } catch {}
}
const inMtl = p => p[0] > -73.99 && p[0] < -73.46 && p[1] > 45.39 && p[1] < 45.71;
const inCa = p => p[0] > -142 && p[0] < -52 && p[1] > 41.6;
const low = (a, v) => { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m] < v) l = m + 1; else h = m; } return l; };

/* ---------------- what a rule says at a moment ----------------
   [kind, minutes, [from, to, ...], days (Monday = 1), first date, last date, except] */
const mday = d => (d.getMonth() + 1) * 100 + d.getDate();
function on(r, day, m) { // day = midnight of the day, m = minutes since then
  const f = (d, mm) => { const k = mday(d), y = r[4] <= r[5] ? k >= r[4] && k <= r[5] : k >= r[4] || k <= r[5]; if (!y || !(r[3] >> ((d.getDay() + 6) % 7) & 1)) return false;
    for (let i = 0; i < r[2].length; i += 2) { const a = r[2][i], b = r[2][i + 1]; if (b > a ? mm >= a && mm < b : mm >= a) return true; } return false; };
  if (f(day, m)) return true;
  if (!r[2].some((b, i) => i % 2 && b < r[2][i - 1])) return false; // the night part of yesterday's hours ("21h-7h")
  const y = new Date(day); y.setDate(y.getDate() - 1); const k = mday(y);
  if (!(r[4] <= r[5] ? k >= r[4] && k <= r[5] : k >= r[4] || k <= r[5]) || !(r[3] >> ((y.getDay() + 6) % 7) & 1)) return false;
  for (let i = 0; i < r[2].length; i += 2) if (r[2][i + 1] < r[2][i] && m < r[2][i + 1]) return true;
  return false;
}
/* A stay that starts at `at` (ms): { no, why, opens } when it is not allowed, or { until, why, cost, paid, more }.
   until = when the car must be gone (null: nothing ends it in the next 7 days). */
function stay(rules, at, mins, cents = 0, most = 0) {
  const d0 = new Date(at); d0.setHours(0, 0, 0, 0); const cuts = new Set([at]), end = at + 7 * DAY, days = [];
  for (let i = -1; i < 8; i++) { const d = new Date(d0); d.setDate(d.getDate() + i); days.push(d); const T = m => { const e = new Date(d); e.setMinutes(m); return e.getTime(); }; cuts.add(T(0)); for (const r of rules) for (const m of r[2]) cuts.add(T(m)); }
  const c = [...cuts].filter(t => t >= at && t < end).sort((a, b) => a - b), want = at + mins * MIN; let until = null, why = null, cost = 0, paid = false, more = false;
  const act = t => { const day = new Date(t); day.setHours(0, 0, 0, 0); const D = new Date(t), m = D.getHours() * 60 + D.getMinutes(); return rules.filter(r => on(r, day, m)); };
  let lim = null; // the time limit that is running: { t0, r }
  for (let i = 0; i < c.length; i++) {
    const t = c[i], n = c[i + 1] ?? end, A = act(t), ban = A.find(r => r[0] === 'A') || A.find(r => r[0] === 'P');
    if (ban) { if (t === at) { let o = null; for (let q = i + 1; q < c.length; q++) if (!act(c[q]).some(r => r[0] === 'A' || r[0] === 'P')) { o = c[q]; break; } return { no: true, why: ban, opens: o }; } until = t; why = ban; break; }
    const pay = A.find(r => r[0] === 'U') && !A.some(r => r[0] === 'G') && cents, over = A.filter(r => r[0] === 'M'), l = A.filter(r => r[0] === 'L' && r[1]);
    let max = l.length ? Math.min(...l.map(r => r[1])) : 0, lr = l.find(r => r[1] === max); // the shortest limit posted
    if (pay) { const u = over.length ? over.reduce((a, r) => r[1] > a[1] ? r : a) : A.find(r => r[0] === 'U'); if (u[1] && (!max || u[1] < max)) { max = u[1]; lr = u; } }
    if (max) { if (!lim || lim.max !== max) lim = { t0: lim ? Math.min(lim.t0, t) : t, max, r: lr }; const e = Math.max(t, lim.t0 + max * MIN); if (e < n) { if (pay && t < want) { paid = true; cost += Math.max(0, Math.min(e, want) - t) / 36e5 * cents; } until = e; why = lr; break; } } else lim = null;
    if (pay) { if (t < want) { paid = true; cost += (Math.min(n, want) - t) / 36e5 * cents; } else more = true; }
  }
  if (most && cost > most) cost = Math.min(cost, most * Math.ceil(Math.max(1, mins) / 1440));
  return { until, why, cost: Math.round(cost) / 100, paid, more };
}

/* ---------------- words ---------------- */
const clock = t => new Date(t).toLocaleTimeString(L('en-CA', 'fr-CA'), { hour: 'numeric', minute: '2-digit' });
const D7 = () => isFr() ? ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function when(t) { const n = new Date(), d = new Date(t), k = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(n).setHours(0, 0, 0, 0)) / DAY); return (k === 0 ? '' : k === 1 ? L('tomorrow ', 'demain ') : D7()[(d.getDay() + 6) % 7] + ' ') + clock(t); }
const hm = m => { const h = Math.floor(m / 60) % 24, q = m % 60; return isFr() ? `${m === 1440 ? 24 : h} h${q ? ' ' + String(q).padStart(2, '0') : ''}` : m === 1440 || m === 0 ? 'midnight' : m === 720 ? 'noon' : `${h % 12 || 12}${q ? ':' + String(q).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`; };
const dur = m => m < 60 ? m + ' min' : (Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''));
function days(b) { if (b === 127) return ''; const n = D7(); if (b === 31) return `${n[0]}–${n[4]}`; if (b === 63) return `${n[0]}–${n[5]}`; return n.filter((_, i) => b >> i & 1).join(', '); }
const date = k => new Date(2024, Math.floor(k / 100) - 1, k % 100).toLocaleDateString(L('en-CA', 'fr-CA'), { month: 'short', day: 'numeric' });
const EXC = { S: ['except cars with the area sticker', 'sauf les autos avec la vignette du secteur'], H: ['except disabled permits', 'sauf vignettes de personnes handicapées'], E: ['except electric cars charging', 'sauf autos électriques en recharge'], D: ['except deliveries', 'sauf livraisons'], O: ['reserved for others', 'réservé à d’autres'] };
function said(r) {
  const all = r[2].length === 2 && r[2][0] === 0 && r[2][1] === 1440, h = all ? '' : r[2].reduce((a, _, i) => i % 2 ? a : [...a, `${hm(r[2][i])}–${hm(r[2][i + 1])}`], []).join(L(' and ', ' et '));
  const w = [days(r[3]), h, r[4] === 101 && r[5] === 1231 ? '' : `${date(r[4])} – ${date(r[5])}`].filter(Boolean).join(', ');
  const k = r[0] === 'A' ? L('No stopping', 'Arrêt interdit') : r[0] === 'P' ? L('No parking', 'Stationnement interdit') : r[0] === 'L' ? dur(r[1]) + L(' at most', ' au plus') : r[0] === 'U' ? L('Paid', 'Payant') + (r[1] ? ` (${dur(r[1])}${L(' at most', ' au plus')})` : '') : r[0] === 'M' ? dur(r[1]) + L(' at most', ' au plus') : L('No charge', 'Gratuit');
  return `${k}${w ? ' ' + w : r[0] === 'U' ? '' : L(' at all times', ' en tout temps')}${r[6] ? ', ' + L(...EXC[r[6]]) : ''}`;
}

/* ---------------- looking ---------------- */
const P = { open: false, ctx: 'here', hub: null, mins: store.get('parkMins', 120), sort: store.get('parkSort', 'deal'), freeOnly: false, items: [], lines: [], sel: null, busy: false, gen: 0, info: '', hubs: null, el: null };
const here = () => S.pos ? [S.pos.lng, S.pos.lat] : map.getCenter().toArray();
const target = () => S.route?.dest?.pk || S.route?.dest || (S.place ? S.place : null); // where the person wants to be, not the parking itself
const HUB = { h: ['🏨', 'Hotels', 'Hébergement'], a: ['✈️', 'Airports', 'Aéroports'], t: ['🚆', 'Stations', 'Gares'] };
const kindOf = k => k === 'h' || k === 'a' ? k : 't';
const HN = { t: ['Train station', 'Gare'], m: ['Metro station', 'Station de métro'], b: ['Bus station', 'Gare d’autobus'], f: ['Ferry', 'Traversier'], h: ['Lodging', 'Hébergement'], a: ['Airport', 'Aéroport'] };
function hubAt(C, i, o) { const p = [C.hubs.x[i] / 1e5, C.hubs.y[i] / 1e5]; return { k: C.hubs.k[i], name: C.hubs.n[i], web: C.hubs.w[i], lng: p[0], lat: p[1], d: dist(o, p) }; }
async function hubsNear(kind, o, n = 14) {
  const C = inCa(o) && await load('ca'); if (!C) return null;
  for (const r of kind === 'a' ? [150e3, 900e3] : [6000, 40e3, 200e3]) {
    const out = [], dy = r / KY * 1e5; for (let i = low(C.hubs.y, o[1] * 1e5 - dy), e = low(C.hubs.y, o[1] * 1e5 + dy); i < e; i++) if (kindOf(C.hubs.k[i]) === kind) { const h = hubAt(C, i, o); if (h.d < r) out.push(h); }
    if (out.length >= (kind === 'a' ? 2 : 6) || r >= 200e3) return out.sort((a, b) => a.d - b.d).slice(0, n);
  }
  return [];
}
const LOT = { s: ['Parking lot', 'Terrain de stationnement'], g: ['Parking garage', 'Stationnement étagé'], u: ['Underground parking', 'Stationnement souterrain'], t: ['Marked street parking', 'Places marquées sur rue'] };
/* OpenStreetMap writes a longest stay as "2 hours", "90 minutes", "PT3H" or a bare number of minutes; anything else is not guessed */
function maxMin(t) { const m = /^(?:PT)?(\d+(?:\.\d+)?)\s*(m|h|d)?[a-z]*$/i.exec(String(t || '').trim()); if (!m || /month|mois/i.test(t) || !m[2] && +m[1] < 15) return 0; return +m[1] * ({ h: 60, d: 1440 }[(m[2] || 'm').toLowerCase()] || 1); }
const ONLY = /d[ée]barcad[èe]re|d[ée]pose-minute|(drop|pick)[ -]?(off|up)|kiss\s*(&|and|n)|cell\s*(phone|parc)|\b(staff|employees?|employ[ée]s|permit|loading|taxi)\b/i; // its own name says it is not for leaving a car
/* everything around a point for a stay: { items: best first, lines: the kerbs to paint, src } */
async function find(o, at, mins, R) {
  const items = [], lines = [], src = []; let lots = [];
  if (inMtl(o)) { const M = await load('mtl'); if (M) {
    const X = o[0] * 1e5, Y = o[1] * 1e5, seen = new Set(), k = kx(o[1]) / 1e5, by = new Map(), rr = Math.min(R, 700), res = new Map();
    for (let a = Math.floor((X - rr / k) / 300); a <= (X + rr / k) / 300; a++) for (let b = Math.floor((Y - rr / 1.112) / 200); b <= (Y + rr / 1.112) / 200; b++) for (const i of M.grid.get(a * 1e5 + b) || []) seen.add(i);
    for (const i of seen) if (i >= 0) {
      const q = M.kerbs[i], c = []; let x = 0, y = 0, best = 1e9, bp = null, len = 0;
      for (let n = 2; n < q.length; n += 2) { const a = [x, y]; x += q[n]; y += q[n + 1]; c.push([x / 1e5, y / 1e5]); if (n === 2) { const d = Math.hypot((x - X) * k, (y - Y) * 1.112); if (d < best) { best = d; bp = [x, y]; } continue; }
        const dx = (x - a[0]) * k, dy = (y - a[1]) * 1.112, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((X - a[0]) * k * dx + (Y - a[1]) * 1.112 * dy) / l)) : 0, px = a[0] + (x - a[0]) * t, py = a[1] + (y - a[1]) * t, d = Math.hypot((px - X) * k, (py - Y) * 1.112); len += Math.sqrt(l); if (d < best) { best = d; bp = [px, py]; } }
      if (best > rr) continue;
      const key = q[1].join(); let s = res.get(key); if (!s) res.set(key, s = stay(q[1].map(r => M.rules[r]), at, mins));
      const ok = !s.no && (s.until == null || s.until >= at + mins * MIN), it = { id: 'k' + i, type: 'kerb', name: M.names[q[0]] || L('Street', 'Rue'), lng: bp[0] / 1e5, lat: bp[1] / 1e5, d: best, st: s, ok, free: !s.no, rules: q[1].map(r => M.rules[r]), len };
      lines.push({ c, s: s.no ? 'no' : ok ? 'ok' : 'short', it });
      if (s.no) continue;
      const g = it.name + '|' + ok + '|' + s.until, old = by.get(g); if (!old || old.d > it.d) by.set(g, it); // one line in the list per street and end time: its closest piece
    } else {
      const q = M.paid[-1 - i], p = [q[1] / 1e5, q[2] / 1e5], d = dist(o, p); if (d > rr) continue;
      const rules = q[5].map(r => M.rules[r]), s = stay(rules, at, mins, q[4], q[6]), ok = !s.no && (s.until == null || s.until >= at + mins * MIN), lot = q[7] & 1;
      const it = { id: 'p' + (-1 - i), type: lot ? 'lot' : 'paid', name: M.names[q[0]], lng: p[0], lat: p[1], d, st: s, ok, free: !s.no && !s.paid, cents: q[4], most: q[6], n: q[3], ev: q[7] & 2, rules, city: true };
      if (lot) lots.push(p); if (s.no) { lines.push({ p, s: 'no', it }); continue; }
      const g = it.name + '|$|' + ok + '|' + s.until + '|' + s.cost + '|' + it.ev, old = by.get(g); if (!old || old.d > it.d) by.set(g, Object.assign(it, { n: it.n + (lot ? 0 : 0) })); lines.push({ p, s: it.free ? ok ? 'ok' : 'short' : 'pay', it });
    }
    items.push(...by.values()); src.push(['mtl', M]);
  } }
  let C = null; if (inCa(o)) C = await load('ca');
  if (C) { const l = C.lots, dy = R / KY * 1e5;
    for (let i = low(l.y, o[1] * 1e5 - dy), e = low(l.y, o[1] * 1e5 + dy); i < e; i++) { const p = [l.x[i] / 1e5, l.y[i] / 1e5], d = dist(o, p); if (d > R || lots.some(q => dist(q, p) < 60)) continue;
      const m = l.i[i] || [], f = +l.f[i]; items.push({ id: 'c' + i, type: 'lot', kind: l.k[i], name: l.n[i] || L(...LOT[l.k[i]]), lng: p[0], lat: p[1], d, ok: maxMin(m[0]) && maxMin(m[0]) < mins ? false : null, only: ONLY.test(l.n[i]), free: f === 1, pay: f === 2, guest: l.a[i] === '1' || ONLY.test(l.n[i]), n: l.c[i], max: m[0], hours: m[1], price: m[2], cond: m[3], ride: m[4], osm: true }); }
    src.push(['ca', C]);
  } else for (const t of await window.gpsNearby?.lots?.(o) || []) items.push({ id: t.id, type: 'lot', kind: t.street ? 't' : 's', name: t.name, lng: t.lng, lat: t.lat, d: dist(o, [t.lng, t.lat]), ok: null, free: t.free, pay: t.paid, guest: t.tags.access === 'customers', n: +t.tags.capacity || 0, max: t.tags.maxstay, hours: t.tags.opening_hours, price: t.tags.charge, osm: true });
  return { items, lines, src };
}
/* the best deal: the money, the walk (25 cents a minute), and what is not sure */
function score(it, sort) {
  const w = walkMin(it.d); let c = it.st?.paid ? it.st.cost : 0;
  if (it.osm) c = it.free ? 0 : it.pay ? 14 : 18; // no price known: after every place whose price is known
  const doubt = (it.guest ? 30 : 0) + (it.ok === false ? 40 : 0) + (it.osm && it.free && it.max ? 1 : 0) + (it.ev ? 20 : 0) + (it.osm && !it.free && !it.pay && /^(Parking lot|Terrain de stationnement)$/.test(it.name) ? 2 : 0);
  return sort === 'near' ? it.d + (it.ok === false ? 400 : 0) + (it.ev ? 1000 : 0) : sort === 'cheap' ? c * 100 + doubt * 100 + w : c + doubt + w * .25;
}
const ranked = () => P.items.filter(it => !P.freeOnly || (it.free && !it.guest)).sort((a, b) => score(a, P.sort) - score(b, P.sort)).slice(0, 40);
const radius = h => h?.k === 'a' ? 2500 : 700;
const arrival = () => P.ctx === 'dest' && S.route && (S.route.dest === target() || S.route.dest?.pk) ? Date.now() + Math.max(0, S.route.duration - (S.nav ? 0 : 0)) * 1000 : Date.now();
function place() { return P.hub || (P.ctx === 'dest' ? target() : null) || { lng: here()[0], lat: here()[1] }; }
async function look() {
  const gen = ++P.gen; P.sel = null; P.items = []; P.lines = [];
  if (HUB[P.ctx] && !P.hub) { P.busy = true; paint(); draw(); const t = P.from || target(), o = t && S.route ? [t.lng, t.lat] : here(); const l = await hubsNear(P.ctx, o); if (gen !== P.gen) return; P.hubs = l; P.busy = false; paint(); return; }
  P.busy = true; paint(); draw(); const t = place(), o = [t.lng, t.lat], at = P.at = arrival(); let r;
  try { r = await find(o, at, P.mins, radius(P.hub || await self_(o))); } catch (e) { console.warn('parking', e); r = { items: [], lines: [], src: [] }; }
  if (gen !== P.gen) return; P.busy = false; P.o = o; Object.assign(P, r); paint(); draw(); frame();
}
// the destination is itself an airport, a hotel or a station: then it is named, and an airport is searched wider
async function self_(o) { P.near = null; const C = inCa(o) && await load('ca'); if (!C || P.ctx === 'here') return null; let best = null; const dy = 1500 / KY * 1e5;
  for (let i = low(C.hubs.y, o[1] * 1e5 - dy), e = low(C.hubs.y, o[1] * 1e5 + dy); i < e; i++) { const h = hubAt(C, i, o); if (h.d < (h.k === 'a' ? 1500 : h.k === 'h' ? 30 : 90) && (!best || h.d < best.d)) best = h; } return P.near = best; }

/* ---------------- the panel (inside #nearPanel, tools.js) ---------------- */
const STAY = [30, 60, 120, 240, 480, 1440];
function tag(it) { // [words, colour class]
  const s = it.st;
  if (s) { const end = s.until; if (it.free) return [it.ok ? L('Free', 'Gratuit') : L('Free, but short', 'Gratuit, mais court'), it.ok ? 'ok' : 'mid']; return [money(s.cost), it.ok ? '' : 'mid']; }
  if (it.guest) return [it.only ? L('Reserved', 'Réservé') : L('Customers', 'Clients'), 'muted'];
  return it.free ? it.ok === false ? [L('Free, but short', 'Gratuit, mais court'), 'mid'] : [L('Free', 'Gratuit'), 'ok'] : it.pay ? [L('Paid', 'Payant'), ''] : ['?', 'muted'];
}
function line(it) {
  const s = it.st, b = [];
  if (s) {
    const lim = s.why && 'LUM'.includes(s.why[0]) && s.until - P.at <= s.why[1] * MIN + 1000; // only when the limit runs from the start
    if (s.paid) b.push(`${money(it.cents / 100)}/h`);
    b.push(s.until == null ? L('no end time on the signs', 'aucune heure de fin sur les panneaux') : `<em class="${it.ok ? 'ok' : 'no'}">${L('until ', 'jusqu’à ')}${when(s.until)}</em>` + (lim ? ` (${dur(s.why[1])} ${L('at most', 'au plus')})` : ''));
    if (it.type === 'lot') b.push(L('City lot', 'Terrain municipal')); else if (it.type === 'paid') b.push(`${it.n} ${L(it.n > 1 ? 'spaces' : 'space', it.n > 1 ? 'places' : 'place')}`);
    if (it.ev) b.push(`<em class="no">${L('Electric cars charging only', 'Autos électriques en recharge seulement')}</em>`);
  } else {
    if (it.guest) b.push(`<em class="no">${it.only ? L('Not for leaving a car', 'Pas pour laisser une auto') : L('For customers', 'Réservé aux clients')}</em>`);
    if (!it.free && !it.pay) b.push(L('Price and rules not known, read the sign', 'Prix et règles inconnus, lisez le panneau'));
    if (it.price) b.push(esc(it.price)); else if (it.pay) b.push(L('price not known', 'prix inconnu'));
    if (it.max) b.push(L('at most ', 'au plus ') + (maxMin(it.max) ? dur(maxMin(it.max)) : esc(it.max))); if (it.n) b.push(`${it.n} ${L('spaces', 'places')}`);
    if (it.ride) b.push(L('Park and ride', 'Stationnement incitatif')); if (it.name !== L(...LOT[it.kind || 's']) && it.kind !== 's') b.push(L(...LOT[it.kind]));
  }
  return b.join(' · ');
}
function detail(it) {
  const m = [];
  if (it.rules) m.push(...it.rules.slice().sort((a, b) => 'APLUMG'.indexOf(a[0]) - 'APLUMG'.indexOf(b[0])).map(said)); if (it.most) m.push(L('At most ', 'Au plus ') + money(it.most / 100) + L(' a day', ' par jour'));
  if (it.hours) m.push(L('Hours: ', 'Heures : ') + (it.hours === '24/7' ? L('day and night', 'jour et nuit') : esc(it.hours))); if (it.cond) m.push(L('Payment: ', 'Paiement : ') + esc(it.cond));
  const M = P.src?.find(s => s[0] === 'mtl')?.[1];
  m.push(`<span class="muted">${it.osm ? L('Source: OpenStreetMap, written by volunteers. The sign on site decides.', 'Source : OpenStreetMap, écrit par des bénévoles. Le panneau sur place a raison.') : it.cents ? L('Source: Agence de mobilité durable, ', 'Source : Agence de mobilité durable, ') + esc(M?.prices) + '. ' + L('The price on the machine decides.', 'Le prix sur la borne a raison.') : L('Source: signs of the Ville de Montréal, ', 'Source : panneaux de la Ville de Montréal, ') + esc(M?.made) + '. ' + L('The sign on the street decides.', 'Le panneau dans la rue a raison.')}</span>`);
  return `<ul class="pkRules">${m.map(x => `<li>${x}</li>`).join('')}</ul><div class="btnrow npAct"><button class="primary" data-pk="go">${L('Park here', 'Me garer ici')}</button>${P.at < Date.now() + 6e5 && it.st?.until ? `<button class="ghost" data-pk="bell">🔔 ${L('Remind me', 'Me le rappeler')}</button>` : ''}</div>`;
}
const winter = () => { const k = mday(new Date()); return (k >= 1101 || k <= 415) && here()[1] > 44; };
function car() { const c = store.get('parkedCar', null), m = store.get('parkMeter', null);
  return (c ? `<div class="npCar"><b>🚗 ${L('Your car', 'Votre auto')}</b> <span class="muted">${L('parked', 'stationnée')} ${when(c.t)}${S.pos ? ' · ' + fmtD(dist(here(), [c.lng, c.lat])) : ''}${c.until ? `<br>${L('Move it before ', 'À déplacer avant ')}<b>${when(c.until)}</b>` : ''}</span><div class="btnrow"><button class="primary" data-pk="back">${L('Walk back to it', 'Y retourner à pied')}</button><button class="ghost" data-pk="forget">${L('Forget', 'Oublier')}</button></div></div>` : '')
    + (m ? `<p class="small muted">🔔 ${L('Reminder: 10 min before ', 'Rappel : 10 min avant ')}${when(m.end)} <button class="chip" data-pk="nobell">✕</button></p>` : ''); }
function paint() {
  const el = P.el; if (!el || !P.open) return; const chips = [['here', '📍', L('Around me', 'Autour de moi')]]; if (target()) chips.push(['dest', '🏁', L('At destination', 'À destination')]); for (const k in HUB) chips.push([k, HUB[k][0], L(HUB[k][1], HUB[k][2])]);
  const top = el.querySelector('.pkWhere')?.scrollLeft || 0, t = P.hub || (P.ctx === 'dest' ? target() : null), hub = P.hub || (P.ctx === 'dest' ? P.near : null), I = ranked(), list = HUB[P.ctx] && !P.hub;
  let h = car() + `<div class="pkWhere">${chips.map(([k, i, w]) => `<button data-w="${k}" aria-pressed="${P.ctx === k}"><span>${i}</span>${w}</button>`).join('')}</div>`;
  if (list) h += P.busy ? `<p class="muted small"><span class="spin"></span></p>` : !P.hubs?.length ? `<p class="muted small">${P.hubs ? L('None found near here.', 'Aucun trouvé près d’ici.') : L('This list covers Canada. Elsewhere, search the place, then tap At destination.', 'Cette liste couvre le Canada. Ailleurs, cherchez le lieu, puis touchez À destination.')}</p>` : `<p class="muted small">${L('Choose one to see the parking around it. For another one, search its name on the map first.', 'Choisissez-en un pour voir le stationnement autour. Pour un autre, cherchez d’abord son nom sur la carte.')}</p><ul id="pkHubs">${P.hubs.map((b, i) => `<li data-h="${i}"><div class="npRow"><span class="npBadge" style="--cc:#3b5bdb">${HUB[kindOf(b.k)][0]}</span><div class="npMain"><b>${esc(b.name)}</b><small class="muted">${kindOf(b.k) === 't' ? L(...HN[b.k]) + ' · ' : ''}${fmtD(b.d)}</small></div><span class="pkGo">›</span></div></li>`).join('')}</ul>`;
  else {
    h += (t?.name ? `<div class="pkAt">${P.hub ? `<button class="npIcon" data-pk="hubs" aria-label="${L('Back to the list', 'Retour à la liste')}">‹</button>` : ''}<div><b>${esc(t.name)}</b>${P.at > Date.now() + 6e4 ? `<small class="muted">${L('Arriving about ', 'Arrivée vers ')}${when(P.at)}</small>` : ''}</div></div>` : '')
      + (hub?.k === 'a' ? `<p class="small pkNote">✈️ ${L('Airports change their parking prices often and publish no list we can use.', 'Les aéroports changent souvent leurs prix de stationnement et ne publient pas de liste utilisable.')}${/^https?:\/\//.test(hub.web || '') ? ` <a href="${esc(hub.web)}" target="_blank" rel="noopener">${L('See their site', 'Voir leur site')}</a>` : ''}</p>` : hub?.k === 'h' ? `<p class="small pkNote">🏨 ${L('Ask the hotel first: many have their own parking for guests.', 'Demandez d’abord à l’hôtel : plusieurs ont un stationnement pour leurs clients.')}</p>` : '')
      + `<div class="pkStay"><small>${L('I stay', 'Je reste')}</small>${STAY.map(m => `<button data-m="${m}" aria-pressed="${P.mins === m}">${m < 60 ? m + ' min' : m === 1440 ? L('24 h', '24 h') : m / 60 + ' h'}</button>`).join('')}</div>`
      + `<div class="seg pkSort">${[['deal', L('Best deal', 'Meilleur choix')], ['cheap', L('Cheapest', 'Moins cher')], ['near', L('Closest', 'Plus proche')]].map(([k, w]) => `<button data-s="${k}" aria-pressed="${P.sort === k}">${w}</button>`).join('')}</div><label class="row"><input type="checkbox" id="pkFree" ${P.freeOnly ? 'checked' : ''}> ${L('Free parking only', 'Stationnement gratuit seulement')}</label>`;
    if (P.lines.length) h += `<p class="pkKey small"><i style="background:#12a150"></i>${L('Allowed', 'Permis')}<i style="background:#f59f00"></i>${L('Too short', 'Trop court')}<i style="background:#0a5cff"></i>${L('Paid', 'Payant')}<i style="background:#d93025"></i>${L('No', 'Interdit')}</p>`;
    if (winter()) h += `<p class="small pkNote">❄️ ${L('Snow clearing: temporary signs win over everything shown here.', 'Déneigement : les panneaux temporaires passent avant tout ce qui est affiché ici.')}</p>`;
    h += P.busy ? `<p class="muted small"><span class="spin"></span> ${L('Looking for parking…', 'Recherche de stationnement…')}</p>` : !I.length ? `<p class="muted small">${P.freeOnly && P.items.length ? L('No free parking known here for this stay.', 'Aucun stationnement gratuit connu ici pour cette durée.') : navigator.onLine || P.src?.length ? L('No parking known within a short walk.', 'Aucun stationnement connu à quelques minutes de marche.') : L('No signal: parking here needs a connection.', 'Pas de signal : le stationnement ici demande une connexion.')}</p>`
      : `<ul id="pkList">${I.map((it, i) => { const [w, c] = tag(it); return `<li data-id="${it.id}" class="${it.id === P.sel ? 'sel' : ''}"><div class="npRow"><span class="npBadge pkP">P</span><div class="npMain"><b>${esc(it.name)}${i === 0 && P.sort === 'deal' && it.ok !== false && (it.free || it.st) && !it.guest ? ` <i class="tag">${L('Best deal', 'Meilleur choix')}</i>` : ''}</b><small>${line(it)}</small><small class="muted">🚶 ${walkMin(it.d)} min · ${fmtD(it.d)}</small></div><div class="pkTag ${c}">${w}</div></div>${it.id === P.sel ? detail(it) : ''}</li>`; }).join('')}</ul>`;
    h += `<p class="small muted">${L('Nobody publishes which spaces are empty, so the app can’t know. Keep 5 m from corners and hydrants.', 'Personne ne publie quelles places sont libres : l’appli ne peut pas le savoir. Restez à 5 m des coins de rue et des bornes-fontaines.')}</p>`;
  }
  if (!store.get('parkedCar', null)) h += `<button class="wide" data-pk="here">📍 ${L('I parked here (remember my car)', 'Je suis stationné ici (retenir mon auto)')}</button>`;
  el.innerHTML = h; el.querySelector('.pkWhere').scrollLeft = top;
}
function bind(el) {
  el.addEventListener('change', e => { if (e.target.id === 'pkFree') { P.freeOnly = e.target.checked; paint(); draw(); } });
  el.addEventListener('click', e => { const b = e.target.closest('button,li,a'); if (!b || b.tagName === 'A') return; const d = b.dataset;
    if (d.w) { P.ctx = d.w; P.hub = null; look(); }
    else if (d.m) { P.mins = +d.m; store.set('parkMins', P.mins); look(); }
    else if (d.s) { P.sort = d.s; store.set('parkSort', d.s); paint(); draw(); }
    else if (d.h) { P.hub = P.hubs[+d.h]; look(); }
    else if (d.pk) act(d.pk);
    else if (d.id) select(P.sel === d.id ? null : d.id); });
}
function select(id, scroll) {
  P.sel = id; let it = P.items.find(x => x.id === id);
  if (id && !it) { it = P.lines.find(l => l.it.id === id)?.it; if (it?.st?.no) { P.sel = null; toast(`${it.name} : ${said(it.st.why)}${it.st.opens ? L('. Allowed from ', '. Permis dès ') + when(it.st.opens) : ''}`, 7000); return; } if (it) P.items.push(it); }
  paint(); draw(); if (!it) return;
  if (scroll) P.el.querySelector('li.sel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (!S.nav) try { map.easeTo({ center: [it.lng, it.lat], zoom: Math.max(16, map.getZoom()), padding: window.gpsNearby.pad(), duration: 600 }); } catch {}
}
function act(k) {
  const it = P.items.find(x => x.id === P.sel);
  if (k === 'hubs') { P.hub = null; look(); }
  else if (k === 'go' && it) go(it);
  else if (k === 'bell' && it) bell(it.st.until);
  else if (k === 'nobell') { window.gpsNearby.meter(0); paint(); }
  else if (k === 'forget') { store.set('parkedCar', null); window.gpsNearby.meter(0); window.gpsNearby.carMark(); paint(); }
  else if (k === 'back') { const c = store.get('parkedCar', null); if (!c) return; window.gpsNearby.close(); if (S.nav) window.gpsEndRoute(); window.gpsSetMode('foot'); window.gpsRouteTo({ name: L('Your car', 'Votre auto'), lng: c.lng, lat: c.lat }); }
  else if (k === 'here') { if (!S.pos) { toast(L('Turn on location first (target button).', 'Activez d’abord la localisation (bouton cible).')); return; } store.set('parkedCar', { lng: S.pos.lng, lat: S.pos.lat, t: Date.now() }); window.gpsNearby.carMark(); paint(); toast(L('Car position saved. Find it here later.', 'Position de l’auto enregistrée.')); }
}
function bell(t) { const m = Math.round((t - Date.now()) / MIN); if (m < 11) { toast(L('Less than 10 minutes left: too late for a reminder.', 'Moins de 10 minutes : trop tard pour un rappel.')); return; } window.gpsNearby.meter(m); paint(); }
/* Drive to the parking, and remember where the person really goes: the walk there is offered on arrival. */
async function go(it) {
  const t = P.hub || (P.ctx === 'dest' ? target() : null), far = t?.name && dist([t.lng, t.lat], [it.lng, it.lat]) > 25;
  const dest = { name: L('Parking · ', 'Stationnement · ') + it.name, addr: '', lng: it.lng, lat: it.lat, pk: far ? { name: t.name, addr: t.addr || '', lng: t.lng, lat: t.lat } : null, park: { mins: P.mins, rules: it.rules || null, cents: it.cents || 0, most: it.most || 0 } };
  window.gpsNearby.close(); const nav = S.nav && S.route; if (nav && S.route.stop) S.route.stop = null;
  if (!nav && S.mode !== 'car') window.gpsSetMode('car');
  await window.gpsRouteTo(dest, !!nav); if (nav && S.route?.dest === dest) window.gpsUseRoute(S.route, true);
}
// app.js: the trip has just ended by itself at its destination
function arrived(d) {
  if (!d?.park || S.mode !== 'car') return; const p = S.pos ? [S.pos.lng, S.pos.lat] : [d.lng, d.lat], s = d.park.rules && stay(d.park.rules, Date.now(), d.park.mins, d.park.cents, d.park.most);
  store.set('parkedCar', { lng: p[0], lat: p[1], t: Date.now(), until: s && !s.no ? s.until : null }); window.gpsNearby.carMark(); $('pkDone')?.remove();
  const c = document.createElement('div'); c.id = 'pkDone'; c.className = 'card'; c.setAttribute('role', 'status');
  c.innerHTML = `<b>🅿️ ${L('Car position saved', 'Position de l’auto enregistrée')}</b><p class="small">${s ? s.no ? `<em class="no">${said(s.why)}</em>` : s.until ? L('By the signs we know, you can stay until ', 'Selon les panneaux connus, vous pouvez rester jusqu’à ') + `<b>${when(s.until)}</b>` + (when(s.until).endsWith('.') ? '' : '.') : L('The signs we know give no end time.', 'Les panneaux connus ne donnent pas d’heure de fin.') : ''} ${L('Read the sign before you leave the car.', 'Lisez le panneau avant de quitter l’auto.')}</p><div class="btnrow">${d.pk ? `<button class="primary" data-a="walk">🚶 ${esc(d.pk.name)}</button>` : ''}${s?.until && s.until > Date.now() + 11 * MIN ? `<button class="ghost" data-a="bell">🔔 ${L('Remind me', 'Me le rappeler')}</button>` : ''}<button class="ghost" data-a="x">${L('Close', 'Fermer')}</button></div>`;
  c.addEventListener('click', e => { const a = e.target.closest('button')?.dataset.a; if (a === 'bell') { bell(s.until); e.target.closest('button').remove(); } else if (a) { c.remove(); if (a === 'walk') { window.gpsSetMode('foot'); window.gpsRouteTo(d.pk); } } });
  document.body.appendChild(c);
}

/* ---------------- a planned trip: is parking needed at its end? ---------------- */
const Q = { key: '', no: '' };
function routeShown(r) {
  const d = r?.dest, card = $('routeCard'); if (S.nav) return; let el = $('pkAsk');
  if (!d || S.mode !== 'car' || r.trip) { el?.remove(); Q.key = ''; return; }
  const key = d.lng.toFixed(5) + d.lat.toFixed(5); if (key === Q.key && el) return; el?.remove(); Q.key = key;
  const home = store.get('home', null); if (key === Q.no || home && dist(home, [d.lng, d.lat]) < 90 || dist(here(), [d.lng, d.lat]) < 250) return;
  el = document.createElement('div'); el.id = 'pkAsk'; card.querySelector('.btnrow').after(el);
  if (d.park) { if (!d.pk) { el.remove(); return; } el.innerHTML = `<span class="pkP">P</span><div><b>${L('Then a walk of ', 'Puis une marche de ')}${walkMin(dist([d.lng, d.lat], [d.pk.lng, d.pk.lat]))} min</b><small>${L('to ', 'vers ')}${esc(d.pk.name)}</small></div><button type="button" class="ghost" data-q="undo">${L('Undo', 'Annuler')}</button>`; el.onclick = e => { if (e.target.closest('[data-q]')) window.gpsRouteTo(d.pk); }; return; }
  el.innerHTML = `<span class="pkP">P</span><div><b>${L('Need parking there?', 'Besoin de vous garer là-bas ?')}</b><small></small></div><button type="button" class="primary" data-q="yes">${L('Yes', 'Oui')}</button><button type="button" class="ghost" data-q="no">${L('No', 'Non')}</button>`;
  el.onclick = e => { const a = e.target.closest('[data-q]')?.dataset.q; if (a === 'yes') window.gpsNearby.open('park', 'dest'); else if (a === 'no') { Q.no = key; el.remove(); toast(L('OK. If you change your mind, tap the P button.', 'D’accord. Si vous changez d’idée, touchez le bouton P.')); } };
  // looks by itself, after the route is on the screen
  setTimeout(async () => { if (Q.key !== key || !inCa([d.lng, d.lat])) return; try { const o = [d.lng, d.lat], f = await find(o, Date.now() + r.duration * 1000, P.mins, 700), it = f.items.filter(x => (x.free || x.st) && !x.guest && !x.ev && x.ok !== false).sort((a, b) => score(a, 'deal') - score(b, 'deal'))[0]; const sm = el.querySelector('small'); if (!el.isConnected || !sm) return;
    sm.textContent = it ? `${it.free ? L('Free', 'Gratuit') : money(it.st.cost) + L(' for ', ' pour ') + dur(P.mins)}, ${walkMin(it.d)} min ${L('walk', 'à pied')} · ${it.name}` : f.items.length ? `${f.items.length} ${L('parking places close by', 'stationnements tout près')}` : ''; } catch (e) { console.warn('parking', e); } }, 900);
}

/* ---------------- on the map ---------------- */
const SRC = 'gpspark', COL = ['match', ['get', 's'], 'ok', '#12a150', 'short', '#f59f00', 'pay', '#0a5cff', '#d93025'], fc = f => ({ type: 'FeatureCollection', features: f }); let drawn = false;
function draw() {
  if (!P.open && !drawn) return; if (!map.getStyle?.()) return;
  try {
    if (!map.getSource(SRC)) { map.addSource(SRC, { type: 'geojson', data: fc([]) });
      map.addLayer({ id: 'pk-line', type: 'line', source: SRC, minzoom: 13.5, filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': COL, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 17, 5, 19, 9], 'line-opacity': ['case', ['==', ['get', 's'], 'no'], .55, .95] } });
      map.addLayer({ id: 'pk-dot', type: 'circle', source: SRC, minzoom: 13.5, filter: ['==', ['get', 'dot'], 1], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 18, 7], 'circle-color': COL, 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5, 'circle-pitch-alignment': 'map' } });
      map.addLayer({ id: 'pk-pill', type: 'symbol', source: SRC, filter: ['has', 't'], layout: { 'text-field': ['get', 't'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-anchor': 'bottom', 'text-offset': [0, -.9], 'icon-image': ['get', 'img'], 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 8, 3, 8], 'icon-anchor': 'bottom', 'icon-offset': [0, -4], 'symbol-sort-key': ['get', 'r'] }, paint: { 'text-color': '#fff' } });
    }
    const f = []; if (P.open) { for (const l of P.lines) f.push({ type: 'Feature', geometry: l.c ? { type: 'LineString', coordinates: l.c } : { type: 'Point', coordinates: l.p }, properties: { id: l.it.id, s: l.s, dot: l.c ? 0 : 1 } });
      ranked().slice(0, 25).forEach((it, i) => { const [w, c] = tag(it); f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.lng, it.lat] }, properties: { id: it.id, t: w === '?' || it.guest ? 'P' : 'P · ' + (it.st?.paid || !it.free ? w : L('Free', 'Gratuit')), img: c === 'ok' ? 'np-green' : 'np-park', r: it.id === P.sel ? -1 : i } }); }); }
    window.gpsNearby.icons(); map.getSource(SRC).setData(fc(f)); drawn = f.length > 0;
  } catch { /* the style is still loading */ }
}
map.on('style.load', () => setTimeout(draw, 500));
for (const id of ['pk-pill', 'pk-dot', 'pk-line']) { map.on('click', id, e => { const f = e.features?.[0]?.properties?.id; if (f && P.open && !e.pkDone) { e.pkDone = true; if (P.tapped !== e.originalEvent) { P.tapped = e.originalEvent; select(f, true); } } }); map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; }); }
function frame() { if (S.nav || !P.open) return; const I = ranked().slice(0, 6), o = P.o; if (!o) return; const b = new maplibregl.LngLatBounds(o, o); for (const it of I) b.extend([it.lng, it.lat]); window.gpsNearby.unfollow(); try { map.fitBounds(b, { padding: window.gpsNearby.pad(), maxZoom: 17, duration: 900 }); } catch {} }

/* ---------------- from tools.js ---------------- */
window.gpsParking = {
  show(el, ctx) { if (P.el !== el) { P.el = el; bind(el); } P.open = true; P.hub = null; P.ctx = ctx || (S.route || S.place ? 'dest' : 'here'); if (P.ctx === 'dest' && !target()) P.ctx = 'here'; look(); },
  hide() { if (!P.open) return; P.open = false; P.gen++; P.items = []; P.lines = []; draw(); },
  look, routeShown, arrived, stay, find, said, state: P
};
const fab = document.createElement('button'); fab.id = 'btnPark'; fab.className = 'fab'; fab.title = L('Parking helper', 'Aide au stationnement'); fab.setAttribute('aria-label', fab.title); fab.innerHTML = '<b>P</b>';
$('tools').insertBefore(fab, $('btnNear')?.nextSibling || $('btnLocate')); fab.addEventListener('click', () => (P.open ? window.gpsNearby.close() : window.gpsNearby.open('park')));
})();
