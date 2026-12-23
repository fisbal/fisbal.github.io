/* GPS OS houses worker: reads real house outlines and civic numbers from Overture Maps' free map archives
   (PMTiles, one small range request per piece) and keeps only what drivers need, saved on the device for offline.
   Buildings: OpenStreetMap + Microsoft footprints (ODbL). Addresses: official open data (Québec CC BY 4.0,
   Statistics Canada, US cities and counties...) collected by OpenAddresses. Nothing here is guessed or invented. */
const HB = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com/', HZ = 14, HCACHE = 'gpsos-houses', DAY = 864e5;
const hkey = (x, y) => `https://gpsos.local/houses/v1/${x}/${y}`;

/* ---------- newest release (published monthly, kept about 60 days) ---------- */
let relP = null;
function release() {
  return relP ||= (async () => {
    const r = await fetch(HB + '?list-type=2&prefix=tiles/&delimiter=/'); if (!r.ok) throw new Error('list ' + r.status);
    const all = [...(await r.text()).matchAll(/<Prefix>tiles\/([\d.-]+)\/<\/Prefix>/g)].map(m => m[1]).sort();
    if (!all.length) throw new Error('no release'); return all[all.length - 1];
  })().catch(e => { relP = null; throw e; });
}

/* ---------- PMTiles v3 ---------- */
async function range(url, off, len) {
  const r = await fetch(url, { headers: { Range: `bytes=${off}-${off + len - 1}` } });
  if (r.status !== 206) { try { r.body?.cancel(); } catch {} throw new Error('range ' + r.status); }
  return new Uint8Array(await r.arrayBuffer());
}
async function unzip(b, c) { // 1 none, 2 gzip
  if (c !== 2) return b;
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
function directory(b) {
  let p = 0; const v = () => { let n = 0, m = 1, c; do { c = b[p++]; n += (c & 127) * m; m *= 128; } while (c >= 128); return n; };
  const n = v(), e = []; let id = 0;
  for (let i = 0; i < n; i++) { id += v(); e.push({ id, run: 0, len: 0, off: 0 }); }
  for (const x of e) x.run = v();
  for (const x of e) x.len = v();
  for (let i = 0; i < n; i++) { const o = v(); e[i].off = o === 0 && i ? e[i - 1].off + e[i - 1].len : o - 1; }
  return e;
}
function tileId(z, x, y) { // place on the Hilbert curve
  let acc = (4 ** z - 1) / 3, d = 0;
  for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
    const rx = (x & s) ? 1 : 0, ry = (y & s) ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (!ry) { if (rx) { x = s - 1 - (x & (s - 1)); y = s - 1 - (y & (s - 1)); } const t = x; x = y; y = t; }
  }
  return acc + d;
}
const arch = {};
function openArchive(url) {
  return arch[url] ||= (async () => {
    const b = await range(url, 0, 16384), v = new DataView(b.buffer), u = o => Number(v.getBigUint64(o, true));
    if (b[0] !== 0x50 || b[7] !== 3) throw new Error('not a PMTiles archive');
    const h = { url, leaf: u(40), data: u(56), ic: b[97], tc: b[98], leaves: new Map() };
    h.root = directory(await unzip(b.slice(u(8), u(8) + u(16)), h.ic));
    return h;
  })().catch(e => { delete arch[url]; throw e; });
}
function findEntry(dir, id) {
  let a = 0, z = dir.length - 1, k = -1;
  while (a <= z) { const m = (a + z) >> 1; if (dir[m].id <= id) { k = m; a = m + 1; } else z = m - 1; }
  if (k < 0) return null; const e = dir[k];
  return e.run === 0 || id - e.id < e.run ? e : null;
}
async function rawTile(theme, x, y) {
  const h = await openArchive(`${HB}tiles/${await release()}/${theme}.pmtiles`), id = tileId(HZ, x, y);
  let dir = h.root;
  for (let i = 0; i < 4; i++) {
    const e = findEntry(dir, id); if (!e) return null;
    if (e.run > 0) return unzip(await range(h.url, h.data + e.off, e.len), h.tc);
    let l = h.leaves.get(e.off);
    if (!l) { l = directory(await unzip(await range(h.url, h.leaf + e.off, e.len), h.ic)); if (h.leaves.size > 12) h.leaves.clear(); h.leaves.set(e.off, l); }
    dir = l;
  }
  return null;
}

/* ---------- vector tile layer reader ---------- */
function layerFeatures(b, want, each) {
  let p = 0; const td = new TextDecoder(), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const v = () => { let n = 0, m = 1, c; do { c = b[p++]; n += (c & 127) * m; m *= 128; } while (c >= 128); return n; };
  const zz = n => (n >>> 1) ^ -(n & 1), skip = w => { if (w === 0) v(); else if (w === 1) p += 8; else if (w === 2) { const l = v(); p += l; } else if (w === 5) p += 4; };
  const str = () => { const l = v(); p += l; return td.decode(b.subarray(p - l, p)); };
  while (p < b.length) {
    const t = v(); if (t !== 26) { skip(t & 7); continue; }
    const end = v() + p, keys = [], vals = [], feats = []; let name = '', extent = 4096;
    while (p < end) {
      const t = v(), f = t >> 3;
      if (f === 1) name = str(); else if (f === 3) keys.push(str()); else if (f === 5) extent = v();
      else if (f === 2) { const l = v(); feats.push([p, p + l]); p += l; }
      else if (f === 4) { const e = v() + p; let q = null; while (p < e) { const t = v(), f = t >> 3; if (f === 1) q = str(); else if (f === 2) { q = dv.getFloat32(p, true); p += 4; } else if (f === 3) { q = dv.getFloat64(p, true); p += 8; } else if (f === 6) q = zz(v()); else if (f === 7) q = !!v(); else if (f === 4 || f === 5) q = v(); else skip(t & 7); } vals.push(q); }
      else skip(t & 7);
    }
    if (name === want) for (const [s, e] of feats) {
      p = s; const tags = {}, parts = []; let x = 0, y = 0, cur = null;
      while (p < e) {
        const t = v(), f = t >> 3;
        if (f === 2) { const z = v() + p; while (p < z) { const k = keys[v()]; tags[k] = vals[v()]; } }
        else if (f === 4) { const z = v() + p; while (p < z) { const c = v(), id = c & 7, n = c >> 3; if (id === 1 || id === 2) for (let i = 0; i < n; i++) { x += zz(v()); y += zz(v()); if (id === 1) parts.push(cur = []); cur.push([x / extent, y / extent]); } } }
        else skip(t & 7);
      }
      each(tags, parts);
    }
    p = end;
  }
}

/* ---------- one map piece, trimmed ---------- */
const area2 = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return s; };
async function build(x, y) {
  const n = 2 ** HZ, r6 = v => Math.round(v * 1e6) / 1e6;
  const ll = q => [r6((x + q[0]) / n * 360 - 180), r6(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + q[1]) / n))) * 180 / Math.PI)];
  const inside = q => q[0] >= 0 && q[0] < 1 && q[1] >= 0 && q[1] < 1;
  const [A, B] = await Promise.all([rawTile('addresses', x, y), rawTile('buildings', x, y)]);
  const out = { t: Date.now(), s: [], a: [], b: [] }, si = new Map(), seen = new Set();
  if (A) layerFeatures(A, 'address', (t, g) => {
    const q = g[0]?.[0], num = String(t.number ?? '').trim(), st = String(t.street ?? '').trim();
    if (!q || !inside(q) || !num || num.length > 9 || !/\d/.test(num)) return;
    const k = num + '|' + st; if (seen.has(k)) return; seen.add(k); // apartments share one civic number
    let i = si.get(st); if (i == null) { i = out.s.length; si.set(st, i); out.s.push(st); }
    out.a.push([...ll(q), num, i]);
  });
  if (B) layerFeatures(B, 'building', (t, g) => {
    if (t.is_underground === true) return;
    const osm = /openstreetmap/i.test(t['@geometry_source'] || t.sources || '') ? 1 : 0;
    for (const ring of g) {
      if (ring.length < 3 || area2(ring) <= 0) continue; // outer rings only
      let cx = 0, cy = 0; for (const q of ring) { cx += q[0]; cy += q[1]; }
      if (!inside([cx / ring.length, cy / ring.length])) continue; // it belongs to the next piece
      out.b.push([osm, t.height > 0 ? Math.round(t.height * 10) / 10 : 0, ring.map(ll)]);
    }
  });
  return out;
}
const memo = new Map(), busy = {};
async function piece(x, y, online) {
  const k = x + '/' + y; if (memo.has(k)) return memo.get(k);
  return busy[k] ||= (async () => {
    let c = null, old = null; try { c = await caches.open(HCACHE); const h = await c.match(hkey(x, y)); if (h) old = await h.json(); } catch {}
    let d = old;
    if (online && (!old || Date.now() - old.t > 45 * DAY)) try {
      d = await build(x, y);
      if (c) try { await c.put(hkey(x, y), new Response(JSON.stringify(d), { headers: { 'Content-Type': 'application/json' } })); const ks = await c.keys(); for (const q of ks.slice(0, Math.max(0, ks.length - 250))) await c.delete(q); } catch {}
    } catch (e) { if (!old) { relP = null; throw e; } }
    if (!d) throw new Error('not saved on this device');
    if (memo.size > 8) memo.delete(memo.keys().next().value);
    memo.set(k, d); return d;
  })().finally(() => { delete busy[k]; });
}

/* ---------- find one house ---------- */
const WORDS = { avenue: 'av', ave: 'av', boulevard: 'bl', boul: 'bl', blvd: 'bl', bd: 'bl', bl: 'bl', chemin: 'ch', chem: 'ch', street: 'str', road: 'rd', drive: 'dr', place: 'pl', court: 'crt', ct: 'crt', crescent: 'cr', cres: 'cr', lane: 'ln', route: 'rte', highway: 'hwy', impasse: 'imp', allee: 'all', parkway: 'pkwy', terrace: 'terr', square: 'sq',
  est: 'e', east: 'e', ouest: 'w', west: 'w', o: 'w', nord: 'n', north: 'n', sud: 's', south: 's', sainte: 'ste', saint: 'st', first: '1', second: '2', third: '3' };
const DROP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'the', 'of']), SOFT = new Set(['av', 'bl', 'ch', 'str', 'rd', 'dr', 'pl', 'crt', 'cr', 'ln', 'rte', 'hwy', 'imp', 'all', 'pkwy', 'terr', 'sq', 'rue', 'e', 'w', 'n', 's']);
function words(s) {
  const w = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(x => x && !DROP.has(x));
  return w.map((x, i) => x === 'st' && i > 0 && (i === w.length - 1 || SOFT.has(WORDS[w[i + 1]] || w[i + 1])) ? 'str' : WORDS[x] || x.replace(/^(\d+)(e|re|er|ere|eme|st|nd|rd|th)$/, '$1'));
}
function sameStreet(a, b) { // 2 = same, 1 = same name with the type or direction missing on one side, 0 = different
  const A = words(a), B = words(b), ha = A.filter(x => !SOFT.has(x)).join(' '), hb = B.filter(x => !SOFT.has(x)).join(' ');
  if (!A.length || !B.length || ha !== hb) return 0;
  const sa = A.filter(x => SOFT.has(x)), sb = B.filter(x => SOFT.has(x)), ea = sa.filter(x => !sb.includes(x)), eb = sb.filter(x => !sa.includes(x));
  return ea.length && eb.length ? 0 : ea.length || eb.length ? (ha ? 1 : 0) : 2;
}
const M = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180) * 111320; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110540); };
function inRing(p, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > p[1]) !== (r[j][1] > p[1]) && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; }
function edge(p, r) { // metres to the outline
  const k = Math.cos(p[1] * Math.PI / 180) * 111320, f = q => [(q[0] - p[0]) * k, (q[1] - p[1]) * 110540]; let m = 1e9;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = f(r[j]), b = f(r[i]), dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / L)) : 0; m = Math.min(m, Math.hypot(a[0] + t * dx, a[1] + t * dy)); }
  return m;
}
const tileOf = (lng, lat) => { const n = 2 ** HZ, r = lat * Math.PI / 180; return [(lng + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
function around(p, metres, max) { // map pieces touching a circle, nearest first
  const [fx, fy] = tileOf(p[0], p[1]), w = 40075017 * Math.cos(p[1] * Math.PI / 180) / 2 ** HZ, R = metres / w, L = [];
  for (let x = Math.floor(fx - R); x <= Math.floor(fx + R); x++) for (let y = Math.floor(fy - R); y <= Math.floor(fy + R); y++)
    L.push([x, y, Math.hypot(Math.max(x - fx, 0, fx - x - 1), Math.max(y - fy, 0, fy - y - 1))]);
  return L.sort((a, b) => a[2] - b[2]).filter(q => q[2] <= R).slice(0, max);
}
// p: where the search put it. num/street: the address asked for. far: how far the right number may be from p.
async function find({ p, num, street, far, online }) {
  const N = num ? String(num).toUpperCase().replace(/\s/g, '') : ''; let hit = null, got = 0, err = null;
  for (const [x, y] of around(p, far || 60, far > 500 ? 5 : 4)) {
    let d; try { d = await piece(x, y, online); got++; } catch (e) { err = e; continue; }
    if (N) { const sc = d.s.map(s => street ? sameStreet(street, s) : 0);
      for (const a of d.a) { if (a[2].toUpperCase().replace(/\s/g, '') !== N) continue;
        const m = M(p, a), s = sc[a[3]]; if (street ? !s : m > 60) continue; if (m > (far || 300)) continue;
        if (!hit || s > hit.s || (s === hit.s && m < hit.m)) hit = { s, m, at: [a[0], a[1]], num: a[2], street: d.s[a[3]] }; }
      if (hit?.s === 2) break; }
  }
  if (!got) throw err || new Error('no data');
  const q = hit ? hit.at : p; let b = null, bm = 12; // the house itself: its outline around (or right beside) the point
  for (const [x, y] of around(q, 40, 4)) { let d; try { d = await piece(x, y, online); } catch { continue; }
    for (const o of d.b) { if (Math.abs(o[2][0][1] - q[1]) > 0.004) continue; const m = inRing(q, o[2]) ? 0 : edge(q, o[2]); if (m < bm) { bm = m; b = o; } }
    // no number asked for (a shop, a dropped pin): only a number standing inside that same building is its number
    if (!hit && !N && b) { const inn = d.a.filter(a => inRing(a, b[2])).sort((u, v) => M(q, u) - M(q, v))[0]; if (inn) hit = { at: p, num: inn[2], street: d.s[inn[3]], loose: true }; } }
  return { at: hit ? hit.at : null, num: hit?.num || null, street: hit?.street || null, loose: !!hit?.loose, ring: b ? b[2] : null, h: b ? b[1] : 0 };
}
if (typeof self !== 'undefined' && self.postMessage) self.onmessage = async ({ data: q }) => {
  try { self.postMessage({ id: q.id, ok: true, r: q.op === 'find' ? await find(q) : await piece(q.x, q.y, q.online) }); }
  catch (e) { self.postMessage({ id: q.id, ok: false, e: String(e?.message || e) }); }
};
