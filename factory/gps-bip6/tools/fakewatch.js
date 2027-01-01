// A stand-in for the watch's own parts (@zos/*, zml), drawing in a browser page. Used by tools/check.cjs; never part of the app.
const host = document.getElementById('w')
const hex = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0').slice(-6)
export const widget = new Proxy({}, { get: (_, k) => k }), align = widget, prop = widget, event = widget
export const setStatusBarVisible = () => {}
export const setPageBrightTime = () => {}, pauseDropWristScreenOff = () => {}
export const statSync = () => ({ size: 123456 })
export const getDeviceInfo = () => ({ width: 390, height: 450, deviceSource: 9765120 })
class W {
  constructor(k, o) { this.k = k; this.o = { ...o }; this.e = document.createElement(k === 'CANVAS' ? 'canvas' : 'div'); host.append(this.e); this.e.style.position = 'absolute'; if (k === 'CANVAS') { this.e.width = o.w; this.e.height = o.h; this.g = this.e.getContext('2d'); this.g.lineCap = 'butt' } this.show() }
  show() {
    const o = this.o, s = this.e.style
    Object.assign(s, { left: o.x + 'px', top: o.y + 'px', width: o.w + 'px', height: o.h + 'px', overflow: 'hidden' })
    if (this.k === 'FILL_RECT') { s.background = hex(o.color); s.borderRadius = (o.radius || 0) + 'px'; s.opacity = o.alpha == null ? 1 : o.alpha / 255 }
    if (this.k === 'TEXT') { Object.assign(s, { color: hex(o.color), fontSize: o.text_size + 'px', lineHeight: o.h + 'px', textAlign: 'left', textIndent: 0, whiteSpace: 'nowrap', fontFamily: /b.ttf/.test(o.font) ? 'B' : 'M' }); this.e.textContent = o.text; const r = document.createRange(); r.selectNodeContents(this.e); const wide = r.getBoundingClientRect().width; if (o.align_h === 'CENTER_H') s.textIndent = Math.max(0, (o.w - wide) / 2) + 'px'; if (wide > o.w) window.cut = (window.cut || []).concat(o.text) }
    if (this.k === 'IMG') { if (!this.i) { this.i = new Image(); this.e.append(this.i) } const u = window.assets(o.src); if (this.u !== u) this.i.src = this.u = u; Object.assign(this.i.style, { position: 'absolute', left: (o.pos_x || 0) + 'px', top: (o.pos_y || 0) + 'px', transformOrigin: `${(o.center_x || 0) - (o.pos_x || 0)}px ${(o.center_y || 0) - (o.pos_y || 0)}px`, transform: `rotate(${o.angle || 0}deg)` }) }
  }
  setProperty(p, v) { if (p === 'VISIBLE') { this.e.style.display = v ? '' : 'none'; return } if (p === 'MORE') Object.assign(this.o, v); else this.o[p.toLowerCase()] = v; this.show() }
  addEventListener(t, f) { this.e.addEventListener('click', f) }
  setPaint(o) { if (o.color != null) this.g.strokeStyle = hex(o.color); if (o.line_width) this.g.lineWidth = o.line_width }
  clear() { this.g.clearRect(0, 0, 9999, 9999) }
  drawLine(o) { this.g.beginPath(); this.g.moveTo(o.x1, o.y1); this.g.lineTo(o.x2, o.y2); this.g.stroke() }
  drawPoly(o) { this.g.fillStyle = hex(o.color); this.g.beginPath(); o.data_array.forEach((p, i) => (i ? this.g.lineTo(p.x, p.y) : this.g.moveTo(p.x, p.y))); this.g.fill() }
  drawCircle(o) { this.g.fillStyle = hex(o.color); this.g.beginPath(); this.g.arc(o.center_x, o.center_y, o.radius, 0, 7); this.g.fill() }
}
export const createWidget = (k, o) => new W(k, o)
export const BasePage = (o) => o
globalThis.Page = (o) => { window.page = o; o.request = (q) => window.phone(q, o); o.onInit(); o.build() }
