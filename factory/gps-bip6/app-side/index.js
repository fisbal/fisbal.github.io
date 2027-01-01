import { BaseSideService } from '@zeppos/zml/base-side'

// The part that runs in the Zepp app on the phone, while Kelali OS is open on the watch. Once a second it asks Kelali OS
// on the same phone (a small server only this phone can reach, ZeppLink.java) what is new, and passes it to the watch.
// While it is closed on the watch, only its background part asks here, once a minute, if a trip has begun (peek).
// Nothing goes to the internet. The phone asks its owner for a yes the first time; the key below is what it remembers.
const PHONE = 'http://127.0.0.1:47130/k'

function id() {
  let t = ''
  try { t = settings.settingsStorage.getItem('key') || '' } catch (e) {}
  if (!/^[a-z0-9]{32}$/.test(t)) {
    t = ''
    while (t.length < 32) t += Math.random().toString(36).slice(2)
    t = t.slice(0, 32)
    try { settings.settingsStorage.setItem('key', t) } catch (e) {}
  }
  return t
}

/** The encoded line of the route, as metres from its start. */
function line(g) {
  const o = []
  let i = 0, la = 0, lo = 0, lat = 0, lng = 0, k = 0
  while (i < g.length) {
    const d = []
    for (let n = 0; n < 2; n++) { let s = 0, v = 0, b; do { b = g.charCodeAt(i++) - 63; v |= (b & 31) << s; s += 5 } while (b >= 32); d.push(v & 1 ? ~(v >> 1) : v >> 1) }
    la += d[0]; lo += d[1]
    if (!o.length) { lat = la / 1e5; lng = lo / 1e5; k = Math.cos((lat * Math.PI) / 180) * 111320 }
    o.push([Math.round((lo / 1e5 - lng) * k), Math.round((lat - la / 1e5) * 110540)])
  }
  return { lat, lng, k, p: o }
}
/** At most `n` points of a line, its bends first. */
function thin(p, n) {
  for (let tol = 2; ; tol *= 1.6) {
    const keep = [p[0]]
    const run = (a, b) => {
      let far = 0, at = 0
      const x = p[b][0] - p[a][0], y = p[b][1] - p[a][1], l = x * x + y * y
      for (let i = a + 1; i < b; i++) { const u = p[i][0] - p[a][0], v = p[i][1] - p[a][1], t = l ? Math.max(0, Math.min(1, (u * x + v * y) / l)) : 0, e = Math.hypot(u - t * x, v - t * y); if (e > far) { far = e; at = i } }
      if (far > tol) { run(a, at); run(at, b) } else keep.push(p[b])
    }
    if (p.length > 1) run(0, p.length - 1)
    if (keep.length <= n) return keep
  }
}
const flat = (p) => p.reduce((o, w) => (o.push(w[0], w[1]), o), [])

AppSideService(
  BaseSideService({
    onInit() { this.out = []; this.key = id(); this.fails = 0; this.open = 0 },
    onRun() {},
    onDestroy() { clearTimeout(this.timer); this.dead = true },

    /** The background part's question. The answer waits up to 50 seconds for a trip: known quickly, with about one short message a minute. */
    onRequest(q, answer) {
      if (q && q.method === 'did') { this.did = q.params.what; return answer(null, {}) }
      if (!q || q.method !== 'peek') return answer(null, {})
      this.looks = (this.looks || 0) + 1; this.looked = Date.now()
      this.open = 0 // it only asks when the app is closed, also when the app's goodbye was lost
      const until = Date.now() + 50000, turn = (this.turn = (this.turn || 0) + 1)
      const look = async () => {
        let trip = ''
        try {
          const j = await this.post({ c: 'peek' })
          trip = (j.s === 'yes' && j.trip) || ''
          this.saw = trip ? 'trip' : j.s === 'yes' ? 'none' : 'no'
        } catch (e) { this.saw = 'closed' } // Kelali OS is closed on the phone
        if (trip || this.dead || turn !== this.turn || this.awake() || Date.now() > until) return answer(null, { trip })
        setTimeout(look, 2000)
      }
      look()
    },

    /** What works and what does not, for the link screen of the watch. */
    async report() {
      const o = { looks: this.looks || 0, ago: this.looked ? Math.round((Date.now() - this.looked) / 1000) : -1, saw: this.saw || '', did: this.did || '' }
      try {
        const j = await this.post({ c: 'peek' })
        // a phone app from before this question answers it like any other
        o.phone = j.s === 'no' ? (this.state === 'yes' || this.state === '' ? 'ask' : this.state) : 'trip' in j ? 'yes' : 'old'
      } catch (e) { o.phone = 'closed'; o.err = String((e && e.message) || e).slice(0, 40) }
      this.tell('state', o)
    },

    /** The watch app is open: it says so every 20 seconds, and goodbye when it closes. */
    awake() { return Date.now() - this.open < 50000 },

    async post(o) {
      const r = await this.fetch({ url: PHONE, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Kelali': this.key }, body: JSON.stringify(o), timeout: 4000 })
      return typeof r.body === 'string' ? JSON.parse(r.body) : r.body
    },

    onCall(q) {
      if (!q || q.method !== 'cmd') return
      if (q.params.c === 'state') return this.report()
      if (q.params.c === 'bye') { this.open = 0; return }
      this.open = Date.now()
      if (q.params.c === 'here') return this.ask()
      if (q.params.c === 'hello') { this.way = null; this.sent = null; this.state = '' }
      this.out.push(q.params)
      if (this.out.length > 8) this.out.shift()
      this.ask()
    },

    tell(method, params) { try { const r = this.call({ method, params }); if (r && r.catch) r.catch(() => {}) } catch (e) {} },

    async ask() {
      if (this.busy || this.dead || !this.awake()) return
      this.busy = true
      clearTimeout(this.timer)
      const c = this.out.shift()
      let wait = 1000
      try {
        const j = await this.post(c || {})
        this.fails = 0
        if (j.s !== this.state) { this.state = j.s; if (j.s !== 'yes') this.tell('link', { s: j.s }) }
        if (j.s === 'ask' && c) this.out.unshift(c) // asked again once the owner says yes
        if (j.s === 'no') wait = 5000
        for (const m of j.m || []) this.pass(m[0], m[1])
      } catch (e) {
        if (++this.fails > 5) wait = 4000 // Kelali OS is closed on the phone
      }
      this.busy = false
      if (!this.dead) this.timer = setTimeout(() => this.ask(), this.out.length ? 50 : wait)
    },

    pass(path, o) {
      const n = String(path).replace('/k/', '')
      if (n === 'trip') { this.way = line(o.g || ''); this.sent = null; this.near(); return }
      if (n === 'done') this.way = null
      if (n === 'live') {
        this.at = o.nav && o.lat != null ? o : null
        if (o.nav && o.id !== this.trip) { this.trip = o.id; this.way = null; this.out.push({ c: 'trip' }) }
      }
      if (n === 'streets' || n === 'live' || n === 'list' || n === 'msg' || n === 'done' || n === 'ok') this.tell(n, o)
      if (n === 'live') this.near()
    },

    /** The watch gets the whole way in a few points, and the piece around you in full; again after every 400 m. */
    near() {
      const w = this.way, a = this.at
      if (!w || !a || !w.p.length) return
      const x = (a.lng - w.lng) * w.k, y = (w.lat - a.lat) * 110540
      if (this.sent && Math.hypot(x - this.sent[0], y - this.sent[1]) < 400) return
      let i = 0, best = 1e18
      w.p.forEach((p, n) => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < best) { best = d; i = n } })
      let from = i, to = i
      while (from > 0 && Math.hypot(w.p[from][0] - x, w.p[from][1] - y) < 2500) from--
      while (to < w.p.length - 1 && Math.hypot(w.p[to][0] - x, w.p[to][1] - y) < 2500) to++
      this.sent = [x, y]
      if (!w.all) w.all = flat(thin(w.p, 90))
      this.tell('way', { lat: w.lat, lng: w.lng, all: w.all, near: to > from ? flat(thin(w.p.slice(from, to + 1), 220)) : w.all })
    },
  }),
)
