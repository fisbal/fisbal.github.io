/* GPS OS 3D roads: real-width raised road slabs with a light kerb lip, smooth curves and painted markings,
   built in the app from the map's own road lines (OpenStreetMap data, OpenFreeMap tiles).
   Why: the map tiles store roads as simplified centre lines, so drawing them as wide lines melts junctions into blobs
   and lets dashes and yellow lines run through crossings. Here the roads become a small road network instead:
   tile copies are clipped and de-duplicated, roads are split at their junctions, curves are smoothed, and every
   kerb and lane line is cut where it enters another road's asphalt, so markings stop at junctions like real paint. */
(function () {
  'use strict';
  const map = window.gpsMap; if (!map) return;
  const H = 0.22, KERB = 0.16, PAINT = 0.04; // slab height, kerb lip above the slab, paint thickness (metres)
  window.gpsRoadLift = 0; // car3d lifts the car onto the slab when 3D roads are shown
  let DECKS = []; // bridge pieces [lng, lat, ux, uy, half length, half width, height, slope, bridge number, 1 on the span / 0 on a ramp] for lifting the car onto a bridge
  // height of the bridge deck the car drives on here (0 when not on a bridge): the piece must contain the point and
  // run the same way as the car, so a car passing UNDER a bridge stays on the ground
  let MINE = new Set(), mineOf = null; // the bridges the route drives along (their numbers), and the DECKS they belong to
  // the bridge pieces around a point, from a grid of about 25 m squares (a city view has thousands of pieces)
  let gridOf = null, grid = null, gkx = 1; const none = [];
  const around = (lng, lat) => {
    if (gridOf !== DECKS) { gridOf = DECKS; grid = new Map(); gkx = Math.cos(DECKS[0][1] * Math.PI / 180) * 111320 / 25;
      for (const d of DECKS) { const x = Math.floor(d[0] * gkx), y = Math.floor(d[1] * 4421.6); for (let p = x - 1; p <= x + 1; p++) for (let q = y - 1; q <= y + 1; q++) { const k = p + ':' + q, c = grid.get(k); c ? c.push(d) : grid.set(k, [d]); } } }
    return grid.get(Math.floor(lng * gkx) + ':' + Math.floor(lat * 4421.6)) || none;
  };
  /* A road that turns off at the foot of a ramp lies ON that ramp for a few metres, whatever its direction: how high is the ramp
     here, and how far out from its middle are we (0 middle, 1 edge)? Only the low part, no road can pass under it there. */
  const rampAt = (lng, lat) => {
    const k = Math.cos(lat * Math.PI / 180) * 111320; let h = 0, side = 1;
    for (const d of around(lng, lat)) { if (d[9] || d[6] > 2.5) continue;
      const x = (lng - d[0]) * k, y = (lat - d[1]) * 110540, f = x * d[2] + y * d[3], r = Math.abs(x * d[3] - y * d[2]);
      if (Math.abs(f) <= d[4] + 0.5 && r <= d[5]) { h = Math.max(h, d[6] + (d[7] || 0) * f); side = Math.min(side, r / d[5]); } }
    return [h, side];
  };
  window.gpsDeckAt = (lng, lat, hdg, only) => {
    if (!on || !DECKS.length) return 0;
    const k = Math.cos(lat * Math.PI / 180) * 111320, hx = Math.sin(hdg * Math.PI / 180), hy = Math.cos(hdg * Math.PI / 180);
    let best = 0;
    for (const d of around(lng, lat)) {
      if (only && !only.has(d[8])) continue;
      const x = (lng - d[0]) * k, y = (lat - d[1]) * 110540; if (Math.abs(x) > 25 || Math.abs(y) > 25) continue;
      const f = x * d[2] + y * d[3], r = x * d[3] - y * d[2];
      if (Math.abs(f) <= d[4] + 0.5 && Math.abs(r) <= d[5] && (hdg == null || Math.abs(hx * d[2] + hy * d[3]) > 0.8)) best = Math.max(best, d[6] + (d[7] || 0) * f);
    }
    return best;
  };
  /* Follows the height along a drive. A bridge is only driven on after climbing its ramp, so a bridge that crosses over
     the road at a shallow angle (nearly the same direction as the car) does not lift the car onto it. */
  const deckTrack = h0 => {
    let p = null, h = h0, off = 0;
    return (lng, lat, hdg) => {
      const top = window.gpsDeckAt(lng, lat, hdg), step = p ? Math.hypot((lng - p[0]) * Math.cos(lat * Math.PI / 180) * 111320, (lat - p[1]) * 110540) : 0;
      if (step > 30) { h = null; off = 0; }
      p = [lng, lat];
      if (h == null || top <= h + 0.6 + step * 0.35) { h = top; off = 0; } // first position, on the ground, or a normal climb
      else if ((off += step) > 45) { h = top; off = 0; } // still on it after 45 m: we really are on this bridge
      else h = 0;
      return h;
    };
  };
  let own = deckTrack(null), ownD = null, last = null;
  // the car's own deck height, and whether a bridge it is NOT driving on is close enough to cover it
  window.gpsCarDeck = (lng, lat, hdg) => {
    if (!on || !DECKS.length) { own = deckTrack(null); ownD = null; last = null; return { h: 0, under: !on && !!window.gpsFlatOver?.(lng, lat) }; } // flat roads: bridges.js
    if (last && last.D === DECKS && last.lng === lng && last.lat === lat && last.hdg === hdg) return last;
    if (!ownD) own = deckTrack(null); ownD = DECKS;
    let h = own(lng, lat, hdg); if (h < 0.05 && mineOf === DECKS && MINE.size) h = window.gpsDeckAt(lng, lat, hdg, MINE); // the route is known to run over this one
    let near = false, ramp = false;
    if (h < 0.05) {
      const k = Math.cos(lat * Math.PI / 180) * 111320, hx = Math.sin(hdg * Math.PI / 180), hy = Math.cos(hdg * Math.PI / 180);
      for (const d of DECKS) {
        const x = (d[0] - lng) * k, y = (d[1] - lat) * 110540; if (Math.abs(x) > 60 || Math.abs(y) > 60) continue;
        if (d[6] > 2.5) near = true;
        else if (d[6] > 0.05 && Math.abs(hx * d[2] + hy * d[3]) > 0.8 && Math.abs(x * hy - y * hx) < d[5] && x * hx + y * hy > -5) ramp = true; // the ramp we are about to climb
      }
    }
    return (last = { D: DECKS, lng, lat, hdg, h, under: near && !ramp });
  };
  const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'raceway', 'busway', 'service'];
  const SRC = 'r3d';
  let origin = null, busy = false, timer = 0, on = false, worker = null, local = null, seq = 0;

  const styleName = () => (window.gpsS && window.gpsS.style) || 'streets';
  // every map style with road data gets the 3D roads (the plain satellite photo has no roads to build from)
  const wanted = () => map.getZoom() >= 15 && styleName() !== 'satellite' && !(window.gpsPerf?.level > 2); // the fastest picture keeps the flat roads

/* The geometry engine runs in a background worker (so the car keeps gliding while roads are built); it is plain
   functions with no map access, and also runs in the page if workers are unavailable. */
function ENGINE() {
  // [two-way width, one-way carriageway width, rank]
  const W = { motorway: [14, 11.5, 0], trunk: [14, 11.5, 0], primary: [13, 7.5, 1], secondary: [11, 7, 2], tertiary: [9.5, 6.5, 3],
    minor: [8, 5, 4], raceway: [8, 5, 4], busway: [8, 5, 4], service: [5, 3.5, 5] };
  const RAMP = 6; // a one-way ramp or slip road is one lane with narrow shoulders, whatever the class of the road it serves (same in app.js)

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
    const segs = new Map(), brs = new Map(), rbs = new Map(); // dedupe
    const lim = radius * radius;
    for (const f of feats) {
      const p = f.p; const isRail = (p.class === 'rail' || p.class === 'transit') && p.brunnel === 'bridge';
      if ((!W[p.class] && !isRail) || p.brunnel === 'tunnel') continue;
      const lines = f.L;
      // which map tile this copy came from. Tiles overlap a little, so each copy is cut at its own tile's edge. The map
      // tells which tile it is; guessing it from the middle of the bounding box (the fallback) goes wrong on short pieces
      // next to an edge, and left gaps of a few metres in the road
      let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
      const T = lines.map(l => l.map(c => { const t = tileXY(c[0], c[1]); mnx = Math.min(mnx, t[0]); mny = Math.min(mny, t[1]); mxx = Math.max(mxx, t[0]); mxy = Math.max(mxy, t[1]); return t; }));
      const tw = f.t ? 2 ** (14 - f.t[0]) : 1, tx = f.t ? f.t[1] * tw : Math.floor((mnx + mxx) / 2), ty = f.t ? f.t[2] * tw : Math.floor((mny + mxy) / 2);
      const ramp = p.ramp === 1 && p.oneway === 1, sig = p.class + '|' + (p.oneway === 1 ? 1 : 0) + (ramp ? 'r' : '');
      lines.forEach((l, li) => {
        for (let i = 0; i + 1 < l.length; i++) {
          const ct = clipT(T[li][i], T[li][i + 1], tx, ty, tx + tw, ty + tw); if (!ct) continue;
          const a = l[i], b = l[i + 1];
          const A = toM(a[0] + (b[0] - a[0]) * ct[0], a[1] + (b[1] - a[1]) * ct[0]);
          const B = toM(a[0] + (b[0] - a[0]) * ct[1], a[1] + (b[1] - a[1]) * ct[1]);
          if (A[0] * A[0] + A[1] * A[1] > lim && B[0] * B[0] + B[1] * B[1] > lim && proj([0, 0], A, B).d > radius) continue; // a long straight bridge can have both ends far away and still be right here
          const ka = key(A), kb = key(B); if (ka === kb) continue;
          const k = (ka < kb ? ka + '_' + kb : kb + '_' + ka) + '|' + p.class;
          // bridges are kept apart: they become raised decks, and never cut or merge with the roads beneath them
          const into = isRail ? rbs : p.brunnel === 'bridge' ? brs : segs;
          if (!into.has(k)) into.set(k, { a: A, b: B, ka, kb, cls: p.class, one: p.oneway === 1, ramp, sig, layer: Math.max(1, +p.layer || 1) });
        }
      });
    }
    const out = [...segs.values()]; out.br = dropDup([...brs.values()]); out.rb = dropDup([...rbs.values()]); return out;
  }
  // two neighbouring tiles can both hand over the same stretch of a bridge (one of them cut at its buffer edge), and the
  // tile guess above can keep both: the bridge then forks and doubles back on itself (pale folded deck, a V at the end,
  // stops short), and which copies come back changes as the map moves, so the bridge flashes. A bridge piece lying
  // along a longer piece of the same bridge (both ends within 1 m of it) is the same road twice: keep the longer one.
  function dropDup(list) {
    const len = s => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    const on = (p, t) => { const dx = t.b[0] - t.a[0], dy = t.b[1] - t.a[1], L2 = dx * dx + dy * dy || 1;
      const u = ((p[0] - t.a[0]) * dx + (p[1] - t.a[1]) * dy) / L2; if (u < -0.02 || u > 1.02) return false;
      return Math.hypot(t.a[0] + dx * u - p[0], t.a[1] + dy * u - p[1]) < 1; };
    const keep = list.slice().sort((x, y) => len(y) - len(x)), out = [];
    for (const s of keep) if (!out.some(t => t.cls === s.cls && t.layer === s.layer && on(s.a, t) && on(s.b, t))) out.push(s);
    return out;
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
        const ch = { cls: s0.cls, one: s0.one, ramp: s0.ramp, start: k }; let fw = 0;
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
      chains.push({ cls: s0.cls, one: s0.one, ramp: s0.ramp, start: s0.ka, end: ck, pts, fw: fw >= 0 });
    }
    // junction radius: widest asphalt meeting there
    const jr = new Map();
    for (const [k, n] of nodes) if (n.e.length >= 3) jr.set(k, Math.max(...n.e.map(s => halfW(s.cls, s.one, s.ramp))));
    return { chains, jr, nodes };
  }
  const halfW = (cls, one, ramp) => ((ramp ? RAMP : W[cls][one ? 1 : 0]) - 0.9) / 2;
  // ---------- real lanes (lanes.js) ----------
  let LG = null, LD = null; // grid of the roads whose lanes are known, and what the others get; null = no lane data here
  const LS = 25;
  function laneData(d) {
    LG = null; LD = null; if (!d) return; LG = new Map(); LD = d.defs;
    for (const w of d.w) { const m = w.c.map(q => toM(q[0], q[1]));
      for (let i = 0; i + 1 < m.length; i++) { const a = m[i], b = m[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / LS)), sg = { a, b, w }; let last = '';
        for (let j = 0; j <= n; j++) { const k = Math.floor((a[0] + (b[0] - a[0]) * j / n) / LS) + ':' + Math.floor((a[1] + (b[1] - a[1]) * j / n) / LS); if (k !== last) (LG.get(k) || LG.set(k, []).get(k)).push(sg); last = k; } } }
  }
  const turned = new Map(); // the same road seen from the other end
  const flip = w => { let f = turned.get(w); if (!f) turned.set(w, f = { ...w, f: w.b, b: w.f, tf: w.tb, tb: w.tf }); return f; };
  function laneAt(p, u, cls, one, ramp) { // the lanes at p, seen in direction u (for a one-way road: the direction of travel)
    const gx = Math.floor(p[0] / LS), gy = Math.floor(p[1] / LS); let best = 6, out = null, back = false;
    for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const g of LG.get(x + ':' + y) || []) {
      if (g.w.cls !== cls || g.w.one !== !!one || g.w.ramp !== !!ramp) continue;
      const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1], cos = (dx * u[0] + dy * u[1]) / (Math.hypot(dx, dy) || 1); if ((one ? cos : Math.abs(cos)) < 0.85) continue;
      const d = proj(p, g.a, g.b).d; if (d < best - 0.01) { best = d; out = g.w; back = cos < 0; } }
    return out ? (back ? flip(out) : out) : null;
  }
  const same = (a, b) => a === b || (a && b && a.n === b.n && a.f === b.f && a.b === b.b && a.m === b.m && a.lw === b.lw && !!a.odd === !!b.odd && !!a.unknown === !!b.unknown && String(a.tf) === String(b.tf) && String(a.tb) === String(b.tb));
  const EDGE = 0.3; // asphalt outside the lanes
  const hwAt = (s, i) => s.hw + (s.ex ? s.ex[i] || 0 : 0);
  // the lanes along one road: stretches with the same lanes, the half width at every metre and where the middle line runs
  function profile(s) {
    s.runs = null; if (!LG || !LD || s.rank >= 5) return; const D = LD[s.cls + !!s.one + !!s.ramp]; if (!D) return;
    const l = s.s, n = l.length, sp = new Array(n);
    for (let i = 0; i < n; i += 4) { const a = l[Math.max(0, i - 3)], b = l[Math.min(n - 1, i + 3)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = laneAt(l[i], [(b[0] - a[0]) / L, (b[1] - a[1]) / L], s.cls, s.one, s.ramp);
      for (let j = i; j < Math.min(n, i + 4); j++) sp[j] = w || D; }
    let runs = []; for (let i = 0; i < n; i++) { const r = runs[runs.length - 1]; if (r && same(r.sp, sp[i])) r.i1 = i; else runs.push({ i0: i, i1: i, sp: sp[i] }); }
    // a stretch of a few metres (inside a junction, or a gap in the data) takes the lanes of its longer neighbour
    for (;;) { let k = -1; runs.forEach((r, i) => { if (runs.length > 1 && r.i1 - r.i0 < 10 && (k < 0 || r.i1 - r.i0 < runs[k].i1 - runs[k].i0)) k = i; }); if (k < 0) break;
      const a = runs[k - 1], b = runs[k + 1], t = !b || (a && a.i1 - a.i0 >= b.i1 - b.i0) ? a : b; t.i0 = Math.min(t.i0, runs[k].i0); t.i1 = Math.max(t.i1, runs[k].i1); runs.splice(k, 1);
      runs = runs.reduce((o, r) => { const q = o[o.length - 1]; if (q && same(q.sp, r.sp)) q.i1 = r.i1; else o.push(r); return o; }, []); }
    const hw = new Float64Array(n), mid = new Float64Array(n), m2 = new Float64Array(n);
    for (const r of runs) { const q = r.sp; for (let i = r.i0; i <= r.i1; i++) { hw[i] = q.unknown ? s.hw : q.W / 2 + EDGE; mid[i] = q.odd || q.single || q.one ? 0 : q.W / 2 - q.b * q.lw; m2[i] = mid[i] - (q.one ? 0 : q.m * q.lw); } }
    // a road does not jump from one width to the next: about 20 m of taper
    const soft = a => { if (runs.length < 2) return a; const o = new Float64Array(n), c = [0]; for (let i = 0; i < n; i++) c.push(c[i] + a[i]); for (let i = 0; i < n; i++) { const r = Math.min(10, i, n - 1 - i); o[i] = (c[i + r + 1] - c[i - r]) / (2 * r + 1); } return o; };
    const H2 = soft(hw); s.mid = soft(mid); s.mid2 = soft(m2); s.runs = runs;
    s.hw = Math.min(...H2); s.w = s.hw * 2; s.ex = Array.from(H2, v => v - s.hw);
  }
  // a line beside the road at its own distance at every point (left positive)
  const along = (l, d, i0 = 0, i1 = l.length - 1) => { const o = []; for (let i = i0; i <= i1; i++) { const a = l[Math.max(0, i - 1)], b = l[Math.min(l.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, r = typeof d === 'number' ? d : d[i]; o.push([l[i][0] - dy / L * r, l[i][1] + dx / L * r]); } return o; };
  // painted turn arrows [metres ahead, metres right], in one 3.5 m lane; a lane can have several
  const ARROWS = (() => {
    const flipS = a => a.map(([f, r]) => [f, -r]).reverse(), up = [[0, -.2], [3.7, -.2], [3.7, -.62], [5.8, 0], [3.7, .62], [3.7, .2], [0, .2]];
    const R = k => [[0, -.2], [k + .4, -.2], [k + .4, .45], [k + .85, .45], [k + .1, 1.4], [k - .65, .45], [k, .45], [k, .2], [0, .2]];
    const SR = k => [[0, -.2], [k, -.2], [k + 1.1, .5], [k + 1.45, .2], [k + 1.9, 1.3], [k + .55, 1.1], [k + .85, .82], [k, .2], [0, .2]];
    const U = [[0, .2], [4.9, .2], [4.9, -1.1], [3.7, -1.1], [3.7, -1.5], [2.2, -.95], [3.7, -.4], [3.7, -.75], [4.5, -.75], [4.5, -.2], [0, -.2]];
    return (bits) => { const o = [], many = [1 | 2 | 4, 8, 16 | 32 | 64].filter(m => bits & m).length > 1, k = many ? 2.6 : 4.6;
      if (bits & 8) o.push(up); if (bits & (16 | 64)) o.push(R(k)); if (bits & 32) o.push(SR(many ? 2.4 : 3.6)); if (bits & (1 | 4)) o.push(flipS(R(k))); if (bits & 2) o.push(flipS(SR(many ? 2.4 : 3.6))); if (bits & 128 && !(bits & 7)) o.push(U); return o; };
  })();
  function proj(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2; const tc = Math.max(0, Math.min(1, t));
    const q = [a[0] + dx * tc, a[1] + dy * tc]; return { t, q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
  }

  // smooth curves (Chaikin, three passes), keeping both ends where they meet other roads
  function smooth(pts) {
    for (let it = 0; it < 3; it++) {
      if (pts.length < 3) return pts;
      const out = [pts[0]];
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-6) continue;
        const c = Math.min(0.25, 3.5 / L); // up to 3.5 m into a corner per pass: tight bends come out round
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
  // a point every metre, so counting points along a road is counting metres
  function even(pts) {
    const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = c[c.length - 1], n = Math.max(1, Math.ceil(L)), out = [pts[0]]; let i = 0;
    for (let j = 1; j < n; j++) { const d = L * j / n; while (c[i + 1] < d) i++; const t = (d - c[i]) / ((c[i + 1] - c[i]) || 1); out.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]); }
    out.push(pts[pts.length - 1]); return out;
  }
  // offset a polyline sideways (left positive), with averaged normals; `ex` adds a little more at each point
  function offset(pts, d0, ex) {
    const n = pts.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L; const d = ex ? d0 + Math.sign(d0) * ex[i] : d0;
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
        if (a.ci === b.ci || A.cls !== B.cls || A.one !== B.one || !!A.ramp !== !!B.ramp) continue;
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
      return { cls: ch.cls, one: ch.one, ramp: ch.ramp, pts };
    });
  }

  // ---------- Clipper helpers (integer centimetres) ----------
  let C = null; const SC = 100;
  const P = pts => pts.map(p => ({ X: Math.round(p[0] * SC), Y: Math.round(p[1] * SC) }));
  function offOpen(paths, d, butt) { const co = new C.ClipperOffset(2, 6), out = new C.Paths();
    co.AddPaths(paths, C.JoinType.jtRound, butt ? C.EndType.etOpenButt : C.EndType.etOpenRound); co.Execute(out, d * SC); return out; }
  function offClosed(paths, d) { const co = new C.ClipperOffset(2, 6), out = new C.Paths();
    co.AddPaths(paths, C.JoinType.jtRound, C.EndType.etClosedPolygon); co.Execute(out, d * SC); return out; }
  function bool(type, a, b) { const c = new C.Clipper(), out = new C.Paths();
    c.AddPaths(a, C.PolyType.ptSubject, true); if (b && b.length) c.AddPaths(b, C.PolyType.ptClip, true);
    c.Execute(type, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return out; }
  const ccw = r => C.Clipper.Orientation(r) ? r : r.slice().reverse();
  const union = a => bool(C.ClipType.ctUnion, a);
  const diff = (a, b) => b.length ? bool(C.ClipType.ctDifference, a, b) : a;
  // points that move an outline by less than 3 cm are left out: the same picture for half the work
  const slim = a => C.Clipper.CleanPolygons(a, 3).filter(p => p.length > 2);
  function slimLine(l) { if (l.length < 3) return l; const o = [l[0]]; let a = 0;
    for (let b = 2; b < l.length; b++) { const dx = l[b][0] - l[a][0], dy = l[b][1] - l[a][1], L = Math.hypot(dx, dy) || 1; let off = b - a > 40; for (let i = a + 1; i < b && !off; i++) off = Math.abs((l[i][0] - l[a][0]) * dy - (l[i][1] - l[a][1]) * dx) / L > 0.03; if (off) { a = b - 1; o.push(l[a]); } }
    o.push(l[l.length - 1]); return o; }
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

  // ---------- bridges: real raised road decks ----------
  // Each bridge (OSM bridge=yes ways, layer N) is followed from end to end and lifted to about 5.5 m per layer. The
  // road climbs to it on smooth approach ramps taken from the ordinary road on each side (about 45 m, like an
  // embankment), so the deck never stands up like a box. The deck is asphalt with its own edge and centre lines,
  // a violet side band (so a bridge is told apart at a glance), light concrete barriers and concrete pillars.
  // ---------- the parts above the deck of truss, arch, suspension and cable-stayed bridges ----------
  // Map extrusions can only stand straight up, so slanted members (diagonals, cables, arches) are built from short
  // slices that each sit a little higher than the last: from driving distance they read as one smooth member.
  function superstructure(kind, at, d0, d1, Lb, top, hw, add, quad) {
    const member = (k, dA, zA, dB, zB, r, w, th) => { // a straight member in the vertical plane at offset r
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(dB - dA) / 0.6, Math.abs(zB - zA) / 0.45)));
      for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n, dm = dA + (dB - dA) * (t0 + t1) / 2, z0 = zA + (zB - zA) * t0, z1 = zA + (zB - zA) * t1;
        const { c, u, n: nn } = at(dm), hl = Math.max(0.08, Math.abs(dB - dA) / n / 2 + 0.03);
        add(k, quad(c, u, nn, -hl, hl, r - w / 2, r + w / 2), Math.min(z0, z1) - th / 2, Math.max(z0, z1) + th / 2); } };
    const post = (k, d, r, w, z0, z1) => { const { c, u, n } = at(d); add(k, quad(c, u, n, -w / 2, w / 2, r - w / 2, r + w / 2), z0, z1); };
    const beam = (k, d, r0, r1, z0, z1, w) => { const { c, u, n } = at(d); add(k, quad(c, u, n, -w / 2, w / 2, r0, r1), z0, z1); };
    const sides = [hw - 0.15, -(hw - 0.15)];
    if (kind === 'truss') { // through truss: chords, verticals, alternating diagonals, bracing overhead
      const Ht = Math.min(12, 6 + Lb / 120), np = Math.max(2, Math.round(Lb / 8)), pl = Lb / np;
      for (const r of sides) {
        member('bt', d0, top + Ht - 0.2, d1, top + Ht - 0.2, r, 0.5, 0.45);
        for (let i = 0; i <= np; i++) post('bt', d0 + i * pl, r, 0.4, top, top + Ht);
        for (let i = 0; i < np; i++) { const a = d0 + i * pl, b = a + pl; if (i % 2) member('bt', a, top + 0.3, b, top + Ht - 0.3, r, 0.3, 0.3); else member('bt', a, top + Ht - 0.3, b, top + 0.3, r, 0.3, 0.3); }
      }
      for (let i = 0; i <= np; i++) beam('bt', d0 + i * pl, -hw + 0.15, hw - 0.15, top + Ht - 0.45, top + Ht, 0.35);
    } else if (kind === 'arch') { // through arch over the deck, with hangers
      const Ht = Math.min(45, Math.max(8, Lb * 0.17)), z = d => top + Ht * (1 - Math.pow(2 * (d - d0) / Lb - 1, 2));
      for (const r of sides) {
        for (let d = d0; d < d1 - 0.01; d += 1.2) member('bt', d, z(d), Math.min(d1, d + 1.2), z(Math.min(d1, d + 1.2)), r, 0.9, 0.9);
        for (let d = d0 + 6; d < d1 - 5; d += 6) post('bk', d, r, 0.14, top, z(d));
      }
      for (let d = d0 + Lb * 0.3; d < d1 - Lb * 0.3; d += 8) beam('bt', d, -hw + 0.15, hw - 0.15, z(d) - 0.6, z(d), 0.5);
    } else if (kind === 'suspension') { // two towers, main cables hanging between them, hangers to the deck
      const tA = d0 + Lb * (Lb > 300 ? 0.2 : 0.25), tB = d1 - Lb * (Lb > 300 ? 0.2 : 0.25), Ht = Math.min(95, Math.max(18, (tB - tA) * 0.11));
      const cable = d => d < tA ? top + 1 + (top + Ht - 1 - (top + 1)) * (d - d0) / (tA - d0) : d > tB ? top + 1 + (Ht - 2) * (d1 - d) / (d1 - tB)
        : top + 1.5 + (Ht - 2.5) * Math.pow(2 * (d - tA) / (tB - tA) - 1, 2);
      for (const t of [tA, tB]) { for (const r of [hw + 0.8, -(hw + 0.8)]) post('bs', t, r, 2.2, 0, top + Ht + 2);
        beam('bs', t, -hw - 1.6, hw + 1.6, top + Ht - 1, top + Ht + 0.8, 2); beam('bs', t, -hw - 1.6, hw + 1.6, top + Ht * 0.55, top + Ht * 0.55 + 1.6, 2); }
      for (const r of [hw + 0.8, -(hw + 0.8)]) {
        for (let d = d0; d < d1 - 0.01; d += 1.5) member('bk', d, cable(d), Math.min(d1, d + 1.5), cable(Math.min(d1, d + 1.5)), r, 0.6, 0.6);
        for (let d = tA + 10; d < tB - 5; d += 10) post('bk', d, r, 0.15, top, cable(d));
      }
    } else if (kind === 'cable') { // cable-stayed: tower(s) with fans of straight stays down to the deck edges
      const towers = Lb > 350 ? [d0 + Lb * 0.3, d1 - Lb * 0.3] : [d0 + Lb / 2], reach = Lb > 350 ? Lb * 0.28 : Lb * 0.45, Ht = Math.min(80, Math.max(16, reach * 0.42));
      for (const t of towers) {
        for (const r of [hw + 0.6, -(hw + 0.6)]) post('bs', t, r, 1.8, 0, top + Ht + 3);
        beam('bs', t, -hw - 1.4, hw + 1.4, top + Ht + 1.5, top + Ht + 3, 1.8);
        for (const r of [hw + 0.3, -(hw + 0.3)]) for (let k = 1; k <= 8; k++) for (const sg of [1, -1]) {
          const dd = t + sg * reach * k / 8; if (dd < d0 + 2 || dd > d1 - 2) continue;
          member('bk', t, top + Ht * (0.55 + 0.05 * k), dd, top + 0.6, r, 0.25, 0.3); } }
    }
  }

  function decks(br, segs, types) {
    const H = 0.22; // the road slab height (the worker has its own copy of this number)
    const out = [], meta = [];
    if (!br.length) return { out, meta, ends: [], spans: [] };
    const adj = new Map(); br.forEach(s => { for (const k of [s.ka, s.kb]) (adj.get(k) || adj.set(k, []).get(k)).push(s); });
    const gadj = new Map(); segs.forEach(s => { for (const k of [s.ka, s.kb]) (gadj.get(k) || gadj.set(k, []).get(k)).push(s); });
    const used = new Set(), lines = [];
    const walk = (s0, k0) => { const pts = [k0 === s0.ka ? s0.a : s0.b], keys = [k0]; let s = s0, k = k0;
      for (;;) { used.add(s); const fwd = s.ka === k; pts.push(fwd ? s.b : s.a); k = fwd ? s.kb : s.ka; keys.push(k);
        const nx = (adj.get(k) || []).filter(e => !used.has(e) && e.cls === s0.cls); if (adj.get(k).length !== 2 || !nx.length) break; s = nx[0]; }
      return { pts, keys, s: s0 }; };
    for (const [k, l] of adj) if (l.length !== 2) for (const s of l) if (!used.has(s)) lines.push(walk(s, k));
    for (const s of br) if (!used.has(s)) lines.push(walk(s, s.ka));
    // the approach: the ground road that carries straight on from a bridge end, for up to `need` metres
    const approach = (k, from, to, need) => { const pts = []; let len = 0, here = to, dir = [to[0] - from[0], to[1] - from[1]], taken = new Set(), hops = new Set();
      { const l = Math.hypot(dir[0], dir[1]) || 1; dir = [dir[0] / l, dir[1] / l]; }
      while (len < need) { let best = null, bd = 0.75, bp = null, bk = null;
        for (const e of gadj.get(k) || []) { if (taken.has(e)) continue; const fwd = e.ka === k, q = fwd ? e.b : e.a, dx = q[0] - here[0], dy = q[1] - here[1], l = Math.hypot(dx, dy) || 1;
          const d = (dx * dir[0] + dy * dir[1]) / l; if (d > bd) { bd = d; best = e; bp = q; bk = fwd ? e.kb : e.ka; } }
        if (!best) { // a tile seam splits the road: hop to a road end within 1.5 m and carry on from there
          let hop = null; const rx = Math.round(here[0] * 4), ry = Math.round(here[1] * 4);
          for (let dx = -6; dx <= 6 && !hop; dx++) for (let dy = -6; dy <= 6; dy++) { const k2 = (rx + dx) + ',' + (ry + dy);
            if (k2 !== k && !hops.has(k2) && (gadj.get(k2) || []).some(e => !taken.has(e))) { hop = k2; break; } }
          if (!hop) break; hops.add(hop); k = hop; continue; }
        taken.add(best); const l = Math.hypot(bp[0] - here[0], bp[1] - here[1]);
        dir = [(bp[0] - here[0]) / (l || 1), (bp[1] - here[1]) / (l || 1)]; len += l; pts.push(bp); here = bp; k = bk; }
      // still short (the road splits at a junction right after the bridge, or the data ends): run the ramp on straight
      // ahead so it always slopes gently down over its full length, never a stair of steep steps
      if (len < need && len + 4 < need) { const rest = need - len; for (let d = 5; ; d += 5) { const t = Math.min(d, rest); pts.push([here[0] + dir[0] * t, here[1] + dir[1] * t]); if (t >= rest) break; } len = need; }
      return { pts, len }; };
    const add = (k, poly, b, h) => out.push({ type: 'Feature', properties: { k, b: +b.toFixed(2), h: +h.toFixed(2) }, geometry: { type: 'Polygon', coordinates: poly } });
    const quad = (c, u, n, f0, f1, r0, r1) => { const P = (f, r) => toLL([c[0] + u[0] * f + n[0] * r, c[1] + u[1] * f + n[1] * r]); const q = [P(f0, r0), P(f1, r0), P(f1, r1), P(f0, r1)]; q.push(q[0]); return [q]; };
    const smooth01 = t => t * t * (3 - 2 * t);
    // two bridges that merge or split share their asphalt there: every bridge's course is worked out first, so barriers,
    // rails and painted lines can stop where they would stand in the middle of the other bridge's lanes
    const geo = [];
    for (const { pts: bp, keys, s } of lines) {
      let lay = null; // the real lanes on this bridge, seen in the direction bp runs
      if (LG && LD) { const m = Math.max(1, bp.length >> 1), a = bp[m - 1], b = bp[m], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, sg = s.one && keys[0] !== s.ka ? -1 : 1;
        lay = laneAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [sg * (b[0] - a[0]) / l, sg * (b[1] - a[1]) / l], s.cls, s.one, s.ramp) || LD[s.cls + !!s.one + !!s.ramp] || null; }
      const rw = lay && !lay.unknown ? lay.W / 2 + EDGE : halfW(s.cls, s.one, s.ramp), hw = rw + 0.6, top = 6.3 * s.layer;
      let Lb = 0; for (let i = 1; i < bp.length; i++) Lb += Math.hypot(bp[i][0] - bp[i - 1][0], bp[i][1] - bp[i - 1][1]);
      if (Lb < 4) continue;
      const need = Math.min(55, (top - H) / 0.12);
      const A = approach(keys[0], bp[1], bp[0], need), B = approach(keys[keys.length - 1], bp[bp.length - 2], bp[bp.length - 1], need);
      const P = [...A.pts.slice().reverse(), ...bp, ...B.pts], cum = [0];
      for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      const dA = Math.min(A.len, need), d0 = A.len, d1 = A.len + Lb, dB = Math.min(B.len, need), L = cum[cum.length - 1];
      const base = H + 0.03; // the ramps start just above the road slab
      const hAt = d => d < d0 ? (d < d0 - dA ? 0 : base + (top - base) * smooth01((d - (d0 - dA)) / dA))
        : d > d1 ? (d > d1 + dB ? 0 : base + (top - base) * smooth01(1 - (d - d1) / dB)) : top;
      geo.push({ lay, bp, keys, s, rw, hw, top, Lb, P, cum, dA, d0, d1, dB, hAt, bb: bbox(P) });
    }
    for (const me of geo) {
      const { lay, keys, s, rw, hw, top, Lb, P, cum, dA, d0, d1, dB, hAt } = me, two = !s.one, rank = W[s.cls][2];
      const others = geo.filter(o => o !== me && near(me.bb, o.bb, hw + o.hw)), mine = geo.indexOf(me);
      // is this spot (at height h) on another bridge's lanes? `dash`: only the narrower of the two gives way
      const taken = (q, h, dash) => { for (const o of others) {
        if (dash && (o.hw < hw || (o.hw === hw && geo.indexOf(o) > mine))) continue;
        if (q[0] < o.bb[0] - o.hw || q[0] > o.bb[2] + o.hw || q[1] < o.bb[1] - o.hw || q[1] > o.bb[3] + o.hw) continue;
        for (let i = 0; i + 1 < o.P.length; i++) { const pr = proj(q, o.P[i], o.P[i + 1]); if (pr.d > o.hw - 0.5) continue;
          if ((i === 0 && pr.t < 0) || (i === o.P.length - 2 && pr.t > 1)) continue;
          const ho = o.hAt(o.cum[i] + (o.cum[i + 1] - o.cum[i]) * Math.max(0, Math.min(1, pr.t))); if (ho > 0 && Math.abs(ho - h) < 1.5) return true; } } return false; };
      const free = (d, r, h, dash) => { if (!others.length) return true; const { c, n } = at(d); return !taken([c[0] + n[0] * r, c[1] + n[1] * r], h, dash); };
      let seg = 0;
      const at = d => { while (seg < cum.length - 2 && cum[seg + 1] < d) seg++; while (seg > 0 && cum[seg] > d) seg--;
        const a = P[seg], b = P[seg + 1], sl = cum[seg + 1] - cum[seg] || 1, u = [(b[0] - a[0]) / sl, (b[1] - a[1]) / sl], t = (d - cum[seg]) / sl;
        return { c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, n: [u[1], -u[0]] }; };
      const sub = (x0, x1) => { const o = []; for (let i = 0; i < P.length - 1; i++) { const a0 = cum[i], a1 = cum[i + 1]; if (a1 < x0 || a0 > x1) continue;
        const pt = x => [P[i][0] + (P[i + 1][0] - P[i][0]) * (x - a0) / ((a1 - a0) || 1), P[i][1] + (P[i + 1][1] - P[i][1]) * (x - a0) / ((a1 - a0) || 1)];
        const push = q => { const l = o[o.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) o.push(q); };
        if (!o.length) push(pt(Math.max(x0, a0))); push(pt(Math.min(x1, a1))); } return o; }; // no zero-length steps: they bend the offset strips
      const band = (line, r0, r1) => { const X = offset(line, r1), Y = offset(line, r0).reverse(), ring = X.concat(Y).map(toLL); ring.push(ring[0]); return [ring]; };
      // the paint matches the road it carries on from (see paint() below), so the lines run on across the join:
      // the same centre line and the same dashed lane lines
      const lanes = Math.max(1, Math.round(2 * rw / 3.5)), divs = [];
      const cen = []; // middle lines, metres right of the centre
      if (lay) { const L0 = lay.W / 2;
        if (two && !lay.single) { const c = lay.odd ? 0 : lay.b * lay.lw - L0; cen.push(c); if (lay.m) cen.push(c + lay.m * lay.lw); }
        if (!lay.unknown && !lay.odd && !lay.single) { for (let k = 1; k < lay.b; k++) divs.push(k * lay.lw - L0); for (let k = 1; k < lay.f; k++) divs.push((lay.b + lay.m + k) * lay.lw - L0); } }
      else if (two) { cen.push(0); const per = Math.max(1, Math.floor(lanes / 2)), lw = rw / per; for (let k = 1; k < per; k++) divs.push(k * lw, -k * lw); }
      else for (let j = 1; j < lanes; j++) divs.push((j / lanes - 0.5) * 2 * rw);
      const paintAt = (mk, b) => { // the centre line of a two-way road (double yellow on big roads); no edge lines, like every road
        for (const c of cen) { if (rank <= 3) { mk('by', c + 0.04, c + 0.16, b); mk('by', c - 0.16, c - 0.04, b); } else mk('by', c - 0.07, c + 0.07, b); } };
      const dashAt = (mk, b) => { for (const r of divs) mk('bw', r - 0.075, r + 0.075, b); };
      const dashOn = d => (d % 12) < 3; // 3 m dash, 9 m gap, like the lane lines on the road
      // sizes follow Canadian highway overpasses (CHBDC S6 / MTO): at least 5.0 m clear under the girders, a
      // ~1.15 m deep concrete girder line under a 0.25 m deck, an 0.85 m concrete barrier wall topped by a steel
      // rail, and a pier of round columns on a cap beam, set between the roads below rather than on them
      const DEPTH = 1.4; // deck surface to girder underside
      const rails = (mk, h) => { for (const sg of [1, -1]) {
        mk('bb', sg * (hw - 0.4), sg * hw, h, h + 0.85); mk('br', sg * (hw - 0.3), sg * (hw - 0.18), h + 0.97, h + 1.1); } };
      const mid = sub(d0, d1);
      if (mid.length > 1) {
        const B = (k, r0, r1, b, t) => add(k, band(mid, Math.min(r0, r1), Math.max(r0, r1)), b, t);
        B('bd', -hw, hw, top - 0.25, top);
        B('bf', -hw + 0.05, hw - 0.05, top - DEPTH, top - 0.25);
        B('bv', -hw - 0.03, hw + 0.03, top - DEPTH, top - DEPTH + 0.14); // a thin violet line along the girders
        // the same strip, in the stretches where it does not stand on another bridge. Sides count to the right here, as
        // on the ramps (offset() counts to the left), so the yellow line is on the median side all along the bridge
        const F = (k, r0, r1, b, t) => { const lo = Math.min(-r0, -r1), hi = Math.max(-r0, -r1); if (!others.length) return B(k, lo, hi, b, t); const n = Math.max(1, Math.ceil(Lb)); let from = null;
          for (let j = 0; j <= n; j++) { const ok = j < n && free(d0 + Lb * (j + 0.5) / n, (r0 + r1) / 2, top);
            if (ok && from == null) from = j; else if (!ok && from != null) { const l = sub(d0 + Lb * from / n, d0 + Lb * j / n); if (l.length > 1) add(k, band(l, lo, hi), b, t); from = null; } } };
        rails(F, top);
        paintAt((k, r0, r1, b) => F(k, r0, r1, b, b + 0.03), top);
        if (divs.length) for (let x = d0 - (d0 % 12); x < d1; x += 12) { const a = Math.max(x, d0), b2 = Math.min(x + 3, d1); if (b2 - a < 0.3) continue;
          const l = sub(a, b2); if (l.length > 1) dashAt((k, r0, r1, b) => { if (free((a + b2) / 2, (r0 + r1) / 2, top, true)) add(k, band(l, -r1, -r0), b, b + 0.03); }, top); }
        for (let d = d0 + 1.2; d < d1 - 0.6; d += 2.5) { const { c, u, n } = at(d); // rail posts
          for (const sg of [1, -1]) if (free(d, sg * (hw - 0.24), top)) add('br', quad(c, u, n, -0.07, 0.07, sg * (hw - 0.3), sg * (hw - 0.18)), top + 0.85, top + 1.1); }
        // abutment walls where the span meets the embankment (or the bare end when no approach was found)
        for (const [x0, x1] of [[d0, Math.min(d1, d0 + 0.9)], [Math.max(d0, d1 - 0.9), d1]]) { const e = sub(x0, x1); if (e.length > 1) add('bc', band(e, -hw, hw), 0, top - 0.25); }
      }
      // piers: one every ~30 m of span, each a cap beam on round columns, moved off any road passing below
      const onRoad = q => { for (const g of segs) { if (Math.abs(g.a[0] - q[0]) > 60 && Math.abs(g.b[0] - q[0]) > 60) continue; if (Math.abs(g.a[1] - q[1]) > 60 && Math.abs(g.b[1] - q[1]) > 60) continue;
        if (proj(q, g.a, g.b).d < halfW(g.cls, g.one, g.ramp) + 0.9) return true; } return false; };
      const cols = hw > 11 ? [-hw * 0.6, 0, hw * 0.6] : hw > 5 ? [-hw * 0.45, hw * 0.45] : [0];
      const octa = (c, u, n, r, rad) => { const ring = []; for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4, f = Math.cos(a) * rad, q = r + Math.sin(a) * rad; ring.push(toLL([c[0] + u[0] * f + n[0] * q, c[1] + u[1] * f + n[1] * q])); } ring.push(ring[0]); return [ring]; };
      const np = Math.max(0, Math.ceil(Lb / 30) - 1);
      for (let i = 0; i < np; i++) {
        const dd = d0 + Lb * (i + 1) / (np + 1); let best = null;
        for (const sh of [0, 1, -1, 2, -2, 3, -3, 4, -4, 6, -6, 8, -8]) { const d = dd + sh; if (d < d0 + 3 || d > d1 - 3) continue;
          const { c, u, n } = at(d), ok = cols.filter(r => !onRoad([c[0] + n[0] * r, c[1] + n[1] * r]));
          if (!best || ok.length > best.ok.length) best = { c, u, n, ok }; if (ok.length === cols.length) break; }
        if (!best || !best.ok.length) continue;
        const { c, u, n, ok } = best;
        add('bc', quad(c, u, n, -0.6, 0.6, -hw + 0.6, hw - 0.6), top - DEPTH - 0.9, top - DEPTH); // cap beam
        for (const r of ok) add('bc', octa(c, u, n, r, 0.55), 0, top - DEPTH - 0.9);
      }
      // the ramps: an earth embankment topped by the road, in short pieces (each rises only a few centimetres)
      const ramp = (x0, x1) => { const n = Math.max(1, Math.ceil((x1 - x0) / 0.6)), st = (x1 - x0) / n;
        const len = cum[cum.length - 1];
        // neighbours share the same cut line across the road: pieces that overlap flicker as dots on the banks
        const cutAt = d => { const { c } = at(d), a = at(Math.max(0, d - 0.3)).n, b = at(Math.min(len, d + 0.3)).n, nx = a[0] + b[0], ny = a[1] + b[1], l = Math.hypot(nx, ny) || 1; return { c, n: [nx / l, ny / l] }; };
        const strip = (A, B, r0, r1) => { const p = (e, r) => toLL([e.c[0] + e.n[0] * r, e.c[1] + e.n[1] * r]), q = [p(A, r0), p(B, r0), p(B, r1), p(A, r1)]; q.push(q[0]); return [q]; };
        let e0 = cutAt(x0);
        for (let j = 0; j < n; j++) { const dm = x0 + (j + 0.5) * st, h = hAt(dm), A = e0, B = e0 = cutAt(x0 + (j + 1) * st); if (h <= 0) continue;
          const Q = (k, r0, r1, b, t) => add(k, strip(A, B, Math.min(r0, r1), Math.max(r0, r1)), b, t);
          if (h > 0.5) Q('be', -hw - 0.4, hw + 0.4, 0, h - 0.25);
          // the asphalt is a sheet without side walls that runs on a little under the next, higher piece. The walls of the
          // small steps are shaded darker than the road and covered the ramps in a dotted pattern
          const up = hAt(dm + 0.1) >= hAt(dm - 0.1) ? 1 : -1, low = Math.max(0, hAt(dm - up * st)), run = Math.max(0, Math.min(len, x0 + (up > 0 ? j + 1 : j) * st + up * 0.6));
          if (low > H) Q('bd', -hw, hw, Math.max(0, h - 0.25), low - 0.01);
          add('bd', up > 0 ? strip(A, cutAt(run), -hw, hw) : strip(cutAt(run), B, -hw, hw), h, h);
          if (h > 0.9) rails((k, r0, r1, b, t) => { if (free(dm, (r0 + r1) / 2, h)) Q(k, r0, r1, b, t); }, h);
          const pk = dash => (k, r0, r1, b) => { if (free(dm, (r0 + r1) / 2, h, dash)) Q(k, r0, r1, b, b + 0.03); };
          paintAt(pk(false), h); if (dashOn(dm)) dashAt(pk(true), h); } };
      if (dA) ramp(d0 - dA, d0);
      if (dB) ramp(d1, d1 + dB);
      // what kind of bridge this is, from OpenStreetMap's bridge:structure (beam when not tagged)
      let kind = 'beam';
      if (types && types.length) { const m = at((d0 + d1) / 2).c; let bd = 12;
        for (const b of types) for (let i = 0; i + 1 < b.c.length; i++) { const pr = proj(m, b.c[i], b.c[i + 1]); if (pr.d < bd) { bd = pr.d; kind = b.t; } } }
      if (/suspension/.test(kind)) kind = 'suspension'; else if (/cable/.test(kind)) kind = 'cable'; else if (/arch/.test(kind)) kind = 'arch'; else if (/truss/.test(kind)) kind = 'truss'; else kind = 'beam';
      if (kind !== 'beam' && Lb > 20) superstructure(kind, at, d0, d1, Lb, top, hw, add, quad);
      // pieces for the car: height above the road slab wherever the deck or a ramp is
      for (let d = d0 - dA, n = Math.max(1, Math.ceil((dA + Lb + dB) / 1.5)), st = (dA + Lb + dB) / n, j = 0; j < n; j++) {
        const dm = d + (j + 0.5) * st, h = hAt(dm), { c, u } = at(dm);
        meta.push([...toLL(c), +u[0].toFixed(3), +u[1].toFixed(3), +(st / 2).toFixed(2), +hw.toFixed(2), +Math.max(0, h - H).toFixed(2), +((Math.max(H, hAt(dm + st / 2)) - Math.max(H, hAt(dm - st / 2))) / st).toFixed(4), mine, dm >= d0 && dm <= d1 ? 1 : 0]);
      }
    }
    // where each bridge meets the ground road, and the direction that road leaves in
    const ends = [];
    for (const { P, cum, d0, d1 } of geo) { const n = P.length; let i = 0; while (i < n - 1 && cum[i] < d0 - 0.01) i++; let j = n - 1; while (j > 0 && cum[j] > d1 + 0.01) j--;
      const e = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; ends.push({ p: b, u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }); };
      if (j > i) { e(P[i + 1], P[i]); e(P[j - 1], P[j]); } }
    return { out, meta, ends, spans: geo.map(g => ({ pts: g.bp, w: g.rw + (W[g.s.cls][2] ? 1.3 : 2.4) })) };
  }

  // The ground road that climbs onto a bridge is hidden in the bridge's embankment, but its round end (half as long as
  // the road is wide) came out through the abutment wall: a dark patch in a curl of kerb beside the road below. The
  // slab stops 6 m inside the embankment instead.
  function bridgeEnds(S, ends) {
    for (const s of S) for (const start of [true, false]) {
      const l = start ? s.s : s.s.slice().reverse(), n = l.length; if (n < 3) continue;
      const q = l[Math.min(n - 1, 6)], x = q[0] - l[0][0], y = q[1] - l[0][1], len = Math.hypot(x, y) || 1;
      if (!ends.some(e => Math.hypot(e.p[0] - l[0][0], e.p[1] - l[0][1]) < 1.6 && (x * e.u[0] + y * e.u[1]) / len > 0.75)) continue;
      let m = 1, back = 0; while (m < n - 1 && back < 6) { back += Math.hypot(l[m][0] - l[m - 1][0], l[m][1] - l[m - 1][1]); m++; }
      const v = [x / len, y / len], h = hwAt(s, start ? 0 : n - 1) + 2, line = [[l[0][0] - v[0] * h, l[0][1] - v[1] * h], ...l.slice(0, m)];
      s.strip = diff(s.strip, union([P(offset(line, h).concat(offset(line, -h).reverse()))]));
    }
  }

  // ---------- railway bridges: a raised track bed on concrete girders, reached by earth embankments ----------
  // Train lines climb slowly, so each bridge gets a long embankment (about 70 m) carried straight on from its ends.
  // On top: ballast, sleepers and the two steel rails (standard gauge, 1.435 m), low concrete parapets each side.
  function railDecks(rb, segs) {
    const out = []; if (!rb || !rb.length) return out;
    const add = (k, ring, b, h) => { const r = ring.map(toLL); r.push(r[0]); out.push({ type: 'Feature', properties: { k, b: +b.toFixed(2), h: +h.toFixed(2) }, geometry: { type: 'Polygon', coordinates: [r] } }); };
    const adj = new Map(); rb.forEach(s => { for (const k of [s.ka, s.kb]) (adj.get(k) || adj.set(k, []).get(k)).push(s); });
    const used = new Set(), lines = [];
    const walk = (s0, k0) => { const pts = [k0 === s0.ka ? s0.a : s0.b]; let s = s0, k = k0;
      for (;;) { used.add(s); const fwd = s.ka === k; pts.push(fwd ? s.b : s.a); k = fwd ? s.kb : s.ka;
        const nx = (adj.get(k) || []).filter(e => !used.has(e)); if (adj.get(k).length !== 2 || !nx.length) break; s = nx[0]; }
      return { pts, s: s0 }; };
    for (const s of rb) if (!used.has(s) && adj.get(s.ka).length !== 2) lines.push(walk(s, s.ka));
    for (const s of rb) if (!used.has(s)) lines.push(walk(s, s.ka));
    const onRoad = q => { for (const g of segs) { if (Math.abs(g.a[0] - q[0]) > 60 && Math.abs(g.b[0] - q[0]) > 60) continue; if (Math.abs(g.a[1] - q[1]) > 60 && Math.abs(g.b[1] - q[1]) > 60) continue;
      if (proj(q, g.a, g.b).d < halfW(g.cls, g.one, g.ramp) + 0.9) return true; } return false; };
    const sm = t => t * t * (3 - 2 * t);
    for (const { pts: bp, s } of lines) {
      let Lb = 0; for (let i = 1; i < bp.length; i++) Lb += Math.hypot(bp[i][0] - bp[i - 1][0], bp[i][1] - bp[i - 1][1]);
      if (Lb < 4) continue;
      const top = 6.8 * s.layer, hw = 2.6, E = Math.min(90, top / 0.09);
      const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
      const dA = dir(bp[1], bp[0]), dB = dir(bp[bp.length - 2], bp[bp.length - 1]);
      const ext = (p0, d) => { const o = []; for (let x = 5; ; x += 5) { const t = Math.min(x, E); o.push([p0[0] + d[0] * t, p0[1] + d[1] * t]); if (t >= E) break; } return o; };
      const P = [...ext(bp[0], dA).reverse(), ...bp, ...ext(bp[bp.length - 1], dB)], cum = [0];
      for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      const d0 = E, d1 = E + Lb, L = cum[cum.length - 1];
      const hAt = d => d < d0 ? top * sm(Math.max(0, d / E)) : d > d1 ? top * sm(Math.max(0, (L - d) / E)) : top;
      let seg = 0;
      const at = d => { while (seg < cum.length - 2 && cum[seg + 1] < d) seg++; while (seg > 0 && cum[seg] > d) seg--;
        const a = P[seg], b = P[seg + 1], sl = cum[seg + 1] - cum[seg] || 1, u = [(b[0] - a[0]) / sl, (b[1] - a[1]) / sl], t = (d - cum[seg]) / sl;
        return { c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, n: [u[1], -u[0]] }; };
      const quad = (d, f, r0, r1) => { const { c, u, n } = at(d); const Q = (ff, r) => [c[0] + u[0] * ff + n[0] * r, c[1] + u[1] * ff + n[1] * r]; return [Q(-f, r0), Q(f, r0), Q(f, r1), Q(-f, r1)]; };
      const sub = (x0, x1) => { const o = []; for (let i = 0; i < P.length - 1; i++) { const a0 = cum[i], a1 = cum[i + 1]; if (a1 < x0 || a0 > x1) continue;
        const pt = x => [P[i][0] + (P[i + 1][0] - P[i][0]) * (x - a0) / ((a1 - a0) || 1), P[i][1] + (P[i + 1][1] - P[i][1]) * (x - a0) / ((a1 - a0) || 1)];
        const push = q => { const l = o[o.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) o.push(q); };
        if (!o.length) push(pt(Math.max(x0, a0))); push(pt(Math.min(x1, a1))); } return o; };
      const band = (line, r0, r1) => offset(line, r1).concat(offset(line, r0).reverse());
      const track = (k, r0, r1, b, h, x0, x1) => { const ln = sub(x0, x1); if (ln.length > 1) add(k, band(ln, r0, r1), b, h); };
      // the span: girders, ballast deck, parapets, a thin violet line like the road bridges
      track('bf', -hw + 0.1, hw - 0.1, top - 1.6, top - 0.35, d0, d1);
      track('bv', -hw, hw, top - 1.6, top - 1.46, d0, d1);
      track('bd', -hw, hw, top - 0.35, top, d0, d1);
      for (const sg of [1, -1]) track('bb', sg * (hw - 0.3), sg * hw, top, top + 0.7, d0, d1);
      for (const x of [d0, d1 - 0.9]) track('bc', -hw, hw, 0, top - 0.35, x, x + 0.9); // abutments
      // piers between the roads below, every ~22 m
      const np = Math.max(0, Math.ceil(Lb / 22) - 1);
      for (let i = 0; i < np; i++) { const dd = d0 + Lb * (i + 1) / (np + 1);
        for (const sh of [0, 2, -2, 4, -4, 6, -6]) { const d = dd + sh; if (d < d0 + 3 || d > d1 - 3) continue; const { c } = at(d); if (onRoad(c)) continue;
          add('bc', quad(d, 0.6, -hw + 0.4, hw - 0.4), 0, top - 1.6); break; } }
      // embankments: earth under a ballast bed, sleepers and rails, in short pieces that each rise a little
      for (const [x0, x1] of [[0, d0], [d1, L]]) { const n = Math.max(1, Math.ceil((x1 - x0) / 1.5)), st = (x1 - x0) / n;
        for (let j = 0; j < n; j++) { const dm = x0 + (j + 0.5) * st, h = hAt(dm); if (h < 0.15) continue; const f = st / 2 + 0.03;
          if (h > 0.5) add('be', quad(dm, f, -hw - 1.2, hw + 1.2), 0, h - 0.35);
          add('bd', quad(dm, f, -hw, hw), Math.max(0, h - 0.35), h);
          add('bc', quad(dm, 0.12, -1.3, 1.3), h, h + 0.1);
          for (const r of [0.72, -0.72]) add('br', quad(dm, f, r - 0.04, r + 0.04), h + 0.1, h + 0.25); } }
      // on the span: sleepers every 65 cm under two continuous steel rails
      for (let d = d0 + 0.3; d < d1 - 0.2; d += 0.65) add('bc', quad(d, 0.12, -1.3, 1.3), top, top + 0.1);
      for (const r of [0.72, -0.72]) track('br', r - 0.04, r + 0.04, top + 0.1, top + 0.25, d0, d1);
    }
    return out;
  }

  // ---------- where roads end on another road ----------
  // Every strip has a round end as wide as the road itself. Left alone, a wide road that ends on a narrower one pokes
  // out as a round bulge in the far kerb, and a road that changes width gets a round "bulb" at the change. So:
  //  - a road that ends ON another road is cut at that road's far edge (the far edge line then runs on unbroken),
  //  - a road that carries straight on at another width flows into it over a few metres.
  function joins(S) {
    const at = new Map(); // junction point -> the roads that touch it
    S.forEach(s => { s.far = new Map(); const n = s.pts.length;
      s.pts.forEach((p, i) => { const k = key(p); (at.get(k) || at.set(k, []).get(k)).push({ s, i, end: i === 0 ? 1 : i === n - 1 ? -1 : 0 }); }); });
    const nearest = (l, p) => { let b = 0, bd = 1e18; for (let i = 0; i < l.length; i++) { const d = (l[i][0] - p[0]) ** 2 + (l[i][1] - p[1]) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
    const endW = e => hwAt(e.s, e.end > 0 ? 0 : e.s.s.length - 1);
    const outDir = e => { const l = e.s.s, n = l.length, a = e.end > 0 ? l[0] : l[n - 1], b = e.end > 0 ? l[Math.min(n - 1, 8)] : l[Math.max(0, n - 9)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
    for (const list of at.values()) {
      if (list.length < 2) continue;
      const ends = list.filter(e => e.end), through = list.filter(e => !e.end); if (!ends.length) continue;
      if (through.length) { // the widest road running through here decides
        const T = through.reduce((a, b) => (hwAt(b.s, b.i) > hwAt(a.s, a.i) ? b : a)).s, L = T.s;
        for (const e of ends) { const s = e.s; if (s === T) continue;
          const l = s.s, n = l.length, i0 = nearest(L, e.end > 0 ? l[0] : l[n - 1]), Th = hwAt(T, i0), sh = hwAt(s, e.end > 0 ? 0 : n - 1);
          // follow the ending road until it is clear of the other one: which side it comes from, and how long they overlap
          let side = 0, len = 0;
          for (let j = 1; j < Math.min(n, 60); j++) { const q = l[e.end > 0 ? j : n - 1 - j]; let bd = 1e9, bi = i0;
            for (let m = Math.max(0, i0 - 60); m <= Math.min(L.length - 1, i0 + 60); m++) { const d = Math.hypot(L[m][0] - q[0], L[m][1] - q[1]); if (d < bd) { bd = d; bi = m; } }
            const a = L[Math.max(0, bi - 1)], b = L[Math.min(L.length - 1, bi + 1)];
            len = j; if (bd > 0.7) side = Math.sign((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]));
            if (bd > Th + 1 || bd > sh + 1) break; }
          if (!side) continue;
          const m = Math.min(60, Math.ceil(len + sh + 3)), i1 = Math.max(0, i0 - m), i2 = Math.min(L.length, i0 + m + 1), seg = L.slice(i1, i2); if (seg.length < 2) continue;
          T.far.set(s, [...(T.far.get(s) || []), [i1, i2, -side]]);
          const ring = offset(seg, -side * (Th - 0.1)).concat(offset(seg, -side * (Th + sh * 2 + 2)).reverse());
          s.strip = diff(s.strip, union([P(ring)])); }
      } else for (const a of ends) for (const b of ends) { // a wider road a carrying on as a narrower road b
        if (a.s === b.s || endW(a) - endW(b) < 0.4) continue;
        const u = outDir(a), v = outDir(b); if (u[0] * v[0] + u[1] * v[1] > -0.82) continue;
        const s = b.s, l = s.s, n = l.length, more = endW(a) - s.hw, len = Math.min(n - 1, Math.max(6, Math.round(more * 6))); if (len < 2) continue;
        s.ex = s.ex || new Array(n).fill(0);
        for (let j = 0; j <= len; j++) { const i = b.end > 0 ? j : n - 1 - j, t = 1 - j / len; s.ex[i] = Math.max(s.ex[i], more * t * t * (3 - 2 * t)); }
        const lo = b.end > 0 ? 0 : n - 1 - len, seg = l.slice(lo, lo + len + 1), ex = s.ex.slice(lo, lo + len + 1);
        s.strip = union(s.strip.concat(union([P(offset(seg, s.hw, ex).concat(offset(seg, -s.hw, ex).reverse()))])));
        const p = a.end > 0 ? a.s.s[0] : a.s.s[a.s.s.length - 1], h = endW(a) + 1, q = (f, r) => [p[0] - u[0] * f - u[1] * r, p[1] - u[1] * f + u[0] * r]; // the round end goes
        a.s.strip = diff(a.s.strip, union([P([q(0.1, -h), q(h, -h), q(h, h), q(0.1, h)])]));
      }
    }
  }

  // ---------- the road surface ----------
  function compute(msg) {
    C = self.ClipperLib;
    o0 = msg.o; kx = 111320 * Math.cos(o0[1] * Math.PI / 180);
    const R = msg.radius; laneData(msg.lanes);
    const col = collect(msg.feats, R);
    const D = decks(col.br, col, (msg.bs || []).map(b => ({ t: b.t, c: b.c.map(q => toM(q[0], q[1])) }))); // before the network splits and joins the ground segments
    try { D.out.push(...railDecks(col.rb, col)); } catch (e) { /* a rail bridge never stops the roads */ }
    const { chains, nodes } = network(col);
    const S = strokes(chains, nodes).filter(s => s.pts.length > 1);
    S.forEach(s => { s.hw = halfW(s.cls, s.one, s.ramp); s.w = s.hw * 2; s.rank = W[s.cls][2]; s.sm = smooth(s.pts); s.s = LG ? even(s.sm) : dense(s.sm, 1); s.bb = bbox(s.s);
      profile(s);
      s.cr = s.ramp ? Math.max(s.rank, 4) : s.rank; // a ramp never cuts the lane lines of the road it joins or leaves
      s.strip = offOpen([P(s.sm)], s.hw);
      if (s.runs && s.ex.some(v => v > 0.05)) { const more = []; for (let i = 0; i < s.s.length - 1; i += 150) { const seg = s.s.slice(i, i + 152), ex = s.ex.slice(i, i + 152); if (seg.length > 1) more.push(ccw(P(slimLine(offset(seg, s.hw, ex)).concat(slimLine(offset(seg, -s.hw, ex)).reverse())))); } s.strip = union(s.strip.concat(more)); } });
    joins(S); S.forEach(s => { s.strip = slim(s.strip); });
    bridgeEnds(S, D.ends);
    const disc = circle(R);
    // 1. asphalt: every road widened with round joins, merged into one surface, then a small closing (grow 1.5 m,
    //    shrink 1.5 m) rounds the kerb corners at junctions and removes notches without filling real medians
    let A = union([].concat(...S.map(s => s.strip)));
    A = slim(offClosed(slim(offClosed(A, 1.5)), -1.5));
    // street corners (two-way roads) get a wider kerb radius, like a real 3-4 m corner; divided roads keep the small
    // one so the gap between their two carriageways stays a median
    const twoWay = S.filter(s => !s.one).map(s => s.strip);
    if (twoWay.length) A = union(A.concat(offClosed(offClosed(slim(union([].concat(...twoWay))), 3), -3))); A = slim(A);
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
    const SA = slim(inter(union(A.concat(M)), disc));
    A = inter(A, disc); M = M.length ? inter(M, disc) : [];
    // the flat map roads underneath follow the raw, unsmoothed lines: wherever they would stick out past the smoothed
    // slab (outside of bends, cut corners) they are covered with the ground colour, so no dark slivers show
    const raw = union([].concat(...S.map(s => offOpen([P(s.pts)], Math.max(s.hw, halfW(s.cls, s.one, s.ramp)) + 1.3))));
    const MASK = inter(diff(raw, offClosed(SA, 0.05)), disc);
    // the flat map also draws every bridge as a road lying on the ground, right under its deck: dark patches between the
    // abutments and the road below. Real ground there is gravel or paved slope, so it gets that colour, and the footpaths
    // of the road below run on through. Over water it is the water in
    // the shade of the deck
    let UNDER = [], WALK = [], WET = [];
    if (D.spans.length) {
      UNDER = inter(diff(union([].concat(...D.spans.map(s => offOpen([P(s.pts)], s.w, true)))), SA), disc);
      const wide = msg.water && msg.water.length ? inter(diff(union([].concat(...D.spans.map(s => offOpen([P(s.pts)], s.w > 6.5 ? s.w + 2.8 : s.w, true)))), SA), disc) : []; // a highway's flat grass verge goes too
      for (const pg of msg.water || []) { if (!wide.length) break; const [outer, ...isles] = pg.map(r => P(r.map(q => toM(q[0], q[1])))); const w = isles.length ? diff(union([ccw(outer)]), isles.map(ccw)) : [ccw(outer)], wet = inter(wide, w); if (wet.length) { WET.push(...wet); UNDER = diff(UNDER, w); } }
      const walks = (msg.walks || []).map(l => P(l.map(q => toM(q[0], q[1])))); if (walks.length && UNDER.length) WALK = inter(offOpen(walks, 0.95), UNDER);
    }
    // 3. kerb: a band along the outside edge of the whole surface only (never across junctions, never on the radius edge)
    const inner = offClosed(SA, -0.35);
    const K = inter(diff(SA, inner), circle(R - 2));
    A = inter(A, inner); // asphalt stops where the kerb starts, so the two never overlap (no flicker)
    // 4. markings, generated per road and cut out where they enter other roads
    const yellow = [], white = [];
    const shift = (s, d) => offset(s.s, d, Math.abs(d) > s.hw - 1 ? s.ex : null); // edge lines follow the road where it widens
    const arcs = s => { const a = [0]; for (let i = 1; i < s.s.length; i++) a.push(a[i - 1] + Math.hypot(s.s[i][0] - s.s[i - 1][0], s.s[i][1] - s.s[i - 1][1])); return a; };
    const dashes = (line, ac, on, off) => { const out = []; let cur = null, per = on + off;
      for (let i = 0; i < line.length; i++) { const painting = (ac[i] % per) < on;
        if (painting) (cur = cur || []).push(line[i]); else if (cur) { if (cur.length > 1) out.push(cur); cur = null; } }
      if (cur && cur.length > 1) out.push(cur); return out; };
    // which other road covers a point (flat at road ends, so the space beyond a road's end does not count)
    const G = 20, grid = new Map();
    S.forEach((o, oi) => { for (let i = 0; i + 1 < o.s.length; i++) { const a = o.s[i], b = o.s[i + 1];
      const k = Math.floor((a[0] + b[0]) / 2 / G) + ':' + Math.floor((a[1] + b[1]) / 2 / G); (grid.get(k) || grid.set(k, []).get(k)).push(oi, i); } });
    const covered = (p, self, margin, maxRank, side, li, also) => {
      const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
      for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) { const c = grid.get(x + ':' + y); if (!c) continue;
        for (let n = 0; n < c.length; n += 2) { const o = S[c[n]]; if (o === self || o === also || o.cr > maxRank) continue;
          if (side && self.far.has(o) && self.far.get(o).some(f => li >= f[0] && li < f[1] && f[2] === side)) continue; /* it ends on our other side */ const i = c[n + 1];
          const pr = proj(p, o.s[i], o.s[i + 1]);
          if ((i === 0 && pr.t < 0) || (i === o.s.length - 2 && pr.t > 1)) continue;
          if (pr.d < hwAt(o, i) + margin) return true; } }
      return false;
    };
    const R2 = (R - 3) * (R - 3);
    const keep = (lines, self, margin, maxRank, sides) => { const out = [];
      for (let n = 0; n < lines.length; n++) { const l = lines[n]; let cur = [];
        for (let i = 0; i < l.length; i++) { const p = l[i]; if (p[0] * p[0] + p[1] * p[1] > R2 || covered(p, self, margin, maxRank, sides && sides[n], i)) { if (cur.length > 1) out.push(cur); cur = []; } else cur.push(p); }
        if (cur.length > 1) out.push(cur); }
      const long = lines.some(l => l.length > 1 && Math.hypot(l[l.length - 1][0] - l[0][0], l[l.length - 1][1] - l[0][1]) > 4);
      return out.filter(l => { let L = 0; for (let i = 1; i < l.length; i++) L += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return L > (long ? 8 : 0.8); }); }; // no crumbs of a long line left in the middle of a junction
    // ---- paint lying across or along the lanes: crosswalks, stop lines, turn arrows (metres ahead f, metres left r of a point of the road) ----
    const flatW = [], flatY = [], XW = [];
    const frame = (s, i) => { const l = s.s, a = l[Math.max(0, i - 2)], b = l[Math.min(l.length - 1, i + 2)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], p = l[i]; return (f, r) => [p[0] + u[0] * f - u[1] * r, p[1] + u[1] * f + u[0] * r]; };
    const put = (list, F, ring) => { const g = ring.map(([f, r]) => F(f, r)); if (g.some(p => p[0] * p[0] + p[1] * p[1] > R2)) return; const o = g.map(toLL); o.push(o[0]); list.push([o]); };
    const box = (f0, f1, r0, r1) => [[f0, r0], [f1, r0], [f1, r1], [f0, r1]];
    const clear = (s, i, m) => !covered(s.s[i], s, m, 9);
    const onRoad = (p, max, ok) => { let best = null; const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
      for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) { const c = grid.get(x + ':' + y) || []; for (let n = 0; n < c.length; n += 2) { const s = S[c[n]]; if (!s.runs) continue; const pr = proj(p, s.s[c[n + 1]], s.s[c[n + 1] + 1]); if (pr.d < max && (!best || pr.d < best.d) && (!ok || ok(s, c[n + 1]))) best = { d: pr.d, s, i: c[n + 1] }; } }
      return best; };
    // the metres left of the middle covered by the traffic going forward (dir 1) or back (-1)
    const sideOf = (s, i, dir) => { const e = hwAt(s, i) - EDGE; if (s.one) return dir > 0 ? [-e, e] : null; const q = s.runs.find(r => i >= r.i0 && i <= r.i1).sp; if (q.single) return [-e, e]; return dir > 0 ? [-e, s.mid2[i] - 0.25] : [s.mid[i] + 0.25, e]; };
    const stopLine = (s, i, dir) => { if (i < 1 || i > s.s.length - 2 || !clear(s, i, 0.3)) return; const e = sideOf(s, i, dir); if (e && !XW.some(x => x.s === s && x.stop === dir && Math.abs(x.i - i) < 12)) { put(flatW, frame(s, i), box(-0.35, 0.35, e[0], e[1])); XW.push({ s, i, stop: dir }); } };
    if (LG) {
      for (const [x, y, v, yel] of msg.lanes.x) { const h = onRoad(toM(x, y), 4); if (!h || h.s.rank >= 5) continue; const { s } = h; let i = -1;
        for (const d of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) if (h.i + d > 1 && h.i + d < s.s.length - 2 && clear(s, h.i + d, 1.6)) { i = h.i + d; break; }
        if (i < 0 || XW.some(q => q.s === s && !q.stop && Math.abs(q.i - i) < 5)) continue;
        const F = frame(s, i), e = hwAt(s, i) - EDGE, sig = v & 4, k = v & 3; XW.push({ s, i });
        if (k === 2 || (k === 3 && sig)) for (const f of [-1.65, 1.65]) put(flatW, F, box(f - 0.15, f + 0.15, -e, e));
        else { const n = Math.max(2, Math.round(2 * e / 1.1)), st = 2 * e / n; for (let j = 0; j < n; j++) put(yel && !sig ? flatY : flatW, F, box(-1.5, 1.5, -e + (j + 0.25) * st, -e + (j + 0.75) * st)); }
        if (sig) { // at traffic lights the stop line is 1 m before the crosswalk, on the side the cars arrive from
          let ahead = 0; for (let d = 2; d < 25 && !ahead; d++) { if (i + d < s.s.length && !clear(s, i + d, 0)) ahead = 1; else if (i - d >= 0 && !clear(s, i - d, 0)) ahead = -1; }
          for (const dir of ahead ? [ahead] : [1, -1]) stopLine(s, i - dir * 3, dir); } }
      for (const [x, y, d] of msg.lanes.stops || []) { const u = [Math.sin(d * Math.PI / 180), Math.cos(d * Math.PI / 180)], way = (s, i) => { const a = s.s[Math.max(0, i - 2)], b = s.s[Math.min(s.s.length - 1, i + 2)]; return ((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1); };
        const h = onRoad(toM(x, y), 4, (s, i) => Math.abs(way(s, i)) > 0.8); if (!h || h.s.rank >= 5) continue; const { s } = h, dir = way(s, h.i) > 0 ? 1 : -1; let i = h.i;
        const xw = XW.find(q => q.s === s && !q.stop && Math.abs(q.i - i) < 9); if (xw) i = xw.i - dir * 3; else for (let n = 0; n < 12 && i > 0 && i < s.s.length - 1 && !clear(s, i, 1.2); n++) i -= dir;
        stopLine(s, i, dir); }
    }
    // turn arrows in every lane before the junction: once near the stop line, again 30 and 70 m earlier
    function lanePaint(s, q, r, dir) {
      const t = dir > 0 ? q.tf : q.tb, end = dir > 0 ? r.i1 : r.i0, far = dir > 0 ? r.i0 : r.i1, left = v => (v - far) * dir; let i = end;
      while (left(i) > 12 && Math.abs(i - end) < 45 && !clear(s, i, 1)) i -= dir;
      for (const x of XW) if (x.s === s && left(x.i) > 0 && (i - x.i) * dir > -3 && (i - x.i) * dir < 14) i = x.i - dir * (x.stop ? 1 : 3);
      for (const back of [9, 39, 79]) { const at = i - dir * back; if (left(at) < 3) break; if (!clear(s, at, 1) || !clear(s, at + dir * 6, 1) || XW.some(x => x.s === s && Math.abs(x.i - at - dir * 3) < 5)) continue;
        const F = frame(s, at); t.forEach((bits, k) => { const c = dir > 0 ? q.W / 2 - (q.b + q.m + k + 0.5) * q.lw : -(q.W / 2 - (q.f + q.m + k + 0.5) * q.lw);
          for (const a of ARROWS(bits)) put(flatW, F, a.map(([f, rr]) => [dir * f, c - dir * rr])); }); }
    }
    S.forEach(s => {
      if (s.rank >= 5) return; // service lanes: no paint
      const ac = arcs(s);
      const Y = [], Wd = []; // no lines along the edges: Martin found them extra lines that make the map heavy (2026-12-28)
      if (s.runs) { // the real lanes
        const l = s.s;
        s.runs.forEach((r, ri) => { const q = r.sp, a = r.i0, b = r.i1, T = 6, i0 = ri ? a + T : a, i1 = ri < s.runs.length - 1 ? b - T : b; // lane lines leave the taper free
          if (!q.one && !q.single) {
            const two = d => along(l, l.map((_, i) => d + (d >= 0 ? s.mid[i] : s.mid2[i])), a, b);
            if (q.m) { const c = l.map((_, i) => s.mid[i] - 0.12), e = l.map((_, i) => s.mid2[i] + 0.12); Y.push(along(l, s.mid, a, b), along(l, s.mid2, a, b), ...dashes(along(l, c.map(v => v - 0.12), a, b), ac.slice(a), 3, 6), ...dashes(along(l, e.map(v => v + 0.12), a, b), ac.slice(a), 3, 6)); }
            else if (s.rank <= 3 || q.n > 2) Y.push(two(0.1), along(l, l.map((_, i) => s.mid[i] - 0.1), a, b)); else Y.push(...dashes(along(l, s.mid, a, b), ac.slice(a), 3, 6));
          }
          if (q.unknown || q.odd || q.single || i1 - i0 < 3) return;
          const L0 = q.W / 2, div = [];
          for (let k = 1; k < q.b; k++) div.push([L0 - k * q.lw, -1]);
          for (let k = 1; k < q.f; k++) div.push([L0 - (q.b + q.m + k) * q.lw, 1]);
          // the last 30 m before a junction with turn lanes: solid lines, no changing lanes there
          for (const [d, dir] of div) { const arrows = dir > 0 ? q.tf : q.tb, solid = arrows ? Math.min(30, i1 - i0) : 0, x0 = dir > 0 ? i0 : i0 + solid, x1 = dir > 0 ? i1 - solid : i1;
            if (x1 - x0 > 2) Wd.push(...dashes(along(l, d, x0, x1), ac.slice(x0), 3, 9)); if (solid > 2) Wd.push(dir > 0 ? along(l, d, x1, i1) : along(l, d, i0, x0)); }
          if (q.tf) lanePaint(s, q, r, 1); if (q.tb) lanePaint(s, q, r, -1);
        });
      }
      const lanes = Math.max(1, Math.round(s.w / 3.5));
      if (s.runs) { /* done above */ } else if (!s.one) {
        if (s.rank <= 3) Y.push(shift(s, 0.1), shift(s, -0.1)); else Y.push(...dashes(s.s, ac, 3, 6));
        const per = Math.max(1, Math.floor(lanes / 2)), lw = s.hw / per;
        for (let k = 1; k < per; k++) for (const sg of [1, -1]) Wd.push(...dashes(shift(s, sg * k * lw), ac, 3, 9));
      } else {
        for (let j = 1; j < lanes; j++) Wd.push(...dashes(shift(s, (j / lanes - 0.5) * s.w), ac, 3, 9));
      }
      // centre lines stop 1 m before a road of the same or higher class; lane lines also before the next class down
      // (so two roads' dashes never cross in an X where they merge)
      const solid = l => l.length > 1 && Math.hypot(l[l.length - 1][0] - l[0][0], l[l.length - 1][1] - l[0][1]) > 4;
      for (const f of [solid, l => !solid(l)]) { yellow.push(...keep(Y.filter(f), s, 1.0, s.rank)); white.push(...keep(Wd.filter(f), s, 1.0, s.rank + 1)); }
    });
    // a big street whose two directions touch (no room left for a median) keeps a double yellow line between them
    S.forEach((s, si) => {
      if (!s.one || s.rank >= 5) return; let cur = [], was = null; const flush = () => { if (cur.length > 8) for (const d of [0.1, -0.1]) yellow.push(offset(cur, d)); cur = []; };
      s.s.forEach((p, i) => {
        const l = s.s, a = l[Math.max(0, i - 1)], b = l[Math.min(l.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        let best = null; const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
        for (let x = gx - 2; x <= gx + 2; x++) for (let y = gy - 2; y <= gy + 2; y++) { const c = grid.get(x + ':' + y); if (!c) continue;
          for (let n = 0; n < c.length; n += 2) { const o = S[c[n]], k = c[n + 1]; if (c[n] === si || !o.one || o.rank !== s.rank) continue;
            const A = o.s[k], B = o.s[k + 1], M = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1; if ((u[0] * (B[0] - A[0]) + u[1] * (B[1] - A[1])) / M > -0.9) continue;
            const pr = proj(p, A, B); if (pr.t < 0 || pr.t > 1) continue;
            const q = [A[0] + (B[0] - A[0]) * pr.t, A[1] + (B[1] - A[1]) * pr.t]; if (u[0] * (q[1] - p[1]) - u[1] * (q[0] - p[0]) <= 0) continue; // the other direction is on our left
            if (!best || pr.d < best.d) best = { d: pr.d, o, oi: c[n], k }; } }
        const h = best && hwAt(s, i), gap = best ? best.d - h - hwAt(best.o, best.k) : 9;
        const m = best && best.oi > si && gap < 2.3 && gap > -4 ? h + gap / 2 : 0, q = m ? [p[0] - u[1] * m, p[1] + u[0] * m] : null;
        if (!q || (was && was !== best.o) || q[0] * q[0] + q[1] * q[1] > R2 || covered(q, s, 1, 9, 0, 0, best.o)) flush();
        was = q ? best.o : null; if (q && !(q[0] * q[0] + q[1] * q[1] > R2) && !covered(q, s, 1, 9, 0, 0, best.o)) cur.push(q);
      });
      flush();
    });
    // paint lines become thin flat strips directly (no polygon maths needed for simple stripes)
    const stripes = (lines, w) => { const out = [];
      for (const l of lines) for (let i = 0; i < l.length - 1; i += 40) { const seg = l.slice(i, i + 41); if (seg.length < 2) continue;
        const L = offset(seg, w / 2), Rr = offset(seg, -w / 2), ring = L.concat(Rr.reverse()).map(toLL); ring.push(ring[0]); out.push([ring]); }
      return out; };
    const Yp = stripes(yellow, 0.12).concat(flatY), Wp = stripes(white, 0.15).concat(flatW);
    const fc = (paths, k, raw) => { const ps = raw ? paths : polys(paths); return ps.length ? [{ type: 'Feature', properties: { k }, geometry: { type: 'MultiPolygon', coordinates: ps } }] : []; };
    // 5. live traffic painted onto the road itself: the slow part of the lane turns orange, a jam red, a closure dark red.
    //    TomTom's lines are not OSM's, so each slow stretch is matched to our road (within 9 m, same heading) and
    //    drawn along that road's own edge: on the side TomTom gives, on the right of a one-way road, else on both edges.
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
      S.forEach(s => {
        if (s.rank >= 5) return;
        let cur = null, key0 = '';
        const flush = () => { if (cur && cur.pts.length > 2) { const e = s.hw - 0.45, w = Math.min(0.9, e / 2);
          // a slim ribbon along the edge of the lanes concerned, never the whole surface: "red on the road" looked like a fault (Martin, 2026-12-23)
          // it breaks where another road crosses, like the painted edge lines do
          const at = cur.side > 0 ? [1] : cur.side < 0 || s.one ? [-1] : [1, -1];
          const lines = keep(at.map(sg => offset(cur.pts, sg * (e - w / 2))), s, 0.3, 9).filter(l => cur.cat === 'tc' || Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) > 6);
          T[cur.cat].push(...stripes(lines, w)); } cur = null; };
        for (let i = 0; i < s.s.length; i++) {
          const p = s.s[i], q = s.s[Math.min(s.s.length - 1, i + 1)], o = s.s[Math.max(0, i - 1)], dx = q[0] - o[0], dy = q[1] - o[1], L = Math.hypot(dx, dy) || 1;
          const m = match(p, [dx / L, dy / L]); const side = m ? (s.one ? 0 : m.side) : 0, k = m ? m.sg.cat + side : '';
          if (k !== key0) { flush(); key0 = k; if (m) cur = { cat: m.sg.cat, side, pts: [] }; }
          if (cur) cur.pts.push(p);
        }
        flush();
      });
    }
    return { type: 'FeatureCollection', decks: D.meta, features: [...D.out, ...fc(MASK, 'gm'), ...fc(UNDER, 'gu'), ...fc(WALK, 'gp'), ...fc(WET, 'gw'), ...fc(A, 'a'), ...fc(M, 'm'), ...fc(K, 'k'), ...fc(T.ts, 'ts', true), ...fc(T.tj, 'tj', true), ...fc(T.tc, 'tc', true), ...fc(Wp, 'w', true), ...fc(Yp, 'y', true)] };
  }
  if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope)
    self.onmessage = e => { let gj = null, err = null; try { gj = compute(e.data); } catch (x) { err = String(x && x.stack || x); } self.postMessage({ id: e.data.id, gj, err }); };
  return compute;
}

  // ---------- layers ----------
  // bridges go on top of the layer stack: above the route line and the 3D car, so both are seen passing under them
  const symBefore = () => undefined;
  const BRIDGE_IDS = ['r3d-bridge-steel', 'r3d-bridge-tower', 'r3d-bridge-cable', 'r3d-bridge-earth', 'r3d-bridge-pillar', 'r3d-bridge-band', 'r3d-bridge-violet', 'r3d-bridge-rail', 'r3d-bridge', 'r3d-bridge-side', 'r3d-bridge-white', 'r3d-bridge-yellow', 'route-top'];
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
      const bg = (() => { try { const c = map.getPaintProperty('background', 'background-color'); return typeof c === 'string' ? c : null; } catch { return null; } })() || (N ? '#060a16' : '#f2efe9');
      map.addLayer({ id: 'r3d-mask', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gm'], paint: { 'fill-color': bg, 'fill-antialias': false } }, before);
      map.addLayer({ id: 'r3d-under', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gu'], paint: { 'fill-color': N ? '#101626' : '#c3bdb0', 'fill-antialias': false } }, before);
      map.addLayer({ id: 'r3d-shade', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gw'], paint: { 'fill-color': N ? '#082c52' : '#0d4a61', 'fill-antialias': false } }, before); // a little darker than the water in water.js
      map.addLayer({ id: 'r3d-walk', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gp'], paint: { 'fill-color': N ? '#141c30' : '#e6e3dc', 'fill-antialias': false } }, before);
      ex('r3d-asph', 'a', N ? '#161d2e' : '#45494f', 0, H, true);
      ex('r3d-median', 'm', N ? '#0f1a22' : '#bdbab1', 0, H + 0.1, true);
      ex('r3d-kerb', 'k', N ? '#2a3a66' : '#d9d5cc', 0, H + KERB, false);
      // live traffic tint on the lanes (fed from traffic.js's TomTom flow layer when the person has a key)
      ex('r3d-tslow', 'ts', '#ff8a1f', H + 0.003, H + 0.012, false, 0.82);
      ex('r3d-tjam', 'tj', '#e3261f', H + 0.003, H + 0.012, false, 0.82);
      ex('r3d-tclosed', 'tc', '#7a0010', H + 0.003, H + 0.012, false, 0.82);
      ex('r3d-white', 'w', N ? '#a0dcff' : '#f4f3ee', H + 0.005, H + PAINT, false);
      // bridges: asphalt deck with its own lane lines, a violet side band, light concrete barriers, concrete pillars.
      // They sit above the route line and the car in the stack, so a route or car passing under a bridge goes under
      // it; the route that runs ON a bridge is drawn again on the deck itself (route-deck), at the deck's height
      const bex = (id, kind, color, grad) => map.addLayer({ id, type: 'fill-extrusion', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], kind],
        paint: { 'fill-extrusion-color': color, 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-vertical-gradient': grad } }, symBefore());
      bex('r3d-bridge-earth', 'be', N ? '#14231d' : '#7f9a5c', true);
      bex('r3d-bridge-pillar', 'bc', N ? '#5d6478' : '#c4c3bd', true);
      bex('r3d-bridge-band', 'bf', N ? '#6e7488' : '#cfcec8', true);
      bex('r3d-bridge-violet', 'bv', N ? '#7b62ff' : '#8f86d9', false);
      bex('r3d-bridge', 'bd', N ? '#161d2e' : '#45494f', true); // the same asphalt as the road it joins
      bex('r3d-bridge-side', 'bb', N ? '#8d93a8' : '#dcdbd5', true);
      bex('r3d-bridge-rail', 'br', N ? '#c7cde0' : '#9aa0a8', false);
      // steel, towers and cables in strong contrast so the big bridges read at a glance (day: dark steel against the
      // light map and blue water; night: bright silver against the dark city), kept apart from route blue and traffic red
      bex('r3d-bridge-steel', 'bt', N ? '#dfe8ff' : '#26313f', true);
      bex('r3d-bridge-tower', 'bs', N ? '#ffffff' : '#3a4a5e', true);
      bex('r3d-bridge-cable', 'bk', N ? '#f2f7ff' : '#141b24', false);
      bex('r3d-bridge-white', 'bw', N ? '#a0dcff' : '#f4f3ee', false);
      bex('r3d-bridge-yellow', 'by', N ? '#ff9a2e' : '#f2c230', false);
      if (!map.getSource('route-top')) map.addSource('route-top', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'route-top', type: 'fill-extrusion', source: 'route-top', minzoom: 15, paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-vertical-gradient': false } }, symBefore());
      ex('r3d-yellow', 'y', N ? '#ff9a2e' : '#f2c230', H + 0.005, H + PAINT, false);
    } catch (e) { console.warn(e); return false; }
    return true;
  }
  // only touched when it really changes: setting it again makes the map prepare every road piece again
  const show = (id, v) => { try { const want = v ? 'visible' : 'none'; if (map.getLayer(id) && (map.getLayoutProperty(id, 'visibility') || 'visible') !== want) map.setLayoutProperty(id, 'visibility', want); } catch {} };
  function setVisible(v) {
    if (on !== v) setTimeout(() => routeTop(), 0);
    const was = on; on = v; window.gpsRoadLift = v ? H : 0; if (was !== v) dispatchEvent(new Event('gps-roads3d'));
    for (const id of ['r3d-mask', 'r3d-under', 'r3d-shade', 'r3d-walk', 'r3d-asph', 'r3d-median', 'r3d-kerb', 'r3d-tslow', 'r3d-tjam', 'r3d-tclosed', 'r3d-white', 'r3d-yellow', ...BRIDGE_IDS]) show(id, v && !(styleName() === 'hybrid' && (id === 'r3d-mask' || id === 'r3d-under' || id === 'r3d-shade' || id === 'r3d-walk')));
    // the flat ground roads stay underneath as a fallback far away, but their kerb and curb lines would show as
    // extra lines beside the raised slab, so those step aside while the 3D roads are up
    // the flat band drawn under the route is hidden too: it lay on top of the slab and hid its lane lines and kerbs
    for (const id of map.getLayersOrder()) if (/^drv-(kerb|curb|edge)-|^drv-route-asphalt$/.test(id)) show(id, !v);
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
  /* What kind of bridge each one is (beam, truss, arch, suspension, cable-stayed) is not in the map tiles, only in
     OpenStreetMap's own bridge:structure tag, so it is asked from Overpass once per ~2.5 km square and kept. */
  // Asked once for the whole 3 x 3 block of squares around the map (it used to be nine separate questions, each one
  // waiting its turn on a busy server), as soon as the map is at street level (zoom 12, before the 3D bridges are
  // even drawn), and kept on the phone for 60 days so the next time the bridges are whole at once
  const BS = new Map(); // cell -> [{ t, c: [[lng, lat], ...] }] or 'wait'
  const BT_KEY = 'gpsos.bridgeTypes', BT_AGE = 60 * 864e5;
  try { const j = JSON.parse(localStorage.getItem(BT_KEY) || '{}'), now = Date.now();
    for (const k in j) if (now - j[k].t < BT_AGE) BS.set(k, j[k].l); } catch {}
  const btSave = () => { try { const j = {}, now = Date.now(); let n = 0;
    for (const [k, v] of BS) if (Array.isArray(v) && n++ < 400) j[k] = { t: v.t || now, l: v };
    localStorage.setItem(BT_KEY, JSON.stringify(j)); } catch {} };
  // the big landmark bridges are known in the app itself, so they are whole the very first time, even with no signal
  // (lines from the OpenStreetMap map tiles; kinds as tagged in OpenStreetMap)
  const SEED = [
    { t: 'suspension', c: [[-71.28756, 46.74046], [-71.29315, 46.74979]] }, // Pont Pierre-Laporte (A-73), both decks
    { t: 'suspension', c: [[-71.29331, 46.74974], [-71.28771, 46.74042]] },
    { t: 'truss', c: [[-71.29044, 46.74984], [-71.28612, 46.74265], [-71.28551, 46.74163]] } // Pont de Québec (175), cantilever truss
  ];
  function bridgeTypes(c) {
    const cx = Math.floor(c.lng * 30), cy = Math.floor(c.lat * 40), miss = [];
    const out = SEED.filter(b => b.c.some(([lng, lat]) => Math.abs(lng - c.lng) < 0.1 && Math.abs(lat - c.lat) < 0.07));
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
      const k = x + ':' + y, v = BS.get(k);
      if (v === undefined) miss.push([x, y, k]); else if (Array.isArray(v)) out.push(...v);
    }
    if (miss.length && window.gpsOverpass) {
      for (const m of miss) BS.set(m[2], 'wait');
      const x0 = Math.min(...miss.map(m => m[0])), x1 = Math.max(...miss.map(m => m[0])) + 1, y0 = Math.min(...miss.map(m => m[1])), y1 = Math.max(...miss.map(m => m[1])) + 1;
      const bb = [y0 / 40, x0 / 30, y1 / 40, x1 / 30].map(n => n.toFixed(5)).join(',');
      window.gpsOverpass(`[out:json][timeout:25];way["highway"]["bridge"]["bridge:structure"](${bb});out tags geom;`)
        .then(r => r.json()).then(j => {
          const list = (j.elements || []).filter(e => e.geometry).map(e => ({ t: String(e.tags['bridge:structure']).toLowerCase(), c: e.geometry.map(g => [g.lon, g.lat]) }));
          const now = Date.now();
          for (const [x, y, k] of miss) { // each square keeps the bridges that touch it
            const l = list.filter(b => b.c.some(([lng, lat]) => Math.floor(lng * 30) === x && Math.floor(lat * 40) === y)); l.t = now; BS.set(k, l); }
          btSave(); if (list.length) { origin = null; lastRun = 0; schedule(200); }
        }).catch(() => setTimeout(() => { for (const m of miss) if (BS.get(m[2]) === 'wait') BS.delete(m[2]); }, 15000));
    }
    return out;
  }
  let btAt = 0; // while driving the map "stops" at every picture: once a second is plenty
  map.on('moveend', () => { const now = performance.now(); if (now - btAt < 1000) return; btAt = now; if (map.getZoom() >= 12 && styleName() !== 'satellite') bridgeTypes(map.getCenter()); });
  addEventListener('gps-perf', () => { if (!wanted()) { if (on) setVisible(false); } else if (!on) { origin = null; schedule(200); } });
  function run() {
    timer = 0;
    if (!wanted()) { if (on) setVisible(false); return; }
    if (busy || !map.style || !map.style._loaded || performance.now() - lastRun < 1200) { schedule(600); return; }
    if (!ensureLayers()) return;
    const st = map.getStyle(), src = Object.keys(st.sources).find(k => st.sources[k].type === 'vector' && k !== SRC);
    if (!src) return;
    const c = map.getCenter(), radius = window.gpsPerf?.level > 1 ? 450 : map.getPitch() > 55 ? 650 : 450;
    const feats = [];
    for (const f of map.querySourceFeatures(src, { sourceLayer: 'transportation' })) {
      const p = f.properties || {}; if (!(CLASSES.includes(p.class) || ((p.class === 'rail' || p.class === 'transit') && p.brunnel === 'bridge')) || p.brunnel === 'tunnel') continue;
      const g = f.geometry; const L = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
      if (L) feats.push({ p: { class: p.class, oneway: p.oneway, ramp: p.ramp, brunnel: p.brunnel, layer: p.layer }, L, t: f.tile && f.tile.x >= 0 ? [f.tile.z, f.tile.x, f.tile.y] : null });
    }
    // what lies under the bridges: footpaths and water
    const walks = [], water = [];
    if (feats.some(f => f.p.brunnel === 'bridge')) {
      const kx = 111320 * Math.cos(c.lat * Math.PI / 180), close = l => { let a = 1e9, b = 1e9, x = -1e9, y = -1e9; for (const q of l) { a = Math.min(a, q[0]); x = Math.max(x, q[0]); b = Math.min(b, q[1]); y = Math.max(y, q[1]); }
        return (a - c.lng) * kx < radius && (c.lng - x) * kx < radius && (b - c.lat) * 110540 < radius && (c.lat - y) * 110540 < radius; };
      for (const f of map.querySourceFeatures(src, { sourceLayer: 'transportation', filter: ['==', ['get', 'class'], 'path'] })) {
        if (f.properties.brunnel || !/^(footway|sidewalk|pedestrian|path|steps|crossing)$/.test(f.properties.subclass)) continue;
        const g = f.geometry; for (const l of g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) if (close(l)) walks.push(l); }
      for (const f of map.querySourceFeatures(src, { sourceLayer: 'water' })) { if (f.properties.brunnel === 'tunnel') continue;
        const g = f.geometry; for (const pg of g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) if (close(pg[0])) water.push(pg); }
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
    // the real lanes, crosswalks and stop signs around here
    const lanes = window.gpsLanes ? gpsLanes.near(c.lng, c.lat, radius + 60) : null;
    if (lanes) { const kx = 111320 * Math.cos(c.lat * Math.PI / 180); lanes.x = lanes.x.map(p => [...p, window.gpsStops?.word(p) === 'ARRÊT' ? 1 : 0]); // Québec paints them yellow where there are no lights
      lanes.stops = window.gpsStops ? gpsStops.list().filter(s => s.dir != null && !s.hidden && Math.abs(s.p[0] - c.lng) * kx < radius && Math.abs(s.p[1] - c.lat) * 110540 < radius).map(s => [s.p[0], s.p[1], s.dir]) : []; }
    busy = true; lastRun = performance.now(); origin = c;
    const msg = { id: ++seq, o: [c.lng, c.lat], radius, feats, flow, lanes, walks, water, bs: bridgeTypes(c) }; window.gpsRoads3d && (window.gpsRoads3d.types = msg.bs.length);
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
  // only new map tiles (streets, live traffic) call for a rebuild. The app's own small layers (position, route,
  // weather) refresh every second, and rebuilding all the roads for each of them never let the phone rest.
  map.on('sourcedata', e => { if (e.sourceId !== SRC && e.isSourceLoaded && e.tile && map.getSource(e.sourceId)?.type === 'vector' && wanted()) schedule(700); });
  addEventListener('gps-lanes', () => { origin = null; schedule(200); });
  map.on('style.load', () => { origin = null; on = false; busy = false; pending = null; lastRun = 0; window.gpsRoadLift = 0; schedule(400); });
  // the driving camera changes zoom a little all the time with the speed: only crossing street level (15) needs a rebuild
  map.on('zoomend', () => { if (wanted() !== !!on || (wanted() && !origin)) schedule(200); });
  let topSrc = null, topFull = false, topKey = '', cuts = [], cutLane = null, cutKey = '', waitKey = '', cutNo = 0, topLane = null; // nothing on a bridge and nothing drawn: leave the map alone
  /* Which bridges does the route run over? The ones it follows along (nearly) their whole span, in the same direction. One
     that only crosses above the route is touched for a few metres, so it never counts. */
  let rbKey = null, rbSet = new Set();
  function routeBridges(c, me) {
    if (rbKey && rbKey[0] === DECKS && rbKey[1] === c && Math.hypot(rbKey[2] - me.lng, rbKey[3] - me.lat) < 0.001) return rbSet; // about 100 m
    const G = 40, kx = Math.cos(me.lat * Math.PI / 180) * 111320, ky = 110540, grid = new Map(), all = new Map(), hit = new Map(), ends = new Set(); // ends: bridges the route starts or arrives on (a new route worked out halfway over)
    DECKS.forEach((d, n) => { if (!d[9]) return; all.set(d[8], (all.get(d[8]) || 0) + 1); const x = (d[0] - me.lng) * kx, y = (d[1] - me.lat) * ky, k = Math.floor(x / G) + ':' + Math.floor(y / G); (grid.get(k) || grid.set(k, []).get(k)).push([n, x, y, d]); });
    for (let i = 0; i + 1 < c.length; i++) {
      const ax = (c[i][0] - me.lng) * kx, ay = (c[i][1] - me.lat) * ky, bx = (c[i + 1][0] - me.lng) * kx, by = (c[i + 1][1] - me.lat) * ky;
      if ((ax > 1600 && bx > 1600) || (ax < -1600 && bx < -1600) || (ay > 1600 && by > 1600) || (ay < -1600 && by < -1600)) continue;
      const len = Math.hypot(bx - ax, by - ay); if (len < 0.05) continue; const ux = (bx - ax) / len, uy = (by - ay) / len, n = Math.ceil(len);
      for (let j = 0; j < n; j++) { const x = ax + (bx - ax) * (j + 0.5) / n, y = ay + (by - ay) * (j + 0.5) / n, gx = Math.floor(x / G), gy = Math.floor(y / G);
        for (let p = gx - 1; p <= gx + 1; p++) for (let q = gy - 1; q <= gy + 1; q++) for (const [no, dx, dy, d] of grid.get(p + ':' + q) || []) {
          const f = (x - dx) * d[2] + (y - dy) * d[3], r = (x - dx) * d[3] - (y - dy) * d[2];
          if (Math.abs(f) <= d[4] + 0.6 && Math.abs(r) <= d[5] && Math.abs(ux * d[2] + uy * d[3]) > 0.94) (hit.get(d[8]) || hit.set(d[8], new Set()).get(d[8])).add(no), (i + j === 0 || (i === c.length - 2 && j === n - 1)) && ends.add(d[8]); } }
    }
    rbSet = new Set([...hit].filter(([b, s]) => ends.has(b) || s.size >= all.get(b) * 0.7).map(e => e[0])); rbKey = [DECKS, c, me.lng, me.lat];
    return rbSet;
  }
  const LIFT = H + 0.07; // height of the route line on flat road: just above the asphalt and the lowest end of the ramps
  /* Half widths (metres) and colours of the route line as it is drawn on the ground at this zoom. */
  function ribbonLook(lat) {
    const z = map.getZoom(), px = 512 * 2 ** z / (40075016.7 * Math.cos(lat * Math.PI / 180));
    const half = (id, d) => { try { const e = map.getPaintProperty(id, 'line-width'), s = e.slice(3); let i = 0; while (i + 4 < s.length && z > s[i + 2]) i += 2;
      const t = (2 ** (Math.max(s[i], Math.min(z, s[i + 2])) - s[i]) - 1) / (2 ** (s[i + 2] - s[i]) - 1), w = (s[i + 1] + (s[i + 3] - s[i + 1]) * t) / px / 2; return w > 0 ? Math.round(w * 20) / 20 : d; } catch { return d; } };
    const col = (id, d) => { try { const c = map.getPaintProperty(id, 'line-color'); return typeof c === 'string' ? c : d; } catch { return d; } };
    const cLine = col('route-line', '#ff8a1f'), cEdge = col('route-casing', '#7a2c00'), line = half('route-line', 1.1), edge = Math.max(line + 0.1, half('route-casing', 1.4)), dash = Math.min(line - 0.1, half('route-flow', 0.3));
    const mix = '#' + [1, 3, 5].map(i => Math.round(255 * 0.85 + parseInt(cLine.slice(i, i + 2), 16) * 0.15).toString(16).padStart(2, '0')).join('');
    return { line, edge, dash, cLine, cEdge, cDash: /^#[0-9a-f]{6}$/i.test(cLine) ? mix : '#ffffff', key: [line, edge, dash, cLine, cEdge].join() + '|' };
  }
  /* The route line lies at height 0, the 3D road is a slab: seen from the side the line sat a little too low, and jumped where a
     ramp starts. Moving it up the screen by the height of the slab puts it on the road. Only set when it is off by some cm. */
  let lifted = 0;
  function liftRoute() {
    const flat = !on || !!map.getTerrain?.(), z = map.getZoom(), c = map.getCenter(), px = 512 * 2 ** z / (40075016.7 * Math.cos(c.lat * Math.PI / 180));
    const want = flat ? 0 : LIFT * Math.tan(Math.min(80, map.getPitch()) * Math.PI / 180) * px, have = map.getLayer('route-line') && map.getPaintProperty('route-line', 'line-translate') ? lifted : 0;
    if (Math.abs(want - have) < Math.max(0.5, 0.04 * px) && (want || !have)) return;
    lifted = want; for (const id of ['route-glow', 'route-casing', 'route-line', 'route-flow']) if (map.getLayer(id)) { map.setPaintProperty(id, 'line-translate-anchor', 'viewport'); map.setPaintProperty(id, 'line-translate', [0, -want]); }
  }
  // the stretches of the route that run on a bridge, redrawn above the bridge deck (once a second while a route is up)
  const routeTop = () => {
    const src = map.getSource('route-top'), R = window.gpsS && window.gpsS.route; if (!src) return; if (R) liftRoute();
    // keep the bridges (and the route on them) above the 3D car, which can be re-added after a style change
    try { const ids = map.getLayersOrder(), car = ids.findIndex(id => /car/i.test(id) && map.getLayer(id).type === 'custom');
      if (car > ids.indexOf('r3d-bridge')) for (const id of BRIDGE_IDS) if (map.getLayer(id)) map.moveLayer(id); } catch {}
    const feats = [], runs = []; let run = null; // runs: where the route is up on a bridge, as places along the lane line (point number + part of the way to the next)
    let look = '';
    if (on && R && R.lane && DECKS.length) {
      const c = R.lane, me = map.getCenter(), i0 = Math.max(0, (window.gpsS.routeIdx || 0) - 2);
      MINE = routeBridges(c, me); mineOf = DECKS;
      const deck = (x, y, brg) => MINE.size ? window.gpsDeckAt(x, y, brg, MINE) : 0, T = ribbonLook(me.lat), kx = Math.cos(me.lat * Math.PI / 180) * 111320, ky = 110540;
      look = T.key;
      // 1. the route near the middle of the map, wherever that is (the map may have been moved far ahead of the car), cut into
      // short slices with the height of the deck under each. Neighbours share their cut line, also in curves
      const sl = []; let walked = 0;
      const dirOf = i => { let q = i, w = i + 1; while (q > 0 && Math.hypot((c[i][0] - c[q][0]) * kx, (c[i][1] - c[q][1]) * ky) < 0.3) q--; while (w < c.length - 1 && Math.hypot((c[w][0] - c[i][0]) * kx, (c[w][1] - c[i][1]) * ky) < 0.3) w++;
        w = Math.min(w, c.length - 1); const u = (p, s) => { const x = (s[0] - p[0]) * kx, y = (s[1] - p[1]) * ky, l = Math.hypot(x, y); return l > 0.01 ? [x / l, y / l] : [0, 0]; }, a = u(c[q], c[i]), b = u(c[i], c[w]), x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
      for (let i = i0; i < c.length - 1; i++) {
        const a = c[i], b = c[i + 1], X = (a[0] - me.lng) * kx, Y = (a[1] - me.lat) * ky, X2 = (b[0] - me.lng) * kx, Y2 = (b[1] - me.lat) * ky, len = Math.hypot(X2 - X, Y2 - Y), s0 = walked; walked += len;
        if ((X > 900 && X2 > 900) || (X < -900 && X2 < -900) || (Y > 900 && Y2 > 900) || (Y < -900 && Y2 < -900)) continue;
        if (len < 0.05) continue;
        const ux = (X2 - X) / len, uy = (Y2 - Y) / len, brg = Math.atan2(ux, uy) * 180 / Math.PI, n = Math.ceil(len / 0.6), ua = dirOf(i), ub = dirOf(i + 1);
        for (let j = 0; j < n; j++) {
          const f0 = j / n, f1 = (j + 1) / n, fm = (f0 + f1) / 2, mx = X + (X2 - X) * fm, my = Y + (Y2 - Y) * fm; if (Math.abs(mx) > 900 || Math.abs(my) > 900) continue;
          const lng = me.lng + mx / kx, lat = me.lat + my / ky, h = deck(lng, lat, brg), [rh, side] = h > 0.002 ? [0, 1] : rampAt(lng, lat);
          sl.push({ i, X, Y, ux, uy, len, ua, ub, f0, f1, h, rh, side, up: 0, s: s0 + len * f0, e: s0 + len * f1 });
        }
      }
      const next = k => k >= 0 && k + 1 < sl.length && Math.abs(sl[k + 1].s - sl[k].e) < 0.2; // slice k + 1 follows on slice k
      // a stretch on somebody else's ramp counts when it reaches the middle of that ramp, not when a road beside it only touches its edge
      for (let k = 0; k < sl.length; k++) { if (sl[k].rh <= 0.002) continue; let e = k, m = 1; for (;;) { m = Math.min(m, sl[e].side); if (next(e) && sl[e + 1].rh > 0.002) e++; else break; }
        if (m < 0.6) for (let q = k; q <= e; q++) sl[q].h = sl[q].rh; k = e; }
      // off the side of a ramp the line comes down in a short slope, never a step
      for (let k = 1; k < sl.length; k++) if (next(k - 1)) sl[k].h = Math.max(sl[k].h, sl[k - 1].h - 0.2 * (sl[k].s - sl[k - 1].s));
      for (let k = sl.length - 2; k >= 0; k--) if (next(k)) sl[k].h = Math.max(sl[k].h, sl[k + 1].h - 0.2 * (sl[k + 1].s - sl[k].s));
      for (let k = 0; k < sl.length; k++) { const o = sl[k]; o.up = o.h > 0.002 ? (next(k) ? sl[k + 1].h : o.h) - (next(k - 1) ? sl[k - 1].h : o.h) : 0;
        if (o.h > 0.3) { if (run && next(k - 1) && sl[k - 1].h > 0.3) run[1] = o.i + o.f1; else runs.push(run = [o.i + o.f0, o.i + o.f1]); } }
      // 2. the ribbon: the same dark edge, colour, width and white dashes as the line on the ground. It starts 3 m before the ramp,
      // exactly at the height the ground line is shown at (lift), and rises to 0.2 m above the deck, so the two join without a step
      const near = (k, d) => { for (let q = k; q >= 0 && q < sl.length && Math.abs(sl[q].s - sl[k].s) < 3; q += d) if (sl[q].h > 0.002) return true; return false; };
      const P = (o, f, r) => { const w = Math.max(0, Math.min(1, f)), nx = o.ua[0] + (o.ub[0] - o.ua[0]) * w, ny = o.ua[1] + (o.ub[1] - o.ua[1]) * w, l = Math.hypot(nx, ny) || 1; return [me.lng + (o.X + o.ux * o.len * f + ny / l * r) / kx, me.lat + (o.Y + o.uy * o.len * f - nx / l * r) / ky]; };
      const strip = (o, f0, f1, r0, r1, z, col) => { const q = [P(o, f0, r0), P(o, f1, r0), P(o, f1, r1), P(o, f0, r1)]; q.push(q[0]); feats.push({ type: 'Feature', properties: { b: z, h: z, c: col }, geometry: { type: 'Polygon', coordinates: [q] } }); };
      const dashed = s => (s % 4.4) < 2.4;
      for (let k = 0; k < sl.length; k++) {
        const o = sl[k]; if (!(o.h > 0.002 || near(k, 1) || near(k, -1))) continue;
        // like the asphalt of the ramps: a sheet without walls that runs on under the next, higher piece, so no stripes show
        const z = +(LIFT + Math.max(0, o.h - 0.03) + 0.13 * Math.min(1, o.h / 0.5)).toFixed(3), e0 = (o.up < -0.001 ? 0.6 : 0.03) / o.len, e1 = (o.up > 0.001 ? 0.6 : 0.03) / o.len;
        let last = k; const d = dashed((o.s + o.e) / 2); // on the level a piece runs on until the road bends or a dash ends
        while (Math.abs(o.up) < 0.001 && last + 1 < sl.length) { const q = sl[last + 1]; if (q.X !== o.X || q.Y !== o.Y || q.s - sl[last].e > 0.01 || Math.abs(q.up) >= 0.001 || Math.abs(q.h - o.h) > 0.002 || q.h <= 0.002 || dashed((q.s + q.e) / 2) !== d) break; last++; }
        const f0 = o.f0 - e0, f1 = sl[last].f1 + e1, { edge, line, dash } = T;
        strip(o, f0, f1, -edge, -line, z, T.cEdge); strip(o, f0, f1, line, edge, z, T.cEdge);
        if (d) { strip(o, f0, f1, -line, -dash, z, T.cLine); strip(o, f0, f1, -dash, dash, z, T.cDash); strip(o, f0, f1, dash, line, z, T.cLine); }
        else strip(o, f0, f1, -line, line, z, T.cLine);
        k = last;
      }
    }
    const at = f => f ? f.geometry.coordinates[0][0].join() + ',' + f.properties.b : '', key = look + feats.length + '|' + at(feats[0]) + '|' + at(feats[feats.length >> 1]) + '|' + at(feats[feats.length - 1]);
    if (src !== topSrc || (feats.length || topFull) && (key !== topKey || topLane !== R?.lane)) src.setData({ type: 'FeatureCollection', features: feats });
    topSrc = src; topFull = feats.length > 0; topKey = key; topLane = R?.lane;
    // the line on the ground stops where the one on the bridge takes over, or the route would show twice: on the deck and under it
    const ck = runs.map(r => r.map(v => v.toFixed(2)).join()).join(';');
    // ... but only once the line on the bridge is really on the screen, so on a slow phone it is never missing on both
    const lane = R?.lane, t0 = Date.now(); let my = 0; const swap = () => {
      if (my !== cutNo) return; let wait = false; try { wait = runs.length > 0 && !map.isSourceLoaded('route-top') && Date.now() - t0 < 6000; } catch {}
      if (wait) return void setTimeout(swap, 120);
      const same = ck === cutKey; waitKey = ''; cuts = runs; cutKey = ck; cutLane = lane; if (!same) window.gpsRouteRedraw?.();
    };
    if (ck === cutKey) { cutNo++; waitKey = ''; cuts = runs; cutLane = lane; } else if (ck !== waitKey) { waitKey = ck; my = ++cutNo; swap(); }
  };
  setInterval(routeTop, 1000);
  /* The route line on the ground, without its stretches on 3D bridges. `ix`: the place of every point along the lane line. */
  window.gpsRouteCut = (c, ix) => {
    // the same number of points = the same route (its line is moved a little whenever the lanes ahead are known better)
    const l = window.gpsS?.route?.lane, n = l && l.length; if (!cuts.length || !l || !cutLane || n !== cutLane.length || c.length < 2 || (ix ? ix[ix.length - 1] !== n - 1 : c.length !== n)) return null;
    const pt = v => { const i = Math.min(l.length - 2, Math.floor(v)), f = v - i; return [l[i][0] + (l[i + 1][0] - l[i][0]) * f, l[i][1] + (l[i + 1][1] - l[i][1]) * f]; };
    const out = [], end = ix ? ix[ix.length - 1] : l.length - 1; let from = ix ? ix[0] : 0, k = 0, open = true;
    for (const [s, e] of [...cuts, [end, end]]) {
      const last = s === end && e === end; if (e <= from && !last) continue;
      if (s > from) { const part = open && k === 0 ? [] : [pt(from)]; while (k < c.length && (ix ? ix[k] : k) < s) { if (!part.length || (ix ? ix[k] : k) > from) part.push(c[k]); k++; } part.push(last ? c[c.length - 1] : pt(s)); if (part.length > 1) out.push(part); }
      open = false; from = Math.max(from, e); while (k < c.length && (ix ? ix[k] : k) <= from) k++;
    }
    return out;
  };
  // while your car passes under a bridge the bridge turns partly see-through, so the car stays in view
  const seeThrough = v => { for (const id of BRIDGE_IDS) if (map.getLayer(id)) try { map.setPaintProperty(id, 'fill-extrusion-opacity', v ? 0.8 : 1); } catch {} };
  window.gpsRoads3d = { seeThrough, rebuild: () => { origin = null; lastRun = 0; schedule(0); }, engine: ENGINE, get on() { return on; } };
  schedule(500);
})();
