/* GPS OS 3D roads: real-width raised road slabs with a light kerb lip, smooth curves and painted markings,
   built in the app from the map's own road lines (OpenStreetMap data, OpenFreeMap tiles).
   Why: the map tiles store roads as simplified centre lines, so drawing them as wide lines melts junctions into blobs
   and lets dashes and yellow lines run through crossings. Here the roads become a small road network instead:
   tile copies are clipped and de-duplicated, roads are split at their junctions, curves are smoothed, and every
   kerb, edge line and lane line is cut where it enters another road's asphalt, so markings stop at junctions like real paint. */
(function () {
  'use strict';
  const map = window.gpsMap; if (!map) return;
  const H = 0.22, KERB = 0.16, PAINT = 0.04; // slab height, kerb lip above the slab, paint thickness (metres)
  window.gpsRoadLift = 0; // car3d lifts the car onto the slab when 3D roads are shown
  const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'raceway', 'busway', 'service'];
  const SRC = 'r3d';
  let origin = null, busy = false, timer = 0, on = false, worker = null, local = null, seq = 0;

  const styleName = () => (window.gpsS && window.gpsS.style) || 'streets';
  const wanted = () => map.getZoom() >= 15 && !/satellite|hybrid/.test(styleName());

/* The geometry engine runs in a background worker (so the car keeps gliding while roads are built); it is plain
   functions with no map access, and also runs in the page if workers are unavailable. */
function ENGINE() {
  // [two-way width, one-way carriageway width, rank]
  const W = { motorway: [14, 11.5, 0], trunk: [14, 11.5, 0], primary: [13, 7.5, 1], secondary: [11, 7, 2], tertiary: [9.5, 6.5, 3],
    minor: [8, 5, 4], raceway: [8, 5, 4], busway: [8, 5, 4], service: [5, 3.5, 5] };

  // ---------- projection helpers (local metres around an origin) ----------
  let kx = 1, ky = 110540, o0 = [0, 0];
  const toM = (lng, lat) => [(lng - o0[0]) * kx, (lat - o0[1]) * ky];
  const toLL = p => [o0[0] + p[0] / kx, o0[1] + p[1] / ky];
  const tileXY = (lng, lat) => {
    const n = 16384, s = Math.sin(lat * Math.PI / 180);
    return [(lng + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
  };

  // Liang–Barsky clip of segment a→b (tile coords) to box; returns [t0,t1] or null
  function clipT(a, b, x0, y0, x1, y1) {
    let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
      if (p === 0) { if (q < 0) return null; continue; }
      const r = q / p; if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return t1 - t0 > 1e-9 ? [t0, t1] : null;
  }

  // ---------- build the road network ----------
  function collect(feats, radius) {
    const segs = new Map(); // dedupe
    const lim = radius * radius;
    for (const f of feats) {
      const p = f.p; if (!W[p.class] || p.brunnel === 'tunnel') continue;
      const lines = f.L;
      // which z14 tile this copy came from: the tile holding the middle of its bounding box
      let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
      const T = lines.map(l => l.map(c => { const t = tileXY(c[0], c[1]); mnx = Math.min(mnx, t[0]); mny = Math.min(mny, t[1]); mxx = Math.max(mxx, t[0]); mxy = Math.max(mxy, t[1]); return t; }));
      const tx = Math.floor((mnx + mxx) / 2), ty = Math.floor((mny + mxy) / 2);
      const sig = p.class + '|' + (p.oneway === 1 ? 1 : 0);
      lines.forEach((l, li) => {
        for (let i = 0; i + 1 < l.length; i++) {
          const ct = clipT(T[li][i], T[li][i + 1], tx, ty, tx + 1, ty + 1); if (!ct) continue;
          const a = l[i], b = l[i + 1];
          const A = toM(a[0] + (b[0] - a[0]) * ct[0], a[1] + (b[1] - a[1]) * ct[0]);
          const B = toM(a[0] + (b[0] - a[0]) * ct[1], a[1] + (b[1] - a[1]) * ct[1]);
          if (A[0] * A[0] + A[1] * A[1] > lim && B[0] * B[0] + B[1] * B[1] > lim) continue;
          const ka = key(A), kb = key(B); if (ka === kb) continue;
          const k = (ka < kb ? ka + '_' + kb : kb + '_' + ka) + '|' + p.class;
          if (!segs.has(k)) segs.set(k, { a: A, b: B, ka, kb, cls: p.class, one: p.oneway === 1, sig });
        }
      });
    }
    return [...segs.values()];
  }
  const key = p => Math.round(p[0] * 4) + ',' + Math.round(p[1] * 4); // 25 cm grid

  function network(segs) {
    const nodes = new Map();
    const node = (k, p) => { let n = nodes.get(k); if (!n) nodes.set(k, n = { p, e: [] }); return n; };
    segs.forEach((s, i) => { s.i = i; node(s.ka, s.a).e.push(s); node(s.kb, s.b).e.push(s); });
    // a side road whose end sits on another road between that road's vertices: join it to that road
    const grid = new Map(), G = 30, gk = (x, y) => Math.floor(x / G) + ':' + Math.floor(y / G);
    segs.forEach(s => { const x0 = Math.min(s.a[0], s.b[0]), x1 = Math.max(s.a[0], s.b[0]), y0 = Math.min(s.a[1], s.b[1]), y1 = Math.max(s.a[1], s.b[1]);
      for (let x = Math.floor(x0 / G); x <= Math.floor(x1 / G); x++) for (let y = Math.floor(y0 / G); y <= Math.floor(y1 / G); y++) { const k = x + ':' + y; (grid.get(k) || grid.set(k, []).get(k)).push(s); } });
    const extra = [];
    for (const [k, n] of nodes) {
      if (n.e.length !== 1) continue;
      let best = null, bd = 2.5;
      for (const s of grid.get(gk(n.p[0], n.p[1])) || []) {
        if (s === n.e[0] || s.dead) continue;
        const pr = proj(n.p, s.a, s.b); if (pr.d < bd) { bd = pr.d; best = { s, pr }; }
      }
      if (!best) continue;
      const { s, pr } = best;
      const la = Math.hypot(pr.q[0] - s.a[0], pr.q[1] - s.a[1]), lb = Math.hypot(pr.q[0] - s.b[0], pr.q[1] - s.b[1]);
      let target;
      if (la < 0.6) target = nodes.get(s.ka); else if (lb < 0.6) target = nodes.get(s.kb);
      else { // split s at the projection
        const qk = key(pr.q); target = node(qk, pr.q);
        const s2 = { ...s, a: pr.q, ka: qk }; s.dead = false;
        const nb = nodes.get(s.kb); nb.e[nb.e.indexOf(s)] = s2;
        s.b = pr.q; s.kb = qk; target.e.push(s, s2); extra.push(s2);
      }
      if (target === n) continue;
      // move the dangling end onto the target node
      const e = n.e[0]; if (e.ka === k) { e.ka = key(target.p); e.a = target.p; } else { e.kb = key(target.p); e.b = target.p; }
      target.e.push(e); n.e = [];
    }
    const all = segs.concat(extra);
    for (const [k, n] of nodes) if (!n.e.length) nodes.delete(k);
    // chains: follow two-edge nodes of the same road kind; break at junctions, dead ends and class changes
    const isBreak = n => n.e.length !== 2 || n.e[0].sig !== n.e[1].sig;
    const used = new Set(), chains = [];
    const other = (s, k) => s.ka === k ? s.kb : s.ka;
    for (const [k, n] of nodes) {
      if (!isBreak(n)) continue;
      for (const s0 of n.e) {
        if (used.has(s0)) continue;
        const pts = [n.p]; let s = s0, ck = k;
        const ch = { cls: s0.cls, one: s0.one, start: k };
        for (;;) {
          used.add(s); ck = other(s, ck); const nn = nodes.get(ck); pts.push(nn.p);
          if (isBreak(nn)) break;
          const ns = nn.e[0] === s ? nn.e[1] : nn.e[0]; if (used.has(ns)) break; s = ns;
        }
        ch.end = ck; ch.pts = pts; chains.push(ch);
      }
    }
    // closed loops with no break node
    for (const s0 of all) if (!used.has(s0) && !s0.dead) {
      const pts = [s0.a]; let s = s0, ck = s0.ka;
      for (let g = 0; g < 5000; g++) { used.add(s); ck = other(s, ck); const nn = nodes.get(ck); pts.push(nn.p); const ns = nn.e[0] === s ? nn.e[1] : nn.e[0]; if (!ns || used.has(ns)) break; s = ns; }
      chains.push({ cls: s0.cls, one: s0.one, start: s0.ka, end: ck, pts });
    }
    // junction radius: widest asphalt meeting there
    const jr = new Map();
    for (const [k, n] of nodes) if (n.e.length >= 3) jr.set(k, Math.max(...n.e.map(s => halfW(s.cls, s.one))));
    return { chains, jr, nodes };
  }
  const halfW = (cls, one) => (W[cls][one ? 1 : 0] - 0.9) / 2;
  function proj(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2; const tc = Math.max(0, Math.min(1, t));
    const q = [a[0] + dx * tc, a[1] + dy * tc]; return { t, q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
  }

  // smooth curves (Chaikin, cuts at most 6 m into each corner), keeping both ends where they meet other roads
  function smooth(pts) {
    for (let it = 0; it < 3; it++) {
      if (pts.length < 3) return pts;
      const out = [pts[0]];
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-6) continue;
        const c = Math.min(0.25, 6 / L);
        if (i > 0) out.push([a[0] + (b[0] - a[0]) * c, a[1] + (b[1] - a[1]) * c]);
        if (i + 2 < pts.length) out.push([b[0] - (b[0] - a[0]) * c, b[1] - (b[1] - a[1]) * c]);
      }
      out.push(pts[pts.length - 1]); pts = out;
    }
    return pts;
  }
  // resample every `step` metres
  function dense(pts, step) {
    const out = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / step));
      for (let j = 1; j <= n; j++) out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
    }
    return out;
  }
  // offset a polyline sideways (left positive), with averaged normals
  function offset(pts, d) {
    const n = pts.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
      out[i] = [pts[i][0] - dy * d, pts[i][1] + dx * d];
    }
    return out;
  }

  // ---------- geometry output ----------
  function compute(msg) {
    o0 = msg.o; kx = 111320 * Math.cos(o0[1] * Math.PI / 180);
    const segs = collect(msg.feats, msg.radius);
    const { chains, jr } = network(segs);
    chains.forEach(ch => { ch.hw = halfW(ch.cls, ch.one); ch.rank = W[ch.cls][2]; ch.s = dense(smooth(ch.pts), 2); });
    // spatial index of chain segments for "inside another road" tests
    const G = 25, grid = new Map();
    chains.forEach((ch, ci) => { for (let i = 0; i + 1 < ch.s.length; i++) { const a = ch.s[i], b = ch.s[i + 1];
      const k = Math.floor((a[0] + b[0]) / 2 / G) + ':' + Math.floor((a[1] + b[1]) / 2 / G); (grid.get(k) || grid.set(k, []).get(k)).push([ci, i]); } });
    const inside = (p, self, margin) => {
      const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
      for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const [ci, i] of grid.get(x + ':' + y) || []) {
        if (ci === self) continue; const ch = chains[ci], a = ch.s[i], b = ch.s[i + 1];
        const pr = proj(p, a, b);
        // flat ends: only the inside of a road counts, not the space beyond where it stops
        if ((i === 0 && pr.t < 0.02) || (i === ch.s.length - 2 && pr.t > 0.98)) continue;
        if (pr.d < ch.hw + margin) return true;
      }
      return false;
    };
    const F = { asph: [], kerb: [], white: [], yellow: [] };
    const poly = (arr, left, right) => { if (left.length < 2) return; const ring = left.concat(right.slice().reverse()); ring.push(ring[0]); arr.push(ring.map(toLL)); };
    const strip = (arr, line, w) => poly(arr, offset(line, w / 2), offset(line, -w / 2));
    const disc = (arr, p, r) => { const ring = []; for (let i = 0; i <= 16; i++) { const a = i / 16 * 2 * Math.PI; ring.push(toLL([p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r])); } arr.push(ring); };
    // runs of a line that stay out of other roads' asphalt
    const runs = (line, self, margin) => { const out = []; let cur = [];
      for (const p of line) { if (inside(p, self, margin)) { if (cur.length > 1) out.push(cur); cur = []; } else cur.push(p); }
      if (cur.length > 1) out.push(cur); return out; };
    const solid = (arr, line, self, w, margin) => runs(line, self, margin).forEach(r => { for (let i = 0; i < r.length - 1; i += 24) strip(arr, r.slice(i, i + 25), w); });
    const dashes = (arr, line, self, w, on, off, margin) => runs(line, self, margin).forEach(r0 => {
      const r = dense(r0, 0.5);
      // drop paint in the first and last metres of each run, then dash; each run starts with a gap so dashes never touch a junction
      let acc = 0, cur = null; const per = on + off;
      for (let i = 0; i < r.length; i++) {
        if (i) acc += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]);
        const ph = (acc + per - off / 2) % per, painting = ph < on && acc > 2;
        if (painting) (cur = cur || []).push(r[i]); else if (cur) { if (cur.length > 1) strip(arr, cur, w); cur = null; }
      }
      if (cur && cur.length > 1) strip(arr, cur, w);
    });
    chains.forEach((ch, ci) => {
      const s = ch.s, hw = ch.hw, w = hw * 2;
      for (let i = 0; i < s.length - 1; i += 24) strip(F.asph, s.slice(i, i + 25), w);
      if (!jr.has(ch.start)) disc(F.asph, s[0], hw); if (!jr.has(ch.end)) disc(F.asph, s[s.length - 1], hw);
      // kerb lip on both sides, cut where another road joins
      for (const sg of [1, -1]) solid(F.kerb, offset(s, sg * (hw + 0.25)), ci, 0.5, 0.3);
      if (ch.rank <= 4) {
        if (ch.one && ch.rank <= 2) { solid(F.yellow, offset(s, hw - 0.35), ci, 0.15, 0.6); solid(F.white, offset(s, -(hw - 0.35)), ci, 0.15, 0.6); }
        else for (const sg of [1, -1]) solid(F.white, offset(s, sg * (hw - 0.35)), ci, 0.15, 0.6);
      }
      const lanes = Math.max(1, Math.round(w / 3.5));
      if (!ch.one) {
        if (ch.rank <= 3) for (const sg of [1, -1]) solid(F.yellow, offset(s, sg * 0.16), ci, 0.12, 1.5);
        else if (ch.rank === 4) dashes(F.yellow, s, ci, 0.12, 3, 4.5, 1.5);
        if (lanes >= 4) for (const sg of [1, -1]) dashes(F.white, offset(s, sg * w / 4), ci, 0.12, 3, 6, 1.5);
      } else if (lanes >= 2) for (let j = 1; j < lanes; j++) dashes(F.white, offset(s, (j / lanes - 0.5) * w), ci, 0.12, 3, 6, 1.5);
    });
    for (const [k, r] of jr) { const [x, y] = k.split(',').map(Number); disc(F.asph, [x / 4, y / 4], r); }
    const fc = (rings, kind) => rings.map(r => ({ type: 'Feature', properties: { k: kind }, geometry: { type: 'Polygon', coordinates: [r] } }));
    return { type: 'FeatureCollection', features: [...fc(F.asph, 'a'), ...fc(F.kerb, 'k'), ...fc(F.white, 'w'), ...fc(F.yellow, 'y')] };
  }
  if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope)
    self.onmessage = e => { let gj = null; try { gj = compute(e.data); } catch (err) { gj = null; } self.postMessage({ id: e.data.id, gj }); };
  return compute;
}

  // ---------- layers ----------
  function ensureLayers() {
    if (map.getLayer('r3d-asph')) return true;
    if (!map.getStyle()) return false;
    if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0.05, buffer: 16, maxzoom: 20 });
    const L = map.getStyle().layers;
    const before = (['drv-route-asphalt', 'route-glow', 'route-casing'].find(id => map.getLayer(id))) ||
      (L.find(l => l.type === 'symbol') || {}).id;
    const N = styleName() === 'neon';
    const ex = (id, kind, color, base, top) => map.addLayer({ id, type: 'fill-extrusion', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], kind],
      paint: { 'fill-extrusion-color': color, 'fill-extrusion-base': base, 'fill-extrusion-height': top, 'fill-extrusion-vertical-gradient': true } }, before);
    try {
      ex('r3d-asph', 'a', N ? '#161d2e' : '#45494f', 0, H);
      ex('r3d-kerb', 'k', N ? '#2a3a66' : '#d9d5cc', 0, H + KERB);
      ex('r3d-white', 'w', N ? '#a0dcff' : '#f4f3ee', H, H + PAINT);
      ex('r3d-yellow', 'y', N ? '#ff9a2e' : '#f2c230', H, H + PAINT);
    } catch (e) { console.warn(e); return false; }
    return true;
  }
  function setVisible(v) {
    on = v; window.gpsRoadLift = v ? H : 0;
    for (const id of ['r3d-asph', 'r3d-kerb', 'r3d-white', 'r3d-yellow']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
    // the flat ground roads stay underneath as a fallback far away, but their kerb and curb lines would show as
    // extra lines beside the raised slab, so those step aside while the 3D roads are up
    for (const l of map.getStyle().layers) if (/^drv-(kerb|curb)-/.test(l.id)) try { map.setLayoutProperty(l.id, 'visibility', v ? 'none' : 'visible'); } catch {}
  }
  function startWorker() {
    if (worker !== null) return;
    try {
      const url = URL.createObjectURL(new Blob(['(' + ENGINE.toString() + ')()'], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = e => done(e.data.id, e.data.gj);
      worker.onerror = () => { worker = false; busy = false; };
    } catch { worker = false; }
  }
  let pending = null, lastRun = 0;
  function done(id, gj) {
    busy = false;
    if (!pending || id !== pending.id) return;
    const t0 = pending.t; pending = null;
    if (!gj || !map.getSource(SRC)) return;
    map.getSource(SRC).setData(gj);
    setVisible(wanted());
    window.gpsRoads3d.ms = Math.round(performance.now() - t0); window.gpsRoads3d.n = gj.features.length;
  }
  function run() {
    timer = 0;
    if (!wanted()) { if (on) setVisible(false); return; }
    if (busy || !map.style || !map.style._loaded || performance.now() - lastRun < 1200) { schedule(600); return; }
    if (!ensureLayers()) return;
    const st = map.getStyle(), src = Object.keys(st.sources).find(k => st.sources[k].type === 'vector' && k !== SRC);
    if (!src) return;
    const c = map.getCenter(), radius = map.getPitch() > 55 ? 900 : 650;
    const feats = [];
    for (const f of map.querySourceFeatures(src, { sourceLayer: 'transportation' })) {
      const p = f.properties || {}; if (!CLASSES.includes(p.class) || p.brunnel === 'tunnel') continue;
      const g = f.geometry; const L = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
      if (L) feats.push({ p: { class: p.class, oneway: p.oneway, brunnel: p.brunnel }, L });
    }
    busy = true; lastRun = performance.now(); origin = c;
    const msg = { id: ++seq, o: [c.lng, c.lat], radius, feats };
    pending = { id: msg.id, t: performance.now() };
    startWorker();
    if (worker) worker.postMessage(msg);
    else { try { local = local || ENGINE(); done(msg.id, local(msg)); } catch (e) { console.warn('roads3d', e); busy = false; setVisible(false); } }
  }
  function schedule(ms) { if (!timer) timer = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(run, { timeout: 600 }) : run()), ms); }
  map.on('moveend', () => {
    if (!wanted()) { if (on) setVisible(false); return; }
    if (!on || !origin) return schedule(150);
    const c = map.getCenter(), d = c.distanceTo(origin);
    if (d > 180) schedule(300);
  });
  map.on('sourcedata', e => { if (e.sourceId !== SRC && e.isSourceLoaded && e.tile && wanted()) schedule(700); });
  map.on('style.load', () => { origin = null; on = false; busy = false; pending = null; lastRun = 0; window.gpsRoadLift = 0; schedule(400); });
  map.on('zoomend', () => schedule(200));
  window.gpsRoads3d = { rebuild: () => { origin = null; lastRun = 0; schedule(0); } };
  schedule(500);
})();
