/* GPS OS closures and road works outside the Québec 511 service (traffic.js), all official, free and without a key for the driver:
   - Ville de Québec (live, twice an hour here) and Ville de Montréal (street permits, daily) and Ontario 511 (highways, live): the small copy made by
     factory/gps-roads on the branch "road-closures".
   - British Columbia: DriveBC's Open511 service, asked directly.
   Each one is asked only when the map or the trip is there. What can't be read is left as it was: a road list never holds a trip.
   The same small copy carries the TomTom switch: with "tomtom": false, no device uses TomTom any more, also with a key. */
(() => {
'use strict';
const COPY = 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/road-closures/roads.json';
const BC = 'https://api.open511.gov.bc.ca/events?status=ACTIVE&limit=500&format=json&event_type=CONSTRUCTION,INCIDENT';
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const L = (en, fr) => window.gpsL ? window.gpsL(en, fr) : en;
const COMPASS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
const T = {
  closed: () => L('Road closed', 'Rue fermée'), alt: () => L('One lane, traffic takes turns', 'Circulation en alternance'), lane: () => L('Lane closed', 'Voie fermée'),
  barred: () => L('Street closed for works, says the city permit', 'Rue barrée pour travaux, selon le permis de la Ville'), part: () => L('Part of the highway closed', 'Une partie de l’autoroute fermée'), works: () => L('Road works', 'Travaux'), slow: () => L('Incident on the road', 'Incident sur la route')
};
/* one shape for every place: { kind, pen (seconds), id, coords, title, text, src } and, where known:
   soft = not sure: gone around, never counted in the time, brg = only this way (degrees), point = one place instead of a line, street = only on a street with this name, reach = how far from the point the road may be (metres) */
const clock = (d, tz) => { // [day 0-6, minutes] at that place, whatever the clock of the device says
  try { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
    return [['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), +p.hour * 60 + +p.minute]; } catch { return [d.getDay(), d.getHours() * 60 + d.getMinutes()]; }
};
const within = (m, a, b) => a <= b ? m >= a && m < b : m >= a || m < b;
const bearing = c => { const a = c[0], b = c[c.length - 1]; return (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360; };

function quebecCity(list, now) {
  return (list || []).filter(x => !x.e || x.e > now).map(x => ({ kind: x.k === 'closed' ? 'closed' : 'lane', pen: { closed: 3600, alt: 120, lane: 45 }[x.k], id: 'v' + x.i, coords: x.c, title: T[x.k]() + (x.n ? ' · ' + x.n : ''), text: x.x, src: 'Ville de Québec', ...(x.w ? { brg: bearing(x.c) } : {}) }));
}
function montreal(list, now) {
  const [day, min] = clock(new Date(now), 'America/Toronto');
  return (list || []).filter(x => { const h = x.h ? x.h[day] : 1; return x.s <= now && x.e > now && h && (h === 1 || within(min, h[0], h[1])); })
    // a permit says the street may be closed: worth going around when the other way is close, never called "closed ahead"
    .map(x => ({ kind: x.k === 'barred' ? 'lane' : 'works', pen: x.k === 'barred' ? 480 : 40, id: x.i, coords: [x.c, x.c], point: true, street: x.n, ...(x.k === 'barred' ? { soft: true } : {}), title: T[x.k]() + ' · ' + x.n, text: x.x, src: 'Ville de Montréal' }));
}
function ontario(list, now) { // Ontario 511: mostly one point and a direction on a provincial highway
  const [day, min] = clock(new Date(now), 'America/Toronto'), P = { closed: 3600, maybe: 120, lane: 60, slow: 90, works: 20 };
  return (list || []).filter(x => P[x.k] && x.s <= now && !(x.e && x.e < now) && (!x.h || x.h[day].some(([a, b]) => min >= a && min < b)))
    .map(x => ({ kind: x.k === 'closed' ? 'closed' : x.k === 'maybe' || x.k === 'lane' ? 'lane' : 'works', pen: P[x.k], id: x.i, coords: x.c.length > 1 ? x.c : [x.c[0], x.c[0]], ...(x.c.length > 1 ? {} : { point: true, street: x.n, reach: 45 }), ...(x.w == null ? {} : { brg: x.w }), ...(x.k === 'maybe' ? { soft: true } : {}),
      title: T[x.k === 'maybe' ? 'part' : x.k]() + ' · ' + x.n, text: x.x, src: 'Ontario 511' }));
}
const to24 = (h, m, ap) => (+h % 12 + (/p/i.test(ap) ? 12 : 0)) * 60 + +m;
const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
function workDay(s, d) { // "weekdays" · "every day" · "Monday to Thursday and Sunday" · "Tuesday and Wednesday"
  const x = String(s || '').toLowerCase(); if (/weekdays/.test(x)) return d > 0 && d < 6; if (/weekend/.test(x)) return d === 0 || d === 6;
  let any = false, ok = false, y = x;
  for (const m of x.matchAll(/(\w+day) to (\w+day)/g)) { const a = WEEK.indexOf(m[1]), b = WEEK.indexOf(m[2]); if (a < 0 || b < 0) continue; any = true; ok ||= a <= b ? d >= a && d <= b : d >= a || d <= b; y = y.replace(m[0], ''); }
  for (const m of y.matchAll(/\w+day/g)) { const a = WEEK.indexOf(m[0]); if (a >= 0) { any = true; ok ||= a === d; } }
  return any ? ok : true;
}
// DriveBC tells the hours of the day only in words: "From 10:00 PM to 6:00 AM PDT the next day, weekdays."
function bcNow(text, now) {
  let any = false; const [day, min] = clock(new Date(now), 'Etc/GMT+7'); // BC stays 7 hours behind UTC all year since 2026 (its feed says -07:00 in December); an older phone may still turn its clock back
  for (const m of String(text).matchAll(/From (\d+):(\d+) ([AP]M) to (\d+):(\d+) ([AP]M)(?: [A-Z]{2,4})?( the next day)?,? ?([^.]*)\./g)) {
    any = true; const a = to24(m[1], m[2], m[3]), b = to24(m[4], m[5], m[6]);
    if (a < b ? workDay(m[8], day) && min >= a && min < b : min >= a ? workDay(m[8], day) : min < b && workDay(m[8], (day + 6) % 7)) return true;
  }
  return !any;
}
function thin(c) { // a mountain road comes with a thousand points: one every 25 m is enough here
  if (c.length < 60) return c; const o = [c[0]];
  for (const p of c) { const q = o[o.length - 1]; if (Math.hypot((p[0] - q[0]) * 70000, (p[1] - q[1]) * 111000) >= 25) o.push(p); }
  const e = c[c.length - 1]; if (o[o.length - 1] !== e) o.push(e); return o;
}
function britishColumbia(events, now) {
  const out = [];
  for (const e of events || []) {
    const g = e.geography, r = (e.roads || [])[0] || {}, x = e.description || '', from = r.from || '';
    if (!g || !/LineString|^Point/.test(g.type) || g.type === 'MultiLineString' || /ferry/i.test(r.name + from)) continue;
    const iv = e.schedule?.intervals; if (iv?.length && !iv.some(i => { const [a, b] = i.split('/'); const s = Date.parse(a + (/Z|[+-]\d\d:/.test(a) ? '' : 'Z')), t = b ? Date.parse(b + (/Z|[+-]\d\d:/.test(b) ? '' : 'Z')) : Infinity; return !(s > now) && !(t < now); })) continue;
    const on = bcNow(x, now), pt = g.type === 'Point', big = e.severity === 'MAJOR';
    let k = null, pen = 0;
    if (e.roads?.some(q => q.state === 'CLOSED') && /traffic (will be |is )?shifted|one lane open|single lane/i.test(x)) { if (!on) continue; k = 'lane'; pen = 120; } // "closed", yet the cars go on beside it
    else if (e.roads?.some(q => q.state === 'CLOSED')) { if (!on) continue; k = 'closed'; pen = 3600; }
    else if (!on) continue; // the crew is not there now
    else if (/alternating/i.test(x)) { k = 'lane'; pen = 180; }
    else if (/closed intermittently|closed to all traffic|remains closed|road closed/i.test(x)) { k = 'lane'; pen = 480; } // the words and the state disagree
    else if (/lanes? (closed|blocked)|lane closures/i.test(x)) { k = 'lane'; pen = big ? 120 : 60; }
    else if (/shoulder|rest area/i.test(x)) continue;
    else { k = 'works'; pen = big ? 90 : 20; }
    const c = pt ? [g.coordinates, g.coordinates] : thin(g.coordinates), name = r.name === 'Other Roads' ? from : r.name || from, h = COMPASS[r.direction];
    out.push({ kind: k, pen, id: 'b' + e.id, coords: c, title: (k === 'closed' ? T.closed() : k === 'lane' ? (pen === 180 ? T.alt() : pen === 480 ? T.works() : T.lane()) : e.event_type === 'INCIDENT' ? T.slow() : T.works()) + (name ? ' · ' + name : ''),
      ...(pen === 480 ? { soft: true } : {}), text: x.split(/ Last update:/)[0].slice(0, 500), src: 'DriveBC', ...(pt ? { point: true, street: name } : {}), ...(h != null ? { brg: h } : {}) });
  }
  return out;
}

const PLACES = [
  { id: 'qc', box: [-71.62, 46.70, -71.10, 47.00], from: 'copy', make: quebecCity },
  { id: 'mtl', box: [-73.99, 45.39, -73.46, 45.72], from: 'copy', make: montreal },
  { id: 'on', box: [-95.2, 41.6, -74.3, 56.9], from: 'copy', make: ontario },
  { id: 'bc', box: [-139.1, 48.2, -114.0, 60.0], from: 'bc', make: britishColumbia }
];
const src = { copy: { every: 6 * 60e3, old: 864e5, t: 0, v: null }, bc: { every: 8 * 60e3, old: 6 * 36e5, t: 0, v: null } };
const meet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
function read(k) {
  const s = src[k]; if (s.busy) return s.busy;
  if (Date.now() - s.t < s.every || !navigator.onLine || Date.now() - (s.tried || 0) < 60e3) return Promise.resolve();
  s.tried = Date.now();
  return s.busy = (async () => {
    const r = await fetch(k === 'copy' ? COPY : BC, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(k + ' ' + r.status);
    const j = await r.json(), was = s.v || {};
    if (k === 'copy') { s.v = { qc: j.qc || was.qc, mtl: j.mtl || was.mtl, on: Date.now() - j.t < 4 * 36e5 ? j.on || was.on : null } /* accidents of this morning are no news */; if (typeof j.tomtom === 'boolean') tomtom(j.tomtom); if (Date.now() - j.t > s.old) s.v = { mtl: s.v.mtl }; }
    else if (Array.isArray(j.events)) s.v = { bc: j.events }; else throw new Error('bc: not the list expected');
    s.t = Date.now();
  })().catch(e => console.warn('road closures:', e.message)).finally(() => { s.busy = null; });
}
const made = {};
function feats(box) { // what is known now for this part of the map
  const now = Date.now(), out = [];
  for (const p of PLACES) {
    if (!meet(p.box, box)) continue; const s = src[p.from], v = s.v?.[p.id]; if (!v || now - s.t > s.old) continue;
    const m = made[p.id]; if (!m || m.v !== v || now - m.t > 60e3) made[p.id] = { v, t: now, f: p.make(v, now) };
    out.push(...made[p.id].f);
  }
  return out;
}
async function load(box) { await Promise.all([...new Set(PLACES.filter(p => meet(p.box, box)).map(p => p.from))].map(read)); return feats(box); }

/* ---------- the TomTom switch ---------- */
let on = store.get('ttAllowed', true) !== false;
function tomtom(v) { if (v === on) return; on = v; store.set('ttAllowed', v); window.dispatchEvent(new Event('gps-tomtom')); }
// a device with a key asks for the switch at each start and twice an hour, wherever it is
const look = () => { if (store.get('ttKey', '')) { src.copy.t = 0; read('copy'); } };
setTimeout(look, 1500); setInterval(look, 30 * 60e3);

window.gpsRoads = { load, feats, get tomtom() { return on; }, _t: { quebecCity, montreal, ontario, britishColumbia, bcNow, workDay, tomtom, src } };
})();
