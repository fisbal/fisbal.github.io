/* GPS OS houses: helps drivers find the right door at pickup and drop-off.
   - fills in the real houses the map is missing, and shows civic numbers up close
   - the house you are going to is lit up, with its number on a plaque above it
   - near the end of a trip: which side of the street it is on, and the numbers you are passing left and right
   - a typed address that search only finds as a street is moved to the exact house
   Data comes from houses-worker.js (official open addresses + real footprints). Where there is no data, nothing is shown. */
(() => {
const map = window.gpsMap, S = window.gpsS; if (!map || !S) return;
const get = (k, d) => { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
let on = get('houses', true);
const T = {
  en: { opt: 'Houses and house numbers', right: 'on the right', left: 'on the left', ahead: 'straight ahead', num: (n, s) => `Number ${n} is ${s}`, dest: s => `Your destination is ${s}`, pass: 'Passing' },
  fr: { opt: 'Maisons et numéros de porte', right: 'à droite', left: 'à gauche', ahead: 'droit devant', num: (n, s) => `Le numéro ${n} est ${s}`, dest: s => `Votre destination est ${s}`, pass: 'Vous passez' },
  es: { opt: 'Casas y números', right: 'a la derecha', left: 'a la izquierda', ahead: 'justo enfrente', num: (n, s) => `El número ${n} está ${s}`, dest: s => `Su destino está ${s}`, pass: 'Pasando' },
  pt: { opt: 'Casas e números', right: 'à direita', left: 'à esquerda', ahead: 'em frente', num: (n, s) => `O número ${n} fica ${s}`, dest: s => `Seu destino fica ${s}`, pass: 'Passando' },
  it: { opt: 'Case e numeri civici', right: 'a destra', left: 'a sinistra', ahead: 'davanti a te', num: (n, s) => `Il numero ${n} è ${s}`, dest: s => `La destinazione è ${s}`, pass: 'Stai passando' },
  de: { opt: 'Häuser und Hausnummern', right: 'rechts', left: 'links', ahead: 'geradeaus', num: (n, s) => `Nummer ${n} ist ${s}`, dest: s => `Ihr Ziel ist ${s}`, pass: 'Vorbei an' },
  zh: { opt: '房屋和门牌号', right: '在右侧', left: '在左侧', ahead: '在正前方', num: (n, s) => `${n}号${s}`, dest: s => `目的地${s}`, pass: '正经过' },
  ar: { opt: 'المنازل وأرقامها', right: 'على اليمين', left: 'على اليسار', ahead: 'أمامك مباشرة', num: (n, s) => `الرقم ${n} ${s}`, dest: s => `وجهتك ${s}`, pass: 'تمر بجانب' }
};
const t = () => T[window.gpsI18n?.lang] || T.en;
const M = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180) * 111320; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110540); };
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

/* ---------- worker (built from text: the Android web view does not serve files to workers) ---------- */
let wk = null, seq = 0; const wait = {};
const kill = m => { wk = null; for (const k in wait) { wait[k].rej(new Error(m)); delete wait[k]; } };
function ask(q) {
  wk ||= (async () => {
    const r = await fetch('houses-worker.js'); if (!r.ok) throw new Error('houses-worker.js ' + r.status);
    const w = new Worker(URL.createObjectURL(new Blob([await r.text()], { type: 'text/javascript' })));
    w.onmessage = ({ data }) => { const p = wait[data.id]; delete wait[data.id]; if (p) data.ok ? p.res(data.r) : p.rej(new Error(data.e)); };
    w.onerror = e => { e.preventDefault?.(); kill('houses worker failed'); };
    return w;
  })().catch(e => { wk = null; throw e; });
  return wk.then(w => new Promise((res, rej) => {
    const id = ++seq, tm = setTimeout(() => { if (wait[id]) { delete wait[id]; rej(new Error('timeout')); } }, 45000);
    wait[id] = { res: v => { clearTimeout(tm); res(v); }, rej: e => { clearTimeout(tm); rej(e); } };
    w.postMessage({ ...q, id, online: navigator.onLine });
  }));
}

/* ---------- map pieces near you ---------- */
const TILES = new Map(), failed = new Map(), loading = new Set();
const tileOf = (lng, lat) => { const n = 16384, r = lat * Math.PI / 180; return [(lng + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
function need(p, metres) {
  const [fx, fy] = tileOf(p[0], p[1]), R = metres / (40075017 * Math.cos(p[1] * Math.PI / 180) / 16384), L = [];
  for (let x = Math.floor(fx - R); x <= Math.floor(fx + R); x++) for (let y = Math.floor(fy - R); y <= Math.floor(fy + R); y++) L.push([x, y]);
  return L;
}
async function load(x, y) {
  const k = x + '/' + y; if (TILES.has(k)) { const d = TILES.get(k); TILES.delete(k); TILES.set(k, d); return; }
  if (loading.size > 1 || loading.has(k) || Date.now() - (failed.get(k) || 0) < 60000) return;
  loading.add(k);
  try { const d = await ask({ op: 'piece', x, y }); for (const q of d.a) if (typeof q[2] === 'string') q[2] = q[2].replace(/^(\d+)\.0(?= |$)/, '$1'); // "38.0 C" in the Ontario addresses is number 38 C
    TILES.set(k, d); failed.delete(k); while (TILES.size > 6) TILES.delete(TILES.keys().next().value); push(); }
  catch { failed.set(k, Date.now()); } finally { loading.delete(k); }
}
function wanted() {
  if (performance.now() < 8000) return; // the map itself comes first when the app opens
  if (!on || S.mode === 'plane' || S.style === 'satellite' && (S.nav || S.free)) return;
  if ((S.nav || S.free) && S.pos) { if ((S.pos.spd || 0) < 25) for (const q of need([S.pos.lng, S.pos.lat], 350)) load(...q); } // not on highways
  else if (map.getZoom() >= 15.8) { const c = map.getCenter(); for (const q of need([c.lng, c.lat], 300)) load(...q); }
}

/* ---------- layers ---------- */
const FC = features => ({ type: 'FeatureCollection', features });
const poly = (ring, properties) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } });
addEventListener('gps-city', () => { try { if (map.getSource('houses')) push(); } catch {} });
function push() {
  if (!map.getSource('houses')) return;
  const h = [], n = [];
  if (on) for (const [k, d] of TILES) {
    if (!window.gpsCity?.done(...k.split('/').map(Number))) for (const b of d.b) if (!b[0]) h.push(poly(b[2], { h: b[1] || 6 })); // OpenStreetMap houses are already on the map
    for (const a of d.a) n.push({ type: 'Feature', properties: { n: a[2] }, geometry: { type: 'Point', coordinates: [a[0], a[1]] } });
  }
  map.getSource('houses').setData(FC(h)); map.getSource('house-nums').setData(FC(n)); show();
}
function layers() {
  if (!map.getStyle() || map.getSource('houses')) return;
  const N = S.style === 'neon', photo = S.style === 'satellite' || S.style === 'hybrid', L = map.getStyle().layers;
  const ext = L.find(l => l.type === 'fill-extrusion' && l['source-layer'] === 'building'), base = ext?.source;
  const li = L.map(l => l.type).lastIndexOf('fill-extrusion'), sym = (L.slice(li + 1).find(l => l.type === 'symbol') || {}).id;
  // maxzoom 16: the data is cut once per ~400 m square instead of again at every street-level zoom (light on phones)
  const src = (id, attribution) => map.addSource(id, { type: 'geojson', data: FC([]), maxzoom: 16, ...(attribution ? { attribution } : {}) });
  src('houses', 'Houses: © OpenStreetMap contributors, Microsoft, Overture Maps Foundation. City roof heights and trees: HRDEM, Government of Canada'); src('house-nums', 'Addresses: Données Québec (CC BY 4.0), Statistics Canada, OpenAddresses'); src('house-target');
  const wall = { 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': 0 };
  // same walls as the map's own buildings, so added houses look like the rest of the street
  if (S.style !== 'satellite') map.addLayer({ id: 'houses-3d', type: 'fill-extrusion', source: 'houses', minzoom: 14.5, layout: { visibility: S.buildings ? 'visible' : 'none' },
    paint: { ...wall, 'fill-extrusion-color': (ext && map.getPaintProperty(ext.id, 'fill-extrusion-color')) || '#dcd8d0', 'fill-extrusion-opacity': (ext && map.getPaintProperty(ext.id, 'fill-extrusion-opacity')) ?? 0.85 } }, sym);
  // the lightest picture draws houses flat on the ground (perf.js picks which of the two shows)
  if (S.style !== 'satellite') map.addLayer({ id: 'houses-flat', type: 'fill', source: 'houses', minzoom: 14.5, layout: { visibility: 'none' }, paint: { 'fill-color': N ? '#1d2947' : '#cfc8bb', 'fill-outline-color': N ? '#34436e' : '#a8a193' } }, ext?.id || sym);
  map.addLayer({ id: 'house-target-line', type: 'line', source: 'house-target', layout: { 'line-join': 'round' }, paint: { 'line-color': N ? '#ffd23f' : '#ff7a00', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 18, 9], 'line-opacity': 0.9, 'line-blur': 1 } }, sym);
  map.addLayer({ id: 'house-target-3d', type: 'fill-extrusion', source: 'house-target', layout: { visibility: S.buildings ? 'visible' : 'none' },
    paint: { ...wall, 'fill-extrusion-color': N ? '#ffd070' : '#ffc870', 'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': false } }, sym);
  // numbers go under every other name on the map: they never push a street name away
  const text = { layout: { 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16.3, innerWidth < 760 ? 12 : 11, 18, innerWidth < 760 ? 16 : 14, 19.2, innerWidth < 760 ? 19 : 17], 'text-padding': 3 },
    paint: { 'text-color': N ? '#ffe2a8' : photo ? '#ffffff' : '#3b2a14', 'text-halo-color': N ? '#060a16' : photo ? 'rgba(0,0,0,.85)' : '#ffffff', 'text-halo-width': 1.8 } };
  const num = (id, s, field, extra) => map.addLayer({ id, type: 'symbol', source: s, minzoom: 16.3, ...extra, layout: { ...text.layout, 'text-field': field }, paint: text.paint }, sym);
  num('house-nums', 'house-nums', ['get', 'n']);
  // no connection and nothing saved here yet: the numbers inside the saved street map itself
  if (base) num('house-nums-map', base, ['get', 'housenumber'], { 'source-layer': 'housenumber' });
  shown = ''; push(); drawTarget(); window.gpsPerf?.dress();
}
const hereTile = () => { const p = (S.nav || S.free) && S.pos ? [S.pos.lng, S.pos.lat] : map.getCenter().toArray(), [x, y] = tileOf(p[0], p[1]); return TILES.get(Math.floor(x) + '/' + Math.floor(y)); };
let shown = '';
const circle = (c, m) => { const k = Math.cos(c[1] * Math.PI / 180) * 111320; return poly(Array.from({ length: 24 }, (_, i) => { const a = i * Math.PI / 12; return [c[0] + Math.sin(a) * m / k, c[1] + Math.cos(a) * m / 110540]; }), {}); };
// on a trip, numbers show near the destination, and around the car anywhere while it is slow or stopped (up to about 30 km/h),
// so the road stays easy to read at speed. They stay 6 s after speeding up: no blinking in stop-and-go traffic.
let slowAt = 0, ring = null;
function show() {
  const me = S.nav && S.pos && [S.pos.lng, S.pos.lat], v0 = S.pos?.spd || 0, near = me && tgt && M(me, tgt.at) < 500;
  if (me && v0 < (slowAt ? 9.5 : 8)) slowAt = Date.now(); else if (!me || Date.now() - slowAt > 6000) slowAt = 0;
  const v = on && (!S.nav || !!near || !!slowAt), own = hereTile()?.a.length > 0;
  // only the houses close by, not the whole neighbourhood; the circle around the car follows in steps of 60 m
  ring = !me || !slowAt ? null : ring && M(me, ring) < 60 ? ring : me;
  const f = S.nav && v ? (near ? tgt.key : '') + '|' + (ring || '') : ''; if (map.getLayer('house-nums') && f !== shown) { shown = f;
    const at = f ? [near && circle(tgt.at, 250), ring && circle(ring, 180)].filter(Boolean).map(c => c.geometry.coordinates) : [];
    const w = at.length ? ['within', { type: 'MultiPolygon', coordinates: at }] : null; for (const id of ['house-nums', 'house-nums-map']) if (map.getLayer(id)) map.setFilter(id, w); }
  for (const [id, x] of [['house-nums', v], ['house-nums-map', v && !own]]) if (map.getLayer(id)) { const w = x ? 'visible' : 'none'; if ((map.getLayoutProperty(id, 'visibility') || 'visible') !== w) map.setLayoutProperty(id, 'visibility', w); }
}
map.on('style.load', () => { try { layers(); } catch (e) { console.warn('houses', e); } });

/* ---------- the house you are going to ---------- */
const NUM = /^(\d{1,6}(?:[ -]?[A-Za-z])?)[ ,]+(?=\S)(.+)$/;
const ROAD = /\b(rue|av|ave|avenue|boul|boulevard|blvd|chemin|ch|route|rang|place|all[ée]e|impasse|c[ôo]te|street|st|road|rd|drive|dr|lane|ln|court|crescent|way|highway|hwy|parkway|calle|rua|via|stra(ss|ß)e)\b/i;
function address(r) { // the civic number and street of a place, only when it is written as an address
  for (const s of [String(r?.addr || '').split(',')[0], String(r?.name || '').split(',')[0]]) { const m = s.trim().match(NUM); if (m && ROAD.test(m[2])) return { num: m[1].trim(), street: m[2].trim() }; }
  return null;
}
let tgt = null; // { key, at, num, street, ring, h, side }
const keyOf = d => d ? d.lng.toFixed(6) + ',' + d.lat.toFixed(6) : '';
async function aim(d) {
  const key = keyOf(d); if (tgt?.key === key) return;
  const a = address(d); tgt = { key, at: [d.lng, d.lat], num: a?.num || null, street: a?.street || null, ring: null, h: 0, side: null, t: Date.now() };
  const me = tgt; drawTarget();
  for (let i = 0; i < 4 && tgt === me; i++) {
    try {
      const r = await ask({ op: 'find', p: [d.lng, d.lat], num: a?.num, street: a?.street, far: 400 });
      if (tgt !== me) return;
      // an official point far from where the trip ends would light up a house you are not driven to
      Object.assign(me, { ring: r.ring, h: r.h, num: r.num || me.num, street: r.street || me.street, at: r.at && M(r.at, me.at) < 150 ? r.at : me.at });
      if (r.at && M(r.at, [d.lng, d.lat]) >= 150) me.ring = null;
      break;
    } catch { await new Promise(z => setTimeout(z, 20000)); }
  }
  if (tgt === me) drawTarget();
}
function clearTarget() { if (!tgt) return; tgt = null; drawTarget(); }
const plate = el('div', 'housePlate'); plate.append(el('b'), el('small'));
const plateM = new maplibregl.Marker({ element: plate, anchor: 'bottom', offset: [0, -34] });
function drawTarget() {
  const s = map.getSource('house-target');
  if (s) { let f = [];
    if (tgt?.ring && on) { const r = tgt.ring, c = r.reduce((q, p) => [q[0] + p[0] / r.length, q[1] + p[1] / r.length], [0, 0]); // a touch bigger, so it covers the plain house under it
      f = [poly(r.map(p => [c[0] + (p[0] - c[0]) * 1.05, c[1] + (p[1] - c[1]) * 1.05]), { h: (tgt.h || 6) + 0.8 })]; }
    s.setData(FC(f)); }
  hint();
}
function sideOf() { // which side of the street, from the way the trip arrives
  const g = S.route?.geometry?.coordinates; if (!g || g.length < 2 || !tgt) return null;
  const e = g[g.length - 1]; let i = g.length - 2; while (i > 0 && M(g[i], e) < 15) i--;
  const k = Math.cos(e[1] * Math.PI / 180) * 111320, v = [(e[0] - g[i][0]) * k, (e[1] - g[i][1]) * 110540], L = Math.hypot(...v); if (L < 3) return null;
  const w = [(tgt.at[0] - e[0]) * k, (tgt.at[1] - e[1]) * 110540], cross = (v[0] * w[1] - v[1] * w[0]) / L, along = (v[0] * w[0] + v[1] * w[1]) / L;
  if (Math.hypot(...w) > 120) return null; // the road ends far from the door: no guess
  if (along > 12 && Math.abs(cross) < along * 0.4) return 'ahead';
  return Math.abs(cross) < 4 ? null : cross > 0 ? 'left' : 'right';
}
// "left" and "right" only make sense once the car is on the last stretch, driving the way it will arrive
function lastStretch() {
  const g = S.route?.geometry?.coordinates; if (!g || g.length < 2 || S.heading == null || !S.pos) return false;
  const e = g[g.length - 1], brg = (a, b) => Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI; let i = g.length - 2; while (i > 0 && M(g[i], e) < 15) i--;
  const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180), me = [S.pos.lng, S.pos.lat];
  return diff(brg(g[i], e), S.heading) < 50 && (M(me, e) < 25 || diff(brg(me, e), S.heading) < 50);
}
function passing() { // numbers of this street beside the car, left and right
  if (!tgt?.street || !S.pos || S.heading == null) return null;
  const d = hereTile(), me = [S.pos.lng, S.pos.lat]; if (!d) return null;
  const si = d.s.indexOf(tgt.street); if (si < 0) return null;
  const k = Math.cos(me[1] * Math.PI / 180) * 111320, a = S.heading * Math.PI / 180, fx = Math.sin(a), fy = Math.cos(a), out = { left: null, right: null }, best = { left: 30, right: 30 };
  for (const q of d.a) { if (q[3] !== si) continue; const x = (q[0] - me[0]) * k, y = (q[1] - me[1]) * 110540; if (Math.abs(x) > 80 || Math.abs(y) > 80) continue;
    const al = Math.abs(x * fx + y * fy), cr = x * fy - y * fx, s = cr > 0 ? 'right' : 'left'; if (Math.abs(cr) > 4 && Math.abs(cr) < 65 && al < best[s]) { best[s] = al; out[s] = q[2]; } }
  return out.left || out.right ? out : null;
}
const box = el('div'); box.id = 'houseHint'; box.hidden = true; box.dir = 'ltr'; document.body.append(box);
const ARROW = { left: '◀', right: '▶', ahead: '▲' };
function hint() {
  const drive = S.nav && S.route && !S.route.trip, me = S.pos && [S.pos.lng, S.pos.lat], d = tgt && me ? M(me, tgt.at) : 1e9, up = !!(on && tgt && d < 500 && (drive || tgt.done));
  if (drive && tgt) tgt.side = sideOf();
  // plaque above the house
  if (up && tgt.num) { plate.firstChild.textContent = tgt.num; plate.lastChild.textContent = tgt.street || ''; const c = tgt.ring ? tgt.ring.reduce((q, p) => [q[0] + p[0] / tgt.ring.length, q[1] + p[1] / tgt.ring.length], [0, 0]) : tgt.at; plateM.setLngLat(c).addTo(map); } else plateM.remove();
  document.body.classList.toggle('housePlateOn', !!(up && tgt.num));
  // card under the turn card
  const last = up && drive && lastStretch(), side = last ? tgt.side : null, vis = up && drive && !!(tgt.num || side); box.hidden = !vis; document.body.classList.toggle('houseOn', vis); if (!vis) return;
  const ps = last && d < 300 ? passing() : null, kids = [];
  const row = el('div', 'hhMain'); if (side === 'left') row.append(el('i', '', ARROW.left));
  if (tgt.num) row.append(el('b', '', tgt.num)); row.append(el('span', '', side ? t()[side] : `${Math.round(d / 10) * 10} m`)); if (side && side !== 'left') row.append(el('i', '', ARROW[side])); kids.push(row);
  if (ps) { const p = el('div', 'hhPass'); p.append(el('em', '', ps.left || '–'), el('span', '', t().pass), el('em', '', ps.right || '–')); kids.push(p); }
  box.replaceChildren(...kids);
}
// spoken arrival: "Number 8225 is on the right"
function arriveText() { if (!on || !tgt || !S.route || tgt.key !== keyOf(S.route.dest)) return ''; const s = tgt.side || sideOf(); return !s ? '' : tgt.num ? t().num(tgt.num, t()[s]) : t().dest(t()[s]); }
function tick() {
  const d = S.route && !S.route.trip ? S.route.dest : S.place;
  if (d && on && Number.isFinite(d.lng) && S.mode !== 'plane') { if (tgt?.key !== keyOf(d)) aim(d); if (tgt) { tgt.done = false; tgt.left = 0; } if (S.nav && tgt) tgt.drove = true; }
  else if (tgt) { // after arriving, the house stays lit while you look for the door
    const me = S.pos && [S.pos.lng, S.pos.lat]; tgt.left ||= Date.now(); tgt.done = !!tgt.drove;
    if (!on || !tgt.drove || !me || M(me, tgt.at) > 250 || Date.now() - tgt.left > 300000) clearTarget();
  }
  hint(); show(); wanted();
}
setInterval(tick, 1000);
map.on('moveend', () => { if (!S.nav && !S.free) wanted(); });

/* ---------- exact house for a typed address ---------- */
// search often knows the street but not the number: look the number up in the official addresses and move the pin there
async function refine(r, typed) {
  const m = String(typed || '').trim().match(NUM); if (!on || !m || address(r)) return null;
  const street = String(r.name || '').split(',')[0], num = m[1].trim();
  if (!ROAD.test(street) && !ROAD.test(m[2])) return null;
  const e = r.extent, far = e ? Math.min(6000, Math.max(800, M([e[0], e[1]], [e[2], e[3]]))) : 2500;
  try { const f = await ask({ op: 'find', p: [r.lng, r.lat], num, street, far }); return f.at && !f.loose ? { lng: f.at[0], lat: f.at[1], name: `${f.num} ${street}`, addr: r.addr } : null; } catch { return null; }
}

/* ---------- on/off ---------- */
const after = document.getElementById('optBuildings')?.closest('label');
if (after) { const l = el('label', 'row'), i = el('input'); i.type = 'checkbox'; i.id = 'optHouses'; i.checked = on; const s = el('span', '', ' ' + t().opt); l.append(i, s); after.after(l);
  document.getElementById('optLang')?.addEventListener('change', () => setTimeout(() => { s.textContent = ' ' + t().opt; }, 0));
  i.addEventListener('change', () => { on = i.checked; try { localStorage.setItem('gpsos.houses', JSON.stringify(on)); } catch {} push(); drawTarget(); tick(); }); }

const css = document.createElement('style'); css.textContent = `
.housePlate{pointer-events:none;display:flex;flex-direction:column;align-items:center;background:#fff;color:#1b1206;border:3px solid #ff8a1f;border-radius:14px;padding:4px 14px 5px;box-shadow:0 8px 22px rgba(0,0,0,.45);line-height:1.1}
.housePlate b{font-size:28px;font-weight:800;letter-spacing:.5px}.housePlate small{font-size:12px;font-weight:600;opacity:.75;max-width:170px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.housePlate:after{content:"";position:absolute;left:50%;top:100%;width:4px;height:34px;margin-left:-2px;background:#ff8a1f;border-radius:2px}
body.neon .housePlate{background:#0b1430;color:#ffe2a8;border-color:#ffb020;box-shadow:0 0 22px rgba(255,176,32,.55)}
body.housePlateOn .pin{visibility:hidden}
#houseHint{position:fixed;z-index:6;left:10px;right:10px;top:calc(var(--hudTop,100px) + 18px + var(--safe-t,0px));background:#fff;color:#1b1206;border-radius:16px;border-left:7px solid #ff8a1f;padding:8px 14px;box-shadow:0 8px 24px rgba(0,0,0,.3)}
#houseHint[hidden]{display:none}
#houseHint .hhMain{display:flex;align-items:center;justify-content:center;gap:12px;font-size:19px;font-weight:700}#houseHint b{font-size:28px;font-weight:800}#houseHint i{font-style:normal;color:#e06a00;font-size:24px}
#houseHint .hhPass{display:flex;justify-content:space-between;align-items:center;font-size:13px;margin-top:4px;padding-top:5px;border-top:1px solid rgba(128,128,128,.3)}#houseHint em{font-style:normal;font-weight:800;font-size:17px;min-width:56px}#houseHint em:last-child{text-align:right}
body.neon #houseHint{background:rgba(11,20,48,.96);color:#ffe2a8;border-left-color:#ffb020}body.neon #houseHint i{color:#ffb020}
body.houseOn #hudThen{display:none}
body.houseOn #hudAlert,body.houseOn #hudThen:not([hidden])~#hudAlert{top:calc(var(--hudTop,100px) + 118px + var(--safe-t,0px))}
@media (min-width:760px){#houseHint{left:16px;right:auto;width:420px;box-sizing:border-box;top:calc(var(--hudTop,100px) + 26px + var(--safe-t,0px))}body.houseOn #hudAlert,body.houseOn #hudThen:not([hidden])~#hudAlert{left:16px;top:calc(var(--hudTop,100px) + 126px + var(--safe-t,0px))}body.houseOn #wxRoadAlert{top:calc(var(--hudTop,100px) + 126px + var(--safe-t,0px))}}`;
document.head.append(css);
window.gpsPerf?.dress();
window.gpsHouses = { refine, arriveText, address, get target() { return tgt; }, tiles: TILES };
// the map style is ready before its first pieces are: isStyleLoaded() still says no then, and on a quick start the houses were
// never added until the map colours changed. Style there = add them now; not there yet = 'style.load' does it.
if (map.style?._loaded) layers();
})();
