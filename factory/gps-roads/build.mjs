/* The road closures that phones can't read directly from the source, made small, for GPS OS (gps-os/roadinfo.js).
   - Ville de Québec: official WZDx feed, live, CC BY 4.0. Its server lets no web page read it, so this copy is needed.
   - Ville de Montréal: street permits, new every day, CC BY 4.0. The city gives the middle of the closed piece, its street and its
     hours, not its line. A permit is not proof that the street is closed right now, so the app avoids it without calling it closed.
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
const get = async u => { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(u.slice(0, 60) + ' ' + r.status); return r.json(); };

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const s = JSON.parse(fs.readFileSync(new URL('switch.json', here), 'utf8'));
  const o = { t: Date.now(), tomtom: s.tomtom !== false, qc: null, mtl: null }, bad = []; // null = not known now: the app keeps what it had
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
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + '/roads.json', JSON.stringify(o));
  console.log('TomTom', o.tomtom ? 'on' : 'OFF');
  for (const b of bad) console.log('::warning::' + b);
}
