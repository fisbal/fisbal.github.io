// Builds gps-os/world/signs.pack: every stop sign and traffic light in Canada and Costa Rica (OpenStreetMap, through Overture Maps),
// so GPS OS shows them on every phone without asking a server. Usage: see signs.py, then
//   node factory/gps-world/signs.mjs <work folder>, and ALWAYS signs_city.py after it (the official stop signs of five cities)
// File (gzip): 'GSG1', counts n and c, c map squares (zoom 10, x*1024+y) that are complete in this file,
// n longitudes and n latitudes (millionths of a degree, sorted by zoom-14 square), n codes:
//   0-239 stop sign, driving direction / 1.5 · 250 stop, direction unknown · 251 stop, unclear who stops · 255 traffic light
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const W = process.argv[2], OUT = new URL('../../gps-os/', import.meta.url);
globalThis.window = globalThis; globalThis.dispatchEvent = globalThis.addEventListener = () => {};
globalThis.gpsMap = { on() {}, once() {}, isStyleLoaded: () => false, getSource() {}, getLayer() {}, hasImage() {} };
(0, eval)(fs.readFileSync(new URL('signs.js', OUT), 'utf8')); // the app's own reading of each sign
const { nodes, cells } = JSON.parse(fs.readFileSync(path.join(W, 'nodes.json')));
const ids = new Map(), id = p => { const k = p[0] + ',' + p[1]; let i = ids.get(k); if (!i) ids.set(k, i = ids.size + 1); return i; };
const el = [], rows = [], tx = v => Math.floor((v + 180) / 360 * 16384), ty = v => Math.floor((1 - Math.asinh(Math.tan(v * Math.PI / 180)) / Math.PI) / 2 * 16384);
const row = (p, c) => { const x = Math.round(p[0] * 1e6), y = Math.round(p[1] * 1e6); rows.push([tx(x / 1e6) * 16384 + ty(y / 1e6), x, y, c]); };
for (const [x, y, stop, dir, all] of nodes) if (stop) el.push({ type: 'node', id: id([x, y]), lon: x, lat: y, tags: { highway: 'stop', direction: dir || undefined, stop: all || undefined } }); else row([x, y], 255);
for (const f of fs.readdirSync(path.join(W, 'segs'))) for (const [k, ow, g] of JSON.parse(fs.readFileSync(path.join(W, 'segs', f)))) el.push({ type: 'way', nodes: g.map(id), geometry: g.map(([lon, lat]) => ({ lon, lat })), tags: { highway: k, ...(ow ? { oneway: 'yes' } : {}) } });
for (const [, s] of gpsStops.add(el)) row(s.p, s.hidden ? 251 : s.dir == null ? 250 : Math.round(s.dir / 1.5) % 240);
rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const n = rows.length, c = cells.length, b = Buffer.alloc(12 + c * 4 + n * 9); b.write('GSG1'); b.writeUInt32LE(n, 4); b.writeUInt32LE(c, 8);
cells.sort((p, q) => p - q).forEach((v, i) => b.writeUInt32LE(v, 12 + i * 4));
rows.forEach((r, i) => { b.writeInt32LE(r[1], 12 + c * 4 + i * 4); b.writeInt32LE(r[2], 12 + c * 4 + n * 4 + i * 4); b[12 + c * 4 + n * 8 + i] = r[3]; });
const z = zlib.gzipSync(b, { level: 9 }); fs.writeFileSync(new URL('world/signs.pack', OUT), z);
const h = {}; for (const r of rows) { const k = r[3] < 240 ? 'stop' : r[3]; h[k] = (h[k] || 0) + 1; } console.log(n, 'signs', c, 'squares', (z.length / 1e6).toFixed(2), 'MB', h);
