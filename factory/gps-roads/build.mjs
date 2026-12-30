/* The road closures that phones can't read directly from the source, made small, for GPS OS (gps-os/roadinfo.js).
   - Ville de Québec: official WZDx feed, live, CC BY 4.0. Its server lets no web page read it, so this copy is needed.
   - Ville de Montréal: street permits, new every day, CC BY 4.0. The city gives the middle of the closed piece, its street and its
     hours, not its line. A permit is not proof that the street is closed right now, so the app avoids it without calling it closed.
   - Ontario 511: provincial highways, live. Its server wants a free key, kept as the repository secret ON511_KEY: only this workflow
     uses it, no phone ever has it. Never print an address of this service: the key is in it.
   - "tomtom": the quick switch. false in switch.json = every GPS OS stops using TomTom at its next look, also with a key.
   usage: node build.mjs out-folder [saved feed for tests] */
import fs from 'node:fs';
const here = new URL('.', import.meta.url), out = process.argv[2] || 'out', test = process.argv[3];
const QC = 'https://quebec.gewi.com/wzdx4waze/pull';
const MTL = 'https://donnees.montreal.ca/api/3/action/datastore_search?limit=5000&resource_id=', PERMITS = 'cc41b532-f12d-40fb-9f55-eb58c9a2b12b', IMPACTS = 'a2bc8014-488c-495d-941b-e7ae1999d1bd';
const COMPASS = { northbound: 0, eastbound: 90, southbound: 180, westbound: 270 };
const r5 = x => Math.round(x * 1e5) / 1e5;

export function quebecCity(j) {
  const list = [];
  for (const f of j.features || []) {
    const p = f.properties || {}, c = f.geometry?.type === 'LineString' ? f.geometry.coordinates : null;
    if (p.event_type !== 'work-zone' || !c || c.length < 2 || /cancel|completed/.test(p.event_status)) continue;
    const kind = p.vehicle_impact === 'all-lanes-closed' ? 'closed' : p.vehicle_impact === 'alternating-one-way' ? 'alt' : p.vehicle_impact === 'some-lanes-closed' ? 'lane' : null;
    if (!kind || p.event_status !== 'active') continue; // "active" follows the hours of the day; planned work is told on its day
    const a = c[0], b = c[c.length - 1], h = (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360, want = COMPASS[p.direction];
    const oneWay = want != null && Math.abs((h - want + 540) % 360 - 180) < 90; // the line runs the way the cars do
    list.push({ i: f.id, k: kind, w: oneWay ? 1 : 0, n: (p.road_names || [])[0] || '', x: String(p.description || '').slice(0, 400), e: Date.parse(p.end_date) || 0, c: c.map(q => [r5(q[0]), r5(q[1])]) });
  }
  return list;
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], mins = t => { const m = /^(\d+):(\d+)/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export function montreal(permits, impacts, now = Date.now()) {
  const list = [], by = new Map(permits.map(p => [p.id, p])), done = new Set();
  for (const m of impacts) {
    const p = by.get(m.id_request), kind = m.streetimpacttype === 'Rue barrée' ? 'barred' : /circulation/.test(m.streetimpacttype) && m.isarterial === 't' ? 'lane' : null;
    if (!p || !kind || !+p.longitude || !+p.latitude) continue;
    // one point for the whole permit: it belongs to the piece named in the permit
    if (plain(p.occupancy_name).split(' entre ')[0] !== plain(m.shortname) || done.has(p.id)) continue;
    const s = Date.parse(p.duration_start_date), e = Date.parse(p.duration_end_date); if (!(e > now) || s > now + 2 * 864e5) continue;
    done.add(p.id);
    const h = DAYS.map(d => { const g = k => p[`duration_days_${d}_${k}`]; if (g('active') !== 't') return 0; const a = mins(g('start_time')), b = mins(g('end_time')); return g('all_day_round') === 't' || a == null || b == null ? 1 : [a, b]; });
    list.push({ i: 'm' + p.id, k: kind, n: m.shortname, x: `${m.name}, ${m.fromname} / ${m.toname}`, l: Math.round(+m.length || 0), s, e, ...(h.every(x => x === 1) ? {} : { h }), c: [r5(+p.longitude), r5(+p.latitude)] });
  }
  return list;
}
// Ontario says the hours in words: "Sun-Thurs: 21:00-06:00, Some lanes may be open during this period. Fri: 21:00-08:00". One [from, to] list per day, or null when none is told
export function ontarioHours(text) {
  const week = Array.from({ length: 7 }, () => []); let any = false;
  const day = s => DAYS.indexOf(s.slice(0, 3).toLowerCase());
  for (const m of String(text || '').matchAll(/((?:all days|every ?day|daily|weekdays|weekends?|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?(?:\s*(?:-|to|,|&|and)\s*(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?)*))\s*:?\s*(\d{1,2}:\d\d)\s*(?:-|to)\s*(\d{1,2}:\d\d)/gi)) {
    const w = m[1].toLowerCase(), a = mins(m[2]), b = mins(m[3]) % 1440, on = new Set();
    if (/all|every|daily/.test(w)) DAYS.forEach((_, i) => on.add(i)); else if (/weekday/.test(w)) [1, 2, 3, 4, 5].forEach(i => on.add(i)); else if (/weekend/.test(w)) [0, 6].forEach(i => on.add(i));
    else for (const q of w.split(/,|&|and/)) { const e = q.split(/-|to/).map(x => day(x.trim())).filter(x => x >= 0); if (!e.length) continue; for (let i = e[0]; ; i = (i + 1) % 7) { on.add(i); if (i === e[e.length - 1]) break; } }
    if (on.size) any = true;
    for (const i of on) { if (a === b) week[i].push([0, 1440]); else if (a < b) week[i].push([a, b]); else { week[i].push([a, 1440]); if (b) week[(i + 1) % 7].push([0, b]); } }
  }
  return any ? week : null;
}
const WAY = { northbound: 0, eastbound: 90, southbound: 180, westbound: 270 };
function unpack(s) { // Google's packed line
  const o = []; let i = 0, y = 0, x = 0; const n = () => { let r = 0, k = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << k; k += 5; } while (b >= 32 && i < s.length); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { y += n(); x += n(); o.push([r5(x / 1e5), r5(y / 1e5)]); } return o;
}
function thin(c, far = 10) { // the same line with fewer points, never more than 10 m beside the real one
  const kx = Math.cos(c[0][1] * Math.PI / 180) * 111320, keep = new Set([0, c.length - 1]), todo = [[0, c.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(), dx = (c[b][0] - c[a][0]) * kx, dy = (c[b][1] - c[a][1]) * 110540, l = dx * dx + dy * dy || 1; let d = far, at = -1;
    for (let i = a + 1; i < b; i++) { const x = (c[i][0] - c[a][0]) * kx, y = (c[i][1] - c[a][1]) * 110540, f = Math.max(0, Math.min(1, (x * dx + y * dy) / l)), h = Math.hypot(x - f * dx, y - f * dy); if (h > d) { d = h; at = i; } }
    if (at > 0) { keep.add(at); todo.push([a, at], [at, b]); }
  }
  return c.filter((_, i) => keep.has(i));
}
const clock = ms => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map(x => [x.type, x.value])); return p.hour + ':' + p.minute; };
export function ontario(events, now = Date.now()) {
  const list = [];
  for (const v of events) {
    const s = v.StartDate * 1000 || 0, e = v.PlannedEndDate * 1000 || 0, x = [v.Description, v.Comment, v.Impact].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!+v.Latitude || !+v.Longitude || (e && e < now) || s > now + 2 * 864e5) continue;
    // lanes "alternating" here means that which lanes are closed changes, not that cars take turns
    let w = WAY[String(v.DirectionOfTravel).toLowerCase()];
    const what = `${v.LanesAffected || ''} ${v.Description || ''}`, all = v.IsFullClosure === true || /all lanes closed/i.test(what);
    const part = /express|collector|core/i.test(what) || (w == null && !/^(both|all|unknown)/i.test(v.DirectionOfTravel || 'all')); // only one part of the highway: the cars can go on in the other one
    const kind = /\bramp/i.test(v.Description || '') ? null /* a ramp: its point lies on the highway, which is open */ : all ? (part ? 'maybe' : 'closed') : /shoulder/i.test(v.LanesAffected || '') ? null : /lane/i.test(v.LanesAffected || '') ? 'lane' : v.EventType === 'accidentsAndIncidents' ? 'slow' : 'works';
    if (!kind) continue;
    const c = v.EncodedPolyline ? thin(unpack(v.EncodedPolyline)) : [];
    // "Nightly" and "Daily" work goes from the hour it starts on the first day to the hour it ends on the last day
    const h = ontarioHours(v.Comment) || (/^(nightly|daily)/i.test(v.Description || '') && s && e ? ontarioHours(`daily ${clock(s)}-${clock(e)}`) : null);
    if (c.length > 1 && w != null) { // which way the road really runs in the middle of the line
      const i = c.length >> 1, a = c[i - 1], b = c[i], g = (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360; w = Math.round(Math.abs((g - w + 540) % 360 - 180) <= 90 ? g : (g + 180) % 360);
    }
    list.push({ i: 'o' + v.ID, k: kind, n: v.RoadwayName || '', x: x.slice(0, 300), s, e, ...(w == null ? {} : { w }), ...(h ? { h } : {}), c: c.length > 1 ? c : [[r5(+v.Longitude), r5(+v.Latitude)]] });
  }
  return list;
}
const get = async u => { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(new URL(u).hostname + ' ' + r.status); return r.json(); };

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const s = JSON.parse(fs.readFileSync(new URL('switch.json', here), 'utf8'));
  const o = { t: Date.now(), tomtom: s.tomtom !== false, qc: null, mtl: null, on: null }, bad = []; // null = not known now: the app keeps what it had
  try {
    const j = test ? JSON.parse(fs.readFileSync(test, 'utf8')) : await get(QC);
    if (j.type !== 'FeatureCollection' || !Array.isArray(j.features)) throw new Error('not the list expected');
    if (!test && !(Date.now() - Date.parse(j.road_event_feed_info?.update_date) < 2 * 864e5)) throw new Error('older than two days');
    o.qc = quebecCity(j); console.log('Ville de Québec:', o.qc.length, 'of', j.features.length);
  } catch (e) { bad.push('Ville de Québec: ' + e.message); }
  try {
    const [p, i] = (await Promise.all([get(MTL + PERMITS), get(MTL + IMPACTS)])).map(j => j.result.records);
    if (!p.length || !i.length) throw new Error('empty list');
    o.mtl = montreal(p, i); console.log('Montréal:', o.mtl.length, 'of', i.length);
  } catch (e) { bad.push('Montréal: ' + e.message); }
  if (process.env.ON511_KEY) try {
    const j = await get('https://511on.ca/api/v2/get/event?format=json&key=' + encodeURIComponent(process.env.ON511_KEY));
    if (!Array.isArray(j)) throw new Error('not the list expected');
    o.on = ontario(j); console.log('Ontario:', o.on.length, 'of', j.length);
  } catch (e) { bad.push('Ontario: ' + String(e.message).split(process.env.ON511_KEY).join('***')); }
  else bad.push('Ontario: no key');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + '/roads.json', JSON.stringify(o));
  console.log('TomTom', o.tomtom ? 'on' : 'OFF');
  for (const b of bad) console.log('::warning::' + b);
}
