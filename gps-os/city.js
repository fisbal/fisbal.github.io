/* GPS OS cities, closer to real life: every roof at its real height and the trees that really stand along the streets,
   measured from the air. One file per city (world/city/*.pack, made by factory/gps-world/city.py), read only when the map
   comes near that city. Buildings: © OpenStreetMap contributors, Microsoft, Overture Maps (ODbL); heights and trees:
   HRDEM Mosaic, Government of Canada (Open Government Licence - Canada).
   The buildings take the place of the 'building' layer inside the map's own zoom-14 squares, so every map style, the
   bridges and the speed levels treat them like any other building. */
(() => {
const Z = 16384, OPEN = new Map(), DONE = new Set(); let index = null;
const list = () => index ||= fetch('world/city/index.json').then(r => { if (!r.ok) throw Error('cities missing'); return r.json(); }).catch(e => { console.warn('cities', e); setTimeout(() => { index = null; }, 30000); return {}; });
function open(id) {
  let c = OPEN.get(id); if (c) { OPEN.delete(id); OPEN.set(id, c); return c.wait; }
  c = { at: null }; OPEN.set(id, c); if (OPEN.size > 4) OPEN.delete(OPEN.keys().next().value); // four at most, the one not needed for longest goes first: four areas can meet in one corner of the map
  return c.wait = fetch(`world/city/${id}.pack`).then(r => { if (!r.ok) throw Error('city missing'); return r.arrayBuffer(); }).then(buf => {
    const b = new Uint8Array(buf), v = new DataView(buf); if (String.fromCharCode(...b.subarray(0, 4)) !== 'GCT1') throw Error('city damaged');
    const n = v.getUint32(4, true), at = new Map(); let p = 8 + n * 12;
    for (let i = 0, o = 8; i < n; i++, o += 12) { const h = v.getUint32(o + 4, true), t = v.getUint32(o + 8, true); at.set(v.getUint32(o, true), [p, h, t]); p += h + t; }
    if (p !== b.length) throw Error('city damaged');
    c.b = b; c.at = at; dispatchEvent(new Event('gps-city')); return c;
  }).catch(e => { console.warn('city', id, e); setTimeout(() => { if (OPEN.get(id) === c) OPEN.delete(id); }, 60000); return null; });
}
async function cityAt(x, y) { const l = await list(); for (const id in l) { const [a, b, c, d] = l[id]; if (x >= a && x < c && y >= b && y < d) return open(id); } return null; }
/* a zoom-14 square of the map with the city's own buildings in it; any trouble gives the square back untouched */
async function fix(x, y, tile) {
  try {
    // a slow connection never holds the map back: the usual buildings then, the real ones next time
    const c = await Promise.race([cityAt(x, y), new Promise(r => setTimeout(r, 4000))]), a = c?.at.get(x * Z + y); if (!a) return tile;
    const mine = new Uint8Array(await new Response(new Blob([c.b.subarray(a[0], a[0] + a[1])]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const parts = []; let p = 0, len = 0; const num = () => { let n = 0, m = 1, k; do { k = tile[p++]; n += (k & 127) * m; m *= 128; } while (k >= 128); return n; };
    while (p < tile.length) { // the layers one after the other, without the old buildings
      const s = p; if (num() !== 26) return tile; const end = num() + p; if (end > tile.length) return tile;
      let old = false; while (p < end) { const t = num(); if (t === 10) { const n = num(); old = n === 8 && String.fromCharCode(...tile.subarray(p, p + 8)) === 'building'; break; } if ((t & 7) === 2) { const n = num(); p += n; } else if ((t & 7) === 0) num(); else return tile; }
      p = end; if (!old) { parts.push(tile.subarray(s, end)); len += end - s; }
    }
    const out = new Uint8Array(len + mine.length); let o = 0; for (const q of parts) { out.set(q, o); o += q.length; } out.set(mine, o);
    if (!DONE.has(x * Z + y)) { DONE.add(x * Z + y); dispatchEvent(new Event('gps-city')); } return out;
  } catch (e) { console.warn('city', e); return tile; }
}
// the trees of a square: undefined = not in a city, null = the city's file is on its way, else its bytes
let known = null; list().then(l => { known = Object.entries(l); });
function trees(x, y) {
  for (const [id, [a, b, c, d]] of known || []) if (x >= a && x < c && y >= b && y < d) {
    const C = OPEN.get(id); if (!C) { open(id); return null; } if (!C.at) return null;
    const e = C.at.get(x * Z + y); return e ? C.b.subarray(e[0] + e[1], e[0] + e[1] + e[2]) : undefined; }
}
const has = (x, y) => (known || []).some(([id, [a, b, c, d]]) => x >= a && x < c && y >= b && y < d && OPEN.get(id)?.at);
// done = the map's own square already holds every house, houses.js adds none
window.gpsCity = { fix, trees, has, done: (x, y) => DONE.has(x * Z + y), get list() { return known || []; } };
})();
