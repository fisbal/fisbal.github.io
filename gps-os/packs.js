/* GPS OS map packs: one file holding many map tiles, so a whole country fits in a few hundred files instead of
   hundreds of thousands. Shared by the page, the download worker (pack-worker.js) and the offline router.
     world    0/0/0  zoom 0-6   whole planet, ships inside the app (world/world.pack) with style, icons and fonts
     roads    6/x/y  zoom 7-9   motorways to secondary roads, cities and towns (Canada and the US by default)
     streets 10/x/y  zoom 10-14 every street, building and place name
   File layout: "GPK1", header length (uint32), header JSON { v, k: { key: [offset, length, gzipped] } }, data. */
self.GPSPK = (() => {
const CACHE = 'gpsos-packs', HOST = 'https://gpsos.local/pack/';
const LEVELS = { world: [0, 0, 6], roads: [6, 7, 9], streets: [10, 10, 14] }; // [root zoom, first zoom, last zoom]
const keyOf = (kind, x, y) => `${kind}/${x}/${y}`;
const packFor = (z, x, y) => {
  if (z <= 6) return 'world/0/0';
  const kind = z <= 9 ? 'roads' : 'streets', r = LEVELS[kind][0];
  return z > 14 ? null : keyOf(kind, x >> (z - r), y >> (z - r));
};
const stream = async (data, T) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(T)).arrayBuffer());
const gzip = b => stream(b, new CompressionStream('gzip')), gunzip = b => stream(b, new DecompressionStream('gzip'));

/* ---------- read and write ---------- */
async function build(v, entries) { // entries: [key, bytes, gzipped]
  const k = {}; let off = 0;
  for (const [key, b, gz] of entries) { k[key] = [off, b.length, gz ? 1 : 0]; off += b.length; }
  const head = new TextEncoder().encode(JSON.stringify({ v, k })), pre = new Uint8Array(8);
  pre.set([71, 80, 75, 49]); new DataView(pre.buffer).setUint32(4, head.length, true);
  return new Blob([pre, head, ...entries.map(e => e[1])]);
}
async function parse(blob) {
  const pre = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (pre.length < 8 || pre[0] !== 71 || pre[1] !== 80 || pre[2] !== 75 || pre[3] !== 49) throw new Error('not a map pack');
  const n = new DataView(pre.buffer).getUint32(4, true);
  const h = JSON.parse(await blob.slice(8, 8 + n).text()), base = 8 + n;
  const last = Object.values(h.k).reduce((m, e) => Math.max(m, e[0] + e[1]), 0);
  if (blob.size < base + last) throw new Error('map pack is cut short');
  return { v: h.v, keys: h.k, size: blob.size, async get(key) {
    const e = h.k[key]; if (!e) return null;
    const b = new Uint8Array(await blob.slice(base + e[0], base + e[0] + e[1]).arrayBuffer());
    return e[2] ? gunzip(b) : b;
  } };
}
const open = new Map(); // packs in use, most recent last
async function pack(id) {
  if (!id) return null;
  if (open.has(id)) { const p = open.get(id); open.delete(id); open.set(id, p); return p; }
  const p = (async () => { const r = await (await caches.open(CACHE)).match(HOST + id); return r ? parse(await r.blob()) : null; })();
  open.set(id, p);
  p.then(v => { if (!v && open.get(id) === p) open.delete(id); }, () => { if (open.get(id) === p) open.delete(id); });
  if (open.size > 40) open.delete(open.keys().next().value);
  return p;
}
async function tile(z, x, y) { try { return (await (await pack(packFor(z, x, y)))?.get(`${z}/${x}/${y}`)) || null; } catch { return null; } }
async function save(id, blob) { await (await caches.open(CACHE)).put(HOST + id, new Response(blob, { headers: { 'Content-Type': 'application/octet-stream' } })); open.delete(id); }
const forget = id => open.delete(id); // the worker wrote a newer file
async function remove(id) { open.delete(id); await (await caches.open(CACHE)).delete(HOST + id); }

/* ---------- vector tiles: drop the names in ~70 other languages, list the places ---------- */
const KEEP = new Set(['name:latin', 'name:nonlatin', 'name:en', 'name:fr', 'name_en', 'name_int']);
const dropKey = k => (/^name[:_]/.test(k) && !KEEP.has(k)) || /^route_\d+_/.test(k);
class Rd {
  constructor(b) { this.b = b; this.p = 0; }
  v() { let v = 0, m = 1, c; do { c = this.b[this.p++]; v += (c & 127) * m; m *= 128; } while (c >= 128); return v; }
  by() { const l = this.v(), s = this.p; this.p += l; return this.b.subarray(s, s + l); }
  skip(w) { if (w === 0) this.v(); else if (w === 1) this.p += 8; else if (w === 2) this.by(); else if (w === 5) this.p += 4; else throw new Error('bad tile'); }
}
const vi = (o, n) => { while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); };
const cat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); n = 0; for (const p of parts) { o.set(p, n); n += p.length; } return o; };
const lv = (tag, b) => { const h = []; vi(h, tag); vi(h, b.length); return cat([h, b]); };
const td = new TextDecoder();
function slim(buf, skip) { // → { data, layers }
  const r = new Rd(buf), out = [], layers = [];
  while (r.p < buf.length) { const t = r.v(); if (t !== 26) { r.skip(t & 7); continue; } const [name, b] = slimLayer(r.by()); if (skip && skip === name) continue; layers.push(name); out.push(lv(26, b)); }
  return { data: cat(out), layers };
}
function slimLayer(b) {
  const r = new Rd(b), keys = [], vals = [], feats = [], rest = []; let name = '';
  while (r.p < b.length) {
    const s = r.p, t = r.v(), f = t >> 3;
    if (f === 2) feats.push(r.by()); else if (f === 3) keys.push(r.by()); else if (f === 4) vals.push(r.by());
    else { if (f === 1) name = td.decode(r.by()); else r.skip(t & 7); rest.push(b.subarray(s, r.p)); }
  }
  const bad = keys.map(k => dropKey(td.decode(k))), ki = new Map(), vm = new Map(), nk = [], nv = [], nf = [];
  for (const f of feats) {
    const fr = new Rd(f), parts = [];
    while (fr.p < f.length) {
      const s = fr.p, t = fr.v();
      if (t !== 18) { fr.skip(t & 7); parts.push(f.subarray(s, fr.p)); continue; }
      const tb = new Rd(fr.by()), o = [];
      while (tb.p < tb.b.length) {
        const k = tb.v(), v = tb.v(); if (bad[k]) continue;
        if (!ki.has(k)) { ki.set(k, nk.length); nk.push(keys[k]); }
        if (!vm.has(v)) { vm.set(v, nv.length); nv.push(vals[v]); }
        vi(o, ki.get(k)); vi(o, vm.get(v));
      }
      if (o.length) parts.push(lv(18, o));
    }
    nf.push(lv(18, cat(parts)));
  }
  return [name, cat([...rest, ...nf, ...nk.map(k => lv(26, k)), ...nv.map(v => lv(34, v))])];
}
const WANT = new Set(['poi', 'place', 'transportation_name', 'aerodrome_label', 'water_name', 'mountain_peak', 'park']);
function names(buf, z, x, y, only) { // [{ n: name, c: class, l: layer, x: lon, y: lat, r: rank }]
  const r = new Rd(buf), out = [], zz = n => (n >>> 1) ^ -(n & 1);
  while (r.p < buf.length) {
    const t = r.v(); if (t !== 26) { r.skip(t & 7); continue; }
    const b = r.by(), q = new Rd(b), keys = [], vals = [], feats = []; let layer = '', extent = 4096;
    while (q.p < b.length) {
      const u = q.v(), f = u >> 3;
      if (f === 1) layer = td.decode(q.by()); else if (f === 2) feats.push(q.by()); else if (f === 3) keys.push(td.decode(q.by())); else if (f === 5) extent = q.v();
      else if (f === 4) { const w = new Rd(q.by()), e = w.b.length; let v = null; while (w.p < e) { const g = w.v(); if (g === 10) v = td.decode(w.by()); else if ((g & 7) === 0) v = w.v(); else w.skip(g & 7); } vals.push(v); }
      else q.skip(u & 7);
    }
    if (only ? layer !== only : !WANT.has(layer)) continue;
    for (const f of feats) {
      const w = new Rd(f), tags = {}; let gx = null, gy = null;
      while (w.p < f.length) {
        const g = w.v();
        if (g === 18) { const m = new Rd(w.by()); while (m.p < m.b.length) { const k = m.v(), v = m.v(); tags[keys[k]] = vals[v]; } }
        else if (g === 34) { const m = new Rd(w.by()); if ((m.v() & 7) === 1) { gx = zz(m.v()); gy = zz(m.v()); } }
        else w.skip(g & 7);
      }
      const n = tags['name:latin'] || tags.name || tags['name:en']; if (!n || gx == null || gx < 0 || gy < 0 || gx >= extent || gy >= extent) continue;
      const px = (x + gx / extent) / 2 ** z, py = (y + gy / extent) / 2 ** z, o = { n, c: tags.subclass || tags.class || layer, l: layer, x: +(px * 360 - 180).toFixed(5), y: +(Math.atan(Math.sinh(Math.PI * (1 - 2 * py))) * 180 / Math.PI).toFixed(5) };
      if (layer === 'place') { o.r = tags.rank || 99; for (const k of ['name:en', 'name:fr']) if (tags[k] && tags[k] !== n) (o.a ||= []).push(tags[k]); }
      out.push(o);
    }
  }
  return out;
}

/* ---------- make one pack from the live map ---------- */
const NATURE = new Set(['water', 'waterway', 'water_name', 'landcover', 'landuse', 'boundary', 'mountain_peak', 'park']);
async function make(kind, rx, ry, tpl, v, { get = fetch, conns = 8, stop = () => false, tick = () => {}, extra = [], last = 0 } = {}) {
  const [rz, z0, zEnd] = LEVELS[kind], z1 = last || zEnd, entries = [...extra], seen = new Set(), index = [];
  let level = [], net = 0;
  for (let i = 0, d = z0 - rz, n = 2 ** d; i < n * n; i++) level.push([z0, rx * n + (i % n), ry * n + Math.floor(i / n)]);
  let total = 0; for (let z = z0; z <= z1; z++) total += 4 ** (z - rz);
  let done = 0;
  for (let z = z0; z <= z1; z++) {
    const next = [], queue = level.slice(); let failed = null;
    await Promise.all(Array.from({ length: conns }, async () => {
      while (queue.length && !failed) {
        if (stop()) { failed = new Error('stopped'); break; }
        const [, x, y] = queue.pop(), url = tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y);
        let r = null;
        for (let a = 0; a < 4; a++) {
          try { r = await get(url + '?gpsos-dl=1'); if (r.ok || r.status === 404 || r.status === 204) break; } catch { r = null; }
          if (a < 3) await new Promise(s => setTimeout(s, 700 * 2 ** a));
        }
        done++;
        if (!r || !(r.ok || r.status === 404)) { failed = new Error('download failed'); break; }
        if (r.status === 404 || r.status === 204) continue;
        let raw; try { raw = new Uint8Array(await r.arrayBuffer()); } catch { failed = new Error('download failed'); break; }
        const { data, layers } = slim(raw, z < 6 && 'park'), gz = await gzip(data);
        net += gz.length; entries.push([`${z}/${x}/${y}`, gz, 1]);
        // the deepest zoom lists every name; the world pack also needs its cities from there
        if (z === z1) for (const f of names(data, z, x, y, kind === 'streets' ? null : 'place')) {
          const k = `${f.n}|${f.c}|${f.x.toFixed(2)}|${f.y.toFixed(2)}`; if (!seen.has(k)) { seen.add(k); index.push(f); }
        }
        // open sea and untouched forest look the same when enlarged: no need to store their deeper tiles
        const plain = layers.every(l => l === 'water') && data.length < 90;
        const wild = kind === 'streets' && z >= 12 && data.length < 400 && layers.every(l => NATURE.has(l));
        if (z < z1 && !plain && !wild) for (let i = 0; i < 4; i++) next.push([z + 1, x * 2 + (i & 1), y * 2 + (i >> 1)]);
        if (done % 16 === 0) tick(done / total);
      }
    }));
    if (failed) throw failed;
    level = next;
  }
  entries.push(['names', await gzip(new TextEncoder().encode(JSON.stringify(index))), 1]);
  return { blob: await build(v, entries), names: index.length, bytes: net };
}
return { CACHE, LEVELS, keyOf, packFor, build, parse, pack, tile, save, remove, forget, slim, names, make, gzip, gunzip };
})();
