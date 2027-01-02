/* GPS OS world map: the whole planet is built in, Canada and the United States save themselves, other countries
   are one tap, street detail grows around you, and everything refreshes when OpenFreeMap publishes a new map.
   Part 1 (before the map starts): every map file goes through load(), which knows the saved packs. This works on
   the web, and in the Android and Windows apps too, where no service worker runs.
   Part 2 (after the page is ready): what to download, in which order, and the panel in Layers → Offline maps. */
(() => {
const PK = self.GPSPK; if (!window.maplibregl || !PK) return;
const OFM = 'https://tiles.openfreemap.org', TILEJSON = OFM + '/planet';
const HOSTS = /^https:\/\/(tiles\.openfreemap\.org|tiles\.maps\.eox\.at|s3\.amazonaws\.com)\//;
const TILE = /^https:\/\/tiles\.openfreemap\.org\/planet\/[^/]+\/(\d+)\/(\d+)\/(\d+)\.pbf$/;
const canon = u => u.replace(/^(https:\/\/tiles\.openfreemap\.org\/planet)\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '$1/_/$2');
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const APP = location.hostname === 'appassets.androidplatform.net' || location.protocol === 'app:'; // files live on the device
const CAN = 'caches' in window && 'DecompressionStream' in window && 'CompressionStream' in window && location.protocol !== 'file:';
const reg = store.get('packs', {});          // pack id → { v: map version, b: bytes, t: saved at }
let latest = store.get('mapVersion', '');    // newest version published by OpenFreeMap
const saveReg = () => store.set('packs', reg);

/* ---------- is there really a connection? ----------
   The Android app's web view can say "online" with no signal at all, so believe the downloads instead. */
let down = false, probing = 0;
const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
if (APP && real) try { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => real.get.call(navigator) && !down }); } catch {}
async function probe() {
  if (!APP || probing) return; probing = 1;
  let ok = false;
  // two different servers, one after the other: a slow moment (weak signal on the road) is not "offline"
  for (const [u, ms] of [[TILEJSON + '?gpsos-dl=1', 6000], ['https://fisbal.github.io/gps-os/manifest.webmanifest?t=' + Date.now(), 8000]]) {
    try { ok = (await fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(ms) })).ok; } catch {}
    if (ok) break;
  }
  probing = 0;
  if (down === ok) { down = !ok; dispatchEvent(new Event(ok ? 'online' : 'offline')); }
  if (down) setTimeout(probe, 12000);
}

/* ---------- part 1: every map file ---------- */
let ready = null; // the built-in map being unpacked
function builtIn() {
  if (!CAN) return Promise.resolve(false);
  if (reg['world/0/0']) return Promise.resolve(true);
  return ready ||= (async () => {
    const r = await fetch('world/world.pack'); if (!r.ok) throw new Error('world map missing');
    const blob = await r.blob(), p = await PK.parse(blob); // parse checks the file is whole
    await PK.save('world/0/0', blob);
    reg['world/0/0'] = { v: p.v, b: blob.size, t: Date.now() }; saveReg(); return true;
  })().catch(e => { ready = null; console.warn('world map', e); return false; });
}
async function saved(url) { // what this device holds, or null
  if (!CAN) return null;
  const m = url.match(TILE);
  if (m) {
    const id = PK.packFor(+m[1], +m[2], +m[3]);
    if (reg[id]) { const b = await PK.tile(+m[1], +m[2], +m[3]); if (b) return b; }
    else if (id === 'world/0/0' && APP && await builtIn()) { const b = await PK.tile(+m[1], +m[2], +m[3]); if (b) return b; }
  }
  const hit = await caches.match(canon(url)); if (hit) return new Uint8Array(await hit.arrayBuffer());
  if (!m && url.startsWith(OFM)) {
    if (!reg['world/0/0'] && !(APP && await builtIn())) return null;
    const b = await (await PK.pack('world/0/0'))?.get(url); if (b) return b;
    if (/\/fonts\//.test(url)) return new Uint8Array(0); // letters we don't hold: draw the rest of the label
  }
  return null;
}
let kept = 0;
async function keep(url, buf, type) { // no service worker in the apps: remember what was looked at
  try {
    const c = await caches.open('gpsos-tiles-v1'); await c.put(canon(url), new Response(buf, { headers: { 'Content-Type': type || '' } }));
    if (++kept % 300 === 0) { const k = await c.keys(); for (const x of k.slice(0, Math.max(0, k.length - 8000))) await c.delete(x); }
  } catch {}
}
async function net(url, signal, ms) {
  const ctl = new AbortController(), stop = () => ctl.abort(); signal?.addEventListener('abort', stop);
  const t = ms && setTimeout(stop, ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) { const e = new Error('map server ' + r.status); e.status = r.status; throw e; }
    const buf = new Uint8Array(await r.arrayBuffer());
    if (CAN && !navigator.serviceWorker?.controller) keep(url, buf.slice(), r.headers.get('Content-Type'));
    return buf;
  } finally { clearTimeout(t); signal?.removeEventListener('abort', stop); }
}
async function load(url, signal) {
  const m = url.match(TILE), id = m && PK.packFor(+m[1], +m[2], +m[3]), have = id && reg[id];
  // up to date, or a slower device: the copy on the phone at once (older packs are renewed in the background)
  if (have && (have.v === latest || window.gpsPerf?.level)) { const b = await PK.tile(+m[1], +m[2], +m[3]); if (b) return b; }
  let err = null;
  if (navigator.onLine) {
    // a saved copy is waiting: don't hang on a weak signal
    try { return await net(url, signal, have ? 3500 : m ? 20000 : 6000); }
    catch (e) { if (signal?.aborted) throw e; err = e; if (!e.status) probe(); }
  }
  const b = await saved(url); if (b) return b;
  throw err || new Error('Not saved on this device');
}
maplibregl.addProtocol('gpsos', async (p, ctl) => {
  const url = new URL(p.url.replace('gpsos://', 'https://')).href, q = p.type !== 'json' && window.gpsCity && url.match(TILE);
  let b = await load(url, ctl?.signal); if (q && q[1] === '14') b = await gpsCity.fix(+q[2], +q[3], b); // real buildings in the cities already done
  return { data: p.type === 'json' ? JSON.parse(new TextDecoder().decode(b)) : b.byteOffset || b.length !== b.buffer.byteLength ? b.slice().buffer : b.buffer };
});
const transform = url => HOSTS.test(url) ? { url: url.replace('https://', 'gpsos://') } : undefined;
window.gpsWorld = { transform, load, reg, start }; // offline.js calls start()
if (APP) builtIn();

/* ---------- part 2: keep the device's maps complete and fresh ---------- */
function start() {
const map = window.gpsMap, S = window.gpsS || {}; if (!map) return;
const $ = id => document.getElementById(id);
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
const L = (en, f) => (fr() ? f : en);
const mb = n => n >= 1e9 ? gpsDec((n / 1e9).toFixed(1)) + L(' GB', ' Go') : Math.max(0, Math.round(n / 1e6)) + L(' MB', ' Mo');
const cfg = Object.assign({ lands: ['CA', 'US'], streets: 1000, cell: false }, store.get('world', {}));
const saveCfg = () => store.set('world', cfg);
const box = $('worldBox');
if (!CAN) { box.innerHTML = `<p class="muted small">${L('The offline world map needs the app opened from its web link or installed.', 'La carte du monde hors ligne demande d\u2019ouvrir l\u2019appli par son lien web ou de l\u2019installer.')}</p>`; return; }
let lands = {}, small = {}, job = null, note = '', nudge = false, pause = {}, worker = null, seq = 0;
const nameOf = cc => { try { return new Intl.DisplayNames([fr() ? 'fr' : 'en'], { type: 'region' }).of(cc); } catch { return cc; } };

/* ---- where things are ---- */
const mid = (kind, x, y) => { const n = 2 ** PK.LEVELS[kind][0]; return [(x + .5) / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / n))) * 180 / Math.PI]; };
const km = (a, b) => { const r = Math.PI / 180, h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(Math.min(1, h))); };
function anchors() { // you, home, work: the places whose streets matter most
  const out = [], add = p => { if (Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])) out.push(p); };
  if (S.pos) add([S.pos.lng, S.pos.lat]); else add(store.get('lastPos', null));
  add(store.get('home', null));
  for (const p of store.get('places', [])) if (['home', 'work', 'school'].includes(p.kind)) add([p.lng, p.lat]);
  return out;
}
const near = (at, list) => list.reduce((m, a) => Math.min(m, km(a, at)), Infinity);
function roadIds() { const s = new Set(); for (const c of cfg.lands) for (const n of lands[c] || []) s.add(PK.keyOf('roads', n >> 6, n & 63)); return s; }
// a small country you chose (Costa Rica) comes whole: every street, not only the main roads (world/streets.json)
const landStreets = (list = cfg.lands) => list.flatMap(c => (small[c] || []).map(n => PK.keyOf('streets', n >> 10, n & 1023)));
const aroundUsed = () => { const own = new Set(landStreets()); return Object.entries(reg).reduce((s, [k, r]) => s + (k.startsWith('streets') && !own.has(k) ? r.b : 0), 0); };
const landPacks = c => [...(lands[c] || []).map(n => PK.keyOf('roads', n >> 6, n & 63)), ...landStreets([c])];
function streetIds() { // nearest first
  const as = anchors(), ids = new Map(); if (!as.length || !cfg.streets) return [];
  for (const [lng, lat] of as) {
    const n = 1024, cx = (lng + 180) / 360 * n, r = lat * Math.PI / 180, cy = (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n, k = Math.min(24, Math.ceil(300 / (39 * Math.cos(r))));
    for (let x = Math.floor(cx) - k; x <= cx + k; x++) for (let y = Math.floor(cy) - k; y <= cy + k; y++) {
      if (y < 0 || y >= n) continue; const X = (x + n) % n, id = PK.keyOf('streets', X, y); if (!ids.has(id)) ids.set(id, near(mid('streets', X, y), as));
    }
  }
  return [...ids].filter(e => e[1] < 300).sort((a, b) => a[1] - b[1]);
}
const parts = id => { const [kind, x, y] = id.split('/'); return { kind, x: +x, y: +y }; };
const old = id => reg[id] && latest && reg[id].v !== latest;
const held = id => (pause[id] || 0) > Date.now();

/* ---- long trips: the way there is remembered, and its streets are saved, so the trip works with no signal ----
   A trip is kept as a light line (a point every 500 m). Going back home uses the same line the other way. */
const TRIP_MAX = 1500e3; // a drive across a continent would be gigabytes of streets: not saved
let trips = store.get('tripLines', []).filter(t => t.line.length < 3200), shown = null, tripGo = false;
const TRIP_MIN = 15000; // metres: shorter trips are covered by the streets around you
const offLine = (p, line) => line.reduce((m, q) => Math.min(m, km(p, q)), Infinity);
function tripLine(from, to) {
  let best = null, bd = 30;
  for (const t of trips) { const a = offLine(from, t.line), b = offLine(to, t.line); if (a < 15 && b < 15 && a + b < bd) { bd = a + b; best = t.line; } }
  return best;
}
function tripIds(list = trips) {
  const ids = new Set(), at = (p, z) => { const n = 2 ** z, r = p[1] * Math.PI / 180; return [(p[0] + 180) / 360 * n, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n]; };
  for (const { air } of list) for (const [x, y] of air || []) ids.add(PK.keyOf('roads', x, y)); // the land under a flight
  for (const { line } of list) for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(0, i - 1)], b = line[i], n = Math.max(1, Math.ceil(km(a, b) / 2));
    for (let k = 1; k <= n; k++) {
      const p = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], [x, y] = at(p, 10), [rx, ry] = at(p, 6);
      ids.add(PK.keyOf('roads', Math.floor(rx), Math.floor(ry)));
      for (const dx of [0, -.15, .15]) for (const dy of [0, -.15, .15]) ids.add(PK.keyOf('streets', Math.floor(x + dx), Math.floor(y + dy))); // about 4 km each side
    }
  }
  return ids;
}
/* No signal is normal on the road: say something only when the car is on, or heading to, a place that is not saved. */
let gapSaid = 0;
function streetsAt(p) {
  const n = 1024, r = p[1] * Math.PI / 180, x = Math.floor((p[0] + 180) / 360 * n), y = Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n);
  return !!reg[PK.keyOf('streets', x, y)] || (window.gpsOffline?.areas() || []).some(a => p[0] > a.bb[0] && p[0] < a.bb[2] && p[1] > a.bb[1] && p[1] < a.bb[3]);
}
function gapWarn() {
  if (!S.pos || Date.now() - gapSaid < 15 * 60e3) return;
  const me = [S.pos.lng, S.pos.lat], next = [me]; // here, and about 4 km ahead
  if ((S.pos.spd || 0) > 3 && S.pos.hdg != null && !isNaN(S.pos.hdg)) { const h = S.pos.hdg * Math.PI / 180; next.push([me[0] + Math.sin(h) * 4000 / (111320 * Math.cos(me[1] * Math.PI / 180)), me[1] + Math.cos(h) * 4000 / 110540]); }
  const gap = next.findIndex(p => !streetsAt(p)); if (gap < 0) return;
  gapSaid = Date.now();
  window.gpsToast?.(gap ? L('No signal, and the streets ahead are not saved', 'Pas de signal, et les rues plus loin ne sont pas enregistrées') : L('No signal, and the streets here are not saved', 'Pas de signal, et les rues ici ne sont pas enregistrées'), 5000);
}
const tripNext = () => { for (const id of tripIds()) if (!reg[id] && !held(id)) return id; return null; };
function tripShown(r) { // called each time a route is shown
  shown = null;
  if (r && !r.trip && r.dest && r.distance > TRIP_MIN && r.distance < TRIP_MAX && ['car', 'bike', 'foot'].includes(S.mode)) {
    const line = []; for (const p of r.geometry.coordinates) if (!line.length || km(line[line.length - 1], p) >= .5) line.push([+p[0].toFixed(4), +p[1].toFixed(4)]);
    const end = r.geometry.coordinates[r.geometry.coordinates.length - 1]; line.push([+end[0].toFixed(4), +end[1].toFixed(4)]);
    // a new route in the middle of a trip keeps the line it already had, unless it goes another way
    const same = trips.find(t => line.every((p, i) => i % 6 || offLine(p, t.line) < 2)) ;
    if (same) { shown = same; same.t = Date.now(); trips = [same, ...trips.filter(t => t !== same)]; }
    else { shown = { line, t: Date.now() }; trips = [shown, ...trips].slice(0, 6); }
    store.set('tripLines', trips); if (!S.nav) work();
  }
  tripPaint();
}
// a flight (modes.js): the drive after landing is saved before leaving, there may be no signal over there
const way = {
  roads(p) { const n = 64, r = p[1] * Math.PI / 180; return !!reg[PK.keyOf('roads', Math.floor((((p[0] + 540) % 360) / 360) * n), Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n))]; }, // main roads saved here?
  under(arc) { const all = new Set(Object.values(lands).flat()), out = new Map(); for (const p of arc) { const n = 64, r = p[1] * Math.PI / 180, x = Math.floor((((p[0] + 540) % 360) / 360) * n), y = Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n); if (all.has(x * 64 + y)) out.set(x * 64 + y, [x, y]); } return [...out.values()].slice(0, 60); },
  add(coords, arc) {
    if (!coords || coords.length < 3) return null; const line = []; let m = 0;
    coords.forEach((p, i) => { const l = line[line.length - 1]; if (i) m += km(coords[i - 1], p) * 1000; if (!l || i === coords.length - 1 || km(l, p) >= .5) line.push([+p[0].toFixed(4), +p[1].toFixed(4)]); });
    if (m > TRIP_MAX) return null; let t = trips.find(t => line.every(p => offLine(p, t.line) < 2)); if (t) t.t = Date.now(); else t = { line, t: Date.now() };
    if (arc) t.air = way.under(arc); trips = [t, ...trips.filter(x => x !== t)].slice(0, 6); store.set('tripLines', trips); return t;
  },
  state(t) { const ids = [...tripIds([t])], miss = ids.filter(i => !reg[i]), going = job && miss.includes(job.id); return { ok: !miss.length, going: !!going || (tripGo && busy), pct: Math.floor((ids.length - miss.length + (going ? job.p : 0)) / ids.length * 100), mb: Math.max(1, Math.round(miss.length * 1.9)), full: note === 'full' }; },
  save() { tripGo = true; pause = {}; work(); }
};
function tripPaint() {
  let el = $('tripSave');
  if (!shown || !S.route || S.route.trip) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'tripSave'; el.innerHTML = '<p class="muted small" role="status"></p><button type="button" class="wide"></button>';
    el.querySelector('button').addEventListener('click', () => { tripGo = true; pause = {}; work(); tripPaint(); }); $('rFrom').after(el);
  }
  const ids = [...tripIds([shown])], miss = ids.filter(i => !reg[i]), going = job && miss.includes(job.id), pct = Math.floor((ids.length - miss.length + (going ? job.p : 0)) / ids.length * 100);
  el.hidden = false; const p = el.querySelector('p'), b = el.querySelector('button');
  const txt = !miss.length ? L('\u2713 Trip saved: it works with no signal', '\u2713 Trajet enregistré : il marche sans signal')
    : going || (tripGo && busy) ? L(`Saving this trip for no signal: ${pct}%. Keep the app open.`, `Enregistrement du trajet : ${pct} %. Gardez l\u2019appli ouverte.`)
    : note === 'full' ? L('Not enough free space on this device to save this trip.', 'Pas assez d\u2019espace libre pour enregistrer ce trajet.')
    : L('This trip is not fully saved for places with no signal.', 'Ce trajet n\u2019est pas tout enregistré pour les zones sans signal.');
  if (p.textContent !== txt) p.textContent = txt;
  b.hidden = !miss.length || !!going || (tripGo && busy) || !navigator.onLine;
  b.textContent = L(`Save this trip (about ${Math.max(1, Math.round(miss.length * 1.9))} MB)`, `Enregistrer ce trajet (environ ${Math.max(1, Math.round(miss.length * 1.9))} Mo)`);
}

/* what to fetch next: streets right around you, roads outward from you, more world detail, more streets, then what changed */
function next() {
  const as = anchors(), centre = as.length ? as : [[-79, 45]];
  const streets = streetIds(), cap = cfg.streets * 1e6, used = aroundUsed();
  // a country somebody asked for comes before what saves itself: they may be leaving soon (a whole small country even before the streets at home)
  const asked = cs => { for (const c of cs) { const m = landPacks(c).find(id => !reg[id] && !held(id)); if (m) return m; } return null; }, mine = cfg.lands.filter(c => c !== 'CA' && c !== 'US');
  const a1 = asked(mine.filter(c => small[c])); if (a1) return a1;
  const trip = cfg.streets && tripNext(); if (trip) return trip;
  const s1 = streets.find(e => e[1] < 45 && !reg[e[0]] && !held(e[0])); if (s1 && used < cap) return s1[0];
  const roads = [...roadIds()], byNear = ids => ids.map(id => { const p = parts(id); return [id, near(mid(p.kind, p.x, p.y), centre)]; }).sort((a, b) => a[1] - b[1]);
  const a2 = asked(mine); if (a2) return a2;
  const r = byNear(roads.filter(id => !reg[id] && !held(id)))[0]; if (r) return r[0];
  if (/^built-in/.test(reg['world/0/0']?.v) && !held('world/0/0')) return 'world/0/0'; // adds zoom 6 everywhere
  const s2 = streets.find(e => !reg[e[0]] && !held(e[0]));
  if (s2) {
    if (used < cap) return s2[0];
    // storage for streets is full and you moved: let go of the farthest ones
    const safe = new Set([...tripIds(), ...landStreets()]), far = byNear(Object.keys(reg).filter(k => k.startsWith('streets') && !safe.has(k))).pop();
    if (far && far[1] > s2[1] * 1.4 + 40) { drop(far[0]); return s2[0]; }
  }
  if (old('world/0/0') && !held('world/0/0')) return 'world/0/0';
  const o = byNear(Object.keys(reg).filter(k => k !== 'world/0/0' && old(k) && !held(k)))[0]; return o ? o[0] : null;
}
function drop(id) { delete reg[id]; saveReg(); return PK.remove(id); }

/* ---- may we download now? ---- */
const conn = navigator.connection;
function blocked() {
  if (!navigator.onLine) return 'offline';
  if (S.nav || S.free) return 'nav';
  if (nudge || cfg.cell) return '';
  if (conn?.saveData || /cellular|bluetooth|wimax/.test(conn?.type || '')) return 'cell';
  // some phones don't say whether this is Wi-Fi: ask once instead of spending mobile data
  if (/Android|iPhone|iPad/i.test(navigator.userAgent) && !/wifi|ethernet/.test(conn?.type || '')) return 'ask';
  return '';
}
async function room(need) {
  try { const e = await navigator.storage.estimate(); return e.quota - e.usage > need + 400e6; } catch { return true; }
}

/* ---- downloading, one pack at a time, in a worker ---- */
async function getWorker() {
  if (worker) return worker;
  // built from text: the Android app's web view does not serve files to workers
  const src = await Promise.all(['packs.js', 'pack-worker.js'].map(async f => (await fetch(f)).text()));
  worker = new Worker(URL.createObjectURL(new Blob([src.join('\n')], { type: 'text/javascript' })));
  return worker;
}
let tpl = '', checked = 0;
async function check(force) { // did OpenFreeMap publish a new map?
  if (tpl && !force && Date.now() - checked < 3 * 3600e3) return;
  const j = await (await fetch(TILEJSON + '?gpsos-dl=1', { cache: 'no-store' })).json(); tpl = j.tiles[0]; checked = Date.now();
  const v = tpl.match(/planet\/([^/]+)\//)?.[1] || ''; if (v && v !== latest) { latest = v; store.set('mapVersion', v); }
}
async function run(id) {
  const w = await getWorker(), n = ++seq, p = parts(id);
  return new Promise(res => {
    // a worker the system silently killed must not block the queue
    let t; const alive = () => { clearTimeout(t); t = setTimeout(() => { w.terminate(); worker = null; res({ ok: false, error: 'stalled' }); }, 120e3); }; alive();
    job = { id, n, p: 0 };
    w.onmessage = ({ data }) => { if (data.id !== n) return; alive(); if (data.p != null) { job.p = data.p; paint(); return; } clearTimeout(t); res(data); };
    w.onerror = e => { clearTimeout(t); w.terminate(); worker = null; res({ ok: false, error: e.message || 'worker failed' }); };
    w.postMessage({ id: n, ...p, tpl, v: latest, conns: tripGo ? 8 : [10, 4, 2, 2, 2][window.gpsPerf?.level || 0] }); // slower devices save maps gently, so the app stays quick
  });
}
const halt = () => { if (job && worker) worker.postMessage({ stop: job.n }); };
let busy = false;
async function work() {
  if (busy) return; busy = true;
  try {
    if (!await builtIn()) { note = navigator.onLine ? '' : note; }
    while (true) {
      // "Save this trip" was tapped: that trip alone may use mobile data, and go on while driving
      const why = blocked(), only = tripGo && ['cell', 'ask', 'nav'].includes(why); note = why; if (why && !only) break;
      try { await check(); } catch { note = 'offline'; break; }
      const id = tripGo ? tripNext() || (tripGo = false, only ? null : next()) : next(); if (!id) { if (!only) nudge = false; break; }
      if (!await room(id.startsWith('world') ? 60e6 : 40e6)) { note = 'full'; break; }
      paint();
      const r = await run(id); job = null;
      if (r.ok) {
        reg[id] = { v: latest, b: r.size, t: Date.now() }; saveReg(); names = null; PK.forget(id);
        // chosen countries may have changed while this was downloading
        if (id.startsWith('roads') && !roadIds().has(id) && !tripIds().has(id)) await drop(id);
        window.gpsOffline?.resetRouter?.();
      } else if (r.full) { note = 'full'; break; }
      else if (r.error !== 'stopped') pause[id] = Date.now() + 10 * 60e3;
      await new Promise(s => setTimeout(s, 150));
    }
  } catch (e) { console.warn('world map', e); } finally { job = null; busy = false; paint(); askCard(); }
}

/* ---- search by name with no connection ---- */
let names = null;
const fold = s => /^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/* A country saved whole: its towns, beaches, parks and volcanoes are found from anywhere in it. Many villages share a
   name there, and the map gives a famous beach town the same rank as a hamlet, so the one with the most things named
   after it around it comes first ("Santa Teresa" the beach, not one of the ten others). */
const SAME = [['playa', 'playas', 'beach', 'plage'], ['parque', 'park', 'parc', 'nacional', 'national'], ['volcan', 'volcano'], ['aeropuerto', 'airport', 'aeroport', 'internacional', 'international'],
  ['catarata', 'cataratas', 'waterfall', 'waterfalls', 'chute', 'chutes', 'cascada'], ['rio', 'river', 'riviere'], ['laguna', 'lago', 'lake', 'lac'], ['isla', 'island', 'ile'], ['bahia', 'bay', 'baie']];
const GROUP = new Map(SAME.flatMap((l, i) => l.map(w => [w, i]))), LINK = new Set(['de', 'la', 'del', 'el', 'los', 'las', 'the', 'of', 'du', 'des', 'le', 'les']);
const core = t => { const w = [], g = new Set(); for (const x of t.split(/[^a-z0-9]+/)) if (GROUP.has(x)) g.add(GROUP.get(x)); else if (x && !LINK.has(x)) w.push(x); return { c: w.join(' '), g }; };
const SIGHT = new Set(['national_park', 'attraction', 'volcano', 'beach', 'nature_reserve', 'protected_area']);
const known = f => f.l === 'place' || f.l === 'aerodrome_label' || SIGHT.has(f.c);
function landMark(list) { // the names of one square: how many others around carry the same name
  const Q = .045, words = new Map(), cs = list.map(f => core(fold(f.n))); // word -> the names that have it
  cs.forEach((q, i) => { for (const w of new Set(q.c.split(' '))) if (w.length > 2) words.has(w) ? words.get(w).push(i) : words.set(w, [i]); });
  list.forEach((f, i) => {
    if (!known(f) && (f.l === 'transportation_name' || !cs[i].g.size)) return;
    f.s = [cs[i], ...(f.a || []).map(n => core(fold(n)))]; f.p = 0; const c = cs[i].c, w = ' ' + c + ' '; if (c.length < 3) return;
    const rare = c.split(' ').map(x => words.get(x) || []).filter(l => l.length).reduce((a, b) => !a || b.length < a.length ? b : a, null) || [];
    for (const j of rare) if (Math.abs(list[j].y - f.y) < Q && Math.abs(list[j].x - f.x) < Q && (' ' + cs[j].c + ' ').includes(w)) f.p++;
  });
}
const KIND = new Set('hotel hostel hostal cabinas restaurant restaurante soda bar cafe farmacia pharmacy pharmacie gas gasolinera essence super supermercado supermarket epicerie banco bank banque atm cajero hospital hopital clinica clinic parking parqueo'.split(' ')); // a kind of place: the nearest one first, as everywhere
const TOWN = { city: 40, town: 30, village: 18 };
function landSearch(list, t, c) {
  const run = (q, near) => {
    const hits = []; if (q.c.length < 3 || KIND.has(q.c)) return hits;
    for (const f of list) { if (!f.s || (!q.g.size && !known(f))) continue; let top = -99;
      for (const n of f.s) {
        const whole = n.c === q.c; if (!whole && !(q.c.length > 3 && (n.c.startsWith(q.c) || n.c.endsWith(' ' + q.c)))) continue;
        let v = whole ? 40 : 5; for (const g of q.g) v += n.g.has(g) || (g === 0 && f.l === 'place' && f.p > 24) ? 25 : -10; // a beach town is often mapped without "Playa"
        for (const g of n.g) if (!q.g.has(g)) v -= 4; top = Math.max(top, v);
      }
      if (top > -99) hits.push([f, top + Math.min(45, 9 * Math.log2(1 + f.p)) + (f.l === 'place' ? TOWN[f.c] || 10 : f.c === 'national_park' && f.p < 3 ? -20 : known(f) ? 12 : -10) - Math.min(20, km([c.lng, c.lat], [f.x, f.y]) / 15) + (near ? near(f) : 0)]);
    }
    return hits.sort((a, b) => b[1] - a[1]);
  };
  const q = core(t); let hits = run(q); const w = q.c.split(' ');
  if (!hits.length && w.length > 1) { // "San Gerardo de Dota": the last word is the region
    const end = w.pop(), has = f => (' ' + f.k + ' ').replace(/[^a-z0-9]+/g, ' ').includes(' ' + end + ' '); let there = list.filter(f => f.s && known(f) && has(f)); if (!there.length) there = list.filter(has);
    if (there.length) hits = run({ c: w.join(' '), g: q.g }, f => { let d = 99; for (const o of there) d = Math.min(d, km([o.x, o.y], [f.x, f.y])); return d < 25 ? 60 - d : -60; }).filter(h => h[1] > 30);
  }
  const out = []; for (const [f] of hits) if (out.length < 5 && !out.some(o => km([o.x, o.y], [f.x, f.y]) < 3)) out.push(f);
  return out;
}
function besideOf(all, f) { // "Santa Teresa, near Cóbano": which one of the villages with the same name
  let b = null, d = 40; for (const o of all) if (o.l === 'place' && TOWN[o.c] && o.n !== f.n) { const m = km([o.x, o.y], [f.x, f.y]) / (o.c === 'village' ? 1 : 2); if (m < d) { d = m; b = o; } }
  return b && b.n;
}
let namesAt = null; // slower devices keep only the names near you, so they are read again after 40 km
const loadNames = () => { const here = anchors()[0]; if (names && namesAt && here && km(namesAt, here) > 40) names = null; if (!names) namesAt = window.gpsPerf?.level > 1 && here ? here : null; return names ||= readNames(); };
const readNames = async () => {
  const seen = new Map(), out = [];
  // slower devices have little memory: the names near you, plus the cities of the whole world
  const as = window.gpsPerf?.level > 1 ? anchors() : [], close = id => { const p = parts(id); return p.kind === 'world' || near(mid(p.kind, p.x, p.y), as) < (p.kind === 'streets' ? 80 : 600); };
  const own = new Set(landStreets());
  const ids = Object.keys(reg).filter(id => !as.length || own.has(id) || close(id)).sort().reverse(), box = await caches.open(PK.CACHE); // world, then streets, then roads
  const read = async id => { try { const r = await box.match('https://gpsos.local/pack/' + id); return r && await (await PK.parse(await r.blob())).get('names'); } catch { return null; } };
  const ahead = []; for (let i = 0; i < ids.length; i++) { // six files on their way at a time
    while (ahead.length < 6 && i + ahead.length < ids.length) ahead.push(read(ids[i + ahead.length]));
    const id = ids[i], b = await ahead.shift(); if (!b) continue;
    try {
      let l = JSON.parse(new TextDecoder().decode(b)); if (own.has(id)) { landMark(l); if (as.length && !close(id)) l = l.filter(f => f.s); }
      for (const f of l) {
        const k = f.n + '|' + Math.round(f.x * 10) + '|' + Math.round(f.y * 10) + '|' + (f.l === 'place' ? '' : f.c); if (seen.has(k)) { const o = seen.get(k); if (f.s && f.p > (o.p ?? -1)) Object.assign(o, { s: f.s, p: f.p, c: f.c, x: f.x, y: f.y }); continue; } seen.set(k, f); // the world map has the big towns too
        f.k = fold([f.n, ...(f.a || [])].join(' | ')); out.push(f);
      }
    } catch {}
  }
  return out;
};
const BIG = { continent: 0, country: 0, state: 5, province: 5, city: 10, town: 45, village: 80 };
async function search(q, c) {
  // "Jacó Costa Rica": the names on the map do not carry their country
  let t = fold(q).trim(); for (const c of cfg.lands) for (const l of ['en', 'fr']) { const n = fold(new Intl.DisplayNames([l], { type: 'region' }).of(c)); if (t.endsWith(' ' + n) || t.endsWith(',' + n)) t = t.slice(0, -n.length); }
  const words = t.split(/[\s,-]+/).filter(Boolean), hits = []; let here = false; if (!words.length) return [];
  const all = await loadNames(), best = cfg.lands.some(c => small[c]) ? landSearch(all, t, c) : [];
  for (const f of all) {
    if (best.includes(f)) continue;
    if (!words.every(w => f.k.includes(w))) continue;
    const d = km([c.lng, c.lat], [f.x, f.y]), whole = f.k.split(' | ').some(n => n === words.join(' ')), first = f.k.split(' | ').some(n => n.startsWith(words[0]));
    if (whole && (d < 400 || (!f.s && BIG[f.c] < 50))) here = true;
    // near things by distance; far away only the important places, best known first
    const far = d < 150 ? d / 3 : 50 + Math.log10(d / 150) * 30;
    hits.push([f, far + (whole ? 0 : 25) + (first ? 0 : 50) + (f.l === 'place' ? (whole && d < 200 && f.c in BIG ? BIG[f.c] - 110 : BIG[f.c] ?? 90) + Math.min(20, f.r || 20) : d < 60 ? 20 : 120)]);
  }
  const beside = f => { const n = best.includes(f) && f.c !== 'city' && f.c !== 'town' && besideOf(all, f); return n ? L(', near ', ', près de ') + n : ''; };
  hits.sort((a, b) => a[1] - b[1]);
  // still at home, before the trip: a name from around you goes first, unless only the country has that very name
  const away = best.length && km([c.lng, c.lat], [best[0].x, best[0].y]) > 1200, same = away && best[0].s.some(n => n.c === core(t).c) && !here;
  const at = away && !same ? 4 : 0;
  return [...hits.slice(0, at), ...best.map(f => [f]), ...hits.slice(at)].slice(0, 7).map(([f]) => ({ name: f.n, addr: `${f.l === 'transportation_name' ? L('Street', 'Rue') : gpsKind(f.c)}${beside(f)} · ${L('saved map', 'carte enregistrée')}`, lng: f.x, lat: f.y, offline: true, street: f.l === 'transportation_name' }));
}
async function nearest(ll) {
  let best = null, bd = .15; for (const f of await loadNames()) { if (Math.abs(f.y - ll.lat) > .01) continue; const d = km([ll.lng, ll.lat], [f.x, f.y]); if (d < bd) { bd = d; best = f; } } return best;
}

// the closest place of one kind (police, hospital, hotel) on the saved maps, however far the map on screen reaches
async function closest(ok, ll, max) {
  let best = null, bd = max; for (const f of await loadNames()) { if (f.l !== 'poi' || !ok(f.c) || Math.abs(f.y - ll[1]) > max / 110) continue; const d = km(ll, [f.x, f.y]); if (d < bd) { bd = d; best = f; } }
  return best && { n: best.n, c: best.c, at: [best.x, best.y] };
}

/* ---- the panel ---- */
box.innerHTML = `
  <p id="wmHead"></p>
  <progress id="wmBar" max="1" value="0" hidden></progress>
  <p id="wmNow" class="muted small" role="status"></p>
  <button type="button" id="wmGo" class="wide" hidden></button>
  <ul id="wmList" class="offItems"></ul>
  <label class="field"><span id="wmAddL"></span><select id="wmAdd"></select></label>
  <label class="field"><span id="wmStL"></span><select id="wmSt"></select></label>
  <label class="row"><input type="checkbox" id="wmCell"> <span id="wmCellL"></span></label>`;
const count = cc => { const l = landPacks(cc); return [l.filter(id => reg[id]).length, l.length]; };
const day = v => { const m = String(v).match(/(\d{4})(\d\d)(\d\d)/); return m ? new Date(+m[1], m[2] - 1, +m[3]).toLocaleDateString(fr() ? 'fr-CA' : 'en-CA', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; };
function paint() {
  tripPaint();
  const w = reg['world/0/0'], ids = [...roadIds()], got = ids.filter(i => reg[i]).length, st = Object.keys(reg).filter(k => k.startsWith('streets')).length;
  const stale = Object.keys(reg).filter(old).length, whole = landStreets(), missing = ids.length - got + whole.filter(i => !reg[i]).length;
  const land = job && !reg[job.id] && cfg.lands.find(c => landStreets([c]).includes(job.id)), part = land && count(land); // the chosen country being saved
  $('wmHead').innerHTML = `<b>${w ? L('The whole world is on this device', 'Le monde entier est sur cet appareil') : L('Preparing the world map…', 'Préparation de la carte du monde…')}</b>`;
  $('wmBar').hidden = !job; if (job) $('wmBar').value = land ? (part[0] + job.p) / part[1] : ids.length && job.id.startsWith('roads') && missing ? (got + job.p) / ids.length : job.p;
  const p = job && parts(job.id), txt = {
    offline: L('No connection: using your saved maps.', 'Pas de connexion : vos cartes enregistrées servent.'),
    nav: L('Downloads wait until your trip ends.', 'Les téléchargements attendent la fin du trajet.'),
    cell: L('Waiting for Wi-Fi.', 'En attente du Wi-Fi.'),
    ask: L('Connected to Wi-Fi? Tap to save your maps.', 'Connecté au Wi-Fi ? Touchez pour enregistrer vos cartes.'),
    full: L('Not enough free space on this device to save more.', 'Pas assez d\u2019espace libre sur cet appareil.')
  };
  const upd = job && reg[job.id];
  $('wmNow').textContent = job ? (land ? L(`Saving every street of ${nameOf(land)}: ${Math.floor((part[0] + job.p) / part[1] * 100)}%. Keep the app open.`, `Enregistrement de toutes les rues (${nameOf(land)}) : ${Math.floor((part[0] + job.p) / part[1] * 100)} %. Gardez l\u2019appli ouverte.`) : upd ? L('Updating to the newest map…', 'Mise à jour vers la carte la plus récente…') : p.kind === 'streets' ? L('Saving the streets around you…', 'Enregistrement des rues autour de vous…') : p.kind === 'world' ? L('Adding detail to the world map…', 'Ajout de détails à la carte du monde…') : L(`Saving main roads: ${got} of ${ids.length} areas`, `Grandes routes : ${got} zones sur ${ids.length}`))
    : (missing || stale || note === 'full' || note === 'offline') && txt[note] ? txt[note]
    : w && latest && !missing && !stale ? L(`Up to date. Map of ${day(latest)}. New maps are fetched by themselves.`, `À jour. Carte du ${day(latest)}. Les nouvelles cartes arrivent toutes seules.`) : '';
  $('wmGo').hidden = !!job || !(missing || stale) || !['cell', 'ask'].includes(note);
  $('wmGo').textContent = missing ? L('Download now', 'Télécharger maintenant') : L('Update now', 'Mettre à jour maintenant');
  $('wmList').innerHTML = cfg.lands.map(cc => { const [a, b] = count(cc); return `<li data-cc="${cc}"><div><b></b><small>${b && a === b ? small[cc] ? L('Every street and place saved, with offline directions', 'Toutes les rues et tous les lieux enregistrés, avec itinéraires hors ligne') : L('Main roads, cities and towns saved', 'Grandes routes, villes et villages enregistrés') : L(`${b ? Math.floor(a / b * 100) : 0}% saved`, `${b ? Math.floor(a / b * 100) : 0} % enregistré`)}</small></div><button type="button" class="ghost">${L('Remove', 'Retirer')}</button></li>`; }).join('')
    + `<li><div><b>${L('Streets around you', 'Rues autour de vous')}</b><small>${st > whole.filter(i => reg[i]).length ? L(`${mb(aroundUsed())} saved, with offline directions`, `${mb(aroundUsed())} enregistrés, avec itinéraires hors ligne`) : L('Not saved yet', 'Pas encore enregistrées')}</small></div></li>`;
  for (const li of $('wmList').querySelectorAll('[data-cc]')) li.querySelector('b').textContent = nameOf(li.dataset.cc);
}
function labels() {
  $('wmAddL').textContent = L('Add', 'Ajouter'); $('wmStL').textContent = L('Streets', 'Rues'); $('wmCellL').textContent = L('Download on mobile data too', 'Télécharger aussi en données mobiles');
  $('wmAdd').setAttribute('aria-label', L('Add a country', 'Ajouter un pays'));
  $('wmSt').innerHTML = [[0, L('Off', 'Non')], [500, L('Up to 500 MB', 'Jusqu\u2019à 500 Mo')], [1000, L('Up to 1 GB', 'Jusqu\u2019à 1 Go')], [3000, L('Up to 3 GB', 'Jusqu\u2019à 3 Go')], [8000, L('Up to 8 GB', 'Jusqu\u2019à 8 Go')]].map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  $('wmSt').value = String(cfg.streets); $('wmCell').checked = cfg.cell;
  const opts = Object.keys(lands).filter(c => !cfg.lands.includes(c)).map(c => [c, nameOf(c)]).sort((a, b) => a[1].localeCompare(b[1], fr() ? 'fr' : 'en'));
  $('wmAdd').replaceChildren(new Option(L('Choose a country…', 'Choisir un pays…'), ''), ...opts.map(([c, n]) => new Option(n, c)));
  paint();
}
$('wmAdd').addEventListener('change', e => { const c = e.target.value; if (!c) return; cfg.lands.push(c); saveCfg(); labels(); if (['ask', 'cell'].includes(blocked())) note = blocked(); work(); paint(); });
$('wmList').addEventListener('click', async e => {
  const b = e.target.closest('button'), cc = b?.closest('li').dataset.cc; if (!cc) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = L('Sure?', 'Sûr ?'); return; }
  cfg.lands = cfg.lands.filter(c => c !== cc); saveCfg(); const keepIds = new Set([...roadIds(), ...tripIds(), ...landStreets(), ...streetIds().map(e => e[0])]), gone = new Set(landStreets([cc]));
  for (const k of Object.keys(reg)) if ((k.startsWith('roads') || gone.has(k)) && !keepIds.has(k)) await drop(k);
  names = null; labels();
});
$('wmSt').addEventListener('change', async e => {
  cfg.streets = +e.target.value; saveCfg(); const as = anchors(), mine = new Set([...(cfg.streets ? tripIds() : []), ...landStreets()]), ids = Object.keys(reg).filter(k => k.startsWith('streets') && !mine.has(k)).sort((a, b) => { const p = parts(a), q = parts(b); return near(mid('streets', q.x, q.y), as) - near(mid('streets', p.x, p.y), as); });
  while (ids.length && aroundUsed() > cfg.streets * 1e6) await drop(ids.shift());
  names = null; paint(); work();
});
$('wmCell').addEventListener('change', e => { cfg.cell = e.target.checked; saveCfg(); if (!cfg.cell && blocked() === 'cell') halt(); work(); });
$('wmGo').addEventListener('click', () => { nudge = true; work(); });
$('btnLayers')?.addEventListener('click', labels);

/* ---- phones that hide whether this is Wi-Fi: one question on the map, not again for 3 days after "Later" ---- */
function askCard() {
  let c = $('wmAsk'); const need = [...roadIds(), ...landStreets()].filter(i => !reg[i]).length, stale = Object.keys(reg).filter(old).length;
  const show = note === 'ask' && !S.nav && !S.free && !S.route && !S.place && !document.body.classList.contains('plSmartOn') && (need || stale) && Date.now() > store.get('worldLater', 0);
  if (!show) { c?.remove(); return; } if (c) return;
  c = document.createElement('div'); c.id = 'wmAsk'; c.className = 'card'; c.setAttribute('role', 'dialog');
  c.innerHTML = `<b></b><p class="small"></p><div class="btnrow"><button type="button" class="primary"></button><button type="button" class="ghost"></button></div>`;
  c.querySelector('b').textContent = L('Are you on Wi-Fi?', 'Êtes-vous en Wi-Fi ?');
  c.querySelector('p').textContent = need ? L('Save your maps so they work with no signal. Canada and the US take about 350 MB, plus the streets around you.', 'Enregistrez vos cartes pour qu\u2019elles marchent sans signal. Le Canada et les États-Unis prennent environ 350 Mo, plus les rues autour de vous.') : L('A newer map is out. Update your saved maps now?', 'Une carte plus récente est sortie. Mettre vos cartes à jour ?');
  const [yes, no] = c.querySelectorAll('button'); yes.textContent = need ? L('Save maps', 'Enregistrer') : L('Update', 'Mettre à jour'); no.textContent = L('Later', 'Plus tard');
  yes.addEventListener('click', () => { c.remove(); note = ''; nudge = true; work(); });
  no.addEventListener('click', () => { store.set('worldLater', Date.now() + 3 * 864e5); c.remove(); });
  document.body.append(c);
}

/* ---- when ---- */
const again = () => { // squares that failed while offline are asked for again
  for (const id of ['openmaptiles', 'ne2_shaded']) try { if (map.getSource(id)) map.refreshTiles(id); } catch {}
};
addEventListener('online', () => { again(); setTimeout(work, 4000); });
addEventListener('offline', () => { halt(); paint(); });
conn?.addEventListener?.('change', () => { nudge = false; if (blocked() === 'cell') halt(); else setTimeout(work, 3000); });
setInterval(() => { if ((S.nav || S.free) && !tripGo) { halt(); $('wmAsk')?.remove(); } else work(); }, 60e3);
Promise.all(['countries', 'streets'].map(f => fetch(`world/${f}.json`).then(r => r.json()))).then(([a, b]) => { lands = a; small = b; names = null; labels(); if (landStreets().some(i => reg[i])) setTimeout(() => { if (!S.nav) loadNames(); }, 12000); }).catch(() => {}).finally(() => setTimeout(async () => { try { await navigator.storage?.persist?.(); } catch {} work(); }, store.get('packs', null) ? 8000 : 4000));
labels();
Object.assign(window.gpsWorld, { saved: streetsAt, names: () => loadNames(), way, gapWarn, tripLine, tripShown, search, nearest, closest, work, next, cfg, check: () => check(true).then(work), blocked, hasStreets: () => Object.keys(reg).some(k => k.startsWith('streets')), state: () => ({ job, note, busy, latest }) });
}
})();
