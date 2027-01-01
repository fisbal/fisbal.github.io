import { BasePage } from '@zeppos/zml/base-page'
import { createWidget, widget, align, prop, event, setStatusBarVisible } from '@zos/ui'
import { setPageBrightTime, pauseDropWristScreenOff } from '@zos/display'
import { statSync } from '@zos/fs'
import { getDeviceInfo } from '@zos/device'
import { DEMO } from './demo'

// The map test: the same walk on a real map, first drawn line by line on the watch, then as a picture that turns with you,
// then a picture sent from the phone. The last screen shows how fast each one was.
const W = 390, H = 450, CX = 195, CY = 225, S = 0.15 // pixels in one decimetre: 100 m is the ring
const PINK = 0xff4fd8, BOLD = 'fonts/b.ttf', MED = 'fonts/m.ttf'

// the walk: 1.4 m a second would be dull, so four times that
const way = []
for (let i = 0; i < DEMO.way.length; i += 2) way.push([DEMO.way[i], DEMO.way[i + 1]])
const steps = []
let sum = 0
for (let i = 0; i + 1 < way.length; i++) {
  const d = Math.hypot(way[i + 1][0] - way[i][0], way[i + 1][1] - way[i][1])
  steps.push([sum, d])
  sum += d
}
function at(dm) {
  let i = 0
  while (i + 1 < steps.length && steps[i][0] + steps[i][1] < dm) i++
  const t = Math.min(1, (dm - steps[i][0]) / (steps[i][1] || 1)), a = way[i], b = way[i + 1]
  return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, h: (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI, i }
}
const turnTo = (h, to, k) => h + ((((to - h + 540) % 360) + 360) % 360 - 180) * k

const box = (a) => {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (let i = 0; i < a.length; i += 2) { x0 = Math.min(x0, a[i]); x1 = Math.max(x1, a[i]); y0 = Math.min(y0, a[i + 1]); y1 = Math.max(y1, a[i + 1]) }
  return { a, x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.hypot(x1 - x0, y1 - y0) / 2 }
}

Page(
  BasePage({
    state: {},

    onInit() {
      try { setStatusBarVisible(false) } catch (e) {}
      try { setPageBrightTime({ brightTime: 300000 }); pauseDropWristScreenOff({ duration: 300000 }) } catch (e) {}
    },

    build() {
      const s = this.state
      s.houses = DEMO.houses.map(box)
      s.roads = DEMO.roads.map((r) => { const b = box(r.slice(1)); b.w = r[0]; return b })
      createWidget(widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: 0x0a1020 })
      s.canvas = createWidget(widget.CANVAS, { x: 0, y: 0, w: W, h: H })
      s.pic = createWidget(widget.IMG, { x: 0, y: 0, w: W, h: H, pos_x: CX - 450, pos_y: CY - 450, center_x: CX, center_y: CY, angle: 0, src: 'ground.png' })
      s.pic.setProperty(prop.VISIBLE, false)
      const dial = createWidget(widget.CANVAS, { x: CX - 40, y: CY - 40, w: 80, h: 80 })
      dial.drawCircle({ center_x: 40, center_y: 40, radius: 33, color: PINK })
      dial.drawCircle({ center_x: 40, center_y: 40, radius: 29, color: 0x05070d })
      dial.drawPoly({ color: 0xffffff, data_array: [{ x: 40, y: 21 }, { x: 54, y: 55 }, { x: 40, y: 47 }, { x: 26, y: 55 }] })
      createWidget(widget.FILL_RECT, { x: 0, y: 0, w: W, h: 84, color: 0 })
      createWidget(widget.FILL_RECT, { x: 0, y: 370, w: W, h: 80, color: 0 })
      const text = (y, h, size, color, font) => createWidget(widget.TEXT, { x: 10, y, w: W - 20, h, text_size: size, color, font, align_h: align.CENTER_H, align_v: align.CENTER_V, text: '' })
      s.top = text(14, 62, 46, 0xffffff, BOLD)
      s.low = text(374, 36, 28, 0xffb257, BOLD)
      s.sub = text(408, 30, 22, 0xc7d2ee, MED)
      // the last screen
      s.end = [createWidget(widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: 0 })]
      s.rows = []
      for (let i = 0; i < 8; i++) { const t = text(28 + i * 49, 46, i ? 25 : 34, i ? 0xffffff : PINK, i ? MED : BOLD); s.rows.push(t); s.end.push(t) }
      s.end[0].addEventListener(event.CLICK_UP, () => { if (s.done) this.begin() })
      this.begin()
    },

    begin() {
      const s = this.state
      s.done = false
      s.end.forEach((w) => w.setProperty(prop.VISIBLE, false))
      s.out = ['', '', '', '']
      this.run('1 of 3', 'Drawn on the watch', (p, h) => this.drawn(p, h), (r) => {
        s.out[0] = r
        s.canvas.clear({ x: 0, y: 0, w: W, h: H })
        s.pic.setProperty(prop.VISIBLE, true)
        this.run('2 of 3', 'Picture that turns', (p, h) => this.turned(p, h, 900), (q) => { s.out[1] = q; this.sent() })
      })
    },

    /** Moves along the walk for 9 seconds and counts how often the screen could follow. */
    run(no, name, draw, then) {
      const s = this.state, t0 = Date.now()
      let n = 0, work = 0, worst = 0, last = t0, h = at(900).h
      s.top.setProperty(prop.TEXT, 'Test ' + no)
      s.low.setProperty(prop.TEXT, name)
      const tick = () => {
        const now = Date.now(), t = now - t0
        if (t > 9000) return then(`${Math.round((n * 10000) / t) / 10} a second, ${Math.round(work / n)} ms, worst ${worst}`)
        const p = at(900 + (t / 1000) * 190)
        h = turnTo(h, p.h, 0.25)
        try { draw(p, h) } catch (e) { return then('error ' + String(e.message || e).slice(0, 40)) }
        const d = Date.now() - now
        work += d
        if (n) worst = Math.max(worst, now - last)
        last = now
        if (n++ % 10 === 0) s.sub.setProperty(prop.TEXT, `${Math.round((n * 10000) / Math.max(1, t)) / 10} a second`)
        s.timer = setTimeout(tick, Math.max(5, 40 - d))
      }
      tick()
    },

    drawn(p, h) {
      const s = this.state, c = s.canvas, a = (h * Math.PI) / 180, cos = Math.cos(a) * S, sin = Math.sin(a) * S, R = 300 / S
      const X = (x, y) => Math.round(CX + (x - p.x) * cos + (y - p.y) * sin), Y = (x, y) => Math.round(CY - (x - p.x) * sin + (y - p.y) * cos)
      const near = (b) => Math.hypot(b.x - p.x, b.y - p.y) < R + b.r
      c.clear({ x: 0, y: 0, w: W, h: H })
      for (const b of s.houses) {
        if (!near(b)) continue
        const q = []
        for (let i = 0; i < b.a.length; i += 2) q.push({ x: X(b.a[i], b.a[i + 1]), y: Y(b.a[i], b.a[i + 1]) })
        if (q.length > 2) c.drawPoly({ data_array: q, color: 0x22305a })
      }
      const line = (g, color, w) => {
        c.setPaint({ color, line_width: w })
        for (let i = 0; i + 3 < g.length; i += 2) c.drawLine({ x1: X(g[i], g[i + 1]), y1: Y(g[i], g[i + 1]), x2: X(g[i + 2], g[i + 3]), y2: Y(g[i + 2], g[i + 3]), color })
      }
      const r = s.roads.filter(near)
      r.forEach((b) => line(b.a, 0x5f7fd0, Math.round((b.w + 2.4) * 1.5)))
      r.forEach((b) => line(b.a, 0x323c56, Math.round(b.w * 1.5)))
      line(DEMO.way, PINK, 8)
    },

    turned(p, h, side) {
      const s = this.state
      // the place we stand on comes to the middle, and the picture turns around it
      s.pic.setProperty(prop.MORE, { x: 0, y: 0, w: W, h: H, pos_x: Math.round(CX - side / 2 - p.x * S), pos_y: Math.round(CY - side / 2 - p.y * S), center_x: CX, center_y: CY, angle: Math.round(-h) })
    },

    sent() {
      const s = this.state
      s.top.setProperty(prop.TEXT, 'Test 3 of 3')
      s.low.setProperty(prop.TEXT, 'Picture from the phone')
      s.sub.setProperty(prop.TEXT, 'asking the phone')
      s.t0 = Date.now()
      s.over = false
      s.timer = setTimeout(() => this.finish('no picture after 90 s'), 90000)
      this.request({ method: 'PICTURE' }, { timeout: 60000 })
        .then((r) => { if (r && r.ok) { s.out[3] = `phone: ${r.got} + ${r.made} ms`; s.t1 = Date.now() } else this.finish('phone: ' + ((r && r.why) || 'no answer')) })
        .catch((e) => this.finish('phone: ' + String((e && e.message) || e).slice(0, 30)))
    },

    onReceivedFile(file) {
      const s = this.state
      if (!file || s.over) return
      const t = Date.now()
      file.on('progress', (e) => { const d = (e && e.data) || {}; if (d.fileSize) s.sub.setProperty(prop.TEXT, Math.round((d.loadedSize / d.fileSize) * 100) + ' %') })
      file.on('change', (e) => {
        const r = e && e.data && e.data.readyState
        if (r === 'error' || r === 'canceled') return this.finish('sending stopped')
        if (r !== 'transferred' || s.over) return
        const now = Date.now()
        let kb = '?'
        try { kb = Math.round(statSync({ path: String(file.filePath).replace('data://', '') }).size / 1024) } catch (x) {}
        s.pic.setProperty(prop.MORE, { x: 0, y: 0, w: W, h: H, src: file.filePath })
        clearTimeout(s.timer)
        s.over = true
        const sec = (v) => Math.round(v / 100) / 10
        this.run('3 of 3', 'Picture from the phone', (p, h) => this.turned(p, h, 720), (q) => { s.out[3] += ', ' + q.split(' ')[0] + '/s'; s.over = false; this.finish(`${sec(now - (s.t1 || t))} s to send, ${kb} KB`) })
      })
    },

    finish(r) {
      const s = this.state
      if (s.over || s.done) return
      clearTimeout(s.timer)
      s.over = s.done = true
      s.out[2] = r
      let d = {}
      try { d = getDeviceInfo() } catch (e) {}
      const t = ['Map test done', '1: ' + s.out[0], '2: ' + s.out[1], '3: ' + s.out[2], s.out[3], `${d.width || '?'}x${d.height || '?'}, ${d.deviceSource || '?'}`, 'Please take a photo', 'Tap to run it again']
      s.rows.forEach((w, i) => w.setProperty(prop.TEXT, t[i]))
      s.end.forEach((w) => w.setProperty(prop.VISIBLE, true))
    },

    onDestroy() { clearTimeout(this.state.timer) },
  }),
)
