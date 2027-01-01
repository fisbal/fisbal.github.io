import { BasePage } from '@zeppos/zml/base-page'
import * as ui from '@zos/ui'
import { setPageBrightTime, resetPageBrightTime, pauseDropWristScreenOff, resetDropWristScreenOff, setWakeUpRelaunch } from '@zos/display'
import { onGesture, offGesture, GESTURE_RIGHT } from '@zos/interaction'
import { queryPermission, requestPermission } from '@zos/app'
import { start, stop, getAllAppServices } from '@zos/app-service'
import { launchApp, SYSTEM_APP_PHONE } from '@zos/router'
import { Vibrator, VIBRATOR_SCENE_SHORT_STRONG, VIBRATOR_SCENE_DURATION, Compass, Geolocation, Time } from '@zos/sensor'
import { getLanguage } from '@zos/settings'
import { localStorage, LocalStorage } from '@zos/storage'
import { WIDE } from './widths'

// Kelali OS on the Amazfit Bip 6: the approved square screens. What they show comes from Kelali OS on the phone,
// once a second, through the part in the Zepp app (app-side/index.js). The same words and rules as on the round watch.
const { createWidget, deleteWidget, widget, align, prop, event, text_style } = ui
const W = 390, H = 450, MID = 195, EDGE = 90
const WHITE = 0xffffff, SOFT = 0xc7d2ee, AMBER = 0xffb257, BUTTON = 0x16213f, RED = 0xe5231d, GREEN = 0x3ddc84, GONE = 0x5b6684, DARK = 0x1a0616, PINK = 0xff4fd8
const KIND = { foot: PINK, bike: 0x2fe6ff }, TAIL = { foot: 0x3a1636, bike: 0x0b3a42, car: 0x3a2008 }
const ICON = { home: 'home', work: 'work', cafe: 'cafe', bakery: 'bakery', pharmacy: 'pharmacy', hospital: 'pharmacy', clinic: 'pharmacy', restaurant: 'food', fast_food: 'food', food_court: 'food', bar: 'food', pub: 'food', supermarket: 'bag', grocery: 'bag', convenience: 'bag', mall: 'bag' }
const WIDTH = [3, 9, 12, 15], EDGES = [0x3a4c80, 0x5f7fd0, 0x7f9be6, 0x9db4f0], ROADS = [0x323c56, 0x2a3350, 0x323c56, 0x3b4766] // streets: metres wide, their edges and their inside
const VER = '0.4.1', BACK = 'app-service/trip' // opens the app when a trip begins on the phone
const RINGS = [50, 100, 200, 500, 1000]

const rad = (d) => (d * Math.PI) / 180
const metres = (a, b, c, d) => { const x = Math.sin(rad(c - a) / 2), y = Math.sin(rad(d - b) / 2); return 12742017.6 * Math.asin(Math.sqrt(x * x + Math.cos(rad(a)) * Math.cos(rad(c)) * y * y)) }
const bearing = (a, b, c, d) => { const k = rad(d - b), p = rad(a), q = rad(c); return ((Math.atan2(Math.sin(k) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(k)) * 180) / Math.PI + 360) % 360 }
const wide = (s, size, bold) => { const t = bold ? WIDE.b : WIDE.m; let n = 0; for (const c of s) n += t[c] || 62; return (n * size) / 100 }
/** Free width between the round corners for a line from `top` to `top + lh`. */
const room = (top, lh) => { const d = Math.max(0, EDGE - top, top + lh - (H - EDGE)); return W - 2 * (EDGE - Math.sqrt(Math.max(0, EDGE * EDGE - d * d))) - 28 }

const P = { nav: false, mode: 'foot', lang: '', list: [] } // what the phone said last
let heard = 0 // when the phone last confirmed the trip
const fr = () => P.lang === 'fr', L = (en, f) => (fr() ? f : en)
const lost = () => P.nav && Date.now() - heard > 12000
const car = () => P.mode !== 'foot' && P.mode !== 'bike'
const colour = () => KIND[P.mode] || 0xff8a1f, look = () => (car() ? 'car' : P.mode)
const kind = () => { const t = P.t || '', m = P.m || ''; return /round|rotary/.test(t) ? 'round' : t === 'arrive' ? 'arrive' : shape(m) }
const shape = (m) => (m === 'arrive' ? 'arrive' : m === 'uturn' ? 'uturn' : /left|right/.test(m) ? m.replace(' ', '_') : 'straight')
function words() {
  const t = P.t || '', m = P.m || '', left = m.includes('left'), right = m.includes('right')
  if (t === 'arrive') return L('Arrive', 'Arrivée')
  if (/round|rotary/.test(t)) return L('Roundabout', 'Rond-point')
  if (m === 'uturn') return L('Turn around', 'Demi-tour')
  if (t === 'off ramp') return L('Take the exit', 'Prenez la sortie')
  if (m.startsWith('slight') || t === 'fork') return left ? L('Keep left', 'Restez à gauche') : right ? L('Keep right', 'Restez à droite') : L('Straight on', 'Tout droit')
  return left ? L('Turn left', 'À gauche') : right ? L('Turn right', 'À droite') : L('Straight on', 'Tout droit')
}
// when the big turn screen and its buzz come: the same rule as on the round watch (Alerts.java)
let buzzed = ''
const key = () => P.id + '/' + P.i
const here = () => P.d <= (P.mode === 'foot' ? 12 : P.mode === 'bike' ? 15 : 20)
function now() {
  if (!P.nav || lost() || P.t === 'arrive' || P.t === 'depart' || (!/round|rotary/.test(P.t) && (!P.m || P.m === 'straight'))) return false
  const shown = buzzed === key(), still = P.kmh != null && P.kmh < 5
  if (P.mode === 'foot') return P.d <= (shown ? 40 : 25)
  if (P.mode === 'bike') return P.d <= (shown ? 65 : 45)
  return here() || (P.d <= 60 && (shown || !still)) || (!still && P.s >= 0 && P.s <= 8)
}

// the edge of the screen as points, clockwise from the top middle
const edge = (() => {
  const r = EDGE - 8, o = [], arc = (x, y, a) => { for (let i = 0; i <= 10; i++) { const t = rad(a + i * 9); o.push([x + r * Math.sin(t), y - r * Math.cos(t)]) } }
  o.push([MID, 8]); arc(W - EDGE, EDGE, 0); arc(W - EDGE, H - EDGE, 90); arc(EDGE, H - EDGE, 180); arc(EDGE, EDGE, 270); o.push([MID, 8])
  return o
})()
const around = edge.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - edge[i][0], p[1] - edge[i][1]), 0)

Page(
  BasePage({
    state: {},

    onInit(param) {
      const s = this.state
      s.ws = []; s.screen = 'start'; s.zoom = 1; s.way = null; s.town = {}; s.sought = {}; s.seen = ''; s.me = null; s.born = Date.now(); s.woken = param === 'trip'
      try { P.lang = getLanguage() === 6 ? 'fr' : 'en' } catch (e) { P.lang = 'en' } // 6 = fr-FR, until the phone says its own
      try { ui.setStatusBarVisible(false) } catch (e) {}
      try { setWakeUpRelaunch({ relaunch: true }) } catch (e) {}
      try { s.buzzer = new Vibrator() } catch (e) {}
      try { s.clock = new Time() } catch (e) {}
      try { s.start = JSON.parse(localStorage.getItem('start') || 'null') } catch (e) {}
      try { onGesture({ callback: (g) => { if (g !== GESTURE_RIGHT || s.screen === 'start' || s.screen === 'turn') return false; this.back(); return true } }) } catch (e) {}
    },

    build() {
      this.state.bg = createWidget(widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: 0 })
      this.go('start')
      this.ask('hello')
      this.up(Date.now())
      this.ask('state')
      this.state.soon = setTimeout(() => this.stay(), 2500)
      this.state.beat = setInterval(() => this.tick(), 1000)
    },

    onDestroy() {
      const s = this.state
      this.ask('bye')
      this.up(0)
      clearInterval(s.beat); clearTimeout(s.hold); clearTimeout(s.soon); this.sensors(false); this.bright(false)
      try { offGesture() } catch (e) {}
    },

    /** Told to the background part, which rests while the app is open, and to the phone half. */
    up(at) { try { new LocalStorage('up.json').setItem('up', at) } catch (e) {} },

    /** The background part, with the owner's yes: the watch itself asks for it. After two refusals the app stops asking. */
    stay(again) {
      try {
        const permissions = ['device:os.bg_service', 'device:os.notification']
        const runs = () => (getAllAppServices() || []).some((n) => String(n).includes(BACK)), old = localStorage.getItem('ver') !== VER
        const begin = () => { if (!runs()) this.state.svc = start({ file: BACK, complete_func: (i) => { this.state.svc = i && i.result ? 'on' : 'refused' } }) }
        // after an update the background part of the version before can still run: it makes place for the new one
        const go = () => { if (!old || !runs()) return begin(); this.state.soon = setTimeout(begin, 2000); stop({ file: BACK, complete_func: () => {} }) }
        if (old) { localStorage.setItem('ver', VER); localStorage.setItem('stay', 0) }
        if (queryPermission({ permissions })[0] === 2) return go()
        const n = +localStorage.getItem('stay') || 0
        if (!again && (n > 1 || this.state.screen !== 'start')) return
        localStorage.setItem('stay', n + 1)
        requestPermission({ permissions, callback: (r) => { if (r && r[0] === 2) go(); if (this.state.screen === 'link') this.go('link') } })
      } catch (e) {}
    },

    /* ---------- the phone ---------- */
    ask(c, more) { this.call({ method: 'cmd', params: { c, ...more } }).catch(() => {}) },

    onCall(q) {
      const s = this.state, j = (q && q.params) || {}
      switch (q && q.method) {
        case 'live': {
          const was = P.nav
          for (const k of ['kmh', 's', 'nm', 'nd', 'lat', 'lng']) delete P[k]
          Object.assign(P, j)
          heard = s.answer = Date.now()
          if (P.nav && P.id !== s.seen) { s.seen = P.id; this.ask('seen') }
          if (P.nav && !was) { if (s.woken) { s.woken = false; this.buzz(1) } this.bright(true); return this.go('turn') }
          if (!P.nav && was) { this.bright(false); return this.go('start') }
          if (P.nav && now() && buzzed !== key()) { buzzed = key(); this.buzz(/round|rotary/.test(P.t) || P.m === 'uturn' ? 3 : P.m.includes('left') ? 2 : 1); this.bright(true); if (s.screen !== 'turn' && s.screen !== 'map') s.screen = 'turn' }
          return this.update()
        }
        case 'streets': s.town[j.k] = j; if (s.screen === 'map') this.update(); return
        case 'way': s.way = j; if (s.screen === 'map') this.update(); return
        case 'list': s.answer = Date.now(); P.list = j.l || []; P.title = j.t || ''; s.page = 0; return this.go('list')
        case 'state': s.st = j; s.stAt = Date.now(); if (s.screen === 'start') this.update(); if (s.screen === 'link') this.go('link'); return
        case 'msg': s.answer = Date.now(); return this.note(j.t || '')
        case 'ok': s.answer = Date.now(); s.ok = true; return
        case 'link': s.link = j.s; if (s.screen === 'wait' || j.s === 'ask') this.linkNote(); return
        case 'done': {
          const was = P.nav
          P.nav = false; s.way = null; buzzed = ''
          if (j.arrived) { P.done = j; this.buzz(3); return this.go('arrived') }
          if (was || s.screen === 'wait') { this.bright(false); this.go('start') }
        }
      }
    },

    linkNote() {
      const s = this.state
      if (s.link === 'ask') this.note(L('Look at your phone and tap Yes to connect this watch', 'Regardez votre téléphone et touchez Oui pour relier cette montre'))
      else if (s.link === 'no') this.note(L('The phone said No. Close Kelali OS there, open it again and tap Yes.', 'Le téléphone a dit Non. Fermez-y Kelali OS, rouvrez-le et touchez Oui.'))
    },

    /** Two short = left, one long = right, three short = anything else. */
    buzz(n) {
      const b = this.state.buzzer
      if (!b) return
      try {
        if (n === 1) { b.stop(); b.setMode({ mode: VIBRATOR_SCENE_DURATION }); b.start() }
        else for (let i = 0; i < n; i++) setTimeout(() => { try { b.stop(); b.setMode({ mode: VIBRATOR_SCENE_SHORT_STRONG }); b.start() } catch (e) {} }, i * 320)
      } catch (e) {}
    },

    bright(on) {
      try { if (on) { setPageBrightTime({ brightTime: 2147483000 }); pauseDropWristScreenOff({ duration: 0 }) } else { resetPageBrightTime(); resetDropWristScreenOff() } } catch (e) {}
    },

    tick() {
      const s = this.state
      if (s.screen === 'wait') { // no answer: the phone app is closed. An answer but no trip yet: a slow connection gets more time.
        const ms = Date.now() - s.asked
        if (ms > (s.ok ? 30000 : 9000)) return this.note(L('Open Kelali OS on your phone', 'Ouvrez Kelali OS sur votre téléphone'))
      }
      if (s.screen === 'lost' || s.screen === 'mark') this.place()
      if ((s.screen === 'start' || s.screen === 'link') && Date.now() - (s.ping || 0) > 5000) { s.ping = Date.now(); this.ask('state') }
      const c = this.time()
      if (Date.now() - (s.told || s.born) > 20000) { s.told = Date.now(); this.up(s.told); this.ask('here') }
      if (c !== s.last || lost() !== s.gone) { s.last = c; s.gone = lost(); this.update() }
    },

    time() {
      const c = this.state.clock
      if (!c) return ''
      const h = c.getFormatHour ? c.getFormatHour() : c.getHours()
      return `${h}:${String(c.getMinutes()).padStart(2, '0')}`
    },

    /* ---------- from screen to screen ---------- */
    go(n) { const s = this.state; s.screen = n; s.sig = ''; if (n !== 'map') s.whole = false; this.sensors(n === 'lost' || n === 'mark' || n === 'list'); this.update() },

    back() { const n = this.state.screen; this.go(n === 'menu' ? 'map' : P.nav ? 'turn' : 'start') },

    want(text, c, more) { const s = this.state; s.waiting = text; s.asked = Date.now(); s.ok = false; this.ask(c, more); this.go('wait') },

    note(text) { this.state.say = text; this.go('note') },

    /* ---------- drawing: a screen is built again only when it is another one; numbers change in place ---------- */
    add(k, o) { const w = createWidget(widget[k], o); this.state.ws.push(w); return w },

    box(x, y, w, h, radius, color, tap) { const r = this.add('FILL_RECT', { x, y, w, h, radius, color }); if (tap) r.addEventListener(event.CLICK_UP, tap); return r },

    /** A place to touch that shows nothing. */
    area(x, y, w, h, tap) { this.add('FILL_RECT', { x, y, w, h, color: 0, alpha: 0 }).addEventListener(event.CLICK_UP, tap) },

    img(n, x, y, size, more) { return this.add('IMG', { x, y, w: size, h: size, src: `i/${n}.png`, ...more }) },

    /** One line in the middle of `cx`, made smaller and then shortened when it does not fit. */
    fit(t, size, bold, most) {
      t = String(t || '')
      const w = wide(t, size, bold)
      if (w > most) { size = Math.max(Math.max(20, size * 0.62), (size * most) / w); while (t.length > 4 && wide(t, size, bold) > most) t = t.slice(0, -2).trim() + '…' }
      return { text: t, text_size: Math.floor(size) }
    },

    line(t, top, size, lh, bold, color, o) {
      const q = o || {}, w = q.w || room(top, lh), x = q.x == null ? MID - w / 2 : q.x
      return this.add('TEXT', { x: Math.round(x), y: top, w: Math.round(w), h: lh, color, font: bold ? 'fonts/b.ttf' : 'fonts/m.ttf', align_h: q.right ? align.RIGHT : q.left ? align.LEFT : align.CENTER_H, align_v: align.CENTER_V, text_style: text_style ? text_style.NONE : 0, ...this.fit(t, size, bold, w) })
    },

    set(w, t, size, bold, most) { if (w && w.was !== t) { w.was = t; w.setProperty(prop.MORE, this.fit(t, size, bold, most)) } },

    ring(color, back, part, lw) {
      const c = this.state.edge || (this.state.edge = this.add('CANVAS', { x: 0, y: 0, w: W, h: H })), to = around * Math.max(0, Math.min(1, part))
      const run = (col, end) => {
        c.setPaint({ color: col, line_width: lw })
        let d = 0
        for (let i = 1; i < edge.length && d < end; i++) {
          const a = edge[i - 1], b = edge[i], n = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.min(1, (end - d) / n)
          const x = Math.round(a[0] + (b[0] - a[0]) * k), y = Math.round(a[1] + (b[1] - a[1]) * k)
          c.drawLine({ x1: Math.round(a[0]), y1: Math.round(a[1]), x2: x, y2: y, color: col })
          c.drawCircle({ center_x: x, center_y: y, radius: Math.round(lw / 2) - 1, color: col })
          d += n
        }
      }
      if (part < 1) run(back, around)
      run(color, to)
    },

    update() {
      const s = this.state, n = s.screen, big = (n === 'turn' || (n === 'map' && !s.whole)) && now()
      const sig = [n, big, P.lang, s.whole, n === 'turn' || n === 'map' ? [kind(), lost(), P.mode, P.r, P.nm] : '', n === 'menu' ? P.snd : '', n === 'list' ? s.page : '', n === 'note' ? s.say : '', n === 'mark' || n === 'lost' ? !!s.me : ''].join('|')
      if (sig !== s.sig) {
        s.sig = sig
        s.ws.forEach((w) => deleteWidget(w))
        s.ws = []; s.w = {}; s.edge = null
        this[big ? 'nowScreen' : n + 'Screen']()
      }
      const f = this[(big ? 'now' : n) + 'Live']
      if (f) f.call(this)
    },

    clockAt(top) { this.state.w.time = this.line('', top, 26, 30, false, SOFT, { w: 120 }) },
    clockLive() { this.set(this.state.w.time, this.time(), 26, false, 120) },

    tile(x, y, w, h, icon, name, color, back, size, tap) {
      const lh = size + 4, all = 50 + 4 + lh, top = Math.round(y + (h - all) / 2)
      this.box(x, y, w, h, 34, back, tap)
      this.img(icon, Math.round(x + w / 2 - 25), top, 50).addEventListener(event.CLICK_UP, tap)
      this.line(name, top + 54, size, lh, false, color, { x: x + 6, w: w - 12 }).addEventListener(event.CLICK_UP, tap)
    },

    startScreen() {
      const s = this.state, speak = () => this.speak()
      this.clockAt(18)
      this.box(22, 60, 346, 104, 52, PINK, speak)
      const t = L('Where to?', 'Où aller ?'), w = wide(t, 34, true), x = Math.round(MID - (w + 68) / 2)
      this.img('mic', x, 85, 54).addEventListener(event.CLICK_UP, speak)
      this.line(t, 88, 34, 48, true, DARK, { x: x + 64, w: Math.ceil(w) + 12, left: true }).addEventListener(event.CLICK_UP, speak)
      this.tile(23, 180, 168, 114, 'home', L('Home', 'Maison'), WHITE, BUTTON, 23, () => this.want(L('Finding the way home', 'Je cherche le chemin de la maison'), 'home'))
      this.tile(199, 180, 168, 114, 'work', L('Work', 'Travail'), WHITE, BUTTON, 23, () => this.want(L('Finding the way to work', 'Je cherche le chemin du travail'), 'work'))
      this.tile(23, 304, 168, 114, 'near', L('Nearby', 'Autour'), WHITE, BUTTON, 23, () => this.want(L('Looking around you', 'Je regarde autour de vous'), 'near'))
      s.w.link = this.line('', 421, 20, 24, false, SOFT, { w: 250 })
      this.area(70, 418, 250, 32, () => this.go('link'))
      this.tile(199, 304, 168, 114, 'back', L('Go back', 'Retour'), WHITE, BUTTON, 23, () => this.go(s.start ? 'lost' : 'mark'))
    },
    startLive() { this.clockLive(); this.set(this.state.w.link, this.linkWord(), 20, false, 250) },

    /** Is the phone there, and may the app open by itself? One line under the start screen; a tap tells more. */
    linkWord() {
      const s = this.state, t = s.st && Date.now() - s.stAt < 20000 ? s.st.phone : ''
      if (!t) return Date.now() - s.born < 8000 ? '…' : L('Zepp does not answer', 'Zepp ne répond pas')
      if (t === 'closed') return L('Phone: open Kelali OS', 'Téléphone : ouvrez Kelali')
      if (t === 'old') return L('Phone: update Kelali OS', 'Téléphone : mise à jour')
      if (t === 'ask') return L('Phone: tap Yes', 'Téléphone : touchez Oui')
      if (t === 'no') return L('Phone: said No', 'Téléphone : a dit Non')
      return this.allowed() ? L('Phone connected', 'Téléphone relié') : L('Auto-open is off', 'Ouverture auto éteinte')
    },
    allowed() { try { return queryPermission({ permissions: ['device:os.bg_service'] })[0] === 2 } catch (e) { return false } },

    /** For a photo when something does not work. */
    linkScreen() {
      const s = this.state, o = s.st || {}, on = this.allowed(), row = (y, a, b, good) => { this.line(a, y, 22, 26, false, SOFT); this.line(b, y + 26, 26, 32, true, good ? GREEN : AMBER) }
      let run = false
      try { run = (getAllAppServices() || []).some((n) => String(n).includes(BACK)) } catch (e) {}
      const ago = o.ago >= 0 ? (o.ago < 100 ? o.ago + ' s' : Math.round(o.ago / 60) + ' min') : ''
      const saw = { trip: L('trip', 'trajet'), none: L('no trip', 'aucun trajet'), closed: L('phone closed', 'téléphone fermé'), no: L('not allowed', 'refusé') }[o.saw] || ''
      this.line('Kelali OS ' + VER, 30, 22, 26, false, SOFT)
      row(66, L('Phone', 'Téléphone'), (o.phone === 'yes' ? L('connected', 'relié') : this.linkWord().replace(/^[^:]*: /, '')) + (o.err ? ' (' + o.err.slice(0, 14) + ')' : ''), o.phone === 'yes')
      row(136, L('Opens by itself', 'Ouverture automatique'), !on ? L('not allowed', 'pas autorisée') : run || s.svc === 'on' ? L('on', 'active') : L('stopped ', 'arrêtée ') + (s.svc == null ? '' : s.svc), on && (run || s.svc === 'on'))
      row(206, L('Last look at the phone', 'Dernier regard au téléphone'), o.looks ? ago + ', ' + saw + (s.drew == null ? '' : ', ' + s.drew + ' ms') : L('not yet', 'pas encore'), !!o.looks)
      row(276, L('Last opening', 'Dernière ouverture'), o.did || L('none yet', 'aucune'), !!o.did)
      const ok = () => (on ? this.go(P.nav ? 'turn' : 'start') : this.stay(true))
      this.box(MID - 90, 352, 180, 66, 33, BUTTON, ok)
      this.line(on ? 'OK' : L('Allow', 'Autoriser'), 352, 28, 66, true, WHITE, { w: 160 }).addEventListener(event.CLICK_UP, ok)
    },

    /** The watch's own voice input writes the words; the phone finds the place. */
    speak() {
      const done = () => { try { ui.deleteKeyboard() } catch (e) {} }
      try {
        ui.createKeyboard({ inputType: ui.inputType.VOICE, text: '', onComplete: (w, r) => { done(); const q = String((r && r.data) || '').trim(); if (q) this.want(q, 'say', { q }) }, onCancel: done })
      } catch (e) { this.note(L('Say it on your phone', 'Dites-le sur votre téléphone')) }
    },

    thenRow(y) {
      if (!P.nd || P.t === 'arrive') return
      const a = L('then', 'puis'), p = wide(a, 26), q = wide(P.nd, 26), x = Math.round(MID - (p + q + 56) / 2)
      this.line(a, y, 26, 34, false, SOFT, { x, w: p + 8, left: true })
      this.img(shape(P.nm || '') + '_soft', Math.round(x + p + 10), y - 1, 36)
      this.line(P.nd, y, 26, 34, false, SOFT, { x: x + p + 56, w: q + 8, left: true })
    },

    turnScreen() {
      const w = this.state.w, gone = lost(), white = gone ? GONE : WHITE
      this.ring(colour(), TAIL[look()], gone ? 0 : (w.part = this.close()), 12)
      this.clockAt(26)
      this.img(`${kind()}_${gone ? 'gone' : look()}`, MID - 70, 62, 140)
      w.dist = this.line('', 208, 92, 92, true, white)
      this.line(P.r, 302, 32, 37, false, white, { w: 334 })
      if (gone) this.line(L('Phone not in reach', 'Téléphone hors de portée'), 360, 24, 30, false, AMBER)
      else if (car()) { w.kmh = this.line('', 356, 46, 50, true, WHITE, { x: 72, w: 120, right: true }); this.line('km/h', 366, 24, 34, false, SOFT, { x: 200, w: 90, left: true }) }
      else this.thenRow(364)
      this.area(0, 0, W, H, () => this.go('map'))
    },
    close() { const all = Math.min(P.leg > 0 ? P.leg : 1e9, P.mode === 'foot' ? 210 : P.mode === 'bike' ? 500 : 1200); return Math.max(0.02, Math.min(1, 1 - P.d / Math.max(all, 30))) },
    turnLive() {
      const w = this.state.w, c = lost() ? 0 : this.close()
      this.clockLive()
      this.set(w.dist, P.ds, 92, true, 350)
      if (w.kmh) this.set(w.kmh, P.kmh == null ? '' : String(Math.round(P.kmh)), 46, true, 120)
      if (Math.abs(c - (w.part || 0)) > 0.01) { w.part = c; this.ring(colour(), TAIL[look()], c, 12) }
    },

    nowScreen() {
      const w = this.state.w, col = colour()
      this.ring(col, col, 1, 22)
      this.box(MID - 92, 54, 184, 184, 92, col)
      this.img(kind() + '_dark', MID - 61, 85, 122)
      this.line(words(), 246, 56, 62, true, WHITE, { w: 330 })
      w.when = this.line('', 308, 40, 44, true, col)
      this.thenRow(362)
      this.area(0, 0, W, H, () => this.go(this.state.screen === 'turn' ? 'map' : 'turn'))
    },
    nowLive() { this.set(this.state.w.when, here() || !P.ds ? L('now', 'maintenant') : L('in ', 'dans ') + P.ds, 40, true, 330) },

    mapScreen() {
      const s = this.state, w = s.w, zoom = (by) => () => { s.zoom = Math.max(0, Math.min(RINGS.length - 1, s.zoom + by)); s.whole = false; this.update() }
      w.map = this.add('CANVAS', { x: 0, y: 84, w: W, h: 286 })
      if (s.whole) this.area(0, 84, W, 286, () => { s.whole = false; this.update() })
      else { this.area(60, 84, 270, 141, zoom(-1)); this.area(60, 225, 270, 145, zoom(1)) }
      this.img(`${kind()}_${look()}_s`, 84, 16, 54)
      w.dist = this.line('', 16, 50, 56, true, WHITE, { x: 148, w: 170, left: true })
      w.eta = this.line('', 372, 34, 38, true, AMBER, { w: 200 })
      w.km = this.line('', 410, 24, 28, false, WHITE, { w: 200 })
      if (!s.whole) w.scale = this.line('', 212, 24, 30, false, SOFT, { x: 14, w: 76, left: true })
      const menu = () => this.go('menu')
      this.box(290, 338, 92, 92, 46, 0x5f7fd0, menu); this.box(292, 340, 88, 88, 44, 0x0a1020, menu)
      for (const y of [370, 382, 394]) this.box(322, y, 28, 5, 2, WHITE, menu)
      this.area(0, 0, W, 84, () => this.go('turn'))
    },
    /** The streets under the route: small ones near you, only the bigger ones when the map shows a kilometre. */
    town(c, px, a, my) {
      const s = this.state, k = RINGS[s.zoom] > 200 ? 'far' : 'near', o = s.town[k], kx = Math.cos(rad(P.lat)) * 111320
      const mx = o ? (P.lng - o.lng) * kx : 1e9, mY = o ? (o.lat - P.lat) * 110540 : 1e9
      if (Math.hypot(mx, mY) > (k === 'far' ? 700 : 170) && Date.now() - (s.sought[k] || 0) > 5000 && !lost()) { s.sought[k] = Date.now(); this.ask('streets', { k, lat: P.lat, lng: P.lng }) }
      if (!o) return
      const t = Date.now(), cos = Math.cos(a) * px, sin = Math.sin(a) * px, level = s.level || 0, X = [], Y = []
      for (const l of o.s) { // all points first: both passes use them
        const x = [], y = []
        for (let i = 1; i < l.length; i += 2) { const u = l[i] - mx, v = l[i + 1] - mY; x.push(Math.round(MID + u * cos + v * sin)); y.push(Math.round(my - u * sin + v * cos)) }
        X.push(x); Y.push(y)
      }
      const pass = (add, color) => o.s.forEach((l, n) => {
        const r = l[0], wide = Math.round(Math.max(WIDTH[r] * px, 2 + r)), x = X[n], y = Y[n]
        if ((level > 1 && r < 1) || (level > 2 && r < 2) || (add < 0 && wide < 6)) return
        c.setPaint({ color: color[r], line_width: wide + add })
        for (let i = 1; i < x.length; i++) if (Math.max(x[i - 1], x[i]) > -9 && Math.min(x[i - 1], x[i]) < W + 9 && Math.max(y[i - 1], y[i]) > -9 && Math.min(y[i - 1], y[i]) < 295) c.drawLine({ x1: x[i - 1], y1: y[i - 1], x2: x[i], y2: y[i], color: color[r] })
      })
      pass(0, EDGES)
      if (!level) pass(-4, ROADS) // the dark inside of a wide street
      // a watch that needs too long draws less from now on
      s.drew = Date.now() - t
      if (s.drew > 250 && level < 3) s.level = level + 1
    },

    mapLive() {
      const s = this.state, w = s.w, c = w.map, y0 = s.whole ? s.way : null
      this.set(w.dist, lost() ? '—' : P.ds, 50, true, 170); this.set(w.eta, P.eta, 34, true, 200); this.set(w.km, P.km, 24, false, 200)
      if (w.scale) this.set(w.scale, RINGS[s.zoom] < 1000 ? RINGS[s.zoom] + ' m' : '1 km', 24, false, 76)
      c.clear({ x: 0, y: 0, w: W, h: 286 })
      if (!s.way || P.lat == null) return
      const g = s.way, near = s.whole ? g.all : g.near, k = Math.cos(rad(g.lat)) * 111320, me = [(P.lng - g.lng) * k, (g.lat - P.lat) * 110540]
      let px = 150 / RINGS[s.zoom], cx = me[0], cy = me[1], a = rad(P.h || 0), my = 141
      if (s.whole) {
        let x0 = 1e9, x1 = -1e9, y1 = 1e9, y2 = -1e9
        for (let i = 0; i < near.length; i += 2) { x0 = Math.min(x0, near[i]); x1 = Math.max(x1, near[i]); y1 = Math.min(y1, near[i + 1]); y2 = Math.max(y2, near[i + 1]) }
        px = Math.min(300 / Math.max(50, x1 - x0), 236 / Math.max(50, y2 - y1)); cx = (x0 + x1) / 2; cy = (y1 + y2) / 2; a = 0; my = 143
      }
      const cos = Math.cos(a) * px, sin = Math.sin(a) * px, X = (x, y) => Math.round(MID + (x - cx) * cos + (y - cy) * sin), Y = (x, y) => Math.round(my - (x - cx) * sin + (y - cy) * cos)
      const col = lost() ? GONE : colour()
      if (!s.whole) this.town(c, px, a, my)
      c.setPaint({ color: col, line_width: 9 })
      for (let i = 0; i + 3 < near.length; i += 2) {
        const x1 = X(near[i], near[i + 1]), y1 = Y(near[i], near[i + 1]), x2 = X(near[i + 2], near[i + 3]), y2 = Y(near[i + 2], near[i + 3])
        if (Math.max(x1, x2) < -20 || Math.min(x1, x2) > W + 20 || Math.max(y1, y2) < -20 || Math.min(y1, y2) > 306) continue
        c.drawLine({ x1, y1, x2, y2, color: col }); c.drawCircle({ center_x: x2, center_y: y2, radius: 4, color: col })
      }
      const mx = X(me[0], me[1]), mY = Y(me[0], me[1]), r = s.whole ? 15 : 31, h = s.whole ? rad(P.h || 0) : 0, z = s.whole ? 0.55 : 1
      c.drawCircle({ center_x: mx, center_y: mY, radius: r + 2, color: col }); c.drawCircle({ center_x: mx, center_y: mY, radius: r - 2, color: 0x05070d })
      const q = (x, y) => ({ x: Math.round(mx + (x * Math.cos(h) - y * Math.sin(h)) * z), y: Math.round(mY + (x * Math.sin(h) + y * Math.cos(h)) * z) })
      c.drawPoly({ color: WHITE, data_array: [q(0, -19), q(14, 15), q(0, 7), q(-14, 15)] })
      const n = -a, t = (x, y) => ({ x: Math.round(40 + x * Math.cos(n) - y * Math.sin(n)), y: Math.round(28 + x * Math.sin(n) + y * Math.cos(n)) })
      c.drawPoly({ color: 0xff4136, data_array: [t(0, -15), t(13, 13), t(0, 7), t(-13, 13)] })
    },

    menuScreen() {
      const s = this.state
      this.clockAt(18)
      this.tile(23, 54, 168, 176, P.snd ? 'sound' : 'muted', P.snd ? L('Sound on', 'Son activé') : L('Muted', 'Son coupé'), WHITE, BUTTON, 26, () => { P.snd = !P.snd; this.ask('sound', { on: P.snd }); this.update() })
      this.tile(199, 54, 168, 176, 'route', L('Full route', 'Trajet entier'), WHITE, BUTTON, 26, () => { s.whole = true; s.screen = 'map'; this.update() })
      this.tile(23, 240, 168, 176, 'lost', L('Lost?', 'Perdu ?'), AMBER, BUTTON, 26, () => this.go(s.start ? 'lost' : 'mark'))
      this.tile(199, 240, 168, 176, 'end', L('End', 'Terminer'), WHITE, RED, 26, () => this.want(L('Ending the trip', 'Fin du trajet'), 'end'))
    },
    menuLive() { this.clockLive() },

    /** Three places at a time; the button below shows the next ones. */
    listScreen() {
      const s = this.state, l = P.list, n = Math.ceil(l.length / 3) || 1, more = n > 1
      this.line(P.title, 18, 30, 36, true, WHITE)
      const h = more ? 96 : 112, step = more ? 104 : 120
      l.slice(s.page * 3, s.page * 3 + 3).forEach((p, j) => {
        const y = (more ? 62 : 70) + j * step, i = s.page * 3 + j, tap = () => this.want(L('Finding the way', 'Je cherche le chemin'), 'go', { i }), to = p.la != null && P.lat != null
        this.box(14, y, 362, h, 44, BUTTON, tap)
        this.img('k_' + (ICON[p.k] || 'near'), 32, Math.round(y + h / 2 - 23), 46).addEventListener(event.CLICK_UP, tap)
        this.line(p.n, Math.round(y + h / 2 - 34), 26, 34, false, WHITE, { x: 90, w: to ? 224 : 264, left: true }).addEventListener(event.CLICK_UP, tap)
        this.line(p.s, Math.round(y + h / 2), 24, 32, false, AMBER, { x: 90, w: to ? 224 : 264, left: true }).addEventListener(event.CLICK_UP, tap)
        if (to) this.img('needle', 322, Math.round(y + h / 2 - 19), 38, { center_x: 19, center_y: 19, angle: Math.round(bearing(P.lat, P.lng, p.la, p.lo) - (s.compass == null ? P.h || 0 : s.compass)) })
      })
      if (more) { const tap = () => { s.page = (s.page + 1) % n; this.update() }; this.box(115, 378, 160, 56, 28, BUTTON, tap); this.line(L('More', 'Plus'), 378, 26, 56, true, WHITE, { w: 140 }).addEventListener(event.CLICK_UP, tap) }
    },

    waitScreen() {
      this.img('seek', MID - 55, 78, 110)
      this.sentence(this.state.waiting, 220, 34)
    },

    noteScreen() {
      const ok = () => this.go(P.nav ? 'turn' : 'start')
      this.img('phone', MID - 42, 52, 84)
      this.sentence(this.state.say, 148, this.state.say.length > 62 ? 27 : 31)
      this.box(MID - 80, 340, 160, 84, 42, BUTTON, ok)
      this.line('OK', 340, 34, 84, true, WHITE, { w: 140 }).addEventListener(event.CLICK_UP, ok)
    },

    sentence(t, top, size) {
      const o = []
      let b = ''
      for (const w of String(t).split(' ')) { if (b && wide(b + ' ' + w, size, true) > 330) { o.push(b); b = '' } b += (b ? ' ' : '') + w }
      o.push(b)
      o.slice(0, 5).forEach((l, i) => this.line(l, top + i * (size + 7), size, size + 7, true, WHITE, { w: 346 }))
    },

    arrivedScreen() {
      const d = P.done || {}
      this.ring(GREEN, GREEN, 1, 12)
      this.img('done', MID - 65, 46, 130)
      this.line(L('Arrived', 'Arrivé'), 184, 54, 54, true, WHITE)
      this.line(d.r, 240, 29, 36, false, WHITE); this.line(d.s, 278, 26, 32, false, GREEN); this.line(d.d, 356, 27, 32, false, SOFT)
      this.area(0, 0, W, H, () => { this.bright(false); this.go('start') })
    },

    /* ---------- lost: the watch's own satellites and compass, no phone needed ---------- */
    sensors(on) {
      const s = this.state
      if (on === !!s.gps) return
      if (!on) { try { s.gps.stop() } catch (e) {} try { s.mag && s.mag.stop() } catch (e) {} s.gps = s.mag = s.me = null; s.compass = null; return }
      try { s.gps = new Geolocation(); s.gps.start() } catch (e) { s.gps = {} }
      try { s.mag = new Compass(); s.mag.start() } catch (e) { s.mag = null }
    },

    place() {
      const s = this.state
      try { if (s.gps && s.gps.getStatus && s.gps.getStatus() === 'A') s.me = { lat: s.gps.getLatitude(), lng: s.gps.getLongitude() } } catch (e) {}
      try { const a = s.mag && s.mag.getStatus() ? s.mag.getDirectionAngle() : null; s.compass = typeof a === 'number' ? a : null } catch (e) {}
      this.update()
    },

    markScreen() {
      const s = this.state, me = !!s.me, save = () => { if (!s.me) return; s.start = s.me; try { localStorage.setItem('start', JSON.stringify(s.me)) } catch (e) {} this.go('lost') }
      this.img('spot', MID - 42, 48, 84)
      this.line(L('Save this spot', 'Retenir ce lieu'), 144, 38, 44, true, WHITE)
      this.line(L('An arrow will bring', 'Une flèche vous'), 194, 25, 31, false, SOFT); this.line(L('you back here', 'ramènera ici'), 225, 25, 31, false, SOFT)
      this.box(MID - 120, 286, 240, 100, 50, me ? AMBER : BUTTON, save)
      this.line(me ? L('Save', 'Retenir') : L('Finding you', 'Je vous cherche'), 286, me ? 36 : 28, 100, true, me ? 0x241300 : SOFT, { w: 220 }).addEventListener(event.CLICK_UP, save)
    },

    lostScreen() {
      const s = this.state, w = s.w, me = !!s.me
      w.arrow = this.img('big', MID - 62, 64, 124, { center_x: 62, center_y: 62, angle: 0 })
      w.arrow.setProperty(prop.VISIBLE, false)
      w.seek = this.img('seek', MID - 55, 71, 110)
      w.n = this.line('N', 0, 27, 34, true, 0xff5a4f, { x: 0, w: 40 })
      w.n.setProperty(prop.VISIBLE, false)
      w.dist = this.line('', 206, me ? 72 : 40, 74, true, WHITE)
      this.line(me ? L('straight line to start', 'du départ, en ligne droite') : L('stay in the open', 'restez à découvert'), 280, 26, 34, false, SOFT)
      const sos = this.box(MID - 88, 334, 176, 96, 48, RED), a = this.line('SOS', 340, 38, 44, true, WHITE, { w: 150 }), b = this.line(L('hold 3 sec', 'tenir 3 s'), 382, 21, 28, false, WHITE, { w: 150 })
      const down = () => { clearTimeout(s.hold); sos.setProperty(prop.COLOR, 0x8c0d09); s.hold = setTimeout(() => { sos.setProperty(prop.COLOR, RED); this.help() }, 3000) }, up = () => { clearTimeout(s.hold); sos.setProperty(prop.COLOR, RED) }
      for (const q of [sos, a, b]) { q.addEventListener(event.CLICK_DOWN, down); q.addEventListener(event.CLICK_UP, up); q.addEventListener(event.MOVE_OUT, up) }
      const again = () => this.go('mark')
      this.area(40, 200, 310, 118, again)
    },
    lostLive() {
      const s = this.state, w = s.w
      if (!s.me) return this.set(w.dist, L('Finding you', 'Je vous cherche'), 40, true, 350)
      const m = metres(s.me.lat, s.me.lng, s.start.lat, s.start.lng), way = s.compass != null
      this.set(w.dist, m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', fr() ? ',' : '.') + ' km' : Math.round(m / 10) * 10 + ' m', 72, true, 350)
      w.arrow.setProperty(prop.VISIBLE, way); w.n.setProperty(prop.VISIBLE, way); w.seek.setProperty(prop.VISIBLE, !way)
      if (!way) return
      const t = rad(-s.compass)
      w.arrow.setProperty(prop.MORE, { angle: Math.round(bearing(s.me.lat, s.me.lng, s.start.lat, s.start.lng) - s.compass) })
      w.n.setProperty(prop.MORE, { x: Math.round(MID + 104 * Math.sin(t) - 20), y: Math.round(118 - 100 * Math.cos(t)) })
    },

    /** Opens the watch's phone app. It never calls by itself. */
    help() { this.buzz(1); try { launchApp({ appId: SYSTEM_APP_PHONE, native: true }) } catch (e) { this.note(L('Call from your phone', 'Appelez avec votre téléphone')) } },
  }),
)
