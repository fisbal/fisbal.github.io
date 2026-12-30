/* Usual speeds of the Montréal streets, told by the city buses (STM, GTFS-realtime, CC BY 4.0), for GPS OS (gps-os/buses.js).
   Twice an hour the workflow bus-speeds.yml watches all buses for a few minutes. Each move between two positions is added to the piece of road
   it was on, for that direction and hour. Not live traffic: a memory of how much slower each street usually is at each hour.
   - A bus is slower than a car (stops, passengers). So its speed is never given to cars: only how it compares with the same buses on the same
     piece in the quiet hours. Time spent at a stop is left out where the feed says so.
   - Nothing about a bus, a trip or a driver is kept: only seconds and metres for each piece of road.
   - The key is the repository secret STM_KEY. Never print it.
   usage: STM_KEY=… node collect.mjs out-folder old-state-file|none [minutes] */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { positions } from './rt.mjs';
const URL_ = 'https://api.stm.info/pub/od/gtfs-rt/ic/v2/vehiclePositions', BOX = [-74.05, 45.35, -73.40, 45.75];
export const SLOTS = 28, QUIET = [16, 17, 18, 19, 20, 21, 27]; // 21 h to 5 h on weekdays, before 6 h and after 21 h on weekends
const KY = 110540, KX = Math.cos(45.53 * Math.PI / 180) * 111320, PIECE = 100, CAP = 40, rad = Math.PI / 180;
const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180), r5 = x => Math.round(x * 1e5) / 1e5, r1 = x => Math.round(x * 10) / 10;
export function slot(ms) { // 0-18: weekdays 5 h to 23 h · 19: weekday nights · 20-27: weekends and holidays, by 3 hours
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', weekday: 'short', month: 'numeric', day: 'numeric', hour: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map(x => [x.type, x.value]));
  const h = +p.hour, m = +p.month, d = +p.day, off = /Sat|Sun/.test(p.weekday) || (m === 12 && d >= 24) || (m === 1 && d <= 2) || (m === 6 && d === 24) || (m === 7 && d === 1);
  return off ? 20 + Math.floor(h / 3) : h >= 5 ? h - 5 : 19;
}
export class Memory { // list of [lng, lat, direction, last day, { slot: [seconds, metres, passes] }]
  constructor(list = []) { this.list = list; this.grid = new Map(); list.forEach(r => this.put(r)); }
  key(x, y) { return Math.floor(x * KX / 150) + ':' + Math.floor(y * KY / 150); }
  put(r) { const k = this.key(r[0], r[1]); (this.grid.get(k) || this.grid.set(k, []).get(k)).push(r); }
  find(x, y, d) {
    const gx = Math.floor(x * KX / 150), gy = Math.floor(y * KY / 150), s = Math.sin(d * rad), c = Math.cos(d * rad); let best = null, bd = 1e9;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const r of this.grid.get((gx + i) + ':' + (gy + j)) || []) {
      if (apart(r[2], d) > 25) continue; const dx = (x - r[0]) * KX, dy = (y - r[1]) * KY, along = Math.abs(dx * s + dy * c), side = Math.abs(dx * c - dy * s);
      if (along <= PIECE * .6 && side <= 22 && along + side * 2 < bd) { bd = along + side * 2; best = r; }
    }
    return best;
  }
  add(x, y, d, t, m, sl, day) {
    let r = this.find(x, y, d); if (!r) { r = [r5(x), r5(y), Math.round(d) % 360, day, {}]; this.list.push(r); this.put(r); }
    const v = r[4][sl] ||= [0, 0, 0]; if (v[2] >= CAP) { const f = (CAP - 1) / CAP; v[0] *= f; v[1] *= f; v[2] *= f; } // old weeks fade
    v[0] = r1(v[0] + t); v[1] = r1(v[1] + m); v[2] = Math.round((v[2] + m / PIECE) * 100) / 100; r[3] = day;
  }
}
/* two positions of the same bus on the same trip */
export function move(mem, a, b, wait) {
  const dt = b.t - a.t, dx = (b.x - a.x) * KX, dy = (b.y - a.y) * KY, m = Math.hypot(dx, dy);
  if (dt < 8 || dt > 75 || m / dt > 33 || a.trip !== b.trip) return -1;
  if (m < 25) return a.status === 1 || b.status === 1 ? 0 : wait + dt > 150 ? -1 : dt; // at a stop: left out. In the traffic or at a light: told with the next move
  const d = (Math.atan2(dx, dy) / rad + 360) % 360;
  if (a.brg && b.brg && apart(a.brg, b.brg) > 40) return 0; // it turned a corner: the straight line between is not a street
  const n = Math.max(1, Math.round(m / PIECE)), t = dt + wait, sl = slot(b.t * 1000), day = Math.floor(b.t / 86400);
  for (let i = 0; i < n; i++) { const f = (i + .5) / n; mem.add(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, d, t / n, m / n, sl, day); }
  return 0;
}
/* for the app: for each piece the part of its quiet speed that is left at each hour, "." = not known. a = 0.30, each letter + 0.03 */
export function forApp(list, now = Date.now()) {
  const sum = Array.from({ length: SLOTS }, () => [0, 0]), out = [], free = r => { let t = 0, m = 0, n = 0; for (const q of QUIET) { const v = r[4][q]; if (v) { t += v[0]; m += v[1]; n += v[2]; } } return n >= 4 && t ? m / t : null; };
  const ready = list.map(r => [r, free(r)]).filter(x => x[1]);
  for (const [r, f] of ready) for (const s in r[4]) { const v = r[4][s]; sum[s][0] += v[0]; sum[s][1] += v[1] / f; } // seconds needed, seconds in the quiet
  const city = sum.map(([t, q]) => t > 3600 ? Math.min(1, q / t) : null);
  for (const [r, f] of ready) {
    let w = '', any = false;
    for (let s = 0; s < SLOTS; s++) {
      const v = r[4][s]; if (!v || v[2] < 3 || city[s] == null) { w += '.'; continue; }
      const k = 40, p = (v[1] / f + k * city[s]) / (v[0] + k); any = true; // few passes: closer to what the whole city does at this hour
      w += String.fromCharCode(97 + Math.max(0, Math.min(24, Math.round((p - .3) / .03))));
    }
    if (any) out.push([r[0], r[1], r[2], w]);
  }
  return { t: now, city: city.map(c => c == null ? null : Math.round(c * 100) / 100), roads: out };
}
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const [, , out = 'out', old = 'none', min = '5'] = process.argv, key = process.env.STM_KEY; if (!key) { console.log('::warning::no STM key'); process.exit(1); }
  const mem = new Memory(old === 'none' ? [] : JSON.parse(zlib.gunzipSync(fs.readFileSync(old))).roads), was = mem.list.length;
  const last = new Map(), end = Date.now() + min * 60e3; let reads = 0, moves = 0, buses = 0, bad = 0;
  while (Date.now() < end && bad < 4) {
    try {
      const r = await fetch(URL_, { headers: { apiKey: key }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('STM ' + r.status);
      const p = positions(new Uint8Array(await r.arrayBuffer())); reads++; buses = p.list.length;
      for (const b of p.list) {
        if (!b.id || !b.trip || b.x < BOX[0] || b.x > BOX[2] || b.y < BOX[1] || b.y > BOX[3]) continue;
        const l = last.get(b.id); if (l && b.t <= l.b.t) continue;
        let wait = 0; if (l) { const w = move(mem, l.b, b, l.wait); if (w === 0 && Math.hypot((b.x - l.b.x) * KX, (b.y - l.b.y) * KY) >= 25) moves++; if (w > 0) { l.wait += w; l.b = { ...b, x: l.b.x, y: l.b.y }; continue; } }
        last.set(b.id, { b, wait });
      }
    } catch (e) { bad++; console.log('::warning::' + String(e.message).split(key).join('***')); }
    await new Promise(r => setTimeout(r, 20000));
  }
  if (!reads) process.exit(1);
  const today = Math.floor(Date.now() / 864e5); mem.list = mem.list.filter(r => today - r[3] < 120);
  const app = forApp(mem.list); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + '/state.json.gz', zlib.gzipSync(JSON.stringify({ t: Date.now(), roads: mem.list }), { level: 9 })); fs.writeFileSync(out + '/bus.json', JSON.stringify(app));
  console.log('slot', slot(Date.now()), 'reads', reads, 'buses', buses, 'moves', moves, 'pieces', was, 'to', mem.list.length, 'ready for the app', app.roads.length);
}
