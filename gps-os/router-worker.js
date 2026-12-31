/* GPS OS offline router (runs in a Web Worker).
   Builds a road graph from the street-level map tiles kept in saved offline areas, finds the best path
   with A*, and answers in the same shape as an OSRM route, so the app's turn list, voice and
   turn-by-turn navigation work the same with or without a connection. */
const Z = 14, EXT = 4096, WORLD = EXT * 2 ** Z;
const TILE = (x, y) => `https://tiles.openfreemap.org/planet/_/${Z}/${x}/${y}.pbf`;

/* ---------- vector tile decoding (transportation layers only) ---------- */
function reader(b) {
  let p = 0;
  const varint = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c >= 128); return v; };
  const skip = w => { if (w === 0) varint(); else if (w === 1) p += 8; else if (w === 2) { const l = varint(); p += l; } else if (w === 5) p += 4; };
  const r = {
    get pos() { return p; }, set pos(v) { p = v; }, varint,
    fields(end, fn) { while (p < end) { const t = varint(), s = p; fn(t >> 3, t & 7); if (p === s) skip(t & 7); } },
    span() { const l = varint(), s = p; p += l; return [s, p]; },
    str() { const [s, e] = r.span(); return new TextDecoder().decode(b.subarray(s, e)); },
    f32() { const v = new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0, true); p += 4; return v; },
    f64() { const v = new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true); p += 8; return v; }
  };
  return r;
}
const zz = n => (n >>> 1) ^ -(n & 1);
function decodeTile(buf, tx, ty) {
  const b = new Uint8Array(buf), r = reader(b), out = { roads: [], names: [] };
  r.fields(b.length, (f, w) => {
    if (f !== 3 || w !== 2) return;
    const [ls, le] = r.span(); r.pos = ls;
    let name = '', extent = EXT; const keys = [], vals = [], feats = [];
    r.fields(le, f2 => {
      if (f2 === 1) name = r.str();
      else if (f2 === 3) keys.push(r.str());
      else if (f2 === 5) extent = r.varint();
      else if (f2 === 2) feats.push(r.span());
      else if (f2 === 4) { const [vs, ve] = r.span(); r.pos = vs; let v = null; r.fields(ve, f3 => { if (f3 === 1) v = r.str(); else if (f3 === 2) v = r.f32(); else if (f3 === 3) v = r.f64(); else if (f3 === 6) v = zz(r.varint()); else if (f3 === 4 || f3 === 5 || f3 === 7) v = r.varint(); }); vals.push(v); r.pos = ve; }
    });
    r.pos = le;
    if (name !== 'transportation' && name !== 'transportation_name') return;
    const k = EXT / extent;
    for (const [fs, fe] of feats) {
      r.pos = fs; const tags = {}; let type = 0, lines = [];
      r.fields(fe, f4 => {
        if (f4 === 2) { const [s, e] = r.span(); r.pos = s; while (r.pos < e) { const kk = r.varint(), vv = r.varint(); tags[keys[kk]] = vals[vv]; } }
        else if (f4 === 3) type = r.varint();
        else if (f4 === 4) {
          const [s, e] = r.span(); r.pos = s; let x = 0, y = 0, line = null;
          while (r.pos < e) {
            const c = r.varint(), id = c & 7, n = c >> 3;
            if (id === 1 || id === 2) for (let i = 0; i < n; i++) {
              x += zz(r.varint()); y += zz(r.varint());
              if (id === 1) { line = []; lines.push(line); }
              line.push([tx * EXT + Math.round(x * k), ty * EXT + Math.round(y * k)]);
            }
          }
        }
      });
      if (type !== 2) continue;
      (name === 'transportation' ? out.roads : out.names).push({ tags, lines });
    }
  });
  return out;
}

/* ---------- travel rules ---------- */
const CAR = { motorway: 90, trunk: 70, primary: 45, secondary: 40, tertiary: 35, minor: 28, service: 12 }; // no farm or forest tracks: the online server leaves them out too
const JUNCTION = { car: 7, bike: 3, foot: 1 }; // seconds lost at each crossing (lights, stops, turns)
function speed(mode, t) {
  const c = t.class, sub = t.subclass || '';
  if (t.access === 'no' && c !== 'path') return 0;
  if (t.indoor || (t.level != null && +t.level !== 0)) return 0; // underground or indoor walkways: no GPS there
  if (mode === 'car') { if (t.ramp && (c === 'motorway' || c === 'trunk')) return 50; return CAR[c] || 0; }
  if (mode === 'bike') {
    if (c === 'motorway' || c === 'trunk' || t.ramp) return 0;
    if (c === 'path') return sub === 'steps' ? 0 : sub === 'cycleway' ? 18 : sub === 'footway' || sub === 'pedestrian' ? 9 : 12;
    if (c === 'track') return 10;
    return CAR[c] ? 17 : 0;
  }
  if (c === 'motorway' || (c === 'trunk' && t.ramp)) return 0;
  return CAR[c] || c === 'path' || c === 'track' ? (sub === 'steps' ? 3 : 4.8) : 0;
}

/* ---------- graph ---------- */
function build(tiles, mode, avoid) {
  const id = new Map(), X = [], Y = [], adj = [];
  const node = (x, y) => { const k = x * WORLD + y; let i = id.get(k); if (i === undefined) { i = X.length; id.set(k, i); X.push(x); Y.push(y); adj.push([]); } return i; };
  const ll = i => [X[i] / WORLD * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * Y[i] / WORLD))) * 180 / Math.PI];
  // boundary points of clipped lines are matched with a small tolerance across neighbouring tiles
  const edgeNode = new Map();
  const bnode = (x, y, vert) => {
    const along = vert ? y : x, fixed = vert ? x : y;
    for (const d of [0, -1, 1, -2, 2, -3, 3, -4, 4]) { const k = (vert ? 'v' : 'h') + fixed + ':' + (along + d); const i = edgeNode.get(k); if (i !== undefined) return i; }
    const i = node(x, y); edgeNode.set((vert ? 'v' : 'h') + fixed + ':' + along, i); return i;
  };
  // which pieces are bridges or tunnels (and how high), which roads are gravel
  const level = new Map(), high = new Set(), rough = new Set(), pair = (a, b) => a < b ? a * 67108864 + b : b * 67108864 + a; let lvl = 0, soft = false;
  for (const t of tiles) {
    const x0 = t.x * EXT, y0 = t.y * EXT, x1 = x0 + EXT, y1 = y0 + EXT;
    const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    for (const f of t.roads) {
      const v = speed(mode, f.tags); if (!v || (avoid && ((avoid.includes('h') && f.tags.class === 'motorway') || (avoid.includes('t') && f.tags.toll)))) continue;
      const br = f.tags.brunnel; lvl = br === 'bridge' ? 10 + (+f.tags.layer || 1) : br === 'tunnel' ? -10 + (+f.tags.layer || -1) : 0; soft = f.tags.surface === 'unpaved';
      const ow = mode === 'foot' || (mode === 'bike' && f.tags.class === 'path') ? 0 : (f.tags.oneway | 0);
      const cls = f.tags.class + (f.tags.ramp && (f.tags.class === 'motorway' || f.tags.class === 'trunk') ? '_ramp' : '');
      for (const l of f.lines) {
        // keep only what lies inside this tile, cutting lines exactly at its edges
        let prev = null, pin = false, pi = -1;
        for (const [x, y] of l) {
          const ins = inside(x, y);
          if (prev) {
            let a = pi, segStart = null;
            if (!pin && ins) segStart = cut(prev, [x, y]);
            else if (pin && !ins) { const c = cut([x, y], prev); add(a, bnode(c[0], c[1], c[2]), v, ow, cls); pin = false; prev = [x, y]; continue; }
            else if (!pin && !ins) { const c = across(prev, [x, y]); if (c) add(bnode(...c[0]), bnode(...c[1]), v, ow, cls); prev = [x, y]; continue; }
            if (segStart) a = bnode(segStart[0], segStart[1], segStart[2]);
            const b = node(x, y); add(a, b, v, ow, cls); pi = b;
          } else if (ins) pi = node(x, y);
          prev = [x, y]; pin = ins;
        }
      }
      // a piece that only clips a corner of this tile: both ends lie outside, the middle runs through it
      function across(p, q) {
        const dx = q[0] - p[0], dy = q[1] - p[1]; let t0 = 0, t1 = 1, v0 = true, v1 = true;
        for (const [d, lo, hi, vert] of [[dx, x0 - p[0], x1 - p[0], true], [dy, y0 - p[1], y1 - p[1], false]]) {
          if (!d) { if (lo > 0 || hi < 0) return null; continue; }
          const a = Math.min(lo / d, hi / d), b = Math.max(lo / d, hi / d);
          if (a > t0) { t0 = a; v0 = vert; } if (b < t1) { t1 = b; v1 = vert; }
        }
        if (t0 >= t1 || t0 <= 0 || t1 >= 1) return null;
        const at = (t, vert) => { let x = Math.round(p[0] + dx * t), y = Math.round(p[1] + dy * t); if (vert) x = Math.abs(x - x0) < Math.abs(x - x1) ? x0 : x1; else y = Math.abs(y - y0) < Math.abs(y - y1) ? y0 : y1; return [x, y, vert]; };
        return [at(t0, v0), at(t1, v1)];
      }
      function cut(out, inn) {
        // point where the segment from outside to inside crosses the tile edge
        let [ox, oy] = out; const [ix, iy] = inn; let tt = 0, vert = true;
        if (ox < x0) { tt = (x0 - ox) / (ix - ox); vert = true; } else if (ox > x1) { tt = (ox - x1) / (ox - ix); vert = true; }
        let cx = ox + (ix - ox) * tt, cy = oy + (iy - oy) * tt;
        if (cy < y0 || cy > y1) { const ty = cy < y0 ? (y0 - oy) / (iy - oy) : (oy - y1) / (oy - iy); cx = ox + (ix - ox) * ty; cy = oy + (iy - oy) * ty; vert = false; }
        cx = Math.round(cx); cy = Math.round(cy);
        if (vert) cx = Math.abs(cx - x0) < Math.abs(cx - x1) ? x0 : x1; else cy = Math.abs(cy - y0) < Math.abs(cy - y1) ? y0 : y1;
        return [cx, cy, vert];
      }
    }
  }
  function add(a, b, v, ow, cls) {
    if (a === b) return;
    if (lvl) { level.set(pair(a, b), lvl); high.add(a); high.add(b); } if (soft) { rough.add(a); rough.add(b); }
    const d = metres(a, b), w = d / (v / 3.6);
    if (ow !== -1) adj[a].push(b, w, d, cls);
    if (ow !== 1) adj[b].push(a, w, d, cls);
  }
  // flat distance at this latitude: exact to a few cm on pieces this short, and much faster than the sphere
  function metres(a, b) { const c = 1 - (Y[a] + Y[b]) / WORLD, k = Math.exp(Math.PI * c); return Math.hypot(X[a] - X[b], Y[a] - Y[b]) * 40030228.9 / WORLD * 2 / (k + 1 / k); }
  stitch();
  /* The map drops points it can draw without, very often the point where two roads meet: a side street then ends on the
     main road (within about a metre) without being joined to it, or two streets cross with no common point. Every place
     where roads touch or cross on the same level is a junction; a bridge or tunnel is not joined to what it passes. */
  function stitch() {
    const N = X.length, C = 128, Q = EXT / C, R = 3, E = [], tileOf = new Map(), one = new Int32Array(N).fill(-1), cuts = new Map();
    const T = v => Math.floor(v / EXT), tix = (x, y) => { const k = T(x) * 65536 + T(y); let i = tileOf.get(k); if (i === undefined) tileOf.set(k, i = tileOf.size); return i; };
    const see = (a, b) => { one[a] = one[a] === -1 || one[a] === b ? b : -2; };
    for (let a = 0; a < N; a++) for (let i = 0; i < adj[a].length; i += 4) { const b = adj[a][i]; see(a, b); see(b, a); let two = false; if (a > b) for (let k = 0, e = adj[b]; k < e.length; k += 4) if (e[k] === a) { two = true; break; } if (!two) E.push(a, b); } // each piece once
    // squares of ~50 m, each with the road pieces that pass within R of it
    const n = E.length / 2, lv = new Int8Array(n), et = new Int32Array(n);
    for (let e = 0; e < n; e++) { lv[e] = high.has(E[2 * e]) && level.get(pair(E[2 * e], E[2 * e + 1])) || 0; et[e] = tix((X[E[2 * e]] + X[E[2 * e + 1]]) / 2, (Y[E[2 * e]] + Y[E[2 * e + 1]]) / 2); }
    const tx = [], ty = []; for (const [k, i] of tileOf) { tx[i] = Math.floor(k / 65536) * EXT; ty[i] = k % 65536 * EXT; }
    const cells = (e, f) => {
      const o = et[e] * Q * Q, x0 = tx[et[e]], y0 = ty[et[e]]; let ax = X[E[2 * e]] - x0, ay = Y[E[2 * e]] - y0, bx = X[E[2 * e + 1]] - x0, by = Y[E[2 * e + 1]] - y0; if (ax > bx) { [ax, bx] = [bx, ax]; [ay, by] = [by, ay]; }
      const c0 = Math.max(0, Math.floor((ax - R) / C)), c1 = Math.min(Q - 1, Math.floor((bx + R) / C)), m = bx > ax ? (by - ay) / (bx - ax) : 0;
      for (let c = c0; c <= c1; c++) {
        const l = Math.max(ax, c * C - R), r = Math.min(bx, (c + 1) * C + R), yl = bx > ax ? ay + (l - ax) * m : ay, yr = bx > ax ? ay + (r - ax) * m : by;
        const r0 = Math.max(0, Math.floor((Math.min(yl, yr) - R) / C)), r1 = Math.min(Q - 1, Math.floor((Math.max(yl, yr) + R) / C)); for (let q = r0; q <= r1; q++) f(o + c * Q + q);
      }
    };
    const start = new Int32Array(tileOf.size * Q * Q + 1), inCell = [], who = []; for (let e = 0; e < n; e++) cells(e, c => { start[c + 1]++; inCell.push(c); who.push(e); });
    for (let c = 1; c < start.length; c++) start[c] += start[c - 1];
    const fill = start.slice(), list = new Int32Array(start[start.length - 1]); for (let i = 0; i < inCell.length; i++) list[fill[inCell[i]]++] = who[i];
    const cut1 = (e, t, a) => { const c = cuts.get(e); if (!c) cuts.set(e, [[t, a]]); else if (!c.some(q => q[1] === a)) c.push([t, a]); };
    const beside = (a, b) => { for (let i = 0, e = adj[a]; i < e.length; i += 4) if (e[i] === b) return true; for (let i = 0, e = adj[b]; i < e.length; i += 4) if (e[i] === a) return true; return false; };
    const own = new Int8Array(N).fill(99); // level of a point: the bridge or tunnel all its pieces are on, 0 when it touches the ground
    for (let i = 0; i < 2 * n; i++) { const a = E[i], l = lv[i >> 1]; own[a] = own[a] === 99 || own[a] === l ? l : 0; }
    // 1. points that lie on another road
    for (let a = 0; a < N; a++) {
      const i = tileOf.get(T(X[a]) * 65536 + T(Y[a])); if (i === undefined || one[a] === -1) continue;
      const c = i * Q * Q + Math.floor((X[a] - tx[i]) / C) * Q + Math.floor((Y[a] - ty[i]) / C), loose = one[a] >= 0, L = own[a]; let bestD = (loose ? R : 1.6) + .01, at = null;
      for (let k = start[c]; k < start[c + 1]; k++) {
        const e = list[k], p = E[2 * e], q = E[2 * e + 1]; if (p === a || q === a || lv[e] !== L) continue;
        const dx = X[q] - X[p], dy = Y[q] - Y[p], l = dx * dx + dy * dy; if (!l) continue;
        const t = Math.max(0, Math.min(1, ((X[a] - X[p]) * dx + (Y[a] - Y[p]) * dy) / l)), d = Math.hypot(X[a] - X[p] - t * dx, Y[a] - Y[p] - t * dy);
        if (d >= bestD || (!loose && (beside(a, p) || beside(a, q)))) continue;
        bestD = d; at = [e, t];
      }
      if (at) cut1(at[0], at[1], a);
    }
    // 2. roads that cross with no common point
    for (let c = 0; c < start.length - 1; c++) for (let i = start[c]; i < start[c + 1]; i++) for (let j = i + 1; j < start[c + 1]; j++) {
      const e = list[i], f = list[j]; if (lv[e] !== lv[f]) continue;
      const a = E[2 * e], b = E[2 * e + 1], p = E[2 * f], q = E[2 * f + 1]; if (a === p || a === q || b === p || b === q) continue;
      const ux = X[b] - X[a], uy = Y[b] - Y[a], vx = X[q] - X[p], vy = Y[q] - Y[p], D = ux * vy - uy * vx; if (!D) continue;
      const t = ((X[p] - X[a]) * vy - (Y[p] - Y[a]) * vx) / D, w = ((X[p] - X[a]) * uy - (Y[p] - Y[a]) * ux) / D; if (t < 0 || t > 1 || w < 0 || w > 1) continue;
      const x = X[a] + t * ux, y = Y[a] + t * uy, o = et[e]; if (o * Q * Q + Math.floor((x - tx[o]) / C) * Q + Math.floor((y - ty[o]) / C) !== c) continue; // each crossing once
      const lu = Math.hypot(ux, uy), lvv = Math.hypot(vx, vy), near = (z, l) => z * l < 2 ? 0 : (1 - z) * l < 2 ? 1 : -1, ne = near(t, lu), nf = near(w, lvv);
      if (ne >= 0 && nf < 0) cut1(f, w, ne ? b : a);
      else if (nf >= 0 && ne < 0) cut1(e, t, nf ? q : p);
      else if (ne >= 0) { const s1 = ne ? b : a, s2 = nf ? q : p; if (!beside(s1, s2)) cut1(f, w, s1); }
      else { const m = node(Math.round(x), Math.round(y)); if (m !== a && m !== b) cut1(e, t, m); if (m !== p && m !== q) cut1(f, w, m); }
    }
    for (const [id, c] of cuts) {
      const p = E[2 * id], q = E[2 * id + 1]; c.sort((m, n) => m[0] - n[0]);
      const chain = [p, ...c.map(e => e[1]), q], T = [0, ...c.map(e => e[0]), 1]; if (rough.has(p) && rough.has(q)) for (const e of c) rough.add(e[1]);
      for (const [from, to, seq, tt] of [[p, q, chain, T], [q, p, chain.slice().reverse(), T.map(t => 1 - t).reverse()]]) {
        const e = adj[from]; let i = 0; while (i < e.length && e[i] !== to) i += 4; if (i >= e.length) continue;
        const [, w, d, cls] = e.splice(i, 4);
        for (let k = 1; k < seq.length; k++) { const f = Math.max(0, tt[k] - tt[k - 1]); adj[seq[k - 1]].push(seq[k], w * f, d * f, cls); }
      }
    }
  }
  /* Everything the search needs in flat arrays, made once: a new way from another place on the same map (a missed turn)
     reuses it and only takes the search itself. Two spare points at the end: the start and the destination. */
  const N = X.length, S = 6; let M = 0; for (const e of adj) M += e.length / 4;
  const cap = M + 10, head = new Int32Array(N + 2).fill(-1), nxt = new Int32Array(cap).fill(-1), src = new Int32Array(cap), to = new Int32Array(cap), cid = new Uint8Array(cap), len = new Float32Array(cap), sec = new Float32Array(cap);
  const nb = new Int32Array(N * S).fill(-1), nr = new Uint8Array(N * S), dir = new Uint8Array(N * S), deg = new Uint8Array(N + 2), CN = [], CI = new Map(), up = new Int32Array(N).map((_, i) => i), size = new Int32Array(N).fill(1);
  const root = a => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  const see = (a, b, r, out) => { for (let k = 0; k < S; k++) { const i = a * S + k; if (nb[i] < 0) { nb[i] = b; deg[a]++; } if (nb[i] === b) { if (nr[i] < r) nr[i] = r; dir[i] |= out; return; } } };
  for (let a = 0, e = 0; a < N; a++) { const A = adj[a]; for (let i = A.length - 4; i >= 0; i -= 4, e++) {
    const b = A[i], c = A[i + 3]; let k = CI.get(c); if (k === undefined) { CI.set(c, k = CN.length); CN.push(c); }
    src[e] = a; to[e] = b; sec[e] = A[i + 1]; len[e] = A[i + 2]; cid[e] = k; nxt[e] = head[a]; head[a] = e;
    const r = rankOf(c) + 1; see(a, b, r, 1); see(b, a, r, 2);
    const p = root(a), q = root(b); if (p !== q) { if (size[p] < size[q]) { up[p] = q; size[q] += size[p]; } else { up[q] = p; size[p] += size[q]; } }
  } adj[a] = null; }
  // trips start and end on the main network, not on an isolated path
  let big = 0; for (let a = 0; a < N; a++) if (up[a] === a && head[a] >= 0 && size[a] > big) big = size[a];
  const main = a => size[root(a)] >= Math.min(200, big * 0.2);
  /* One-way pieces cut off by a gap in the map lead nowhere, or can't be reached: never start or end a trip there.
     ok 1: the network can be reached from this point; 2: this point can be reached from the network. */
  const ok = new Uint8Array(N), prev = new Int32Array(N).fill(-1), pn = new Int32Array(M); for (let e = 0; e < M; e++) { pn[e] = prev[to[e]]; prev[to[e]] = e; }
  for (let k = 0, a = 0; k < 6; k++) {
    a = Math.floor(N * (k + .5) / 6); for (let n = 0; n < N && !(deg[a] > 2 && size[root(a)] === big); n++) a = (a + 1) % N;
    ok.fill(0); let both = 0;
    for (const [bit, first, more, other] of [[2, head, nxt, to], [1, prev, pn, src]]) { const q = [a]; ok[a] |= bit; while (q.length) { const u = q.pop(); for (let e = first[u]; e >= 0; e = more[e]) { const v = other[e]; if (!(ok[v] & bit)) { ok[v] |= bit; q.push(v); if (ok[v] === 3) both++; } } } }
    if (both > big * .5) break; if (k === 5) ok.fill(3);
  }
  const leaves = a => ok[a] & 1 || size[root(a)] !== big, reached = a => ok[a] & 2 || size[root(a)] !== big;
  // how built-up it is: junctions per km², in squares of ~200 m and the 8 around
  const C = 512, SC = 40075016.7 * Math.cos(ll(0)[1] * Math.PI / 180) / WORLD, cell = new Map(), area = (3 * C * SC / 1000) ** 2, dense = new Map();
  const real = a => { let n = 0; for (let k = 0; k < deg[a]; k++) if (nr[a * S + k] > 1) n++; return n; }; // roads that meet here, parking lots and driveways aside
  if (mode === 'car') for (let a = 0; a < N; a++) if (deg[a] > 2 && real(a) > 0) { const k = Math.floor(X[a] / C) * 4194304 + Math.floor(Y[a] / C); cell.set(k, (cell.get(k) || 0) + 1); }
  const built = a => {
    const cx = Math.floor(X[a] / C), cy = Math.floor(Y[a] / C), k = cx * 4194304 + cy; let v = dense.get(k); if (v !== undefined) return v;
    let n = 0; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) n += cell.get((cx + i) * 4194304 + cy + j) || 0;
    v = DENSE.findIndex(x => n / area < x); if (v < 0) v = DENSE.length; dense.set(k, v); return v;
  };
  return { X, Y, N, M, S, head, nxt, src, to, cid, CN, len, sec, nb, nr, dir, deg, real, built, ll, main, leaves, reached, rough, tiles, prev, pn };
}
/* Street names, read only around the chosen way: the vertices of named lines, else the closest label. */
function namer(g, path, mode) {
  const CELL = 48, X = g.X, Y = g.Y, key = (x, y) => x * WORLD + y, want = new Set(), names = new Map(), grid = new Map(), ck = (cx, cy) => cx * 16777216 + cy;
  for (let i = 1; i < path.length; i++) { const a = path[i - 1], b = path[i], n = Math.max(1, Math.ceil(Math.hypot(X[b] - X[a], Y[b] - Y[a]) / CELL)); for (let s = 0; s <= n; s++) { const cx = Math.floor((X[a] + (X[b] - X[a]) * s / n) / CELL), cy = Math.floor((Y[a] + (Y[b] - Y[a]) * s / n) / CELL); for (let p = -1; p < 2; p++) for (let q = -1; q < 2; q++) want.add(ck(cx + p, cy + q)); } }
  const sq = new Set(); for (const a of path) { const x = Math.floor(X[a] / EXT), y = Math.floor(Y[a] / EXT); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) sq.add((x + i) * 65536 + y + j); }
  for (const t of g.tiles) if (sq.has(t.x * 65536 + t.y)) for (const f of t.names) {
    if (mode === 'car' && /path|track|rail|ferry|pier/.test(f.tags.class || '')) continue; // a bike path beside the road does not name it
    const n = f.tags['name:latin'] || f.tags.name || f.tags.ref; if (!n) continue;
    for (const l of f.lines) for (let i = 0; i < l.length; i++) {
      const [x, y] = l[i], [x2, y2] = l[Math.min(i + 1, l.length - 1)], steps = Math.max(1, Math.ceil(Math.hypot(x2 - x, y2 - y) / CELL));
      if (want.has(ck(Math.floor(x / CELL), Math.floor(y / CELL)))) { const k = key(x, y), s = names.get(k); if (!s) names.set(k, [n]); else if (!s.includes(n)) s.push(n); }
      for (let j = 0; j < steps; j++) { const px = x + (x2 - x) * j / steps, py = y + (y2 - y) * j / steps, k = ck(Math.floor(px / CELL), Math.floor(py / CELL)); if (!want.has(k)) continue; let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(px, py, n, i + 1 < l.length ? Math.atan2(y2 - y, x2 - x) : null); }
    }
  }
  // the closest label, first of all one that runs the same way as the road (h), so a crossing street does not lend its name
  const near = (x, y, h, max = 40) => {
    let best = '', bd = max * max; const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = grid.get(ck(cx + i, cy + j)); if (c) for (let k = 0; k < c.length; k += 4) { if (h != null && (c[k + 3] == null || Math.abs(Math.cos(c[k + 3] - h)) < .85)) continue; const d = (c[k] - x) ** 2 + (c[k + 1] - y) ** 2; if (d < bd) { bd = d; best = c[k + 2]; } } }
    return best;
  };
  return (a, b) => { const A = names.get(key(X[a], Y[a])) || [], B = names.get(key(X[b], Y[b])) || []; const mx = (X[a] + X[b]) / 2, my = (Y[a] + Y[b]) / 2, h = Math.atan2(Y[b] - Y[a], X[b] - X[a]); return A.find(n => B.includes(n)) || near(mx, my, h, 28) || (A.length === 1 && !B.length ? A[0] : !A.length && B.length === 1 ? B[0] : '') || near(mx, my); };
}
function hav(a, b) {
  const R = 6371008.8, r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const toWorld = ([lng, lat]) => { const s = Math.sin(lat * Math.PI / 180); return [(lng + 180) / 360 * WORLD, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD]; };

/* The nearest point on any usable road. The start and the destination become two extra points of the graph, taken off again by clean(). */
function near(g, p, hdg, end) {
  const [px, py] = toWorld(p), { X, Y, src, to, M } = g; let best = null, lim = Infinity;
  // moving car: a road piece going against the way the car drives counts as ~15 m farther (other carriageway)
  const pen = hdg != null ? 15 / (40075016 * Math.cos(p[1] * Math.PI / 180) / WORLD) : 0;
  const against = (a, b) => { if (!pen) return false; const h = (Math.atan2(X[b] - X[a], Y[a] - Y[b]) * 180 / Math.PI + 360) % 360; return Math.abs(((h - hdg + 540) % 360) - 180) > 110; };
  for (let e = 0; e < M; e++) {
    const a = src[e], b = to[e], ax = X[a], ay = Y[a], bx = X[b], by = Y[b];
    if ((ax < px - lim && bx < px - lim) || (ax > px + lim && bx > px + lim) || (ay < py - lim && by < py - lim) || (ay > py + lim && by > py + lim)) continue;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
    const qx = ax + t * dx, qy = ay + t * dy; let d = Math.hypot(px - qx, py - qy); if (d >= lim) continue; if (against(a, b)) d += pen;
    if (d < lim && g.main(a) && (end ? g.reached(a) : g.leaves(b))) { lim = d; best = { e, a, b, t, qx, qy }; }
  }
  if (!best) return null;
  // the reverse direction too, when that road piece allows it (a moving car starts the way it drives)
  best.r = -1; for (let e = g.head[best.b]; e >= 0; e = g.nxt[e]) if (to[e] === best.a) { best.r = e; break; }
  const bad = best.r >= 0 && against(best.a, best.b); best.fwd = !bad; best.rev = best.r >= 0 && (!pen || bad);
  best.off = hav(p, [qLng(best.qx), qLat(best.qy)]); return best;
}
const qLng = x => x / WORLD * 360 - 180, qLat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / WORLD))) * 180 / Math.PI;
function join(g, A, B) {
  const s = g.N, t = g.N + 1; let e = g.M; g.X[s] = A.qx; g.Y[s] = A.qy; g.X[t] = B.qx; g.Y[t] = B.qy; g.keep = [];
  const add = (a, b, like, f) => { if (g.rule) { g.rule[e] = g.rule[like]; g.zone[e] = g.zone[like]; } g.src[e] = a; g.to[e] = b; g.cid[e] = g.cid[like]; g.len[e] = g.len[like] * f; g.sec[e] = g.sec[like] * f; g.keep.push([a, g.head[a]]); g.nxt[e] = g.head[a]; g.head[a] = e++; };
  if (A.fwd) add(s, A.b, A.e, 1 - A.t); if (A.rev) add(s, A.a, A.r, A.t);
  add(B.a, t, B.e, B.t); if (B.r >= 0) add(B.b, t, B.r, 1 - B.t);
  // both on the same road piece: straight there when that is the way it goes
  const same = A.a === B.a && A.b === B.b ? 1 : A.a === B.b && A.b === B.a ? -1 : 0, bt = same < 0 ? 1 - B.t : B.t;
  if (same && bt >= A.t && A.fwd) add(s, t, A.e, bt - A.t); if (same && bt < A.t && A.rev) add(s, t, A.r, A.t - bt);
  g.pin = new Set([s, t, A.a, A.b, B.a, B.b]); return { s, t };
}
function clean(g) { for (const [a, h] of g.keep.reverse()) g.head[a] = h; g.X.length = g.Y.length = g.N; }

/* ---------- trucks and buses (trucklaw.js) ----------
   Which road pieces this vehicle must not take: rule 1 = deliveries only, 2 = never (a bridge too low, too weak...), 3 = a
   rule whose hours are not known. */
function rules(g, law, rig, from) {
  const { X, Y, M, src, to, len } = g, cap = g.len.length, K = self.GPSLAW, t0 = Date.now(); g.rule = new Uint8Array(cap); g.zone = new Uint8Array(cap); let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const t of g.tiles) { w = Math.min(w, t.x); e = Math.max(e, t.x + 1); s = Math.min(s, t.y); n = Math.max(n, t.y + 1); } if (!(w < e)) return;
  const small = [], wide = [], lvl = new Map(); // small: signs at one bridge, looked for every few metres
  for (const p of law.box(qLng(w * EXT), qLat(n * EXT), qLng(e * EXT), qLat(s * EXT))) { if (p.k === K.UNDER) continue; const l = K.stops(law, p, rig, t0 + hav(from, p.c[0]) / 17 * 1000); if (l) { lvl.set(p, l); (p.k === K.BAN ? wide : small).push(p); } }
  const lat = qLat((s + n) / 2 * EXT), U = 40075016.7 * Math.cos(lat * Math.PI / 180) / WORLD, G = 1024;
  const cells = l => { const o = new Set(); for (const p of l) for (let i = 1; i < p.c.length; i++) { const a = toWorld(p.c[i - 1]), b = toWorld(p.c[i]), k = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / G * 2) || 1; for (let t = 0; t <= k; t++) for (const dx of [-8, 8]) for (const dy of [-8, 8]) o.add(Math.floor((a[0] + (b[0] - a[0]) * t / k + dx) / G) * 4194304 + Math.floor((a[1] + (b[1] - a[1]) * t / k + dy) / G)); } return o; };
  for (const [list, step] of [[wide, 60], [small, 5]]) { if (!list.length) continue; const C = cells(list), find = K.finder(list, lat, 6);
    for (let i = 0; i < M; i++) {
      const a = src[i], b = to[i], dx = X[b] - X[a], dy = Y[b] - Y[a], k = Math.max(1, Math.ceil(len[i] / step)), got = [0, 0, 0, 0];
      for (let t = 0; t < k; t++) { const x = X[a] + dx * (t + .5) / k, y = Y[a] + dy * (t + .5) / k; if (!C.has(Math.floor(x / G) * 4194304 + Math.floor(y / G))) continue; let m = 0; for (const p of find([qLng(x), qLat(y)], dx, -dy)) { const l = lvl.get(p); if (l === 2 || (l === 1 && m !== 2) || !m) m = l; } got[m]++; }
      const l = step === 5 ? (got[2] ? 2 : got[1] ? 1 : 0) : got[2] * 2 >= k ? 2 : (got[1] + got[2]) * 2 >= k ? 1 : got[3] * 2 >= k ? 3 : 0;
      if (l && (g.rule[i] === 0 || g.rule[i] === 3 || l === 2)) g.rule[i] = l;
    } }
}
/* "Deliveries only" streets may be used to reach the start or the destination, never as a way through: the streets of that kind
   joined to this end of the trip, as far as the first road open to trucks. free = the whole patch of such streets around this
   end, for when leaving by the first open road means a very big way round. */
function local(g, end, free) {
  const { rule, zone, head, nxt, prev, pn, src, to, cid, CN } = g, open = e => !rule[e] && rankOf(CN[cid[e]]) > 0; if (!free && open(end.e)) return;
  const each = (a, fn) => { for (let e = head[a]; e >= 0; e = nxt[e]) if (e < g.M) fn(e, to[e]); for (let e = prev[a]; e >= 0; e = pn[e]) fn(e, src[e]); };
  if (free) {
    const { X, Y, N } = g, x = X[end.a], y = Y[end.a], U = 40075016.7 * Math.cos(qLat(y) * Math.PI / 180) / WORLD, off = a => Math.hypot(X[a] - x, Y[a] - y) * U, seen = new Set(), q = [];
    for (let a = 0; a < N; a++) if (off(a) < 700) { seen.add(a); q.push(a); }
    while (q.length) { const a = q.pop(); each(a, (e, b) => { if (rule[e] !== 1) return; zone[e] = 1; if (!seen.has(b) && off(b) < 6000) { seen.add(b); q.push(b); } }); } return;
  }
  const seen = new Set([end.a, end.b]), q = [end.a, end.b]; for (const e of [end.e, end.r]) if (e >= 0) zone[e] = 1;
  while (q.length && seen.size < 60000) { const a = q.pop(); let edge = false; each(a, e => { if (open(e)) edge = true; }); if (edge) continue; each(a, (e, b) => { if (rule[e] === 2) return; zone[e] = 1; if (!seen.has(b)) { seen.add(b); q.push(b); } }); }
}

/* ---------- choosing the way ----------
   The search moves from junction to junction (the points of a bend in between are walked through once) and remembers
   the road it comes from, so every turn has its real cost: slowing down, stop signs, lights, waiting to cross on a left.
   It never turns back on itself where the two sides of a divided road join (it did before 2026-12-24, and showed a
   way to the Rimouski Costco that nobody can drive). */
const RANK = { motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2, minor: 1 };
const rankOf = c => RANK[c.replace('_ramp', '')] || 0, FREE = c => c === 'motorway' || c === 'motorway_ramp' || c === 'trunk_ramp';
/* Usual speeds (km/h), open country first, then denser and denser streets (junctions per km²: under 5, 15, 30, 50, 80, 120, more).
   Measured on 77 trips in Rimouski, Québec, Lévis, Trois-Rivières, Montréal and Toronto against the online route server. */
const SPACED = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
const DENSE = [5, 15, 30, 50, 80, 120];
const CENTRAL_AMERICA = { motorway: 75, trunk: 60, primary: 50, secondary: 34, tertiary: 27, minor: 20 }, /* speeds the online router uses there, road by road */ SLOW_ROADS = ([x, y]) => y > 7 && y < 18.5 && x > -92.5 && x < -77 ? CENTRAL_AMERICA : null;
const PACE = { motorway: [100, 100, 100, 100, 99, 96, 92], trunk: [86, 74, 62, 56, 52, 50, 48], primary: [86, 72, 65, 55, 47, 43, 40], secondary: [80, 60, 52, 45, 42, 41, 40],
  tertiary: [56, 46, 42, 40, 40, 39, 38], minor: [42, 36, 32, 31, 31, 31, 29], service: [15, 15, 15, 15, 15, 15, 15],
  motorway_ramp: [62, 62, 62, 60, 60, 58, 54], trunk_ramp: [55, 55, 55, 52, 50, 50, 48] };
function best(g, s, t, mode, back, rig) {
  const { X, Y, S, head, nxt, src, to, cid, CN, len, sec, nb, nr, dir, deg, real, built, pin } = g, N0 = g.N, N = N0 + 2, M = g.M + 10, car = mode === 'car', U = 40075016.7 * Math.cos(g.ll(t)[1] * Math.PI / 180) / WORLD; // metres in one map unit here
  const FR = CN.map(FREE), RK = CN.map(rankOf), MW = CN.map(c => c === 'motorway'), SP = CN.map(c => SPACED.has(c));
  // a point in the middle of a road: nothing to decide there
  const mid = a => deg[a] === 2 && a < N0 && !pin.has(a) && (dir[a * S] === 3 ? dir[a * S + 1] === 3 : dir[a * S] + dir[a * S + 1] === 3);
  // how far apart the junctions are on this very road: a main road with few of them is open even beside a dense town
  const apart = e => {
    let d = len[e]; if (!SP[cid[e]]) return 0;
    for (let [p, q] of [[src[e], to[e]], [to[e], src[e]]]) for (let n = 0; n < 200 && d < 900 && q < N0 && real(q) < 3; n++) {
      let x = -1; for (let k = 0; k < deg[q]; k++) { const i = q * S + k; if (nb[i] !== p && nr[i] > 1) x = nb[i]; }
      if (x < 0) break; d += dist2(q, x); p = q; q = x;
    }
    return d;
  };
  const pace = (c, b, gap) => c === 'primary' || c === 'trunk' ? PACE[c][Math.max(Math.min(b, 1), b - (gap < 200 ? 0 : gap < 400 ? 1 : gap < 800 ? 2 : 3))] : c === 'secondary' || c === 'tertiary' ? Math.min(PACE[c][b], gap < 800 ? c === 'secondary' ? 55 : 42 : 99) : (PACE[c] || PACE.minor)[b];
  const slow = SLOW_ROADS(g.ll(0)); // no signed limits in the map there, and winding roads
  const extra = !g.rule ? () => 0 : e => { const l = g.rule[e], m = len[e]; return l === 2 ? 1e5 + m * 30 : l === 1 ? m * (g.zone[e] ? .3 : 30) : (l === 3 ? m * .5 : 0) + (RK[cid[e]] < 2 ? m * .05 : 0); }; // what only counts for the choice: roads closed to this truck or bus, then small streets
  const heavy = rig ? rig.kind === 'truck' ? 1.06 : 1.04 : 1, top = rig ? 98 : 999;
  const time = (e, gap) => car ? heavy * len[e] / (Math.min(slow?.[CN[cid[e]]] || 999, top, pace(CN[cid[e]], built(src[e] < N0 ? src[e] : to[e] < N0 ? to[e] : 0), gap)) / 3.6) * (g.rough.has(src[e]) && g.rough.has(to[e]) ? slow ? 1.1 : 1.35 : 1) : sec[e];
  const brg = (a, b) => Math.atan2(X[b] - X[a], Y[a] - Y[b]);
  const dist2 = (a, b) => Math.hypot(X[b] - X[a], Y[b] - Y[a]) * U;
  // from a road piece, walk to the next junction (state = the first piece): time, length, last piece, heading at both ends
  // the roads the driver has just refused (turned away from, or left behind): taking them again counts as `pen` seconds more
  const refused = new Set();
  if (back?.pen) for (const [lng, lat, dirn] of back.gates) {
    const [gx, gy] = toWorld([lng, lat]), R = 22 / U;
    for (let e = 0; e < g.M; e++) {
      const a = src[e], b = to[e], ax = X[a], ay = Y[a], dx = X[b] - ax, dy = Y[b] - ay; if ((ax < gx - R && X[b] < gx - R) || (ax > gx + R && X[b] > gx + R) || (ay < gy - R && Y[b] < gy - R) || (ay > gy + R && Y[b] > gy + R)) continue;
      const l = dx * dx + dy * dy, z = l ? Math.max(0, Math.min(1, ((gx - ax) * dx + (gy - ay) * dy) / l)) : 0; if (Math.hypot(gx - ax - z * dx, gy - ay - z * dy) > R) continue;
      if (Math.abs(((Math.atan2(dx, -dy) * 180 / Math.PI - dirn + 540) % 360 + 360) % 360 - 180) < 50) refused.add(e);
    }
  }
  const segs = new Map(), next = e => { const v = to[e]; for (let i = head[v]; i >= 0; i = nxt[i]) if (to[i] !== src[e]) return i; return -1; };
  const seg = e0 => {
    let q = segs.get(e0); if (q) return q;
    const P = [src[e0], to[e0]]; const gap = car ? apart(e0) : 0; let e = e0, w = time(e, gap), d = len[e], n = 0, no = refused.has(e), x = extra(e);
    while (mid(to[e]) && n++ < 5000) { const f = next(e); if (f < 0) break; e = f; if (refused.has(e)) no = true; w += time(e, gap); x += extra(e); d += len[e]; P.push(to[e]); if (e === e0) break; }
    let i = 1; while (i < P.length - 1 && dist2(P[0], P[i]) < 14) i++; let k = P.length - 2; while (k > 0 && dist2(P[k], P[P.length - 1]) < 14) k--;
    q = { end: to[e], last: e, w, d, gap, no: (no ? back.pen : 0) + x, b0: brg(P[0], P[i]), b1: brg(P[k], P[P.length - 1]) }; segs.set(e0, q); return q;
  };
  const LAST = { sec: 0, pen: 0 };
  // seconds lost at a junction (also shown in the arrival time) and what only counts for the choice
  const cross = (a, q, e) => {
    LAST.sec = LAST.pen = 0; const u = q.end; if (!car) { LAST.sec = deg[u] > 2 ? JUNCTION[mode] : 0; return LAST; }
    const ci = cid[q.last], co = cid[e], fi = FR[ci], fo = FR[co], ri = RK[ci], ro = RK[co];
    if (to[e] === src[q.last]) { LAST.sec = 20; return LAST; } // end of a dead-end street
    const n = seg(e); let ang = (n.b0 - q.b1) * 180 / Math.PI; ang = ((ang + 540) % 360 + 360) % 360 - 180; const A = Math.abs(ang);
    if ((fi || fo) && A > 130 && q.d > 12 && n.d > 12) LAST.pen += 7200; // never turn back on a highway, onto the exit or ramp of the other direction
    if ((MW[ci] && !ro) || (MW[co] && !ri)) LAST.pen += 7200; // nor through the gaps in the median kept for police and snow ploughs
    if (fi && fo) return LAST;
    if (A > 150) { LAST.sec = 15; LAST.pen += ri && ro ? 900 : 0; } if (rig && A > 115) LAST.pen += 90; // a long vehicle and a very sharp corner
    if (deg[u] < 3) return LAST;
    let rx = 0, one = false; for (let k = 0; k < deg[u]; k++) { const i = u * S + k; if (dir[i] !== 3) one = true; if (nb[i] !== src[q.last] && nb[i] !== to[e]) rx = Math.max(rx, nr[i] - 1); }
    const r = Math.min(ri, 4); rx = Math.min(rx, 4);
    let c = rx > r ? (rx > 2 ? 9 : 5) : rx === r ? (r > 1 ? 5 : r ? 3 : 0) : rx ? .7 : 0;
    if (A >= 30) { c += 7.5 / (1 + Math.exp(6.5 - 13 * A / 180)); if (ang < 0 && ri > 1) c += 3; if (rx <= r && ro > ri) c += 4; }
    if (rig) c *= 1.25; LAST.sec += one ? c * .7 : c; // a divided road is crossed in two halves
    if (ri && !ro) LAST.pen += 25; // parking lots and driveways are for getting there, not for going through
    return LAST;
  };
  const vmax = car ? 100 : mode === 'bike' ? 18 : 4.8, PERM = car ? .01 : 0; // between two equal ways, the shorter one
  const h = a => dist2(a, t) * .995 * (3.6 / vmax + PERM);
  const G = new Float64Array(M).fill(Infinity), from = new Int32Array(M).fill(-1), done = new Uint8Array(M), lost = new Float32Array(M);
  const heap = [], push = it => { heap.push(it); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const reach = (e, c, p, l) => { if (done[e]) return; const q = seg(e), ng = c + q.w + q.d * PERM + q.no; if (ng < G[e]) { G[e] = ng; from[e] = p; lost[e] = l; push([ng + h(q.end), e]); } };
  for (let e = head[s]; e >= 0; e = nxt[e]) reach(e, 0, -1, 0);
  let goal = -1;
  while (heap.length) {
    const [, a] = pop(); if (done[a]) continue; done[a] = 1; const q = seg(a), u = q.end;
    if (u === t) { goal = a; break; }
    for (let e = head[u]; e >= 0; e = nxt[e]) {
      if (done[e] || (to[e] === src[q.last] && deg[u] > 1)) continue; // turning round only at a dead end
      const x = cross(a, q, e); reach(e, G[a] + x.sec + x.pen, a, x.sec);
    }
  }
  if (goal < 0) return null;
  // back to a list of points, with the seconds of every piece and every junction for the arrival time
  const chain = []; for (let a = goal; a >= 0; a = from[a]) chain.push(a); chain.reverse();
  const path = [s], secs = new Map(), wait = new Map();
  for (const a of chain) { wait.set(src[a], lost[a]); const q = seg(a); let e = a, n = 0; for (;;) { secs.set(src[e] * N + to[e], time(e, q.gap)); path.push(to[e]); if (e === q.last || n++ > 5000) break; e = next(e); } }
  return { path, N, secs, wait, cost: G[goal], dist: chain.reduce((d, a) => d + seg(a).d, 0) };
}

/* ---------- route description (OSRM-like) ---------- */
const bearing = (a, b) => { const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r), x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r); return (Math.atan2(y, x) / r + 360) % 360; };
function modifier(turn) {
  const a = Math.abs(turn), side = turn > 0 ? 'right' : 'left';
  if (a < 22) return 'straight'; if (a < 55) return 'slight ' + side; if (a < 125) return side; if (a < 165) return 'sharp ' + side; return 'uturn';
}
function describe(g, way, mode) {
  const { path, N, secs, wait } = way, nameOf = namer(g, path, mode), edge = (a, b) => { for (let e = g.head[a]; e >= 0; e = g.nxt[e]) if (g.to[e] === b) return e; return -1; };
  // no spikes: a short out-and-back (the start snapped just past a junction, or a tile seam) is cut out
  for (let i = 1; i < path.length - 1; i++) {
    const a = g.ll(path[i - 1]), p = g.ll(path[i]), b = g.ll(path[i + 1]);
    if (hav(a, p) < 30 && hav(p, b) < 30 && Math.abs(((bearing(p, b) - bearing(a, p) + 540) % 360) - 180) > 150) {
      const ok = path[i - 1] === path[i + 1] || edge(path[i - 1], path[i + 1]) >= 0;
      if (ok) { path.splice(path[i - 1] === path[i + 1] ? i : i, path[i - 1] === path[i + 1] ? 2 : 1); i = Math.max(0, i - 2); }
    }
  }
  const coords = path.map(g.ll), edges = [];
  for (let i = 0; i < path.length - 1; i++) {
    const e = edge(path[i], path[i + 1]); let w = e < 0 ? 0 : g.sec[e];
    w = (secs.get(path[i] * N + path[i + 1]) ?? w) + (wait.get(path[i]) || 0); // driving time, and the wait at the junction it starts from
    edges.push({ w, d: e < 0 ? 0 : g.len[e], cls: e < 0 ? '' : g.CN[g.cid[e]], name: nameOf(path[i], path[i + 1]), deg: g.deg[path[i]] });
  }
  // carry names over short unnamed pieces (crossings, temporary nodes)
  for (let i = 0; i < edges.length; i++) if (!edges[i].name && edges[i].d < 40) edges[i].name = (edges[i - 1] || edges[i + 1] || {}).name || '';
  // smooth names: short pieces named after a crossing street take the name of the road around them
  const runs = []; for (const e of edges) { const r = runs[runs.length - 1]; if (r && r.name === e.name) { r.len += e.d; r.list.push(e); } else runs.push({ name: e.name, len: e.d, list: [e] }); }
  for (let i = 1; i < runs.length - 1; i++) if (runs[i].len < 70 && runs[i - 1].name === runs[i + 1].name) for (const e of runs[i].list) e.name = runs[i - 1].name;
  for (let i = 1; i < runs.length; i++) if (runs[i].len < 25 && i < runs.length - 1) for (const e of runs[i].list) e.name = runs[i - 1].list[0].name;
  if (edges.length > 1 && !edges[0].name) edges[0].name = edges[1].name;
  if (edges.length > 1 && !edges[edges.length - 1].name) edges[edges.length - 1].name = edges[edges.length - 2].name;
  const steps = []; let cur = null;
  const start = (i, type, mod) => {
    cur = { maneuver: { type, modifier: mod, location: coords[i], bearing_after: Math.round(bearing(coords[i], coords[Math.min(i + 1, coords.length - 1)])) }, name: edges[i]?.name || '', distance: 0, duration: 0, geometry: { type: 'LineString', coordinates: [coords[i]] }, mode: { car: 'driving', bike: 'cycling', foot: 'walking' }[mode] };
    steps.push(cur);
  };
  // the first few metres (from where the car is to the road) carry the road's own name, so no "new name" at the start
  for (let i = 1, d = edges[0].d; i < edges.length && d < 20; d += edges[i].d, i++) if (edges[i].name) for (let j = 0; j < i; j++) edges[j].name = edges[i].name;
  start(0, 'depart');
  // The turn as a driver feels it: the road's heading over ~45 m BEFORE the junction against its heading over
  // ~45 m AFTER it, skipping the 10 m around the junction itself. Divided roads join through short connector
  // pieces (hooks, little loops), so a turn measured on one tiny piece can read "straight" when it is a real left.
  const cum = [0]; for (let i = 0; i < edges.length; i++) cum.push(cum[i] + edges[i].d);
  const total = cum[cum.length - 1];
  const ptAt = x => {
    x = Math.max(0, Math.min(total, x)); let lo = 1, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; }
    const A = coords[lo - 1], B = coords[lo], L = cum[lo] - cum[lo - 1] || 1, t = (x - cum[lo - 1]) / L;
    return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
  };
  const turnAt = i => {
    const x = cum[i], a = ptAt(x - 55), b = ptAt(x - 10), c = ptAt(x + 10), d = ptAt(x + 55);
    if (hav(a, b) < 6 || hav(c, d) < 6) return ((bearing(coords[i], coords[Math.min(i + 1, coords.length - 1)]) - bearing(coords[Math.max(i - 1, 0)], coords[i]) + 540) % 360) - 180;
    return ((bearing(c, d) - bearing(a, b) + 540) % 360) - 180;
  };
  // pass 1: where the maneuvers are
  const man = new Map(); let lastM = 0;
  for (let i = 1; i < edges.length; i++) {
    const turn = turnAt(i);
    const named = edges[i].name !== edges[i - 1].name && edges[i].name && edges[i - 1].name;
    const sameRoad = edges[i].name && edges[i].name === edges[i - 1].name;
    const ramp = edges[i].cls.endsWith('_ramp') && !edges[i - 1].cls.endsWith('_ramp');
    const offRamp = !edges[i].cls.endsWith('_ramp') && edges[i - 1].cls.endsWith('_ramp');
    const junction = edges[i].deg > 2;
    if (ramp) { man.set(i, { type: 'on ramp', turn }); lastM = i; continue; }
    if (offRamp) { man.set(i, { type: 'merge', turn }); lastM = i; continue; }
    if (named) {
      // the street changes here, but the turn may sit a little before (the connector pieces carry the new name late):
      // put the maneuver on the node with the strongest turn within 75 m back
      let at = i, best = Math.abs(turn);
      for (let j = i - 1; j > lastM && cum[i] - cum[j] <= 75; j--) { const t = Math.abs(turnAt(j)); if (t >= 30 && t > best + 8) { best = t; at = j; } }
      for (const k of [...man.keys()]) if (k >= at && k < i) man.delete(k);
      if (man.has(lastM) && lastM !== 0 && cum[at] - cum[lastM] < 25 && man.get(lastM).type === 'turn') { man.get(lastM).name = edges[i].name; continue; }
      man.set(at, { type: 'named', turn: turnAt(at), name: edges[i].name }); lastM = at; continue;
    }
    if (junction && Math.abs(turn) >= (sameRoad ? 60 : 35) && cum[i] - cum[lastM] > 25) {
      // a bend in the same road right before a named change is that change's turn: let the named step take it
      man.set(i, { type: "turn", turn }); lastM = i;
    }
  }
  // pass 2: the steps
  for (let i = 0; i < edges.length; i++) {
    const m = i > 0 && man.get(i);
    if (m) {
      const t = m.turn, A = Math.abs(t), mod = A < 12 ? 'straight' : modifier(A < 22 ? Math.sign(t) * 22 : t);
      if (m.type === 'named') start(i, A < 12 ? 'new name' : A < 40 ? 'continue' : 'turn', mod);
      // an exit that loops right round within a few metres is still an exit, never a U-turn
      else start(i, m.type, m.type === 'turn' ? mod : m.type === 'on ramp' && A > 125 ? 'slight right' : modifier(t));
      if (m.name) cur.name = m.name;
    }
    cur.distance += edges[i].d; cur.duration += edges[i].w; cur.geometry.coordinates.push(coords[i + 1]);
  }
  // join tiny steps into the previous one (zig-zags at crossings)
  for (let i = steps.length - 1; i > 1; i--) if (steps[i].distance < 12 && steps[i].maneuver.type !== 'on ramp') { const p = steps[i - 1]; p.distance += steps[i].distance; p.duration += steps[i].duration; p.geometry.coordinates.push(...steps[i].geometry.coordinates.slice(1)); steps.splice(i, 1); }
  for (let i = steps.length - 1; i > 0; i--) { const st = steps[i], p = steps[i - 1];
    if (st.name === p.name && (st.maneuver.type === 'new name' || (st.maneuver.type === 'merge' && st.maneuver.modifier === 'straight'))) { p.distance += st.distance; p.duration += st.duration; p.geometry.coordinates.push(...st.geometry.coordinates.slice(1)); steps.splice(i, 1); } }
  // sharp corners at a junction: a link between two roads has no step of its own, but the car's turn signal needs it
  const inStep = new Map(); for (const st of steps) for (const p of st.geometry.coordinates) inStep.set(p, st);
  for (let i = 1; i < edges.length; i++) if (edges[i].deg > 2) {
    const x = cum[i], st = inStep.get(coords[i]), bend = y => ((bearing(ptAt(y + 6), ptAt(y + 25)) - bearing(ptAt(y - 25), ptAt(y - 6)) + 540) % 360) - 180;
    if (!st) continue;
    if (Math.abs(bend(x)) >= 40) { (st.corners || (st.corners = [])).push(coords[i]); continue; }
    // a link that leaves the road going straight on: its bend comes a little after the point where it leaves
    const on = bearing(coords[i - 1], coords[i]); let split = false;
    for (let e = g.head[path[i]]; e >= 0 && !split; e = g.nxt[e]) if (g.to[e] !== path[i - 1] && g.to[e] !== path[i + 1]) split = Math.abs(((bearing(coords[i], g.ll(g.to[e])) - on + 540) % 360) - 180) < 30;
    if (split) for (let j = i + 1; j < edges.length && cum[j] - x <= 45; j++) if (Math.abs(bend(cum[j])) >= 50) { const sj = inStep.get(coords[j]); if (sj) (sj.corners || (sj.corners = [])).push(coords[j]); break; }
  }
  // little hooks and loops where a divided road ends (connector pieces) are drawn as one clean line
  // (never a real corner: a street corner or a driveway cut short here ran across the grass. The points left out are within 4 m of the new line, or the whole loop comes back to within 6 m)
  const onRoad = (c, i, j) => { if (hav(c[i], c[j]) < 6) return true;
    const kx = Math.cos(c[i][1] * Math.PI / 180) * 111320, x = (c[j][0] - c[i][0]) * kx, y = (c[j][1] - c[i][1]) * 110540, L = Math.hypot(x, y);
    for (let n = i + 1; n < j; n++) { const px = (c[n][0] - c[i][0]) * kx, py = (c[n][1] - c[i][1]) * 110540, t = Math.max(0, Math.min(1, (px * x + py * y) / (L * L))); if (Math.hypot(px - x * t, py - y * t) > 4) return false; }
    return true; };
  const dehook = c => { const o = [c[0]];
    for (let i = 0; i < c.length - 1;) {
      let len = 0, cut = -1;
      for (let j = i + 1; j < c.length && len < 30; j++) { len += hav(c[j - 1], c[j]); if (j > i + 1 && hav(c[i], c[j]) < 0.8 * len && onRoad(c, i, j)) cut = j; }
      const n = cut > 0 ? cut : i + 1; o.push(c[n]); i = n;
    }
    return o; };
  for (const st of steps) if (st.geometry.coordinates.length > 2) st.geometry.coordinates = dehook(st.geometry.coordinates);
  const last = coords[coords.length - 1];
  steps.push({ maneuver: { type: 'arrive', location: last, bearing_after: 0 }, name: '', distance: 0, duration: 0, geometry: { type: 'LineString', coordinates: [last, last] } });
  const distance = edges.reduce((s, e) => s + e.d, 0), duration = edges.reduce((s, e) => s + e.w, 0);
  return { code: 'Ok', offline: true, routes: [{ offline: true, distance, duration, geometry: { type: 'LineString', coordinates: dehook(coords) }, legs: [{ steps, distance, duration }] }] };
}

/* ---------- entry ---------- */
const tileCache = new Map();
async function getTile(x, y, once) {
  const k = x + '/' + y;
  if (!tileCache.has(k)) {
    if (once) { const b = await self.GPSPK?.tile(Z, x, y); return b ? decodeTile(b, x, y) : null; } // a very long trip: thousands of squares, not kept in memory
    const b = await self.GPSPK?.tile(Z, x, y) || await caches.match(TILE(x, y)).then(r => r && r.arrayBuffer());
    tileCache.set(k, b ? decodeTile(b, x, y) : null);
  }
  return tileCache.get(k);
}
/* Long trips (Québec to Rimouski is over 10,000 map squares in a box): read only a band along the way the trip was
   planned with internet. Every street near the car, the destination and the way back to the planned road; only the
   bigger roads in between. */
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
function bandOf(from, to, line) {
  const at = p => line.reduce((m, q, i) => { const d = hav(p, q); return d < m[0] ? [d, i] : m; }, [Infinity, 0])[1];
  const i = at(from), j = at(to), mid = i <= j ? line.slice(i, j + 1) : line.slice(j, i + 1).reverse();
  const pts = [from, ...mid, to], want = new Map();
  const mark = (p, full, r = full ? 2 : 1) => {
    const [wx, wy] = toWorld(p), cx = Math.floor(wx / EXT), cy = Math.floor(wy / EXT);
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) { const k = x + '/' + y; want.set(k, want.get(k) || full); }
  };
  for (let n = 1; n < pts.length; n++) {
    const a = pts[n - 1], b = pts[n], steps = Math.max(1, Math.ceil(hav(a, b) / 800)), join = n === 1 || n === pts.length - 1;
    for (let s = 0; s <= steps; s++) { const p = [a[0] + (b[0] - a[0]) * s / steps, a[1] + (b[1] - a[1]) * s / steps]; mark(p, join || hav(p, from) < 6000 || hav(p, to) < 6000); }
  }
  // the next exit to turn around can be far past the start, on the planned road or on another highway taken by mistake
  mark(from, false, 5);
  for (const [k, d] of [[i, -1], [i, 1]]) for (let n = k, run = 0; line[n] && run < 20000; n += d) { mark(line[n], false); if (line[n + d]) run += hav(line[n], line[n + d]); }
  if (want.size > 4000) throw new Error('That trip is too long to plan offline.');
  return want;
}
// a country road that runs on past this square (in the south of Nicoya the only road is a plain gravel one), not a short street
const through = f => f.tags.class === 'minor' && f.lines.some(l => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const [x, y] of l) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return Math.max(x1 - x0, y1 - y0) > EXT * .3; });
async function readTiles(want, country) { // want: "x/y" -> every street (true) or only the bigger roads
  const all = [...want], out = []; let missing = 0;
  for (let n = 0; n < all.length; n += 24) await Promise.all(all.slice(n, n + 24).map(async ([k, full]) => {
    const [x, y] = k.split('/').map(Number), t = await getTile(x, y, !full && all.length > 2500); if (!t) { missing++; return; }
    out.push({ x, y, k: x * 65536 + y, roads: full ? t.roads : t.roads.filter(f => MAJOR.has(f.tags.class) || (country && through(f))), names: full ? t.names : t.names.filter(f => MAJOR.has(f.tags.class)) });
  }));
  out.sort((a, b) => a.k - b.k); // same order every time, same answer every time
  return { tiles: out, missing };
}
/* The map squares worth reading: an oval around both ends, so a bridge or a highway off to the side is seen too. Every
   street close to the straight way and to both ends, only the bigger roads farther out. */
const MAX_TILES = 1500;
function oval(from, to, wide, less = 0) {
  const D = hav(from, to), full = less ? 0 : D * 1.12 + 5000, all = (wide ? D * 1.9 + 24000 : D * 1.3 + 9000) - less, want = new Map();
  const a = toWorld(from), b = toWorld(to), U = 40075016.7 * Math.cos((from[1] + to[1]) / 2 * Math.PI / 180) / WORLD, half = EXT * U * .75, r = all / U; // half a square, so one that is only touched counts
  if (Math.PI / 4 * all * Math.sqrt(all * all - D * D) / (EXT * U) ** 2 > MAX_TILES) return null;
  for (let x = Math.floor((Math.min(a[0], b[0]) - r) / EXT); x <= (Math.max(a[0], b[0]) + r) / EXT; x++) for (let y = Math.floor((Math.min(a[1], b[1]) - r) / EXT); y <= (Math.max(a[1], b[1]) + r) / EXT; y++) {
    const cx = (x + .5) * EXT, cy = (y + .5) * EXT, d1 = Math.hypot(cx - a[0], cy - a[1]) * U, d2 = Math.hypot(cx - b[0], cy - b[1]) * U;
    if (d1 + d2 <= all + half) want.set(x + '/' + y, d1 + d2 <= full + half || Math.min(d1, d2) < (less ? 1200 : 3000));
  }
  return want;
}
/* A long trip that was never planned with internet, in a country saved whole (Costa Rica from one end to the other): every
   street around both ends, the bigger roads in between. */
const FAR_TILES = 16500; // squares really on the device: all of Costa Rica, sea included
const streetPacks = async () => { try { return new Set((await (await caches.open(self.GPSPK.CACHE)).keys()).map(r => r.url.split('/pack/streets/')[1]).filter(Boolean)); } catch { return null; } };
function far(from, to, wide, have) { // wide: a gulf or a mountain range to go around
  const D = hav(from, to), all = wide ? Math.max(D * 1.6 + 40000, 185000) : D * 1.2 + 15000, want = new Map(), a = toWorld(from), b = toWorld(to), U = 40075016.7 * Math.cos((from[1] + to[1]) / 2 * Math.PI / 180) / WORLD, r = all / U;
  const n = Math.PI / 4 * all * Math.sqrt(all * all - D * D) / (EXT * U) ** 2; if (n > 60000 || (!have && n > 7500)) return null;
  for (let x = Math.floor((Math.min(a[0], b[0]) - r) / EXT); x <= (Math.max(a[0], b[0]) + r) / EXT; x++) for (let y = Math.floor((Math.min(a[1], b[1]) - r) / EXT); y <= (Math.max(a[1], b[1]) + r) / EXT; y++) {
    const cx = (x + .5) * EXT, cy = (y + .5) * EXT, d1 = Math.hypot(cx - a[0], cy - a[1]) * U, d2 = Math.hypot(cx - b[0], cy - b[1]) * U;
    if (d1 + d2 <= all && (n < 2500 || !have || have.has((x >> 4) + '/' + (y >> 4)))) want.set(x + '/' + y, Math.min(d1, d2) < 12000);
  }
  return want.size && want.size <= FAR_TILES ? want : null;
}
/* The last graph is kept: a new way to the same place (a missed turn, another road taken) is found on it at once. */
let kept = null, farWay = null; // farWay: the last trip found across a whole country, so a missed turn reads only the squares along it
async function graph(from, to, mode, avoid, wide, line, have, rig, law) {
  const w = wide == null || typeof wide === 'string' ? null : oval(from, to, wide, 2500), key = mode + (avoid || '') + (rig ? JSON.stringify(rig) + Math.floor(Date.now() / 18e5) : '');
  if (kept && kept.key === key && w && [...w].every(([k, full]) => kept.want.has(k) && (!full || kept.want.get(k)))) return kept;
  kept = null; // free it before making another
  const want = wide == null ? bandOf(from, to, line) : wide === 'far' || wide === 'farther' ? far(from, to, wide === 'farther', have) : oval(from, to, wide), { tiles, missing } = await readTiles(want, typeof wide === 'string' || (wide == null && line === farWay?.line));
  if (!tiles.length) throw new Error('This trip is outside your saved offline areas.');
  if (tileCache.size > 700) for (const k of tileCache.keys()) if (!want.has(k)) tileCache.delete(k);
  const g = build(tiles, mode, avoid); if (rig && law) rules(g, law, rig, from);
  return kept = { g, missing, want, key };
}
async function plan(from, to, mode, hdg, line, avoid, quick, back, rig, law) {
  const D = hav(from, to), tries = [false, true].filter(wide => oval(from, to, wide)); if (line?.length > 1) tries.push(null); // too far for an oval, or the next exit is outside it
  const ovals = tries.length, have = D < 600e3 ? await streetPacks() : null;
  if (quick && !(line?.length > 1) && farWay && hav(farWay.to, to) < 50) { line = farWay.line; tries.push(null); }
  if (!ovals && far(from, to, false, have)) tries.push('far');
  if ((!ovals || (mode === 'car' && !quick)) && far(from, to, true, have)) tries.push('farther'); // only when nothing was found: the two sides of a gulf
  if (!tries.length) throw new Error('That trip is too long to plan offline. Plan it once with internet first.');
  let won = null, err = null;
  for (const wide of tries) {
    if (won && wide === 'farther' && ovals !== 1 && tries[0] !== 'far') break; // it was already looked at widely
    try {
      const { g, missing } = await graph(from, to, mode, avoid, wide, line, have, rig, law), s = near(g, from, hdg), t = near(g, to, null, true);
      if (!s || !t || s.off > 1500 || t.off > 3000) throw new Error('No saved road near ' + (!s || s.off > 1500 ? 'your start' : 'the destination') + '. Save that area for offline first.');
      const find = free => {
        if (g.rule) { g.zone.fill(0); local(g, s, free); local(g, t, free); }
        const ends = join(g, s, t);
        try { const p = best(g, ends.s, ends.t, mode, back, rig); return p && { cost: p.cost, dist: p.dist, out: describe(g, p, mode) }; } finally { clean(g); }
      };
      let r = find(!!g.rule);
      if (r && g.rule) { // a street for deliveries only in the middle of the trip: keep strictly to the first open road instead
        const wrong = x => { const w = x.out.routes[0]; x.bad = self.GPSLAW.look(law, w.legs.flatMap(l => l.steps.flatMap(s => s.geometry.coordinates)), rig, Date.now(), w.duration).bad.reduce((n, b) => n + 200 + b.b - b.a, 0); return x.bad; };
        if (wrong(r)) { const q = find(false); if (q && wrong(q) < r.bad) r = q; }
      }
      if (!r) { if (won) break; throw new Error(missing ? 'Part of this trip is outside your saved offline areas.' : 'No route found in your saved map.'); }
      r.far = typeof wide === 'string'; if (!won || r.cost < won.cost) won = r;
      if (quick || mode !== 'car' || D < 1500 || r.dist < D * (SLOW_ROADS(from) ? 1.35 : 1.7)) break; // a big way round: look once more, wider, for a bridge or a highway
    } catch (e) { err ||= e; if (won) break; }
  }
  if (!won) throw err;
  if (won.far) farWay = { to, line: won.out.routes[0].geometry.coordinates };
  return won.out;
}
onmessage = async ({ data }) => { jobs = jobs.then(() => work(data)); }; // one at a time: they share the graph
let jobs = Promise.resolve();
let law = null; // the truck and bus rules, sent once by the page
async function work({ id, from, to, mode, hdg, line, avoid, quick, back, rig, rules }) {
  try {
    if (rules) law = await self.GPSLAW.open(rules); if (mode !== 'car') rig = null;
    let result = null; const no = mode === 'car' ? (avoid?.highways ? 'h' : '') + (avoid?.tolls ? 't' : '') : '';
    if (no) try { result = await plan(from, to, mode, hdg, line, no, quick, back, rig, law); } catch {} // no way without them: the best way there is
    result ||= await plan(from, to, mode, hdg, line, '', quick, back, rig, law);
    postMessage({ id, ok: true, result });
  } catch (e) { postMessage({ id, ok: false, error: e.message }); }
}
