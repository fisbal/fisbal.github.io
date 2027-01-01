/* Kelali OS on older phones, first of all iPhones that stop at iOS 15 or 16 (iPhone 8, X…): adds the few things their
   browser lacks. Loaded before everything else. Each part looks first whether the browser already has it, so nothing
   changes on up-to-date phones and computers. Also runs at the top of the app's workers there (see Worker below). */
(() => {
const W = typeof document === 'undefined' ? null : window, me = W ? document.currentScript.src : '';

/* ---------- small functions ---------- */
if (!AbortSignal.timeout) AbortSignal.timeout = ms => { const c = new AbortController(); setTimeout(() => { let e; try { e = new DOMException('The operation timed out.', 'TimeoutError'); } catch {} c.abort(e); }, ms); return c.signal; };
for (const A of [Array, Int8Array.prototype.__proto__.constructor]) if (!A.prototype.findLastIndex) Object.defineProperties(A.prototype, {
  findLastIndex: { configurable: true, writable: true, value(f, t) { for (let i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return i; return -1; } },
  findLast: { configurable: true, writable: true, value(f, t) { const i = this.findLastIndex(f, t); return i < 0 ? undefined : this[i]; } }
});
if (!self.structuredClone) self.structuredClone = v => JSON.parse(JSON.stringify(v));
if (W && W.CanvasRenderingContext2D && !CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r = 0) {
  let q = (typeof r === 'number' ? [r] : [...r]).map(v => +(v?.x ?? v) || 0);
  q = q.length === 1 ? [q[0], q[0], q[0], q[0]] : q.length === 2 ? [q[0], q[1], q[0], q[1]] : q.length === 3 ? [q[0], q[1], q[2], q[1]] : q;
  const k = Math.min(1, ...[[w, q[0] + q[1]], [w, q[2] + q[3]], [h, q[0] + q[3]], [h, q[1] + q[2]]].map(([a, b]) => b ? Math.abs(a) / b : 1)), [a, b, c, d] = q.map(v => v * k);
  this.moveTo(x + a, y); this.lineTo(x + w - b, y); this.arcTo(x + w, y, x + w, y + b, b); this.lineTo(x + w, y + h - c); this.arcTo(x + w, y + h, x + w - c, y + h, c);
  this.lineTo(x + d, y + h); this.arcTo(x, y + h, x, y + h - d, d); this.lineTo(x, y + a); this.arcTo(x, y, x + a, y, a); this.closePath();
};

/* ---------- unpacking the map files (iOS before 16.4) ---------- */
if (!self.DecompressionStream || !self.CompressionStream) {
  const src = new URL('fflate.js', me || self.gpsCompat).href; // in a worker, gpsCompat holds this file's address
  if (W) document.write('<script src="' + src + '"><\/script>'); else importScripts(src);
  const make = kind => class { constructor() {
    const parts = []; let n = 0;
    const t = new TransformStream({
      transform(c) { const u = c instanceof Uint8Array ? c : new Uint8Array(c.buffer || c); parts.push(u); n += u.length; },
      flush(o) { const all = new Uint8Array(n); let i = 0; for (const p of parts) { all.set(p, i); i += p.length; } o.enqueue(self.fflate[kind](all)); }
    });
    this.readable = t.readable; this.writable = t.writable;
  } };
  self.DecompressionStream = make('gunzipSync'); self.CompressionStream = make('gzipSync');
  if (W) { // the app's workers are made from text and start without this file: put it in front
    const Real = W.Worker;
    W.Worker = function (url, o) {
      if (!/^blob:/.test(url) || o?.type === 'module') return new Real(url, o);
const x = new XMLHttpRequest(); x.open('GET', url, false); x.send(); // read now: its address may be closed right after
      return new Real(URL.createObjectURL(new Blob([`self.gpsCompat=${JSON.stringify(me)};importScripts(${JSON.stringify(me)});\n`, x.responseText], { type: 'text/javascript' })), o);
    };
    W.Worker.prototype = Real.prototype;
  }
}
if (!W) return;

/* ---------- colours: light-dark() (iOS before 17.5) and color-mix() (before 16.2) ----------
   Without them the panels had no background and every colour was missing. Rewritten into two switches that
   follow the day or night look: var(--ld-l, day) var(--ld-d, night). */
const noLD = !CSS.supports('color', 'light-dark(red,blue)'), noMix = !CSS.supports('color', 'color-mix(in srgb,red 50%,blue)');
function swap(css, name, f) {
  let out = '', i = 0;
  for (;;) {
    const a = css.indexOf(name + '(', i); if (a < 0) return out + css.slice(i);
    const args = []; let d = 1, j = a + name.length + 1, s = j;
    for (; j < css.length && d; j++) { const c = css[j]; if (c === '(') d++; else if (c === ')') { if (!--d) args.push(css.slice(s, j)); } else if (c === ',' && d === 1) { args.push(css.slice(s, j)); s = j + 1; } }
    out += css.slice(i, a) + f(args.map(x => swap(x.trim(), name, f))); i = j;
  }
}
const fix = css => {
  if (noMix) css = swap(css, 'color-mix', a => a[1].replace(/\s+[\d.]+%$/, ''));
  if (noLD) css = swap(css, 'light-dark', a => `var(--ld-l,${a[0]}) var(--ld-d,${a[1]})`);
  return css;
};
if (noLD || noMix) {
  const add = (css, at) => { const s = document.createElement('style'); s.dataset.fixed = 1; s.textContent = css; at ? at.replaceWith(s) : document.head.append(s); };
  add(':root{--ld-l:initial;--ld-d: }@media (prefers-color-scheme:dark){:root{--ld-l: ;--ld-d:initial}}:root[style*="color-scheme: dark"]{--ld-l: ;--ld-d:initial}');
  const link = document.querySelector('link[href="style.css"]');
  try { const x = new XMLHttpRequest(); x.open('GET', link.href, false); x.send(); if (x.status === 200) add(fix(x.responseText), link); } catch {}
  // the style sheets that the app's files add later
  new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.nodeName === 'STYLE' && !n.dataset.fixed) { n.dataset.fixed = 1; const t = n.textContent, f = fix(t); if (f !== t) n.textContent = f; } })
    .observe(document.documentElement, { childList: true, subtree: true });
}
})();
