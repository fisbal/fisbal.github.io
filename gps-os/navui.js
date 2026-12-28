/* GPS OS navigation screen.
   Top card: turn arrow, distance, road, exit number, "toward" signs, lane arrows (OSM turn:lanes via OSRM),
   and a live junction view drawn on a canvas before exits, forks and lane choices (blue glowing lane arrows,
   green highway sign). Speed limit (OSM maxspeed via Overpass) and speedometer. Bottom bar with arrival time,
   minutes and distance left. Everything is drawn in code: no images, no keys. */
{
const $ = id => document.getElementById(id);
const map = window.gpsMap;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDist = m => m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 10000 ? 0 : 1)) + ' km' : Math.max(0, Math.round(m / 10) * 10) + ' m';
const night = () => document.body.classList.contains('neon');
const tr = (k, en) => (window.gpsI18n ? gpsI18n.t(k) : en);
// OpenStreetMap Overpass: the main server first, then free public mirrors when it is busy (it often answers 429/504 at rush hour)
const OVP = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
let ovpFirst = 0;
async function ovp(q) {
  for (let n = 0; n < OVP.length; n++) {
    const i = (ovpFirst + n) % OVP.length;
    try { const r = await fetch(OVP[i], { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout?.(25000) }); // a stuck server must not block the next question
      if (r.ok && !/html/.test(r.headers.get('Content-Type') || '')) { ovpFirst = i; return r; } } catch {} // a busy server can answer "OK" with an error page
  }
  throw new Error('overpass unavailable');
}
window.gpsOverpass = ovp; // also used by the map-wide traffic lights below (outside this block)

/* ---------- arrows ---------- */
const ANG = { uturn: -180, 'sharp left': -135, left: -90, 'slight left': -42, straight: 0, none: 0, 'slight right': 42, right: 90, 'sharp right': 135 };
// one stroke from the bottom centre that bends toward the direction, with an arrow head
function stroke(dir, len = 1) {
  const a = (ANG[dir] ?? 0) * Math.PI / 180;
  if (dir === 'uturn') return { d: 'M40 58 V30 a10 10 0 0 0 -20 0 V44', hx: 20, hy: 46, ha: Math.PI };
  const sx = 32, sy = 58, mx = 32, my = 32 - 6 * (1 - Math.cos(a));
  const ex = mx + Math.sin(a) * 18 * len, ey = my - Math.cos(a) * 18 * len;
  return { d: `M${sx} ${sy} V${my + 6} Q${mx} ${my} ${ex.toFixed(1)} ${ey.toFixed(1)}`, hx: ex, hy: ey, ha: a };
}
function head(x, y, a, s = 9) {
  const p = (dx, dy) => `${(x + dx * Math.cos(a) - dy * Math.sin(a)).toFixed(1)} ${(y + dx * Math.sin(a) + dy * Math.cos(a)).toFixed(1)}`;
  return `M${p(-s, 2)} L${p(0, -s)} L${p(s, 2)} Z`;
}
function arrowSVG(dirs, opts = {}) {
  const list = Array.isArray(dirs) ? dirs : [dirs], hi = opts.hi;
  const parts = list.map(d => {
    const s = stroke(d); const on = !hi || hi.includes(d);
    const col = on ? (opts.color || '#fff') : 'rgba(255,255,255,.32)';
    return `<path d="${s.d}" fill="none" stroke="${col}" stroke-width="${opts.w || 7}" stroke-linecap="round" stroke-linejoin="round"/><path d="${head(s.hx, s.hy, s.ha, opts.h || 9)}" fill="${col}" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>`;
  });
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${parts.join('')}</svg>`;
}
function maneuverSVG(s) {
  const t = s.maneuver.type, m = s.maneuver.modifier || 'straight';
  if (t === 'arrive') return `<svg viewBox="0 0 64 64"><path d="M32 6c-11 0-19 8-19 18 0 14 19 34 19 34s19-20 19-34c0-10-8-18-19-18Z" fill="#fff"/><circle cx="32" cy="24" r="7" fill="#1a73e8"/></svg>`;
  if (t === 'roundabout' || t === 'rotary' || t === 'exit roundabout') {
    const a = (ANG[m] ?? 0) * Math.PI / 180, ex = 32 + Math.sin(a) * 26, ey = 30 - Math.cos(a) * 26;
    return `<svg viewBox="0 0 64 64"><circle cx="32" cy="30" r="11" fill="none" stroke="rgba(255,255,255,.45)" stroke-width="6"/><path d="M32 60 V41 M${(32 + Math.sin(a) * 11).toFixed(1)} ${(30 - Math.cos(a) * 11).toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)}" stroke="#fff" stroke-width="7" stroke-linecap="round" fill="none"/><path d="${head(ex, ey, a, 9)}" fill="#fff"/></svg>`;
  }
  if (t === 'merge') { // two roads becoming one: ours comes in from the side, the highway goes straight up
    const f = /right/.test(m) ? 'translate(64 0) scale(-1 1)' : '', w = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><g transform="${f}"><path d="M25 59 V34" ${w} stroke="rgba(255,255,255,.4)" stroke-width="7"/><path d="M47 59 V51 C47 40 25 40 25 28 V18" ${w} stroke="#fff" stroke-width="8"/><path d="${head(25, 16, 0, 11)}" fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></g></svg>`;
  }
  return arrowSVG(m === 'straight' && t === 'on ramp' ? 'slight right' : m, { w: 8, h: 11 });
}

/* ---------- lanes ---------- */
// the lanes for the next maneuver: OSRM puts them on the intersection where the maneuver happens
function lanesFor(s) {
  let L = s?.intersections?.[0]?.lanes;
  if (!L || L.length < 2 || !L.some(l => l.valid)) L = exitLanes(s);
  if (!L || L.length < 2 || !L.some(l => l.valid) ) return null;
  return L.map(l => ({ dirs: (l.indications || ['straight']).map(d => d === 'none' ? 'straight' : d), valid: !!l.valid, active: l.valid_indication || null }));
}
/* Highway exits rarely have lane arrows in the map. The road's own lane count is known from the last lane data
   before the exit (through lanes), so the exit is shown as one more lane on its side, the one to use. */
function exitLanes(s) {
  const t = s?.maneuver?.type; if (!(t === 'off ramp' || t === 'fork' || s?.exits)) return null;
  const st = window.gpsS?.route?.steps || [], prev = st[st.indexOf(s) - 1]; if (!prev?.intersections) return null;
  const at = s.maneuver.location, k = Math.cos(at[1] * Math.PI / 180) * 111320;
  const far = p => Math.hypot((p[0] - at[0]) * k, (p[1] - at[1]) * 110540);
  const x = [...prev.intersections].reverse().find(x => x.lanes?.length && far(x.location) < 3000); if (!x) return null;
  const through = x.lanes.filter(l => !(l.indications || []).some(d => /slight|right|left|uturn/.test(d) && !/straight|none/.test((l.indications || []).join()))).length;
  if (!through) return null;
  const left = /left/.test(s.maneuver.modifier || ''), ex = { indications: [left ? 'slight left' : 'slight right'], valid: true, valid_indication: left ? 'slight left' : 'slight right' };
  const thr = Array.from({ length: Math.min(through, 6) }, () => ({ indications: ['straight'], valid: false }));
  return left ? [ex, ...thr] : [...thr, ex];
}
function lanesHTML(L, s) {
  const want = s.maneuver.modifier || 'straight';
  return L.map(l => {
    const hi = l.valid ? (l.active ? [l.active] : l.dirs.filter(d => d === want || l.dirs.length === 1).concat(l.dirs.length > 1 && !l.dirs.includes(want) ? [l.dirs[0]] : [])) : [];
    return `<i class="${l.valid ? 'on' : ''}">${arrowSVG(l.dirs, { hi: l.valid ? hi : [], w: 6, h: 8 })}</i>`;
  }).join('');
}

/* ---------- junction view (canvas) ---------- */
const JV = { cv: null, step: null, lanes: null, t0: 0, raf: 0 };
function jvWanted(s, dist) {
  if (!s) return false;
  const t = s.maneuver.type, big = ['off ramp', 'fork', 'on ramp', 'merge'].includes(t) || s.exits;
  const L = lanesFor(s), choice = L && L.some(l => !l.valid) && L.some(l => l.valid);
  // like the junction views drivers know: highways only (exits, forks, ramps, merges); city turns get the lane row
  if (t === 'merge') return false; // joining a highway is not a choice: the picture showed an exit that is not there
  if (big && !s.cityFork && !s.cityRamp) return dist < 1200 && dist > 15; // highway picture only on highways
  if (choice && /motorway|trunk|expressway|highway|parkway|autoroute/i.test((s.name || '') + ' ' + (s.ref || '') + ' ' + (s.destinations || ''))) return dist < 600 && dist > 10;
  return false;
}
function rng(seed) { let x = seed * 9301 + 49297; return () => ((x = (x * 9301 + 49297) % 233280) / 233280); }
function drawJV(ts) {
  const cv = JV.cv, s = JV.step; if (!cv || !s) return;
  const dpr = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const N = night(), hz = Math.round(H * 0.3), vx = W / 2;
  // a real perspective camera 5.5 m above the road: screen = horizon + f * height / distance
  const f = H * 1.15, camH = 5.5, LW = 3.6;
  const X = (x, z) => vx + f * x / z, Y = (z, up = 0) => hz + f * (camH - up) / z;
  // sky, distant city, ground
  let gr = g.createLinearGradient(0, 0, 0, hz);
  gr.addColorStop(0, N ? '#040915' : '#1f4fae'); gr.addColorStop(1, N ? '#13244f' : '#5d86d4');
  g.fillStyle = gr; g.fillRect(0, 0, W, hz + 1);
  const r = rng(11 + (JV.idx || 0));
  for (let i = 0; i < 34; i++) { const bw = 8 + r() * 22, bh = 4 + r() * 20, bx = r() * W; g.fillStyle = N ? `rgba(70,100,170,${0.35 + r() * 0.3})` : `rgba(226,230,236,${0.75 + r() * 0.25})`; g.fillRect(bx, hz - bh, bw, bh); if (N) { g.fillStyle = 'rgba(255,205,130,.6)'; for (let k = 0; k < 3; k++) g.fillRect(bx + 2 + r() * (bw - 4), hz - bh + 2 + r() * (bh - 4), 1.4, 1.4); } }
  gr = g.createLinearGradient(0, hz, 0, H); gr.addColorStop(0, N ? '#0b1224' : '#8a9a86'); gr.addColorStop(1, N ? '#070c1a' : '#6f8a70');
  g.fillStyle = gr; g.fillRect(0, hz, W, H - hz);
  // lanes and which of them branch away
  const L = JV.lanes || [{ dirs: ['straight'], valid: true }, { dirs: ['straight'], valid: true }, { dirs: ['straight'], valid: true }];
  const n = L.length, mod = s.maneuver.modifier || 'straight', t = s.maneuver.type;
  // staying on the same highway where another road leaves it is not an exit: our lanes go straight on
  const all = window.gpsS?.route?.steps || [], before = all[all.indexOf(s) - 1], stay = t === 'fork' && !!s.name && s.name === before?.name;
  const side = stay ? 0 : /left/.test(mod) ? -1 : /right/.test(mod) ? 1 : 0;
  const split = side !== 0;
  const branch = L.map(l => split && l.valid && (l.dirs.some(d => (side < 0 ? /left/ : /right/).test(d)) || (l.dirs.length === 1 && L.filter(x => x.valid).length < n)));
  if (split && !branch.some(Boolean)) branch[side > 0 ? n - 1 : 0] = true;
  if (branch.every(Boolean) && n > 1) branch[side > 0 ? 0 : n - 1] = false; // keep the road you leave in view
  // at a split only the lanes that go your way glow blue, so the picture says which side to take
  const use = L.map((l, i) => l.valid && (!split || branch[i]));
  if (!use.some(Boolean)) L.forEach((l, i) => { use[i] = l.valid; });
  const zs = t === 'fork' ? 30 : 22, k = /sharp|^left$|^right$/.test(mod) && t !== 'fork' ? 0.03 : t === 'fork' ? 0.008 : 0.014;
  const off = (z, b) => (b ? side * k * Math.max(0, z - zs) ** 2 : 0);
  const lx = (u, z, b) => (u - n / 2) * LW + off(z, b) - side * 0.6; // the camera sits a little toward the road you stay on
  const Z0 = 4.2, Z1 = 420, zs_ = []; for (let z = Z0; z < Z1; z *= 1.06) zs_.push(z); zs_.push(Z1);
  // a flat ribbon on the road between lateral functions a(z) and b(z)
  const band = (fa, fb, z0, z1, up = 0) => { const pts = zs_.filter(z => z >= z0 && z <= z1); if (pts.length < 2) return; g.beginPath(); pts.forEach((z, i) => (i ? g.lineTo(X(fa(z), z), Y(z, up)) : g.moveTo(X(fa(z), z), Y(z, up)))); for (let i = pts.length - 1; i >= 0; i--) g.lineTo(X(fb(pts[i]), pts[i]), Y(pts[i], up)); g.closePath(); };
  const groups = []; // runs of neighbouring lanes with the same branch flag
  for (let i = 0; i < n; i++) { if (!groups.length || groups[groups.length - 1].b !== branch[i]) groups.push({ b: branch[i], a: i, z: i + 1 }); else groups[groups.length - 1].z = i + 1; }
  const zEnd = b => (b ? Math.min(Z1, zs + Math.sqrt((W * 0.9) / (f * k) * 140)) : Z1);
  // concrete barriers, shoulders and asphalt
  for (const G of groups) {
    const ze = G.b ? 160 : Z1;
    g.fillStyle = N ? '#1a2236' : '#9aa3a8'; band(z => lx(G.a, z, G.b) - 1.2, z => lx(G.z, z, G.b) + 1.2, Z0, ze); g.fill();
    g.fillStyle = N ? '#0d1019' : '#1b1e24'; band(z => lx(G.a, z, G.b) - 0.6, z => lx(G.z, z, G.b) + 0.6, Z0, ze); g.fill();
    for (const [u, d] of [[G.a, -1.15], [G.z, 1.15]]) { // barrier walls
      g.fillStyle = N ? '#24304d' : '#d4d7dc'; band(z => lx(u, z, G.b) + d, z => lx(u, z, G.b) + d + 0.25 * Math.sign(d), Z0, ze, 0); g.fill();
      const pts = zs_.filter(z => z <= ze); g.beginPath(); pts.forEach((z, i) => { const x = X(lx(u, z, G.b) + d, z); i ? g.lineTo(x, Y(z, 0.9)) : g.moveTo(x, Y(z, 0.9)); }); for (let i = pts.length - 1; i >= 0; i--) g.lineTo(X(lx(u, pts[i], G.b) + d, pts[i]), Y(pts[i], 0)); g.closePath();
      g.fillStyle = N ? '#1c2640' : '#c3c7cd'; g.fill(); g.strokeStyle = N ? 'rgba(90,200,255,.35)' : 'rgba(255,255,255,.7)'; g.lineWidth = 1; g.stroke();
    }
  }
  // gore chevrons between the two roads once they part
  if (split && groups.length > 1) {
    const gb = side > 0 ? groups.find(G => G.b).a : groups.find(G => G.b).z;
    g.strokeStyle = N ? 'rgba(200,230,255,.6)' : 'rgba(255,255,255,.85)'; g.lineWidth = 1.2;
    for (let z = zs + 4; z < 120; z += 7) { const xa = lx(gb, z, false) + side * 0.6, xb = lx(gb, z + 5, true) - side * 0.6; if ((xb - xa) * side < 0.5) continue; g.beginPath(); g.moveTo(X(xa, z), Y(z)); g.lineTo(X(xb, z + 5), Y(z + 5)); g.stroke(); }
  }
  // lane markings: solid edges, dashed dividers moving toward you
  const run = (ts / 1000 * 18) % 12;
  const wline = (fx, z0, z1, w) => band(z => fx(z) - w / 2, z => fx(z) + w / 2, z0, z1);
  g.fillStyle = N ? '#7fe3ff' : '#f2f2ee';
  for (const G of groups) { const ze = G.b ? 160 : Z1; wline(z => lx(G.a, z, G.b) - 0.35, Z0, ze, 0.18); g.fill(); wline(z => lx(G.z, z, G.b) + 0.35, Z0, ze, 0.18); g.fill(); }
  g.fillStyle = N ? 'rgba(190,225,255,.85)' : '#f2f2ee';
  for (let i = 1; i < n; i++) {
    if (branch[i - 1] !== branch[i]) continue;
    const b = branch[i], ze = b ? 160 : Z1;
    for (let z = Z0 - run; z < Math.min(ze, 260); z += 12) { wline(zz => lx(i, zz, b), Math.max(Z0, z), z + 4.5, 0.15); g.fill(); }
  }
  // overpass deck with pillars on highways (depth cue, like real junction views)
  if (['off ramp', 'fork', 'merge', 'on ramp'].includes(t) || s.exits) {
    const zo = 95, y0 = Y(zo, 7.5), y1 = Y(zo, 5.6);
    g.fillStyle = N ? '#1b2747' : '#c7ccd3'; g.fillRect(0, y0, W, y1 - y0);
    g.fillStyle = N ? '#121b33' : '#a9afb8'; g.fillRect(0, y1, W, Math.max(2, (y1 - y0) * 0.35));
    for (const px of [-1, 1].map(sg => lx(sg < 0 ? 0 : n, zo, false) + sg * 2.6)) { g.fillStyle = N ? '#17213d' : '#b9bfc8'; g.fillRect(X(px, zo) - 3, y1, 6, Y(zo, 0) - y1); }
  }
  // arrows: long translucent blue arrows lying on the lanes to use, small white arrows painted on the others
  for (let i = 0; i < n; i++) {
    const b = branch[i], cx = z => lx(i + 0.5, z, b);
    if (use[i]) {
      const z0 = 6.5, z1 = b ? zs + 12 : 58;
      const lg = g.createLinearGradient(0, Y(z0), 0, Y(z1)); lg.addColorStop(0, 'rgba(40,150,255,0)'); lg.addColorStop(0.35, N ? 'rgba(60,200,255,.85)' : 'rgba(40,150,255,.9)'); lg.addColorStop(1, N ? '#9ef0ff' : '#58b8ff');
      g.save(); g.shadowColor = N ? '#2fd3ff' : 'rgba(30,140,255,.8)'; g.shadowBlur = N ? 16 : 8; g.fillStyle = lg;
      band(z => cx(z) - 0.75, z => cx(z) + 0.75, z0, z1 - 4); g.fill();
      // arrow head pointing along the lane
      const za = z1 - 4.2, zb = z1 + 1.5, dx = cx(zb) - cx(za), nn = Math.hypot(dx, zb - za), px = (zb - za) / nn, pz = -dx / nn;
      g.beginPath(); g.moveTo(X(cx(za) + px * 1.7, za + pz * 1.7), Y(za + pz * 1.7)); g.lineTo(X(cx(zb), zb), Y(zb)); g.lineTo(X(cx(za) - px * 1.7, za - pz * 1.7), Y(za - pz * 1.7)); g.closePath();
      g.fillStyle = N ? '#9ef0ff' : '#58b8ff'; g.fill();
      // light running along the arrow
      const zl = z0 + ((ts / 1100) % 1) * (z1 - z0 - 6); g.fillStyle = 'rgba(255,255,255,.55)'; band(z => cx(z) - 0.35, z => cx(z) + 0.35, zl, zl + 3); g.fill();
      g.restore();
    } else {
      const za = 13, zb = 19, x = cx(16); g.fillStyle = N ? 'rgba(220,235,255,.8)' : 'rgba(255,255,255,.92)';
      band(() => x - 0.14, () => x + 0.14, za, zb - 1.2); g.fill();
      g.beginPath(); g.moveTo(X(x - 0.55, zb - 1.4), Y(zb - 1.4)); g.lineTo(X(x, zb + 0.6), Y(zb + 0.6)); g.lineTo(X(x + 0.55, zb - 1.4), Y(zb - 1.4)); g.closePath(); g.fill();
    }
  }
  // green highway signs on a gantry
  const dest = (s.destinations || '').split(/[,;]/).map(x => x.trim()).filter(Boolean).slice(0, 2);
  if (s.exits || dest.length || s.ref) {
    const signs = [];
    if (s.exits) signs.push({ big: gpsL('EXIT', 'SORTIE'), num: String(s.exits).split(';')[0], arrow: side });
    const refs = String(s.ref || '').split(';').map(x => x.trim()).filter(Boolean);
    if (dest.length || refs.length) signs.push({ lines: dest.length ? dest : [refs.join(' / ')], arrow: side, shield: refs.length && dest.length ? refs[0] : '' });
    g.font = '700 13px Figtree, system-ui, sans-serif';
    const numW = x => { const f0 = g.font; g.font = '800 22px Figtree, system-ui, sans-serif'; const w = g.measureText(x).width; g.font = f0; return w; };
    const ws = signs.map(sg => sg.big ? Math.max(74, numW(sg.num) + 42) : Math.min(W * 0.62, 42 + Math.max(...sg.lines.map(x => g.measureText(x).width)) + (sg.shield ? 30 : 0)));
    const total = ws.reduce((a, b) => a + b, 0) + 8 * (signs.length - 1), sy = 12, sh = 54;
    let sx = side > 0 ? W - total - 14 : side < 0 ? 14 : (W - total) / 2;
    g.fillStyle = N ? '#2a3a6a' : '#8d939c'; g.fillRect(sx - 6, sy + sh, 4, hz - sy - sh); g.fillRect(sx + total + 2, sy + sh, 4, hz - sy - sh);
    signs.forEach((sg, i) => {
      const w = ws[i];
      g.fillStyle = '#0d7a43'; rr(g, sx, sy, w, sh, 7); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 1.6; rr(g, sx + 3, sy + 3, w - 6, sh - 6, 5); g.stroke();
      g.fillStyle = '#fff'; g.textBaseline = 'middle';
      if (sg.big) { g.font = '800 11px Figtree, system-ui, sans-serif'; g.fillText(sg.big, sx + 10, sy + 16); g.font = '800 22px Figtree, system-ui, sans-serif'; g.fillText(sg.num, sx + 10, sy + 36); signArrow(g, sx + w - 18, sy + 30, sg.arrow); }
      else {
        let tx = sx + 10;
        if (sg.shield) { g.fillStyle = '#fff'; rr(g, tx, sy + 12, 24, 18, 4); g.fill(); g.fillStyle = '#0d7a43'; g.font = '800 10px Figtree, system-ui, sans-serif'; g.fillText(sg.shield.slice(0, 4), tx + 3, sy + 21); tx += 30; g.fillStyle = '#fff'; }
        g.font = '700 13px Figtree, system-ui, sans-serif';
        sg.lines.forEach((ln, k) => g.fillText(fit(g, ln, w - (tx - sx) - 26), tx, sy + (sg.lines.length === 1 ? 27 : 18 + k * 18)));
        signArrow(g, sx + w - 16, sy + 27, sg.arrow);
      }
      sx += w + 8;
    });
  }
  // distance bar fading in at the bottom
  JV.raf = requestAnimationFrame(drawJV);
}
function fit(g, s, w) { if (g.measureText(s).width <= w) return s; while (s.length > 3 && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function signArrow(g, x, y, side) {
  const a = side > 0 ? Math.PI / 4 : side < 0 ? -Math.PI / 4 : 0;
  g.save(); g.translate(x, y); g.rotate(a); g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 3; g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, 9); g.lineTo(0, -4); g.stroke(); g.beginPath(); g.moveTo(0, -11); g.lineTo(-6, -2); g.lineTo(6, -2); g.closePath(); g.fill(); g.restore();
}
function showJV(s, idx) {
  const cv = $('hudJV');
  if (!s) { if (!cv.hidden) { cv.hidden = true; cancelAnimationFrame(JV.raf); JV.step = null; } return; }
  if (JV.step !== s) { JV.step = s; JV.idx = idx; JV.lanes = lanesFor(s); }
  JV.cv = cv;
  if (cv.hidden) { cv.hidden = false; cancelAnimationFrame(JV.raf); JV.raf = requestAnimationFrame(drawJV); }
}

/* ---------- speed ---------- */
const SPD = { limit: null, at: null, t: 0, busy: false, road: null, okAt: null };
function parseMax(v) {
  if (!v) return null; v = String(v).trim();
  const m = v.match(/^(\d+)\s*(mph)?/i); if (m) return { n: +m[1], mph: !!m[2] };
  const zone = { 'CA:urban': 50, 'CA:rural': 80, 'US:urban': 25, 'CA:ON:urban': 50, 'CA:ON:rural': 80, 'CA:QC:urban': 50 }[v];
  return zone ? { n: zone, mph: v.startsWith('US') } : null;
}
// the way the car's road runs here: the route's own line when on it, else the driving direction
function roadHeading(S) {
  const c = S.route?.geometry?.coordinates, i = S.routeIdx;
  if (S.snapped && i != null && c?.[i + 1]) return bearing(c[i], c[i + 1]);
  return (S.pos?.spd || 0) > 3 && S.pos.hdg != null && !isNaN(S.pos.hdg) ? S.pos.hdg : null;
}
function bearing(a, b) { return (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360; }
/* The limit of the road the car is ON. Near an overpass, a ramp or a crossing several roads are within a few metres (a 100 km/h
   autoroute over a 50 km/h boulevard): the closest one that runs the same way, by name first, is ours. If that road has no
   limit on the map, another piece of the same road may tell it; a neighbour never does. */
function limitOf(ways, p, brg, name, ref) {
  const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540, same = t => (name && t.name === name) || (!!ref && !!t.ref && ref.split(/\s*;\s*/).some(r => t.ref.split(/\s*;\s*/).includes(r)));
  const L = ways.map(w => {
    const g = w.geometry || [], t = w.tags || {}; let best = null;
    for (let i = 0; i < g.length - 1; i++) {
      if (!g[i] || !g[i + 1]) continue;
      const ax = (g[i].lon - p[0]) * k, ay = (g[i].lat - p[1]) * ky, dx = (g[i + 1].lon - g[i].lon) * k, dy = (g[i + 1].lat - g[i].lat) * ky, q = dx * dx + dy * dy;
      const f = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0, d = Math.hypot(ax + f * dx, ay + f * dy);
      let turn = 0;
      if (brg != null) { turn = Math.abs(((bearing([g[i].lon, g[i].lat], [g[i + 1].lon, g[i + 1].lat]) - brg + 540) % 360) - 180); if (t.oneway === '-1') turn = 180 - turn; else if (t.oneway !== 'yes' && t.highway !== 'motorway') turn = Math.min(turn, 180 - turn); }
      const s = d + (turn > 40 ? 45 : turn / 4) - (same(t) ? 20 : 0);
      if (!best || s < best.s) best = { s, turn, t };
    }
    return best;
  }).filter(Boolean).sort((a, b) => a.s - b.s);
  if (!L.length) return null;
  // two roads side by side, none known by name, with different limits: say nothing rather than guess
  if (!same(L[0].t) && L.some(x => x.turn <= 40 && x.s - L[0].s < 8 && x.t.maxspeed !== L[0].t.maxspeed)) return null;
  const own = parseMax(L[0].t.maxspeed); if (own) return own;
  const mine = L[0].t, sib = L.find(x => x.turn <= 40 && x.t.maxspeed && x.t.highway === mine.highway && ((mine.name && x.t.name === mine.name) || (!mine.name && mine.ref && x.t.ref === mine.ref)));
  return sib ? parseMax(sib.t.maxspeed) : null;
}
async function lookupLimit(lat, lng) {
  if (window.gpsS?.mode !== 'car') { SPD.limit = null; return; } // speed limits are for drivers (not walkers, riders or planes)
  if (SPD.limit && SPD.okAt && hav([lng, lat], SPD.okAt) > 600) SPD.limit = null; // no signal or a slow server: an old limit goes away
  if (SPD.busy || !navigator.onLine) return;
  const S = window.gpsS, st = (S.free ? window.gpsFree?.road() : S.route?.steps?.[(S.stepIdx || 1) - 1]) || {}, road = (st.name || '') + '|' + (st.ref || '');
  const age = Date.now() - SPD.t;
  if (SPD.at && age < (road !== SPD.road ? 3000 : 20000) && hav([lng, lat], SPD.at) < 250) return; // a new road is asked at once
  SPD.busy = true; SPD.t = Date.now(); SPD.at = [lng, lat]; SPD.road = road;
  try {
    const q = `[out:json][timeout:8];way(around:25,${lat.toFixed(6)},${lng.toFixed(6)})[highway][highway!~"^(footway|path|cycleway|steps|pedestrian|corridor|proposed|construction)$"];out geom 25;`;
    const r = await ovp(q);
    const j = await r.json(); const ways = j.elements || [];
    SPD.limit = limitOf(ways, [lng, lat], roadHeading(S), st.name || '', st.ref || ''); SPD.okAt = [lng, lat];
  } catch { /* no limit shown rather than a guess; an old one is cleared above */ }
  SPD.busy = false; drawSpeed();
}
function drawSpeed() {
  const S = window.gpsS; if (!S) return;
  const mph = SPD.limit?.mph, v = Math.max(0, (S.pos?.spd || 0) * (mph ? 2.23694 : 3.6));
  $('hudSpdV').textContent = Math.round(v); $('hudSpdU').textContent = mph ? 'mph' : 'km/h';
  const lim = SPD.limit?.n;
  $('hudLimit').hidden = !lim; if (lim) $('hudLimitV').textContent = lim;
  const over = !!lim && v > lim + 4; $('hudSpd').classList.toggle('over', over);
  if (over && Date.now() - AL.beepT > 30000) { AL.beepT = Date.now(); beep(false); }
}
function hav(a, b) { const R = 6371000, t = Math.PI / 180, dLa = (b[1] - a[1]) * t, dLo = (b[0] - a[0]) * t; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * t) * Math.cos(b[1] * t) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }


/* ---------- road alerts (Waze-style, from free OpenStreetMap data) ---------- */
const AL = { list: [], cum: null, markers: [], said: {}, beepT: 0, req: 0 };
const KIND = {
  camera:   { label: 'Speed camera', say: 'Speed camera ahead', warn: 700, svg: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="14" height="10" rx="2" fill="#fff"/><path d="M17 10l4-2v8l-4-2z" fill="#fff"/><circle cx="10" cy="12" r="3" fill="#e6261f"/></svg>', bg: '#e6261f' },
  redlight: { label: 'Red-light camera', say: 'Red light camera ahead', warn: 400, svg: '<svg viewBox="0 0 24 24"><rect x="8" y="2" width="8" height="20" rx="3" fill="#222"/><circle cx="12" cy="7" r="2.3" fill="#ff4b4b"/><circle cx="12" cy="12" r="2.3" fill="#ffc23b"/><circle cx="12" cy="17" r="2.3" fill="#36d27a"/></svg>', bg: '#e6261f' },
  rail:     { label: 'Railway crossing', say: 'Railway crossing ahead', warn: 300, svg: '<svg viewBox="0 0 24 24"><path d="M4 4l16 16M20 4L4 20" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></svg>', bg: '#c0392b' },
  bump:     { label: 'Speed bump', say: 'Speed bump ahead', warn: 150, svg: '<svg viewBox="0 0 24 24"><path d="M2 18h20M5 18c2-6 12-6 14 0" stroke="#111" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>', bg: '#ffb400' },
  hazard:   { label: 'Hazard', say: 'Hazard ahead', warn: 400, svg: '<svg viewBox="0 0 24 24"><path d="M12 3 2 21h20L12 3Z" fill="#111"/><path d="M12 9v6m0 3v.5" stroke="#ffb400" stroke-width="2.4" stroke-linecap="round"/></svg>', bg: '#ffb400' },
  school:   { label: 'School zone', say: 'School zone, slow down', warn: 300, svg: '<svg viewBox="0 0 24 24"><path d="M12 3 2 21h20L12 3Z" fill="#111"/><circle cx="10" cy="11" r="1.6" fill="#ffd23b"/><circle cx="14.5" cy="12" r="1.4" fill="#ffd23b"/><path d="M9 19l1-5h1l1 5M13.5 19l.8-4h.8l.8 4" stroke="#ffd23b" stroke-width="1.4"/></svg>', bg: '#ffd23b' }
};
function kindOf(t) {
  if (t.highway === 'speed_camera' || t.enforcement === 'maxspeed' || t['speed_camera']) return 'camera';
  if (t.enforcement === 'traffic_signals') return 'redlight';
  if (t.railway === 'level_crossing' || t.railway === 'crossing' && t.highway !== 'crossing') return 'rail';
  if (t.traffic_calming && !/island|choker|chicane|painted/.test(t.traffic_calming)) return 'bump';
  if (t.hazard) return t.hazard === 'school_zone' || t.hazard === 'children' ? 'school' : 'hazard';
  if (t.amenity === 'school') return 'school';
  return null;
}
function along(c, p) { // index + fraction of the closest point on the route
  const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540; let b = { d: Infinity };
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - p[0]) * k, ay = (c[i][1] - p[1]) * ky, bx = (c[i + 1][0] - p[0]) * k, by = (c[i + 1][1] - p[1]) * ky, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t)); const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < b.d) b = { d, i, t };
  }
  return b;
}
/* Road paint at junctions, sized from the Quebec MTQ Pavement Marking Technical Manual (2019):
   stop line 600 mm wide across the approach lanes; crosswalk bars white where there are lights or a
   Stop sign and yellow where there are none; drawn flat on the road, under the route. */
const PAINT = [], STOPLINES = [];
function paintMark(c, e, into = PAINT) {
  const p = [e.lon, e.lat], m = along(c, p); if (m.d > 18 || m.i >= c.length - 1) return;
  const a = c[m.i], b = c[m.i + 1], lat0 = a[1], kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110540;
  let ux = (b[0] - a[0]) * kx, uy = (b[1] - a[1]) * ky; const L = Math.hypot(ux, uy); if (!L) return; ux /= L; uy /= L;
  const nx = uy, ny = -ux; // right-hand normal (driver's right)
  const o = [a[0] + (b[0] - a[0]) * m.t, a[1] + (b[1] - a[1]) * m.t];
  const P = (f, r) => [o[0] + (ux * f + nx * r) / kx, o[1] + (uy * f + ny * r) / ky]; // f metres ahead, r metres to the right
  const rect = (f0, f1, r0, r1) => [[P(f0, r0), P(f1, r0), P(f1, r1), P(f0, r1), P(f0, r0)]];
  const t = e.tags, hw = t.highway;
  if (hw === 'crossing') {
    if (t.crossing === 'unmarked' || t.crossing === 'no') return;
    const sig = t.crossing === 'traffic_signals' || t.crossing_ref === 'traffic_signals' || t.crossing === 'controlled';
    const add = (g, col) => PAINT.push({ type: 'Feature', properties: { c: col }, geometry: { type: 'Polygon', coordinates: g } });
    if (sig) { // signalized: twin parallel white lines, 30 cm wide, 3 m apart (Ontario MTO 7.3.4), stop line 1 m before (7.3.3)
      add(rect(-1.8, -1.5, -3.2, 3.2), 'w'); add(rect(1.5, 1.8, -3.2, 3.2), 'w'); add(rect(-3.4, -2.8, 0.15, 3.2), 'w');
    } else { // no lights: zebra stripes 3 m long, yellow in Quebec (MTQ table 1)
      for (let r = -3.05; r < 3.0; r += 1.1) add(rect(-1.5, 1.5, r, r + 0.5), 'y');
    }
  } else { // traffic_signals or stop: stop line across our side of the road, just before the junction
    const f = hw === 'stop' ? -2 : -9;
    if (hw === 'traffic_signals' && !SIG.some(q => hav(q, o) < 25)) { SIG.push(o); signalHead(P, f); }
    into.push({ type: 'Feature', properties: { c: 'w' }, geometry: { type: 'Polygon', coordinates: rect(f - 0.6, f, 0.15, 3.2) } });
  }
}
/* Real traffic lights (OSM highway=traffic_signals): a pole on the right kerb with a mast arm over our lane
   and a three-lamp head facing us, at real sizes (pole 5.5 m, head 1 m tall, bottom 4.4 m above the road).
   The lamps are drawn unlit because the app cannot know the live signal colour. */
const SIG = [], LIGHT = [];
function signalHead(P, f) {
  const box = (f0, f1, r0, r1, b, h, c) => LIGHT.push({ type: 'Feature', properties: { b, h, c },
    geometry: { type: 'Polygon', coordinates: [[P(f0, r0), P(f1, r0), P(f1, r1), P(f0, r1), P(f0, r0)]] } });
  // larger than life (x2) so they read on a phone screen from the driving camera
  const fp = f + 1.5, R = 6.2, Z = 2;
  box(fp - 0.13 * Z, fp + 0.13 * Z, R - 0.13 * Z, R + 0.13 * Z, 0, 5.6 * Z, 'pole');                 // pole
  box(fp - 0.07 * Z, fp + 0.07 * Z, 1.2, R, 5.35 * Z, 5.5 * Z, 'pole');                             // mast arm over the lane
  box(fp - 0.18 * Z, fp + 0.18 * Z, 1.85 - 0.2 * Z, 1.85 + 0.2 * Z, 4.4 * Z, 5.4 * Z, 'head');      // signal head over our lane
  [['r', 5.08], ['y', 4.76], ['g', 4.44]].forEach(([c, b]) => box(fp - 0.26 * Z, fp - 0.18 * Z, 1.85 - 0.13 * Z, 1.85 + 0.13 * Z, b * Z, (b + 0.26) * Z, c)); // lamps facing us
}
function flushLights() {
  setLayerData('lights', LIGHT.slice(), () => [[{ id: 'lights', type: 'fill-extrusion', source: 'lights', minzoom: 15,
    paint: { 'fill-extrusion-color': ['match', ['get', 'c'], 'pole', '#6d7178', 'head', '#1d2024', 'r', '#e0352b', 'y', '#f0b323', 'g', '#2fbf6a', '#555'],
      'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 1 } }, window.gpsMap.getStyle().layers.find(l => l.type === 'symbol')?.id]]);
}
function flushPaint() {
  const map = window.gpsMap; if (!map) return;
  const data = { type: 'FeatureCollection', features: PAINT.concat(STOPLINES) };
  if (map.getSource('roadpaint')) { map.getSource('roadpaint').setData(data); return; }
  if (!data.features.length) return;
  map.addSource('roadpaint', { type: 'geojson', data });
  const before = (map.getStyle().layers.find(l => l.id === 'drv-route-kerb') ? map.getStyle().layers.find(l => l.type === 'fill-extrusion' || l.id === 'route-glow') : null)?.id;
  map.addLayer({ id: 'roadpaint', type: 'fill', source: 'roadpaint', minzoom: 14,
    paint: { 'fill-color': ['match', ['get', 'c'], 'y', '#f2c230', '#f7f7f3'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, 0.95], 'fill-antialias': true } }, before);
}
// stop lines come with the stop signs that face us (signs.js), so a sign and its line always agree
window.addEventListener('gps-stops', e => {
  const c = window.gpsS?.route?.geometry.coordinates; STOPLINES.length = 0;
  if (c) for (const s of e.detail) paintMark(c, { lon: s.p[0], lat: s.p[1], tags: { highway: 'stop' } }, STOPLINES);
  flushPaint();
});
window.addEventListener('gps-lane', () => { if (window.gpsS?.nav) drawArrows(); });
window.addEventListener('gps-roads3d', () => { if (window.gpsS?.nav) drawArrows(); });
/* ---------- realistic street: lane arrows before turns + real trees along the route ---------- */
function ptAt(c, cum, dist) { // point + bearing at a distance along the route
  dist = Math.max(0, Math.min(cum[cum.length - 1], dist)); let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < dist) i++;
  const t = cum[i + 1] > cum[i] ? (dist - cum[i]) / (cum[i + 1] - cum[i]) : 0, a = c[i], b = c[i + 1];
  const k = Math.cos(a[1] * Math.PI / 180) * 111320, ky = 110540;
  return { pt: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ux: (b[0] - a[0]) * k, uy: (b[1] - a[1]) * ky, k, ky };
}
// painted turn arrows in metres [forward, right], ~7.3 m long and at most 1.35 m to the side, so they stay inside one
// 3.5 m lane (MUTCD / MTQ lane-use arrows); drawn on the lane-centred route line the car follows
const ARW = {
  straight: [[0, -.2], [5.3, -.2], [5.3, -.65], [7.3, 0], [5.3, .65], [5.3, .2], [0, .2]],
  right: [[0, -.2], [6.6, -.2], [6.6, .5], [7.4, .5], [6.35, 1.4], [5.3, .5], [6.1, .5], [6.1, .2], [0, .2]],
};
ARW.left = ARW.right.map(([f, r]) => [f, -r]).reverse();
function laneArrows() {
  const S = window.gpsS, out = []; if (S.mode !== 'car' || !S.route) return out;
  if (window.gpsRoads3d?.on && S.pos && window.gpsLanes?.covered(S.pos.lng, S.pos.lat)) return out; // the road itself shows its real arrows there (roads3d.js)
  const c = S.route.lane && S.route.lane.length === S.route.geometry.coordinates.length ? S.route.lane : S.route.geometry.coordinates;
  const side = c === S.route.lane ? 0 : 1.8, cum = [0];
  for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + hav(c[i - 1], c[i]));
  // only the next two street turns ahead (not ramps, forks or merges, which have no painted arrows), so an arrow on
  // the road always agrees with the card at the top
  let left = 2;
  for (const st of S.route.steps.slice(Math.max(1, S.stepIdx || 1))) {
    const mt = st.maneuver.type, mod = st.maneuver.modifier || '';
    if (!['turn', 'end of road', 'continue', 'new name'].includes(mt) || !/^(left|right|sharp left|sharp right)$/.test(mod)) continue;
    if (left-- <= 0) break;
    const m = along(c, st.maneuver.location); if (m.d > 20) continue;
    const at = cum[m.i] + m.t * (cum[m.i + 1] - cum[m.i]), shape = ARW[mod.includes('right') ? 'right' : 'left'];
    for (const back of [22, 55]) {
      if (at - back < 10) continue;
      // the arrow lies along a straight stretch: its direction is taken over its own length, not from one tiny piece
      const q = ptAt(c, cum, at - back), q2 = ptAt(c, cum, at - back + 7.3);
      const ux0 = (q2.pt[0] - q.pt[0]) * q.k, uy0 = (q2.pt[1] - q.pt[1]) * q.ky, L = Math.hypot(ux0, uy0); if (L < 3) continue;
      const ux = ux0 / L, uy = uy0 / L, nx = uy, ny = -ux;
      const ring = shape.map(([f, r]) => [q.pt[0] + (ux * f + nx * (r + side)) / q.k, q.pt[1] + (uy * f + ny * (r + side)) / q.ky]); ring.push(ring[0]);
      out.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
  }
  return out;
}
function setLayerData(id, feats, layers) {
  const map = window.gpsMap; if (!map) return;
  const data = { type: 'FeatureCollection', features: feats };
  if (map.getSource(id)) { map.getSource(id).setData(data); return; }
  if (!feats.length) return;
  map.addSource(id, { type: 'geojson', data });
  layers().forEach(([l, before]) => { try { map.addLayer(l, before); } catch (e) { console.warn(e); } });
  if (id === 'trees') window.gpsPerf?.dress();
}
function drawArrows() {
  setLayerData('lanearrows', laneArrows(), () => [[{ id: 'lanearrows', type: 'fill', source: 'lanearrows', minzoom: 14,
    paint: { 'fill-color': '#ffffff', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, 0.95] } }]]);
}
// Real trees from OpenStreetMap (natural=tree, tree rows) along the route, drawn as 3D trunk + crown.
async function loadTrees(L, req) {
  const S = window.gpsS; if (!S?.route) return;
  const q = `[out:json][timeout:25];(node(around:35,${L})[natural=tree];way(around:35,${L})[natural=tree_row];);out geom 6000;`;
  try {
    const j = await (await ovp(q)).json();
    if (req !== AL.req) return;
    const pts = [];
    for (const e of j.elements || []) {
      if (e.type === 'node') pts.push([e.lon, e.lat, e.id]);
      else if (e.geometry) { // a tree every 9 m along a tree row
        const g = e.geometry; let carry = 0;
        for (let i = 0; i < g.length - 1; i++) {
          const a = [g[i].lon, g[i].lat], b = [g[i + 1].lon, g[i + 1].lat], d = hav(a, b);
          for (let x = carry; x < d; x += 9) pts.push([a[0] + (b[0] - a[0]) * x / d, a[1] + (b[1] - a[1]) * x / d, e.id * 31 + i * 7 + x]);
          carry = (carry - d) % 9; if (carry < 0) carry += 9;
        }
      }
    }
    const oct = (p, r) => { const k = Math.cos(p[1] * Math.PI / 180) * 111320, ring = []; for (let i = 0; i <= 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; ring.push([p[0] + Math.cos(a) * r / k, p[1] + Math.sin(a) * r / 110540]); } return [ring]; };
    const feats = [];
    for (const p of pts.slice(0, 4000)) {
      const h = 6 + (Math.abs(Math.sin(p[2])) * 4), w = 1.8 + Math.abs(Math.cos(p[2])) * 1.2, shade = Math.abs(Math.sin(p[2] * 3.1));
      feats.push({ type: 'Feature', properties: { part: 't', h: 2.6, b: 0 }, geometry: { type: 'Polygon', coordinates: oct(p, 0.22) } });
      // rounded crown from three stacked tiers (wide, middle, top), like a low-poly tree
      feats.push({ type: 'Feature', properties: { part: 'c', h: 2.2 + (h - 2.2) * 0.5, b: 2.2, s: shade }, geometry: { type: 'Polygon', coordinates: oct(p, w * 0.82) } });
      feats.push({ type: 'Feature', properties: { part: 'c', h: 2.2 + (h - 2.2) * 0.82, b: 2.2 + (h - 2.2) * 0.25, s: shade * 0.8 + 0.1 }, geometry: { type: 'Polygon', coordinates: oct(p, w) } });
      feats.push({ type: 'Feature', properties: { part: 'c', h, b: 2.2 + (h - 2.2) * 0.7, s: Math.min(1, shade + 0.25) }, geometry: { type: 'Polygon', coordinates: oct(p, w * 0.55) } });
    }
    const map = window.gpsMap, L0 = map.getStyle().layers;
    // above the roads: the first symbol layer of the map style (one-way arrows) sits UNDER the road layers, and trees put
    // there had the flat road painted across them
    const before = (L0.find(l => l.type === 'fill-extrusion' && l['source-layer'] === 'building') || L0.find((l, i) => l.type === 'symbol' && !L0.slice(i).some(m => m['source-layer'] === 'transportation' && m.type === 'line')))?.id;
    setLayerData('trees', feats, () => [[{ id: 'trees', type: 'fill-extrusion', source: 'trees', minzoom: 14,
      paint: { 'fill-extrusion-color': ['case', ['==', ['get', 'part'], 't'], '#6b4f3a', ['interpolate', ['linear'], ['get', 's'], 0, '#4f7d3a', 1, '#7aa35a']],
        'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-opacity': 0.95 } }, before]]);
  } catch { /* trees are a bonus */ }
}
async function loadAlerts() {
  const S = window.gpsS, r = S?.route; clearAlerts(); if (!r || !navigator.onLine) return;
  const c = r.geometry.coordinates, cum = [0];
  for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + hav(c[i - 1], c[i]));
  AL.cum = cum; const req = ++AL.req;
  // the route as a thin corridor for Overpass: a point about every 120 m (max 450 points)
  const step = Math.max(120, cum[cum.length - 1] / 450), pts = []; let next = 0;
  c.forEach((q, i) => { if (cum[i] >= next || i === c.length - 1) { pts.push(q[1].toFixed(5), q[0].toFixed(5)); next = cum[i] + step; } });
  const L = pts.join(',');
  drawArrows(); loadTrees(L, req);
  const q = `[out:json][timeout:25];(node(around:30,${L})[highway=speed_camera];node(around:30,${L})[enforcement];node(around:22,${L})[railway=level_crossing];node(around:18,${L})[traffic_calming];node(around:30,${L})[hazard];way(around:60,${L})[amenity=school];node(around:20,${L})[highway~"^(traffic_signals|crossing)$"];);out center tags 3000;`;
  try {
    const j = await (await ovp(q)).json();
    if (req !== AL.req) return;
    const seen = new Set();
    for (const e of j.elements || []) {
      if (e.type === 'node' && /^(traffic_signals|crossing)$/.test(e.tags?.highway || '')) { paintMark(c, e); if (e.tags.highway === 'crossing') continue; }
      const k = kindOf(e.tags || {}); if (!k) continue;
      const ll = e.type === 'node' ? [e.lon, e.lat] : e.center ? [e.center.lon, e.center.lat] : null; if (!ll) continue;
      const m = along(c, ll); if (m.d > (k === 'school' ? 90 : 35)) continue;
      const at = cum[m.i] + m.t * (cum[m.i + 1] - cum[m.i]);
      const key = k + Math.round(at / 40); if (seen.has(key)) continue; seen.add(key);
      AL.list.push({ k, ll, at, id: e.type + e.id, maxspeed: e.tags.maxspeed });
    }
    flushPaint();
    AL.list.sort((a, b) => a.at - b.at);
    for (const a of AL.list.slice(0, 250)) {
      const el = document.createElement('div'); el.className = 'roadAlert ' + a.k; el.innerHTML = KIND[a.k].svg; el.title = gpsI18n.alert(a.k)[0];
      AL.markers.push(new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(a.ll).addTo(map));
    }
    const n = AL.list.filter(a => a.k === 'camera' || a.k === 'redlight').length;
    if (n && window.gpsToast) window.gpsToast(gpsL(`${n} camera${n > 1 ? 's' : ''} on this route`, `${n} ${n > 1 ? 'caméras' : 'caméra'} sur ce trajet`));
  } catch { /* alerts are a bonus: no network, no alerts */ }
}
function clearAlerts() { PAINT.length = 0; SIG.length = 0; LIGHT.length = 0; flushPaint(); setLayerData('lights', [], () => []); setLayerData('trees', [], () => []); setLayerData('lanearrows', [], () => []); AL.markers.forEach(m => m.remove()); AL.markers = []; AL.list = []; AL.said = {}; $('hudAlert').hidden = true; }
function beep(hi) {
  try {
    const ac = AL.ac || (AL.ac = new (window.AudioContext || window.webkitAudioContext)()), t = ac.currentTime;
    [0, 0.18].forEach((d, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = hi ? 1320 - i * 260 : 880; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16); o.connect(g).connect(ac.destination); o.start(t + d); o.stop(t + d + 0.18); });
  } catch {}
}
function checkAlerts() {
  const S = window.gpsS, el = $('hudAlert'); if (!S?.route || !AL.cum || !AL.list.length || !S.pos) { el.hidden = true; return; }
  const c = S.route.geometry.coordinates, i = S.routeIdx ?? along(c, [S.pos.lng, S.pos.lat]).i;
  const here = AL.cum[Math.min(i, AL.cum.length - 1)] + hav(c[Math.min(i, c.length - 1)], [S.pos.lng, S.pos.lat]);
  const a = AL.list.find(x => x.at - here > -10 && x.at - here < KIND[x.k].warn);
  if (!a) { el.hidden = true; return; }
  const d = Math.max(0, a.at - here), K = KIND[a.k];
  el.hidden = false; el.className = a.k;
  const LB = window.gpsI18n ? gpsI18n.alert(a.k) : [K.label, K.say];
  el.innerHTML = `<i style="background:${K.bg}">${K.svg}</i><span><b>${esc(LB[0])}</b>${a.maxspeed ? ' · ' + esc(a.maxspeed) : ''}</span><em>${fmtDist(d)}</em>`;
  if (!AL.said[a.id]) { AL.said[a.id] = 1; beep(a.k === 'camera' || a.k === 'redlight'); if (S.voice) window.gpsSay?.(`${LB[1]}, ${fmtDist(Math.round(d / 50) * 50 || d)}`); }
}

/* ---------- map callout + road chip ---------- */
const calloutEl = document.createElement('div'); calloutEl.className = 'exitCallout';
const callout = new maplibregl.Marker({ element: calloutEl, anchor: 'bottom-left', offset: [-6, -4] });

/* ---------- update ---------- */
let routeRef = null;
let arrowStep = -1;
function update(dist) {
  if (window.gpsS && window.gpsS.stepIdx !== arrowStep) { arrowStep = window.gpsS.stepIdx; drawArrows(); }
  const S = window.gpsS, r = S?.route; if (!r || !S.nav) return;
  const i = Math.min(S.stepIdx, r.steps.length - 1), s = r.steps[i], prev = r.steps[i - 1] || s;
  const d = dist != null ? dist : prev.distance || 0;
  $('hudArrow').innerHTML = maneuverSVG(s);
  $('hudDist').textContent = s.maneuver.type === 'arrive' && d < 30 ? gpsL('Now', 'Ici') : fmtDist(d);
  // last minute: live countdown every second with a shrinking bar, so the driver sees exactly when to turn
  const secs = S.toStep && S.toStep.d === dist ? S.toStep.secs : null, final = secs != null && secs <= 60 && d > 15;
  const sk = S.toStep && S.toStep.d === dist && d < 800 ? S.toStep.skip : ''; $('hudSkip').hidden = !sk; $('hudSkip').textContent = sk ? '⚠ ' + sk : '';
  $('hudTop').classList.toggle('final', final); $('hudCount').hidden = !final;
  // the last 10 seconds before the turn: the arrow and the card flash, so you can't miss the moment to turn
  $('hudTop').classList.toggle('flash', secs != null && secs <= 10 && d > 5 && s.maneuver.type !== 'arrive' && !/straight/.test(s.maneuver.modifier || 'straight'));
  if (final) { $('hudCount').querySelector('b').textContent = Math.max(1, Math.round(secs)) + ' s'; $('hudCount').querySelector('i').style.width = (Math.max(0, Math.min(1, secs / 60)) * 100).toFixed(1) + '%'; }
  const road = s.name || (s.destinations ? s.destinations.split(',')[0] : '') || String(s.ref || '').replace(/\s*;\s*/g, ' / ') || ({ arrive: tr('dest', 'Your destination'), 'off ramp': tr('takeExit', 'Take the exit'), fork: (window.gpsI18n ? gpsI18n.t('keep')(gpsI18n.t('side')[(s.maneuver.modifier || '').includes('left') ? 'left' : 'right']) : 'Keep ' + ((s.maneuver.modifier || '').includes('left') ? 'left' : 'right')), 'on ramp': tr('takeRamp', 'Take the ramp') }[s.maneuver.type] || (window.gpsI18n ? gpsI18n.stepText(s) : 'Continue'));
  $('hudRoad').textContent = road;
  const toward = s.destinations && s.name ? tr('toward', 'toward') + ' ' + s.destinations.replace(/,\s*/g, ' / ') : s.destinations && !s.name && s.destinations.split(',').length > 1 ? s.destinations.split(',').slice(1).join(' / ').trim() : '';
  $('hudToward').textContent = toward; $('hudToward').hidden = !toward;
  const ex = s.exits ? String(s.exits).split(';')[0] : '';
  $('hudExit').textContent = ex ? gpsL('Exit ', 'Sortie ') + ex : String(s.ref || '').split(';').map(x => x.trim()).filter(Boolean).join(' / '); $('hudExit').hidden = !(ex || (s.ref && s.name));
  // lanes
  const L = lanesFor(s), showL = L && d < (['off ramp', 'fork'].includes(s.maneuver.type) || s.exits ? 2500 : 1500);
  $('hudLanes').hidden = !showL; if (showL) $('hudLanes').innerHTML = lanesHTML(L, s);
  // then
  const nx = r.steps[i + 1];
  // after an exit or a ramp, always show where it leads next
  const thenOn = nx && !(nx.maneuver.type === 'merge' && nx.name === s.name) && (s.distance < 220 || ['off ramp', 'fork', 'on ramp'].includes(s.maneuver.type) || s.cityRamp || !!s.exits) && s.maneuver.type !== 'arrive';
  $('hudThen').hidden = !thenOn; if (thenOn) $('hudThen').innerHTML = `${esc(tr('then', 'Then'))} ${arrowSVG(nx.maneuver.type === 'arrive' ? 'straight' : nx.maneuver.modifier || 'straight', { w: 8, h: 11 })} <span>${esc(nx.name || (nx.destinations || '').split(',')[0] || (nx.maneuver.type === 'arrive' ? tr('dest', 'Your destination') : ''))}</span>`;
  // junction view
  showJV(jvWanted(s, d) ? s : null, i);
  // callout at the maneuver for exits and forks
  if (['off ramp', 'fork', 'on ramp'].includes(s.maneuver.type) || ex) { calloutEl.textContent = ex ? gpsL('Exit ', 'Sortie ') + ex : (s.destinations || s.name || gpsL('Exit', 'Sortie')).split(',')[0]; callout.setLngLat(s.maneuver.location).addTo(map); } else callout.remove();
  // road chip: the road you are on
  const at = (prev.parts || []).filter(p => d <= p.left).pop() || prev, on = at.name || String(at.ref || '').replace(/\s*;\s*/g, ' / ');
  $('hudRoadChip').textContent = on; $('hudRoadChip').hidden = !on;
  // remaining time and distance
  const toTurn = window.gpsToTurn?.(r, i, d) ?? d; // along the road, not in a straight line
  let remD = toTurn, remT = prev.distance ? prev.duration * Math.min(1, toTurn / prev.distance) : 0;
  for (let k = i; k < r.steps.length; k++) { remD += r.steps[k].distance; remT += r.steps[k].duration; }
  const arr = new Date(Date.now() + remT * 1000);
  $('hudArr').textContent = arr.toLocaleTimeString(gpsL([], 'fr-CA'), { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, m => m.trim().toLowerCase());
  const mins = Math.max(1, Math.round(remT / 60)); // rounded first, so it never reads 1:60
  // written out (3 h 05), never 3:05, which reads like a second clock time beside the arrival
  $('hudMin').textContent = mins >= 60 ? `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')}` : mins;
  $('hudMinU').textContent = mins >= 60 ? '' : 'min';
  $('hudKm').textContent = remD >= 10000 ? Math.round(remD / 1000) : gpsDec((remD / 1000).toFixed(1));
  if (S.pos) { lookupLimit(S.pos.lat, S.pos.lng); drawSpeed(); }
  if (r !== routeRef) { routeRef = r; loadAlerts(); }
  checkAlerts();
  document.body.style.setProperty('--hudTop', $('hudTop').offsetHeight + 'px');
  document.body.classList.toggle('thenOn', !!thenOn);
}
function start() {
  routeRef = window.gpsS?.route; loadAlerts(); $('hud').hidden = false; document.body.classList.add('hudOn');
  $('hudMute').classList.toggle('off', !window.gpsS?.voice);
  update();
}
function stop() { clearAlerts(); routeRef = null; $('hud').hidden = true; document.body.classList.remove('hudOn'); showJV(null); callout.remove(); overview = false; $('hudOverview').classList.remove('active'); $('hud').classList.remove('looking'); }

let overview = false;
$('hudOverview').addEventListener('click', () => {
  const S = window.gpsS; if (!S?.route) return;
  const on = !overview; window.gpsFollow(!on); overview = on; $('hudOverview').classList.toggle('active', on);
  if (overview) {
    const c = S.route.geometry.coordinates, b = c.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(c[0], c[0]));
    // fitBounds adds the driving camera's spacing to this one, so take it off first
    const want = window.gpsSide?.() ? { top: 50, bottom: 50, left: gpsSide() + 40, right: 90 } : { top: $('hudTop').offsetHeight + 30, bottom: 130, left: 40, right: 84 }, has = map.getPadding();
    for (const s in want) want[s] = Math.max(0, want[s] - (has[s] || 0));
    map.fitBounds(b, { padding: want, pitch: 0, bearing: 0, duration: 1200 });
  }
});
$('hudMute').addEventListener('click', () => { const S = window.gpsS; if (!S) return; S.voice = !S.voice; $('hudMute').classList.toggle('off', !S.voice); const o = $('optVoice'); if (o) o.checked = S.voice; try { localStorage.setItem('gpsos.voice', JSON.stringify(S.voice)); } catch {} window.gpsVoice?.stop(); });
$('hudEnd').addEventListener('click', () => (window.gpsS?.free ? window.gpsFree.stop(true) : window.gpsEndRoute?.()));
$('hudTop').addEventListener('click', () => { if (overview) window.gpsFollow(true); });
// the map was moved by hand (or the whole route is shown): offer the way back to the car, in place of the street name
const RECENTER = { en: 'Re-center', fr: 'Recentrer', es: 'Centrar', pt: 'Centralizar', it: 'Ricentra', de: 'Zentrieren', zh: '回到车辆', ar: 'توسيط' };
$('hudBack').addEventListener('click', () => { window.gpsFollow(true); });
addEventListener('gps-follow', e => {
  if (e.detail) { overview = false; $('hudOverview').classList.remove('active'); }
  const l = String(window.gpsI18n?.lang || 'en').slice(0, 2); $('hudBackT').textContent = RECENTER[l] || RECENTER.en;
  $('hud').classList.toggle('looking', !e.detail);
});

window.gpsHud = { limitOf, lookupLimit, drawSpeed, SPD, start, stop, update, alerts: () => AL.list, paint: () => PAINT, topPad: () => ($('hud').hidden ? 260 : $('hudTop').offsetHeight + 60), arrowSVG, maneuverSVG };
}

/* Every real traffic light on the map (OpenStreetMap highway=traffic_signals), not only along a route:
   loaded from Overpass for each ~2.4 km map square you look at up close, kept for the session, and drawn as an
   upright traffic-light sign that always faces you, so it reads at a glance while driving. */
(() => {
  const map = window.gpsMap; if (!map) return;
  const done = new Set(), pts = new Map(); let busy = 0;
  const icon = () => {
    // Google / Waze style: a small upright pill with red, yellow and green dots and a white outline, flat and facing the screen
    const W = 36, H = 76, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.beginPath(); g.roundRect(4, 6, W - 6, H - 8, 15); g.fill();       // soft shadow
    g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect(2, 2, W - 6, H - 8, 15); g.fill();               // white outline
    g.fillStyle = '#1d2026'; g.beginPath(); g.roundRect(6, 6, W - 14, H - 16, 11); g.fill();             // dark body
    const cx = 2 + (W - 6) / 2;
    [['#ff4b3e', 20], ['#ffc531', 36], ['#2fd06a', 52]].forEach(([col, y]) => { g.fillStyle = col; g.beginPath(); g.arc(cx, y, 6.2, 0, 7); g.fill(); });
    return g.getImageData(0, 0, W, H);
  };
  const ensure = () => {
    if (!map.hasImage('tlight')) map.addImage('tlight', icon(), { pixelRatio: 2 });
    if (!map.getSource('tlights')) map.addSource('tlights', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!map.getLayer('tlights')) map.addLayer({ id: 'tlights', type: 'symbol', source: 'tlights', minzoom: 14.5,
      layout: { 'icon-image': 'tlight', 'icon-anchor': 'center', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-pitch-alignment': 'viewport', 'icon-rotation-alignment': 'viewport',
        'icon-size': ['interpolate', ['linear'], ['zoom'], 14.5, 0.7, 17, 0.9, 19, 1.1] },
      paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15, 1] } });
    flush();
    setTimeout(load, 500); // the lights where the map opens, without waiting for a move
  };
  // OpenStreetMap often has one signal point per approach (2 to 4 at one junction): one icon per junction,
  // at the middle of the signals that are within 35 m of each other
  const junctions = () => {
    const out = [];
    for (const p of pts.values()) {
      const k = Math.cos(p[1] * Math.PI / 180) * 111320;
      const g = out.find(o => Math.hypot((o.x / o.n - p[0]) * k, (o.y / o.n - p[1]) * 110540) < 35);
      if (g) { g.x += p[0]; g.y += p[1]; g.n++; } else out.push({ x: p[0], y: p[1], n: 1 });
    }
    return out.map(o => [o.x / o.n, o.y / o.n]);
  };
  const flush = () => map.getSource('tlights')?.setData({ type: 'FeatureCollection', features: junctions().map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } })) });
  const tile = (lng, lat, z) => { const n = 2 ** z, r = lat * Math.PI / 180; return [Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
  const bounds = (x, y, z) => { const n = 2 ** z, lon = v => v / n * 360 - 180, lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / n))) * 180 / Math.PI; return [lat(y + 1), lon(x), lat(y), lon(x + 1)]; };
  // squares already seen are kept on the device: instant next time, and there without a signal
  const KEEP = 'gpsos-signs', url = k => 'https://gpsos.local/signs/2/' + k, MONTH = 30 * 864e5;
  function use(k, d, save) {
    let n = 0; for (const [id, p] of d.lights) if (!pts.has(id)) { pts.set(id, p); n++; }
    if (n) flush();
    if (save) caches.open(KEEP).then(async c => {
      await c.put(url(k), new Response(JSON.stringify({ at: Date.now(), ...d })));
      const all = await c.keys(); if (all.length > 1500) for (const r of all.slice(0, all.length - 1500)) await c.delete(r);
    }).catch(() => {});
  }
  const had = new Set();
  async function saved(k) { // true = fresh enough, no need to ask again
    if (had.has(k)) return false; had.add(k);
    try { const r = await (await caches.open(KEEP)).match(url(k)); if (!r) return false;
      const d = await r.json(); use(k, d); window.gpsStops?.put(d.stops); return Date.now() - d.at < MONTH; } catch { return false; }
  }
  /* All of Canada ships inside the app (world/signs.pack, made by factory/gps-world/signs.mjs): same signs on every phone,
     no signal needed, and no question to the busy free server. The rest of the world still comes from there. */
  let pack = null;
  const openPack = () => pack ||= (async () => {
    const r = await fetch('world/signs.pack'); if (!r.ok) throw new Error('signs missing');
    let b = new Uint8Array(await r.arrayBuffer());
    if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    if (String.fromCharCode(...b.subarray(0, 4)) !== 'GSG1') throw new Error('signs damaged');
    const [n, c] = new Uint32Array(b.buffer, 4, 2), o = 12 + c * 4;
    return { n, cells: new Set(new Uint32Array(b.buffer, 12, c)), x: new Int32Array(b.buffer, o, n), y: new Int32Array(b.buffer, o + n * 4, n), k: b.subarray(o + n * 8) };
  })().catch(e => { console.warn('signs', e); setTimeout(() => { pack = null; }, 60000); return null; });
  async function builtIn(k) { // true = this square is complete in the app
    const P = await openPack(); if (!P) return false;
    const [x, y] = k.split('/').map(Number); if (!P.cells.has((x >> 4) * 1024 + (y >> 4))) return false;
    const key = i => { const t = tile(P.x[i] / 1e6, P.y[i] / 1e6, 14); return t[0] * 16384 + t[1]; }, want = x * 16384 + y;
    let a = 0, b = P.n; while (a < b) { const m = (a + b) >> 1; if (key(m) < want) a = m + 1; else b = m; }
    const lights = [], stops = [];
    for (; a < P.n && key(a) === want; a++) { const p = [P.x[a] / 1e6, P.y[a] / 1e6]; if (P.k[a] === 255) lights.push(['b' + a, p]); else stops.push(['b' + a, p, P.k[a]]); }
    use(k, { lights }); window.gpsStops?.packed(stops); return true;
  }
  async function load() {
    if (map.getZoom() < 14.5 || busy) return;
    const c = map.getCenter(), b = map.getBounds(), want = [];
    for (const p of [[c.lng, c.lat], [b.getWest(), b.getNorth()], [b.getEast(), b.getNorth()], [b.getWest(), b.getSouth()], [b.getEast(), b.getSouth()]]) {
      const [x, y] = tile(p[0], p[1], 14), k = x + '/' + y; if (!done.has(k) && !want.includes(k)) want.push(k);
    }
    busy++; try { for (const k of want) if (await builtIn(k) || await saved(k)) done.add(k); } finally { busy--; }
    if (!navigator.onLine) return;
    for (const k of want.filter(k => !done.has(k)).slice(0, 3)) {
      done.add(k); busy++;
      const [x, y] = k.split('/').map(Number), bb = bounds(x, y, 14).map(v => v.toFixed(5)).join(',');
      try {
        // traffic lights, plus stop signs with the roads they stand on (to know which way each sign faces)
        const q = `[out:json][timeout:20];node[highway=traffic_signals](${bb});out 2000;node[highway=stop](${bb})->.s;.s out 2000;way(bn.s)[highway];out body geom;`;
        const j = await (await window.gpsOverpass(q)).json(); if (j.remark) throw new Error(j.remark); // the server gave up half way: ask again, never keep it as "no signs here"
        const lights = (j.elements || []).filter(e => e.type === 'node' && e.tags?.highway === 'traffic_signals').map(e => [e.id, [e.lon, e.lat]]);
        use(k, { lights, stops: window.gpsStops?.add(j.elements || []) || [] }, true);
      } catch { done.delete(k); } finally { busy--; }
    }
  }
  map.on('style.load', () => setTimeout(ensure, 300));
  if (map.isStyleLoaded()) ensure(); else map.once('idle', ensure);
  // throttle, not debounce: while driving the map moves every frame, so a debounce would never fire
  let t = 0; map.on('moveend', () => { if (!t) t = setTimeout(() => { t = 0; load(); }, 800); });
  window.gpsLights = { count: () => pts.size, load };
})();
