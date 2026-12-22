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
const CAR = { motorway: 90, trunk: 70, primary: 45, secondary: 40, tertiary: 35, minor: 28, service: 12, track: 10 };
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
  return CAR[c] || c === 'path' ? (sub === 'steps' ? 3 : 4.8) : 0;
}

/* ---------- graph ---------- */
function build(tiles, mode) {
  const id = new Map(), X = [], Y = [], adj = [], names = new Map();
  const node = (x, y) => { const k = x * WORLD + y; let i = id.get(k); if (i === undefined) { i = X.length; id.set(k, i); X.push(x); Y.push(y); adj.push([]); } return i; };
  const key = (x, y) => x * WORLD + y;
  const ll = i => [X[i] / WORLD * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * Y[i] / WORLD))) * 180 / Math.PI];
  // names: every vertex of a named line remembers the name
  for (const t of tiles) for (const f of t.names) {
    const n = f.tags['name:latin'] || f.tags.name || f.tags.ref; if (!n) continue;
    for (const l of f.lines) for (const [x, y] of l) { const k = key(x, y); const s = names.get(k); if (!s) names.set(k, [n]); else if (!s.includes(n)) s.push(n); }
  }
  // fallback: the street name drawn closest to the middle of the road piece (labels are stored as separate lines)
  const grid = new Map(), CELL = 48;
  for (const t of tiles) for (const f of t.names) {
    const n = f.tags['name:latin'] || f.tags.name || f.tags.ref; if (!n) continue;
    for (const l of f.lines) for (let i = 0; i < l.length; i++) {
      const [x, y] = l[i], [x2, y2] = l[Math.min(i + 1, l.length - 1)];
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x, y2 - y) / CELL));
      for (let j = 0; j < steps; j++) { const px = x + (x2 - x) * j / steps, py = y + (y2 - y) * j / steps, k = Math.floor(px / CELL) + ':' + Math.floor(py / CELL); let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(px, py, n); }
    }
  }
  const near = (x, y) => {
    let best = '', bd = 40 * 40; const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = grid.get((cx + i) + ':' + (cy + j)); if (c) for (let k = 0; k < c.length; k += 3) { const d = (c[k] - x) ** 2 + (c[k + 1] - y) ** 2; if (d < bd) { bd = d; best = c[k + 2]; } } }
    return best;
  };
  const nameOf = (a, b) => { const A = names.get(key(X[a], Y[a])) || [], B = names.get(key(X[b], Y[b])) || []; return A.find(n => B.includes(n)) || (A.length === 1 && !B.length ? A[0] : !A.length && B.length === 1 ? B[0] : '') || near((X[a] + X[b]) / 2, (Y[a] + Y[b]) / 2); };
  // boundary points of clipped lines are matched with a small tolerance across neighbouring tiles
  const edgeNode = new Map();
  const bnode = (x, y, vert) => {
    const along = vert ? y : x, fixed = vert ? x : y;
    for (const d of [0, -1, 1, -2, 2]) { const k = (vert ? 'v' : 'h') + fixed + ':' + (along + d); const i = edgeNode.get(k); if (i !== undefined) return i; }
    const i = node(x, y); edgeNode.set((vert ? 'v' : 'h') + fixed + ':' + along, i); return i;
  };
  for (const t of tiles) {
    const x0 = t.x * EXT, y0 = t.y * EXT, x1 = x0 + EXT, y1 = y0 + EXT;
    const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    for (const f of t.roads) {
      const v = speed(mode, f.tags); if (!v) continue;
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
            else if (!pin && !ins) { prev = [x, y]; continue; }
            if (segStart) a = bnode(segStart[0], segStart[1], segStart[2]);
            const b = node(x, y); add(a, b, v, ow, cls); pi = b;
          } else if (ins) pi = node(x, y);
          prev = [x, y]; pin = ins;
        }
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
    const d = metres(a, b), w = d / (v / 3.6);
    if (ow !== -1) adj[a].push(b, w, d, cls);
    if (ow !== 1) adj[b].push(a, w, d, cls);
  }
  function metres(a, b) { return hav(ll(a), ll(b)); }
  // connected pieces of the network: trips start and end on the main network, not on an isolated path
  const comp = new Int32Array(X.length).fill(-1), size = []; const undirected = Array.from({ length: X.length }, () => []);
  for (let a = 0; a < adj.length; a++) for (let i = 0; i < adj[a].length; i += 4) { undirected[a].push(adj[a][i]); undirected[adj[a][i]].push(a); }
  for (let s0 = 0; s0 < X.length; s0++) { if (comp[s0] >= 0 || !undirected[s0].length) continue; const c = size.length; let n = 0; const st = [s0]; comp[s0] = c; while (st.length) { const u = st.pop(); n++; for (const v of undirected[u]) if (comp[v] < 0) { comp[v] = c; st.push(v); } } size.push(n); }
  const big = Math.max(0, ...size);
  const main = a => comp[a] >= 0 && size[comp[a]] >= Math.min(200, big * 0.2);
  return { X, Y, adj, ll, nameOf, main };
}
function hav(a, b) {
  const R = 6371008.8, r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const toWorld = ([lng, lat]) => { const s = Math.sin(lat * Math.PI / 180); return [(lng + 180) / 360 * WORLD, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD]; };

/* nearest point on any usable road: returns a temporary node joined to both ends of that road piece */
function snap(g, p, asStart, hdg) {
  const [px, py] = toWorld(p); let best = null;
  // moving car: a road piece going against the way the car drives counts as ~15 m farther (other carriageway)
  const pen = asStart && hdg != null ? 15 / (40075016 * Math.cos(p[1] * Math.PI / 180) / WORLD) : 0;
  const against = (ax, ay, bx, by) => { if (!pen) return false; const b = (Math.atan2(bx - ax, ay - by) * 180 / Math.PI + 360) % 360; return Math.abs(((b - hdg + 540) % 360) - 180) > 110; };
  for (let a = 0; a < g.adj.length; a++) {
    const e = g.adj[a]; if (!g.main(a)) continue;
    for (let i = 0; i < e.length; i += 4) {
      const b = e[i], ax = g.X[a], ay = g.Y[a], dx = g.X[b] - ax, dy = g.Y[b] - ay, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
      const qx = ax + t * dx, qy = ay + t * dy, d = (Math.sqrt((px - qx) ** 2 + (py - qy) ** 2) + (against(ax, ay, g.X[b], g.Y[b]) ? pen : 0)) ** 2;
      if (!best || d < best.d) best = { d, a, b, t, i, qx, qy };
    }
  }
  if (!best) return null;
  const n = g.X.length; g.X.push(best.qx); g.Y.push(best.qy); g.adj.push([]);
  const e = g.adj[best.a], w = e[best.i + 1], len = e[best.i + 2], cls = e[best.i + 3];
  // the reverse direction too, when that road piece allows it (a moving car starts the way it drives)
  const back = g.adj[best.b]; let bi = -1;
  for (let i = 0; i < back.length; i += 4) if (back[i] === best.a) { bi = i; break; }
  const fwdBad = bi >= 0 && against(g.X[best.a], g.Y[best.a], g.X[best.b], g.Y[best.b]), revBad = bi >= 0 && pen && !fwdBad;
  if (asStart) { if (!fwdBad) g.adj[n].push(best.b, w * (1 - best.t), len * (1 - best.t), cls); }
  else g.adj[best.a].push(n, w * best.t, len * best.t, cls);
  if (bi >= 0 && !revBad) { if (asStart) g.adj[n].push(best.a, back[bi + 1] * best.t, back[bi + 2] * best.t, cls); else g.adj[best.b].push(n, back[bi + 1] * (1 - best.t), back[bi + 2] * (1 - best.t), cls); }
  const off = hav(p, g.ll(n));
  return { n, off };
}

/* ---------- A* ---------- */
function astar(g, s, t, vmax) {
  const N = g.X.length, G = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const goal = g.ll(t), hcache = new Float64Array(N).fill(-1);
  const h = i => hcache[i] >= 0 ? hcache[i] : (hcache[i] = hav(g.ll(i), goal) / (vmax / 3.6));
  const heap = [[h(s), s]]; G[s] = 0;
  const push = it => { heap.push(it); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [, u] = pop(); if (done[u]) continue; done[u] = 1;
    if (u === t) break;
    const e = g.adj[u];
    for (let i = 0; i < e.length; i += 4) { const v = e[i], ng = G[u] + e[i + 1]; if (ng < G[v]) { G[v] = ng; from[v] = u; push([ng + h(v), v]); } }
  }
  if (G[t] === Infinity) return null;
  const path = []; for (let u = t; u !== -1; u = from[u]) path.push(u);
  return path.reverse();
}

/* ---------- route description (OSRM-like) ---------- */
const bearing = (a, b) => { const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r), x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r); return (Math.atan2(y, x) / r + 360) % 360; };
function modifier(turn) {
  const a = Math.abs(turn), side = turn > 0 ? 'right' : 'left';
  if (a < 22) return 'straight'; if (a < 55) return 'slight ' + side; if (a < 125) return side; if (a < 165) return 'sharp ' + side; return 'uturn';
}
function describe(g, path, mode) {
  // no spikes: a short out-and-back (the start snapped just past a junction, or a tile seam) is cut out
  for (let i = 1; i < path.length - 1; i++) {
    const a = g.ll(path[i - 1]), p = g.ll(path[i]), b = g.ll(path[i + 1]);
    if (hav(a, p) < 30 && hav(p, b) < 30 && Math.abs(((bearing(p, b) - bearing(a, p) + 540) % 360) - 180) > 150) {
      const e = g.adj[path[i - 1]]; let ok = path[i - 1] === path[i + 1];
      for (let j = 0; j < e.length && !ok; j += 4) if (e[j] === path[i + 1]) ok = true;
      if (ok) { path.splice(path[i - 1] === path[i + 1] ? i : i, path[i - 1] === path[i + 1] ? 2 : 1); i = Math.max(0, i - 2); }
    }
  }
  const coords = path.map(g.ll), edges = [];
  for (let i = 0; i < path.length - 1; i++) {
    const e = g.adj[path[i]]; let w = 0, d = 0, cls = '';
    for (let j = 0; j < e.length; j += 4) if (e[j] === path[i + 1]) { w = e[j + 1]; d = e[j + 2]; cls = e[j + 3]; break; }
    edges.push({ w, d, cls, name: g.nameOf(path[i], path[i + 1]), deg: g.adj[path[i]].length / 4 });
  }
  // carry names over short unnamed pieces (crossings, temporary nodes)
  for (let i = 0; i < edges.length; i++) if (!edges[i].name && edges[i].d < 40) edges[i].name = (edges[i - 1] || edges[i + 1] || {}).name || '';
  // smooth names: short pieces named after a crossing street take the name of the road around them
  const runs = []; for (const e of edges) { const r = runs[runs.length - 1]; if (r && r.name === e.name) { r.len += e.d; r.list.push(e); } else runs.push({ name: e.name, len: e.d, list: [e] }); }
  for (let i = 1; i < runs.length - 1; i++) if (runs[i].len < 70 && runs[i - 1].name === runs[i + 1].name) for (const e of runs[i].list) e.name = runs[i - 1].name;
  for (let i = 1; i < runs.length; i++) if (runs[i].len < 25 && i < runs.length - 1) for (const e of runs[i].list) e.name = runs[i - 1].list[0].name;
  if (edges.length > 1 && !edges[0].name) edges[0].name = edges[1].name;
  if (edges.length > 1 && !edges[edges.length - 1].name) edges[edges.length - 1].name = edges[edges.length - 2].name;
  for (let i = 1; i < edges.length; i++) if (edges[i].deg > 2) edges[i].w += JUNCTION[mode];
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
      else start(i, m.type, m.type === 'turn' ? mod : modifier(t));
      if (m.name) cur.name = m.name;
    }
    cur.distance += edges[i].d; cur.duration += edges[i].w; cur.geometry.coordinates.push(coords[i + 1]);
  }
  // join tiny steps into the previous one (zig-zags at crossings)
  for (let i = steps.length - 1; i > 1; i--) if (steps[i].distance < 12 && steps[i].maneuver.type !== 'on ramp') { const p = steps[i - 1]; p.distance += steps[i].distance; p.duration += steps[i].duration; p.geometry.coordinates.push(...steps[i].geometry.coordinates.slice(1)); steps.splice(i, 1); }
  for (let i = steps.length - 1; i > 0; i--) { const st = steps[i], p = steps[i - 1];
    if (st.name === p.name && (st.maneuver.type === 'new name' || (st.maneuver.type === 'merge' && st.maneuver.modifier === 'straight'))) { p.distance += st.distance; p.duration += st.duration; p.geometry.coordinates.push(...st.geometry.coordinates.slice(1)); steps.splice(i, 1); } }
  // little hooks and loops where a divided road ends (connector pieces) are drawn as one clean line
  const dehook = c => { const o = [c[0]];
    for (let i = 0; i < c.length - 1;) {
      let len = 0, cut = -1;
      for (let j = i + 1; j < c.length && len < 30; j++) { len += hav(c[j - 1], c[j]); if (j > i + 1 && hav(c[i], c[j]) < 0.8 * len) cut = j; }
      const n = cut > 0 ? cut : i + 1; o.push(c[n]); i = n;
    }
    return o; };
  for (const st of steps) if (st.geometry.coordinates.length > 2) st.geometry.coordinates = dehook(st.geometry.coordinates);
  const last = coords[coords.length - 1];
  steps.push({ maneuver: { type: 'arrive', location: last, bearing_after: 0 }, name: '', distance: 0, duration: 0, geometry: { type: 'LineString', coordinates: [last, last] } });
  const distance = edges.reduce((s, e) => s + e.d, 0), duration = edges.reduce((s, e) => s + e.w, 0);
  return { code: 'Ok', offline: true, routes: [{ distance, duration, geometry: { type: 'LineString', coordinates: dehook(coords) }, legs: [{ steps, distance, duration }] }] };
}

/* ---------- entry ---------- */
const tileCache = new Map();
async function loadTiles(from, to, pad) {
  const lo = toWorld([Math.min(from[0], to[0]), Math.max(from[1], to[1])]), hi = toWorld([Math.max(from[0], to[0]), Math.min(from[1], to[1])]);
  const m = pad * EXT;
  const tx0 = Math.floor((lo[0] - m) / EXT), tx1 = Math.floor((hi[0] + m) / EXT), ty0 = Math.floor((lo[1] - m) / EXT), ty1 = Math.floor((hi[1] + m) / EXT);
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 900) throw new Error('That trip is too long to plan offline. Try a closer destination.');
  const out = []; let missing = 0;
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) {
    const k = x + '/' + y;
    if (!tileCache.has(k)) {
      const b = await self.GPSPK?.tile(Z, x, y) || await caches.match(TILE(x, y)).then(r => r && r.arrayBuffer());
      tileCache.set(k, b ? decodeTile(b, x, y) : null);
    }
    const t = tileCache.get(k);
    if (t) out.push({ x, y, roads: t.roads, names: t.names }); else missing++;
  }
  return { tiles: out, missing };
}
onmessage = async ({ data: { id, from, to, mode, hdg } }) => {
  try {
    const straight = hav(from, to);
    const pad = Math.max(1, Math.min(4, Math.ceil(straight * 0.25 / 2400)));
    const { tiles, missing } = await loadTiles(from, to, pad);
    if (!tiles.length) throw new Error('This trip is outside your saved offline areas.');
    const g = build(tiles, mode);
    const s = snap(g, from, true, hdg), t = snap(g, to, false);
    if (!s || !t || s.off > 400 || t.off > 400) throw new Error('No saved road near ' + (!s || s.off > 400 ? 'your start' : 'the destination') + '. Save that area for offline first.');
    const path = astar(g, s.n, t.n, mode === 'car' ? 100 : mode === 'bike' ? 18 : 4.8);
    if (!path) throw new Error(missing ? 'Part of this trip is outside your saved offline areas.' : 'No route found in your saved map.');
    postMessage({ id, ok: true, result: describe(g, path, mode) });
  } catch (e) { postMessage({ id, ok: false, error: e.message }); }
};
