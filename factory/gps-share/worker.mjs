/* GPS OS shared road speeds, the server side (Cloudflare Workers, one Durable Object that holds all 0.25° squares of the map:
   the free plan keeps about one object awake all day, not one for each square).
   Online for a test between known phones, see README.md. No GPS OS talks to it without the hidden test switch of share.js.
   It holds the last 30 minutes in memory only: nothing is written on a disk, no address, no device, no path. A road is told to others only
   when at least three notes agree on its place and direction, so one car alone is never shown. */
const KEEP = 30, MIN = 3, MAX = 20000, T = .25, HEAD = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180);
const say = (o, status = 200, more) => new Response(o == null ? null : JSON.stringify(o), { status, headers: { ...HEAD, 'content-type': 'application/json', ...more } });
export const square = (x, y) => Math.floor(x / T) + '_' + Math.floor(y / T);

export function check(n, now = Date.now()) { // only a note of exactly this shape; anything more than these five things is refused
  if (!n || typeof n !== 'object' || Object.keys(n).sort().join() !== 'd,p,s,t,v' || n.v !== 1) return null;
  const [x, y] = Array.isArray(n.p) && n.p.length === 2 ? n.p : [], num = v => typeof v === 'number' && Number.isFinite(v);
  if (![x, y, n.d, n.s, n.t].every(num) || Math.abs(x) > 180 || Math.abs(y) > 85 || n.d < 0 || n.d >= 360 || n.d % 10 || n.s < 0 || n.s > 160 || n.s % 5) return null;
  if (+x.toFixed(4) !== x || +y.toFixed(4) !== y) return null; // more exact than promised: refused too
  const age = now / 6e4 - n.t; return age > -6 && age < KEEP ? { x, y, d: n.d, s: n.s, t: n.t } : null;
}
export class Roads {
  constructor() { this.notes = []; this.made = null; }
  clean(now) { const from = now / 6e4 - KEEP; if (this.notes.length && this.notes.some(n => n.t < from)) { this.notes = this.notes.filter(n => n.t >= from); this.made = null; } }
  add(n, now = Date.now()) { this.clean(now); if (this.notes.length >= MAX) this.notes.shift(); this.notes.push(n); this.made = null; }
  live(now = Date.now()) {
    this.clean(now); if (this.made) return this.made;
    const grid = new Map(), cell = n => Math.round(n.x * 500) + ':' + Math.round(n.y * 700), out = [];
    for (const n of this.notes) { const k = cell(n); (grid.get(k) || grid.set(k, []).get(k)).push(n); }
    const used = new Set();
    for (const n of [...this.notes].sort((a, b) => b.t - a.t)) {
      if (used.has(n)) continue; const [cx, cy] = cell(n).split(':').map(Number), like = [], kx = Math.cos(n.y * Math.PI / 180) * 111320, r = n.d * Math.PI / 180;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const m of grid.get((cx + i) + ':' + (cy + j)) || []) {
        if (used.has(m) || apart(m.d, n.d) > 20) continue; const dx = (m.x - n.x) * kx, dy = (m.y - n.y) * 110540;
        if (Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= 200 && Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= 25) like.push(m);
      }
      if (like.length < MIN) continue;
      for (const m of like) used.add(m); const v = like.map(m => m.s).sort((a, b) => a - b); // the middle one: a few false notes change nothing
      out.push([n.x, n.y, n.d, v[v.length >> 1]]);
    }
    return this.made = out;
  }
}
const DAY = 864e5, CARS = 500, ID = /^[0-9a-f]{32}$/;
export function letter(n) { return n && typeof n === 'object' && Object.keys(n).sort().join() === 'b,w' && (n.w === 'car' || n.w === 'own') && typeof n.b === 'string' && /^[\w-]{40,700}$/.test(n.b) ? n : null; }
export class Cars { // id -> { car: { b, t }, own: { b, t }, seen }: the last letter of each side, and when the owner's phone last looked
  constructor() { this.m = new Map(); }
  clean(now = Date.now()) { for (const [k, c] of this.m) if (now - Math.max(c.car?.t || 0, c.own?.t || 0) > DAY) this.m.delete(k); return this.m.size; }
  put(id, n, now = Date.now()) { let c = this.m.get(id); if (!c) { if (n.w !== 'car' || this.m.size >= CARS && this.clean(now) >= CARS) return null; this.m.set(id, c = {}); } c[n.w] = { b: n.b, t: now }; return this.get(id, n.w === 'car' ? 'own' : 'car', now); }
  get(id, side, now = Date.now(), look) { const c = this.m.get(id); if (!c) return {}; if (look) c.seen = now; const l = c[side]; return { ...(l && now - l.t < DAY ? { b: l.b, age: Math.round((now - l.t) / 1000) } : {}), ...(side === 'own' && c.seen ? { seen: Math.round((now - c.seen) / 1000) } : {}) }; }
}
export class Hub {
  constructor(state) { this.state = state; this.squares = new Map(); this.cars = new Cars(); this.timer = null; }
  clean() { for (const [k, r] of this.squares) { r.clean(Date.now()); if (!r.notes.length) this.squares.delete(k); } return this.squares.size + this.cars.clean(); }
  /* Memory only, so the object must not sleep while notes are young. Cloudflare puts an object with nothing to do to sleep after 10 seconds
     and it forgets; a running timer stops that, and the alarm each minute stops the second limit (about 70 to 140 seconds without a call). */
  async awake() {
    if (!this.timer) { this.timer = setInterval(() => { if (!this.clean()) { clearInterval(this.timer); this.timer = null; } }, 20e3); this.timer.unref?.(); }
    if (this.state.storage && await this.state.storage.getAlarm() == null) await this.state.storage.setAlarm(Date.now() + 60e3);
  }
  async fetch(req) {
    const car = new URL(req.url).pathname.split('/'); // /car/<id>
    if (car[1] === 'car') {
      if (req.method !== 'POST') return Response.json(this.cars.get(car[2], 'car', Date.now(), true));
      const r = this.cars.put(car[2], await req.json()); if (r) await this.awake(); return Response.json(r || { full: true });
    }
    if (req.method === 'POST') {
      const n = await req.json(), k = square(n.x, n.y); let r = this.squares.get(k); if (!r) this.squares.set(k, r = new Roads()); r.add(n);
      await this.awake();
      return new Response(null, { status: 204 });
    }
    return Response.json({ roads: this.squares.get(new URL(req.url).pathname.slice(1))?.live() || [] });
  }
  async alarm() {
    if (this.clean()) await this.state.storage.setAlarm(Date.now() + 60e3);
  }
}
export default {
  async fetch(req, env) {
    const u = new URL(req.url), hub = env.ROADS.get(env.ROADS.idFromName('all'));
    if (req.method === 'OPTIONS') return say(null, 204, { 'access-control-allow-methods': 'GET, POST' });
    if (req.method === 'POST' && u.pathname === '/note') {
      const x = await req.text(); let n = null; if (x.length < 200) try { n = check(JSON.parse(x)); } catch {}
      if (!n) return say({ error: 'not a road note' }, 400);
      await hub.fetch('https://roads/', { method: 'POST', body: JSON.stringify(n) }); return say(null, 204);
    }
    const c = /^\/car\/(\w+)$/.exec(u.pathname);
    if (c && ID.test(c[1]) && (req.method === 'GET' || req.method === 'POST')) {
      let n = null; if (req.method === 'POST') { const x = await req.text(); if (x.length < 800) try { n = letter(JSON.parse(x)); } catch {} if (!n) return say({ error: 'not a letter' }, 400); }
      const r = await (await hub.fetch('https://roads/car/' + c[1], n ? { method: 'POST', body: JSON.stringify(n) } : undefined)).json(); return r.full ? say({ error: 'not possible now' }, 503) : say(r);
    }
    const m = /^\/live\/(-?\d{1,4}_-?\d{1,4})$/.exec(u.pathname);
    if (req.method === 'GET' && m) { const r = await hub.fetch('https://roads/' + m[1]); return say(await r.json(), 200, { 'cache-control': 'public, max-age=60' }); }
    return say({ error: 'nothing here' }, 404);
  }
};
