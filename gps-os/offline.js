/* GPS OS offline maps.
   Downloads everything one area needs to work with no connection: vector map tiles (to street level),
   labels font, map icons, terrain, and optionally satellite photos. Each area lives in its own browser
   cache ("gpsos-area-<id>") so it is never trimmed and can be deleted on its own. While saving, the
   street-level tiles are read to build a small place index, so search keeps working offline. */
(() => { // a function, not a bare { }: Safari up to iOS 16 loses sight of the constants in there ("Can't find variable: store") and the app stayed on its first screen
const map = window.gpsMap;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const NE = 'https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png';
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const SAT = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg';
const FONTS = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'];
const RANGES = ['0-255', '256-511', '512-767', '7680-7935', '8192-8447'];
const BASE = 'gpsos-offline-base', MAX_TILES = 40000;
const AVG = { vector: 140e3, ne: 18e3, dem: 70e3, sat: 30e3 };
// OpenFreeMap puts a weekly version in tile paths; store tiles under a stable key so saved areas survive updates.
const canon = u => u.replace(/[?&]gpsos-dl=1/, '').replace(/^(https:\/\/tiles\.openfreemap\.org\/planet)\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '$1/_/$2');
const dl = u => u + (u.includes('?') ? '&' : '?') + 'gpsos-dl=1';

// the Windows app runs on app://, which the browser cache refuses as a key
const ORIGIN = /^http/.test(location.origin) ? location.origin : 'https://gpsos.local';

const areas = () => { try { return JSON.parse(localStorage.getItem('gpsos.areas') || '[]'); } catch { return []; } };
const saveAreas = a => localStorage.setItem('gpsos.areas', JSON.stringify(a));

/* ---------- tile maths ---------- */
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
const clampLat = l => Math.max(-85, Math.min(85, l));
function tiles(bb, z0, z1) {
  const out = [];
  for (let z = z0; z <= z1; z++) {
    const n = 2 ** z - 1;
    const x0 = Math.max(0, lon2x(bb[0], z)), x1 = Math.min(n, lon2x(bb[2], z));
    const y0 = Math.max(0, lat2y(clampLat(bb[3]), z)), y1 = Math.min(n, lat2y(clampLat(bb[1]), z));
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  }
  return out;
}
const fill = (t, [z, x, y]) => t.replace('{z}', z).replace('{x}', x).replace('{y}', y);

/* ---------- tiny vector-tile reader (just names and a point) ---------- */
function pbf(buf) {
  let p = 0; const b = buf;
  const varint = () => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c >= 128); return v; };
  return {
    get pos() { return p; }, set pos(v) { p = v; }, end: b.length, varint,
    fields(end, fn) { while (p < end) { const t = varint(), f = t >> 3, w = t & 7, s = p; fn(f, w); if (p === s) skip(w); } },
    bytes() { const l = varint(), s = p; p += l; return [s, p]; },
    str() { const [s, e] = this.bytes(); return new TextDecoder().decode(b.subarray(s, e)); },
    f32() { const v = new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0, true); p += 4; return v; },
    f64() { const v = new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true); p += 8; return v; }
  };
  function skip(w) { if (w === 0) varint(); else if (w === 1) p += 8; else if (w === 2) { const l = varint(); p += l; } else if (w === 5) p += 4; }
}
const WANT = { poi: 1, place: 1, transportation_name: 1, aerodrome_label: 1, water_name: 1, mountain_peak: 1, park: 1 };
function namesFromTile(buf, z, x, y) {
  const r = pbf(new Uint8Array(buf)), out = [];
  r.fields(r.end, (f, w) => {
    if (f !== 3 || w !== 2) return;
    const [ls, le] = r.bytes(), save = le; r.pos = ls;
    let name = '', extent = 4096; const keys = [], vals = [], feats = [];
    r.fields(le, f2 => {
      if (f2 === 1) name = r.str();
      else if (f2 === 3) keys.push(r.str());
      else if (f2 === 5) extent = r.varint();
      else if (f2 === 2) feats.push(r.bytes());
      else if (f2 === 4) {
        const [vs, ve] = r.bytes(); r.pos = vs; let v = null;
        r.fields(ve, f3 => { if (f3 === 1) v = r.str(); else if (f3 === 2) v = r.f32(); else if (f3 === 3) v = r.f64(); else if (f3 >= 4 && f3 <= 7) v = r.varint(); });
        vals.push(v); r.pos = ve;
      }
    });
    if (WANT[name]) for (const [fs, fe] of feats) {
      r.pos = fs; const tags = {}; let gx = null, gy = null;
      r.fields(fe, f4 => {
        if (f4 === 2) { const [s, e] = r.bytes(); r.pos = s; while (r.pos < e) { const k = r.varint(), v = r.varint(); tags[keys[k]] = vals[v]; } }
        else if (f4 === 4) { const [s, e] = r.bytes(); r.pos = s; const cmd = r.varint(); if ((cmd & 7) === 1) { const zz = n => (n >>> 1) ^ -(n & 1); gx = zz(r.varint()); gy = zz(r.varint()); } r.pos = e; }
      });
      const n = tags['name:latin'] || tags.name || tags['name:en'];
      if (!n || gx == null) continue;
      const px = (x + gx / extent) / 2 ** z, py = (y + gy / extent) / 2 ** z;
      out.push({ n, c: tags.subclass || tags.class || name, x: +(px * 360 - 180).toFixed(6), y: +(Math.atan(Math.sinh(Math.PI * (1 - 2 * py))) * 180 / Math.PI).toFixed(6), l: name });
    }
    r.pos = save;
  });
  return out;
}

/* ---------- place index (offline search) ---------- */
const idxCache = {};
async function loadIndex(id) {
  if (idxCache[id]) return idxCache[id];
  try { const r = await caches.match(ORIGIN + '/__offline/index-' + id + '.json'); idxCache[id] = r ? await r.json() : []; } catch { idxCache[id] = []; }
  return idxCache[id];
}
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const dist = (a, b) => { const k = Math.cos(a.lat * Math.PI / 180); return Math.hypot((a.lng - b.x) * k, a.lat - b.y) * 111.32; };
const LABEL = () => ({ transportation_name: gpsL('Street', 'Rue'), place: gpsL('Place', 'Lieu'), water_name: gpsL('Water', 'Plan d’eau'), aerodrome_label: gpsL('Airport', 'Aéroport'), mountain_peak: gpsL('Peak', 'Sommet'), park: gpsL('Park', 'Parc') });
async function search(q, c) {
  const [at, plain] = await Promise.all([address(q, c).catch(() => []), byName(q, c)]);
  return [...at, ...plain.filter(r => !at.some(a => a.name === r.name))].slice(0, 9);
}
/* "872 rue Philippe-Paradis, Québec" with no connection: the saved map knows streets by name and house numbers as bare
   points, so find the street first, then its number beside it. A number the map does not have is placed between its
   neighbours on the same side of the street, and says so. */
const ABBR = { av: 'avenue', ave: 'avenue', boul: 'boulevard', blvd: 'boulevard', bd: 'boulevard', bl: 'boulevard', ch: 'chemin', rte: 'route', rd: 'road', dr: 'drive', ln: 'lane', hwy: 'highway', ste: 'sainte' };
const flat = s => fold(String(s)).replace(/[-\u2019'.,\s]+/g, ' ').trim();
const metres = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180) * 111320; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110540); };
function toLine(p, L) { // [metres, metres along the line]
  const k = Math.cos(p[1] * Math.PI / 180) * 111320; let best = [1e9, 0], run = 0;
  for (let i = 1; i < L.length; i++) {
    const ax = (L[i - 1][0] - p[0]) * k, ay = (L[i - 1][1] - p[1]) * 110540, dx = (L[i][0] - L[i - 1][0]) * k, dy = (L[i][1] - L[i - 1][1]) * 110540, len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0, d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best[0]) best = [d, run + t * len]; run += len;
  }
  return best;
}
const streetTiles = new Map();
async function streetTile(x, y, web) { // { roads: [[name, line]], nums: [[lng, lat, number]] } of one saved street tile
  const k = x + '/' + y; if (streetTiles.has(k)) return streetTiles.get(k);
  let b = await self.GPSPK?.tile(14, x, y);
  if (!b) { const r = await caches.match(`https://tiles.openfreemap.org/planet/_/14/${x}/${y}.pbf`); if (r) b = new Uint8Array(await r.arrayBuffer()); }
  if (!b && web) { const u = map.getSource('openmaptiles')?.tiles?.[0]; if (u) try { b = await window.gpsWorld.load(u.replace('gpsos://', 'https://').replace('{z}', 14).replace('{x}', x).replace('{y}', y)); } catch {} }
  const out = { roads: [], nums: [] }; if (!b?.length) return out;
  const r = pbf(b);
  const pt = (gx, gy, ext) => [(x + gx / ext) / 16384 * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + gy / ext) / 16384))) * 180 / Math.PI];
  r.fields(r.end, (f, w) => {
    if (f !== 3 || w !== 2) return;
    const [ls, le] = r.bytes(); r.pos = ls; let name = '', ext = 4096; const keys = [], vals = [], feats = [];
    r.fields(le, f2 => {
      if (f2 === 1) name = r.str(); else if (f2 === 3) keys.push(r.str()); else if (f2 === 5) ext = r.varint(); else if (f2 === 2) feats.push(r.bytes());
      else if (f2 === 4) { const [vs, ve] = r.bytes(); r.pos = vs; let v = null; r.fields(ve, f3 => { if (f3 === 1) v = r.str(); else if (f3 >= 4 && f3 <= 6) v = r.varint(); }); vals.push(v); r.pos = ve; }
    });
    if (name === 'housenumber' || name === 'transportation_name') for (const [fs, fe] of feats) {
      r.pos = fs; const tags = {}, lines = [];
      r.fields(fe, f4 => {
        if (f4 === 2) { const [s, e] = r.bytes(); r.pos = s; while (r.pos < e) { const kk = r.varint(), v = r.varint(); tags[keys[kk]] = vals[v]; } }
        else if (f4 === 4) { const [s, e] = r.bytes(); r.pos = s; let gx = 0, gy = 0; const zz = n => (n >>> 1) ^ -(n & 1);
          while (r.pos < e) { const cmd = r.varint(), id = cmd & 7; if (id === 7) continue; for (let i = 0; i < cmd >> 3; i++) { gx += zz(r.varint()); gy += zz(r.varint()); if (id === 1) lines.push([]); lines[lines.length - 1].push(pt(gx, gy, ext)); } } }
      });
      if (name === 'housenumber') { if (tags.housenumber && lines[0]) out.nums.push([...lines[0][0], String(tags.housenumber).replace(/^(\d+)\.0(?= |$)/, '$1')]); }
      else { const n = tags['name:latin'] || tags.name; if (n) for (const L of lines) if (L.length > 1) out.roads.push([flat(n), L, n, tags.class]); }
    }
    r.pos = le;
  });
  streetTiles.set(k, out); if (streetTiles.size > 40) streetTiles.delete(streetTiles.keys().next().value);
  return out;
}
async function street(p) { // the name of the street closest to a place, within 120 m; '' when the map has none
  const g = await streetTile(lon2x(p[0], 14), lat2y(p[1], 14), true); let d = 120, name = '';
  for (const [, L, n, c] of g.roads) { if (/motorway|path|track|rail|transit|ferry|aerial/.test(c)) continue; const q = toLine(p, L)[0]; if (q < d) { d = q; name = n; } } return name;
}
async function address(q, c) {
  const m = String(q).trim().match(/^(\d{1,6}(?: ?[a-df-z](?= ))?)[ ,]+(\S.*)$/i); if (!m) return [];
  const num = m[1].replace(/\s/g, '').toUpperCase(), n0 = parseInt(num, 10);
  // the street, without the city typed after it: "rue philippe paradis québec" → drop words from the end until one fits
  const w = flat(m[2].split(',')[0]).split(' ').map(x => ABBR[x] || x); let streets = [];
  for (let k = w.length; k >= Math.max(1, w.length - 3) && !streets.length; k--) {
    if (k < w.length && k === 1 && w[0].length < 5) break; // never fall back to just "rue"
    streets = (await byName(w.slice(0, k).join(' '), c)).filter(r => r.street);
  }
  const out = [];
  for (const s of streets.slice(0, 3)) {
    const me = flat(s.name), tx = lon2x(s.lng, 14), ty = lat2y(s.lat, 14), T = [];
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) T.push([tx + dx, ty + dy]);
    const got = await Promise.all(T.map(([x, y]) => streetTile(x, y))), own = [], other = [], nums = [];
    for (const g of got) { for (const [n, L] of g.roads) (n === me ? own : other).push(L); nums.push(...g.nums); }
    if (!own.length) { out.push(s); continue; }
    const mine = []; // the numbers that stand on this street, and not closer to another one
    for (const p of nums) {
      let d = 1e9; for (const L of own) d = Math.min(d, toLine(p, L)[0]);
      if (d > 90 || other.some(L => Math.abs(L[0][1] - p[1]) < .02 && toLine(p, L)[0] < d - 4)) continue;
      mine.push([...p, d]);
    }
    const base = { offline: true, extent: null }, exact = mine.filter(p => p[2].replace(/\s/g, '').toUpperCase() === num).sort((a, b) => a[3] - b[3])[0];
    if (exact) { out.push({ ...base, name: `${exact[2]} ${s.name}`, addr: s.addr, lng: exact[0], lat: exact[1] }); continue; }
    const side = mine.map(p => [parseInt(p[2], 10), p]).filter(e => e[0] % 2 === n0 % 2).sort((a, b) => a[0] - b[0]);
    const lo = side.filter(e => e[0] <= n0).pop(), hi = side.find(e => e[0] > n0), near = !lo ? hi : !hi ? lo : n0 - lo[0] <= hi[0] - n0 ? lo : hi;
    if (lo && hi && metres(lo[1], hi[1]) < 500) {
      const t = (n0 - lo[0]) / (hi[0] - lo[0]);
      out.push({ ...base, name: `${num} ${s.name}`, addr: `${gpsL(`Estimated, between ${lo[1][2]} and ${hi[1][2]}`, `Estimé, entre le ${lo[1][2]} et le ${hi[1][2]}`)} · ${s.addr}`, lng: lo[1][0] + (hi[1][0] - lo[1][0]) * t, lat: lo[1][1] + (hi[1][1] - lo[1][1]) * t });
    } else if (near && Math.abs(near[0] - n0) <= 40) out.push({ ...base, name: `${num} ${s.name}`, addr: `${gpsL('Estimated, near number', 'Estimé, près du numéro')} ${near[1][2]} · ${s.addr}`, lng: near[1][0], lat: near[1][1] });
    else out.push({ ...s, addr: `${gpsL(`Number ${num} is not on the saved map: this is the street`, `Le numéro ${num} n’est pas sur la carte enregistrée : voici la rue`)} · ${s.addr}` });
  }
  return out;
}
async function byName(q, c) {
  const words = fold(q).split(/[\s,-]+/).filter(Boolean), hits = [];
  for (const a of areas()) for (const f of await loadIndex(a.id)) {
    const n = fold(f.n); if (!words.every(w => n.includes(w))) continue;
    const d = dist(c, f), starts = n.startsWith(words[0]) ? 0 : 1;
    hits.push({ f, a, score: starts * 50 + d + (f.l === 'place' ? -5 : 0) });
  }
  hits.sort((p, q2) => p.score - q2.score);
  const seen = new Set(), out = [];
  for (const { f, a } of hits) {
    const k = f.n + '|' + (f.l === 'poi' ? f.c : f.l); if (seen.has(k)) continue; seen.add(k);
    out.push({ name: f.n, addr: `${LABEL()[f.l] || (f.c ? gpsKind(f.c) : gpsL('Place', 'Lieu'))} · ${gpsL('saved offline', 'carte enregistrée')} (${a.name})`, lng: f.x, lat: f.y, offline: true, street: f.l === 'transportation_name' });
    if (out.length >= 7) break;
  }
  // the built-in world map, saved countries and the streets around you
  for (const r of await window.gpsWorld?.search?.(q, c) || []) if (out.length < 9 && !out.some(o => o.name === r.name && Math.abs(o.lat - r.lat) < .02 && Math.abs(o.lng - r.lng) < .02)) out.push(r);
  return out;
}
async function nearest(ll) {
  let best = null, bd = 0.15;
  for (const a of areas()) for (const f of await loadIndex(a.id)) { const d = dist(ll, f); if (d < bd) { bd = d; best = f; } }
  return best || await window.gpsWorld?.nearest?.(ll) || null;
}

/* ---------- planning and downloading ---------- */
let job = null, refreshing = null;
async function vectorTemplate() {
  try { const j = await (await fetch(TILEJSON)).json(); if (j.tiles?.[0]) return j.tiles[0]; } catch {}
  const r = await caches.match(TILEJSON); if (r) return (await r.json()).tiles[0];
  throw new Error(gpsL('Needs a connection to start', 'Il faut une connexion pour commencer'));
}
function plan() {
  const b = map.getBounds();
  const bb = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  const sat = $('optOffSat').checked, terrain = $('optOffDem').checked;
  const groups = [
    { kind: 'vector', list: tiles(bb, 0, 14) },
    { kind: 'ne', list: tiles(bb, 0, 6) },
    terrain && { kind: 'dem', list: tiles(bb, 0, 12) },
    sat && { kind: 'sat', list: tiles(bb, 0, 15) }
  ].filter(Boolean);
  const count = groups.reduce((s, g) => s + g.list.length, 0);
  const bytes = groups.reduce((s, g) => s + g.list.length * AVG[g.kind], 0);
  return { bb, groups, count, bytes, sat, terrain };
}
const mb = n => n >= 1e9 ? gpsDec((n / 1e9).toFixed(1)) + gpsL(' GB', ' Go') : Math.max(1, Math.round(n / 1e6)) + gpsL(' MB', ' Mo');
const nf = n => n.toLocaleString(gpsL(undefined, 'fr-CA'));

async function placeName(c, index = []) {
  try {
    const j = await (await fetch(`https://photon.komoot.io/reverse?lon=${c.lng}&lat=${c.lat}&limit=1`)).json();
    const p = j.features?.[0]?.properties;
    const n = p && (p.city || p.town || p.village || p.district || p.county || p.state);
    if (n) return n;
  } catch {}
  // no connection to the name service: use the closest neighbourhood or town found in the saved tiles
  const rank = { city: 0, town: 1, village: 2, suburb: 3, quarter: 4, neighbourhood: 5 };
  const best = index.filter(f => f.l === 'place' && f.c in rank).sort((a, b) => rank[a.c] - rank[b.c] || dist(c, a) - dist(c, b))[0];
  return best ? best.n : `${gpsL('Area near', 'Secteur près de')} ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}`;
}

async function start(p) {
  const id = Date.now().toString(36), cacheName = 'gpsos-area-' + id;
  const ctl = new AbortController(); job = { ctl, id };
  show('progress');
  $('offTxt').textContent = gpsL('Preparing…', 'Préparation…');
  try { await navigator.storage?.persist?.(); } catch {}
  let vt;
  try { vt = await vectorTemplate(); } catch (e) { done(gpsErr(e.message)); return; }
  // shared pieces every area needs: style, tile index, fonts, icons
  const base = await caches.open(BASE);
  const sprite = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm';
  const baseUrls = [STYLE, TILEJSON, ...['', '@2x'].flatMap(s => [`${sprite}${s}.json`, `${sprite}${s}.png`]),
    ...FONTS.flatMap(f => RANGES.map(r => `https://tiles.openfreemap.org/fonts/${encodeURIComponent(f)}/${r}.pbf`))];
  await Promise.all(baseUrls.map(async u => { try { const r = await fetch(dl(u), { signal: ctl.signal }); if (r.ok) await base.put(canon(u), r); } catch {} }));
  try {
    const st = await (await caches.match(STYLE)).json();
    if (st.sprite && st.sprite !== sprite) for (const s of ['', '@2x']) for (const ext of ['json', 'png']) { const u = `${st.sprite}${s}.${ext}`; const r = await fetch(dl(u)); if (r.ok) await base.put(u, r); }
  } catch {}

  const cache = await caches.open(cacheName);
  const T = { vector: vt, ne: NE, dem: DEM, sat: SAT };
  const queue = p.groups.flatMap(g => g.list.map(t => [g.kind, t]));
  const total = queue.length, index = [], seen = new Set();
  let n = 0, fail = 0, bytes = 0;
  const worker = async () => {
    while (queue.length && !ctl.signal.aborted) {
      const [kind, t] = queue.shift(), url = fill(T[kind], t);
      try {
        let r;
        for (let a = 0; a < 3; a++) { r = await fetch(dl(url), { signal: ctl.signal }); if (r.ok || r.status === 404 || r.status === 204) break; await new Promise(s => setTimeout(s, 600 * (a + 1))); }
        if (r.ok) {
          const buf = await r.arrayBuffer(); bytes += buf.byteLength;
          await cache.put(canon(url), new Response(buf, { headers: { 'Content-Type': r.headers.get('Content-Type') || '', 'x-gpsos-area': id, 'x-gpsos-saved': String(Date.now()) } }));
          if (kind === 'vector' && t[0] === 14 && buf.byteLength) {
            try {
              for (const f of namesFromTile(buf, ...t)) { const k = f.n + '|' + f.c + '|' + f.x.toFixed(3) + '|' + f.y.toFixed(3); if (!seen.has(k)) { seen.add(k); index.push(f); } }
            } catch {}
          }
        } else if (r.status !== 404 && r.status !== 204) fail++;
      } catch (e) { if (e.name !== 'AbortError') fail++; }
      n++;
      if (n % 8 === 0 || n === total) { $('offBar').value = n / total; $('offTxt').textContent = `${nf(n)} ${gpsL('of', 'sur')} ${nf(total)} ${gpsL('pieces', 'morceaux')} · ${mb(bytes)}`; }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  if (ctl.signal.aborted) { await caches.delete(cacheName); done(gpsL('Download cancelled.', 'Téléchargement annulé.')); return; }
  await cache.put(ORIGIN + '/__offline/index-' + id + '.json', new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
  idxCache[id] = index;
  const c = map.getCenter();
  const a = { id, name: await placeName({ lng: (p.bb[0] + p.bb[2]) / 2, lat: (p.bb[1] + p.bb[3]) / 2 }, index), bb: p.bb, count: total - fail, bytes, places: index.length, sat: p.sat, terrain: p.terrain, date: new Date().toISOString().slice(0, 10), view: { center: [c.lng, c.lat], zoom: map.getZoom() } };
  const list = areas(); list.unshift(a); saveAreas(list);
  done(fail ? gpsL(`Saved ${a.name}, but ${nf(fail)} pieces failed. Download it again on a better connection to fill the gaps.`, `${a.name} est enregistré, mais il manque ${nf(fail)} morceaux. Téléchargez-le de nouveau avec une meilleure connexion.`) : gpsL(`Saved ${a.name}: ${mb(bytes)}, ${nf(index.length)} places searchable offline.`, `${a.name} est enregistré : ${mb(bytes)}, ${nf(index.length)} lieux à chercher hors ligne.`));
}
function done(msg) { job = null; show('idle'); $('saveStatus').textContent = msg; render(); }
function show(state) {
  $('offProg').hidden = state !== 'progress'; $('offPlan').hidden = state !== 'plan';
  $('btnSaveArea').hidden = state !== 'idle';
  if (state === 'progress') $('offBar').value = 0;
}

/* ---------- list of saved areas ---------- */
async function render() {
  const list = areas();
  $('btnUpdateMaps').hidden = !list.length; $('btnUpdateMaps').textContent = list.length > 1 ? gpsL(`Update all ${list.length} saved maps`, `Mettre à jour les ${list.length} cartes`) : gpsL('Update saved map', 'Mettre à jour la carte');
  $('offList').innerHTML = list.map(a => `<li data-id="${esc(a.id)}"><div><b>${esc(a.name)}</b><small>${mb(a.bytes)} · ${nf(a.places || 0)} ${gpsL('places', 'lieux')} · ${a.sat ? gpsL('with satellite', 'avec satellite') + ' · ' : ''}${refreshing === a.id ? gpsL('updating…', 'mise à jour…') : gpsL('updated ', 'à jour le ') + esc(a.updated || a.date)}</small></div><button class="ghost" data-act="upd" aria-label="${gpsL('Update', 'Mettre à jour')} ${esc(a.name)}">${gpsL('Update', 'Actualiser')}</button><button class="ghost" data-act="go">${gpsL('Show', 'Voir')}</button><button class="ghost" data-act="del" aria-label="${gpsL('Delete', 'Supprimer')} ${esc(a.name)}">${gpsL('Delete', 'Supprimer')}</button></li>`).join('');
  try {
    const e = await navigator.storage?.estimate?.();
    const persisted = await navigator.storage?.persisted?.();
    if (e) $('offStore').textContent = gpsL(`${list.length ? list.length + ' saved area' + (list.length > 1 ? 's' : '') + ' · ' : ''}${mb(e.usage)} used of ${mb(e.quota)} free on this device${persisted ? ' · kept safe' : ''}`, `${list.length ? list.length + (list.length > 1 ? ' secteurs enregistrés' : ' secteur enregistré') + ' · ' : ''}${mb(e.usage)} utilisés sur ${mb(e.quota)} libres sur cet appareil${persisted ? ' · protégé' : ''}`);
  } catch {}
  drawOutlines();
}
$('offList').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.closest('li').dataset.id, a = areas().find(x => x.id === id); if (!a) return;
  if (b.dataset.act === 'upd') { refreshArea(a, true); return; }
  if (b.dataset.act === 'go') map.fitBounds([[a.bb[0], a.bb[1]], [a.bb[2], a.bb[3]]], { padding: 40, duration: 1400 });
  if (b.dataset.act === 'del') {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = gpsL('Sure?', 'Vraiment ?'); setTimeout(() => { b.dataset.sure = ''; b.textContent = gpsL('Delete', 'Supprimer'); }, 3000); return; }
    await caches.delete('gpsos-area-' + id); delete idxCache[id];
    saveAreas(areas().filter(x => x.id !== id)); $('saveStatus').textContent = gpsL(`Deleted ${a.name}.`, `${a.name} est supprimé.`); render();
  }
});

/* saved areas drawn as a soft outline on the map */
function drawOutlines() {
  const fc = { type: 'FeatureCollection', features: areas().map(a => ({ type: 'Feature', properties: { name: a.name }, geometry: { type: 'Polygon', coordinates: [[[a.bb[0], a.bb[1]], [a.bb[2], a.bb[1]], [a.bb[2], a.bb[3]], [a.bb[0], a.bb[3]], [a.bb[0], a.bb[1]]]] } })) };
  if (!map.isStyleLoaded()) return;
  const s = map.getSource('offline-areas');
  if (s) s.setData(fc);
  else {
    map.addSource('offline-areas', { type: 'geojson', data: fc });
    map.addLayer({ id: 'offline-areas', type: 'line', source: 'offline-areas', maxzoom: 13, paint: { 'line-color': '#18c29c', 'line-width': 2, 'line-dasharray': [2, 2], 'line-opacity': 0.8 } });
  }
}
map.on('style.load', () => setTimeout(drawOutlines, 300));
map.on('idle', () => { if (!map.getSource('offline-areas') && areas().length) drawOutlines(); });

/* ---------- buttons ---------- */
let pending = null;
$('btnSaveArea').addEventListener('click', () => {
  if (!('caches' in window) || location.protocol === 'file:') { $('saveStatus').textContent = gpsL('Offline maps need the app opened from its web link (https), not by double-clicking the file.', 'Les cartes hors ligne demandent d’ouvrir l’appli par son lien web (https), pas en double-cliquant sur le fichier.'); return; }
  pending = plan();
  if (pending.count > MAX_TILES) { $('saveStatus').textContent = gpsL(`This view needs ${nf(pending.count)} pieces (about ${mb(pending.bytes)}). Zoom in a little, or turn off satellite, and try again.`, `Cette vue demande ${nf(pending.count)} morceaux (environ ${mb(pending.bytes)}). Rapprochez-vous un peu, ou retirez le satellite, puis réessayez.`); return; }
  $('offPlanTxt').textContent = gpsL(`This view: about ${mb(pending.bytes)} (${nf(pending.count)} pieces), with streets, labels and places${pending.terrain ? ', terrain' : ''}${pending.sat ? ' and satellite photos' : ''}.`, `Cette vue : environ ${mb(pending.bytes)} (${nf(pending.count)} morceaux), avec les rues, les noms et les lieux${pending.terrain ? ', le relief' : ''}${pending.sat ? ' et les photos satellite' : ''}.`);
  $('saveStatus').textContent = ''; show('plan');
});
for (const id of ['optOffSat', 'optOffDem']) $(id).addEventListener('change', () => { if (!$('offPlan').hidden) $('btnSaveArea').click(); });
$('offGo').addEventListener('click', () => pending && start(pending));
$('offBack').addEventListener('click', () => show('idle'));
$('offCancel').addEventListener('click', () => job?.ctl.abort());

/* ---------- offline badge ---------- */
// shown for 5 s when the signal goes, at most once an hour (it comes and goes on the road), then only a small green dot on the Layers button (it covered the Work/School chips)
function net() {
  const off = !navigator.onLine; document.body.classList.toggle('offline', off);
  if (!off) { $('netBadge').hidden = true; return; }
  if (Date.now() - (net.said || 0) < 3600e3) return; net.said = Date.now();
  $('netBadge').hidden = false; clearTimeout(net.t); net.t = setTimeout(() => ($('netBadge').hidden = true), 5000);
}
addEventListener('online', net); addEventListener('offline', net); net();

show('idle'); render();
/* ---------- online keeps offline up to date ----------
   OpenFreeMap publishes fresh OpenStreetMap data every week. When the device is online, each saved area
   older than 7 days is quietly downloaded again (street map + place index; terrain never changes,
   satellite photos are yearly). The service worker also refreshes any saved tile you look at online. */
const today = () => new Date().toISOString().slice(0, 10);
async function refreshArea(a, manual) {
  if (refreshing || job || !navigator.onLine) { if (manual) $('saveStatus').textContent = navigator.onLine ? gpsL('Another update is running.', 'Une autre mise à jour est en cours.') : gpsL('Needs a connection to update.', 'Il faut une connexion pour mettre à jour.'); return; }
  refreshing = a.id; render();
  let ok = 0, fail = 0;
  try {
    const vt = await vectorTemplate(), cache = await caches.open('gpsos-area-' + a.id);
    const queue = tiles(a.bb, 0, 14), total = queue.length, index = [], seen = new Set();
    const worker = async () => {
      while (queue.length && navigator.onLine && !job) {
        const t = queue.shift(), url = fill(vt, t);
        try {
          const r = await fetch(dl(url));
          if (!r.ok) { if (r.status !== 404 && r.status !== 204) fail++; continue; }
          const buf = await r.arrayBuffer();
          await cache.put(canon(url), new Response(buf, { headers: { 'Content-Type': r.headers.get('Content-Type') || '', 'x-gpsos-area': a.id, 'x-gpsos-saved': String(Date.now()) } }));
          if (t[0] === 14 && buf.byteLength) try { for (const f of namesFromTile(buf, ...t)) { const k = f.n + '|' + f.c + '|' + f.x.toFixed(3) + '|' + f.y.toFixed(3); if (!seen.has(k)) { seen.add(k); index.push(f); } } } catch {}
          ok++; if (manual && ok % 10 === 0) $('saveStatus').textContent = gpsL(`Updating ${a.name}: ${nf(ok)} of ${nf(total)} pieces…`, `Mise à jour de ${a.name} : ${nf(ok)} morceaux sur ${nf(total)}…`);
        } catch { fail++; }
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));
    if (!queue.length && fail === 0) {
      await cache.put(ORIGIN + '/__offline/index-' + a.id + '.json', new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
      idxCache[a.id] = index;
      saveAreas(areas().map(x => x.id === a.id ? { ...x, updated: today(), places: index.length } : x));
      if (manual) $('saveStatus').textContent = gpsL(`${a.name} is up to date with today's map.`, `${a.name} est à jour avec la carte d’aujourd’hui.`);
    } else if (manual) $('saveStatus').textContent = gpsL(`Update of ${a.name} paused; it will finish next time you're online.`, `Mise à jour de ${a.name} en pause ; elle finira quand vous serez en ligne.`);
  } catch (e) { if (manual) $('saveStatus').textContent = gpsL('Update failed: ', 'La mise à jour a échoué : ') + gpsErr(e.message); }
  refreshing = null; render();
}
async function updateAll() {
  const list = areas(); if (!list.length) return;
  if (!navigator.onLine) { $('saveStatus').textContent = gpsL('Needs a connection to update.', 'Il faut une connexion pour mettre à jour.'); return; }
  $('btnUpdateMaps').disabled = true;
  for (const [i, a] of list.entries()) { $('saveStatus').textContent = gpsL(`Updating ${i + 1} of ${list.length}: ${a.name}…`, `Mise à jour ${i + 1} sur ${list.length} : ${a.name}…`); await refreshArea(a, true); }
  $('btnUpdateMaps').disabled = false;
  $('saveStatus').textContent = list.length > 1 ? gpsL(`All ${list.length} saved maps are up to date with today's map.`, `Vos ${list.length} cartes sont à jour avec la carte d’aujourd’hui.`) : gpsL(`${list[0].name} is up to date with today's map.`, `${list[0].name} est à jour avec la carte d’aujourd’hui.`);
}
$('btnUpdateMaps').addEventListener('click', updateAll);
async function autoRefresh() {
  if (!navigator.onLine || navigator.connection?.saveData) return;
  const old = areas().filter(a => (Date.now() - Date.parse(a.updated || a.date)) / 864e5 >= 7);
  for (const a of old) { if (!navigator.onLine) break; await refreshArea(a, false); }
}
addEventListener('online', () => setTimeout(autoRefresh, 15000));
setTimeout(autoRefresh, 30000);
/* ---------- offline directions (router-worker.js) ---------- */
let worker = null, seq = 0; const waiting = {};
// opt.quick: a new way while driving (no second look farther out); opt.back: roads the driver has just refused (app.js)
async function route(from, to, mode, hdg, opt = {}) {
  const rig = mode === 'car' && window.gpsTruck?.rig() || null, law = rig && await gpsTruck.bytes().catch(() => null); // a truck or a bus: its size, and the rules of the roads (once)
  const line = window.gpsWorld?.tripLine?.(from, to) || null; // the way a long trip was planned, to know which part of the map to read
  if (!worker) {
    // built from text: the Android app's web view does not serve files to workers
    const src = await Promise.all(['packs.js', 'trucklaw.js', 'router-worker.js'].map(async f => (await fetch(f)).text()));
    worker ||= new Worker(URL.createObjectURL(new Blob([src.join('\n')], { type: 'text/javascript' })));
    worker.onmessage = ({ data }) => { const w = waiting[data.id]; delete waiting[data.id]; if (w) data.ok ? w.res(data.result) : w.rej(new Error(data.error)); };
    worker.onerror = e => { for (const k in waiting) { waiting[k].rej(new Error(gpsL('Offline router failed: ', 'La planification hors ligne a échoué : ') + (e.message || 'error'))); delete waiting[k]; } worker = null; };
  }
  return new Promise((res, rej) => { const id = ++seq; waiting[id] = { res, rej }; worker.postMessage({ id, from, to, mode, hdg: hdg ?? null, line, avoid: window.gpsPlaces?.avoids?.() || null, quick: !!opt.quick, back: opt.back || null, rig, rules: law && worker.law !== law ? law : null }); if (law) worker.law = law; });
}

// new streets were saved: the router reads them on the next trip
function resetRouter() { if (worker && !Object.keys(waiting).length) { worker.terminate(); worker = null; } }
window.gpsOffline = { resetRouter, search, street, nearest, areas, render, canon, route, refreshArea, autoRefresh };
window.gpsWorld?.start?.();
})();
