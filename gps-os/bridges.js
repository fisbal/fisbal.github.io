/* GPS OS flat bridges: on slower phones the 3D roads are off, and a bridge looked like an ordinary crossing. Here every
   bridge of the map gets a deck lying on the flat map: a soft shadow, light concrete edges, asphalt and its centre line.
   A bridge that crosses over your way is drawn above the route and the car; one you drive on stays under them.
   Light on purpose: two plain fill layers, worked out again only after 200 m, new map pieces or a new route. */
(() => {
  const map = window.gpsMap; if (!map) return;
  const S = () => window.gpsS || {}, KY = 110540;
  // [two-way width, one-way width] in metres, the same as the flat roads in app.js
  const W = { motorway: [14, 11.5], trunk: [14, 11.5], primary: [13, 7.5], secondary: [11, 7], tertiary: [9.5, 6.5], minor: [8, 5], raceway: [8, 5], busway: [8, 5], service: [5, 3.5], track: [4.5, 4.5], path: [3, 3], rail: [5, 5], transit: [5, 5] };
  const LOW = 'flatb-low', OVER = 'flatb-over', none = { type: 'FeatureCollection', features: [] };
  let at = null, dirty = true, lastRun = 0, over = [], drawn = false, seen = null, ms = 0;

  const active = () => map.getZoom() >= 14.8 && !window.gpsRoads3d?.on && !['satellite', 'hybrid'].includes(S().style || 'streets') && !!map.getLayer('drv-asphalt-0-1');
  function layers() {
    for (const id of [LOW, OVER]) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: none });
    const paint = { 'fill-color': ['get', 'c'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.8, 0, 15.4, 1] };
    if (!map.getLayer(LOW)) map.addLayer({ id: LOW, type: 'fill', source: LOW, minzoom: 14.5, paint }, ['drv-route-asphalt', 'route-glow'].find(id => map.getLayer(id)));
    if (!map.getLayer(OVER)) map.addLayer({ id: OVER, type: 'fill', source: OVER, minzoom: 14.5, paint });
    const ids = map.getLayersOrder(); if (map.getLayer('gpsos-car3d') && ids.indexOf('gpsos-car3d') > ids.indexOf(OVER)) map.moveLayer(OVER);
  }
  // a band along a line (metres), from r0 to r1 to its right, moved by [dx, dy]
  function band(p, r0, r1, dx = 0, dy = 0) {
    const a = [], b = [];
    for (let i = 0; i < p.length; i++) {
      const q = p[Math.max(0, i - 1)], s = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(s[0] - q[0], s[1] - q[1]) || 1, nx = (s[1] - q[1]) / l, ny = -(s[0] - q[0]) / l;
      a.push([p[i][0] + nx * r0 + dx, p[i][1] + ny * r0 + dy]); b.push([p[i][0] + nx * r1 + dx, p[i][1] + ny * r1 + dy]);
    }
    a.push(...b.reverse()); a.push(a[0]); return a;
  }
  const segD = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = x * x + y * y, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / l)) : 0; return Math.hypot(a[0] + x * t - p[0], a[1] + y * t - p[1]); };
  const along = (a, b, c, d) => Math.abs((b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1])) / ((Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(d[0] - c[0], d[1] - c[1])) || 1);
  function cross(a, b, c, d) {
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], D = rx * sy - ry * sx; if (Math.abs(D) < 1e-9) return null;
    const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / D, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / D;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + rx * t, a[1] + ry * t] : null;
  }
  function build(o) {
    const s = S(), N = s.style === 'neon', KX = Math.cos(o[1] * Math.PI / 180) * 111320, toM = c => [(c[0] - o[0]) * KX, (c[1] - o[1]) * KY], toL = p => [+(o[0] + p[0] / KX).toFixed(7), +(o[1] + p[1] / KY).toFixed(7)];
    // the way ahead: the route near here, or without a route a straight line the way the car faces
    const way = [], R = s.route && !s.route.trip && (s.route.lane || s.route.geometry?.coordinates);
    const T = window.gpsTrain?.aboard() && window.gpsTrain.path; // on board a train the way ahead (and behind, the coaches) is the track
    if (T) { for (let i = 1; i < T.c.length; i++) if (Math.abs(T.cum[i] - T.s) < 1200) way.push([toM(T.c[i - 1]), toM(T.c[i])]); }
    else if (R) { for (let i = 1; i < R.length; i++) { const p = toM(R[i]), q = toM(R[i - 1]); if (Math.min(Math.hypot(...p), Math.hypot(...q)) < 1000) way.push([q, p]); } }
    else if (s.pos && s.mode === 'car' && s.heading != null) { const p = toM([s.pos.lng, s.pos.lat]), h = s.heading * Math.PI / 180, v = [Math.sin(h), Math.cos(h)]; way.push([[p[0] - v[0] * 60, p[1] - v[1] * 60], [p[0] + v[0] * 250, p[1] + v[1] * 250]]); }
    const src = Object.entries(map.getStyle().sources).find(([k, v]) => v.type === 'vector' && map.getLayer('drv-asphalt-0-1')?.source === k)?.[0]; if (!src) return null;
    const list = [];
    for (const f of map.querySourceFeatures(src, { sourceLayer: 'transportation', filter: ['==', ['get', 'brunnel'], 'bridge'] })) {
      const P = f.properties, w0 = W[P.class]; if (!w0 || (P.class === 'path' && P.subclass === 'platform')) continue;
      const w = P.ramp === 1 && P.oneway === 1 ? 6 : w0[P.oneway === 1 ? 1 : 0];
      for (const l of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []) {
        const p = l.map(toM).filter((q, i, a) => !i || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 0.3); if (p.length < 2 || !p.some(q => Math.hypot(...q) < 900)) continue;
        list.push({ p, w, two: P.oneway !== 1 && ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(P.class), rail: /rail|transit/.test(P.class), z: +P.layer || 1 });
      }
    }
    // bridges the route runs on, then the ones that cross over it
    for (const b of list) { const i = Math.floor((b.p.length - 1) / 2), m = [(b.p[i][0] + b.p[i + 1][0]) / 2, (b.p[i][1] + b.p[i + 1][1]) / 2]; b.on = way.some(([q, r]) => segD(m, q, r) < 7 && along(q, r, b.p[i], b.p[i + 1]) > 0.94); }
    const mine = list.filter(b => b.on), hit = [];
    for (const b of list) if (!b.on) for (let i = 1; i < b.p.length && !b.over; i++) for (const [q, r] of way) {
      const x = cross(q, r, b.p[i - 1], b.p[i]); if (!x) continue;
      if (mine.some(m => m.z >= b.z && m.p.some((c, j) => j && segD(x, m.p[j - 1], c) < 9))) continue; // we are on the higher one here
      b.over = true; hit.push(toL(x)); break;
    }
    const C = N ? { sh: '#04070f', rail: '#8d93a8', deck: '#1c2540', line: '#ff9a2e', bed: '#39415c' } : { sh: '#8f8d84', rail: '#f1efe8', deck: '#50555d', line: '#f2c230', bed: '#8a8378' };
    const out = { [LOW]: [], [OVER]: [] };
    for (const z of [...new Set(list.map(b => b.z))].sort((a, b) => a - b)) {
      const L = list.filter(b => b.z === z), put = (b, ring, c) => out[b.over ? OVER : LOW].push({ type: 'Feature', properties: { c }, geometry: { type: 'Polygon', coordinates: [ring.map(toL)] } });
      // each part of every bridge before the next part, so pieces cut at map tile edges join without a seam
      for (const b of L) put(b, band(b.p, -b.w / 2 - 1.4, b.w / 2 + 1.4, 2.4, -2.4), C.sh);
      for (const b of L) put(b, band(b.p, -b.w / 2 - 1.4, b.w / 2 + 1.4), C.rail);
      for (const b of L) put(b, band(b.p, -b.w / 2, b.w / 2), b.rail ? C.bed : C.deck);
      for (const b of L) if (b.two) { put(b, band(b.p, -0.5, -0.15), C.line); put(b, band(b.p, 0.15, 0.5), C.line); } else if (b.rail) { put(b, band(b.p, -0.85, -0.65), C.rail); put(b, band(b.p, 0.65, 0.85), C.rail); }
    }
    over = hit; return out;
  }
  // is a bridge that crosses over our way close enough to cover the (enlarged) car? asked by the car layer
  window.gpsFlatOver = (lng, lat) => { if (!drawn || !over.length) return false; const kx = Math.cos(lat * Math.PI / 180) * 111320; return over.some(o => Math.hypot((o[0] - lng) * kx, (o[1] - lat) * KY) < 90); };
  function clear() { if (!drawn) return; drawn = false; over = []; at = null; for (const id of [LOW, OVER]) map.getSource(id)?.setData(none); map.triggerRepaint(); }
  function tick() {
    try {
      if (document.hidden || !map.style?._loaded) return;
      if (!active()) return clear();
      const c = map.getCenter(), now = Date.now(), R = S().route || null; if (R !== seen) { seen = R; dirty = true; }
      const far = !at || Math.hypot((c.lng - at[0]) * Math.cos(c.lat * Math.PI / 180) * 111320, (c.lat - at[1]) * KY) > 200;
      if (!far && !(dirty && now - lastRun > 2500)) return;
      layers(); const t0 = performance.now(), g = build([c.lng, c.lat]); if (!g) return; ms = performance.now() - t0;
      at = [c.lng, c.lat]; dirty = false; lastRun = now; drawn = true;
      for (const id of [LOW, OVER]) map.getSource(id).setData({ type: 'FeatureCollection', features: g[id] });
    } catch (e) { console.warn('flat bridges', e); }
  }
  map.on('sourcedata', e => { if (e.tile && e.sourceId !== LOW && e.sourceId !== OVER && map.getSource(e.sourceId)?.type === 'vector') dirty = true; });
  map.on('style.load', () => { at = null; drawn = false; dirty = true; });
  addEventListener('gps-perf', () => { dirty = true; });
  setInterval(tick, 700);
  window.gpsFlatBridges = { info: () => ({ drawn, over: over.length, ms: Math.round(ms) }) };
})();
