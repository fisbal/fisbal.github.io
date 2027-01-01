/* Kelali OS · the app on your watch
   Talks to the Wear OS app (factory/gps-watch) through the Android shell's MBWear bridge: the next turn once a second,
   the line of the route, the map pieces around you (from the maps saved on the phone), and what the watch asks:
   home, work, places nearby, a place said out loud, sound, end. Without the bridge or a watch this file does nothing. */
(() => {
const S = window.gpsS, B = window.MBWear, map = window.gpsMap; if (!S || !B) return;
const $ = id => document.getElementById(id), L = (en, fr) => gpsL(en, fr);
const txt = id => ($(id) && !$(id).hidden ? $(id).textContent.trim() : '');
const send = (path, o) => { try { B.send('/k/' + path, JSON.stringify(o)); } catch {} };
const say = t => send('msg', { t });
const lang = () => L('en', 'fr');
const dist = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180) * 111320; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110540); };
const fmt = m => m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 10000 ? 0 : 1)) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T = { id: 0, geo: null, was: false, last: '', at: 0, from: 0, gone: 0, p: null, busy: 0 };

/* ---------- the trip ---------- */
function live(force) {
  const nav = !!(S.nav && S.route?.steps?.length);
  if (nav && !T.was) { T.from = Date.now(); T.gone = 0; T.p = null; }
  if (!nav) { if (T.was) { T.was = false; T.last = ''; T.geo = null; send('done', {}); } if (force) send('live', { nav: false, lang: lang(), ...here() }); return; }
  T.was = true;
  if (S.route.geometry !== T.geo) { T.geo = S.route.geometry; T.id = Date.now().toString(36); }
  if (S.pos && !S.pos.est) { const q = [S.pos.lng, S.pos.lat]; if (!T.p) T.p = q; else { const d = dist(T.p, q); if (d > 8) { T.gone += d; T.p = q; } } }
  const r = S.route, i = Math.min(S.stepIdx ?? 1, r.steps.length - 1), st = r.steps[i], prev = r.steps[i - 1], nx = r.steps[i + 1], m = st.maneuver || {};
  const d = Math.round(window.gpsToTurn?.(r, i) ?? 0);
  const o = { nav: true, lang: lang(), mode: S.mode, snd: !!S.voice, ...here(), id: T.id, i, t: m.type || '', m: m.modifier || '', ds: txt('hudDist'), d, leg: Math.round(prev?.distance || 0),
    r: txt('hudRoad') === L('Start', 'Départ') ? '' : txt('hudRoad'), tw: txt('hudToward'), eta: txt('hudArr'), km: txt('hudKm') && txt('hudKm') + ' km' };
  if (S.toStep?.secs != null) o.s = Math.round(S.toStep.secs);
  if (nx && st.distance < 400) { o.nm = nx.maneuver?.type === 'arrive' ? 'arrive' : nx.maneuver?.modifier || 'straight'; o.nd = fmt(st.distance); }
  // nothing new: a sign of life every 4 s is enough, the watch calls the phone out of reach after 12
  const s = JSON.stringify(o), now = Date.now(); if (!force && s === T.last && now - T.at < 4000) return;
  T.last = s; T.at = now; send('live', o);
}
function here() { const p = S.pos; return p ? { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6), h: Math.round(S.heading ?? p.hdg ?? 0), kmh: Math.round((p.spd || 0) * 3.6) } : {}; }
// a trip that begins opens the app on the watch by itself; a watch that is closed can't say ready, so this is told every time
let told = '';
function begin() {
  const id = S.nav && S.route?.steps?.length ? told || Date.now().toString(36) : '';
  if (id !== told) { told = id; B.trip?.(id); }
}
setInterval(() => { try { begin(); } catch {} try { if (B.ready()) live(); } catch {} }, 1000);

/* The line, with the points a watch can't show left out (within 2 m; more on a very long trip), as an encoded polyline. */
function thin(c, tol) {
  const keep = new Uint8Array(c.length), todo = [[0, c.length - 1]]; keep[0] = keep[c.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(); let far = 0, at = 0;
    const k = Math.cos(c[a][1] * Math.PI / 180) * 111320, bx = (c[b][0] - c[a][0]) * k, by = (c[b][1] - c[a][1]) * 110540, n = bx * bx + by * by;
    for (let i = a + 1; i < b; i++) { const x = (c[i][0] - c[a][0]) * k, y = (c[i][1] - c[a][1]) * 110540, t = n ? Math.max(0, Math.min(1, (x * bx + y * by) / n)) : 0, e = Math.hypot(x - t * bx, y - t * by); if (e > far) { far = e; at = i; } }
    if (far > tol) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return c.filter((_, i) => keep[i]);
}
function encode(c) {
  let s = '', la = 0, lo = 0; const put = v => { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 32) { s += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } s += String.fromCharCode(v + 63); };
  for (const p of c) { const a = Math.round(p[1] * 1e5), o = Math.round(p[0] * 1e5); put(a - la); put(o - lo); la = a; lo = o; }
  return s;
}
function trip() {
  const c = S.route?.geometry?.coordinates; if (!S.nav || !(c?.length > 1)) return;
  let g, tol = 2; do { g = encode(thin(c, tol)); tol *= 2; } while (g.length > 60000 && tol < 5000);
  send('trip', { id: T.id, g });
}

/* ---------- one piece of the map ---------- */
async function tile(x, y) {
  if (!(x >= 0 && y >= 0 && x < 16384 && y < 16384) || T.busy > 3) return;
  T.busy++;
  try {
    const tpl = map.getSource('openmaptiles')?.tiles?.[0]?.replace('gpsos://', 'https://') || 'https://tiles.openfreemap.org/planet/_/{z}/{x}/{y}.pbf';
    let b = await window.gpsWorld.load(tpl.replace('{z}', 14).replace('{x}', x).replace('{y}', y), AbortSignal.timeout?.(15000));
    if (window.gpsCity) b = await gpsCity.fix(x, y, b); // the same checked houses as on the phone
    b = new Uint8Array(b); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    B.tile(x, y, btoa(s));
  } catch (e) { console.warn('watch tile', x, y, e); } finally { T.busy--; }
}

/* ---------- what the watch asks ---------- */
let found = [], asked = 0;
async function place() { // where the person is, asked for if the phone does not know yet
  if (!S.pos) $('btnLocate')?.click();
  for (let i = 0; i < 40 && !S.pos; i++) await sleep(250);
  return S.pos ? [S.pos.lng, S.pos.lat] : null;
}
async function go(d) {
  const my = ++asked;
  if (!(await place())) return say(L('Turn on location on your phone', 'Activez la position sur votre téléphone'));
  window.gpsNearby?.close(); window.gpsSafety?.close(); window.gpsPlaces?.close();
  if (S.route) window.gpsEndRoute();
  await window.gpsRouteTo({ name: d.name, addr: d.addr || '', lng: d.lng, lat: d.lat });
  if (my !== asked) return;
  if (!S.route) return say(L('No way found', 'Aucun chemin trouvé'));
  if (!S.nav) $('btnGo').click();
  await sleep(600);
  if (S.nav) live(true); else if (my === asked) say(L('Look at your phone to go on', 'Continuez sur votre téléphone'));
}
function offer(t, list) {
  const me = S.pos ? [S.pos.lng, S.pos.lat] : null;
  found = list.slice(0, 12);
  send('list', { t, l: found.map(f => ({ n: f.name, s: [me && fmt(dist(me, [f.lng, f.lat])), f.town].filter(Boolean).join(' · '), k: f.kind || '', la: f.lat, lo: f.lng })) });
}
const USEFUL = new Set('restaurant fast_food food_court cafe bakery ice_cream bar pub supermarket grocery convenience pharmacy fuel bank atm hospital clinic police station bus_station hotel hostel motel museum park'.split(' '));
async function near() {
  const me = await place(); if (!me) return say(L('Turn on location on your phone', 'Activez la position sur votre téléphone'));
  let g = { list: [], miss: true }; for (const r of [500, 2000]) { g = await window.gpsScout.names(me, r).catch(() => ({ list: [], miss: true })); g.list = g.list.filter(f => f.l === 'poi' && USEFUL.has(f.c)); if (g.list.length > 4) break; }
  // the closest of each kind first, so three cafés do not hide the pharmacy
  const n = {}, l = g.list.map(f => ({ f, k: (n[f.c] = (n[f.c] || 0) + 1) })).filter(o => o.k < 4).sort((a, b) => a.k - b.k || a.f.d - b.f.d).slice(0, 12).sort((a, b) => a.f.d - b.f.d);
  offer(L('Nearby', 'Autour'), l.map(({ f }) => ({ name: f.n, kind: f.c, lng: f.at[0], lat: f.at[1] })));
}
const saved = k => (k === 'home' ? window.gpsPlaces?.home() : window.gpsPlaces?.all().find(p => p.kind === k));
function own(k) {
  const p = saved(k); if (p) return go({ name: window.gpsPlaces.title(p), addr: p.addr, lng: p.lng, lat: p.lat });
  say(k === 'home' ? L('Home is not saved yet. Add it in My places on your phone.', 'La maison n’est pas enregistrée. Ajoutez-la dans Mes lieux sur votre téléphone.') : L('Work is not saved yet. Add it in My places on your phone.', 'Le travail n’est pas enregistré. Ajoutez-le dans Mes lieux sur votre téléphone.'));
}
async function spoken(q) {
  const my = ++asked;
  q = String(q).slice(0, 120).trim().replace(/^(please |can you |ok )?(take|bring|drive|walk) me to (the )?|^(go|navigate|directions?) to (the )?|^(am[eè]ne|emm[eè]ne|conduis)[- ](moi|nous) (à|au|chez)( la| l['’])? ?|^(aller|va|itinéraire (pour|vers)) (à|au|chez)?( la| l['’])? ?/i, '').trim();
  if (/^(home|(la |à la )?maison|chez moi)$/i.test(q)) return own('home');
  if (/^(work|(le |mon )?(travail|bureau))$/i.test(q)) return own('work');
  if (!q) return say(L('I did not hear a place', 'Je n’ai pas entendu de lieu'));
  const me = await place(), c = me ? { lng: me[0], lat: me[1] } : map.getCenter();
  let l = (window.gpsPlaces?.match(q) || []).map(p => ({ name: p.name, town: '', lng: p.lng, lat: p.lat }));
  try {
    if (!navigator.onLine) throw 0;
    const j = await (await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}&lang=${lang()}`, { signal: AbortSignal.timeout(6000) })).json();
    l = l.concat((j.features || []).map(f => { const p = f.properties; return { name: p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || q, town: p.city || p.town || p.village || p.county || '', kind: p.osm_value, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }; }));
  } catch { l = l.concat((await window.gpsOffline?.search(q, c).catch(() => []) || []).map(r => ({ name: r.name, town: String(r.addr || '').split(',')[0], lng: r.lng, lat: r.lat }))); }
  if (my === asked) offer(q, l);
}
window.__mbWear = j => {
  const c = j?.c;
  if (c === 'hello') return live(true);
  if (c === 'trip') return trip();
  if (c === 'tile') return tile(+j.x, +j.y);
  if (c === 'sound') { if (!!S.voice !== !!j.on) $('hudMute').click(); return; }
  if (c === 'end') { asked++; if (S.nav) window.gpsEndRoute(); T.was = true; return live(); }
  // a new trip can only begin with the app open: Android does not let a hidden app start following the position
  if (document.hidden && !S.nav) return say(L('Open Kelali OS on your phone first', 'Ouvrez d’abord Kelali OS sur votre téléphone'));
  send('ok', {});
  const oops = () => say(L('That did not work. Try again.', 'Cela n’a pas marché. Réessayez.'));
  if (c === 'home' || c === 'work') return Promise.resolve(own(c)).catch(oops);
  if (c === 'near') return near().catch(oops);
  if (c === 'say') return spoken(j.q).catch(oops);
  if (c === 'go' && found[j.i]) return go(found[j.i]).catch(oops);
};
window.gpsWear = { arrived(r, door) {
  if (!T.was) return; T.was = false; T.last = ''; T.geo = null;
  const min = Math.max(1, Math.round((Date.now() - T.from) / 60e3));
  send('done', { arrived: true, r: String(r.dest?.name || '').split(',')[0], s: door || '', d: `${fmt(T.gone)} · ${min >= 60 ? Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') : min + ' min'}` });
} };
})();
