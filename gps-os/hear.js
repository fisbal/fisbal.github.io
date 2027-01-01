/* Kelali OS · "Where to?" said out loud, without Google. The watch records, this phone listens (hear/worker.js) and compares the sound
   with the real names around you, in French and in English at once. Free, no account, works with no connection once the listener is here.
   It is big (355 MB), so it is fetched once, on Wi-Fi, and only on a phone that has a Wear OS watch with Kelali OS. */
(() => {
const S = window.gpsS, map = window.gpsMap; if (!S || !map || !window.caches) return;
const BOX = 'gpsos-hear', KEY = 'https://gpsos.local/hear/1';
const H = { ready: false, busy: '', part: 0, err: '' }; let w = null, seq = 0, rest = 0, got = null, tried = 0; const wait = new Map();
const km = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180) * 111.32; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110.54); };
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function stop(why) { clearTimeout(rest); w?.terminate(); w = null; got = null; for (const f of wait.values()) f[1](new Error(why)); wait.clear(); }
function ask(op, more) {
  if (!w) {
    w = new Worker('hear/worker.js'); w.onerror = e => { H.err = e.message || 'worker'; stop(H.err); };
    w.onmessage = ({ data: d }) => { if (d.part) { H.part = d.part; return; } const f = wait.get(d.id); wait.delete(d.id); if (f) d.err ? f[1](new Error(d.err)) : f[0](d.ok); };
  }
  // the listener takes a lot of memory, which the map needs: it goes away two minutes after it was last used
  clearTimeout(rest); rest = setTimeout(() => { if (H.busy !== 'get') stop('rest'); }, 120e3);
  return new Promise((ok, no) => { const id = ++seq; wait.set(id, [ok, no]); w.postMessage({ id, op, ...more }); });
}
const check = () => caches.open(BOX).then(c => c.match(KEY)).then(r => { H.ready = !!r; }).catch(() => {});
async function get() { // called each time the watch says hello
  if (H.ready || H.busy || Date.now() - tried < 600e3) return; await check(); if (H.ready) return;
  const c = navigator.connection; if (!navigator.onLine || S.nav || c?.saveData || !/wifi|ethernet/.test(c?.type || '')) return;
  try { const e = await navigator.storage.estimate(); if (e.quota - e.usage < 1e9) return; } catch {}
  tried = Date.now(); H.busy = 'get'; H.err = '';
  try { await ask('get'); H.ready = true; } catch (e) { H.err = String(e.message || e); console.warn('hear', H.err); } finally { H.busy = ''; H.part = 0; }
}
/* Every name worth saying from here: all places nearby, towns farther away, your own places. The same name in several spots
   (a chain of restaurants) is compared once, and the nearest spots come back. */
const SKIP = /^(bus|bus_stop|subway_entrance|bicycle_rental|bicycle_parking|parking|entrance|water|atm)$/, FAR = { city: 2500, town: 500, village: 150 };
async function gather(me) {
  if (got && km(got.me, me) < 3) return got;
  const g = new Map(), add = (n, at, kind, l, bonus) => { const k = fold(n); let o = g.get(k); if (!o) g.set(k, o = { n, bonus, at: [] }); o.bonus = Math.max(o.bonus, bonus); o.at.push({ name: n, lng: at[0], lat: at[1], kind, l, d: km(me, at) }); };
  const P = window.gpsPlaces; for (const p of P?.all() || []) { const t = P.title(p); for (const n of new Set([t, p.name, ...({ home: ['home', 'maison', 'chez moi', 'à la maison'], work: ['work', 'travail', 'mon travail', 'bureau'] }[p.kind] || [])])) if (n) { add(n, [p.lng, p.lat], p.kind, 'own', 4); g.get(fold(n)).at.forEach(a => { if (a.l === 'own') a.name = t; }); } }
  const all = await window.gpsWorld?.names?.().catch(() => []) || []; let held = 0; for (const f of all) if (f.l !== 'place' && Math.abs(f.y - me[1]) < .1 && Math.abs(f.x - me[0]) < .14) held++;
  const near = await window.gpsScout?.names(me, held > 500 ? 3000 : 9000).catch(() => null); // the map of this region may not be saved yet
  const put = (n, at, c, l) => {
    const d = km(me, at), town = l === 'place' && FAR[c]; if (d > (town || 45) || SKIP.test(c) || l !== 'place' && /\/|\d{4,}/.test(n)) return;
    add(n, at, c, l, town ? (c === 'city' ? 2 - d / 250 : c === 'town' ? 1.5 - d / 100 : 1 - d / 60) : l === 'place' ? 1 : d < 3 ? 1 : d > 20 ? -1 : 0);
  };
  for (const f of all) { put(f.n, [f.x, f.y], f.c, f.l); for (const a of f.a || []) put(a, [f.x, f.y], f.c, f.l); }
  for (const f of near?.list || []) put(f.n, f.at, f.c, f.l);
  const list = [...g.values()]; for (const o of list) { o.at.sort((a, b) => a.d - b.d); const far = []; o.at = o.at.filter(a => { const same = far.some(b => km([a.lng, a.lat], [b.lng, b.lat]) < .4); if (!same) far.push(a); return !same && far.length <= 3; }); }
  list.sort((a, b) => a.at[0].d - b.at[0].d); const top = list.slice(0, 60000);
  const o = { me, top }; await ask('names', { list: top.map(x => [x.n, x.bonus]) }); return got = o;
}
/* The mic was touched on the watch: get ready while the person still speaks. */
const warm = me => H.ready ? Promise.all([ask('open'), me ? gather(me) : 0]) : Promise.reject(new Error('no listener yet'));
async function hear(pcm, me) { // [{ name, lng, lat, kind, l, d }], best first; null = nothing was said
  const { top } = await gather(me), r = await ask('hear', { pcm }); H.last = r; if (r.quiet) return null;
  const out = [], best = r.best[0]?.[1];
  for (const [i, v] of r.best) { if (v < best - 10 || out.length >= 8) break; for (const a of top[i].at.slice(0, out.length ? 1 : 3)) if (!out.some(b => km([a.lng, a.lat], [b.lng, b.lat]) < .15 && fold(a.name) === fold(b.name))) out.push(a); }
  return out;
}
window.gpsHear = { state: H, get, warm, hear, check }; check();
})();
