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
  let DECKS = []; // bridge pieces [lng, lat, ux, uy, half length, half width, height] for lifting the car onto a bridge
  // height of the bridge deck the car drives on here (0 when not on a bridge): the piece must contain the point and
  // run the same way as the car, so a car passing UNDER a bridge stays on the ground
  window.gpsDeckAt = (lng, lat, hdg) => {
    if (!on || !DECKS.length) return 0;
    const k = Math.cos(lat * Math.PI / 180) * 111320, hx = Math.sin(hdg * Math.PI / 180), hy = Math.cos(hdg * Math.PI / 180);
    let best = 0;
    for (const d of DECKS) {
      const x = (lng - d[0]) * k, y = (lat - d[1]) * 110540; if (Math.abs(x) > 25 || Math.abs(y) > 25) continue;
      const f = x * d[2] + y * d[3], r = x * d[3] - y * d[2];
      if (Math.abs(f) <= d[4] + 0.5 && Math.abs(r) <= d[5] && (hdg == null || Math.abs(hx * d[2] + hy * d[3]) > 0.8)) best = Math.max(best, d[6]);
    }
    return best;
  };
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
    const segs = new Map(), brs = new Map(); // dedupe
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
          // bridges are kept apart: they become raised decks, and never cut or merge with the roads beneath them
          const into = p.brunnel === 'bridge' ? brs : segs;
          if (!into.has(k)) into.set(k, { a: A, b: B, ka, kb, cls: p.class, one: p.oneway === 1, sig, layer: Math.max(1, +p.layer || 1) });
        }
      });
    }
    const out = [...segs.values()]; out.br = [...brs.values()]; return out;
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
        const ch = { cls: s0.cls, one: s0.one, start: k }; let fw = 0;
        for (;;) {
          used.add(s); fw += s.ka === ck ? 1 : -1; ck = other(s, ck); const nn = nodes.get(ck); pts.push(nn.p);
          if (isBreak(nn)) break;
          const ns = nn.e[0] === s ? nn.e[1] : nn.e[0]; if (used.has(ns)) break; s = ns;
        }
        ch.end = ck; ch.pts = pts; ch.fw = fw >= 0; chains.push(ch);
      }
    }
    // closed loops with no break node
    for (const s0 of all) if (!used.has(s0) && !s0.dead) {
      const pts = [s0.a]; let s = s0, ck = s0.ka, fw = 0;
      for (let g = 0; g < 5000; g++) { used.add(s); fw += s.ka === ck ? 1 : -1; ck = other(s, ck); const nn = nodes.get(ck); pts.push(nn.p); const ns = nn.e[0] === s ? nn.e[1] : nn.e[0]; if (!ns || used.has(ns)) break; s = ns; }
      chains.push({ cls: s0.cls, one: s0.one, start: s0.ka, end: ck, pts, fw: fw >= 0 });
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
        const c = Math.min(0.25, 2 / L);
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

  // ---------- strokes: one continuous road through its junctions (same kind, nearly straight on) ----------
  function strokes(chains, nodes) {
    const ends = new Map(); // node key -> [{ci, atStart, dir}]
    const dirAt = (pts, fromStart) => { const p0 = fromStart ? pts[0] : pts[pts.length - 1];
      let q = null; const n = pts.length;
      for (let i = 1; i < n; i++) { const p = fromStart ? pts[i] : pts[n - 1 - i]; q = p; if (Math.hypot(p[0] - p0[0], p[1] - p0[1]) > 8) break; }
      const dx = q[0] - p0[0], dy = q[1] - p0[1], L = Math.hypot(dx, dy) || 1; return [dx / L, dy / L]; };
    chains.forEach((ch, ci) => { if (ch.start === ch.end && ch.pts.length > 2) return;
      for (const atStart of [true, false]) { const k = atStart ? ch.start : ch.end; (ends.get(k) || ends.set(k, []).get(k)).push({ ci, atStart, dir: dirAt(ch.pts, atStart) }); } });
    const link = new Map(), lk = (ci, s) => ci + (s ? 's' : 'e');
    for (const [, list] of ends) {
      const cand = [];
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], A = chains[a.ci], B = chains[b.ci];
        if (a.ci === b.ci || A.cls !== B.cls || A.one !== B.one) continue;
        const dot = a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1]; if (dot > -0.82) continue; // within ~35° of straight on
        if (A.one) { // one-way: travel must flow through (one arrives, the other leaves)
          const aIn = (A.fw === a.atStart) ? false : true, bIn = (B.fw === b.atStart) ? false : true; if (aIn === bIn) continue; }
        cand.push([dot, a, b]);
      }
      cand.sort((x, y) => x[0] - y[0]);
      for (const [, a, b] of cand) { if (link.has(lk(a.ci, a.atStart)) || link.has(lk(b.ci, b.atStart))) continue;
        link.set(lk(a.ci, a.atStart), b); link.set(lk(b.ci, b.atStart), a); }
    }
    const used = new Set(), out = [];
    const walk = (ci, fromStart) => { // start at chain ci, entering at its start (fromStart) or end
      const pts = []; let c = ci, s = fromStart;
      for (let g = 0; g < 10000 && !used.has(c); g++) {
        used.add(c); const p = chains[c].pts, seq = s ? p : p.slice().reverse();
        for (let i = pts.length ? 1 : 0; i < seq.length; i++) pts.push(seq[i]);
        const nx = link.get(lk(c, !s)); if (!nx) break; c = nx.ci; s = nx.atStart;
      }
      return pts;
    };
    chains.forEach((ch, ci) => { if (used.has(ci)) return;
      if (!link.has(lk(ci, true))) out.push({ ch, pts: walk(ci, true) }); else if (!link.has(lk(ci, false))) out.push({ ch, pts: walk(ci, false) }); });
    chains.forEach((ch, ci) => { if (!used.has(ci)) out.push({ ch, pts: walk(ci, true) }); });
    return out.map(({ ch, pts }) => {
      if (ch.one) { // orient along travel: check first chain's direction against the stroke
        const fp = ch.fw ? ch.pts : ch.pts.slice().reverse(); // travel-ordered points of the first chain
        const d1 = [fp[1][0] - fp[0][0], fp[1][1] - fp[0][1]];
        let best = 0, bd = 1e18; for (let i = 0; i < pts.length; i++) { const d = (pts[i][0] - fp[0][0]) ** 2 + (pts[i][1] - fp[0][1]) ** 2; if (d < bd) { bd = d; best = i; } }
        const j = Math.min(pts.length - 1, best + 1), i0 = j === best ? best - 1 : best;
        const d2 = [pts[j][0] - pts[i0][0], pts[j][1] - pts[i0][1]];
        if (d1[0] * d2[0] + d1[1] * d2[1] < 0) pts.reverse();
      } else { const a = pts[0], b = pts[pts.length - 1]; if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) pts.reverse(); }
      return { cls: ch.cls, one: ch.one, pts };
    });
  }

  // ---------- Clipper helpers (integer centimetres) ----------
  let C = null; const SC = 100;
  const P = pts => pts.map(p => ({ X: Math.round(p[0] * SC), Y: Math.round(p[1] * SC) }));
  function offOpen(paths, d, butt) { const co = new C.ClipperOffset(2, 40), out = new C.Paths();
    co.AddPaths(paths, C.JoinType.jtRound, butt ? C.EndType.etOpenButt : C.EndType.etOpenRound); co.Execute(out, d * SC); return out; }
  function offClosed(paths, d) { const co = new C.ClipperOffset(2, 40), out = new C.Paths();
    co.AddPaths(paths, C.JoinType.jtRound, C.EndType.etClosedPolygon); co.Execute(out, d * SC); return out; }
  function bool(type, a, b) { const c = new C.Clipper(), out = new C.Paths();
    c.AddPaths(a, C.PolyType.ptSubject, true); if (b && b.length) c.AddPaths(b, C.PolyType.ptClip, true);
    c.Execute(type, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return out; }
  const union = a => bool(C.ClipType.ctUnion, a);
  const diff = (a, b) => b.length ? bool(C.ClipType.ctDifference, a, b) : a;
  const inter = (a, b) => bool(C.ClipType.ctIntersection, a, b);
  function clipOpenOut(lines, poly) { if (!poly.length) return lines; const c = new C.Clipper(), t = new C.PolyTree();
    c.AddPaths(lines, C.PolyType.ptSubject, false); c.AddPaths(poly, C.PolyType.ptClip, true);
    c.Execute(C.ClipType.ctDifference, t, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return C.Clipper.OpenPathsFromPolyTree(t); }
  const plen = p => { let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i].X - p[i - 1].X, p[i].Y - p[i - 1].Y); return L / SC; };
  // polygons with their holes, as lng/lat rings
  function polys(paths) {
    const c = new C.Clipper(), t = new C.PolyTree(); c.AddPaths(paths, C.PolyType.ptSubject, true);
    c.Execute(C.ClipType.ctUnion, t, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    const out = [], ring = (ct, ccw) => { const r = ct.map(q => toLL([q.X / SC, q.Y / SC])); if (C.Clipper.Orientation(ct) !== ccw) r.reverse(); r.push(r[0]); return r; };
    const visit = n => { for (const o of n.Childs()) { const poly = [ring(o.Contour(), true)]; for (const h of o.Childs()) { poly.push(ring(h.Contour(), false)); visit(h); } out.push(poly); } };
    visit(t); return out;
  }
  const circle = (r, n = 72) => [Array.from({ length: n }, (_, i) => ({ X: Math.round(Math.cos(i / n * 2 * Math.PI) * r * SC), Y: Math.round(Math.sin(i / n * 2 * Math.PI) * r * SC) }))];
  const bbox = pts => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const p of pts) { if (p[0] < a) a = p[0]; if (p[1] < b) b = p[1]; if (p[0] > c) c = p[0]; if (p[1] > d) d = p[1]; } return [a, b, c, d]; };
  const near = (A, B, m) => A[0] - m < B[2] && B[0] - m < A[2] && A[1] - m < B[3] && B[1] - m < A[3];

  // ---------- bridges: raised decks in their own colour, with parapets and pillars ----------
  // Each bridge (OSM bridge=yes ways) is followed from end to end and built as short pieces whose height rises from
  // the road at both ends to about 5.5 m per OSM layer (short ramps at its ends), so a road passing under
  // it is visibly below, and the car on it is visibly on top.
  function decks(br) {
    const out = [], meta = [];
    if (!br.length) return { out, meta };
    const adj = new Map(); br.forEach(s => { for (const k of [s.ka, s.kb]) (adj.get(k) || adj.set(k, []).get(k)).push(s); });
    const used = new Set(), lines = [];
    const walk = (s0, k0) => { const pts = [k0 === s0.ka ? s0.a : s0.b]; let s = s0, k = k0;
      for (;;) { used.add(s); const fwd = s.ka === k; pts.push(fwd ? s.b : s.a); k = fwd ? s.kb : s.ka;
        const nx = (adj.get(k) || []).filter(e => !used.has(e) && e.cls === s0.cls); if (adj.get(k).length !== 2 || !nx.length) break; s = nx[0]; }
      return { pts, s: s0 }; };
    for (const [k, l] of adj) if (l.length !== 2) for (const s of l) if (!used.has(s)) lines.push(walk(s, k));
    for (const s of br) if (!used.has(s)) lines.push(walk(s, s.ka));
    const quad = (c, u, n, f0, f1, r0, r1) => { const P = (f, r) => toLL([c[0] + u[0] * f + n[0] * r, c[1] + u[1] * f + n[1] * r]); const q = [P(f0, r0), P(f1, r0), P(f1, r1), P(f0, r1)]; q.push(q[0]); return [q]; };
    const add = (k, poly, b, h) => out.push({ type: 'Feature', properties: { k, b: +b.toFixed(2), h: +h.toFixed(2) }, geometry: { type: 'Polygon', coordinates: poly } });
    for (const { pts, s } of lines) {
      const hw = halfW(s.cls, s.one) + 0.7, top = 5.5 * s.layer, cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const L = cum[cum.length - 1]; if (L < 4) continue;
      // one clean level deck over the whole OSM bridge (a stepped ramp looked like stairs), solid abutments at both ends
      const hAt = () => top, rl = 0;
      const sub = (d0, d1) => { const o = []; for (let i = 0; i < pts.length - 1; i++) { const a0 = cum[i], a1 = cum[i + 1]; if (a1 < d0 || a0 > d1) continue;
        const at = d => [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * (d - a0) / ((a1 - a0) || 1), pts[i][1] + (pts[i + 1][1] - pts[i][1]) * (d - a0) / ((a1 - a0) || 1)];
        if (!o.length) o.push(at(Math.max(d0, a0))); o.push(at(Math.min(d1, a1))); } return o; };
      const band = (line, r0, r1) => { const A = offset(line, r1), B = offset(line, r0).reverse(), ring = A.concat(B).map(toLL); ring.push(ring[0]); return [ring]; };
      const all = sub(0, L);
      if (all.length > 1) {
        add('b', band(all, -hw, hw), top - 0.8, top);
        add('bp', band(all, hw - 0.35, hw), top, top + 0.9); add('bp', band(all, -hw, -hw + 0.35), top, top + 0.9);
        const ab = Math.min(2, L / 4); for (const [d0, d1] of [[0, ab], [L - ab, L]]) { const e = sub(d0, d1); if (e.length > 1) add('bc', band(e, -hw + 0.2, hw - 0.2), 0, top - 0.8); }
      }
      const n = Math.max(1, Math.ceil(L / 1.5)), step = L / n;
      let seg = 0, nextPillar = 9;
      for (let j = 0; j < n; j++) {
        const d0 = j * step, d1 = d0 + step, dm = (d0 + d1) / 2;
        while (seg < cum.length - 2 && cum[seg + 1] < dm) seg++;
        const a = pts[seg], b = pts[seg + 1], sl = cum[seg + 1] - cum[seg] || 1, u = [(b[0] - a[0]) / sl, (b[1] - a[1]) / sl], nn = [u[1], -u[0]];
        const t = (dm - cum[seg]) / sl, c = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const h = hAt(dm), half = step / 2 + 0.05;
        if (dm >= nextPillar && h > 3 && dm < L - 6) { nextPillar = dm + 18;
          for (const r of hw > 5 ? [-hw / 2, hw / 2] : [0]) add('bc', quad(c, u, nn, -0.6, 0.6, r - 0.6, r + 0.6), 0, h - 0.8); }
        meta.push([...toLL(c), +u[0].toFixed(3), +u[1].toFixed(3), +half.toFixed(2), +hw.toFixed(2), +h.toFixed(2)]);
      }
    }
    return { out, meta };
  }

  // ---------- the road surface ----------
  function compute(msg) {
    C = self.ClipperLib;
    o0 = msg.o; kx = 111320 * Math.cos(o0[1] * Math.PI / 180);
    const R = msg.radius;
    const col = collect(msg.feats, R);
    const { chains, nodes } = network(col);
    const S = strokes(chains, nodes).filter(s => s.pts.length > 1);
    S.forEach(s => { s.hw = halfW(s.cls, s.one); s.w = s.hw * 2; s.rank = W[s.cls][2]; s.sm = smooth(s.pts); s.s = dense(s.sm, 1); s.bb = bbox(s.s);
      s.strip = offOpen([P(s.sm)], s.hw); });
    const disc = circle(R);
    // 1. asphalt: every road widened with round joins, merged into one surface, then a small closing (grow 1.5 m,
    //    shrink 1.5 m) rounds the kerb corners at junctions and removes notches without filling real medians
    let A = union([].concat(...S.map(s => s.strip)));
    A = offClosed(offClosed(A, 1.5), -1.5);
    // 2. medians between the two carriageways of a divided road: filled, so no kerb walls run down the middle
    const one = S.filter(s => s.one && s.rank <= 3);
    let Mfill = [];
    for (let i = 0; i < one.length; i++) for (let j = i + 1; j < one.length; j++) {
      const a = one[i], b = one[j]; if (!near(a.bb, b.bb, 25)) continue;
      let hit = 0, tot = 0, gap = 0;
      for (let k = 0; k < a.s.length; k += 5) { tot++;
        const p = a.s[k], dA = a.s[Math.min(a.s.length - 1, k + 1)], dA0 = a.s[Math.max(0, k - 1)];
        let bd = 1e9, bi = 0; for (let m = 0; m < b.s.length; m += 2) { const d = Math.hypot(b.s[m][0] - p[0], b.s[m][1] - p[1]); if (d < bd) { bd = d; bi = m; } }
        if (bd > 25) continue;
        const q1 = b.s[Math.min(b.s.length - 1, bi + 1)], q0 = b.s[Math.max(0, bi - 1)];
        const u = [dA[0] - dA0[0], dA[1] - dA0[1]], v = [q1[0] - q0[0], q1[1] - q0[1]];
        const cos = (u[0] * v[0] + u[1] * v[1]) / ((Math.hypot(...u) * Math.hypot(...v)) || 1);
        if (cos < -0.8) { hit++; gap = Math.max(gap, bd); }
      }
      if (tot && hit / tot >= 0.4) { const r = gap / 2 + 1; Mfill = Mfill.concat(offClosed(offClosed(union(a.strip.concat(b.strip)), r), -r)); }
    }
    let M = Mfill.length ? diff(union(Mfill), A) : [];
    M = M.filter(r => Math.abs(C.Clipper.Area(r)) > 4 * SC * SC); // drop slivers
    const SA = inter(union(A.concat(M)), disc);
    A = inter(A, disc); M = M.length ? inter(M, disc) : [];
    // 3. kerb: a band along the outside edge of the whole surface only (never across junctions, never on the radius edge)
    const inner = offClosed(SA, -0.35);
    const K = inter(diff(SA, inner), circle(R - 2));
    A = inter(A, inner); // asphalt stops where the kerb starts, so the two never overlap (no flicker)
    // 4. markings, generated per road and cut out where they enter other roads
    const yellow = [], white = [];
    const shift = (s, d) => offset(s.s, d);
    const arcs = s => { const a = [0]; for (let i = 1; i < s.s.length; i++) a.push(a[i - 1] + Math.hypot(s.s[i][0] - s.s[i - 1][0], s.s[i][1] - s.s[i - 1][1])); return a; };
    const dashes = (line, ac, on, off) => { const out = []; let cur = null, per = on + off;
      for (let i = 0; i < line.length; i++) { const painting = (ac[i] % per) < on;
        if (painting) (cur = cur || []).push(line[i]); else if (cur) { if (cur.length > 1) out.push(cur); cur = null; } }
      if (cur && cur.length > 1) out.push(cur); return out; };
    // which other road covers a point (flat at road ends, so the space beyond a road's end does not count)
    const G = 20, grid = new Map();
    S.forEach((o, oi) => { for (let i = 0; i + 1 < o.s.length; i++) { const a = o.s[i], b = o.s[i + 1];
      const k = Math.floor((a[0] + b[0]) / 2 / G) + ':' + Math.floor((a[1] + b[1]) / 2 / G); (grid.get(k) || grid.set(k, []).get(k)).push(oi, i); } });
    const covered = (p, self, margin, maxRank) => {
      const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
      for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) { const c = grid.get(x + ':' + y); if (!c) continue;
        for (let n = 0; n < c.length; n += 2) { const o = S[c[n]]; if (o === self || o.rank > maxRank) continue; const i = c[n + 1];
          const pr = proj(p, o.s[i], o.s[i + 1]);
          if ((i === 0 && pr.t < 0) || (i === o.s.length - 2 && pr.t > 1)) continue;
          if (pr.d < o.hw + margin) return true; } }
      return false;
    };
    const R2 = (R - 3) * (R - 3);
    const keep = (lines, self, margin, maxRank) => { const out = [];
      for (const l of lines) { let cur = [];
        for (const p of l) { if (p[0] * p[0] + p[1] * p[1] > R2 || covered(p, self, margin, maxRank)) { if (cur.length > 1) out.push(cur); cur = []; } else cur.push(p); }
        if (cur.length > 1) out.push(cur); }
      return out.filter(l => { let L = 0; for (let i = 1; i < l.length; i++) L += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return L > 0.8; }); };
    S.forEach(s => {
      if (s.rank >= 5) return; // service lanes: no paint
      const ac = arcs(s);
      const Y = [], Ye = [], Wd = [], We = [];
      const lanes = Math.max(1, Math.round(s.w / 3.5));
      if (!s.one) {
        if (s.rank <= 3) Y.push(shift(s, 0.1), shift(s, -0.1)); else Y.push(...dashes(s.s, ac, 3, 6));
        const per = Math.max(1, Math.floor(lanes / 2)), lw = s.hw / per;
        for (let k = 1; k < per; k++) for (const sg of [1, -1]) Wd.push(...dashes(shift(s, sg * k * lw), ac, 3, 9));
        We.push(shift(s, s.hw - 0.3), shift(s, -(s.hw - 0.3)));
      } else {
        if (s.rank <= 2) Ye.push(shift(s, s.hw - 0.3)); else We.push(shift(s, s.hw - 0.3));
        We.push(shift(s, -(s.hw - 0.3)));
        for (let j = 1; j < lanes; j++) Wd.push(...dashes(shift(s, (j / lanes - 0.5) * s.w), ac, 3, 9));
      }
      // centre lines stop 1 m before a road of the same or higher class; lane lines also before the next class down
      // (so two roads' dashes never cross in an X where they merge); edge lines, white or yellow, break across any road
      yellow.push(...keep(Y, s, 1.0, s.rank)); white.push(...keep(Wd, s, 1.0, s.rank + 1));
      // edge lines end where the kerb starts to round into the corner (closing radius 1.5 m + paint inset), no loose stubs
      yellow.push(...keep(Ye, s, 2.6, 9)); white.push(...keep(We, s, 2.6, 9));
    });
    // paint lines become thin flat strips directly (no polygon maths needed for simple stripes)
    const stripes = (lines, w) => { const out = [];
      for (const l of lines) for (let i = 0; i < l.length - 1; i += 40) { const seg = l.slice(i, i + 41); if (seg.length < 2) continue;
        const L = offset(seg, w / 2), Rr = offset(seg, -w / 2), ring = L.concat(Rr.reverse()).map(toLL); ring.push(ring[0]); out.push([ring]); }
      return out; };
    const Yp = stripes(yellow, 0.12), Wp = stripes(white, 0.15);
    const fc = (paths, k, raw) => { const ps = raw ? paths : polys(paths); return ps.length ? [{ type: 'Feature', properties: { k }, geometry: { type: 'MultiPolygon', coordinates: ps } }] : []; };
    // 5. live traffic painted onto the road itself: the slow part of the lane turns orange, a jam red, a closure dark red.
    //    TomTom's lines are not OSM's, so each slow stretch is matched to our road (within 9 m, same heading) and
    //    drawn on that road's own lanes: one side of the centre line when TomTom gives a direction, else the full width.
    const T = { tj: [], ts: [], tc: [] };
    if (msg.flow && msg.flow.length) {
      const fg = new Map(), FG = 20, fsegs = [];
      for (const f of msg.flow) for (const l of f.L) { const m = l.map(c => toM(c[0], c[1]));
        for (let i = 0; i + 1 < m.length; i++) { const sg = { a: m[i], b: m[i + 1], cat: f.closed ? 'tc' : f.lvl < 0.35 ? 'tj' : 'ts', one: f.one };
          fsegs.push(sg); const k = Math.floor((m[i][0] + m[i + 1][0]) / 2 / FG) + ':' + Math.floor((m[i][1] + m[i + 1][1]) / 2 / FG); (fg.get(k) || fg.set(k, []).get(k)).push(sg); } }
      const match = (p, d) => { const gx = Math.floor(p[0] / FG), gy = Math.floor(p[1] / FG); let best = null, bd = 9;
        for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const sg of fg.get(x + ':' + y) || []) {
          const pr = proj(p, sg.a, sg.b); if (pr.d >= bd) continue;
          const ux = sg.b[0] - sg.a[0], uy = sg.b[1] - sg.a[1], L = Math.hypot(ux, uy) || 1, cos = (ux * d[0] + uy * d[1]) / L;
          if (Math.abs(cos) < 0.8) continue; bd = pr.d; best = { sg, side: sg.one ? (cos > 0 ? -1 : 1) : 0 }; }
        return best; };
      const band = (seg, a, b) => { const L = offset(seg, a), Rr = offset(seg, b); const ring = L.concat(Rr.reverse()).map(toLL); ring.push(ring[0]); return [ring]; };
      S.forEach(s => {
        if (s.rank >= 5) return;
        let cur = null, key0 = '';
        const flush = () => { if (cur && cur.pts.length > 2) { const e = s.hw - 0.45;
          const [a, b] = cur.side < 0 ? [-0.25, -e] : cur.side > 0 ? [e, 0.25] : [e, -e];
          for (let i = 0; i < cur.pts.length - 1; i += 40) T[cur.cat].push(band(cur.pts.slice(i, i + 41), a, b)); } cur = null; };
        for (let i = 0; i < s.s.length; i++) {
          const p = s.s[i], q = s.s[Math.min(s.s.length - 1, i + 1)], o = s.s[Math.max(0, i - 1)], dx = q[0] - o[0], dy = q[1] - o[1], L = Math.hypot(dx, dy) || 1;
          const m = match(p, [dx / L, dy / L]); const side = m ? (s.one ? 0 : m.side) : 0, k = m ? m.sg.cat + side : '';
          if (k !== key0) { flush(); key0 = k; if (m) cur = { cat: m.sg.cat, side, pts: [] }; }
          if (cur) cur.pts.push(p);
        }
        flush();
      });
    }
    const D = decks(col.br);
    return { type: 'FeatureCollection', decks: D.meta, features: [...D.out, ...fc(A, 'a'), ...fc(M, 'm'), ...fc(K, 'k'), ...fc(T.ts, 'ts', true), ...fc(T.tj, 'tj', true), ...fc(T.tc, 'tc', true), ...fc(Wp, 'w', true), ...fc(Yp, 'y', true)] };
  }
  if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope)
    self.onmessage = e => { let gj = null, err = null; try { gj = compute(e.data); } catch (x) { err = String(x && x.stack || x); } self.postMessage({ id: e.data.id, gj, err }); };
  return compute;
}

  // ---------- layers ----------
  // bridges go on top of the layer stack: above the route line and the 3D car, so both are seen passing under them
  const symBefore = () => undefined;
  function ensureLayers() {
    if (map.getLayer('r3d-asph')) return true;
    if (!map.getStyle()) return false;
    if (!map.getSource(SRC)) map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0, buffer: 16, maxzoom: 20 });
    const L = map.getStyle().layers;
    const before = (['drv-route-asphalt', 'route-glow', 'route-casing'].find(id => map.getLayer(id))) ||
      (L.find(l => l.type === 'symbol') || {}).id;
    const N = styleName() === 'neon';
    const ex = (id, kind, color, base, top, grad, op) => map.addLayer({ id, type: 'fill-extrusion', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], kind],
      paint: { 'fill-extrusion-color': color, 'fill-extrusion-base': base, 'fill-extrusion-height': top, 'fill-extrusion-vertical-gradient': grad, 'fill-extrusion-opacity': op || 1 } }, before);
    try {
      ex('r3d-asph', 'a', N ? '#161d2e' : '#45494f', 0, H, true);
      ex('r3d-median', 'm', N ? '#0f1a22' : '#bdbab1', 0, H + 0.1, true);
      ex('r3d-kerb', 'k', N ? '#2a3a66' : '#d9d5cc', 0, H + KERB, false);
      // live traffic tint on the lanes (fed from traffic.js's TomTom flow layer when the person has a key)
      ex('r3d-tslow', 'ts', '#ff8a1f', H + 0.003, H + 0.012, false, 0.82);
      ex('r3d-tjam', 'tj', '#e3261f', H + 0.003, H + 0.012, false, 0.82);
      ex('r3d-tclosed', 'tc', '#7a0010', H + 0.003, H + 0.012, false, 0.82);
      ex('r3d-white', 'w', N ? '#a0dcff' : '#f4f3ee', H + 0.005, H + PAINT, false);
      // bridges in their own colour (violet: never mistaken for the orange route or the orange/red traffic). They are
      // drawn above the route line and the car, slightly see-through, so a route or car passing under a bridge is seen
      // under it; the parts of the route that run ON a bridge are drawn again on top (route-top)
      const bex = (id, kind, color, op, grad) => map.addLayer({ id, type: 'fill-extrusion', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], kind],
        paint: { 'fill-extrusion-color': color, 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-vertical-gradient': grad, 'fill-extrusion-opacity': op } }, symBefore());
      bex('r3d-bridge-pillar', 'bc', N ? '#2c2850' : '#a9a6b8', 1, true);
      bex('r3d-bridge', 'b', N ? '#5a46c8' : '#8f86d9', 0.8, false);
      bex('r3d-bridge-side', 'bp', N ? '#a493ff' : '#ece9fb', 0.85, false);
      if (!map.getSource('route-top')) map.addSource('route-top', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      const lay = { 'line-cap': 'round', 'line-join': 'round' }, rp = (id, k, d) => { try { return map.getPaintProperty(id, k) ?? d; } catch { return d; } };
      map.addLayer({ id: 'route-top-casing', type: 'line', source: 'route-top', minzoom: 15, layout: lay, paint: { 'line-color': rp('route-casing', 'line-color', '#7a2c00'), 'line-width': rp('route-casing', 'line-width', 6) } }, symBefore());
      map.addLayer({ id: 'route-top', type: 'line', source: 'route-top', minzoom: 15, layout: lay, paint: { 'line-color': rp('route-line', 'line-color', '#ff8a1f'), 'line-width': rp('route-line', 'line-width', 4) } }, symBefore());
      ex('r3d-yellow', 'y', N ? '#ff9a2e' : '#f2c230', H + 0.005, H + PAINT, false);
    } catch (e) { console.warn(e); return false; }
    return true;
  }
  function setVisible(v) {
    on = v; window.gpsRoadLift = v ? H : 0;
    for (const id of ['r3d-asph', 'r3d-median', 'r3d-kerb', 'r3d-tslow', 'r3d-tjam', 'r3d-tclosed', 'r3d-white', 'r3d-yellow', 'r3d-bridge', 'r3d-bridge-side', 'r3d-bridge-pillar', 'route-top', 'route-top-casing']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
    // the flat ground roads stay underneath as a fallback far away, but their kerb and curb lines would show as
    // extra lines beside the raised slab, so those step aside while the 3D roads are up
    // the flat band drawn under the route is hidden too: it lay on top of the slab and hid its lane lines and kerbs
    for (const l of map.getStyle().layers) if (/^drv-(kerb|curb|edge)-|^drv-route-asphalt$/.test(l.id)) try { map.setLayoutProperty(l.id, 'visibility', v ? 'none' : 'visible'); } catch {}
  }
  /* The worker is built from text: the geometry library is fetched by the page and put inside the worker itself.
     (In the Android app the files come from the app package, and a worker's own importScripts request is not
     served from there, so 3D roads never appeared on the phone: only the flat fallback roads with their messy
     junctions.) If the worker still fails or stays silent, the roads are built in the page instead. */
  let libText = null, libAsked = false;
  function startWorker() {
    if (worker !== null) return;
    if (libText == null) {
      if (!libAsked) { libAsked = true; fetch('clipper.js').then(r => r.ok ? r.text() : Promise.reject(r.status)).then(t => { libText = t; schedule(0); })
        .catch(e => { console.error('roads3d: geometry library not loaded (' + e + ')'); worker = false; schedule(0); }); }
      return;
    }
    try {
      const url = URL.createObjectURL(new Blob([libText + '\n;(' + ENGINE.toString() + ')()'], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = e => { clearTimeout(watch); if (e.data.err) { console.warn('roads3d', e.data.err); window.gpsRoads3d.err = e.data.err; } window.gpsRoads3d.mode = 'worker'; done(e.data.id, e.data.gj); };
      worker.onerror = e => { console.error('roads3d worker: ' + (e.message || 'failed')); stopWorker(); };
    } catch (e) { console.error('roads3d worker: ' + e.message); worker = false; }
  }
  let watch = 0;
  function stopWorker() { clearTimeout(watch); try { worker && worker.terminate(); } catch {} worker = false; busy = false; lastRun = 0; schedule(0); }
  let pending = null, lastRun = 0;
  function done(id, gj) {
    busy = false;
    if (!pending || id !== pending.id) return;
    const t0 = pending.t; pending = null;
    if (!gj || !map.getSource(SRC)) return;
    map.getSource(SRC).setData(gj); DECKS = gj.decks || [];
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
    const c = map.getCenter(), radius = map.getPitch() > 55 ? 650 : 450;
    const feats = [];
    for (const f of map.querySourceFeatures(src, { sourceLayer: 'transportation' })) {
      const p = f.properties || {}; if (!CLASSES.includes(p.class) || p.brunnel === 'tunnel') continue;
      const g = f.geometry; const L = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
      if (L) feats.push({ p: { class: p.class, oneway: p.oneway, brunnel: p.brunnel, layer: p.layer }, L });
    }
    // live traffic (slow parts only) from the TomTom flow layer, when it is on
    const flow = [];
    if (map.getSource('tt-flow')) try {
      for (const f of map.querySourceFeatures('tt-flow', { sourceLayer: 'Traffic flow' })) {
        const p = f.properties || {}, lvl = +(p.traffic_level ?? 1), closed = p.road_closure !== undefined;
        if (!closed && !(lvl < 0.6)) continue;
        const g = f.geometry, L = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
        if (L) flow.push({ L, lvl, closed, one: p.traffic_road_coverage === 'one_side' });
      }
      // up close the tint on our own lanes replaces TomTom's own lines, which never sit exactly on OSM roads
      for (const id of ['tt-flow-full', 'tt-flow-side']) if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', ['step', ['zoom'], 0.92, 15, 0]);
    } catch {}
    busy = true; lastRun = performance.now(); origin = c;
    const msg = { id: ++seq, o: [c.lng, c.lat], radius, feats, flow };
    pending = { id: msg.id, t: performance.now() };
    startWorker();
    if (worker === null) { busy = false; lastRun = 0; return; } // the library is still on its way: run again when it is here
    if (worker) { worker.postMessage(msg); clearTimeout(watch); watch = setTimeout(() => { if (pending && pending.id === msg.id) { console.error('roads3d worker: no answer, building in the page'); stopWorker(); } }, 15000); }
    else if (!window.ClipperLib) { // no workers: load the geometry library into the page once, then build here
      busy = false; lastRun = 0;
      if (!document.getElementById('clipperjs')) { const sc = document.createElement('script'); sc.id = 'clipperjs'; sc.src = 'clipper.js'; sc.onload = () => schedule(0); document.head.appendChild(sc); }
    } else { try { local = local || ENGINE(); done(msg.id, local(msg)); window.gpsRoads3d.mode = 'page'; } catch (e) { console.error('roads3d: ' + e.message); busy = false; setVisible(false); } }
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
  // the stretches of the route that run on a bridge, redrawn above the bridge deck (once a second while a route is up)
  setInterval(() => {
    const src = map.getSource('route-top'), R = window.gpsS && window.gpsS.route; if (!src) return;
    // keep the bridges (and the route on them) above the 3D car, which can be re-added after a style change
    try { const ids = map.getStyle().layers.map(l => l.id), car = ids.findIndex(id => /car/i.test(id) && map.getLayer(id).type === 'custom');
      if (car > ids.indexOf('r3d-bridge')) for (const id of ['r3d-bridge-pillar', 'r3d-bridge', 'r3d-bridge-side', 'route-top-casing', 'route-top']) map.moveLayer(id); } catch {}
    const lines = [];
    if (on && R && R.lane && DECKS.length) {
      const c = R.lane, me = map.getCenter(), i0 = Math.max(0, (window.gpsS.routeIdx || 0) - 2);
      let cur = null;
      for (let i = i0; i < c.length - 1; i++) {
        const a = c[i], b = c[i + 1], kx = Math.cos(a[1] * Math.PI / 180) * 111320;
        if (Math.abs(a[0] - me.lng) * kx > 900 || Math.abs(a[1] - me.lat) * 110540 > 900) { if (cur) { lines.push(cur); cur = null; } if (i - i0 > 400) break; continue; }
        const brg = Math.atan2((b[0] - a[0]) * kx, (b[1] - a[1]) * 110540) * 180 / Math.PI;
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (window.gpsDeckAt(m[0], m[1], brg) > 0.5) { if (!cur) cur = [a]; cur.push(b); } else if (cur) { lines.push(cur); cur = null; }
      }
      if (cur) lines.push(cur);
    }
    src.setData({ type: 'FeatureCollection', features: lines.map(l => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l } })) });
  }, 1000);
  window.gpsRoads3d = { rebuild: () => { origin = null; lastRun = 0; schedule(0); }, engine: ENGINE, get on() { return on; } };
  schedule(500);
})();
