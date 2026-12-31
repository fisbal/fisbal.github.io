/* GPS OS · Parking helper (the round P button, and the "Parking" tab of tools.js)
   Answers: where can I leave the car, is it allowed for as long as I stay, until when, what does it cost, how far is the walk.
   - Montréal: world/park-mtl.pack, every parking sign of the city and every paid space with its price (factory/gps-parking/montreal.py).
   - Toronto: world/park-tor.pack, the city's parking by-law turned into lines on the map (toronto.py). It does not hold the paid streets nor every ban, so a
     kerb there is never called free: it says how long the by-law allows, and that it may be paid. Kerbs the by-law does not list are not shown.
   - Vancouver, Calgary, Winnipeg, Ottawa, Edmonton, Sherbrooke, Rimouski: world/park-cities.pack, what each city publishes (cities.py).
   - Canada: world/park-ca.pack, lots, garages and marked street parking, plus hotels, airports and stations to look around (places.py).
   Both work with no signal; a newer copy made every week on the branch "parking" replaces them by itself. Elsewhere: OpenStreetMap, live.
   - A planned trip looks for parking at its end by itself and asks once if it is needed.
   Rules: free spaces are shown only where a city counts them (Edmonton garages), never guessed. What is not known is said to be not known. A piece of kerb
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
/* the other cities that publish their paid parking openly, all in one list (factory/gps-parking/cities.py): which box, and does it hold this place */
const TOWNS = [[-123.25, 49.17, -123, 49.34, 'Vancouver'], [-114.4, 50.83, -113.85, 51.22, 'Edmonton'], [-97.3, 49.78, -97, 50, 'Winnipeg'], [-76.1, 45.1, -75.35, 45.56, 'Toronto'], [-113.72, 53.4, -113.3, 53.68, 'Edmonton'], [-72.1, 45.28, -71.7, 45.5, 'Toronto'], [-68.8, 48.3, -68.4, 48.56, 'Toronto']];
const TOR = [-79.65, 43.57, -79.1, 43.86];
const inBox = (b, p) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3], inTown = p => TOWNS.some(b => inBox(b, p)), inTor = p => inBox(TOR, p);
/* the signs of a city count by the clock of that city: how much later its clock is than this phone's */
const ahead = p => { const z = (inMtl(p) || inTor(p) ? 'Toronto' : TOWNS.find(b => inBox(b, p))?.[4]); if (!z) return 0; const n = new Date(); return Math.round((new Date(n.toLocaleString('en-US', { timeZone: 'America/' + z })) - new Date(n.toLocaleString('en-US'))) / 9e5) * 9e5; };
/* Cities that publish no list of their streets, lots or signs, but do publish their general rules: read on the city's own pages, with the day
   it was read. poly = roughly the city. Only what the page says; what it does not say is not here. */
const RULES = [
  { name: 'Drummondville', poly: [[-72.6, 45.8], [-72.38, 45.8], [-72.38, 45.95], [-72.6, 45.95]], read: '2026-12-31', web: 'https://www.drummondville.ca/mobilite/stationnements/', say: () => [
    L('Parking meters: $0.25 for 30 min, Monday to Friday 8:30–17:30. Free in the evening, on weekends and public holidays.', 'Parcomètres : 0,25 $ pour 30 min, du lundi au vendredi de 8:30 à 17:30. Gratuit le soir, la fin de semaine et les jours fériés.'),
    L('At most 2 h at street meters and 9 h in the city lots, unless the meter says otherwise.', 'Au plus 2 h aux parcomètres de rue et 9 h dans les stationnements de la Ville, sauf si le parcomètre dit autre chose.'),
    L('Nov 15 to Apr 15: no parking from midnight to 7:00 in the streets and city lots while snow is being cleared.', 'Du 15 nov. au 15 avril : interdit de minuit à 7:00 dans les rues et les stationnements de la Ville pendant le déneigement.')] },
  { name: 'Québec', poly: [[-71.42, 46.72], [-71.3, 46.735], [-71.25, 46.76], [-71.215, 46.795], [-71.194, 46.81], [-71.16, 46.84], [-71.1, 46.87], [-71.15, 46.95], [-71.42, 46.95]], read: '2026-12-31', web: 'https://www.ville.quebec.qc.ca/citoyens/mobilite/stationnement/copilote-plus/index.aspx', web2: ['https://www.ville.quebec.qc.ca/citoyens/deneigement/operations_deneigement.aspx', 'Snow clearing today', 'Déneigement aujourd’hui'], say: () => [
    L('Paid streets: $3.50 an hour, every day 9:00–21:00, unless the sign says otherwise. No longest stay.', 'Rues payantes : 3,50 $ l’heure, tous les jours de 9:00 à 21:00, sauf indication contraire. Pas de durée maximale.'),
    L('City lots are paid day and night. Free on Dec 25, Jan 1, Easter Sunday and Monday, Patriots’ Day, June 24, July 1, Labour Day and Thanksgiving.', 'Stationnements de la Ville payants jour et nuit. Gratuit le 25 déc., le 1er janv., à Pâques (dimanche et lundi), à la fête des Patriotes, le 24 juin, le 1er juillet, à la fête du Travail et à l’Action de grâce.'),
    L('Snow: when the orange lights flash, street parking is forbidden.', 'Neige : quand les feux orange clignotent, le stationnement dans la rue est interdit.')] },
  { name: 'Trois-Rivières', poly: [[-72.72, 46.28], [-72.6, 46.27], [-72.53, 46.335], [-72.46, 46.38], [-72.46, 46.47], [-72.72, 46.47]], read: '2026-12-31', web: 'https://www.v3r.net/services-a-la-population/reseau-routier-et-transport/stationnement/stationnement-horodateurs-sur-rues', web2: ['https://www.v3r.net/stationnementdenuit', 'Night parking today', 'Stationnement de nuit aujourd’hui'], say: () => [
    L('Street pay machines: $1 the first hour, $2 the second, $3 each hour after, Monday to Friday 9:00–18:00 (city page of June 2023). Free in the evening and on weekends.', 'Horodateurs : 1 $ la première heure, 2 $ la deuxième, 3 $ les suivantes, du lundi au vendredi de 9:00 à 18:00 (page de la Ville de juin 2023). Gratuit le soir et la fin de semaine.'),
    L('Nov 15 to Apr 15, 1:00–7:00: no street parking on nights when the city clears snow or ice. Check before you leave the car.', 'Du 15 nov. au 15 avril, de 1:00 à 7:00 : interdit dans la rue les nuits où la Ville déneige ou déglace. Vérifiez avant de laisser l’auto.')] }
];
const inside = (g, p) => { let r = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > p[1]) !== (g[j][1] > p[1]) && p[0] < (g[j][0] - g[i][0]) * (p[1] - g[i][1]) / (g[j][1] - g[i][1]) + g[i][0]) r = !r; return r; };
function general(o) { const c = o && RULES.find(c => inside(c.poly, o)); if (!c) return ''; const [a, ...more] = c.say();
  return `<details class="pkNote small"${P.rulesOpen ? ' open' : ''}><summary><b>${esc(c.name)}</b>${L(': ', ' : ')}${a} <u>${L('More', 'Plus')}</u></summary><ul>${more.map(x => `<li>${x}</li>`).join('')}</ul><span class="muted">${L('General rules of the city, read on ', 'Règles générales de la Ville, lues le ')}${c.read}. ${L('The city publishes no open list of its lots and signs, so the sign on site decides.', 'La Ville ne publie pas de liste ouverte de ses stationnements et panneaux : le panneau sur place a raison.')} <a href="${c.web}" target="_blank" rel="noopener">${L('City page', 'Page de la Ville')}</a>${c.web2 ? ` · <a href="${c.web2[0]}" target="_blank" rel="noopener">${L(c.web2[1], c.web2[2])}</a>` : ''}</span></details>`; }
function part() { const M = P.src?.find(s => s[1]?.part)?.[1]; if (!M) return '';
  return `<details class="pkNote small"${P.rulesOpen ? ' open' : ''}><summary><b>Toronto</b>${L(': the lines come from the city’s parking by-law. No line means not known, not free.', ' : les lignes viennent du règlement de stationnement de la Ville. Pas de ligne veut dire inconnu, pas gratuit.')} <u>${L('More', 'Plus')}</u></summary><ul>${[
    L('Paid streets and overnight permit streets are not in this list.', 'Les rues payantes et les rues à permis de nuit ne sont pas dans cette liste.'),
    L('Where no sign says otherwise, a car may stay 3 h at most on any street.', 'Là où aucun panneau ne dit autre chose, une auto peut rester 3 h au plus dans une rue.'),
    L('About one line of the by-law in five could not be placed on the map.', 'Environ une ligne du règlement sur cinq n’a pas pu être placée sur la carte.')].map(x => `<li>${x}</li>`).join('')}</ul><span class="muted">${L('By-law read on ', 'Règlement lu le ')}${esc(M.made)}. ${L('The sign on the street decides.', 'Le panneau dans la rue a raison.')} <a href="${esc(M.cities[0].web)}" target="_blank" rel="noopener">${L('City page', 'Page de la Ville')}</a></span></details>`; }
const cityAt = (M, p) => M?.cities?.find(c => inBox(c.box, p));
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
    const t = c[i], n = c[i + 1] ?? end, A = act(t), ban = A.find(r => r[0] === 'A') || A.find(r => r[0] === 'P') || A.find(r => r[0] === 'N');
    if (ban) { if (t === at) { let o = null; for (let q = i + 1; q < c.length; q++) if (!act(c[q]).some(r => 'APN'.includes(r[0]))) { o = c[q]; break; } return { no: true, why: ban, opens: o }; } until = t; why = ban; break; }
    const u0 = A.find(r => r[0] === 'U'), pay = u0 && !A.some(r => r[0] === 'G') && (u0[7] ?? cents), // the price of this hour, where it changes in the day
      over = A.filter(r => r[0] === 'M'), l = A.filter(r => r[0] === 'L' && r[1]);
    let max = l.length ? Math.min(...l.map(r => r[1])) : 0, lr = l.find(r => r[1] === max); // the shortest limit posted
    if (pay) { const u = over.length ? over.reduce((a, r) => r[1] > a[1] ? r : a) : A.find(r => r[0] === 'U'); if (u[1] && (!max || u[1] < max)) { max = u[1]; lr = u; } }
    if (max) { if (!lim || lim.max !== max) lim = { t0: lim ? Math.min(lim.t0, t) : t, max, r: lr }; const e = Math.max(t, lim.t0 + max * MIN); if (e < n) { if (pay && t < want) { paid = true; cost += Math.max(0, Math.min(e, want) - t) / 36e5 * pay; } until = e; why = lr; break; } } else lim = null;
    if (pay) { if (t < want) { paid = true; cost += (Math.min(n, want) - t) / 36e5 * pay; } else more = true; }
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
  if (r[0] === 'N') return r[2][0] === 60 ? L('Night rules not known here, read the signs', 'Règles de nuit inconnues ici, lisez les panneaux') : `${L('Rules not known at these hours, read the signs: ', 'Règles inconnues à ces heures, lisez les panneaux : ')}${days(r[3]) ? days(r[3]) + ' ' : ''}${hm(r[2][0])}–${hm(r[2][1])}`;
  const all = r[2].length === 2 && r[2][0] === 0 && r[2][1] === 1440, h = all ? '' : r[2].reduce((a, _, i) => i % 2 ? a : [...a, `${hm(r[2][i])}–${hm(r[2][i + 1])}`], []).join(L(' and ', ' et '));
  const w = [days(r[3]), h, r[4] === 101 && r[5] === 1231 ? '' : `${date(r[4])} – ${date(r[5])}`].filter(Boolean).join(', ');
  const k = r[0] === 'A' ? L('No stopping', 'Arrêt interdit') : r[0] === 'P' ? L('No parking', 'Stationnement interdit') : r[0] === 'L' ? dur(r[1]) + L(' at most', ' au plus') : r[0] === 'U' ? L('Paid', 'Payant') + (r[7] ? ` ${money(r[7] / 100)}/h` : '') + (r[1] ? ` (${dur(r[1])}${L(' at most', ' au plus')})` : '') : r[0] === 'M' ? dur(r[1]) + L(' at most', ' au plus') : L('No charge', 'Gratuit');
  return `${k}${w ? ' ' + w : r[0] === 'U' ? '' : L(' at all times', ' en tout temps')}${r[6] ? ', ' + L(...EXC[r[6]]) : ''}`;
}

/* ---------------- looking ---------------- */
const P = { open: false, ctx: 'here', hub: null, mins: store.get('parkMins', 120), sort: store.get('parkSort', 'deal'), freeOnly: false, items: [], lines: [], sel: null, busy: false, gen: 0, tg: 0, by: null, byOf: null, info: '', hubs: null, el: null };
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
const price = rs => { const p = rs.filter(r => r[7]).map(r => r[7]); return p.length ? [Math.min(...p), Math.max(...p)] : 0; };
const rate = c => Array.isArray(c) ? money(c[0] / 100) + (c[1] > c[0] ? ` – ${money(c[1] / 100)}` : '') : money(c / 100);
const paidAt = (M, p) => { const X = p[0] * 1e5, Y = p[1] * 1e5, a = Math.floor(X / 300), b = Math.floor(Y / 200); // the city has its own paid spaces here: its word counts, not the map's
  for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) if ((M.grid.get(i * 1e5 + j) || []).some(n => n < 0 && dist([M.paid[-1 - n][1] / 1e5, M.paid[-1 - n][2] / 1e5], p) < 60)) return true; return false; };
async function cityLots(M, o, R, mins, items, taken) { // the lots a city lists itself; Edmonton also tells how many spaces are free now
  const l = M.lots, dy = R / KY * 1e5; let live = null;
  for (let i = low(l.y, o[1] * 1e5 - dy), e = low(l.y, o[1] * 1e5 + dy); i < e; i++) { const p = [l.x[i] / 1e5, l.y[i] / 1e5], d = dist(o, p); if (d > R) continue; taken.push(p);
    const most = l.i[i]?.[0], c = M.cities[l.s[i]], it = { id: 'm' + i, type: 'lot', kind: l.k[i], name: l.n[i] || L(...LOT[l.k[i]]), noName: !l.n[i], lng: p[0], lat: p[1], d, ok: maxMin(most) && maxMin(most) < mins ? false : null, free: l.f[i] === '1', pay: l.f[i] === '2', n: l.c[i], max: most, osm: true, by: c };
    if (c.id === 'edm') { live ??= await spaces(); const q = live.find(q => q.n === it.name); if (q) it.left = q.free; } items.push(it); }
}
async function spaces() { // free spaces now in the Edmonton city garages: only a count less than 30 minutes old
  try { const r = await fetch('https://data.edmonton.ca/resource/5n7q-vvzu.json', { signal: AbortSignal.timeout(5000), credentials: 'omit' }), now = Date.parse(new Date().toLocaleString('sv-SE', { timeZone: 'America/Edmonton' }).replace(' ', 'T') + 'Z');
    return (await r.json()).filter(q => Math.abs(now - Date.parse(q.request_timestamp.slice(0, 19) + 'Z')) < 30 * MIN && +q.free_spaces >= 0).map(q => ({ n: q.location_name, free: +q.free_spaces })); } catch { return []; }
}
async function find(o, at, mins, R) {
  const items = [], lines = [], src = []; let lots = [], own = null;
  const town = inMtl(o) ? 'mtl' : inTor(o) ? 'tor' : inTown(o) ? 'cities' : ''; if (town) { const M = own = await load(town); if (M) {
    const X = o[0] * 1e5, Y = o[1] * 1e5, seen = new Set(), k = kx(o[1]) / 1e5, by = new Map(), rr = Math.min(R, 700), res = new Map();
    for (let a = Math.floor((X - rr / k) / 300); a <= (X + rr / k) / 300; a++) for (let b = Math.floor((Y - rr / 1.112) / 200); b <= (Y + rr / 1.112) / 200; b++) for (const i of M.grid.get(a * 1e5 + b) || []) seen.add(i);
    for (const i of seen) if (i >= 0) {
      const q = M.kerbs[i], c = []; let x = 0, y = 0, best = 1e9, bp = null, len = 0;
      for (let n = 2; n < q.length; n += 2) { const a = [x, y]; x += q[n]; y += q[n + 1]; c.push([x / 1e5, y / 1e5]); if (n === 2) { const d = Math.hypot((x - X) * k, (y - Y) * 1.112); if (d < best) { best = d; bp = [x, y]; } continue; }
        const dx = (x - a[0]) * k, dy = (y - a[1]) * 1.112, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((X - a[0]) * k * dx + (Y - a[1]) * 1.112 * dy) / l)) : 0, px = a[0] + (x - a[0]) * t, py = a[1] + (y - a[1]) * t, d = Math.hypot((px - X) * k, (py - Y) * 1.112); len += Math.sqrt(l); if (d < best) { best = d; bp = [px, py]; } }
      if (best > rr) continue;
      const key = q[1].join(); let s = res.get(key); if (!s) res.set(key, s = stay(q[1].map(r => M.rules[r]), at, mins));
      const ok = !s.no && (s.until == null || s.until >= at + mins * MIN), it = { id: 'k' + i, type: 'kerb', name: M.names[q[0]] || L('Street', 'Rue'), lng: bp[0] / 1e5, lat: bp[1] / 1e5, d: best, st: s, ok, free: !s.no && !M.part, may: !!M.part, rules: q[1].map(r => M.rules[r]), len };
      if (M.part && (s.no ? s.why[0] === 'N' : !it.rules.some(r => r[0] === 'L'))) continue; // a list with holes: only bans that hold now, and kerbs it says are allowed
      lines.push({ c, s: s.no ? 'no' : !ok ? 'short' : it.may ? 'may' : 'ok', it });
      if (s.no) continue;
      const g = it.name + '|' + ok + '|' + s.until, old = by.get(g); if (!old || old.d > it.d) by.set(g, it); // one line in the list per street and end time: its closest piece
    } else {
      const q = M.paid[-1 - i], p = [q[1] / 1e5, q[2] / 1e5], d = dist(o, p); if (d > rr) continue;
      const rules = q[5].map(r => M.rules[r]), s = stay(rules, at, mins, q[4], q[6]), ok = !s.no && (s.until == null || s.until >= at + mins * MIN), lot = q[7] & 1;
      const it = { id: 'p' + (-1 - i), type: lot ? 'lot' : 'paid', name: M.names[q[0]], lng: p[0], lat: p[1], d, st: s, ok, free: !s.no && !s.paid, cents: q[4] || price(rules), most: q[6], n: q[3], ev: q[7] & 2, rules, city: true };
      if (lot) lots.push(p); if (s.no) { lines.push({ p, s: 'no', it }); continue; }
      const g = it.name + '|$|' + ok + '|' + s.until + '|' + s.cost + '|' + it.ev, old = by.get(g); if (!old || old.d > it.d) by.set(g, Object.assign(it, { n: it.n + (lot ? 0 : 0) })); lines.push({ p, s: it.free ? ok ? 'ok' : 'short' : 'pay', it });
    }
    items.push(...by.values()); src.push([town, M]); if (M.lots) await cityLots(M, o, R, mins, items, lots);
  } }
  let C = null; if (inCa(o)) C = await load('ca');
  if (C) { const l = C.lots, dy = R / KY * 1e5;
    for (let i = low(l.y, o[1] * 1e5 - dy), e = low(l.y, o[1] * 1e5 + dy); i < e; i++) { const p = [l.x[i] / 1e5, l.y[i] / 1e5], d = dist(o, p); if (d > R || lots.some(q => dist(q, p) < 60) || own && l.k[i] === 't' && paidAt(own, p)) continue;
      const m = l.i[i] || [], f = /^yes/.test(m[3]) ? 2 : +l.f[i]; /* "no fee, but yes @ (Mo-Fr 8:00-17:30)" is not free */ items.push({ id: 'c' + i, type: 'lot', kind: l.k[i], name: l.n[i] || L(...LOT[l.k[i]]), lng: p[0], lat: p[1], d, noName: !l.n[i], ok: maxMin(m[0]) && maxMin(m[0]) < mins ? false : null, only: ONLY.test(l.n[i]), free: f === 1, pay: f === 2, guest: l.a[i] === '1' || ONLY.test(l.n[i]), n: l.c[i], max: m[0], hours: m[1], price: m[2], cond: m[3], ride: m[4], osm: true }); }
    src.push(['ca', C]);
  } else for (const t of await window.gpsNearby?.lots?.(o) || []) items.push({ id: t.id, type: 'lot', kind: t.street ? 't' : 's', name: t.name, noName: !t.tags.name, lng: t.lng, lat: t.lat, d: dist(o, [t.lng, t.lat]), ok: null, free: t.free, pay: t.paid, guest: t.tags.access === 'customers', n: +t.tags.capacity || 0, max: t.tags.maxstay, hours: t.tags.opening_hours, price: t.tags.charge, osm: true });
  return { items, lines, src };
}
/* ---------------- how long to get there, the way the person travels ----------------
   car / foot / bike: real roads, one question to the same OpenStreetMap router the trips use; bus: one question to Transitous (stops
   reached from here by now, with the real timetables), then the walk from the stop. No signal: an estimate, written with "≈". */
const BY = { car: ['🚗', 'Car', 'Auto', 'car'], bike: ['🚲', 'Bike', 'Vélo', 'bike'], bus: ['🚌', 'Bus', 'Bus', 'foot'], foot: ['🚶', 'On foot', 'À pied', 'foot'] };
const modeBy = () => S.mode === 'foot' ? 'foot' : S.mode === 'bike' ? 'bike' : S.mode === 'transit' || S.mode === 'train' ? 'bus' : 'car';
const by = () => { if (P.byOf !== S.mode) { P.byOf = S.mode; P.by = null; } return P.by || modeBy(); };
const GUESS = { car: 320, bike: 230, foot: 78 }; // metres a minute, used only without an answer
const guess = (m, k) => { const d = m * 1.25, far = k === 'car' ? Math.max(0, d - 2000) : 0; return { m: Math.max(1, Math.round((d - far) / GUESS[k] + far / 650)), d, k, about: true }; }; // longer drives use faster roads
const town = (sec, d) => { const v = sec ? d / sec : 0; return sec * (v >= 17 ? .8 : v <= 14 ? 1.3 : 1.3 - .3 * (v - 14) / 3); }; // same pace as the trips (traffic.js)
async function table(...a) { try { return await ask(...a); } catch (e) { if (!navigator.onLine) throw e; await new Promise(r => setTimeout(r, 1500)); return ask(...a); } } // the free server sometimes refuses two questions at once
async function ask(k, one, many, back) { // [{ m, d, k }] from `one` to each of `many`, or from each to `one`
  const n = many.length, all = many.map((_, i) => i + 1).join(';'), c = new AbortController(), t = setTimeout(() => c.abort(), 9000);
  try { const j = await (await fetch(`https://routing.openstreetmap.de/routed-${BY[k][3]}/table/v1/driving/${[one, ...many].map(p => p.map(v => v.toFixed(5)).join(',')).join(';')}?${back ? `sources=${all}&destinations=0` : `sources=0&destinations=${all}`}&annotations=duration,distance`, { signal: c.signal })).json();
    if (j.code !== 'Ok') throw new Error(j.code);
    return Array.from({ length: n }, (_, i) => { const s = back ? j.durations[i][0] : j.durations[0][i], d = back ? j.distances[i][0] : j.distances[0][i]; return s == null ? null : { m: Math.max(1, Math.round((k === 'car' ? town(s, d) : s) / 60)), d, k }; });
  } finally { clearTimeout(t); }
}
async function busStops(o, far) { // k = how many rides it takes; 0 is only a walk, not a bus
  const c = new AbortController(), t = setTimeout(() => c.abort(), 12000);
  try { const r = await fetch(`https://api.transitous.org/api/v6/one-to-all?one=${o[1].toFixed(5)},${o[0].toFixed(5)}&time=${new Date().toISOString().slice(0, 19)}Z&maxTravelTime=${far ? 90 : 45}`, { signal: c.signal }); if (!r.ok) throw new Error('bus ' + r.status);
    return (await r.json()).all.filter(a => a.k > 0).map(a => ({ p: [a.place.lon, a.place.lat], m: a.duration })); } finally { clearTimeout(t); }
}
async function times() {
  const gen = P.gen, tg = ++P.tg, k = by(), o = P.o, place = P.ctx !== 'here', me = S.pos ? here() : null, near = [...new Set([...P.items.slice().sort((a, b) => score(a, 'deal') - score(b, 'deal')).slice(0, 45), ...P.items.slice().sort((a, b) => a.d - b.d).slice(0, 45)])], at = near.map(it => [it.lng, it.lat]);
  const live = () => gen === P.gen && tg === P.tg && P.open, end = () => { if (live()) { paint(); draw(); } };
  for (const it of P.items) { if (place && !it.walk) it.walk = guess(it.d, 'foot'); it.go = me || !place ? k === 'bus' ? undefined : guess(dist(me || o, [it.lng, it.lat]), k) : null; }
  paint(); if (!near.length || !o) return; const jobs = [], from = me || o;
  if (place) jobs.push(table('foot', o, at, true).then(t => { if (live()) t.forEach((x, i) => { if (x) near[i].walk = x; }); }));
  if (me || !place) {
    if (k !== 'bus') jobs.push(table(k, from, at).then(t => { if (live()) t.forEach((x, i) => { if (x) near[i].go = x; }); }));
    else jobs.push(Promise.all([busStops(from, dist(from, o) > 2500), dist(from, o) < 5000 ? Promise.race([table('foot', from, at).catch(() => []), new Promise(r => setTimeout(r, 3500, []))]) : []]).then(([stops, feet]) => { if (!live()) return; near.forEach((it, i) => { let best = null; // the best stop to get off, then the walk
      for (const q of stops) { const d = dist(q.p, at[i]); if (d > 1200) continue; const m = q.m + Math.round(d * 1.25 / 78); if (!best || m < best.m) best = { m, k: 'bus' }; }
      const w = feet[i] || (dist(from, at[i]) < 5000 ? guess(dist(from, at[i]), 'foot') : null); it.go = w && (!best || w.m <= best.m) ? w : best; }); }));
  }
  jobs.forEach(j => j.then(end, e => { console.warn('parking times', e.message); if (live() && k === 'bus') for (const it of P.items) if (it.go === undefined) it.go = false; end(); })); // no answer: the estimates stay
}
const tm = x => `${x.about ? '≈ ' : ''}${x.m < 60 ? x.m + ' min' : dur(x.m)}`;
function way(it) { // "🚗 3 min · 1.2 km", or to a place: "🚗 24 min, then 🚶 5 min · 340 m"
  const g = it.go, a = g ? `${BY[g.k][0]} ${tm(g)}` : g === undefined && by() === 'bus' && P.items.length ? '🚌 …' : g === false ? `🚌 ${L('needs a signal', 'demande une connexion')}` : g === null && by() === 'bus' && S.pos ? `🚌 ${L('no bus soon', 'aucun bus bientôt')}` : '';
  if (P.ctx === 'here') return a + (g?.d ? ' · ' + fmtD(g.d) : '');
  const w = it.walk || guess(it.d, 'foot'); return (a ? a + L(', then ', ', puis ') : '') + `🚶 ${tm(w)} · ${fmtD(w.d)}`;
}
/* the best deal: the money, the walk (25 cents a minute), and what is not sure */
function score(it, sort) {
  const near = P.ctx === 'here' ? it.go : it.walk, w = near ? near.m : walkMin(it.d); let c = it.st?.paid ? it.st.cost : it.may ? 5 : 0;
  if (it.osm) c = it.free ? 0 : it.pay ? 14 : 18; // no price known: after every place whose price is known
  const doubt = (it.guest ? 30 : 0) + (it.ok === false ? 40 : 0) + (it.osm && it.free && it.max ? 1 : 0) + (it.ev ? 20 : 0) + (it.osm && !it.free && !it.pay && it.noName && it.kind === 's' ? 2 : 0);
  return sort === 'near' ? w * 80 + it.d / 100 + (it.ok === false ? 400 : 0) + (it.ev ? 1000 : 0) : sort === 'cheap' ? c * 100 + doubt * 100 + w : c + doubt + w * .25;
}
const ranked = () => P.items.filter(it => !P.freeOnly || (it.free && !it.guest)).sort((a, b) => score(a, P.sort) - score(b, P.sort)).slice(0, 40);
const radius = h => h?.k === 'a' ? 2500 : P.ctx === 'here' && by() === 'car' ? 1500 : 700;
const arrival = () => P.ctx === 'dest' && S.route && (S.route.dest === target() || S.route.dest?.pk) ? Date.now() + Math.max(0, S.route.duration - (S.nav ? 0 : 0)) * 1000 : Date.now();
function place() { return P.hub || (P.ctx === 'dest' ? target() : null) || { lng: here()[0], lat: here()[1] }; }
async function look() {
  const gen = ++P.gen; P.sel = null; P.items = []; P.lines = [];
  if (HUB[P.ctx] && !P.hub) { P.busy = true; paint(); draw(); const t = P.from || target(), o = t && S.route ? [t.lng, t.lat] : here(); const l = await hubsNear(P.ctx, o); if (gen !== P.gen) return; P.hubs = l; P.busy = false; paint(); return; }
  P.busy = true; paint(); draw(); const t = place(), o = [t.lng, t.lat], off = P.off = ahead(o), at = P.at = arrival() + off; let r;
  try { r = await find(o, at, P.mins, radius(P.hub || await self_(o))); } catch (e) { console.warn('parking', e); r = { items: [], lines: [], src: [] }; }
  if (gen !== P.gen) return; P.busy = false; P.o = o; Object.assign(P, r); draw(); times(); frame(); nameLots(gen);
}
const OWNER = /^(the )?(city|town|township|village|municipality|district|resort municipality|ville|municipalité) (of|de|d)|municipality$|^p ?\d+$|^(impark|indigo|easypark|calgary parking|toronto parking authority|green p|parks canada)$/i; // who runs it, not which one it is
async function nameLots(gen) { // most lots have no name on the map: say the street they are on
  let n = 0; for (const it of [...new Set([...ranked().slice(0, 30), ...P.items.slice().sort((a, b) => a.d - b.d).slice(0, 15)])]) if ((it.noName || OWNER.test(it.name)) && !it.named) { const s = await window.gpsOffline?.street?.([it.lng, it.lat]).catch(() => ''); if (gen !== P.gen) return; it.named = true; if (s) { it.name += ' · ' + s; n++; } }
  if (n && P.open) { paint(); draw(); }
}
// the destination is itself an airport, a hotel or a station: then it is named, and an airport is searched wider
async function self_(o) { P.near = null; const C = inCa(o) && await load('ca'); if (!C || P.ctx === 'here') return null; let best = null; const dy = 1500 / KY * 1e5;
  for (let i = low(C.hubs.y, o[1] * 1e5 - dy), e = low(C.hubs.y, o[1] * 1e5 + dy); i < e; i++) { const h = hubAt(C, i, o); if (h.d < (h.k === 'a' ? 1500 : h.k === 'h' ? 30 : 90) && (!best || h.d < best.d)) best = h; } return P.near = best; }

/* ---------------- the panel (inside #nearPanel, tools.js) ---------------- */
const STAY = [30, 60, 120, 240, 480, 1440];
function tag(it) { // [words, colour class]
  const s = it.st;
  if (s) { const end = s.until; if (it.free) return [it.ok ? L('Free', 'Gratuit') : L('Free, but short', 'Gratuit, mais court'), it.ok ? 'ok' : 'mid']; return [it.may ? L('May be paid', 'Peut-être payant') : money(s.cost), it.ok ? '' : 'mid']; }
  if (it.guest) return [it.only ? L('Reserved', 'Réservé') : L('Customers', 'Clients'), 'muted'];
  return it.free ? it.ok === false ? [L('Free, but short', 'Gratuit, mais court'), 'mid'] : [L('Free', 'Gratuit'), 'ok'] : it.pay ? [L('Paid', 'Payant'), ''] : ['?', 'muted'];
}
function line(it) {
  const s = it.st, b = [];
  if (s) {
    const lim = s.why && 'LUM'.includes(s.why[0]) && s.until - P.at <= s.why[1] * MIN + 1000; // only when the limit runs from the start
    if (s.paid) b.push(`${rate(it.cents)}/h`); if (it.may) b.push(L('allowed', 'permis'));
    b.push(s.until == null ? L('no end time on the signs', 'aucune heure de fin sur les panneaux') : `<em class="${it.ok ? 'ok' : 'no'}">${L('until ', 'jusqu’à ')}${when(s.until)}</em>` + (lim ? ` (${dur(s.why[1])} ${L('at most', 'au plus')})` : ''));
    if (it.type === 'lot') b.push(L('City lot', 'Terrain municipal')); else if (it.type === 'paid' && it.n) b.push(`${it.n} ${L(it.n > 1 ? 'spaces' : 'space', it.n > 1 ? 'places' : 'place')}`);
    if (it.ev) b.push(`<em class="no">${L('Electric cars charging only', 'Autos électriques en recharge seulement')}</em>`);
  } else {
    if (it.guest) b.push(`<em class="no">${it.only ? L('Not for leaving a car', 'Pas pour laisser une auto') : L('For customers', 'Réservé aux clients')}</em>`);
    if (!it.free && !it.pay) b.push(L('Price and rules not known, read the sign', 'Prix et règles inconnus, lisez le panneau'));
    if (it.price) b.push(esc(it.price)); else if (it.pay) b.push(L('price not known', 'prix inconnu'));
    if (it.max) b.push(L('at most ', 'au plus ') + (maxMin(it.max) ? dur(maxMin(it.max)) : esc(it.max))); if (it.left != null) b.push(`<em class="${it.left > 5 ? 'ok' : 'no'}">${it.left} ${L('spaces free now', 'places libres maintenant')}</em>`); if (it.n) b.push(`${it.n} ${L(it.n > 1 ? 'spaces' : 'space', it.n > 1 ? 'places' : 'place')}`);
    if (it.ride) b.push(L('Park and ride', 'Stationnement incitatif')); if (!it.noName && it.kind !== 's') b.push(L(...LOT[it.kind]));
  }
  return b.join(' · ');
}
function detail(it) {
  const m = [];
  if (it.rules) m.push(...it.rules.slice().sort((a, b) => 'APLUMGN'.indexOf(a[0]) - 'APLUMGN'.indexOf(b[0])).map(said)); if (it.most) m.push(L('At most ', 'Au plus ') + money(it.most / 100) + L(' a day', ' par jour'));
  if (it.hours) m.push(L('Hours: ', 'Heures : ') + (it.hours === '24/7' ? L('day and night', 'jour et nuit') : esc(it.hours))); if (it.cond) m.push(L('Payment: ', 'Paiement : ') + esc(it.cond));
  const M = P.src?.find(s => s[0] === 'mtl')?.[1], T = it.by || !M && cityAt(P.src?.find(s => s[0] === 'cities' || s[0] === 'tor')?.[1], [it.lng, it.lat]);
  if (it.may) m.push(L('Meters are not in this list: look for one before you leave the car.', 'Les parcomètres ne sont pas dans cette liste : cherchez-en un avant de laisser l’auto.'));
  m.push(`<span class="muted">${T && (it.by || !it.osm) ? `${L('Source: ', 'Source : ')}<a href="${esc(T.web)}" target="_blank" rel="noopener">${esc(T.name)}</a>, ${esc(T.date)}. ${L('The sign on the street decides.', 'Le panneau dans la rue a raison.')}` : it.osm ? L('Source: OpenStreetMap, written by volunteers. The sign on site decides.', 'Source : OpenStreetMap, écrit par des bénévoles. Le panneau sur place a raison.') : it.cents ? L('Source: Agence de mobilité durable, ', 'Source : Agence de mobilité durable, ') + esc(M?.prices) + '. ' + L('The price on the machine decides.', 'Le prix sur la borne a raison.') : L('Source: signs of the Ville de Montréal, ', 'Source : panneaux de la Ville de Montréal, ') + esc(M?.made) + '. ' + L('The sign on the street decides.', 'Le panneau dans la rue a raison.')}</span>`);
  return `<ul class="pkRules">${m.map(x => `<li>${x}</li>`).join('')}</ul><div class="btnrow npAct"><button class="primary" data-pk="go">${by() === 'car' ? L('Park here', 'Me garer ici') : L('Go there', 'Y aller')}</button>${!P.off && P.at < Date.now() + 6e5 && it.st?.until ? `<button class="ghost" data-pk="bell">🔔 ${L('Remind me', 'Me le rappeler')}</button>` : ''}</div>`;
}
const winter = () => { const k = mday(new Date()); return (k >= 1101 || k <= 415) && here()[1] > 44; };
function car() { const c = store.get('parkedCar', null), m = store.get('parkMeter', null);
  return (!c ? `<button class="wide pkHere" data-pk="here">🚗 ${L('I parked here: save my car', 'Je suis garé ici : retenir mon auto')}</button>` : '') + (window.gpsCarPhone?.row() || '') + (c ? `<div class="npCar"><b>🚗 ${L('Your car', 'Votre auto')}</b> <span class="muted">${c.live ? '📱 ' + L('told by the car phone', 'dit par le téléphone d’auto') : L('parked', 'stationnée') + ' ' + when(c.t)}${S.pos ? ' · ' + fmtD(dist(here(), [c.lng, c.lat])) : ''}${c.until ? `<br>${L('Move it before ', 'À déplacer avant ')}<b>${when(c.until)}</b>` : ''}${c.pk ? `<br>🏁 ${L('You went to ', 'Vous alliez à ')}<b>${esc(c.pk.name)}</b>` : ''}</span>${noteBox(c)}<div class="btnrow"><button class="primary" data-pk="back">${L('To my car', 'Vers mon auto')}</button>${c.pk ? `<button class="ghost" data-pk="place">🏁 ${L('To the place', 'Vers le lieu')}</button>` : ''}<button class="ghost" data-pk="forget">${L('Forget', 'Oublier')}</button></div></div>` : '')
    + (m ? `<p class="small muted">🔔 ${L('Reminder: 10 min before ', 'Rappel : 10 min avant ')}${when(m.end)} <button class="chip" data-pk="nobell">✕</button></p>` : ''); }
function paint() {
  const el = P.el; if (!el || !P.open) return; const chips = [['here', '📍', L('Around me', 'Autour de moi')]]; if (target()) chips.push(['dest', '🏁', L('At destination', 'À destination')]); for (const k in HUB) chips.push([k, HUB[k][0], L(HUB[k][1], HUB[k][2])]);
  const top = el.querySelector('.pkWhere')?.scrollLeft || 0, t = P.hub || (P.ctx === 'dest' ? target() : null), hub = P.hub || (P.ctx === 'dest' ? P.near : null), I = ranked(), list = HUB[P.ctx] && !P.hub;
  let h = car() + `<div class="pkWhere">${chips.map(([k, i, w]) => `<button data-w="${k}" aria-pressed="${P.ctx === k}"><span>${i}</span>${w}</button>`).join('')}</div>`;
  if (list) h += P.busy ? `<p class="muted small"><span class="spin"></span></p>` : !P.hubs?.length ? `<p class="muted small">${P.hubs ? L('None found near here.', 'Aucun trouvé près d’ici.') : L('This list covers Canada. Elsewhere, search the place, then tap At destination.', 'Cette liste couvre le Canada. Ailleurs, cherchez le lieu, puis touchez À destination.')}</p>` : `<p class="muted small">${L('Choose one to see the parking around it. For another one, search its name on the map first.', 'Choisissez-en un pour voir le stationnement autour. Pour un autre, cherchez d’abord son nom sur la carte.')}</p><ul id="pkHubs">${P.hubs.map((b, i) => `<li data-h="${i}"><div class="npRow"><span class="npBadge" style="--cc:#3b5bdb">${HUB[kindOf(b.k)][0]}</span><div class="npMain"><b>${esc(b.name)}</b><small class="muted">${kindOf(b.k) === 't' ? L(...HN[b.k]) + ' · ' : ''}${fmtD(b.d)}</small></div><span class="pkGo">›</span></div></li>`).join('')}</ul>`;
  else {
    h += (t?.name ? `<div class="pkAt">${P.hub ? `<button class="npIcon" data-pk="hubs" aria-label="${L('Back to the list', 'Retour à la liste')}">‹</button>` : ''}<div><b>${esc(t.name)}</b>${P.at - P.off > Date.now() + 6e4 ? `<small class="muted">${L('Arriving about ', 'Arrivée vers ')}${when(P.at)}</small>` : ''}</div></div>` : '')
      + (hub?.k === 'a' ? `<p class="small pkNote">✈️ ${L('Airports change their parking prices often and publish no list we can use.', 'Les aéroports changent souvent leurs prix de stationnement et ne publient pas de liste utilisable.')}${/^https?:\/\//.test(hub.web || '') ? ` <a href="${esc(hub.web)}" target="_blank" rel="noopener">${L('See their site', 'Voir leur site')}</a>` : ''}</p>` : hub?.k === 'h' ? `<p class="small pkNote">🏨 ${L('Ask the hotel first: many have their own parking for guests.', 'Demandez d’abord à l’hôtel : plusieurs ont un stationnement pour leurs clients.')}</p>` : '')
      + general(t ? [t.lng, t.lat] : here()) + part() + (P.off ? `<p class="small pkNote">🕐 ${L('The hours below are the local time of that city.', 'Les heures ci-dessous sont à l’heure locale de cette ville.')}</p>` : '')
      + `<div class="pkStay"><small>${L('I stay', 'Je reste')}</small>${STAY.map(m => `<button data-m="${m}" aria-pressed="${P.mins === m}">${m < 60 ? m + ' min' : m === 1440 ? L('24 h', '24 h') : m / 60 + ' h'}</button>`).join('')}</div>`
      + `<div class="seg pkSort">${[['deal', L('Best deal', 'Meilleur choix')], ['cheap', L('Cheapest', 'Moins cher')], ['near', L('Closest', 'Plus proche')]].map(([k, w]) => `<button data-s="${k}" aria-pressed="${P.sort === k}">${w}</button>`).join('')}</div><div class="pkTwo"><label class="row"><input type="checkbox" id="pkFree" ${P.freeOnly ? 'checked' : ''}> ${L('Free only', 'Gratuits')}</label><div class="pkBy" role="group" aria-label="${L('How I go there', 'Comment j’y vais')}">${Object.keys(BY).filter(k => k !== 'bike' || modeBy() === 'bike').map(k => `<button data-by="${k}" aria-pressed="${by() === k}" title="${L(BY[k][1], BY[k][2])}" aria-label="${L(BY[k][1], BY[k][2])}">${BY[k][0]}</button>`).join('')}</div></div>`;
    if (P.lines.length) h += `<p class="pkKey small">${P.src?.some(s => s[1]?.part) ? `<i style="background:#0ca5b0"></i>${L('Allowed, may be paid', 'Permis, peut-être payant')}` : `<i style="background:#12a150"></i>${L('Allowed', 'Permis')}`}<i style="background:#f59f00"></i>${L('Too short', 'Trop court')}<i style="background:#0a5cff"></i>${L('Paid', 'Payant')}<i style="background:#d93025"></i>${L('No', 'Interdit')}</p>`;
    h += P.busy ? `<p class="muted small"><span class="spin"></span> ${L('Looking for parking…', 'Recherche de stationnement…')}</p>` : !I.length ? `<p class="muted small">${P.freeOnly && P.items.length ? L('No free parking known here for this stay.', 'Aucun stationnement gratuit connu ici pour cette durée.') : navigator.onLine || P.src?.length ? L('No parking known close by.', 'Aucun stationnement connu tout près.') : L('No signal: parking here needs a connection.', 'Pas de signal : le stationnement ici demande une connexion.')}</p>`
      : `<ul id="pkList">${I.map((it, i) => { const [w, c] = tag(it); return `<li data-id="${it.id}" class="${it.id === P.sel ? 'sel' : ''}"><div class="npRow"><span class="npBadge pkP">P</span><div class="npMain"><b>${esc(it.name)}${i === 0 && P.sort === 'deal' && it.ok !== false && (it.free || it.st) && !it.may && !it.guest ? ` <i class="tag">${L('Best deal', 'Meilleur choix')}</i>` : ''}</b><small>${line(it)}</small><small class="muted">${way(it)}</small></div><div class="pkTag ${c}">${w}</div></div>${it.id === P.sel ? detail(it) : ''}</li>`; }).join('')}</ul>`;
    if (by() === 'bus' && I.length) h += `<p class="small muted">🚌 ${L('Bus times come from the timetables, wait included, if you leave now.', 'Les temps en bus viennent des horaires, attente comprise, si vous partez maintenant.')}</p>`;
    if (winter()) h += `<p class="small pkNote">❄️ ${L('Snow clearing: temporary signs win over everything shown here.', 'Déneigement : les panneaux temporaires passent avant tout ce qui est affiché ici.')}</p>`;
    h += `<p class="small muted">${P.items?.some(i => i.left != null) ? L('Free spaces are known only where a number is shown.', 'Les places libres ne sont connues que là où un nombre est affiché.') : L('Nobody publishes which spaces are empty here, so the app can’t know.', 'Personne ne publie ici quelles places sont libres : l’appli ne peut pas le savoir.')} ${L('Keep 5 m from corners and hydrants.', 'Restez à 5 m des coins de rue et des bornes-fontaines.')}</p>`;
  }
  el.innerHTML = h; el.querySelector('.pkWhere').scrollLeft = top;
}
function bind(el) {
  el.addEventListener('toggle', e => { if (e.target.matches?.('details.pkNote')) P.rulesOpen = e.target.open; }, true);
  el.addEventListener('change', e => { if (e.target.id === 'pkFree') { P.freeOnly = e.target.checked; paint(); draw(); } });
  el.addEventListener('click', e => { const b = e.target.closest('button,li,a'); if (!b || b.tagName === 'A') return; const d = b.dataset;
    if (d.w) { P.ctx = d.w; P.hub = null; look(); }
    else if (d.m) { P.mins = +d.m; store.set('parkMins', P.mins); look(); }
    else if (d.by) { P.byOf = S.mode; const wide = radius(P.hub); P.by = d.by; if (radius(P.hub) !== wide) look(); else times(); }
    else if (d.s) { P.sort = d.s; store.set('parkSort', d.s); paint(); draw(); }
    else if (d.h) { P.hub = P.hubs[+d.h]; look(); }
    else if (d.pk) act(d.pk);
    else if (d.id) select(P.sel === d.id ? null : d.id); });
}
function select(id, scroll) {
  P.sel = id; let it = P.items.find(x => x.id === id);
  if (id && !it) { it = P.lines.find(l => l.it.id === id)?.it; if (it?.st?.no) { P.sel = null; toast(`${it.name} : ${said(it.st.why)}${it.st.opens ? (it.may ? L('. This ban ends ', '. Cette interdiction finit ') : L('. Allowed from ', '. Permis dès ')) + when(it.st.opens) : ''}`, 7000); return; } if (it) P.items.push(it); }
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
  else if (k === 'forget') clearCar();
  else if (k === 'back') toCar();
  else if (k === 'place') { const c = store.get('parkedCar', null); if (c?.pk) { window.gpsNearby.close(); if (S.nav) window.gpsEndRoute(); window.gpsSetMode('foot'); window.gpsRouteTo(c.pk); } }
  else if (k === 'here') { if (!S.pos) { toast(L('Turn on location first (target button).', 'Activez d’abord la localisation (bouton cible).')); return; } saveCar(here(), {}); P.el.scrollTop = 0; P.el.querySelector('.npCar')?.scrollIntoView({ block: 'nearest' }); toast(L('Car position saved. You can add a note.', 'Position de l’auto enregistrée. Vous pouvez ajouter une note.')); }
}
function bell(t) { const m = Math.round((t - Date.now()) / MIN); if (m < 11) { toast(L('Less than 10 minutes left: too late for a reminder.', 'Moins de 10 minutes : trop tard pour un rappel.')); return; } window.gpsNearby.meter(m); paint(); }
/* Drive to the parking, and remember where the person really goes: the walk there is offered on arrival. */
async function go(it) {
  const t = P.hub || (P.ctx === 'dest' ? target() : null), far = t?.name && dist([t.lng, t.lat], [it.lng, it.lat]) > 25;
  const dest = { name: L('Parking · ', 'Stationnement · ') + it.name, addr: '', lng: it.lng, lat: it.lat, pk: far ? { name: t.name, addr: t.addr || '', lng: t.lng, lat: t.lat } : null, park: { mins: P.mins, walk: it.walk && !it.walk.about ? it.walk.m : 0, rules: it.rules || null, cents: it.cents || 0, most: it.most || 0 } };
  window.gpsNearby.close(); const nav = S.nav && S.route; if (nav && S.route.stop) S.route.stop = null;
  const m = { car: 'car', bus: 'transit' }[by()] || by(); if (!nav && S.mode !== m && !(m === 'transit' && S.mode === 'train')) window.gpsSetMode(m);
  await window.gpsRouteTo(dest, !!nav); if (dest.pk) window.gpsPlaces?.went(dest.pk); // both stay in the recent places
  if (nav && S.route?.dest === dest) window.gpsUseRoute(S.route, true);
}
// app.js: the trip has just ended by itself at its destination
function arrived(d) {
  if (!d?.park || S.mode !== 'car') return; const p = S.pos ? [S.pos.lng, S.pos.lat] : [d.lng, d.lat], s = d.park.rules && stay(d.park.rules, Date.now(), d.park.mins, d.park.cents, d.park.most);
  const until = s && !s.no ? s.until : null; saveCar(p, { until, pk: d.pk || null });
  savedCard(store.get('parkedCar', null), `${s ? s.no ? `<em class="no">${said(s.why)}</em>` : s.until ? L('By the signs we know, you can stay until ', 'Selon les panneaux connus, vous pouvez rester jusqu’à ') + `<b>${when(s.until)}</b>` + (when(s.until).endsWith('.') ? '' : '.') : L('The signs we know give no end time.', 'Les panneaux connus ne donnent pas d’heure de fin.') : ''} ${L('Read the sign before you leave the car.', 'Lisez le panneau avant de quitter l’auto.')}`, d.pk || null, until && until > Date.now() + 11 * MIN ? until : 0);
}

/* ---------------- a planned trip: is parking needed at its end? ---------------- */
const Q = { key: '', no: '' };
function routeShown(r) {
  const d = r?.dest, card = $('routeCard'); if (S.nav) return; let el = $('pkAsk');
  if (!d || S.mode !== 'car' || r.trip || window.gpsTruck?.kind) { el?.remove(); Q.key = ''; return; }
  const key = d.lng.toFixed(5) + d.lat.toFixed(5); if (key === Q.key && el) return; el?.remove(); Q.key = key;
  const home = store.get('home', null); if (key === Q.no || home && dist(home, [d.lng, d.lat]) < 90 || dist(here(), [d.lng, d.lat]) < 250) return;
  el = document.createElement('div'); el.id = 'pkAsk'; card.querySelector('.btnrow').after(el);
  if (d.park) { if (!d.pk) { el.remove(); return; } el.innerHTML = `<span class="pkP">P</span><div><b>${L('Then a walk of ', 'Puis une marche de ')}${d.park.walk || walkMin(dist([d.lng, d.lat], [d.pk.lng, d.pk.lat]))} min</b><small>${L('to ', 'vers ')}${esc(d.pk.name)} · <u>${L('see both', 'voir les deux')}</u></small></div><button type="button" class="ghost" data-q="undo">${L('Undo', 'Annuler')}</button>`; el.onclick = e => { if (e.target.closest('[data-q]')) window.gpsRouteTo(d.pk); else both([d.lng, d.lat], [d.pk.lng, d.pk.lat]); }; return; }
  el.innerHTML = `<span class="pkP">P</span><div><b>${L('Need parking there?', 'Besoin de vous garer là-bas ?')}</b><small></small></div><button type="button" class="primary" data-q="yes">${L('Yes', 'Oui')}</button><button type="button" class="ghost" data-q="no">${L('No', 'Non')}</button>`;
  el.onclick = e => { const a = e.target.closest('[data-q]')?.dataset.q; if (a === 'yes') window.gpsNearby.open('park', 'dest'); else if (a === 'no') { Q.no = key; el.remove(); toast(L('OK. If you change your mind, tap the P button.', 'D’accord. Si vous changez d’idée, touchez le bouton P.')); } };
  // looks by itself, after the route is on the screen
  setTimeout(async () => { if (Q.key !== key || !inCa([d.lng, d.lat])) return; try { const o = [d.lng, d.lat], f = await find(o, Date.now() + r.duration * 1000, P.mins, 700), it = f.items.filter(x => (x.free || x.st) && !x.may && !x.guest && !x.ev && x.ok !== false).sort((a, b) => score(a, 'deal') - score(b, 'deal'))[0]; const sm = el.querySelector('small'); if (!el.isConnected || !sm) return;
    sm.textContent = it ? `${it.free ? L('Free', 'Gratuit') : money(it.st.cost) + L(' for ', ' pour ') + dur(P.mins)}, ${walkMin(it.d)} min ${L('walk', 'à pied')} · ${it.name}` : f.items.length ? `${f.items.length} ${L('parking places close by', 'stationnements tout près')}` : ''; } catch (e) { console.warn('parking', e); } }, 900);
}

/* ---------------- two places: the parking and where the person really goes ----------------
   On the trip both have a sign, with the walk between them. Once parked, the car and the place stay in memory (parkedCar.pk) and on the
   map; when the person comes back to the app away from the car, or walks away from the place, the way to the car is offered. */
const signs = {}; let walkKey = '', walkGen = 0;
function sign(k, p, icon, label) {
  const m = signs[k], key = p && [p.lng, p.lat, label].join(); if ((m?.key || null) === (key || null)) return; m?.mk.remove(); delete signs[k]; if (!p) return;
  const el = document.createElement('div'); el.className = 'pkSign ' + k; el.innerHTML = `<b>${icon}</b><span>${esc(label)}</span>`; if (k === 'park') el.addEventListener('click', () => window.gpsNearby.open('park', S.route ? 'dest' : 'here'));
  signs[k] = { key, mk: new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, k === 'park' ? -10 : 0] }).setLngLat([p.lng, p.lat]).addTo(map) };
}
let walkLine = null;
function drawWalk() { try { if (!map.getSource('pkwalk')) { if (!walkLine) return; map.addSource('pkwalk', { type: 'geojson', data: fc([]) }); map.addLayer({ id: 'pk-walk', type: 'line', source: 'pkwalk', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#e0459b', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3, 18, 7], 'line-dasharray': [0, 1.8] } }); } map.getSource('pkwalk').setData(walkLine ? { type: 'Feature', properties: {}, geometry: walkLine } : fc([])); } catch { /* the style is still loading */ } }
async function walkTo(a, b) { // the real footpath between two points, drawn as dots; without an answer nothing is drawn
  const key = a ? [a, b].flat().map(v => v.toFixed(4)).join() : ''; if (key === walkKey) return; walkKey = key; const g = ++walkGen; if (walkLine) { walkLine = null; drawWalk(); } if (!a) return null;
  try { const j = await (await fetch(`https://routing.openstreetmap.de/routed-foot/route/v1/driving/${a.join()};${b.join()}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(12000) })).json(); if (g !== walkGen || j.code !== 'Ok') return null; walkLine = j.routes[0].geometry; drawWalk(); return j.routes[0]; } catch { if (g === walkGen) walkKey = 'retry'; return null; }
}
/* One place saves the car: by the button, on arrival, or by itself when a drive ends (auto). The note is the person's own words. */
function saveCar(p, more) { store.set('parkedCar', { lng: p[0], lat: p[1], t: Date.now(), ...more }); B.seen = true; B.place = false; B.stop = null; store.set('carLast', null); window.gpsNearby.carMark(); if (P.open) paint(); }
const noteBox = c => `<label class="pkNoteBox"><span>✏️</span><input type="text" maxlength="80" enterkeyhint="done" autocomplete="off" placeholder="${L('Note: level, row, by the red door…', 'Note : étage, rangée, près de la porte rouge…')}" value="${esc(c?.note || '')}"></label>`;
document.addEventListener('input', e => { if (!e.target.closest?.('.pkNoteBox')) return; const c = store.get('parkedCar', null); if (c) { c.note = e.target.value.trim(); store.set('parkedCar', c); } });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest?.('.pkNoteBox')) { e.target.blur(); toast(L('Note saved.', 'Note enregistrée.')); } });
function savedCard(c, words, walk, bellAt) { // "Car position saved", after an arrival or a drive that ended
  $('pkDone')?.remove(); const el = document.createElement('div'); el.id = 'pkDone'; el.className = 'card'; el.setAttribute('role', 'status');
  el.innerHTML = `<b>🅿️ ${L('Car position saved', 'Position de l’auto enregistrée')}</b><p class="small">${words}</p>${noteBox(c)}<div class="btnrow">${walk ? `<button class="primary" data-a="walk">🚶 ${esc(walk.name)}</button>` : ''}${bellAt ? `<button class="ghost" data-a="bell">🔔 ${L('Remind me', 'Me le rappeler')}</button>` : ''}${walk ? '' : `<button class="ghost" data-a="undo">${L('Do not save', 'Ne pas enregistrer')}</button>`}<button class="ghost" data-a="x">${L('Close', 'Fermer')}</button></div>`;
  el.addEventListener('click', e => { const a = e.target.closest('button')?.dataset.a; if (a === 'bell') { bell(bellAt); e.target.closest('button').remove(); } else if (a) { el.remove(); if (a === 'undo') clearCar(); if (a === 'walk') { window.gpsSetMode('foot'); window.gpsRouteTo(walk); } } });
  document.body.appendChild(el); return el;
}
/* The end of a drive. The spot is the last good one before the car stood still, so a garage without signal keeps its entrance. It counts
   as parked after 3 minutes still, when the person then walks off, or when the app is opened again later. Not at home. */
function endOfDrive(me, v, now) {
  if (S.mode !== 'car') { return; } const good = (S.pos.acc || 99) < 40;
  if (v > 4) { B.fast = (B.fast || 0) + 1; B.stop = null; if (B.fast >= 8 && good && now - (B.kept || 0) > 5000) { B.kept = now; store.set('carLast', { lng: me[0], lat: me[1], t: now }); } return; }
  const l = store.get('carLast', null); if (!l || now - l.t > DAY) return; const h = store.get('home', null), away = dist(me, xy(l));
  if (away > 1500 || h && dist(h, xy(l)) < 120) { if (now - l.t > 60e3) store.set('carLast', null); return; }
  if (!B.fast) { // opened again after the drive: the app was closed when the car stopped
    if (now - l.t < 5 * MIN) return; saveCar(xy(l), { t: l.t, auto: true, about: true }); B.seen = false; return; }
  if (!B.stop) { if (v < 1.2) B.stop = { p: good ? me.slice() : xy(l), t: now }; return; }
  const d = dist(me, B.stop.p), walked = d > 35 && d < 400 && v < 2.6 && now - B.stop.t > 25e3;
  if (d <= 35 && now - B.stop.t < 3 * MIN || d > 35 && !walked || S.nav) return;
  const p = B.stop.p; B.fast = 0; saveCar(p, { auto: true }); const el = savedCard(store.get('parkedCar', null), L('Kelali OS saved it by itself. Add a note if the place is hard to find.', 'Kelali OS l’a enregistrée toute seule. Ajoutez une note si l’endroit est difficile à retrouver.'));
  setTimeout(() => { if (!el.contains(document.activeElement)) el.remove(); }, 25e3);
}
const B = { hid: 0, seen: false, no: store.get('carNo', 0), at: 0, drove: 0, last: null, place: false, el: null, shown: false };
const xy = p => [p.lng, p.lat];
function offer() { // is the car worth offering now? returns metres, or 0
  const c = store.get('parkedCar', null); if (!c || !S.pos || S.nav || S.route || S.place || P.open || $('pkDone') || (S.pos.spd || 0) > 3 || Date.now() - c.t > 3 * DAY || (S.pos.acc || 0) > 150) return 0;
  if (c.live) { if (window.gpsCarPhone?.moved) return 0; const h = store.get('home', null); if (h && dist(h, xy(c)) < 150) return 0; } // the car phone tells the place also at home: nothing to offer there
  const d = dist(here(), xy(c)); return d > 80 && d < 60e3 ? d : 0;
}
function hideBack() { if (B.el) { B.el.remove(); B.el = null; walkTo(null); } }
async function showBack(d) {
  const c = store.get('parkedCar', null), el = document.createElement('div'), foot = d < 3000; hideBack(); B.el = el; B.shown = true; el.id = 'pkBack'; el.className = 'card'; el.setAttribute('role', 'status');
  const g = guess(d, 'foot'), write = x => { el.innerHTML = `<b>🚗 ${L('Back to your car?', 'Retour à votre auto ?')}</b><p class="small">${foot ? `🚶 ${tm(x)} · ${fmtD(x.d)}` : `${fmtD(d)} ${L('away', 'd’ici')}`} · ${L('parked', 'stationnée')} ${when(c.t)}${c.until ? `<br>${c.until > Date.now() ? L('Move it before ', 'À déplacer avant ') : `<em>${L('It had to move before ', 'Elle devait partir avant ')}</em>`}<b>${when(c.until)}</b>` : ''}${c.about ? `<br>${L('About here: the app was closed when you stopped', 'Endroit approximatif : l’appli était fermée à l’arrêt')}` : ''}${c.note ? `<br>✏️ <b>${esc(c.note)}</b>` : ''}</p><div class="btnrow"><button class="primary" data-a="go">${L('Show me the way', 'Me guider')}</button><button class="ghost" data-a="no">${L('Not now', 'Pas maintenant')}</button></div><button class="pkGone" data-a="gone">${L('My car is not there any more', 'Mon auto n’est plus là')}</button>`; };
  write(g); el.addEventListener('click', e => { const a = e.target.closest('button')?.dataset.a; if (!a) return; B.no = Date.now(); store.set('carNo', B.no); hideBack(); if (a === 'go') toCar(); else if (a === 'gone') clearCar(); }); document.body.appendChild(el);
  if (!S.free) both(here(), xy(c), el);
  if (foot) { const w = await walkTo(here(), xy(c)); if (w && B.el === el) write({ m: Math.max(1, Math.round(w.duration / 60)), d: w.distance, k: 'foot' }); }
}
function both(a, b, el) { // the two places together, in the part of the map that the cards leave free
  const t = [el, $('sheet')].filter(x => x && !x.hidden && x.offsetHeight).map(x => x.getBoundingClientRect().top), low = innerWidth < 760 ? innerHeight - Math.min(innerHeight - 20, ...t) : 40, bb = new maplibregl.LngLatBounds(a, a); bb.extend(b); window.gpsNearby.unfollow();
  try { map.fitBounds(bb, { padding: { top: 150, bottom: Math.min(low + 25, innerHeight - 260), left: innerWidth < 760 ? 60 : 400, right: 130 }, maxZoom: 17, pitch: 0, duration: 900 }); } catch {}
}
function clearCar() { store.set('parkedCar', null); window.gpsNearby.meter(0); window.gpsNearby.carMark(); if (P.open) paint(); }
function toCar() { const c = store.get('parkedCar', null); if (!c) return; const d = S.pos ? dist(here(), xy(c)) : 0; window.gpsNearby.close(); if (S.nav) window.gpsEndRoute(); window.gpsSetMode(d < 3000 ? 'foot' : 'transit'); window.gpsRouteTo({ name: L('Your car', 'Votre auto'), lng: c.lng, lat: c.lat }); }
function tick() {
  const r = S.route?.dest, c = store.get('parkedCar', null), now = Date.now(), trip = r?.park ? r : null;
  // the signs
  sign('park', trip, 'P', trip ? trip.name.replace(/^[^·]*· /, '') : ''); const pk = trip ? trip.pk : c?.pk && !(r && dist(xy(r), xy(c.pk)) < 40) ? c.pk : null; sign('goal', pk, '🏁', pk?.name || '');
  if (trip?.pk) walkTo(xy(trip), xy(trip.pk)); else if (!B.el) walkTo(null);
  if (!S.pos) return; const me = here(), v = S.pos.spd || 0;
  // the trip was ended by hand, on the parking: the car is there too
  if (B.last && !S.route && v < 2 && dist(me, xy(B.last)) < 70 && !$('pkDone') && S.mode === 'car') { const d = B.last; B.last = null; arrived(d); return; } B.last = S.nav && trip || (S.route ? null : B.last && dist(me, xy(B.last)) < 200 ? B.last : null);
  if (!c) { hideBack(); endOfDrive(me, v, now); return; }
  // driving away from where it was parked: it is not there any more
  const dc = dist(me, xy(c)); if (dc < 50) B.at = now;
  if (S.mode === 'car' && v > 5 && dc > 60 && now - B.at < 180e3 && now - c.t > 60e3) { hideBack(); clearCar(); B.fast = 0; return; }
  // the drive began while the app was closed: a long real drive in car mode takes the car along too
  B.run = S.mode === 'car' && v > 5 && dc > 300 ? (B.run || 0) + 1 : 0; if (B.run > (S.nav ? 10 : 60)) { hideBack(); clearCar(); B.fast = 0; B.run = 0; return; }
  // leaving the place on foot
  let left = false; if (c.pk) { const dp = dist(me, xy(c.pk)); if (dp < 60) B.place = true; else if (B.place && dp > 90) { B.place = false; left = true; } }
  if (B.el) { if (!offer()) hideBack(); return; }
  if (left) B.seen = false;
  if (!B.seen && offer()) { if (!left && now - B.no < 30 * MIN) { B.seen = true; return; } if (++B.hid < 2) return; B.hid = 0; B.seen = true; showBack(offer()); }
}
setInterval(tick, 1000); let hidAt = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) hidAt = Date.now(); else if (hidAt && Date.now() - hidAt > 5 * MIN) B.seen = false; });

/* ---------------- on the map ---------------- */
const SRC = 'gpspark', COL = ['match', ['get', 's'], 'ok', '#12a150', 'may', '#0ca5b0', 'short', '#f59f00', 'pay', '#0a5cff', '#d93025'], fc = f => ({ type: 'FeatureCollection', features: f }); let drawn = false;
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
map.on('style.load', () => setTimeout(() => { draw(); drawWalk(); }, 500));
for (const id of ['pk-pill', 'pk-dot', 'pk-line']) { map.on('click', id, e => { const f = e.features?.[0]?.properties?.id; if (f && P.open && !e.pkDone) { e.pkDone = true; if (P.tapped !== e.originalEvent) { P.tapped = e.originalEvent; select(f, true); } } }); map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; }); }
function frame() { if (S.nav || !P.open) return; const I = ranked().slice(0, 6), o = P.o; if (!o) return; const b = new maplibregl.LngLatBounds(o, o); for (const it of I) b.extend([it.lng, it.lat]); window.gpsNearby.unfollow(); try { map.fitBounds(b, { padding: window.gpsNearby.pad(), maxZoom: 17, duration: 900 }); } catch {} }

/* ---------------- from tools.js ---------------- */
window.gpsParking = {
  show(el, ctx) { if (P.el !== el) { P.el = el; bind(el); } P.open = true; P.hub = null; P.ctx = ctx || (S.route || S.place ? 'dest' : 'here'); if (P.ctx === 'dest' && !target()) P.ctx = 'here'; look(); },
  hide() { if (!P.open) return; P.open = false; P.gen++; P.items = []; P.lines = []; draw(); },
  look, routeShown, arrived, stay, back: () => { const c = S.pos && store.get('parkedCar', null), d = c && Date.now() - c.t < 3 * DAY ? dist(here(), xy(c)) : 0; return d > 80 && d < 60e3; }, // true while the car waits elsewhere (places.js then does not ask "Going home?")
  find, said, state: P
};
const fab = document.createElement('button'); fab.id = 'btnPark'; fab.className = 'fab'; fab.title = L('Parking helper', 'Aide au stationnement'); fab.setAttribute('aria-label', fab.title); fab.innerHTML = '<b>P</b>';
$('tools').insertBefore(fab, $('btnNear')?.nextSibling || $('btnLocate')); fab.addEventListener('click', () => (P.open ? window.gpsNearby.close() : window.gpsNearby.open('park')));
})();
