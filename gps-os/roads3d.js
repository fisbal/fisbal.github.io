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
  let under = []; // where the route passes below one of its own bridges: [lng, lat, metres]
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
  /* How many metres of deck are there to the right of this place, for a road running toward hdg? null: not on a deck. `span`: the
     road is on a bridge here; if not, only the slopes count, since a bridge over our head says nothing about our road. */
  window.gpsDeckRoom = (lng, lat, hdg, span) => {
    if (!on || !DECKS.length) return null;
    const k = Math.cos(lat * Math.PI / 180) * 111320, hx = Math.sin(hdg * Math.PI / 180), hy = Math.cos(hdg * Math.PI / 180), near = around(lng, lat); let room = null;
    for (let go = 0; go < 4; go++) { const had = room; for (const d of near) { if (d[9] && !span) continue; const cos = hx * d[2] + hy * d[3]; if (Math.abs(cos) < 0.9) continue;
        const x = (lng - d[0]) * k + hy * (had || 0), y = (lat - d[1]) * 110540 - hx * (had || 0); if (Math.abs(x * d[2] + y * d[3]) > d[4] + 0.5) continue;
        const r = (x * d[3] - y * d[2]) * Math.sign(cos); if (Math.abs(r) <= d[5] + 0.05) room = Math.max(room || 0, (had || 0) + d[5] - r); }
      if (room === had || room - (had || 0) < 0.1) break; } // the deck beside it (a ramp that joins) carries on from there
    return room;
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
    let h = own(lng, lat, hdg); if (h < 0.05 && mineOf === DECKS && MINE.size && !under.some(u => Math.hypot((lng - u[0]) * Math.cos(lat * Math.PI / 180) * 111320, (lat - u[1]) * 110540) < u[2])) h = window.gpsDeckAt(lng, lat, hdg, MINE); // the route is known to run over this one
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
  const wanted = () => map.getZoom() >= 15 && styleName() !== 'satellite' && !(window.gpsPerf?.level > 3); // only the plain picture keeps the flat roads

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
    const segs = new Map(), brs = new Map(), rbs = new Map(), rgs = new Map(); // dedupe
    const lim = radius * radius;
    for (const f of feats) {
      const p = f.p; const isRail = p.class === 'rail' || p.class === 'transit';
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
          const into = isRail ? (p.brunnel === 'bridge' ? rbs : rgs) : p.brunnel === 'bridge' ? brs : segs;
          if (!into.has(k)) into.set(k, { a: A, b: B, ka, kb, cls: p.class, sub: p.subclass, one: p.oneway === 1, ramp, sig, layer: Math.max(1, +p.layer || 1) });
        }
      });
    }
    const out = [...segs.values()]; out.br = dropDup([...brs.values()]); out.rb = dropDup([...rbs.values()]); out.rg = [...rgs.values()]; return out;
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

  /* A bridge over a river or a creek with no road, street or track below it is as high as the road that leads to it: the
     water lies lower, the road does not climb (checked with the 1 m laser height survey of Canada, NRCan HRDEM). The map
     is flat, so such a bridge used to be lifted 6 m into a hump. It is taken out of the raised bridges (col.br) and
     goes on as ordinary road; flatRails() gives it its walkways and barriers. A bridge that touches a raised one, or runs beside
     one, stays raised with it. Judged on the whole bridge, also the part outside the drawn area, or it would jump as the map moves. */
  const FLAT_MAX = 120; // metres; longer ones are the big river bridges and viaducts, which really do stand high and stay raised
  function lowBridges(col, feats, radius) {
    if (!col.br.length) return [];
    const all = collect(feats.filter(f => f.p.brunnel === 'bridge' && W[f.p.class]), radius + 700).br, id = new Map(), up = all.map((_, i) => i);
    const root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, join = (i, j) => { up[root(i)] = root(j); };
    const mid = s => [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2], len = s => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    all.forEach((s, i) => { s.bb = bbox([s.a, s.b]); for (const k of [s.ka, s.kb]) { if (id.has(k)) join(i, id.get(k)); else id.set(k, i); } });
    // the two halves at a tile edge can end a metre apart
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (root(i) !== root(j) && near(all[i].bb, all[j].bb, 1.6) && [all[i].a, all[i].b].some(p => [all[j].a, all[j].b].some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.6))) join(i, j);
    const G = new Map(); all.forEach((s, i) => { const r = root(i), g = G.get(r) || G.set(r, { s: [], high: false, bb: [1e9, 1e9, -1e9, -1e9] }).get(r); g.s.push(s); s.g = g;
      g.bb = [Math.min(g.bb[0], s.bb[0]), Math.min(g.bb[1], s.bb[1]), Math.max(g.bb[2], s.bb[2]), Math.max(g.bb[3], s.bb[3])]; if (s.layer > 1) g.high = true; });
    for (const g of G.values()) { if (Math.hypot(g.bb[2] - g.bb[0], g.bb[3] - g.bb[1]) > FLAT_MAX) g.high = true;
      const n = new Map(); for (const s of g.s) for (const [k, p] of [[s.ka, s.a], [s.kb, s.b]]) n.set(k, n.has(k) ? null : p); g.ends = [...n.values()].filter(Boolean); }
    const open = () => [...G.values()].filter(g => !g.high);
    // anything that passes below: roads, railways, lower bridges
    let list = open(); if (list.length) for (const f of feats) { const p = f.p; if (p.brunnel === 'tunnel') continue; const bridge = p.brunnel === 'bridge';
      if (bridge) continue; // bridges that cross each other never have the same layer: the upper one is raised already
      for (const l of f.L) { let q = null; for (const c of l) { const m = toM(c[0], c[1]), o = q; q = m; if (!o) continue;
        const x0 = Math.min(o[0], m[0]), x1 = Math.max(o[0], m[0]), y0 = Math.min(o[1], m[1]), y1 = Math.max(o[1], m[1]);
        for (const g of list) { if (g.high || x1 < g.bb[0] || x0 > g.bb[2] || y1 < g.bb[1] || y0 > g.bb[3]) continue;
          for (const s of g.s) { const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], ex = m[0] - o[0], ey = m[1] - o[1], den = dx * ey - dy * ex; if (Math.abs(den) < 1e-6) continue;
            const t = ((o[0] - s.a[0]) * ey - (o[1] - s.a[1]) * ex) / den, v = ((o[0] - s.a[0]) * dy - (o[1] - s.a[1]) * dx) / den; if (t < 0 || t > 1 || v < 0 || v > 1) continue;
            const x = [s.a[0] + dx * t, s.a[1] + dy * t]; if (g.ends.some(e => Math.hypot(e[0] - x[0], e[1] - x[1]) < 2.5)) continue; // the street it starts from
            g.high = true; break; } } } } }
    // the other direction of the same road, or a street right beside it: both at one height
    for (let again = true; again;) { again = false; for (const g of open()) for (const h of G.values()) { if (!h.high || !near(g.bb, h.bb, 25)) continue;
      if (g.s.some(s => h.s.some(t => { const c = Math.abs((s.b[0] - s.a[0]) * (t.b[0] - t.a[0]) + (s.b[1] - s.a[1]) * (t.b[1] - t.a[1])) / (len(s) * len(t) || 1); if (c < 0.9) return false; return proj(mid(s), t.a, t.b).d < 25 || proj(mid(t), s.a, s.b).d < 25; }))) { g.high = again = true; break; } } }
    const flat = [], rest = [];
    for (const s of col.br) { const m = mid(s); let g = null, bd = 1.5; for (const t of all) { if (t.cls !== s.cls || t.layer !== s.layer || !near(t.bb, [m[0], m[1], m[0], m[1]], 2)) continue; const d = proj(m, t.a, t.b).d; if (d < bd) { bd = d; g = t.g; } } (g && !g.high ? flat : rest).push(s); }
    col.br = rest; return flat;
  }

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
  function profile(s, X) { // X: does another street come across there
    s.runs = null; if (!LG || !LD || s.rank >= 5) return; const D = LD[s.cls + !!s.one + !!s.ramp]; if (!D) return;
    const l = s.s, n = l.length, sp = new Array(n); s.known = new Uint8Array(n);
    for (let i = 0; i < n; i += 4) { const a = l[Math.max(0, i - 3)], b = l[Math.min(n - 1, i + 3)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = laneAt(l[i], [(b[0] - a[0]) / L, (b[1] - a[1]) / L], s.cls, s.one, s.ramp);
      for (let j = i; j < Math.min(n, i + 4); j++) { sp[j] = w || D; s.known[j] = w ? 1 : 0; } }
    let runs = []; for (let i = 0; i < n; i++) { const r = runs[runs.length - 1]; if (r && same(r.sp, sp[i])) r.i1 = i; else runs.push({ i0: i, i1: i, sp: sp[i] }); }
    // a stretch of a few metres (inside a junction, or a gap in the data) takes the lanes of its longer neighbour
    for (;;) { let k = -1; runs.forEach((r, i) => { if (runs.length > 1 && r.i1 - r.i0 < 10 && (k < 0 || r.i1 - r.i0 < runs[k].i1 - runs[k].i0)) k = i; }); if (k < 0) break;
      const a = runs[k - 1], b = runs[k + 1], t = !b || (a && a.i1 - a.i0 >= b.i1 - b.i0) ? a : b; t.i0 = Math.min(t.i0, runs[k].i0); t.i1 = Math.max(t.i1, runs[k].i1); runs.splice(k, 1);
      runs = runs.reduce((o, r) => { const q = o[o.length - 1]; if (q && same(q.sp, r.sp)) q.i1 = r.i1; else o.push(r); return o; }, []); }
    const hw = new Float64Array(n), mid = new Float64Array(n), m2 = new Float64Array(n);
    for (const r of runs) { const q = r.sp; for (let i = r.i0; i <= r.i1; i++) { hw[i] = q.unknown ? s.hw : q.W / 2 + EDGE; mid[i] = q.odd || q.single || q.one ? 0 : q.W / 2 - q.b * q.lw; m2[i] = mid[i] - (q.one ? 0 : q.m * q.lw); } }
    // a road does not jump from one width to the next: about 20 m of taper
    const soft = a => { if (runs.length < 2) return a; const o = new Float64Array(n), c = [0]; for (let i = 0; i < n; i++) c.push(c[i] + a[i]); for (let i = 0; i < n; i++) { const r = Math.min(10, i, n - 1 - i); o[i] = (c[i + r + 1] - c[i - r]) / (2 * r + 1); } return o; };
    /* ... and where a turn lane opens or ends, the middle line, the lane lines and the edges move over slowly, as paint does on a real
       street: on the stretch with fewer lanes, over 25 to 70 m. In a junction, where nothing is painted, the short taper stays */
    const sl = [], jx = [];
    for (let k = 0; k + 1 < runs.length; k++) { const p = runs[k].i1, c = l[p], w0 = hw[p], w1 = hw[p + 1], dw = Math.abs(w0 - w1) < 0.3; if (dw && Math.abs(mid[p + 1] - mid[p]) < 0.5 && Math.abs(m2[p + 1] - m2[p]) < 0.5) continue; const u = [l[Math.min(n - 1, p + 3)][0] - l[Math.max(0, p - 3)][0], l[Math.min(n - 1, p + 3)][1] - l[Math.max(0, p - 3)][1]], uL = Math.hypot(...u) || 1; const t = X(s, c, [u[0] / uL, u[1] / uL]); if (t) { jx.push(p); (s.cut ||= []).push([c[0], c[1], t.hw + 1.5]); continue; }
      const left = dw ? runs[k].i1 - runs[k].i0 > runs[k + 1].i1 - runs[k + 1].i0 : w0 < w1, r = runs[left ? k : k + 1], L = r.i1 - r.i0, both = r.i0 > 0 && r.i1 < n - 1, jump = Math.max(Math.abs(mid[p + 1] - mid[p]), Math.abs(m2[p + 1] - m2[p]), Math.abs(hw[p + 1] - hw[p]) / 1.5), T = Math.round(Math.min(L * (both ? 0.5 : 0.9), Math.max(25, Math.min(70, jump * 30)))); if (T > 8) sl.push([left ? p : p + 1, left ? -1 : 1, T, left ? p + 1 : p]); }
    const ramp = a => { if (!sl.length) return a; const o = Float64Array.from(a); for (const [p, d, T, q] of sl) for (let j = 0; j <= T; j++) { const i = p + d * j; if (i < 0 || i >= n) break; const t = 1 - (j + 1) / (T + 1); o[i] += (a[q] - a[p]) * t * t * (3 - 2 * t); } return o; };
    s.ramp4 = ramp;
    const H2 = soft(ramp(hw)); const line = a => { const r = ramp(a), o = soft(r); for (const p of jx) for (let i = Math.max(4, p - 11); i <= Math.min(n - 5, p + 12); i++) { let v = 0; for (let j = i - 3; j <= i + 3; j++) v += r[j]; o[i] = v / 7; } return o; }; s.mid = line(mid); s.mid2 = line(m2); s.runs = runs; s.grow = H2.map((v, i) => v - hw[i]);
    s.hw = Math.min(...H2); s.w = s.hw * 2; s.ex = Array.from(H2, v => v - s.hw);
  }
  /* Real asphalt (kerbs.js): the street moves to where it really lies and gets its real width, metre by metre. Lanes that would
     not fit become a little narrower, as they are on the ground. On a bridge and beside it nothing changes. */
  function real(S, kerbs, bridges, slopes) {
    if (!kerbs || !kerbs.length) return; const G = 20, grid = new Map(), SG = new Map(); for (const p of slopes) { const k = Math.floor(p[0] / G) + ':' + Math.floor(p[1] / G); (SG.get(k) || SG.set(k, []).get(k)).push(p); }
    for (const w of kerbs) { const m = w.c.map(q => toM(q[0], q[1])); for (let i = 0; i + 1 < m.length; i++) { const a = m[i], b = m[i + 1], g = [a, b, w.l[i], w.l[i + 1], w.r[i], w.r[i + 1], w.m[i], w.m[i + 1], w.w[i], w.w[i + 1], w.k[i], w.k[i + 1]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / G) + 1; let last = '';
      for (let j = 0; j <= n; j++) { const k = Math.floor((a[0] + (b[0] - a[0]) * j / n) / G) + ':' + Math.floor((a[1] + (b[1] - a[1]) * j / n) / G); if (k !== last) (grid.get(k) || grid.set(k, []).get(k)).push(g); last = k; } } }
    for (const s of S) { if (s.rank >= 5) continue; const l = s.s, n = l.length; if (n < 8) continue;
      const m = new Float64Array(n), h = new Float64Array(n), ok = new Uint8Array(n), pm = new Float64Array(n), pw = new Float64Array(n), kd = new Uint8Array(n), pk = new Float64Array(n); let seen = 0; // pm, pw: the painted middle line (one-way: the middle of the lanes) against the middle of the asphalt, and lane width; pk: how sure it is, 0 to 1; kd: kind of middle line
      let turned = 0; // where the two directions of a street come together both lie at the same place: each keeps to the kerbs measured in its own direction
      for (const pass of s.one ? [0, 1] : [1]) for (let i = 0; i < n; i += pass ? 2 : 6) { const p = l[i], a = l[Math.max(0, i - 2)], b = l[Math.min(n - 1, i + 2)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G); let bd = 3, o = null, t = 0, back = false;
        for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const g of grid.get(x + ':' + y) || []) { if (s.rank < 4 && s.one === g[10] > 0) continue; /* where a street splits into its two directions, each piece takes its own */ const dx = g[1][0] - g[0][0], dy = g[1][1] - g[0][1], cos = (dx * u[0] + dy * u[1]) / (Math.hypot(dx, dy) || 1); if (Math.abs(cos) < 0.9 || pass && turned * cos < 0) continue; const pr = proj(p, g[0], g[1]); if (pr.d >= bd) continue; bd = pr.d; o = g; t = Math.max(0, Math.min(1, pr.t)); back = cos < 0; }
        if (!pass) { if (o && bd < 1.5) turned += back ? -1 : 1; continue; }
        if (!o) continue; let A = o[2] + (o[3] - o[2]) * t, B = o[4] + (o[5] - o[4]) * t; if (back) [A, B] = [B, A]; const e = (o[0][1] + (o[1][1] - o[0][1]) * t - p[1]) * u[0] - (o[0][0] + (o[1][0] - o[0][0]) * t - p[0]) * u[1]; A += e; B -= e; /* the map tile draws the street a little beside the line that was measured from */ const two = o[8] > 2 && o[9] > 2, lw = two ? o[8] + (o[9] - o[8]) * t : o[t < 0.5 ? 8 : 9], mm = (o[8] >= 2 && o[9] >= 2 ? o[6] + (o[7] - o[6]) * t : o[t < 0.5 ? 6 : 7]) * (back ? -1 : 1) + e; for (let j = i; j < Math.min(n, i + 2); j++) { m[j] = (A - B) / 2; h[j] = (A + B) / 2; ok[j] = 1; pw[j] = lw; kd[j] = o[t < 0.5 ? 10 : 11]; pm[j] = lw >= 2 ? mm - (A - B) / 2 : 0; pk[j] = lw >= 2 ? 1 : 0; } seen++; }
      if (seen * 2 < Math.min(20, n * 0.3)) continue;
      if (n > 40 && (s.ramp || !s.one || s.rank > 3)) for (const e of [0, 1]) { const at = j => e ? n - 1 - j : j, r = at(14); if (ok[r]) for (let j = 0; j < 14; j++) { const i = at(j); if (ok[i] && Math.abs(m[i] - m[r]) + Math.abs(h[i] - h[r]) > 1.5) { m[i] = m[r]; h[i] = h[r]; pm[i] = pm[r]; pw[i] = pw[r]; pk[i] = pk[r]; } } } // in the first metres of an exit the kerbs of the road it leaves lie nearer than its own. Not where a street splits into its two directions: there the map's lines swing out and the kerbs run straight on
      // one line, double or dashed, as seen from above: a gap takes the kind of the nearest place, and nothing changes for less than 25 m
      { for (let i = 1; i < n; i++) kd[i] ||= kd[i - 1]; for (let i = n - 2; i >= 0; i--) kd[i] ||= kd[i + 1]; for (let i = 0; i < n;) { let j = i; while (j < n && kd[j] === kd[i]) j++; if (i && j < n && j - i < 25) kd.fill(kd[i - 1], i, j); i = j; } if (kd[0]) s.kind = kd; }
      const base = i => hwAt(s, i), W = Float64Array.from(m, (_, i) => base(i)); // where nothing was measured: as before, reached little by little
      for (let i = 0; i < n;) { if (ok[i]) { i++; continue; } let j = i; while (j < n && !ok[j]) j++; const a = i - 1, b = j; // a gap from a to b
        for (let q = i; q < j; q++) { const da = a >= 0 ? q - a : 1e9, db = b < n ? b - q : 1e9, gap = b - a;
          if (a >= 0 && b < n && (gap < 80 || gap < 300 && W[q] < Math.min(h[a], h[b]))) { const t = da / gap; m[q] = m[a] + (m[b] - m[a]) * t; h[q] = h[a] + (h[b] - h[a]) * t; pm[q] = pm[a] + (pm[b] - pm[a]) * t; pk[q] = pk[a] + (pk[b] - pk[a]) * t; }
          else { const e = da < db ? a : b, d = Math.min(da, db), t = gap < 80 || d > 1e8 ? 0 : Math.max(0, Math.min(1, W[q] < h[e] ? (d - 100) / 60 : d / 40)); // a street stays as wide as it was seen for a while: it does not shrink to the usual width and grow again
            const f = Math.min(1, d / 160), u = d > 1e8 ? 0 : 1 - f * f * (3 - 2 * f); m[q] = m[e] * u; h[q] = d > 1e8 ? W[q] : h[e] * (1 - t) + W[q] * t; pm[q] = pm[e]; pk[q] = pk[e] * u; } } // its line comes back to the map's place so slowly that nobody sees a bend
        i = j; }
      if (SG.size) { const near = new Float64Array(n).fill(1e9); let any = false; // on the slope of a bridge: as the slope is drawn, and back to the real place in the 40 m after its foot
        for (let i = 0; i < n; i++) { const p = l[i], gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G); for (let x = gx - 1; x <= gx + 1 && near[i]; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const q of SG.get(x + ':' + y) || []) if (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) < 3) { near[i] = 0; any = true; break; } }
        if (any) { for (let i = 1; i < n; i++) near[i] = Math.min(near[i], near[i - 1] + 1); for (let i = n - 2; i >= 0; i--) near[i] = Math.min(near[i], near[i + 1] + 1); for (let i = 0; i < n; i++) { const t = Math.min(1, near[i] / 40), k = t * t * (3 - 2 * t); m[i] *= k; h[i] = W[i] + (h[i] - W[i]) * k; } } }
      for (const [end, i0] of [[l[0], 0], [l[n - 1], n - 1]]) if (bridges.some(b => Math.hypot(b[0] - end[0], b[1] - end[1]) < 1.5)) for (let i = 0; i < n; i++) { const t = Math.min(1, Math.abs(i - i0) / 40), k = t * t * (3 - 2 * t); m[i] *= k; h[i] = W[i] + (h[i] - W[i]) * k; }
      if (s.runs && s.rank === 3) s.runs = s.runs.flatMap(r => { if (r.sp.one || r.sp.unknown || r.sp.n !== 2) return r; const o = []; // a through street (kerbs.js w = 1: no middle line in real life) can have one further on
        for (let i = r.i0, j; i <= r.i1; i = j) { for (j = i + 1; j <= r.i1 && (pw[j] === 1) === (pw[i] === 1);) j++; const b = pw[i] === 1, e = o[o.length - 1]; if (e && (e.b === b || j - i < 40)) e.i1 = j - 1; else o.push({ ...r, i0: i, i1: j - 1, b }); }
        return o.length > 1 ? o.map(({ b, ...x }) => x) : r; });
      if (s.runs) s.runs = s.runs.map(r => { const q = r.sp; if (q.unknown || q.n < 1) return r; const k0 = Array.from(pw.slice(r.i0, r.i1 + 1)).filter(v => v > 2).sort((a, b) => a - b), bare = !q.one && q.n <= 2 && s.rank >= 3 && Array.from(pw.slice(r.i0, r.i1 + 1)).filter(v => v === 1).length > (r.i1 - r.i0) / 2;
        if (bare) return { ...r, sp: { ...q, bare } }; if (q.n > 1 && k0.length > (r.i1 - r.i0) / 3) { const lw = k0[k0.length >> 1]; return { ...r, sp: { ...q, lw, W: q.n * lw, seen: true } }; }
        const v = Array.from(h.slice(r.i0, r.i1 + 1)).sort((a, b) => a - b), w = v[v.length >> 1] * 2 - 0.3; if (w >= q.W) return r;
        const lw = Math.max(q.lw * 0.8, w / q.n), k = lw / q.lw; return { ...r, sp: { ...q, lw, W: q.W * k } }; });
      const low = new Float64Array(n).fill(2.2); if (s.runs) for (const r of s.runs) for (let i = r.i0; i <= r.i1; i++) low[i] = r.sp.unknown ? 2.2 : r.sp.W / 2 + 0.1;
      for (let i = 1; i < n; i++) low[i] = Math.max(low[i], low[i - 1] - 0.05); for (let i = n - 2; i >= 0; i--) low[i] = Math.max(low[i], low[i + 1] - 0.05); // a new lane opens little by little, some 35 m for each
      const soft = (a, r0) => { const c = [0]; for (let i = 0; i < n; i++) c.push(c[i] + a[i]); return Float64Array.from(a, (_, i) => { const r = Math.min(r0, i, n - 1 - i); return (c[i + r + 1] - c[i - r]) / (2 * r + 1); }); };
      const H = soft(h.map((v, i) => Math.max(v, low[i])), 7), M = soft(m, 9);
      if (s.runs) { const c0 = new Float64Array(n), half = new Float64Array(n); // c0: where the middle line lies among the lanes, half: half of a centre turn lane
        for (const r of s.runs) { const q = r.sp; if (q.odd || q.single || q.one) continue; for (let i = r.i0; i <= r.i1; i++) { half[i] = q.m * q.lw / 2; c0[i] = q.W / 2 - q.b * q.lw - half[i]; } }
        const O = soft(c0.map((v, i) => m[i] + v + (pm[i] - v) * pk[i]), 6).map((v, i) => v - M[i]), /* the line itself is smoothed, not its distance from an edge that jumps */ C = soft(c0, 10), K = soft(half, 10); s.off = O.map((v, i) => v - C[i]); const r0 = s.ramp4 ? s.ramp4(c0) : c0, r1 = s.ramp4 ? soft(s.ramp4(half), 10) : K, Q = s.ramp4 ? soft(r0.map((v, i) => m[i] + v + (pm[i] - v) * pk[i]), 6).map((v, i) => v - M[i]) : O; s.mid = Q.map((v, i) => v + r1[i]); s.mid2 = Q.map((v, i) => v - r1[i]); }
      s.hw = Math.min(...H); s.w = s.hw * 2; s.ex = Array.from(H, v => v - s.hw); s.away = [l[0], l[n - 1]]; s.s = s.sm = along(l, M, 0, n - 1, 3); s.bb = bbox(s.s); s.real = true; s.aside = M.some(v => Math.abs(v) > 2.5); }
  }
  /* Where a street goes on as another stretch (another number of lanes, or it splits into its two directions) both kerbs go on
     without a step: the measured side stays, the other one comes over to it little by little. */
  function meet(S, bridges, bellies) {
    const N = new Map(), key = p => Math.round(p[0]) + ':' + Math.round(p[1]), todo = new Map();
    for (const s of S) { const n = s.s.length; if (s.rank >= 5 || s.ramp || n < 12) continue; const o = s.away || [s.s[0], s.s[n - 1]];
      for (const e of [0, 1]) { const far = bellies ? 40 : 12, i = e ? n - 1 : 0, p = o[e], q = s.s[e ? Math.max(0, n - 1 - far) : Math.min(n - 1, far)], r = s.s[i], L = Math.hypot(q[0] - r[0], q[1] - r[1]) || 1, u = [(q[0] - r[0]) / L, (q[1] - r[1]) / L], m = (r[0] - p[0]) * -u[1] + (r[1] - p[1]) * u[0], h = hwAt(s, i); // walking away from the node: kerb on the left, kerb on the right
        const a = { s, e, u, p, l: m + h, r: m - h, fix: bridges.some(b => Math.hypot(b[0] - p[0], b[1] - p[1]) < 1.5) }; (N.get(key(p)) || N.set(key(p), []).get(key(p))).push(a); } }
    const add = (a, side, d) => { const t = todo.get(a.s) || todo.set(a.s, []).get(a.s); let v = t.find(v => v.e === a.e); if (!v) t.push(v = { e: a.e, l: 0, r: 0 }); v[side] += d; };
    // a's left kerb is b's right kerb
    const one = (a, sa, b, sb) => { const d = -b[sb] - a[sa]; if (Math.abs(d) <= 7 && !(a.fix && b.fix)) for (const [x, y] of [[a.s, b.s], [b.s, a.s]]) (x.met = x.met || new Set()).add(y); if (Math.abs(d) < 0.15 || Math.abs(d) > 7 || a.fix && b.fix) return; const k = a.fix ? 0 : b.fix ? 1 : a.s.real && !b.s.real ? 0 : b.s.real && !a.s.real ? 1 : 0.5; if (k) add(a, sa, d * k); if (k < 1) add(b, sb, d * (k - 1)); };
    const splits = []; for (const q of N.values()) { if (q.length < 2) continue; const done = new Set(), back = (a, b) => a.u[0] * b.u[0] + a.u[1] * b.u[1];
      for (const t of q) { if (t.s.one || done.has(t)) continue; const o = q.filter(b => b.s.one && b.s.cls === t.s.cls && back(t, b) < -0.93); if (o.length !== 2) continue; // splits into its two directions
        const far = b => { const l = b.s.s, q = l[b.e ? Math.max(0, l.length - 13) : Math.min(l.length - 1, 12)]; return (q[0] - b.p[0]) * -t.u[1] + (q[1] - b.p[1]) * t.u[0]; }, x = far(o[0]) < far(o[1]) ? o : [o[1], o[0]]; /* x[1] lies to the left for someone who looks into the undivided part */ done.add(t); o.forEach(b => done.add(b)); if (bellies) { splits.push([t, x[1], 1, -1], [t, x[0], -1, 1]); continue; } one(t, 'l', x[1], 'r'); one(t, 'r', x[0], 'l'); }
      if (bellies) continue;
      for (const a of q) { if (done.has(a)) continue; const o = q.filter(b => b !== a && !done.has(b) && b.s !== a.s && b.s.cls === a.s.cls && b.s.one === a.s.one && back(a, b) < -0.95); if (o.length !== 1) continue; const b = o[0]; done.add(a); done.add(b); one(a, 'l', b, 'r'); one(a, 'r', b, 'l'); } }
    for (const [s, t] of todo) { const n = s.s.length, dm = new Float64Array(n), H = Float64Array.from(dm, (_, i) => hwAt(s, i)), two = t.length > 1; let low = 1e9;
      for (const { e, l, r } of t) { const big = Math.max(Math.abs(l), Math.abs(r)), D = Math.min(two ? (n - 1) / 2 : n - 1, Math.max(25, Math.min(120, big * 25)));
        for (let j = 0; j < D; j++) { const i = e ? n - 1 - j : j, x = 1 - j / D, k = x * x * (3 - 2 * x); dm[i] += (l + r) / 2 * k * (e ? -1 : 1); H[i] += (l - r) / 2 * k; } }
      for (let i = 0; i < n; i++) { H[i] = Math.max(H[i], 2.2); low = Math.min(low, H[i]); }
      s.away = s.away || [s.s[0], s.s[n - 1]]; s.hw = low; s.w = low * 2; s.ex = Array.from(H, v => v - low); s.s = s.sm = along(s.s, dm); s.bb = bbox(s.s); }
    /* Around such a split the map's lines swing out and the street would get a belly there. The outer kerb runs smoothly from the
       undivided part (16 m before) to the divided one (48 m behind), as on the ground. */
    const cut = new Map();
    for (const [t, b, st, sb] of splits) { const nt = t.s.s.length, nb = b.s.s.length, K = Math.min(48, nb - 9); if (!t.s.real || !b.s.real || K < 24 || nt < 34 || t.fix || b.fix) continue;
      const spot = (a, j, k) => { const l = a.s.s, n = l.length, i = a.e ? n - 1 - j : j, p = l[Math.max(0, i - 4)], r = l[Math.min(n - 1, i + 4)], L = (Math.hypot(r[0] - p[0], r[1] - p[1]) || 1) * (a.e ? -1 : 1), u = [(r[0] - p[0]) / L, (r[1] - p[1]) / L], w = hwAt(a.s, i); return { i, u, p: [l[i][0] - u[1] * w * k, l[i][1] + u[0] * w * k] }; };
      const B = spot(t, 16, st), A = spot(b, K, sb), D = Math.hypot(A.p[0] - B.p[0], A.p[1] - B.p[1]), H = []; if (A.u[0] * B.u[0] + A.u[1] * B.u[1] > -0.94) continue;
      for (let k = 0; k <= 40; k++) { const x = k / 40, y = x * x, z = y * x, h = [2 * z - 3 * y + 1, (z - 2 * y + x) * D, 3 * y - 2 * z, (z - y) * D]; H.push([0, 1].map(c => h[0] * B.p[c] - h[1] * B.u[c] + h[2] * A.p[c] + h[3] * A.u[c])); }
      for (const [a, k, n] of [[t, st, 16], [b, sb, K]]) { const v = []; for (let j = 0; j < n; j++) { const o = spot(a, j, k); let bd = 1e9, d = 0; for (const h of H) { const q = Math.hypot(h[0] - o.p[0], h[1] - o.p[1]); if (q < bd) { bd = q; d = ((o.p[0] - h[0]) * -o.u[1] + (o.p[1] - h[1]) * o.u[0]) * k; } } v.push(Math.max(0, d)); }
        if (Math.max(...v) < 0.4 || Math.max(...v) > 8) continue; (cut.get(a.s) || cut.set(a.s, []).get(a.s)).push({ e: a.e, k, v, w: a === b ? hwAt(a.s, A.i) : 2.2 }); } }
    for (const [s, c] of cut) { const n = s.s.length, dm = new Float64Array(n), H = Float64Array.from(dm, (_, i) => hwAt(s, i));
      for (const { e, k, v, w } of c) v.forEach((_, j) => { let d = 0, m = 0; for (let q = Math.max(0, j - 3); q <= j + 3; q++) { d += v[q] || 0; m++; } d /= m; const i = e ? n - 1 - j : j, r = Math.min(d / 2, Math.max(0, H[i] - w)); H[i] -= r; dm[i] -= (d - r) * k * (e ? -1 : 1); }); // first narrower, down to the width further on, then the whole direction moves in
      const low = Math.min(...H); s.hw = low; s.w = low * 2; s.ex = Array.from(H, v => v - low); s.s = s.sm = along(s.s, dm); s.bb = bbox(s.s); }
  }
  /* The two directions of a street are often drawn closer together than their lanes are wide: both roads lay on top of
     each other and four lanes looked like two. Each direction moves to its own side until the lanes fit; lanes.js moves
     the route line and the car by the same distance. Beside a bridge nothing moves, the deck stays where it is. */
  function apart(S, bridges) {
    const O = S.filter(s => s.one && !s.ramp && s.known && !s.real), two = S.filter(s => !s.one && s.rank < 5), G = 12, grid = new Map();
    O.forEach((s, si) => s.s.forEach((p, i) => { if (i % 2) return; const k = Math.floor(p[0] / G) + ':' + Math.floor(p[1] / G); (grid.get(k) || grid.set(k, []).get(k)).push(si, i); }));
    const dir = (l, i) => { const a = l[Math.max(0, i - 2)], b = l[Math.min(l.length - 1, i + 2)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
    const M = O.map((s, si) => { const n = s.s.length, e = new Float64Array(n); let any = false;
      for (let i = 0; i < n; i++) { if (!s.known[i]) continue; const p = s.s[i], u = dir(s.s, i), gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G), w = hwAt(s, i); let bd = 1e9, bw = 0;
        for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) { const c = grid.get(x + ':' + y); if (!c) continue;
          for (let n = 0; n < c.length; n += 2) { const o = O[c[n]], j = c[n + 1]; if ((c[n] === si && Math.abs(j - i) < 12) || o.cls !== s.cls || !o.known[j]) continue; // out and back can be one single line
            const q = o.s[j], dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy); if (d >= bd || (d > 2 && (u[0] * dy - u[1] * dx) / d < 0.8)) continue; // on the left, straight beside
            const v = dir(o.s, j); if (u[0] * v[0] + u[1] * v[1] > -0.9) continue; bd = d; bw = hwAt(o, j); } }
        const need = w + bw - 0.4 - bd; if (bd < 1e9 && need > 0.1) { e[i] = Math.min(need / 2, 8); any = true; } }
      return any ? e : null; });
    O.forEach((s, si) => { let e = M[si]; if (!e) return; const n = e.length, c = [0];
      for (const [end, i0] of [[s.s[0], 0], [s.s[n - 1], n - 1]]) if (bridges.some(b => Math.hypot(b[0] - end[0], b[1] - end[1]) < 1.5)) for (let i = 0; i < n; i++) { const t = Math.min(1, Math.abs(i - i0) / 40); e[i] *= t * t * (3 - 2 * t); }
      // where both directions join into one two-way street the asphalt is as wide as that street and widens little by little
      for (const i0 of [0, n - 1]) { const p = s.s[i0]; let cap = -1; for (const o of two) for (const q of [o.s[0], o.s[o.s.length - 1]]) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.5) cap = Math.max(cap, hwAt(o, q === o.s[0] ? 0 : o.s.length - 1) - hwAt(s, i0), 0);
        if (cap >= 0) for (let i = 0; i < n; i++) e[i] = Math.min(e[i], cap + Math.abs(i - i0) / 10); }
      for (let i = 1; i < n; i++) e[i] = Math.min(e[i], e[i - 1] + 0.12); for (let i = n - 2; i >= 0; i--) e[i] = Math.min(e[i], e[i + 1] + 0.12);
      for (let i = 0; i < n; i++) c.push(c[i] + e[i]); e = e.map((_, i) => { const r = Math.min(8, i, n - 1 - i); return (c[i + r + 1] - c[i - r]) / (2 * r + 1); });
      s.away = [s.s[0], s.s[n - 1]]; s.s = s.sm = along(s.s, e.map(v => -v)); s.bb = bbox(s.s); });
  }
  // a two-way street widens over some 30 m to where it splits into its two directions, instead of a step in the kerb
  function flare(S) {
    const O = S.filter(s => s.one && !s.ramp && s.known);
    for (const s of S) { if (s.one || s.ramp || s.rank > 5) continue; const l = s.s, n = l.length; if (n < 12) continue;
      const wide = [0, n - 1].map(at => { const p = l[at]; let arms = 0, most = 0;
        for (const a of O) for (const i of [0, a.s.length - 1]) { const q = a.away ? a.away[i ? 1 : 0] : a.s[i]; if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1.5) continue; arms++; most = Math.max(most, Math.hypot(a.s[i][0] - p[0], a.s[i][1] - p[1]) + hwAt(a, i)); }
        const more = most - hwAt(s, at); return arms !== 2 || more < 0.4 || more > 8 ? 0 : more; });
      if (!wide[0] && !wide[1]) continue;
      const keep = wide[0] && wide[1] && n < 160, ex = new Array(n); // a short piece between two medians stays as wide as they are
      for (let i = 0; i < n; i++) { let v = 0; if (keep) v = wide[0] + (wide[1] - wide[0]) * i / (n - 1);
        else wide.forEach((m, e) => { if (!m) return; const t = 1 - (e ? n - 1 - i : i) / Math.min(n - 1, Math.round(Math.max(12, m * 9))); if (t > 0) v = Math.max(v, m * t * t * (3 - 2 * t)); });
        ex[i] = (s.ex ? s.ex[i] : 0) + v; }
      const more = []; for (let i = 0; i < n - 1; i += 150) { const seg = l.slice(i, i + 152), x = ex.slice(i, i + 152); if (seg.length > 1) more.push(ccw(P(slimLine(offset(seg, s.hw, x)).concat(slimLine(offset(seg, -s.hw, x)).reverse())))); }
      s.strip = union(s.strip.concat(more)); }
  }
  // a line beside the road at its own distance at every point (left positive)
  const along = (l, d, i0 = 0, i1 = l.length - 1, w = 1) => { const o = []; /* w: how far the direction is looked at, 3 m as when the kerbs were measured */ for (let i = i0; i <= i1; i++) { const a = l[Math.max(0, i - w)], b = l[Math.min(l.length - 1, i + w)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, r = typeof d === 'number' ? d : d[i]; o.push([l[i][0] - dy / L * r, l[i][1] + dx / L * r]); } return o; };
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

  /* Two steps: decks() works out where every bridge runs and how high it is (before the ground roads are joined up), its
     draw() makes the pieces once the ground roads are known, so a ramp narrows to exactly the road it comes down to. */
  function decks(br, segs, types, R, paths = []) {
    const H = 0.22; // the road slab height (the worker has its own copy of this number)
    const none = { ends: [], spans: [], ground: [], names: [], gone: [], draw: () => ({ out: [], meta: [] }) };
    if (!br.length) return none;
    // a tile edge can leave the two halves of a bridge a metre apart: loose ends that close are one place
    { const deg = new Map(), at = new Map(); br.forEach(s => { for (const [k, p] of [[s.ka, s.a], [s.kb, s.b]]) { deg.set(k, (deg.get(k) || 0) + 1); at.set(k, p); } });
      const loose = [...deg].filter(e => e[1] === 1).map(e => e[0]), to = new Map();
      for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) { const p = at.get(loose[i]), q = at.get(loose[j]); if (!to.has(loose[i]) && !to.has(loose[j]) && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.6 && !br.some(s => (s.ka === loose[i] && s.kb === loose[j]) || (s.kb === loose[i] && s.ka === loose[j]))) to.set(loose[j], loose[i]); }
      for (const s of br) { if (to.has(s.ka)) { s.ka = to.get(s.ka); s.a = at.get(s.ka); } if (to.has(s.kb)) { s.kb = to.get(s.kb); s.b = at.get(s.kb); } } }
    const adj = new Map(); br.forEach(s => { for (const k of [s.ka, s.kb]) (adj.get(k) || adj.set(k, []).get(k)).push(s); });
    const gadj = new Map(); segs.forEach(s => { for (const k of [s.ka, s.kb]) (gadj.get(k) || gadj.set(k, []).get(k)).push(s); });
    const used = new Set(), lines = [];
    const dirOf = (s, k) => { const f = s.ka === k ? 1 : -1, dx = (s.b[0] - s.a[0]) * f, dy = (s.b[1] - s.a[1]) * f, l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
    // a bridge carries on through a point where exactly two pieces of the same kind and height meet, nearly straight on
    // (two ramps that part at a point also make two pieces: followed as one bridge they folded back over themselves)
    const goesOn = (k, e) => { const l = adj.get(k); if (l.length !== 2) return null; const n = l[0] === e ? l[1] : l[0]; if (n.sig !== e.sig || n.layer !== e.layer) return null;
      const u = dirOf(e, k), v = dirOf(n, k); return u[0] * v[0] + u[1] * v[1] < -0.3 ? n : null; };
    const walk = (s0, k0) => { const pts = [k0 === s0.ka ? s0.a : s0.b], keys = [k0]; let s = s0, k = k0;
      for (;;) { used.add(s); const fwd = s.ka === k; pts.push(fwd ? s.b : s.a); k = fwd ? s.kb : s.ka; keys.push(k);
        const nx = goesOn(k, s); if (!nx || used.has(nx)) break; s = nx; }
      return { pts, keys, s: s0 }; };
    for (const [k, l] of adj) for (const s of l) if (!used.has(s) && !goesOn(k, s)) lines.push(walk(s, k));
    for (const s of br) if (!used.has(s)) lines.push(walk(s, s.ka));
    // the approach: the ground road that carries on from a bridge end, for up to `need` metres. `cross`: how far to the
    // first real street crossing, `next`: how far to the next bridge on the same road
    const approach = (k, from, to, need, two, first) => { const pts = []; let len = 0, here = to, dir = [to[0] - from[0], to[1] - from[1]], taken = new Set(), hops = new Set(), cross = 0, next = null, last = null;
      { const l = Math.hypot(dir[0], dir[1]) || 1; dir = [dir[0] / l, dir[1] / l]; }
      let split = null;
      while (len < need) { let best = null, bd = 0.75, bp = null, bk = null;
        if (two) { // the street splits into its two directions before the ramp is down: the ramp goes on over both of them, its middle between the two
          const o = (gadj.get(k) || []).filter(e => { if (taken.has(e) || !e.one || e.ramp) return false; const q = e.ka === k ? e.b : e.a, dx = q[0] - here[0], dy = q[1] - here[1]; return (dx * dir[0] + dy * dir[1]) / (Math.hypot(dx, dy) || 1) > 0.75; });
          if (o.length === 2 && o[0].cls === o[1].cls && (o[0].ka === k) !== (o[1].ka === k)) {
            const w = o.map(e => approach(k, from, here, need - len, false, e)), M = Math.min(w[0].len, w[1].len, need - len), h0 = here, l0 = len;
            const on = (a, d) => { let q = h0; for (const p of a) { const l = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d <= l) return [q[0] + (p[0] - q[0]) * d / (l || 1), q[1] + (p[1] - q[1]) * d / (l || 1)]; d -= l; q = p; } return q; }, pair = d => [on(w[0].pts, d), on(w[1].pts, d)], far = pair(M);
            if (M > 6 && Math.hypot(far[0][0] - far[1][0], far[0][1] - far[1][1]) < 18 && !w[0].next && !w[1].next) {
              const n = Math.ceil(M / 6); for (let i = 1; i <= n; i++) { const [a, b] = pair(M * i / n), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; len += Math.hypot(m[0] - here[0], m[1] - here[1]); pts.push(m); here = m; }
              split = d => d < l0 - 0.01 ? null : pair(Math.min(M, (d - l0) * M / Math.max(0.1, len - l0))); cross = cross || (w[0].cross && l0 + w[0].cross) || (w[1].cross && l0 + w[1].cross) || 0; return { pts, len, cross, next, seg: o[0], split }; } } }
        for (const e of first ? [first] : gadj.get(k) || []) { if (taken.has(e)) continue; const fwd = e.ka === k, q = fwd ? e.b : e.a, dx = q[0] - here[0], dy = q[1] - here[1], l = Math.hypot(dx, dy) || 1;
          const d = (dx * dir[0] + dy * dir[1]) / l; if (d > bd) { bd = d; best = e; bp = q; bk = fwd ? e.kb : e.ka; } }
        if (len > 1) { if (adj.has(k)) { next = { len, k }; break; }
          if (!cross && last && (gadj.get(k) || []).some(e => e !== last && e !== best && !e.ramp && W[e.cls][2] <= Math.min(4, W[last.cls][2] + 1))) cross = len; }
        if (!best) { // a tile seam splits the road: hop to a road end within 1.5 m and carry on from there
          let hop = null; const rx = Math.round(here[0] * 4), ry = Math.round(here[1] * 4);
          for (let dx = -6; dx <= 6 && !hop; dx++) for (let dy = -6; dy <= 6; dy++) { const k2 = (rx + dx) + ',' + (ry + dy);
            if (k2 !== k && !hops.has(k2) && (gadj.get(k2) || []).some(e => !taken.has(e))) { hop = k2; break; } }
          if (!hop) break; hops.add(hop); k = hop; continue; }
        first = null; taken.add(best); last = best; const l = Math.hypot(bp[0] - here[0], bp[1] - here[1]);
        dir = [(bp[0] - here[0]) / (l || 1), (bp[1] - here[1]) / (l || 1)]; len += l; pts.push(bp); here = bp; k = bk; }
      // the road leaves the area being drawn: it surely goes on there
      if (len < need && !next && Math.hypot(here[0], here[1]) > R - 8) { const rest = need - len; for (let d = 5; ; d += 5) { const t = Math.min(d, rest); pts.push([here[0] + dir[0] * t, here[1] + dir[1] * t]); if (t >= rest) break; } len = need; }
      return { pts, len, cross, next, seg: last }; };
    const smooth01 = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    const base = H + 0.03; // the ramps start just above the road slab
    const GRADE = 0.12; // average slope of a ramp
    // two bridges that merge or split share their asphalt there: every bridge's course is worked out first, so barriers,
    // rails and painted lines can stop where they would stand in the middle of the other bridge's lanes
    const geo = [];
    for (const { pts: bp, keys, s } of lines) {
      let lay = null; // the real lanes on this bridge, seen in the direction bp runs
      if (LG && LD) { const m = Math.max(1, bp.length >> 1), a = bp[m - 1], b = bp[m], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, sg = s.one && keys[0] !== s.ka ? -1 : 1;
        lay = laneAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], [sg * (b[0] - a[0]) / l, sg * (b[1] - a[1]) / l], s.cls, s.one, s.ramp) || LD[s.cls + !!s.one + !!s.ramp] || null; }
      const rw = lay && !lay.unknown ? lay.W / 2 + EDGE : halfW(s.cls, s.one, s.ramp), hw = rw + 0.6;
      let Lb = 0; for (let i = 1; i < bp.length; i++) Lb += Math.hypot(bp[i][0] - bp[i - 1][0], bp[i][1] - bp[i - 1][1]);
      if (Lb < 1) continue;
      // the closest road or bridge passing below, measured from either end
      let under = false, u0 = Lb, u1 = Lb, c = 0; const bb = bbox(bp);
      for (let i = 0; i + 1 < bp.length; i++) { const a = bp[i], b = bp[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        for (const g of segs) { if (Math.max(g.a[0], g.b[0]) < bb[0] || Math.min(g.a[0], g.b[0]) > bb[2] || Math.max(g.a[1], g.b[1]) < bb[1] || Math.min(g.a[1], g.b[1]) > bb[3]) continue;
          const ex = g.b[0] - g.a[0], ey = g.b[1] - g.a[1], den = dx * ey - dy * ex; if (Math.abs(den) < 1e-6) continue;
          const t = ((g.a[0] - a[0]) * ey - (g.a[1] - a[1]) * ex) / den, v = ((g.a[0] - a[0]) * dy - (g.a[1] - a[1]) * dx) / den; if (t < 0 || t > 1 || v < 0 || v > 1) continue;
          const d = c + t * l; if (d < 2 || d > Lb - 2) continue; const m = halfW(g.cls, g.one, g.ramp) + 1.5; under = true; u0 = Math.min(u0, Math.max(0, d - m)); u1 = Math.min(u1, Math.max(0, Lb - d - m)); }
        c += l; }
      geo.push({ lay, bp, keys, s, rw, hw, Lb, under, u: [u0, u1], top: 6.3 * s.layer });
    }
    const node = new Map(); geo.forEach(g => { for (const [k, e] of [[g.keys[0], 0], [g.keys[g.keys.length - 1], 1]]) (node.get(k) || node.set(k, []).get(k)).push({ g, e }); });
    const leaves = ({ g, e }) => { const p = g.bp, n = p.length, a = e ? p[n - 1] : p[0], b = e ? p[n - 2] : p[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    // how each end comes down: 'node' = another bridge carries on, 'cut' = the edge of the area being drawn, 'road' = down to the ground
    for (const g of geo) g.end = [0, 1].map(e => { const p = g.bp, n = p.length, k = g.keys[e ? n - 1 : 0], to = e ? p[n - 1] : p[0], from = e ? p[n - 2] : p[1], mates = node.get(k).filter(m => m.g !== g);
      // two bridges can run together just where both reach the ground road (a ramp and its highway): the bigger one goes on down
      const u = leaves({ g, e }), size = o => W[o.s.cls][2] * 100 + (o.s.ramp ? 50 : 0) - o.hw - geo.indexOf(o) / 1e4;
      const joint = mates.length > 0 && mates.every(m => { const v = leaves(m); return u[0] * v[0] + u[1] * v[1] > 0.5; }) && (gadj.get(k) || []).length > 0;
      if (mates.length && !(joint && mates.every(m => size(m.g) > size(g)))) return { t: 'node', k, mates, out: 0, pts: [] };
      if (Math.hypot(to[0], to[1]) > R - 1) return { t: 'cut', k, out: 0, pts: [] };
      const need = Math.min(55 * g.s.layer, (g.top - H) / GRADE), A = approach(k, from, to, need, !g.s.one);
      return { t: 'road', k, need, A, joint, out: Math.min(A.len, need), pts: A.pts }; });
    // a short bridge with nothing passing under it (a creek) and no room for its ramps stays low
    for (const g of geo) { const e = g.end, room = i => e[i].t === 'road' ? e[i].out + g.Lb * 0.45 : 1e9;
      if (!g.under && !e.some(x => x.t === 'node' || x.joint)) g.top = Math.max(1.2, Math.min(g.top, H + 0.16 * Math.min(room(0), room(1)))); }
    // where bridges meet they have one height: that of the biggest road there
    const nodeZ = new Map(); for (const [k, l] of node) { if (l.length < 2) continue; const r = Math.min(...l.map(m => W[m.g.s.cls][2] + (m.g.s.ramp ? 0.5 : 0))), t = l.filter(m => W[m.g.s.cls][2] + (m.g.s.ramp ? 0.5 : 0) === r); nodeZ.set(k, t.reduce((v, m) => v + m.g.top, 0) / t.length); }
    for (const g of geo) { const two = g.end.map(e => e.t === 'node' ? nodeZ.get(e.k) : null);
      for (const z of two) if (z != null && g.top - z > 0.24 * g.Lb * 0.5) g.top = z + 0.12 * g.Lb; } // too short to climb that far
    for (const g of geo) { const { bp, Lb, top } = g, [A, B] = g.end, P = [...A.pts.slice().reverse(), ...bp, ...B.pts], cum = [0];
      for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      let d0 = 0; for (let i = 0; i < A.pts.length; i++) d0 = cum[i + 1]; const d1 = d0 + Lb;
      g.end.forEach((e, i) => { // z0: height at the foot, out: how far the slope reaches out from the span, inn: how far into the span
        e.z0 = top; e.inn = 0;
        if (e.t === 'node') { e.z0 = nodeZ.get(e.k); const dz = Math.abs(top - e.z0); if (dz > 0.05) e.inn = Math.min(Lb / 2, Math.max(8, dz / GRADE)); }
        else if (e.t === 'road') { const { A: q, need } = e, full = (top - H) / GRADE; e.z0 = base;
          const o = q.next && node.get(q.next.k)?.[0]?.g; // the next bridge starts before this one is down: the road stays up between them
          if (o && q.next.len < 2 * need) { const T = Math.min(top, o.top), half = q.next.len / 2; e.out = half; e.z0 = Math.max(base, T - (T - base) * smooth01(half / Math.max(1, (T - H) / GRADE))); }
          else { const room = Math.min(Lb * 0.45, g.under ? g.u[i] * 0.8 : Lb); // the slope may start on the span itself, as on real bridges
            if (q.cross && q.cross < e.out && q.cross + room > full * 0.7) e.out = q.cross; // down on the ground at the first street
            if (e.out < full && !e.joint) e.inn = Math.max(0, Math.min(room, full - e.out)); } } });
      const dA = A.out, dB = B.out, L = cum[cum.length - 1], xA = d0 - dA, xB = d1 + dB, lA = d0 + A.inn, lB = Math.max(lA, d1 - B.inn);
      const hAt = d => d < xA - 0.01 || d > xB + 0.01 ? 0 : d < lA ? A.z0 + (top - A.z0) * smooth01((d - xA) / (lA - xA)) : d > lB ? B.z0 + (top - B.z0) * smooth01((xB - d) / (xB - lB)) : top;
      Object.assign(g, { P, cum, d0, d1, dA, dB, xA, xB, lA, lB, L, hAt, bb: bbox(P) }); }
    const ground = []; // the slopes on both sides of every span, down to the foot: the road there stays where the ramp is
    for (const g of geo) for (const [a, b] of [[g.xA, g.d0], [g.d1, g.xB]]) for (let i = 0; i + 1 < g.P.length; i++) { const l = g.cum[i + 1] - g.cum[i] || 1; for (let d = Math.max(a, g.cum[i]); d < Math.min(b, g.cum[i + 1]) + 0.01; d += 3) { const t = Math.min(1, (d - g.cum[i]) / l); ground.push([g.P[i][0] + (g.P[i + 1][0] - g.P[i][0]) * t, g.P[i][1] + (g.P[i + 1][1] - g.P[i][1]) * t]); } }
    for (const g of geo) for (const e of g.end) if (e.A?.split) for (let d = 0; d < e.out + 0.1; d += 3) ground.push(...(e.A.split(d) || []));
    const ends = [], spans = geo.map(g => ({ pts: g.bp, w: g.rw + (W[g.s.cls][2] ? 1.3 : 2.4) }));
    // where each bridge meets the ground road, and the direction that road leaves in
    for (const g of geo) { const p = g.bp, n = p.length; for (const [e, a, b] of [[0, p[1], p[0]], [1, p[n - 2], p[n - 1]]]) { if (g.end[e].t !== 'road' || g.end[e].out < 12) continue; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; ends.push({ p: b, u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }); } }
    // a walkway or cycle path that is mapped beside a bridge and follows it is part of that bridge: it runs up and over with
    // it, behind the barrier, instead of lying on the ground beside it (Martin, 2026-12-31: "these lines", Boul. Wilfrid-Hamel)
    const gone = [];
    if (paths.length) {
      const PS = []; for (const l of paths) for (let i = 0; i + 1 < l.length; i++) PS.push([l[i], l[i + 1]]);
      const spotAt = (g, d) => { let j = 0; while (j < g.cum.length - 2 && g.cum[j + 1] < d) j++; const a = g.P[j], b = g.P[j + 1], sl = g.cum[j + 1] - g.cum[j] || 1, t = (d - g.cum[j]) / sl, u = [(b[0] - a[0]) / sl, (b[1] - a[1]) / sl]; return { c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, n: [u[1], -u[0]] }; };
      for (const g of geo) { g.side = []; 
        const mine = PS.filter(([a, b]) => Math.max(a[0], b[0]) > g.bb[0] - 12 && Math.min(a[0], b[0]) < g.bb[2] + 12 && Math.max(a[1], b[1]) > g.bb[1] - 12 && Math.min(a[1], b[1]) < g.bb[3] + 12); if (!mine.length) continue;
        const n = Math.max(2, Math.ceil((g.xB - g.xA) / 2)), st = (g.xB - g.xA) / n;
        for (const sg of [1, -1]) { const at = [];
          for (let k = 0; k <= n; k++) { const d = g.xA + k * st, { c, u, n: v } = spotAt(g, d); let far = 0;
            for (const [a, b] of mine) { const ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey); if (l < 0.3 || Math.abs(ex * u[0] + ey * u[1]) / l < 0.94) continue;
              const pr = proj(c, a, b); if (pr.t < -0.01 || pr.t > 1.01) continue; const q = [a[0] + ex * pr.t, a[1] + ey * pr.t], o = ((q[0] - c[0]) * v[0] + (q[1] - c[1]) * v[1]) * sg; if (o < g.hw - 2 || o > g.hw + 7) continue;
              if (geo.some(o2 => o2 !== g && near(o2.bb, [q[0], q[1], q[0], q[1]], 12) && o2.P.some((p, i) => { if (i + 1 >= o2.P.length) return false; const e = proj(q, p, o2.P[i + 1]); return e.t >= 0 && e.t <= 1 && e.d - o2.hw < o - g.hw; }))) continue;
              far = Math.max(far, o); }
            at[k] = far; }
          const on = at.filter((v, k) => v && g.xA + k * st >= g.d0 - 1 && g.xA + k * st <= g.d1 + 1), all = at.filter((v, k) => g.xA + k * st >= g.d0 - 1 && g.xA + k * st <= g.d1 + 1).length;
          if (!all || on.length < all * 0.7) continue;
          const o = Math.max(g.hw + 2, Math.min(g.hw + 6, on.sort((a, b) => a - b)[Math.floor(on.length * 0.8)] + 1.2));
          let k0 = Math.round((g.d0 - g.xA) / st), k1 = Math.round((g.d1 - g.xA) / st); const ok = k => at[k] || at[k - 1] || at[k + 1] || at[k - 2] || at[k + 2]; while (k0 > 0 && ok(k0 - 1)) k0--; while (k1 < n && ok(k1 + 1)) k1++;
          g.side.push({ sg, o, a: Math.min(g.d0, g.xA + k0 * st), b: Math.max(g.d1, g.xA + k1 * st) });
          const l = []; for (let k = k0; k <= k1; k++) { const { c, n: v } = spotAt(g, g.xA + k * st), m = (g.hw + o + 1.5) / 2; l.push([c[0] + v[0] * sg * m, c[1] + v[1] * sg * m]); } if (l.length > 1) gone.push({ l, w: (o + 1.5 - g.hw) / 2 }); } }
    }
    const draw = groundW => {
    const out = [], meta = [];
    const add = (k, poly, b, h) => out.push({ type: 'Feature', properties: { k, b: +b.toFixed(2), h: +h.toFixed(2) }, geometry: { type: 'Polygon', coordinates: poly } });
    const quad = (c, u, n, f0, f1, r0, r1) => { const P = (f, r) => toLL([c[0] + u[0] * f + n[0] * r, c[1] + u[1] * f + n[1] * r]); const q = [P(f0, r0), P(f1, r0), P(f1, r1), P(f0, r1)]; q.push(q[0]); return [q]; };
    // the width at both ends: the ground road's own width at the foot of a ramp, the wider one where two bridges carry on into each other
    for (const g of geo) { const { xA, xB, d0, d1, hw, Lb } = g; g.end.forEach((e, i) => { e.w0 = hw; e.wl = 1; const foot = i ? g.P[g.P.length - 1] : g.P[0];
        if (e.t === 'road') { const f = e.out < e.A.len - 0.01 || e.A.next ? null : foot, at = i ? xB : xA, q = f || (() => { let j = 0; while (j < g.cum.length - 2 && g.cum[j + 1] < at) j++; const a = g.P[j], b = g.P[j + 1], t = (at - g.cum[j]) / ((g.cum[j + 1] - g.cum[j]) || 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; })();
          const u = leaves({ g, e: i }), sp = e.A.split && e.A.split(e.out), w = sp ? Math.hypot(sp[0][0] - sp[1][0], sp[0][1] - sp[1][1]) / 2 + Math.max(...sp.map(p => groundW(p, u) || halfW(g.s.cls, true, false))) : groundW(q, u); if (w) { e.w0 = Math.max(1.4, w); e.wl = Math.max(4, Math.min(35, e.out + e.inn)); } }
        else if (e.t === 'node') { const u = leaves({ g, e: i }), on = e.mates.filter(m => { const v = leaves(m); return (e.mates.length === 1 || m.g.s.sig === g.s.sig) && u[0] * v[0] + u[1] * v[1] < -0.8; }); if (on.length === 1 && on[0].g.hw > hw + 0.1) { e.w0 = on[0].g.hw; e.wl = Math.max(2, Math.min(Lb * 0.6, (e.w0 - hw) * 6)); } } });
      const [A, B] = g.end; g.wAt = d => { let w = hw; if (A.w0 !== hw && d < xA + A.wl) w += (A.w0 - hw) * (1 - smooth01((d - xA) / A.wl)); if (B.w0 !== hw && d > xB - B.wl) w += (B.w0 - hw) * (1 - smooth01((xB - d) / B.wl)); return w; };
      // the stretch with one height and one width is drawn in one go, everything else in short pieces
      g.mA = Math.max(g.lA, d0, A.w0 !== hw ? xA + A.wl : 0); g.mB = Math.min(g.lB, d1, B.w0 !== hw ? xB - B.wl : 1e9); if (g.mB - g.mA < 1) g.mA = g.mB = Math.max(d0, Math.min(d1, (g.mA + g.mB) / 2)); }
    // the outline of a whole deck with its ramps
    const P0 = pts => pts.map(p => ({ X: Math.round(p[0] * SC), Y: Math.round(p[1] * SC) }));
    // how wide that round piece is: as wide as the narrower of this bridge and the one that carries on straightest
    const discR = (g, i) => { const e = g.end[i]; if (e.t !== 'node') return 0; const u = leaves({ g, e: i }), own = g.wAt(i ? g.d1 : g.d0); let w = 0;
      for (const m of e.mates) { const v = leaves(m), mw = m.g.wAt(m.e ? m.g.d1 : m.g.d0), k = u[0] * v[0] + u[1] * v[1]; if (k < -0.5) w = Math.max(w, Math.min(own, mw)); } return w || Math.min(own, ...e.mates.map(m => m.g.wAt(m.e ? m.g.d1 : m.g.d0))); };
    const foot = g => g.foot ||= (() => { const l = [], w = []; for (let i = 0; i + 1 < g.P.length; i++) { const a = g.cum[i], b = g.cum[i + 1], n = Math.max(1, Math.ceil((b - a) / 4)); if (b < g.xA || a > g.xB) continue;
        for (let k = 0; k <= n; k++) { const d = Math.max(g.xA, Math.min(g.xB, a + (b - a) * k / n)), t = (d - a) / ((b - a) || 1), p = [g.P[i][0] + (g.P[i + 1][0] - g.P[i][0]) * t, g.P[i][1] + (g.P[i + 1][1] - g.P[i][1]) * t], q = l[l.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) { l.push(p); w.push(g.wAt(d)); } } }
      const o = l.length < 2 ? [] : [ccw(P0(offset(l, 0.001, w).concat(offset(l, -0.001, w).reverse())))]; for (const i of [0, 1]) { const r = discR(g, i), q = i ? g.bp[g.bp.length - 1] : g.bp[0]; if (r) { const c = []; for (let a = 0; a < 32; a++) c.push([q[0] + Math.cos(a * Math.PI / 16) * r, q[1] + Math.sin(a * Math.PI / 16) * r]); o.push(ccw(P0(c))); } } return o.length ? union(o) : []; })();
    geo.forEach((me, mine) => {
      const { lay, s, rw, hw, top, Lb, P, cum, d0, d1, xA, xB, mA, mB, L, hAt, wAt } = me, two = !s.one, rank = W[s.cls][2];
      const others = geo.filter(o => o !== me && near(me.bb, o.bb, hw + o.hw + 5));
      // is this spot (at height h) on another bridge's lanes? `dash`: only the narrower of the two gives way
      const spot = (q, m) => { const o = []; for (const g of others) { if (q[0] < g.bb[0] - g.hw - m || q[0] > g.bb[2] + g.hw + m || q[1] < g.bb[1] - g.hw - m || q[1] > g.bb[3] + g.hw + m) continue;
        for (let i = 0; i + 1 < g.P.length; i++) { const pr = proj(q, g.P[i], g.P[i + 1]); if (pr.d > g.hw + m + 1.5) continue; if ((i === 0 && pr.t < 0) || (i === g.P.length - 2 && pr.t > 1)) continue; const d = g.cum[i] + (g.cum[i + 1] - g.cum[i]) * Math.max(0, Math.min(1, pr.t)); o.push({ g, i, d, gap: pr.d - g.wAt(d), h: g.hAt(d) }); } } return o; };
      const taken = (q, h, dash) => spot(q, 0).some(o => { if (dash && (o.g.hw < hw || (o.g.hw === hw && geo.indexOf(o.g) > mine))) return false; return o.gap < -0.5 && o.h > 0 && Math.abs(o.h - h) < 1.5; });
      let seg = 0;
      const at = d => { while (seg < cum.length - 2 && cum[seg + 1] < d) seg++; while (seg > 0 && cum[seg] > d) seg--;
        const a = P[seg], b = P[seg + 1], sl = cum[seg + 1] - cum[seg] || 1, u = [(b[0] - a[0]) / sl, (b[1] - a[1]) / sl], t = (d - cum[seg]) / sl;
        return { c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, n: [u[1], -u[0]] }; };
      const free = (d, r, h, dash) => { if (!others.length) return true; const { c, n } = at(d); return !taken([c[0] + n[0] * r, c[1] + n[1] * r], h, dash); };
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
        for (const c of cen) { if (rank <= 3 && !(QUIET && rank >= 2 && lay && lay.n <= 2)) { mk('by', c + 0.04, c + 0.16, b); mk('by', c - 0.16, c - 0.04, b); } else mk('by', c - 0.07, c + 0.07, b); } };
      const dashAt = (mk, b) => { for (const r of divs) mk('bw', r - 0.075, r + 0.075, b); };
      const dashOn = d => (d % 12) < 3; // 3 m dash, 9 m gap, like the lane lines on the road
      // sizes follow Canadian highway overpasses (CHBDC S6 / MTO): at least 5.0 m clear under the girders, a
      // ~1.15 m deep concrete girder line under a 0.25 m deck, an 0.85 m concrete barrier wall topped by a steel
      // rail, and a pier of round columns on a cap beam, set between the roads below rather than on them
      const DEPTH = 1.4; // deck surface to girder underside
      const rails = (mk, h, w, tall = 0.85) => { for (const sg of [1, -1]) {
        mk('bb', sg * (w - 0.4), sg * w, h, h + tall); if (tall > 0.8) mk('br', sg * (w - 0.3), sg * (w - 0.18), h + 0.97, h + 1.1); } };
      const mid = mB > mA ? sub(mA, mB) : [], Lm = mB - mA;
      if (mid.length > 1) {
        const B = (k, r0, r1, b, t) => add(k, band(mid, Math.min(r0, r1), Math.max(r0, r1)), b, t);
        B('bd', -hw, hw, top - 0.25, top);
        B('bf', -hw + 0.05, hw - 0.05, Math.max(0, top - DEPTH), top - 0.25);
        B('bv', -hw - 0.03, hw + 0.03, Math.max(0, top - DEPTH), Math.max(0, top - DEPTH) + 0.14); // a thin violet line along the girders
        // the same strip, in the stretches where it does not stand on another bridge. Sides count to the right here, as
        // on the ramps (offset() counts to the left), so the yellow line is on the median side all along the bridge
        const F = (k, r0, r1, b, t) => { const lo = Math.min(-r0, -r1), hi = Math.max(-r0, -r1); if (!others.length) return B(k, lo, hi, b, t); const n = Math.max(1, Math.ceil(Lm)); let from = null;
          for (let j = 0; j <= n; j++) { const ok = j < n && free(mA + Lm * (j + 0.5) / n, (r0 + r1) / 2, top);
            if (ok && from == null) from = j; else if (!ok && from != null) { if ((j - from) * Lm / n < 1.6 && Lm > 5 && k[0] === 'b' && 'br'.includes(k[1])) { from = null; continue; } /* a crumb of wall left between two bridges */ const l = sub(mA + Lm * from / n, mA + Lm * j / n); if (l.length > 1) add(k, band(l, lo, hi), b, t); from = null; } } };
        rails(F, top, hw);
        for (const z of me.side || []) { const X = (k, r0, r1, b, t) => F(k, z.sg * r0, z.sg * r1, b, t); // the walkway behind the barrier
          X('bm', hw, z.o, top - 0.25, top + 0.05); X('bf', hw - 0.05, z.o - 0.05, Math.max(0, top - 0.7), top - 0.25); X('bb', z.o - 0.2, z.o, top, top + 0.35); X('br', z.o - 0.16, z.o - 0.04, top + 0.97, top + 1.1); }
        paintAt((k, r0, r1, b) => F(k, r0, r1, b, b + 0.03), top);
        if (divs.length) for (let x = mA - (mA % 12); x < mB; x += 12) { const a = Math.max(x, mA), b2 = Math.min(x + 3, mB); if (b2 - a < 0.3) continue;
          const l = sub(a, b2); if (l.length > 1) dashAt((k, r0, r1, b) => { if (free((a + b2) / 2, (r0 + r1) / 2, top, true)) add(k, band(l, -r1, -r0), b, b + 0.03); }, top); }
        for (let d = mA + 1.2; d < mB - 0.6; d += 2.5) { const { c, u, n } = at(d); // rail posts
          for (const sg of [1, -1]) if (free(d, sg * (hw - 0.24), top)) add('br', quad(c, u, n, -0.07, 0.07, sg * (hw - 0.3), sg * (hw - 0.18)), top + 0.85, top + 1.1); }
      }
      // abutment walls where the span meets the embankment
      me.end.forEach((e, i) => { if (e.t !== 'road') return; const x0 = i ? d1 - 0.9 : d0, h = hAt(i ? d1 : d0); if (h < 0.8) return; const l = sub(Math.max(d0, x0), Math.min(d1, x0 + 0.9)), w = wAt(i ? d1 : d0); if (l.length > 1) add('bc', band(l, -w, w), 0, h - 0.25); });
      // piers: one every ~30 m of span, each a cap beam on round columns, moved off any road passing below
      const onRoad = q => { for (const g of segs) { if (Math.abs(g.a[0] - q[0]) > 60 && Math.abs(g.b[0] - q[0]) > 60) continue; if (Math.abs(g.a[1] - q[1]) > 60 && Math.abs(g.b[1] - q[1]) > 60) continue;
        if (proj(q, g.a, g.b).d < halfW(g.cls, g.one, g.ramp) + 0.9) return true; } return others.length > 0 && spot(q, 0).some(o => o.gap < 0.9 && o.h > 0 && o.h < top - 1); };
      const cols = hw > 11 ? [-hw * 0.6, 0, hw * 0.6] : hw > 5 ? [-hw * 0.45, hw * 0.45] : [0];
      const octa = (c, u, n, r, rad, sides = 8) => { const ring = []; for (let i = 0; i < sides; i++) { const a = (i + 0.5) * 2 * Math.PI / sides, f = Math.cos(a) * rad, q = r + Math.sin(a) * rad; ring.push(toLL([c[0] + u[0] * f + n[0] * q, c[1] + u[1] * f + n[1] * q])); } ring.push(ring[0]); return [ring]; };
      const np = Math.max(0, Math.ceil(Lb / 30) - 1);
      for (let i = 0; i < np; i++) {
        const dd = d0 + Lb * (i + 1) / (np + 1); let best = null;
        for (const sh of [0, 1, -1, 2, -2, 3, -3, 4, -4, 6, -6, 8, -8]) { const d = dd + sh; if (d < d0 + 3 || d > d1 - 3) continue;
          const { c, u, n } = at(d), ok = cols.filter(r => !onRoad([c[0] + n[0] * r, c[1] + n[1] * r]));
          if (!best || ok.length > best.ok.length) best = { d, c, u, n, ok }; if (ok.length === cols.length) break; }
        if (!best || !best.ok.length) continue;
        const { c, u, n, ok } = best, h = hAt(best.d); if (h < 3) continue;
        add('bc', quad(c, u, n, -0.6, 0.6, -hw + 0.6, hw - 0.6), h - DEPTH - 0.9, h - DEPTH); // cap beam
        for (const r of ok) add('bc', octa(c, u, n, r, 0.55), 0, h - DEPTH - 0.9);
      }
      // where bridges meet at an angle, a round piece closes the open wedge between their square ends
      me.end.forEach((e, i) => { const w = discR(me, i); if (!w) return; const { c, u, n } = at(i ? d1 : d0); add('bd', octa(c, u, n, 0, w, 32), e.z0 - 0.25, e.z0); });
      // the ramps and every stretch that climbs or changes width, in short pieces (each rises only a few centimetres):
      // on an earth embankment outside the span, on girders within it
      const cutAt = d => { const { c } = at(d), a = at(Math.max(0, d - 0.3)).n, b = at(Math.min(L, d + 0.3)).n, nx = a[0] + b[0], ny = a[1] + b[1], l = Math.hypot(nx, ny) || 1; return { d, w: wAt(d), c, n: [nx / l, ny / l] }; };
      const strip = (A, B, r0, r1, s0 = r0, s1 = r1) => { const p = (e, r) => toLL([e.c[0] + e.n[0] * r, e.c[1] + e.n[1] * r]), q = [p(A, r0), p(B, s0), p(B, s1), p(A, r1)]; q.push(q[0]); return [q]; };
      const pieces = (x0, x1, span) => { if (x1 - x0 < 0.05) return; const flat = Math.abs(hAt(x0) - hAt(x1)) < 0.02 && Math.abs(hAt((x0 + x1) / 2) - hAt(x0)) < 0.02, n = Math.max(1, Math.ceil((x1 - x0) / (flat ? 2 : 0.6))), st = (x1 - x0) / n;
        // neighbours share the same cut line across the road: pieces that overlap flicker as dots on the banks
        let e0 = cutAt(x0);
        for (let j = 0; j < n; j++) { const dm = x0 + (j + 0.5) * st, h = hAt(dm), A = e0, B = e0 = cutAt(x0 + (j + 1) * st), w = wAt(dm); if (h <= 0) continue;
          const E = (k, m, b, t) => add(k, strip(A, B, -A.w - m, A.w + m, -B.w - m, B.w + m), b, t); // the full width, tapering
          const Q = (k, r0, r1, b, t) => add(k, strip(A, B, Math.min(r0, r1), Math.max(r0, r1)), b, t);
          const S = (k, r0, r1, b, t) => { const a = Math.sign(r0) * A.w - Math.sign(r0) * w, c = Math.sign(r0) * B.w - Math.sign(r0) * w; add(k, strip(A, B, Math.min(r0, r1) + a, Math.max(r0, r1) + a, Math.min(r0, r1) + c, Math.max(r0, r1) + c), b, t); }; // along the edge
          if (span) { E('bf', -0.05, Math.max(0, h - DEPTH), h - 0.25); if (h > DEPTH) E('bv', 0.03, h - DEPTH, h - DEPTH + 0.14); } else if (h > 0.5) { const f = cutAt(Math.max(0, x0 + j * st - 0.05)), t = cutAt(Math.min(L, x0 + (j + 1) * st + 0.05)); add('be', strip(f, t, -f.w - 0.15, f.w + 0.15, -t.w - 0.15, t.w + 0.15), 0, h - 0.25); } // a little into its neighbours: no seams on the bank
          // the asphalt is a sheet without side walls that runs on a little under the next, higher piece. The walls of the
          // small steps are shaded darker than the road and covered the ramps in a dotted pattern
          const up = hAt(dm + 0.1) >= hAt(dm - 0.1) ? 1 : -1, low = Math.max(0, hAt(dm - up * st)), run = Math.max(0, Math.min(L, x0 + (up > 0 ? j + 1 : j) * st + up * 0.6)), X = flat ? null : cutAt(run);
          if (low > H) E('bd', 0, Math.max(0, h - 0.25), Math.max(h - 0.24, low - 0.08));
          const a = up > 0 || !X ? A : X, b2 = up > 0 && X ? X : B; add('bd', strip(a, b2, -a.w, a.w, -b2.w, b2.w), h, h);
          for (const z of me.side || []) { if (dm < z.a || dm > z.b || h < 0.4 || !free(dm, z.sg * z.o, h)) continue; const g = z.sg, V = (k, i, o, b, t, a = A, c = B) => add(k, strip(a, c, Math.min(g * i(a), g * o(a)), Math.max(g * i(a), g * o(a)), Math.min(g * i(c), g * o(c)), Math.max(g * i(c), g * o(c))), b, t), wi = e => e.w, wo = e => Math.max(e.w + 1.5, z.o);
            if (span) V('bf', wi, wo, Math.max(0, h - 0.7), h - 0.25); else if (h > 0.5) V('be', e => e.w - 0.1, e => wo(e) + 0.15, 0, h - 0.25);
            if (low > H) V('bm', wi, wo, Math.max(0, h - 0.25), Math.max(h - 0.24, low - 0.03)); V('bm', wi, wo, h + 0.05, h + 0.05, a, b2);
            if (h > 1) V('br', e => wo(e) - 0.16, e => wo(e) - 0.04, h + 0.97, h + 1.1); }
          const tall = Math.min(0.85, (h - 0.6) * 0.9); if (tall > 0.05) rails((k, r0, r1, b, t) => { if (!free(dm, (r0 + r1) / 2, h)) return; if (flat || k !== 'bb') return S(k, r0, r1, b, t);
            S(k, r0, r1, b, Math.max(b, t - 0.14)); const g = Math.sign(r0), i = Math.min(r0 * g, r1 * g) - w, o = Math.max(r0 * g, r1 * g) - w; add(k, strip(a, b2, g * (a.w + (g > 0 ? i : o)), g * (a.w + (g > 0 ? o : i)), g * (b2.w + (g > 0 ? i : o)), g * (b2.w + (g > 0 ? o : i))), t, t); }, h, w, tall); // the top is a sheet like the asphalt, or every small step shows as a dark line
          const pk = dash => (k, r0, r1, b) => { if (Math.max(Math.abs(r0), Math.abs(r1)) < w - 0.3 && free(dm, (r0 + r1) / 2, h, dash)) Q(k, r0, r1, b, b + 0.03); };
          paintAt(pk(false), h); if (dashOn(dm)) dashAt(pk(true), h); } };
      pieces(xA, d0, false); pieces(d0, mA, true); pieces(mB, d1, true); pieces(d1, xB, false);
      // two bridges side by side with a narrow slit between them: a concrete median closes it. The shape is what a small
      // closing (grow 2 m, shrink 2 m) of the decks adds, so it can never lie on the lanes
      const later = others.filter(o => geo.indexOf(o) > mine);
      if (later.length) { const n = Math.max(1, Math.ceil((xB - xA) / 2.4)), st = (xB - xA) / n, N = new Set(), ok = [];
        for (let j = 0; j < n; j++) { const d = xA + (j + 0.5) * st, h = hAt(d); ok[j] = false; if (h < 0.4) continue; const e = cutAt(d);
          for (const sg of [1, -1]) for (const o of spot([e.c[0] + e.n[0] * sg * e.w, e.c[1] + e.n[1] * sg * e.w], 4)) if (later.includes(o.g) && Math.abs(o.gap) < 4 && Math.abs(o.h - h) < 1 && o.h > 0) { N.add(o.g); ok[j] = true; } }
        if (N.size) { const U = union([].concat(foot(me), ...[...N].map(foot))), F = diff(offClosed(offClosed(U, 2), -2), offClosed(U, 0.02)).filter(r => Math.abs(C.Clipper.Area(r)) > 0.15 * SC * SC);
          if (F.length) for (let j = 0; j < n;) { if (!ok[j]) { j++; continue; } const h = hAt(xA + (j + 0.5) * st); let k = j + 1; while (k < n && k - j < 25 && ok[k] && Math.abs(hAt(xA + (k + 0.5) * st) - h) < 0.02) k++;
            const l = sub(xA + j * st, xA + k * st); j = k; if (l.length < 2) continue; const w = hw + 2.6, cell = union([ccw(P0(offset(l, w).concat(offset(l, -w).reverse())))]);
            for (const pg of polys(inter(F, cell))) add('bm', pg, Math.max(0, h - 1), h + 0.2); } } }
      // what kind of bridge this is, from OpenStreetMap's bridge:structure (beam when not tagged)
      let kind = 'beam';
      if (types && types.length) { const m = at((d0 + d1) / 2).c; let bd = 12;
        for (const b of types) for (let i = 0; i + 1 < b.c.length; i++) { const pr = proj(m, b.c[i], b.c[i + 1]); if (pr.d < bd) { bd = pr.d; kind = b.t; } } }
      if (/suspension/.test(kind)) kind = 'suspension'; else if (/cable/.test(kind)) kind = 'cable'; else if (/arch/.test(kind)) kind = 'arch'; else if (/truss/.test(kind)) kind = 'truss'; else kind = 'beam';
      if (kind !== 'beam' && Lb > 20) superstructure(kind, at, d0, d1, Lb, top, hw, add, quad);
      // pieces for the car: height above the road slab wherever the deck or a ramp is
      for (let n = Math.max(1, Math.ceil((xB - xA) / 1.5)), st = (xB - xA) / n, j = 0; j < n; j++) {
        const dm = xA + (j + 0.5) * st, h = hAt(dm), { c, u } = at(dm);
        meta.push([...toLL(c), +u[0].toFixed(3), +u[1].toFixed(3), +(st / 2).toFixed(2), +wAt(dm).toFixed(2), +Math.max(0, h - H).toFixed(2), +((Math.max(H, hAt(dm + st / 2)) - Math.max(H, hAt(dm - st / 2))) / st).toFixed(4), mine, dm >= d0 && dm <= d1 ? 1 : 0]);
      }
    });
    return { out, meta }; };
    // the course of every span, for its name (and to keep street names from below it out of the way)
    const names = geo.map(g => ({ c: g.bp.map(toLL), h: +g.top.toFixed(1), w: +g.hw.toFixed(1), cls: g.s.cls, L: Math.round(g.Lb) }));
    return { ends, spans, ground, names, draw, gone };
  }

  // a low river bridge: a concrete walkway along both edges of the road (a narrow edge on a highway) with a barrier on its
  // outside. Taken from the outline of the finished road, so it follows its real width and never crosses a lane
  function flatRails(FL, SA, R, paths, bpaths) {
    const walk = [], wall = []; if (!FL.length) return { walk, wall };
    // a sidewalk that is mapped at its own place beside such a bridge is on the same bridge: the deck reaches out to it, with the
    // barrier behind it, and no strip lies on the water beside the bridge (Martin, 2026-12-31, Rue Saint-Pierre in Drummondville)
    const PS = [], far = []; let deck = [];
    for (const [ls, br] of [[paths || [], false], [bpaths || [], true]]) for (const l of ls) for (let i = 0; i + 1 < l.length; i++) PS.push([l[i], l[i + 1], br]);
    if (PS.length) for (const s of FL) { const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]); if (L < 1) continue; const u = [(s.b[0] - s.a[0]) / L, (s.b[1] - s.a[1]) / L], v = [u[1], -u[0]], hw = halfW(s.cls, s.one, s.ramp);
      const mine = PS.filter(([a, b]) => Math.max(a[0], b[0]) > Math.min(s.a[0], s.b[0]) - 14 && Math.min(a[0], b[0]) < Math.max(s.a[0], s.b[0]) + 14 && Math.max(a[1], b[1]) > Math.min(s.a[1], s.b[1]) - 14 && Math.min(a[1], b[1]) < Math.max(s.a[1], s.b[1]) + 14); if (!mine.length) continue;
      const M = 12, n = Math.ceil(L), at = (d, r) => [s.a[0] + u[0] * d + v[0] * r, s.a[1] + u[1] * d + v[1] * r];
      for (const sg of [1, -1]) { const o = []; let hit = 0, all = 0;
        for (let k = -M; k <= n + M; k++) { const c = at(k, 0), inside = k >= 0 && k <= n; let f = 0;
          for (const [a, b, br] of mine) { if (!inside && !br) continue; const ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey); if (l < 0.3 || Math.abs(ex * u[0] + ey * u[1]) / l < 0.94) continue; const pr = proj(c, a, b); if (pr.t < -0.01 || pr.t > 1.01) continue;
            const r = ((a[0] + ex * pr.t - c[0]) * v[0] + (a[1] + ey * pr.t - c[1]) * v[1]) * sg; if (r > hw - 1 && r < hw + 8) f = Math.max(f, r); }
          o.push(f); if (inside) { all++; if (f) hit++; } }
        if (hit < all * 0.7) continue; const q = o.filter(Boolean).sort((a, b) => a - b), r = Math.max(hw + 1.5, q[Math.floor(q.length * 0.8)] + 1.2); let k0 = M, k1 = M + n; while (k0 > 0 && (o[k0 - 1] || o[k0 - 2])) k0--; while (k1 < o.length - 1 && (o[k1 + 1] || o[k1 + 2])) k1++; k0 -= M; k1 -= M;
        const quad = (r0, r1) => ccw(P([at(k0, r0 * sg), at(k1, r0 * sg), at(k1, r1 * sg), at(k0, r1 * sg)])); deck.push(quad(0, r)); far.push(quad(r - 0.35, r)); } }
    if (deck.length) deck = diff(union(deck), SA);
    const disc = circle(R - 2);
    for (const big of [false, true]) { const l = FL.filter(s => (W[s.cls][2] === 0 || s.ramp) === big); if (!l.length) continue;
      const w = big ? 0.6 : 1.5, n = new Map(), cut = []; for (const s of l) { const h = halfW(s.cls, s.one, s.ramp) + 5; cut.push(...offOpen([P([s.a, s.b])], h, true)); for (const [k, p] of [[s.ka, s.a], [s.kb, s.b]]) { const o = n.get(k) || n.set(k, { p, h, c: 0 }).get(k); o.c++; } }
      for (const { p, h, c } of n.values()) if (c > 1) cut.push(circle(h, 24)[0].map(q => ({ X: q.X + Math.round(p[0] * SC), Y: q.Y + Math.round(p[1] * SC) }))); // the wedge in a bend
      const zone = inter(union(cut), disc); if (!zone.length) continue; const grown = offClosed(SA, w);
      walk.push(...inter(diff(grown, SA), zone)); wall.push(...inter(diff(grown, offClosed(SA, w - 0.35)), zone)); }
    if (deck.length) { const w = inter(union(walk.concat(deck)), disc), b = inter(diff(union(diff(wall, deck).concat(far)), SA), disc); return { walk: w, wall: b }; }
    return { walk, wall };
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
  // Train lines climb slowly, so each bridge gets a long embankment (up to 90 m), but only as far as the map really has
  // tracks there: it used to run straight on into nowhere (La Ronde's monorail got a stub of railway across the ground).
  // A monorail is a slim beam on columns: no track bed, no sleepers, no embankment.
  // On top: ballast, sleepers and the two steel rails (standard gauge, 1.435 m), low concrete parapets each side.
  function railDecks(rb, segs, rg, R, tops) {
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
    const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    // Two bridges on the same track, close together (one over each half of an avenue), are one line: each built alone sent its
    // slope through the other one. So a line follows its track from bridge to bridge, and stays up between them.
    const taken = new Set(), claim = new Map(), ready = [], near2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1.6,
      // the next piece of a track, also when a few metres are missing at the edge of a map square
      on2 = (p, h, d) => { const x = p[0] - h[0], y = p[1] - h[1], f = x * d[0] + y * d[1]; return f > -1.6 && f < 5 && Math.abs(x * d[1] - y * d[0]) < 1.2; };
    const RG = (rg || []).filter(g => Math.hypot(g.a[0] - g.b[0], g.a[1] - g.b[1]) > 1);
    for (const ln of lines) ln.len = ln.pts.reduce((t, p, i) => i ? t + Math.hypot(p[0] - ln.pts[i - 1][0], p[1] - ln.pts[i - 1][1]) : 0, 0);
    for (const first of lines) {
      if (taken.has(first) || first.len < 4) continue; taken.add(first);
      const mono = /monorail/.test(first.s.sub || ''), high = ln => (mono ? 5.6 : 6.8) * ln.s.layer, hw = mono ? 0.55 : 2.6;
      // is there another bridge on this track before both slopes would reach the ground?
      const ahead = (x, dd, cur) => { const s2 = new Set(); for (let far = 0; far < 185; ) { let nx = null, nd = 0.85, nq = null;
        if (far) for (const l of lines) if (l !== cur && !taken.has(l) && l.len >= 0.5 && (on2(l.pts[0], x, dd) || on2(l.pts[l.pts.length - 1], x, dd))) return true;
        for (const g of RG) { if (s2.has(g)) continue; for (const [p, q] of [[g.a, g.b], [g.b, g.a]]) { if (!on2(p, x, dd)) continue; const u = dir(p, q), c = u[0] * dd[0] + u[1] * dd[1] - (near2(p, x) ? 0 : 0.05); if (c > nd) { nd = c; nx = g; nq = q; } } }
        if (!nx || claim.has(nx)) return false; s2.add(nx); far += Math.hypot(nq[0] - x[0], nq[1] - x[1]); dd = dir(x, nq); x = nq; } return false; };
      // one way along the track: [point, span it belongs to or null, the piece of track], then how the line ends
      const grow = (from, to) => { const o = []; let here = to, d = dir(from, to), len = 0, cur = first, mine = [], on = false; const seen = new Set();
        for (;;) { const top = high(cur), full = Math.min(90, top / 0.09); if (mono || Math.hypot(here[0], here[1]) > R - 8) return { o, E: len, h: top, open: true };
          let best = null, bd = 0.85, bq = null, bl = null;
          for (const l of lines) { if (l === cur || l.len < 0.5) continue; const q = l.pts, n = q.length; for (const r of [0, 1]) { const p = r ? q[n - 1] : q[0], t = r ? q[n - 2] : q[1]; if (!on2(p, here, d)) continue; const u = dir(p, t), c = u[0] * d[0] + u[1] * d[1] - (near2(p, here) ? 0 : 0.05); if (c > bd) { bd = c; bl = l; best = null; bq = r; } } }
          for (const g of RG) { if (seen.has(g)) continue; for (const [p, q] of [[g.a, g.b], [g.b, g.a]]) { if (!on2(p, here, d)) continue; const u = dir(p, q), c = u[0] * d[0] + u[1] * d[1] - (near2(p, here) ? 0 : 0.05); if (c > bd) { bd = c; best = g; bl = null; bq = q; } } }
          if (bl) { if (taken.has(bl)) return { o, E: len, h: high(bl), open: true }; taken.add(bl); const q = bq ? bl.pts.slice().reverse() : bl.pts; for (let i = 1; i < q.length; i++) o.push([q[i], bl, null]); d = dir(q[q.length - 2], q[q.length - 1]); here = q[q.length - 1]; cur = bl; len = 0; continue; }
          if (!best) { if (len < 12) { o.length -= mine.length; return { o, E: 0, h: top, open: true }; } return { o, E: len, h: 0 }; }
          if (claim.has(best)) return { o, E: len, h: claim.get(best)(here), open: true }; // this track is already built by its neighbour
          seen.add(best); let l = Math.hypot(bq[0] - here[0], bq[1] - here[1]), q = bq; d = dir(here, bq); if (len === 0) { mine = []; on = ahead(here, d, cur); }
          let g = best; if (len + l > full && !on) { l = full - len; q = [here[0] + d[0] * l, here[1] + d[1] * l]; g = null; } // (a piece built only in part stays open to the line that comes from its other end)
          const e = [q, null, g]; o.push(e); mine.push(e); len += l; here = q;
          if (len >= full && !on) return { o, E: len, h: 0 }; } };
      const bp = first.pts, A = grow(bp[1], bp[0]), B = grow(bp[bp.length - 2], bp[bp.length - 1]), P = [], own = []; // own[i]: the span of the piece from P[i] to P[i + 1]
      for (let i = A.o.length - 1; i >= 0; i--) { P.push(A.o[i][0]); own.push([A.o[i][1], A.o[i][2]]); }
      bp.forEach((p, i) => { P.push(p); if (i < bp.length - 1) own.push([first, null]); }); for (const [q, l, g] of B.o) { P.push(q); own.push([l, g]); }
      const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      const L = cum[cum.length - 1], spans = []; own.forEach(([l], i) => { if (!l) return; const e = spans[spans.length - 1]; if (e && e.l === l) e.d1 = cum[i + 1]; else spans.push({ l, d0: cum[i], d1: cum[i + 1], top: high(l) }); });
      const raw = d => { let pr = null; for (const s of spans) { if (d < s.d0) { const x0 = pr ? pr.d1 : 0, h0 = pr ? pr.top : A.h; return h0 + (s.top - h0) * sm(Math.max(0, Math.min(1, (d - x0) / ((s.d0 - x0) || 1)))); } if (d <= s.d1) return s.top; pr = s; }
        return pr.top + (B.h - pr.top) * sm(Math.min(1, (d - pr.d1) / ((L - pr.d1) || 1))); };
      const where = q => { let bd = 1e9, bx = 0; for (let i = 0; i < P.length - 1; i++) { const l = cum[i + 1] - cum[i] || 1, t = Math.max(0, Math.min(1, ((q[0] - P[i][0]) * (P[i + 1][0] - P[i][0]) + (q[1] - P[i][1]) * (P[i + 1][1] - P[i][1])) / (l * l))), e = Math.hypot(P[i][0] + (P[i + 1][0] - P[i][0]) * t - q[0], P[i][1] + (P[i + 1][1] - P[i][1]) * t - q[1]); if (e < bd) { bd = e; bx = cum[i] + t * l; } } return bx; };
      for (const [, g] of own) if (g) claim.set(g, q => raw(where(q)));
      ready.push({ P, cum, L, spans, raw, mono, hw, A, B });
    }
    // tracks side by side share one bridge and one bank: the same height, and no wall between them (not two bridges one above the other)
    const grid = new Map(), cellOf = (x, y) => Math.floor(x / 12) + ',' + Math.floor(y / 12);
    const walker = (P, cum) => { let seg = 0; return d => { while (seg < cum.length - 2 && cum[seg + 1] < d) seg++; while (seg > 0 && cum[seg] > d) seg--;
      const a = P[seg], b = P[seg + 1], sl = cum[seg + 1] - cum[seg] || 1, u = [(b[0] - a[0]) / sl, (b[1] - a[1]) / sl], t = (d - cum[seg]) / sl;
      return { c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, n: [u[1], -u[0]] }; }; };
    for (const r of ready) { r.at = walker(r.P, r.cum); r.peak = Math.max(...r.spans.map(s => s.top)); if (!r.mono) for (let d = 0; d <= r.L; d += 2) { const { c, u } = r.at(d), k = cellOf(c[0], c[1]); (grid.get(k) || grid.set(k, []).get(k)).push([c[0], c[1], u[0], u[1], r.raw(d), r]); } }
    const beside = (r, { c, u, n }, f) => { const X = Math.floor(c[0] / 12), Y = Math.floor(c[1] / 12); for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) for (const q of grid.get(x + ',' + y) || []) { if (q[5] === r || q[5].peak !== r.peak || Math.abs(q[2] * u[0] + q[3] * u[1]) < 0.9) continue; const dx = q[0] - c[0], dy = q[1] - c[1]; if (Math.abs(dx * u[0] + dy * u[1]) > 1.3) continue; f(dx * n[0] + dy * n[1], q[4]); } };
    for (const r of ready) {
      const { P, cum, L, spans, raw, mono, hw, at, A, B } = r, inSpan = d => spans.find(s => d >= s.d0 && d <= s.d1);
      const hAt = d => { let h = raw(d); if (mono || inSpan(d)) return h; const own = h; beside(r, at(d), (e, hn) => { const w = Math.min(1, Math.max(0, (9 - Math.abs(e)) / 3)); h = Math.max(h, own + (hn - own) * w); }); return h; };
      if (!mono) for (let d = 0; d <= L; d += 6) { const q = toLL(at(d).c); tops.push([q[0], q[1], +hAt(d).toFixed(2)]); } // the height of the track, for the 3D train (train.js)
      const quad = (d, f, r0, r1) => { const { c, u, n } = at(d); const Q = (ff, r) => [c[0] + u[0] * ff + n[0] * r, c[1] + u[1] * ff + n[1] * r]; return [Q(-f, r0), Q(f, r0), Q(f, r1), Q(-f, r1)]; };
      const sub = (x0, x1) => { const o = []; for (let i = 0; i < P.length - 1; i++) { const a0 = cum[i], a1 = cum[i + 1]; if (a1 < x0 || a0 > x1) continue;
        const pt = x => [P[i][0] + (P[i + 1][0] - P[i][0]) * (x - a0) / ((a1 - a0) || 1), P[i][1] + (P[i + 1][1] - P[i][1]) * (x - a0) / ((a1 - a0) || 1)];
        const push = q => { const l = o[o.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) o.push(q); };
        if (!o.length) push(pt(Math.max(x0, a0))); push(pt(Math.min(x1, a1))); } return o; };
      const band = (line, r0, r1) => offset(line, r1).concat(offset(line, r0).reverse());
      const track = (k, r0, r1, b, h, x0, x1) => { const ln = sub(x0, x1); if (ln.length > 1) add(k, band(ln, r0, r1), b, h); };
      for (const { d0, d1, top } of spans) { const Lb = d1 - d0;
        if (mono) { track('bf', -hw, hw, top - 1.2, top, d0, d1); track('br', -hw + 0.12, hw - 0.12, top, top + 0.06, d0, d1);
          for (let n = Math.max(1, Math.round(Lb / 18)), i = 0; i <= n; i++) for (const sh of [0, 2, -2, 4, -4]) { const d = Math.max(d0 + 0.4, Math.min(d1 - 0.4, d0 + Lb * i / n + sh)); if (onRoad(at(d).c)) continue; add('bc', quad(d, 0.35, -0.35, 0.35), 0, top - 1.2); break; }
          continue; }
        // the span: girders, ballast deck, parapets on the outside only, a thin violet line like the road bridges
        track('bf', -hw + 0.1, hw - 0.1, top - 1.6, top - 0.35, d0, d1);
        track('bv', -hw, hw, top - 1.6, top - 1.46, d0, d1);
        track('bd', -hw, hw, top - 0.35, top, d0, d1);
        const nb = Math.max(1, Math.ceil(Lb / 3)), free = [[], []]; for (let i = 0; i < nb; i++) { let l = true, g = true; beside(r, at(d0 + Lb * (i + 0.5) / nb), (e, hn) => { if (Math.abs(hn - top) > 1.5) return; if (e > 0 && e < 6.5) g = false; if (e < 0 && e > -6.5) l = false; }); free[0].push(l); free[1].push(g); }
        for (const [sg, fr] of [[1, free[0]], [-1, free[1]]]) for (let i = 0; i < nb; i++) { if (!fr[i]) continue; let j = i; while (j < nb && fr[j]) j++; track('bb', sg * (hw - 0.3), sg * hw, top, top + 0.7, d0 + Lb * i / nb, d0 + Lb * j / nb); i = j; }
        for (const [x, on] of [[d0, d0 > 0.5], [d1 - 0.9, d1 < L - 0.5]]) if (on) track('bc', -hw, hw, 0, top - 0.35, x, x + 0.9); // abutments
        // piers between the roads below, every ~22 m
        const np = Math.max(0, Math.ceil(Lb / 22) - 1);
        for (let i = 0; i < np; i++) { const dd = d0 + Lb * (i + 1) / (np + 1);
          for (const sh of [0, 2, -2, 4, -4, 6, -6]) { const d = dd + sh; if (d < d0 + 3 || d > d1 - 3) continue; const { c } = at(d); if (onRoad(c)) continue;
            add('bc', quad(d, 0.6, -hw + 0.4, hw - 0.4), 0, top - 1.6); break; } }
        // sleepers every 65 cm under two continuous steel rails
        for (let d = d0 + 0.3; d < d1 - 0.2; d += 0.65) add('bc', quad(d, 0.12, -1.3, 1.3), top, top + 0.1);
        for (const r of [0.72, -0.72]) track('br', r - 0.04, r + 0.04, top + 0.1, top + 0.25, d0, d1);
      }
      if (mono) continue;
      // embankments: earth under a ballast bed, sleepers and rails, in short pieces that each rise a little
      for (let i = 0; i <= spans.length; i++) { const x0 = i ? spans[i - 1].d1 : 0, x1 = i < spans.length ? spans[i].d0 : L; if (x1 - x0 < 0.3) continue; const n = Math.max(1, Math.ceil((x1 - x0) / 1.5)), st = (x1 - x0) / n;
        for (let j = 0; j < n; j++) { const dm = x0 + (j + 0.5) * st, h = hAt(dm); if (h < 0.15) continue; const f = st / 2 + 0.03;
          if (h > 0.5) { if (h > 3.6 && onRoad(at(dm).c)) add('bf', quad(dm, f, -hw + 0.1, hw - 0.1), h - 1.6, h - 0.35); else add('be', quad(dm, f, -hw - 1.2, hw + 1.2), 0, h - 0.35); } // never a wall of earth across a street
          add('bd', quad(dm, f, -hw, hw), Math.max(0, h - 0.35), h);
          add('bc', quad(dm, 0.12, -1.3, 1.3), h, h + 0.1);
          for (const r of [0.72, -0.72]) add('br', quad(dm, f, r - 0.04, r + 0.04), h + 0.1, h + 0.25); } }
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
        if (a.s === b.s || a.s.met && a.s.met.has(b.s)) continue; // their kerbs already go on without a step
        // a street that splits into its two directions: each direction starts beside the middle, only the outer kerbs have to meet
        const split = LG && a.s.one !== b.s.one && ends.filter(e => e.s.one && !e.s.ramp && e.s.known).length === 2 && ends.filter(e => !e.s.one).length === 1; if (split && a.s.one) continue;
        const e0 = split && (b.end > 0 ? b.s.s[0] : b.s.s[b.s.s.length - 1]), t0 = split && (a.end > 0 ? a.s.s[0] : a.s.s[a.s.s.length - 1]), aside = split ? Math.hypot(e0[0] - t0[0], e0[1] - t0[1]) : 0;
        if (endW(a) - endW(b) - aside < 0.4) continue;
        const u = outDir(a), v = outDir(b); if (u[0] * v[0] + u[1] * v[1] > -0.82) continue;
        const s = b.s, l = s.s, n = l.length, more = endW(a) - aside - s.hw, len = Math.min(n - 1, Math.max(6, Math.round(more * 6))); if (len < 2) continue;
        s.ex = s.ex || new Array(n).fill(0);
        for (let j = 0; j <= len; j++) { const i = b.end > 0 ? j : n - 1 - j, t = 1 - j / len; s.ex[i] = Math.max(s.ex[i], more * t * t * (3 - 2 * t)); }
        const lo = b.end > 0 ? 0 : n - 1 - len, seg = l.slice(lo, lo + len + 1), ex = s.ex.slice(lo, lo + len + 1);
        s.strip = union(s.strip.concat(union([P(offset(seg, s.hw, ex).concat(offset(seg, -s.hw, ex).reverse()))])));
        const p = a.end > 0 ? a.s.s[0] : a.s.s[a.s.s.length - 1], h = endW(a) + 1, q = (f, r) => [p[0] - u[0] * f - u[1] * r, p[1] - u[1] * f + u[0] * r]; // the round end goes
        a.s.strip = diff(a.s.strip, union([P([q(0.1, -h), q(h, -h), q(h, h), q(0.1, h)])]));
      }
      // the two directions leave their street at an angle: between the square ends a notch and a small bump stayed in the kerb
      if (LG && !through.length && ends.length > 2 && ends.filter(e => !e.s.one).length === 1) { const a = ends.find(e => !e.s.one), u = outDir(a), o = ends.filter(e => e !== a && e.s.one && !e.s.ramp && (v => u[0] * v[0] + u[1] * v[1] < -0.82)(outDir(e)));
        if (o.length === 2) { const p = a.end > 0 ? a.s.s[0] : a.s.s[a.s.s.length - 1], disc = r => { const c = []; for (let k = 0; k < 32; k++) c.push([p[0] + Math.cos(k * Math.PI / 16) * r, p[1] + Math.sin(k * Math.PI / 16) * r]); return [ccw(P(c))]; }, w = endW(a);
          const U = inter(union([a, ...o].flatMap(e => e.s.strip)), disc(w + 22)); a.s.strip = union(a.s.strip.concat(inter(offClosed(offClosed(U, 12), -12), disc(w + 6)))); } }
    }
  }

  // ---------- the road surface ----------
  let QUIET = false; // inside a measured city
  function compute(msg) { QUIET = !!msg.quiet;
    C = self.ClipperLib;
    o0 = msg.o; kx = 111320 * Math.cos(o0[1] * Math.PI / 180);
    const R = msg.radius; laneData(msg.lanes);
    const col = collect(msg.feats, R);
    const FL = lowBridges(col, msg.feats, R); col.push(...FL); // low river bridges: ordinary road from here on
    const D = decks(col.br, col, (msg.bs || []).map(b => ({ t: b.t, c: b.c.map(q => toM(q[0], q[1])) })), R, [...(msg.walks || []), ...(msg.bwalks || [])].map(l => l.map(q => toM(q[0], q[1])))); // before the network splits and joins the ground segments
    const RAILS = [], TOPS = []; try { RAILS.push(...railDecks(col.rb, col, col.rg, R, TOPS)); } catch (e) { /* a rail bridge never stops the roads */ }
    const { chains, nodes } = network(col);
    const S = strokes(chains, nodes).filter(s => s.pts.length > 1);
    S.forEach(s => { s.hw = halfW(s.cls, s.one, s.ramp); s.w = s.hw * 2; s.rank = W[s.cls][2]; s.sm = smooth(s.pts); s.s = LG ? even(s.sm) : dense(s.sm, 1); s.bb = bbox(s.s); });
    const X = (s, c, u) => S.find(t => t !== s && t.rank < 5 && c[0] > t.bb[0] - 14 && c[0] < t.bb[2] + 14 && c[1] > t.bb[1] - 14 && c[1] < t.bb[3] + 14 && t.sm.some((b, i) => { if (!i) return false; const a = t.sm[i - 1], ex = b[0] - a[0], ey = b[1] - a[1]; return Math.abs(ex * u[1] - ey * u[0]) > 0.5 * Math.hypot(ex, ey) && proj(c, a, b).d < 14; }));
    S.forEach(s => profile(s, X));
    if (LG) real(S, msg.kerbs, col.br.flatMap(b => [b.a, b.b]), D.ground);
    if (LG && msg.kerbs && msg.kerbs.length) meet(S, col.br.flatMap(b => [b.a, b.b]), true);
    if (LG && msg.kerbs && msg.kerbs.length) meet(S, col.br.flatMap(b => [b.a, b.b]));
    if (msg.quiet) for (const s of S) if (s.cls === 'minor' && s.runs) s.runs = s.runs.map(r => !r.sp.one && r.sp.n <= 2 && !r.sp.bare && !(s.real && r.sp.lw && r.sp.seen) ? { ...r, sp: { ...r.sp, bare: true } } : r); // small streets have no centre line in a measured city unless one was seen
    if (LG) apart(S, col.br.filter(b => b.one).flatMap(b => [b.a, b.b]));
    S.forEach(s => {
      s.cr = s.ramp ? Math.max(s.rank, 4) : s.rank; // a ramp never cuts the lane lines of the road it joins or leaves
      s.strip = offOpen([P(s.sm)], s.hw);
      if (s.ex && s.ex.some(v => v > 0.05)) { const more = []; for (let i = 0; i < s.s.length - 1; i += 150) { const seg = s.s.slice(i, i + 152), ex = s.ex.slice(i, i + 152); if (seg.length > 1) more.push(ccw(P(slimLine(offset(seg, s.hw, ex)).concat(slimLine(offset(seg, -s.hw, ex)).reverse())))); } s.strip = union(s.strip.concat(more)); } });
    if (LG) flare(S);
    joins(S); S.forEach(s => { s.strip = slim(s.strip); });
    // the half width of the ground road at a point, for a road running in direction u
    const groundW = (p, u) => { let bd = 3, w = 0; for (const s of S) { if (p[0] < s.bb[0] - 3 || p[0] > s.bb[2] + 3 || p[1] < s.bb[1] - 3 || p[1] > s.bb[3] + 3) continue;
      for (let i = 0; i + 1 < s.s.length; i++) { const a = s.s[i], b = s.s[i + 1]; if (Math.abs(a[0] - p[0]) > 6 || Math.abs(a[1] - p[1]) > 6) continue; const pr = proj(p, a, b); if (pr.d >= bd) continue;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; if (Math.abs((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / l < 0.8) continue; bd = pr.d; w = hwAt(s, i); } } return w; };
    const DK = D.draw(groundW); DK.out.push(...RAILS);
    bridgeEnds(S, D.ends);
    const disc = circle(R);
    // 1. asphalt: every road widened with round joins, merged into one surface, then a small closing (grow 1.5 m,
    //    shrink 1.5 m) rounds the kerb corners at junctions and removes notches without filling real medians
    const ring0 = (t, r, n = 40) => { const c = toM(t[0], t[1]), o = []; for (let k = 0; k < n; k++) o.push([c[0] + Math.cos(k * 2 * Math.PI / n) * r, c[1] + Math.sin(k * 2 * Math.PI / n) * r]); return ccw(P(o)); };
    const TURNS = msg.turns || [], ISLES = TURNS.filter(t => t[3]).map(t => ring0(t, t[3])); // the round turning space at the end of a dead-end street (kerbs.js)
    let ISL = [];
    let A = union([].concat(...S.map(s => s.strip), TURNS.map(t => ring0(t, t[2]))));
    A = slim(offClosed(slim(offClosed(A, 1.5)), -1.5));
    // street corners (two-way roads) get a wider kerb radius, like a real 3-4 m corner; divided roads keep the small
    // one so the gap between their two carriageways stays a median
    const twoWay = S.filter(s => !s.one).map(s => s.strip);
    if (twoWay.length) A = union(A.concat(offClosed(offClosed(slim(union([].concat(...twoWay))), 3), -3))); A = slim(A);
    if (ISLES.length) A = diff(A, ISLES);
    // 2. medians between the two carriageways of a divided road: filled, so no kerb walls run down the middle
    const one = S.filter(s => s.one && s.rank <= 3);
    let Mfill = []; const pairs = [];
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
      if (tot && hit / tot >= 0.4) { const r = gap / 2 + 1, f = offClosed(offClosed(union(a.strip.concat(b.strip)), r), -r); Mfill = Mfill.concat(f); pairs.push({ a, b, f, bb: [Math.min(a.bb[0], b.bb[0]), Math.min(a.bb[1], b.bb[1]), Math.max(a.bb[2], b.bb[2]), Math.max(a.bb[3], b.bb[3])] }); }
    }
    let M = Mfill.length ? diff(union(Mfill), A) : [];
    // where two divided roads cross, the middle of the junction is open asphalt: no piece of median (a loose bit of kerb
    // right where the cars cross) between the two pairs of carriageways
    const course = (s, p) => { let bd = 1e9, bi = 0; for (let m = 0; m < s.s.length; m += 2) { const d = Math.hypot(s.s[m][0] - p[0], s.s[m][1] - p[1]); if (d < bd) { bd = d; bi = m; } } const u = s.s[Math.max(0, bi - 3)], v = s.s[Math.min(s.s.length - 1, bi + 3)], l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[0] - u[0]) / l, (v[1] - u[1]) / l]; };
    const open = [];
    if (M.length) for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
      const p = pairs[i], q = pairs[j]; if (p.a === q.a || p.a === q.b || p.b === q.a || p.b === q.b || !near(p.bb, q.bb, 0)) continue;
      for (const ring of inter(p.f, q.f)) {
        if (C.Clipper.Area(ring) < SC * SC) continue;
        const c = ring.reduce((t, v) => [t[0] + v.X / ring.length / SC, t[1] + v.Y / ring.length / SC], [0, 0]), u = course(p.a, c), v = course(q.a, c);
        if (Math.abs(u[0] * v[0] + u[1] * v[1]) < 0.82) open.push(ring);
      }
    }
    if (open.length) { M = diff(M, open); A = slim(union(A.concat(open))); }
    M = M.filter(r => Math.abs(C.Clipper.Area(r)) > 4 * SC * SC); // drop slivers
    // a crumb of median alone on the asphalt, where the two directions almost touch: asphalt too
    { const crumb = M.filter(r => Math.abs(C.Clipper.Area(r)) < 30 * SC * SC && C.Clipper.Area(r) > 0 && diff(offClosed([r], 0.3), A.concat([r])).reduce((t, q) => t + C.Clipper.Area(q), 0) < 0.6 * SC * SC); if (crumb.length) { M = M.filter(r => !crumb.includes(r)); A = slim(union(A.concat(crumb))); } }
    // the opening in a divided road, where the two directions of a divided side street go through: open asphalt between
    // them too, no small island
    { const ways = S.filter(s => s.one), isle = M.filter(r => { const ar = C.Clipper.Area(r) / SC / SC; if (ar <= 0 || ar > 150) return false;
        const c = r.reduce((t, v) => [t[0] + v.X / r.length / SC, t[1] + v.Y / r.length / SC], [0, 0]), pr = pairs.find(p => near(p.bb, [c[0], c[1], c[0], c[1]], 0) && inter(p.f, [r]).reduce((t, q) => t + C.Clipper.Area(q), 0) > 0.8 * ar * SC * SC); if (!pr) return false;
        const d = course(pr.a, c), side = [0, 0]; for (const s of ways) { if (s === pr.a || s === pr.b || !near(s.bb, [c[0], c[1], c[0], c[1]], 16)) continue;
          let bd = 16, bp = null; for (const q of s.s) { const w = Math.hypot(q[0] - c[0], q[1] - c[1]); if (w < bd) { bd = w; bp = q; } } if (!bp) continue;
          const t = course(s, c), x = d[0] * t[1] - d[1] * t[0], along = (bp[0] - c[0]) * d[0] + (bp[1] - c[1]) * d[1]; if (Math.abs(x) > 0.57 && Math.abs(along) > 1.5 && [pr.a, pr.b].every(w => s.s.some(q => w.s.some(v => Math.hypot(v[0] - q[0], v[1] - q[1]) < 3)))) side[along > 0 ? 1 : 0] = Math.sign(x); }
        return side[0] * side[1] < 0 && diff(offClosed([r], 0.3), A.concat([r])).reduce((t, q) => t + C.Clipper.Area(q), 0) < 0.6 * SC * SC; });
      if (isle.length) { M = M.filter(r => !isle.includes(r)); A = slim(union(A.concat(isle))); } }
    // the middle strips as they really are (kerbs.js): where they start, open and end, and whether grass grows on them. Not
    // where a road of today runs: that one was built after the survey
    // Where the survey has no strip the ground between the two directions is as wide as the map says: from about 6 m on it is grass, not concrete
    let MG = []; const M0 = M, wide = () => { const w = M.filter(r => C.Clipper.Area(r) > 0 && offClosed([r], -3).length); if (!w.length) return; const g = inter(w, M), near = MG; M = diff(M, w); MG = union(g.concat(near)); if (!near.length) return; const f = inter(offClosed(offClosed(MG, 1.7), -1.7), M0); if (f.length) { MG = union(MG.concat(f)); A = slim(diff(A, f)); M = diff(M, f); } };
    if (msg.isles && msg.isles.length) {
      const ring = t => ccw(P(t.c.map(q => toM(q[0], q[1])))), today = union(S.flatMap(s => s.one && s.rank < 5 ? offOpen([P(s.s)], 1.4) : s.rank < 5 ? s.strip : offOpen([P(s.s)], 1.4)));
      const cut = k => { const r = msg.isles.filter(t => t.g === k).map(ring); return r.length ? diff(union(r), today).filter(q => C.Clipper.Area(q) > 6 * SC * SC) : []; };
      const g = cut(1), b = cut(0), I = union(g.concat(b)); if (I.length) {
        // what was drawn as a strip there and is not one is asphalt: all of it where the survey saw most of the strip, else what lies right around
        const by = offClosed(I, 1.5), road = []; for (const r of M) if (C.Clipper.Area(r) > 0) { const w = inter([r], I).reduce((t, q) => t + C.Clipper.Area(q), 0); if (w > 0.45 * C.Clipper.Area(r)) road.push(...inter([r], M)); }
        if (M.length) { road.push(...inter(M, by)); M = diff(M, union(road.concat(I))); const left = M.filter(r => { const q = C.Clipper.Area(r) / SC / SC; return q > 0 && (q < 8 || q < 70 && inter(offClosed([r], 0.4), by).length); }); if (left.length) { road.push(...left); M = diff(M, left).filter(r => Math.abs(C.Clipper.Area(r)) > SC * SC); } }
        A = slim(diff(union(A.concat(road)), I)); MG = g; wide(); if (b.length) { M = union(M.concat(b)); MG = diff(MG, b); } ISL = I; } }
    if (!MG.length && M === M0) wide();
    let SA = slim(inter(union(A.concat(M, MG)), disc)), LOT = [];
    // parking lots (lots.js): one paved surface, so its lanes have no kerbs of their own. A strip of ground stays between a
    // lot and the street, except where a lane goes through and where the stalls lie along the street itself
    const stalls = [];
    if (msg.lots && msg.lots.length) {
      const a = [], b = [];
      for (const l of msg.lots) { const [o, ...isles] = l.c.map(r => P(r.slice(0, -1).map(q => toM(q[0], q[1])))); if (l.k === 1) continue; const g = isles.length ? diff([ccw(o)], isles.map(ccw)) : [ccw(o)];
        if (l.k === 3) { stalls.push(l.c[0].map(q => toM(q[0], q[1]))); b.push(...g); } else (l.k === 2 ? b : a).push(...g); }
      const main = S.filter(s => s.rank < 5), small = S.filter(s => s.rank === 5), street = main.length ? union([].concat(...main.map(s => s.strip))) : [];
      let L = a.length ? diff(inter(union(a), disc), street.length ? offClosed(street, 1.6) : []) : [];
      // a lane drawn along the very edge of its lot belongs to it: no sawtooth where it leaves and comes back
      if (L.length && small.length) { const lane = inter(union([].concat(...small.map(s => s.strip))), offClosed(L, 2.5)); if (lane.length) L = diff(union(L.concat(lane)), street); }
      if (b.length) L = union(L.concat(diff(inter(offClosed(union(b), 0.3), disc), street)));
      LOT = slim(offClosed(offClosed(L, 1), -1)).filter(r => Math.abs(C.Clipper.Area(r)) > 8 * SC * SC);
      if (LOT.length) { if (street.length) LOT = diff(LOT, A.length ? inter(A, offClosed(street, 0.05)) : []); A = diff(A, LOT); SA = slim(union(SA.concat(LOT))); if (M.length) M = diff(M, LOT); if (MG.length) MG = diff(MG, LOT); }
    }
    A = inter(A, disc); M = M.length ? inter(M, disc) : []; MG = MG.length ? inter(MG, disc) : [];
    // the flat map roads underneath follow the raw, unsmoothed lines: wherever they would stick out past the smoothed
    // slab (outside of bends, cut corners) they are covered with the ground colour, so no dark slivers show
    const raw = union([].concat(...S.map(s => offOpen([P(s.pts)], Math.max(s.real ? 0 : s.hw, halfW(s.cls, s.one, s.ramp)) + 1.3))));
    let MASK = inter(diff(raw, offClosed(SA, 0.05)), disc);
    // the flat map also draws every bridge as a road lying on the ground, right under its deck: dark patches between the
    // abutments and the road below. Real ground there is gravel or paved slope, so it gets that colour, and the footpaths
    // of the road below run on through. Over water it is the water in
    // the shade of the deck
    let UNDER = [], WALK = [], WET = [];
    if (D.spans.length) {
      UNDER = inter(diff(union([].concat(...D.spans.map(s => offOpen([P(s.pts)], s.w, true)))), SA), disc);
      const wide = msg.water && msg.water.length ? inter(diff(union([].concat(...D.spans.map(s => offOpen([P(s.pts)], s.w, true)))), SA), disc) : [];
      for (const pg of msg.water || []) { if (!wide.length) break; const [outer, ...isles] = pg.map(r => P(r.map(q => toM(q[0], q[1])))); const w = isles.length ? diff(union([ccw(outer)]), isles.map(ccw)) : [ccw(outer)], wet = inter(wide, w); if (wet.length) { WET.push(...wet); UNDER = diff(UNDER, w); } }
      const walks = (msg.walks || []).map(l => P(l.map(q => toM(q[0], q[1])))); if (walks.length && UNDER.length) WALK = inter(offOpen(walks, 0.95), UNDER);
    }
    if (D.gone.length) MASK = union(MASK.concat(inter(diff(union([].concat(...D.gone.map(g => offOpen([P(g.l)], g.w)))), union(SA.concat(UNDER))), disc))); // the flat map's own line of a walkway that is on the bridge now
    // roadside of the big roads: a gravel shoulder, then grass that runs up to the park or woods beside it. Never on water,
    // on another street or on a footpath. In a park the ground beside every road is grass too
    let VERGE = [], GRAVEL = [];
    const rings = list => { const o = []; for (const pg of list || []) { const [outer, ...isles] = pg.map(r => P(r.map(q => toM(q[0], q[1])))); const w = inter([ccw(outer)], disc); if (w.length) o.push(...(isles.length ? diff(w, isles.map(ccw)) : w)); } return o.length ? union(o) : []; };
    const GREEN = rings(msg.green), RIVER = rings(msg.water), big = S.filter(s => s.rank === 0 && !s.ramp || s.rank === 0);
    // a strip that touches a lawn or a park is part of it, grass too: between real concrete and a park there is always a road. What the survey measured stays
    if (M.length && GREEN.length) { const lawn = M.filter(r => C.Clipper.Area(r) > 0 && inter(offClosed([r], 0.6), GREEN).reduce((t, q) => t + C.Clipper.Area(q), 0) > 3 * SC * SC && !(ISL.length && inter([r], ISL).length));
      if (lawn.length) { const g = inter(lawn, M); MG = MG.length ? union(MG.concat(g)) : g; M = diff(M, g); } }
    if (big.length) {
      const strip = (m, both = true) => union([].concat(...big.map(s => offOpen(!s.aside ? [P(s.pts)] : both ? [P(s.s), P(s.pts)] : [P(s.s)], Math.max(s.hw, halfW(s.cls, s.one, s.ramp)) + m)))), wide = strip(6.5); // aside: the real road lies metres beside the map's line, and its shoulder goes with it
      let g = wide; if (GREEN.length) g = union(g.concat(inter(offClosed(offClosed(wide.concat(inter(GREEN, strip(22))), 5), -5), strip(14))));
      g = union(g.concat(offClosed(offClosed(wide, 7), -7))); // the ground between the two directions, and inside the loops of an exit
      // small pieces of land shut in between a highway and its ramps are grass as well (only when the highway runs along most of the edge)
      const all = union(g.concat(SA)), shut = all.filter(r => !C.Clipper.Orientation(r) && Math.abs(C.Clipper.Area(r)) < 5000 * SC * SC && (() => { let n = 0, near0 = 0; const q = r.map(p => [p.X / SC, p.Y / SC]);
        for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.round(L / 4)); for (let k = 0; k < m; k++) { const p = [a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m]; n++;
          if (big.some(s => p[0] > s.bb[0] - 20 && p[0] < s.bb[2] + 20 && p[1] > s.bb[1] - 20 && p[1] < s.bb[3] + 20 && s.s.some((c, ci) => ci % 4 === 0 && Math.hypot(c[0] - p[0], c[1] - p[1]) < s.hw + 10))) near0++; } }
        return near0 / n > 0.6; })()); if (shut.length) g = union(g.concat(shut.map(ccw)));
      const rest = S.filter(s => s.rank > 0), off = union([].concat(offClosed(SA, 0.05), ...rest.map(s => offOpen([P(s.pts)], s.hw + 1.3)), UNDER, WET, ...(msg.walks || []).map(l => offOpen([P(l.map(q => toM(q[0], q[1])))], 1.2)), ...(col.rg || []).map(r => offOpen([P([r.a, r.b])], 2.4)), RIVER));
      GRAVEL = inter(diff(strip(1.7, false), off), disc); VERGE = inter(diff(g, union(off.concat(GRAVEL))), disc); MASK = diff(MASK, union(VERGE.concat(GRAVEL)));
    }
    // slivers thinner than 10 cm go, and rings that touch themselves come apart: the map filled one of those with a big pale triangle
    const clean = m => m.length ? offClosed(offClosed(m, -0.05), 0.04) : m;
    if (GREEN.length && MASK.length) { const g = inter(MASK, GREEN); if (g.length) { VERGE = union(VERGE.concat(g)); MASK = diff(MASK, g); } }
    if (ISLES.length) { const g = inter(diff(ISLES, A), disc); if (g.length) { VERGE = union(VERGE.concat(g)); MASK = diff(MASK, g); } }
    // no ground and no grass on water: a river can lie inside a park or a protected area. What had to be covered there gets the water itself
    if (RIVER.length) { const on = MASK.concat(VERGE).length ? inter(union(MASK.concat(VERGE)), RIVER) : []; if (on.length) { WET.push(...on); MASK = diff(MASK, RIVER); if (VERGE.length) VERGE = diff(VERGE, RIVER); } }
    MASK = clean(MASK);
    // 3. kerb: a band along the outside edge of the whole surface only (never across junctions, never on the radius edge)
    const inner = offClosed(SA, -0.35);
    const K = inter(diff(SA, inner), circle(R - 2));
    const { walk: FW, wall: FB } = flatRails(FL, SA, R, ...[msg.walks, msg.bwalks].map(q => (q || []).map(l => l.map(c => toM(c[0], c[1])))));
    // the lanes between the rows of a lot, where OpenStreetMap has them: same surface, same height, in the darker grey of the road,
    // as on the flat picture (Martin, 2027-01-01: clear on the Pixel, one plain grey field on the S25)
    let AISLE = []; if (LOT.length) { LOT = inter(LOT, inner); const w = S.filter(s => s.rank === 5); if (w.length) { AISLE = clean(inter(offClosed(offClosed(union([].concat(...w.map(s => s.strip))), 0.8), -0.8), LOT)).filter(r => Math.abs(C.Clipper.Area(r)) > 2 * SC * SC); if (AISLE.length) LOT = diff(LOT, AISLE); } }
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
    const flatW = [], flatY = [], XW = [], marks = [];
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
          for (const dir of ahead ? [ahead] : [1, -1]) stopLine(s, i - dir * 3, dir);
          // the middle of a junction with traffic lights has no lines of any street, seen from above: from this crosswalk to the far side of the last street that comes across
          if (ahead) { let end = 0; for (let d = 2, free = 0; d < 48 && free < 10; d++) { const j = i + ahead * d; if (j < 0 || j >= s.s.length) break; if (clear(s, j, 0)) free += end ? 1 : 0; else { end = d; free = 0; } }
            if (end) { const a = i - ahead * 2, b = i + ahead * (end + 1), m = Math.max(0, Math.min(s.s.length - 1, Math.round((a + b) / 2))); (s.lit = s.lit || []).push({ F: frame(s, m), h: Math.abs(b - a) / 2 }); } } } }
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
        const F = frame(s, at); { const m = F(dir * 2.5, 0); if (m[0] * m[0] + m[1] * m[1] < R2) for (let k = 0; k < t.length; k++) { const c = dir > 0 ? q.W / 2 - (q.b + q.m + k + 0.5) * q.lw : -(q.W / 2 - (q.f + q.m + k + 0.5) * q.lw); marks.push(toLL(F(dir * 2.5, c + (s.off ? s.off[at] : 0)))); } }
        t.forEach((bits, k) => { const c = dir > 0 ? q.W / 2 - (q.b + q.m + k + 0.5) * q.lw : -(q.W / 2 - (q.f + q.m + k + 0.5) * q.lw);
          for (const a of ARROWS(bits)) put(flatW, F, a.map(([f, rr]) => [dir * f, c + (s.off ? s.off[at] : 0) - dir * rr])); }); }
    }
    // where the middle line changes its place inside a junction it is not painted there
    const outside = (l, cut) => { const o = []; let cur = []; for (const p of l) if (cut.some(c => Math.hypot(p[0] - c[0], p[1] - c[1]) < c[2])) { if (cur.length > 1) o.push(cur); cur = []; } else cur.push(p); if (cur.length > 1) o.push(cur); return o; };
    S.forEach(s => {
      if (s.rank >= 5) return; // service lanes: no paint
      const ac = arcs(s);
      const Y = [], Wd = []; // no lines along the edges: Martin found them extra lines that make the map heavy (2026-12-28)
      if (s.runs) { // the real lanes
        const l = s.s;
        s.runs.forEach((r, ri) => { const q = r.sp, a = r.i0, b = r.i1, T = 6, i0 = ri ? a + T : a, i1 = ri < s.runs.length - 1 ? b - T : b; // lane lines leave the taper free
          if (!q.one && !q.single && !q.bare) { const e = ri < s.runs.length - 1 ? b + 1 : b; // up to where the next stretch starts: no gap in the line
            const two = d => along(l, l.map((_, i) => d + (d >= 0 ? s.mid[i] : s.mid2[i])), a, e);
            if (q.m) { const c = l.map((_, i) => s.mid[i] - 0.12), e2 = l.map((_, i) => s.mid2[i] + 0.12); Y.push(along(l, s.mid, a, e), along(l, s.mid2, a, e), ...dashes(along(l, c.map(v => v - 0.12), a, e), ac.slice(a), 3, 6), ...dashes(along(l, e2.map(v => v + 0.12), a, e), ac.slice(a), 3, 6)); }
            else if (q.n > 2 || !s.kind && s.rank <= 3) Y.push(two(0.1), along(l, l.map((_, i) => s.mid[i] - 0.1), a, e));
            else if (s.kind) for (let i = a, j; i < e; i = j) { for (j = i + 1; j < e && s.kind[j] === s.kind[i];) j++; const k = s.kind[i]; if (k === 3) Y.push(...dashes(along(l, s.mid, i, j), ac.slice(i), 3, 6)); else if (k === 1) Y.push(along(l, s.mid, i, j)); else Y.push(two(0.1).slice(i - a, j - a + 1), along(l, s.mid.map(v => v - 0.1), i, j)); }
            else Y.push(...dashes(along(l, s.mid, a, e), ac.slice(a), 3, 6));
          }
          if (q.unknown || q.odd || q.single || i1 - i0 < 3) return;
          const L0 = q.W / 2, div = [], at = d => s.off ? Array.from(s.off, v => v + d) : s.grow ? Array.from(s.grow, v => d + v * (q.one ? d / L0 : d > L0 - (q.b + q.m / 2) * q.lw ? 1 : -1)) : d;
          for (let k = 1; k < q.b; k++) div.push([L0 - k * q.lw, -1]);
          for (let k = 1; k < q.f; k++) div.push([L0 - (q.b + q.m + k) * q.lw, 1]);
          // the last 30 m before a junction with turn lanes: solid lines, no changing lanes there
          for (const [d, dir] of div) { const arrows = dir > 0 ? q.tf : q.tb, solid = arrows ? Math.min(30, i1 - i0) : 0, x0 = dir > 0 ? i0 : i0 + solid, x1 = dir > 0 ? i1 - solid : i1;
            if (x1 - x0 > 2) Wd.push(...dashes(along(l, at(d), x0, x1), ac.slice(x0), 3, 9)); if (solid > 2) Wd.push(dir > 0 ? along(l, at(d), x1, i1) : along(l, at(d), i0, x0)); }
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
      const lit = l => { if (!s.lit) return [l]; const o = []; let cur = []; for (const p of l) { if (s.lit.some(({ F, h }) => { const c = F(0, 0), u = F(1, 0), x = p[0] - c[0], y = p[1] - c[1]; return Math.abs(x * (u[0] - c[0]) + y * (u[1] - c[1])) < h && Math.abs(x * (u[1] - c[1]) - y * (u[0] - c[0])) < 22; })) { if (cur.length > 1) o.push(cur); cur = []; } else cur.push(p); } if (cur.length > 1) o.push(cur); return o; };
      if (s.lit) for (const A of [Y, Wd]) { const o = A.flatMap(l => solid(l) ? lit(l).filter(c => c.length > 6) : lit(l)); A.length = 0; for (const l of o) A.push(l); }
      for (const f of [solid, l => !solid(l)]) { yellow.push(...keep((s.cut && !s.real ? Y.flatMap(l => outside(l, s.cut)) : Y).filter(f), s, 1.0, s.rank)); white.push(...keep(Wd.filter(f), s, 1.0, s.rank + 1)); }
    });
    // a big street whose two directions touch (no room left for a median) keeps a double yellow line between them
    const inIsle = q => { const p = new C.IntPoint(Math.round(q[0] * SC), Math.round(q[1] * SC)); return ISL.some(r => C.Clipper.PointInPolygon(p, r) !== 0); };
    const wall = []; // ... and a highway has a concrete barrier there
    const uncrossed = (l, more, self) => { const w = more > 9 ? 2 : 1, X = more > 9 ? (msg.lanes?.x || []).map(q => toM(q[0], q[1])) : [], out = []; let cur = []; // both stop where another street comes across: nothing stands or is painted in the middle of a junction
      l.forEach((p, i) => { const a = l[Math.max(0, i - 1)], b = l[Math.min(l.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G); let hit = X.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 35);
        for (let x = gx - w; x <= gx + w && !hit; x++) for (let y = gy - w; y <= gy + w && !hit; y++) { const c = grid.get(x + ':' + y); if (c) for (let n = 0; n < c.length; n += 2) { const o = S[c[n]], A = o.s[c[n + 1]], B = o.s[c[n + 1] + 1]; if (o === self || o.rank > (more > 9 ? 5 : 4)) continue;
          if (Math.abs((B[0] - A[0]) * (b[0] - a[0]) + (B[1] - A[1]) * (b[1] - a[1])) > 0.8 * L * Math.hypot(B[0] - A[0], B[1] - A[1])) continue; const pr = proj(p, A, B); if (pr.t > -0.5 && pr.t < 1.5 && pr.d < hwAt(o, c[n + 1]) + more) { hit = true; break; } } }
        if (hit) { if (cur.length) out.push(cur); cur = []; } else cur.push(p); });
      if (cur.length) out.push(cur); return out; };
    S.forEach((s, si) => {
      if (!s.one || s.rank >= 5) return; let cur = [], was = null; const flush = () => { if (cur.length > 8) { for (const l of uncrossed(cur, s.rank ? 0.5 : 25, s)) if (s.rank === 0) { if (l.length > 40) wall.push(l); } else if (l.length > 8) for (const d of [0.1, -0.1]) yellow.push(offset(l, d)); } cur = []; };
      s.s.forEach((p, i) => {
        const l = s.s, a = l[Math.max(0, i - 1)], b = l[Math.min(l.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        let best = null; const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
        for (let x = gx - 2; x <= gx + 2; x++) for (let y = gy - 2; y <= gy + 2; y++) { const c = grid.get(x + ':' + y); if (!c) continue;
          for (let n = 0; n < c.length; n += 2) { const o = S[c[n]], k = c[n + 1]; if ((c[n] === si && Math.abs(k - i) < 12) || !o.one || o.rank !== s.rank) continue;
            const A = o.s[k], B = o.s[k + 1], M = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1; if ((u[0] * (B[0] - A[0]) + u[1] * (B[1] - A[1])) / M > -0.9) continue;
            const pr = proj(p, A, B); if (pr.t < 0 || pr.t > 1) continue;
            const q = [A[0] + (B[0] - A[0]) * pr.t, A[1] + (B[1] - A[1]) * pr.t]; if (u[0] * (q[1] - p[1]) - u[1] * (q[0] - p[0]) <= 0) continue; // the other direction is on our left
            if (!best || pr.d < best.d) best = { d: pr.d, o, oi: c[n], k }; } }
        const h = best && hwAt(s, i), gap = best ? best.d - h - hwAt(best.o, best.k) : 9;
        const m = best && best.oi > si && gap < 3.05 && gap > -4 ? h + gap / 2 : 0; let q = m ? [p[0] - u[1] * m, p[1] + u[0] * m] : null; if (q && ISL.length && inIsle(q)) q = null;
        if (!q || (was && was !== best.o) || q[0] * q[0] + q[1] * q[1] > R2 || covered(q, s, 1, s.rank, 0, 0, best.o)) flush();
        was = q ? best.o : null; if (q && !(q[0] * q[0] + q[1] * q[1] > R2) && !covered(q, s, 1, s.rank, 0, 0, best.o)) cur.push(q);
      });
      flush();
    });
    // paint lines become thin flat strips directly (no polygon maths needed for simple stripes)
    const stripes = (lines, w) => { const out = [];
      for (const l of lines) for (let i = 0; i < l.length - 1; i += 40) { const seg = l.slice(i, i + 41); if (seg.length < 2) continue;
        const L = offset(seg, w / 2), Rr = offset(seg, -w / 2), ring = L.concat(Rr.reverse()).map(toLL); ring.push(ring[0]); out.push([ring]); }
      return out; };
    const Yp = stripes(yellow, 0.12).concat(flatY), Wp = stripes(white, 0.15).concat(flatW, stripes(stalls.filter(l => l.every(p => p[0] * p[0] + p[1] * p[1] < R2)), 0.1));
    // one ring without holes: every hole is joined to the ring on its left by a cut of no width. The map engine cuts shapes at the
    // edge of its squares, and lost holes there now and then: a whole block of houses stood on asphalt (Cooks Mill Crescent, Ottawa)
    const key = c => {
      if (c.length < 2) return c; const R = c[0].slice(0, -1);
      const H = c.slice(1).map(h => { const r = h.slice(0, -1); let m = 0; for (let i = 1; i < r.length; i++) if (r[i][0] < r[m][0] || r[i][0] === r[m][0] && r[i][1] < r[m][1]) m = i; return r.slice(m).concat(r.slice(0, m)); }).sort((a, b) => a[0][0] - b[0][0]);
      for (const h of H) {
        const [x, y] = h[0]; let bx = -1e9, bi = -1; for (let i = 0; i < R.length; i++) { const a = R[i], b = R[(i + 1) % R.length]; if (a[1] > y === b[1] > y) continue; const X = a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]); if (X <= x && X > bx) { bx = X; bi = i; } }
        if (bi < 0) return c; R.splice(bi + 1, 0, [bx, y], ...h, [x, y], [bx, y]);
      }
      R.push([...R[0]]); return [R];
    };
    const fc = (paths, k, raw) => { const ps = raw ? paths : polys(paths); const pr = { k }; return ps.map(c => ({ type: 'Feature', properties: pr, geometry: { type: 'Polygon', coordinates: key(c) } })); }; // one shape each: in one big MultiPolygon a sliver at the edge of a map square turned that whole square inside out (every block grey, no streets)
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
    return { type: 'FeatureCollection', marks, decks: DK.meta, rails: TOPS, names: D.names.concat(FL.map(s => ({ low: 1, c: [toLL(s.a), toLL(s.b)], w: +(halfW(s.cls, s.one, s.ramp) + 1.5).toFixed(1) }))), features: [...DK.out, ...fc(MASK, 'gm'), ...fc(VERGE, 'gv'), ...fc(GRAVEL, 'gg'), ...fc(UNDER, 'gu'), ...fc(WALK, 'gp'), ...fc(WET, 'gw'), ...fc(A, 'a'), ...fc(LOT, 'l'), ...fc(AISLE, 'la'), ...fc(M, 'm'), ...fc(MG, 'mg'), ...fc(FW.length ? union(K.concat(FW)) : K, 'k'), ...fc(FB, 'mb'), ...fc(stripes(wall, 0.6), 'mb', true), ...fc(T.ts, 'ts', true), ...fc(T.tj, 'tj', true), ...fc(T.tc, 'tc', true), ...fc(Wp, 'w', true), ...fc(Yp, 'y', true)] };
  }
  if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope)
    self.onmessage = e => { let gj = null, err = null; try { gj = compute(e.data); } catch (x) { err = String(x && x.stack || x); } self.postMessage({ id: e.data.id, gj, err }); };
  return compute;
}

  // ---------- layers ----------
  // bridges go on top of the layer stack: above the route line and the 3D car, so both are seen passing under them
  const symBefore = () => undefined;
  const BRIDGE_IDS = ['r3d-bridge-steel', 'r3d-bridge-tower', 'r3d-bridge-cable', 'r3d-bridge-earth', 'r3d-bridge-pillar', 'r3d-bridge-band', 'r3d-bridge-violet', 'r3d-bridge-rail', 'r3d-bridge', 'r3d-bridge-median', 'r3d-bridge-side', 'r3d-bridge-white', 'r3d-bridge-yellow', 'route-top', 'route-top-flash'];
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
    const low = map.getLayer('trees') ? 'trees' : before; // whatever lies flat on the ground goes under the trees (nature.js), or it paints over them
    try {
      const bg = (() => { try { const c = map.getPaintProperty('background', 'background-color'); return typeof c === 'string' ? c : Array.isArray(c) && typeof c.at(-1) === 'string' ? c.at(-1) : null; } catch { return null; } })() || (N ? '#060a16' : '#f2efe9');
      map.addLayer({ id: 'r3d-mask', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gm'], paint: { 'fill-color': bg, 'fill-antialias': false } }, low);
      map.addLayer({ id: 'r3d-verge', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gv'], paint: { 'fill-color': N ? '#0b1c1d' : '#a9c688', 'fill-antialias': false } }, low);
      window.gpsNature?.verge?.(low); // real grass on it (nature.js)
      map.addLayer({ id: 'r3d-gravel', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gg'], paint: { 'fill-color': N ? '#101626' : '#b9b3a6', 'fill-antialias': false } }, low);
      map.addLayer({ id: 'r3d-under', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gu'], paint: { 'fill-color': N ? '#101626' : '#c3bdb0', 'fill-antialias': false } }, low);
      map.addLayer({ id: 'r3d-shade', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gw'], paint: { 'fill-color': window.gpsWater?.fill || (N ? '#082c52' : '#0d4a61'), 'fill-antialias': false } }, low);
      window.gpsWater?.under?.(low); // the same waves on it (water.js): nothing cuts the river
      map.addLayer({ id: 'r3d-walk', type: 'fill', source: SRC, minzoom: 15, filter: ['==', ['get', 'k'], 'gp'], paint: { 'fill-color': N ? '#141c30' : '#e6e3dc', 'fill-antialias': false } }, low);
      ex('r3d-asph', 'a', N ? '#161d2e' : '#45494f', 0, H, true);
      ex('r3d-lot', 'l', N ? '#1f273b' : '#5c6066', 0, H, true); ex('r3d-aisle', 'la', N ? '#161d2e' : '#45494f', 0, H, true);
      ex('r3d-median', 'm', N ? '#0f1a22' : '#bdbab1', 0, H + 0.1, true);
      ex('r3d-lawn', 'mg', N ? '#0f2b26' : '#8fae6b', 0, H + 0.1, true); // grass in the middle of a divided street
      ex('r3d-barrier', 'mb', N ? '#3b4a7a' : '#d9d6cf', H, H + 0.8, true);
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
      bex('r3d-bridge-median', 'bm', N ? '#4a5166' : '#c9c7bf', false); // the concrete between two bridges side by side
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
      map.addLayer({ id: 'route-top-flash', type: 'fill-extrusion', source: 'route-top', minzoom: 15, paint: { 'fill-extrusion-color': N ? '#fff1d0' : '#e2f3ff', 'fill-extrusion-opacity': 0, 'fill-extrusion-opacity-transition': { duration: 380, delay: 0 }, // lights up before a turn (turnview.js)
        'fill-extrusion-base': ['+', ['get', 'b'], 0.14], 'fill-extrusion-height': ['+', ['get', 'h'], 0.14], 'fill-extrusion-vertical-gradient': false } }, symBefore());
      ex('r3d-yellow', 'y', N ? '#ff9a2e' : '#f2c230', H + 0.005, H + PAINT, false);
    } catch (e) { console.warn(e); return false; }
    return true;
  }
  // only touched when it really changes: setting it again makes the map prepare every road piece again
  const show = (id, v) => { try { const want = v ? 'visible' : 'none'; if (map.getLayer(id) && (map.getLayoutProperty(id, 'visibility') || 'visible') !== want) map.setLayoutProperty(id, 'visibility', want); } catch {} };
  function setVisible(v) {
    if (on !== v) setTimeout(() => routeTop(), 0);
    const was = on; on = v; window.gpsRoadLift = v ? H : 0; if (was !== v) dispatchEvent(new Event('gps-roads3d'));
    for (const id of ['r3d-mask', 'r3d-verge', 'gpsos-verge', 'r3d-gravel', 'r3d-under', 'r3d-shade', 'gpsos-water-under', 'r3d-walk', 'r3d-asph', 'r3d-lot', 'r3d-aisle', 'r3d-median', 'r3d-lawn', 'r3d-barrier', 'r3d-kerb', 'r3d-tslow', 'r3d-tjam', 'r3d-tclosed', 'r3d-white', 'r3d-yellow', ...nameLayers, ...BRIDGE_IDS]) show(id, v && !(styleName() === 'hybrid' && /^(r3d-(mask|verge|gravel|under|shade|walk)|gpsos-water-under)$/.test(id)));
    // the flat ground roads stay underneath as a fallback far away, but their kerb and curb lines would show as
    // extra lines beside the raised slab, so those step aside while the 3D roads are up
    // the flat band drawn under the route is hidden too: it lay on top of the slab and hid its lane lines and kerbs
    for (const id of map.getLayersOrder()) if (/^drv-(kerb|curb|edge|verge|gravel|barrier|barrier-s)-|^drv-route-asphalt$/.test(id)) show(id, !v);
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
  /* The map copies every point of what it is given, one by one, before it sends it to its own worker. For all the roads around
     here that copy froze the picture (0.1 to 0.2 s, again and again while moving). It leaves dates alone: labelled as one, the
     roads go over in the browser's own fast copy, and arrive as the same plain shapes. */
  function hand(gj) { const src = map.getSource(SRC); try { src.setData(Object.setPrototypeOf(gj, Date.prototype)); } catch { src.setData(Object.setPrototypeOf(gj, Object.prototype)); } }
  function done(id, gj) {
    busy = false;
    if (!pending || id !== pending.id) return;
    const t0 = pending.t; pending = null;
    if (!gj || !map.getSource(SRC)) return;
    DECKS = gj.decks || []; window.gpsRailH = gj.rails || []; const nm = gj.names || [], mk = gj.marks || [], n = gj.features.length; hand({ type: gj.type, features: gj.features });
    setTimeout(() => { try { deckNames(nm); arrowKeep(mk); lowBuildings(); } catch (e) { console.warn('bridge names', e); } }, 0);
    setVisible(wanted()); setTimeout(() => dispatchEvent(new Event('gps-decks')), 0);
    window.gpsRoads3d.ms = Math.round(performance.now() - t0); window.gpsRoads3d.n = n;
  }
  /* The decks cover the map's own street names, and cut the names of streets and rivers below in half. Along every deck lie
     invisible blocks that names keep clear of, and the bridge gets its own name on top, moved up to where the deck is seen. */
  const NSRC = 'r3d-names', nameLayers = ['r3d-name-keep', 'r3d-name'];
  let nameKey = '', markKey = '';
  // road number signs (138, 540…) keep clear of the arrows painted on the road: an invisible block on each arrow, placed just
  // before those signs, so street names and everything else stay as they are
  function arrowKeep(l) {
    const ids = map.getLayersOrder(), top = ids.findLastIndex(id => /shield/.test(id)); if (top < 0) return;
    if (!map.getSource('r3d-marks')) map.addSource('r3d-marks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!map.getLayer('r3d-arrow-keep')) { map.addLayer({ id: 'r3d-arrow-keep', type: 'symbol', source: 'r3d-marks', minzoom: 16.5,
      layout: { 'icon-image': 'r3d-block', 'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-size': ['interpolate', ['exponential', 2], ['zoom'], 15, 0.3, 20, 9.6] }, paint: { 'icon-opacity': 0 } }, ids[top + 1]); markKey = ''; }
    const key = l.length + '|' + l[0] + l[l.length - 1]; if (key !== markKey) { markKey = key; map.getSource('r3d-marks').setData({ type: 'FeatureCollection', features: l.length ? [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: l } }] : [] }); }
    show('r3d-arrow-keep', on);
  }
  function deckNames(list) {
    const N = styleName() === 'neon', c = map.getCenter(), kx = Math.cos(c.lat * Math.PI / 180) * 111320, ky = 110540, m = p => [(p[0] - c.lng) * kx, (p[1] - c.lat) * ky], feats = [];
    if (!map.getSource(NSRC)) map.addSource(NSRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!map.hasImage('r3d-block')) map.addImage('r3d-block', { width: 8, height: 8, data: new Uint8Array(256) });
    const like = map.getLayer('highway-name-major') || map.getLayer('highway-name-minor');
    if (!map.getLayer('r3d-name-keep')) map.addLayer({ id: 'r3d-name-keep', type: 'symbol', source: NSRC, minzoom: 15, filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'low']]],
      layout: { 'icon-image': 'r3d-block', 'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-size': ['interpolate', ['exponential', 2], ['zoom'], 15, ['*', ['get', 'w'], 0.056], 20, ['*', ['get', 'w'], 1.79]] }, paint: { 'icon-opacity': 0 } });
    // the name of a river must not run on across a low bridge. This sits just under the street names, which are placed first and keep their spot
    if (!map.getLayer('r3d-name-river') && like) map.addLayer({ id: 'r3d-name-river', type: 'symbol', source: NSRC, minzoom: 15, filter: ['has', 'low'],
      layout: { 'icon-image': 'r3d-block', 'icon-allow-overlap': true, 'icon-ignore-placement': false, 'icon-size': ['interpolate', ['exponential', 2], ['zoom'], 15, ['*', ['get', 'w'], 0.056], 20, ['*', ['get', 'w'], 1.79]] }, paint: { 'icon-opacity': 0 } }, ['highway-name-path', 'highway-name-minor', 'highway-name-major'].find(id => map.getLayer(id)));
    if (!map.getLayer('r3d-name') && like) { const lay = {}, pt = {}; for (const k of ['text-font', 'text-size', 'text-letter-spacing', 'text-max-angle']) { const v = map.getLayoutProperty(like.id, k); if (v !== undefined) lay[k] = v; }
      for (const k of ['text-color', 'text-halo-color', 'text-halo-width', 'text-halo-blur']) { const v = map.getPaintProperty(like.id, k); if (v !== undefined) pt[k] = v; }
      map.addLayer({ id: 'r3d-name', type: 'symbol', source: NSRC, minzoom: 15, filter: ['has', 'name'], layout: { ...lay, 'symbol-placement': 'line', 'symbol-spacing': 260, 'text-field': ['get', 'name'], 'text-rotation-alignment': 'map', 'text-ignore-placement': false }, paint: pt }); }
    const src = Object.keys(map.getStyle().sources).find(k => map.getStyle().sources[k].type === 'vector'), named = [];
    if (list.some(d => !d.low)) for (const f of map.querySourceFeatures(src, { sourceLayer: 'transportation_name' })) { const p = f.properties, name = p.name; if (!name || p.class === 'path') continue; const g = f.geometry;
      for (const l of g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) named.push([name, l.map(m)]); }
    for (const d of list) { const l = d.c.map(m); let L = 0; const cum = [0]; for (let i = 1; i < l.length; i++) cum.push(L += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]));
      const at = s => { let i = 0; while (i < l.length - 2 && cum[i + 1] < s) i++; const t = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1), a = l[i], b = l[i + 1], q = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / q, (b[1] - a[1]) / q]; };
      let best = null, bd = 5; if (!d.low && d.cls !== 'motorway' && L > 25) for (const s of [0.3, 0.5, 0.7]) { const q = at(L * s); for (const [name, nl] of named) for (let i = 0; i + 1 < nl.length; i++) { const a = nl[i], b = nl[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], q2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / q2)), dd = Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]); if (dd < bd && Math.abs(dx * q[2] + dy * q[3]) / Math.sqrt(q2) > 0.94) { bd = dd; best = name; } } }
      if (best) feats.push({ type: 'Feature', properties: { name: best }, geometry: { type: 'LineString', coordinates: d.c } });
      const st = Math.max(8, d.w * 1.4); for (let s = Math.min(L / 2, st / 2); s < L; s += st) { const q = at(s); if (Math.hypot(q[0], q[1]) < 400) feats.push({ type: 'Feature', properties: { w: +(d.w * 2).toFixed(1), ...(d.low ? { low: 1 } : {}) }, geometry: { type: 'Point', coordinates: [c.lng + q[0] / kx, c.lat + q[1] / ky] } }); } }
    const key = feats.length + '|' + JSON.stringify(feats[0] || 0) + JSON.stringify(feats[feats.length - 1] || 0); if (key !== nameKey || !on) { nameKey = key; map.getSource(NSRC).setData({ type: 'FeatureCollection', features: feats }); }
    show('r3d-name-river', on);
    for (const id of nameLayers) { show(id, on); if (map.getLayer(id) && map.getLayersOrder().indexOf(id) < map.getLayersOrder().indexOf('route-top')) map.moveLayer(id); }
    liftNames();
  }
  let nameUp = null; // most decks are about 6 m up: seen at an angle, a name lying on the ground has to move up the screen by this much
  function liftNames() { if (!map.getLayer('r3d-name')) { nameUp = null; return; } const c = map.getCenter(), px = 512 * 2 ** map.getZoom() / (40075016.7 * Math.cos(c.lat * Math.PI / 180)), want = -Math.round(6.3 * Math.sin(Math.min(80, map.getPitch()) * Math.PI / 180) * px);
    if (nameUp && nameUp[0] === map.style && Math.abs(want - nameUp[1]) < 3) return; nameUp = [map.style, want]; map.setPaintProperty('r3d-name', 'text-translate-anchor', 'viewport'); map.setPaintProperty('r3d-name', 'text-translate', [0, want]); map.setPaintProperty('r3d-name-keep', 'icon-translate-anchor', 'viewport'); map.setPaintProperty('r3d-name-keep', 'icon-translate', [0, want]); }
  map.on('moveend', () => { try { if (on) liftNames(); } catch {} });
  /* A bridge can run right over the roof of a building (the pavilion under Montréal's Jacques-Cartier bridge). The map gives
     that building its full height, and it stood on top of the road: it stops just under the deck instead. */
  const LOW = new Map(); let lowStyle = null;
  function lowBuildings() {
    const id = 'building-3d', l = map.getLayer(id); if (!l) return; if (lowStyle !== map.style) { lowStyle = map.style; LOW.clear(); }
    const pts = DECKS.filter((d, i) => d[9] && d[6] > 3 && i % 4 === 0); if (!pts.length) return; const n0 = LOW.size;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const d of pts) { x0 = Math.min(x0, d[0]); x1 = Math.max(x1, d[0]); y0 = Math.min(y0, d[1]); y1 = Math.max(y1, d[1]); }
    for (const f of map.querySourceFeatures(l.source, { sourceLayer: 'building' })) { const h = +f.properties.render_height || 0; if (f.id == null || h < 5 || +f.properties.render_min_height > 4 || LOW.has(f.id)) continue;
      const g = f.geometry; for (const [r] of g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) { let a = 1e9, b = 1e9, c = -1e9, e = -1e9; for (const q of r) { a = Math.min(a, q[0]); c = Math.max(c, q[0]); b = Math.min(b, q[1]); e = Math.max(e, q[1]); } if (c < x0 || a > x1 || e < y0 || b > y1) continue;
        for (const d of pts) { if (d[0] < a || d[0] > c || d[1] < b || d[1] > e || d[6] - 1.6 > h) continue; let inside = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > d[1]) !== (r[j][1] > d[1]) && d[0] < (r[j][0] - r[i][0]) * (d[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
          if (inside) LOW.set(f.id, Math.min(LOW.get(f.id) ?? 99, +(d[6] - 1.4).toFixed(1))); } } }
    if (LOW.size !== n0) map.setPaintProperty(id, 'fill-extrusion-height', ['match', ['id'], ...[...LOW].flat(), ['get', 'render_height']]);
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
    const feats = [], get = l => window.gpsPerf?.feats?.(src, l) || map.querySourceFeatures(src, { sourceLayer: l }); // shared shapes: read them, never change them
    const streets = get('transportation');
    for (const f of streets) {
      const p = f.properties || {}; if (!(CLASSES.includes(p.class) || p.class === 'rail' || p.class === 'transit') || p.brunnel === 'tunnel') continue;
      const g = f.geometry; const L = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
      if (L) feats.push({ p: { class: p.class, subclass: p.subclass, oneway: p.oneway, ramp: p.ramp, brunnel: p.brunnel, layer: p.layer }, L, t: f.tile && f.tile.x >= 0 ? [f.tile.z, f.tile.x, f.tile.y] : null });
    }
    // what lies under the bridges: footpaths and water
    const walks = [], bwalks = [], water = [], green = [], photo = styleName() === 'hybrid';
    if (!photo || feats.some(f => f.p.brunnel === 'bridge')) {
      const kx = 111320 * Math.cos(c.lat * Math.PI / 180), close = l => { let a = 1e9, b = 1e9, x = -1e9, y = -1e9; for (const q of l) { a = Math.min(a, q[0]); x = Math.max(x, q[0]); b = Math.min(b, q[1]); y = Math.max(y, q[1]); }
        return (a - c.lng) * kx < radius && (c.lng - x) * kx < radius && (b - c.lat) * 110540 < radius && (c.lat - y) * 110540 < radius; };
      for (const f of streets) {
        if (f.properties.class !== 'path' || f.properties.brunnel === 'tunnel' || !/^(footway|sidewalk|pedestrian|path|steps|crossing|cycleway)$/.test(f.properties.subclass)) continue;
        const g = f.geometry; for (const l of g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) if (close(l)) (f.properties.brunnel ? bwalks : walks).push(l); }
      for (const f of get('water')) { if (f.properties.brunnel === 'tunnel') continue;
        const g = f.geometry; for (const pg of g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) if (close(pg[0])) water.push(pg); }
      if (!photo) for (const [sourceLayer, ok] of [['landcover', p => /^(grass|wood)$/.test(p.class)], ['park', () => true]]) for (const f of get(sourceLayer)) { if (!ok(f.properties)) continue;
        const g = f.geometry; for (const pg of g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) if (close(pg[0])) green.push(pg); }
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
      lanes.stops = window.gpsStops ? gpsStops.list().filter(s => (s.dir ?? s.way) != null && !s.hidden && Math.abs(s.p[0] - c.lng) * kx < radius && Math.abs(s.p[1] - c.lat) * 110540 < radius).map(s => [s.p[0], s.p[1], s.dir ?? s.way]) : []; }
    busy = true; lastRun = performance.now(); origin = c;
    const msg = { id: ++seq, o: [c.lng, c.lat], radius, feats, flow, lanes, kerbs: lanes && window.gpsKerbs ? gpsKerbs.near(c.lng, c.lat, radius + 60) : null, isles: lanes && window.gpsKerbs?.isles ? gpsKerbs.isles(c.lng, c.lat, radius) : [], turns: lanes && window.gpsKerbs?.turns ? gpsKerbs.turns(c.lng, c.lat, radius) : [], quiet: !!window.gpsKerbs?.inside(c.lng, c.lat), walks, bwalks, water, green, lots: window.gpsLots ? gpsLots.near(c.lng, c.lat, radius).map(l => ({ k: l.k, c: l.c })) : [], bs: bridgeTypes(c) }; window.gpsRoads3d && (window.gpsRoads3d.types = msg.bs.length);
    pending = { id: msg.id, t: performance.now() };
    startWorker();
    if (worker === null) { busy = false; lastRun = 0; return; } // the library is still on its way: run again when it is here
    if (worker) { worker.postMessage(msg); clearTimeout(watch); watch = setTimeout(() => { if (pending && pending.id === msg.id) { console.error('roads3d worker: no answer, building in the page'); stopWorker(); } }, 15000); }
    else if (!window.ClipperLib) { // no workers: load the geometry library into the page once, then build here
      busy = false; lastRun = 0;
      if (!document.getElementById('clipperjs')) { const sc = document.createElement('script'); sc.id = 'clipperjs'; sc.src = 'clipper.js'; sc.onload = () => schedule(0); document.head.appendChild(sc); }
    } else { try { local = local || ENGINE(); done(msg.id, local(structuredClone(msg))); window.gpsRoads3d.mode = 'page'; } catch (e) { console.error('roads3d: ' + e.message); busy = false; setVisible(false); } }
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
  addEventListener('gps-lanes', () => { origin = null; schedule(200); }); addEventListener('gps-kerbs', () => { origin = null; schedule(300); });
  addEventListener('gps-lots', () => { origin = null; schedule(200); });
  map.on('style.load', () => { nameKey = ''; origin = null; on = false; busy = false; pending = null; lastRun = 0; window.gpsRoadLift = 0; schedule(400); });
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
    lifted = want; for (const id of ['route-glow', 'route-casing', 'route-line', 'route-flash', 'route-flow']) if (map.getLayer(id)) { map.setPaintProperty(id, 'line-translate-anchor', 'viewport'); map.setPaintProperty(id, 'line-translate', [0, -want]); }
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
      // a ramp and its highway share the deck where they join, and often only one of the two goes on down to the ground: the line
      // stays up as long as there is a deck at the same height right under its next metre, whichever of the two it belongs to
      const carry = (k, p) => { if (sl[k].h > 0.002 || sl[p].h < 0.3) return; const o = sl[k], f = (o.f0 + o.f1) / 2 * o.len, h = window.gpsDeckAt(me.lng + (o.X + o.ux * f) / kx, me.lat + (o.Y + o.uy * f) / ky, Math.atan2(o.ux, o.uy) * 180 / Math.PI); if (h > 0.002 && Math.abs(h - sl[p].h) < 0.4) o.h = h; };
      for (let k = 1; k < sl.length; k++) if (next(k - 1)) carry(k, k - 1);
      for (let k = sl.length - 2; k >= 0; k--) if (next(k)) carry(k, k + 1);
      // the route can run over a bridge and, at another time, under that same bridge at a small angle: a stretch that is suddenly up
      // there and suddenly down again is the road below (no slope on either side), and stays on the ground
      under = [];
      for (let k = 0; k < sl.length; k++) { if (sl[k].h <= 0.002) continue; let e = k; while (next(e) && sl[e + 1].h > 0.002) e++;
        if (k && next(k - 1) && next(e) && sl[k].h > 2 && sl[e].h > 2) { for (let q = k; q <= e; q++) sl[q].h = 0; under.push([me.lng + (sl[k].X + sl[e].X) / 2 / kx, me.lat + (sl[k].Y + sl[e].Y) / 2 / ky, sl[e].e - sl[k].s]); } k = e; }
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
  const seeThrough = (v, train) => { for (const id of BRIDGE_IDS) if (id !== 'route-top-flash' && map.getLayer(id)) try { map.setPaintProperty(id, 'fill-extrusion-opacity', v ? (train ? 0.62 : 0.8) : 1); } catch {} };
  window.gpsRoads3d = { seeThrough, rebuild: () => { origin = null; lastRun = 0; schedule(0); }, engine: ENGINE, get on() { return on; } };
  schedule(500);
})();
