// A stand-in for the watch's own parts (@zos/*, zml), drawing in a browser page. Used by tools/check.cjs; never part of the app.
const host = document.getElementById('w')
const hex = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0').slice(-6)
const names = new Proxy({}, { get: (_, k) => k })
export const widget = names, text_style = names, inputType = names, align = names, prop = names, event = names
export const setStatusBarVisible = () => {}
const nil = () => {}
export const setPageBrightTime = nil, pauseDropWristScreenOff = nil, resetPageBrightTime = nil, resetDropWristScreenOff = nil, setWakeUpRelaunch = nil, offGesture = nil, deleteKeyboard = nil
export const GESTURE_RIGHT = 'right', SYSTEM_APP_PHONE = 9, VIBRATOR_SCENE_SHORT_STRONG = 's', VIBRATOR_SCENE_DURATION = 'l'
window.log = []
export const onGesture = (o) => { window.swipe = () => o.callback('right') }
export const launchApp = (o) => window.log.push('launch ' + o.appId)
export const createKeyboard = (o) => o.onComplete(null, { data: window.spoken })
export const getLanguage = () => (window.french ? 6 : 2)
export const localStorage = { getItem: (k) => (k in window.kept ? window.kept[k] : null), setItem: (k, v) => { window.kept[k] = v } }
export class LocalStorage { constructor(f) { this.f = f } getItem(k) { return localStorage.getItem(this.f + k) } setItem(k, v) { localStorage.setItem(this.f + k, v) } }
window.kept = { stay: 2, ver: '0.4.1' } // check.cjs asks for the background part when it wants it
export class Vibrator { setMode(o) { this.m = o.mode } start() { window.log.push('buzz ' + this.m) } stop() {} }
export class Compass { start() {} stop() {} getStatus() { return true } getDirectionAngle() { return 20 } }
export class Geolocation { start() {} stop() {} getStatus() { return window.gps ? 'A' : 'V' } getLatitude() { return window.gps[0] } getLongitude() { return window.gps[1] } }
export class Time { getHours() { return 10 } getFormatHour() { return 10 } getMinutes() { return window.minute || 8 } onPerMinute(f) { window.perMinute = f } }
// the parts for the background service
window.allowed = 0
export const queryPermission = (o) => o.permissions.map(() => window.allowed), requestPermission = (o) => { window.log.push('permission'); window.allowed = 2; o.callback(o.permissions.map(() => 2)); return 0 }
export const start = (o) => { window.log.push('service ' + o.file); window.running = [o.file]; import('/' + o.file + '.js').then(() => o.complete_func({ result: true })); return 0 }, stop = (o) => { window.log.push('stop ' + o.file); window.running = []; setTimeout(() => o.complete_func({ result: true }), 50); return 0 }, getAllAppServices = () => window.running || []
export const set = (o) => { window.log.push('alarm ' + o.url + ' ' + o.param); return window.noAlarm ? 0 : 1 }, notify = (o) => { window.log.push('notify ' + o.content); return 1 }
export const statSync = () => ({ size: 123456 })
export const getDeviceInfo = () => ({ width: 390, height: 450, deviceSource: 9765120 })
class W {
  constructor(k, o) { this.k = k; this.o = { ...o }; this.e = document.createElement(k === 'CANVAS' ? 'canvas' : 'div'); host.append(this.e); this.e.style.position = 'absolute'; if (k === 'CANVAS') { this.e.width = o.w; this.e.height = o.h; this.g = this.e.getContext('2d'); this.g.lineCap = 'butt' } this.show() }
  show() {
    const o = this.o, s = this.e.style
    Object.assign(s, { left: o.x + 'px', top: o.y + 'px', width: o.w + 'px', height: o.h + 'px', overflow: 'hidden' })
    if (this.k === 'FILL_RECT') { s.background = o.alpha === 0 ? 'transparent' : hex(o.color); s.borderRadius = (o.radius || 0) + 'px'; s.opacity = !o.alpha ? 1 : o.alpha / 255 }
    if (this.k === 'TEXT') { Object.assign(s, { color: hex(o.color), fontSize: o.text_size + 'px', lineHeight: o.h + 'px', textAlign: 'left', textIndent: 0, whiteSpace: 'nowrap', fontFamily: /b.ttf/.test(o.font) ? 'B' : 'M' }); this.e.textContent = o.text; const r = document.createRange(); r.selectNodeContents(this.e); const wide = r.getBoundingClientRect().width; if (o.align_h !== 'LEFT') s.textIndent = Math.max(0, (o.w - wide) / (o.align_h === 'RIGHT' ? 1 : 2)) + 'px'; if (wide > o.w + 1) window.cut = (window.cut || []).concat(o.text) }
    if (this.k === 'IMG') { if (!this.i) { this.i = new Image(); this.e.append(this.i) } const u = '/assets/bip-6/' + o.src; if (this.u !== u) this.i.src = this.u = u; Object.assign(this.i.style, { position: 'absolute', left: (o.pos_x || 0) + 'px', top: (o.pos_y || 0) + 'px', transformOrigin: `${(o.center_x || 0) - (o.pos_x || 0)}px ${(o.center_y || 0) - (o.pos_y || 0)}px`, transform: `rotate(${o.angle || 0}deg)` }) }
  }
  setProperty(p, v) { if (this.dead) throw new Error('changed after it was deleted'); if (p === 'VISIBLE') { this.e.style.display = v ? '' : 'none'; return } if (p === 'MORE') Object.assign(this.o, v); else this.o[p.toLowerCase()] = v; this.show() }
  addEventListener(t, f) { this.e.addEventListener({ CLICK_UP: 'pointerup', CLICK_DOWN: 'pointerdown', MOVE_OUT: 'pointerleave' }[t], f) }
  setPaint(o) { if (o.color != null) this.g.strokeStyle = hex(o.color); if (o.line_width) this.g.lineWidth = o.line_width }
  clear() { this.g.clearRect(0, 0, 9999, 9999) }
  drawLine(o) { this.g.beginPath(); this.g.moveTo(o.x1, o.y1); this.g.lineTo(o.x2, o.y2); this.g.stroke() }
  drawPoly(o) { this.g.fillStyle = hex(o.color); this.g.beginPath(); o.data_array.forEach((p, i) => (i ? this.g.lineTo(p.x, p.y) : this.g.moveTo(p.x, p.y))); this.g.fill() }
  drawCircle(o) { this.g.fillStyle = hex(o.color); this.g.beginPath(); this.g.arc(o.center_x, o.center_y, o.radius, 0, 7); this.g.fill() }
}
export const createWidget = (k, o) => { if (!k || !o) throw new Error('bad widget'); return new W(k, o) }
export const deleteWidget = (w) => { if (w.dead) throw new Error('deleted twice'); w.dead = true; w.e.remove() }
// zml: the page and the phone half talk to each other, as JSON, a little later
const say = (to, q) => new Promise((ok) => setTimeout(() => { const p = JSON.parse(JSON.stringify(q)); window.bytes = Math.max(window.bytes || 0, JSON.stringify(q).length); window[to].onCall(p); ok() }, 20))
const store = {}
window.settings = { settingsStorage: { getItem: (k) => store[k], setItem: (k, v) => { store[k] = v } } }
export const BasePage = (o) => o, BaseSideService = (o) => o
window.AppSideService = (o) => { window.side = o; o.call = (q) => say('page', q); o.fetch = async (q) => { const r = await fetch('/k', { method: q.method, headers: q.headers, body: q.body }); return { status: r.status, body: await r.json() } }; o.onInit(); o.onRun() }
window.AppService = (o) => { window.service = o; o.request = (q) => new Promise((ok) => window.side.onRequest(JSON.parse(JSON.stringify(q)), (e, r) => ok(r))); o.onInit() }
window.Page = (o) => { window.page = o; o.call = (q) => say('side', q); o.onInit(); o.build() }
