// Builds gps-os/world/world.pack (whole planet, zoom 0-5, plus style, icons, fonts and relief) and
// gps-os/world/countries.json (which zoom-6 squares each country covers) and streets.json (the zoom-10 squares of small
// countries, which are saved with every street). Usage: node factory/gps-world/build.mjs
// Installed apps refresh their own copy; run this only to ship a newer starting map.
import fs from 'node:fs';
globalThis.self = globalThis;
await import('../../gps-os/packs.js');
const PK = globalThis.GPSPK, OUT = new URL('../../gps-os/world/', import.meta.url), H = 'https://tiles.openfreemap.org';
const bytes = async u => { for (let a = 0; a < 5; a++) { try { const r = await fetch(u); if (r.ok) return new Uint8Array(await r.arrayBuffer()); if (r.status === 404) return null; } catch {} await new Promise(s => setTimeout(s, 800 * 2 ** a)); } throw new Error('failed ' + u); };
if (process.argv[2] !== 'countries') {
const tj = JSON.parse(new TextDecoder().decode(await bytes(H + '/planet'))), tpl = tj.tiles[0], v = tpl.match(/planet\/([^/]+)\//)[1];
delete tj.vector_layers;
const style = await bytes(H + '/styles/liberty'), sprite = JSON.parse(new TextDecoder().decode(style)).sprite;
const extra = [], add = async (u, b, pre) => { if (b) extra.push([u, pre ? b : await PK.gzip(b), pre ? 0 : 1]); };
await add(H + '/styles/liberty', style);
await add(H + '/planet', new TextEncoder().encode(JSON.stringify(tj)));
for (const s of ['', '@2x']) for (const e of ['json', 'png']) await add(`${sprite}${s}.${e}`, await bytes(`${sprite}${s}.${e}`), e === 'png');
for (const f of ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic']) for (const r of [0, 256, 512, 768, 1024, 1280, 1536, 2304, 3584, 7680, 8192]) { const u = `${H}/fonts/${encodeURIComponent(f)}/${r}-${r + 255}.pbf`; await add(u, await bytes(u)); }
for (let z = 0; z <= 2; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) { const u = `${H}/natural_earth/ne2sr/${z}/${x}/${y}.png`; await add(u, await bytes(u), true); }
const r = await PK.make('world', 0, 0, tpl, 'built-in ' + v, { conns: 32, extra, last: 5, get: u => fetch(u.replace('?gpsos-dl=1', '')) });
fs.writeFileSync(new URL('world.pack', OUT), new Uint8Array(await r.blob.arrayBuffer()));
console.log('world.pack', v, (r.blob.size / 1e6).toFixed(1), 'MB', r.names, 'places');
}
// countries → zoom-6 squares (Natural Earth 1:50m, public domain)
async function squares(file, N, fine) {
const fc = JSON.parse(new TextDecoder().decode(await bytes(`https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${file}.geojson`)));
const X = l => (l + 180) / 360 * N, Y = l => { const r = Math.max(-85, Math.min(85, l)) * Math.PI / 180; return (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * N; };
const out = {};
for (const f of fc.features) {
  const cc = f.properties.ISO_A2_EH; if (!/^[A-Z]{2}$/.test(cc) || cc === 'AQ') continue;
  const set = new Set(out[cc] || []), at = (x, y) => set.add(Math.max(0, Math.min(N - 1, Math.floor(x))) * N + Math.max(0, Math.min(N - 1, Math.floor(y))));
  for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
    const rings = poly.map(r => r.map(([a, b]) => [X(a), Y(b)]));
    for (const r of rings) for (let i = 1; i < r.length; i++) { const [a, b] = r[i - 1], [c, d] = r[i], k = Math.ceil(Math.max(Math.abs(c - a), Math.abs(d - b)) * fine) + 1; for (let j = 0; j <= k; j++) at(a + (c - a) * j / k, b + (d - b) * j / k); }
    const ys = rings[0].map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) { const yy = y + .5, xs = []; for (const r of rings) for (let i = 1; i < r.length; i++) { const [a, b] = r[i - 1], [c, d] = r[i]; if ((b > yy) !== (d > yy)) xs.push(a + (yy - b) / (d - b) * (c - a)); } xs.sort((p, q) => p - q); for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.floor(xs[i]); x <= xs[i + 1]; x++) at(x, y); }
  }
  out[cc] = [...set].sort((a, b) => a - b);
}
return out;
}
const out = await squares('ne_50m_admin_0_countries', 64, 8);
fs.writeFileSync(new URL('countries.json', OUT), JSON.stringify(out));
console.log('countries', Object.keys(out).length, 'CA', out.CA.length, 'US', out.US.length, 'both', new Set([...out.CA, ...out.US]).size, 'FR', out.FR.length);
// up to 70 squares of about 38 km: Costa Rica is 63 squares and 64 MB (measured 2026-12-28)
const whole = Object.fromEntries(Object.entries(await squares('ne_10m_admin_0_countries', 1024, 12)).filter(([, l]) => l.length <= 70));
fs.writeFileSync(new URL('streets.json', OUT), JSON.stringify(whole));
console.log('whole countries', Object.keys(whole).length, 'CR', whole.CR.length);
