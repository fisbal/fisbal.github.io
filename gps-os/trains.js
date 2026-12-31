/* GPS OS real trains near you, for drivers: VIA Rail (Canada), Amtrak and Brightline (USA).
   Live positions: Amtraker API (amtraker.com), Open Data Commons Attribution License 1.0: its name stands on every label.
   Rules
   - Only reported positions. No timetable trains, and nothing is ever said when no train is known: freight trains publish no
     positions at all, so an empty track on this map means nothing. The card says so.
   - A report is about a minute old when it gets here. Up to 2 min 30 s old, the train moves on along its real track at its reported speed
     (3D, "about here"). Older, it is only a pale label where it was seen, with its age; after 12 min it goes.
   - VIA lists trains that have not left (or have arrived) at their station with the time of the question: those are not positions.
   - Data: the whole list (90 kB) only as often as the closest train could get near; then only that train, every 30 s.
   - Heat: the slow picture levels get the label only; a 3D train asks for new pictures only while it is on the screen.
   window.gpsTrains; the 3D train is drawn by car3d.js, its track comes from train.js. */
(() => {
'use strict';
const S = window.gpsS, map = window.gpsMap; if (!S || !map || !window.maplibregl) return;
const L = window.gpsL || (a => a), $ = id => document.getElementById(id);
const API = 'https://api.amtraker.com/v3/trains', NEAR = 15e3, LIVE = 150e3, OLD = 12 * 60e3, KY = 110540;
const AREA = ([x, y]) => x > -141 && x < -52 && y > 24 && y < 60; // Canada and the USA; Costa Rica has no live trains to ask for
const kx = lat => Math.cos(lat * Math.PI / 180) * 111320, dist = (a, b) => Math.hypot((b[0] - a[0]) * kx((a[1] + b[1]) / 2), (b[1] - a[1]) * KY);
let on = true; try { on = localStorage.getItem('gpsos.trains') !== 'false'; } catch {}
const all = new Map(), near = []; // the trains around, and those drawn in 3D now
let nextAll = 0, busy = false, fails = 0, open = null;

function read(t, now) {
  const at = [+t.lon, +t.lat], stamp = t.updatedAt || '', got = Date.parse(t.provider === 'Amtrak' ? t.lastValTS || stamp : stamp);
  if (t.trainState !== 'Active' || !at[0] || !at[1] || !got || now - got > OLD || (t.provider === 'Via' && /\.\d+Z?$/.test(stamp))) return null;
  const dirs = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
  return { id: t.trainID, num: String(t.trainNumRaw || t.trainNum).replace(/^\D+/, ''), who: { Via: 'VIA', Amtrak: 'Amtrak' }[t.provider] || t.provider, to: t.destName || '', at, v: Math.max(0, +t.velocity || 0) * 0.44704, h: dirs[t.heading] ?? null, t: Math.min(got, now) };
}
function put(n) {
  const o = all.get(n.id); if (o && o.t >= n.t) return;
  if (o) { const d = dist(o.at, n.at); if (d > 60) n.h = (Math.atan2((n.at[0] - o.at[0]) * kx(n.at[1]), (n.at[1] - o.at[1]) * KY) * 180 / Math.PI + 360) % 360; else if (o.h != null) n.h = o.h;
    n.el = o.el; n.mk = o.mk; n.was = o.show; }
  all.set(n.id, n);
}
async function ask(url) { const c = new AbortController(), k = setTimeout(() => c.abort(), 15e3); try { const r = await fetch(url, { signal: c.signal, cache: 'no-store' }); if (!r.ok) throw r.status; return Object.values(await r.json()).flat(); } finally { clearTimeout(k); } }
const me = () => S.pos && [S.pos.lng, S.pos.lat];
const wanted = () => on && !document.hidden && navigator.onLine && S.pos && S.mode !== 'plane' && AREA(me());
let lastOne = 0;
async function look() {
  const now = Date.now(), p = me(); busy = true;
  try {
    if (now >= nextAll) {
      let far = 4e5; const seen = new Set();
      for (const raw of await ask(API)) { const n = read(raw, Date.now()); if (!n) continue; const d = dist(p, n.at); far = Math.min(far, d); if (d < NEAR * 1.6) { put(n); seen.add(n.id); } }
      for (const [id, t] of all) if (!seen.has(id)) drop(t);
      // 75 m/s = a fast train and a fast car towards each other
      nextAll = Date.now() + Math.max(120e3, Math.min(900e3, (far - NEAR) / 75 * 1000)); lastOne = Date.now();
    } else for (const t of [...all.values()].filter(t => dist(p, t.at) < NEAR).slice(0, 4)) { const r = await ask(API + '/' + encodeURIComponent(t.id)), n = r[0] && read(r[0], Date.now()); if (n) put(n); lastOne = Date.now(); }
    fails = 0;
  } catch { fails = Math.min(6, fails + 1); lastOne = Date.now(); nextAll = Math.max(nextAll, Date.now() + 30e3 * 2 ** fails); }
  busy = false;
}
function drop(t) { t.mk?.remove(); all.delete(t.id); const i = near.indexOf(t); if (i >= 0) near.splice(i, 1); if (open === t.id) close(); }

/* ---------- where it is about now ---------- */
// measured on seven VIA trains (2026-12-31): the steady speed is off by about 170 m usually, 500 m at worst in 9 cases of 10
const ahead = (t, now) => t.v * Math.min(LIVE, now - t.t) / 1000;
function path(t) {
  if (t.path?.all || !window.gpsTrain?.other || performance.now() - (t.tried || -1e9) < 1200) return t.path; t.tried = performance.now();
  return (t.path = gpsTrain.other(t.at, t.h, Math.max(1500, t.v * 170)) || t.path);
}
function place(t, cars) {
  const Q = path(t); if (!Q) return null; const now = Date.now(); let d = ahead(t, now);
  if (t.was) { const m = where(Q, t.was); t.gap = m == null ? 0 : m - d; t.was = null; t.gapAt = now; } // a new report: slide to it, no jump
  if (t.gap && Math.abs(t.gap) < 1500) d += t.gap * Math.exp(-(now - t.gapAt) / 5000);
  const r = gpsTrain.otherPose(Q, Math.max(0, d), cars); t.show = r.pt; return r;
}
function where(Q, p) { let b = 1e9, s = null; for (let i = Q.nb; i < Q.c.length; i++) { const d = dist(p, Q.c[i]); if (d < b) { b = d; s = Q.cum[i] - Q.cum[Q.nb]; } } return b < 400 ? s : null; }

/* ---------- on the map ---------- */
const age = ms => ms < 100e3 ? Math.max(10, Math.round(ms / 10e3) * 10) + ' s' : Math.round(ms / 60e3) + ' min';
function label(t, now) {
  if (!t.el) { const b = t.el = document.createElement('button'); b.type = 'button'; b.className = 'trainTag'; b.innerHTML = '<b></b><small></small>'; b.addEventListener('click', e => { e.stopPropagation(); show(t.id); }); t.mk = new maplibregl.Marker({ element: b, anchor: 'bottom', offset: [0, -26] }); }
  const old = now - t.t > LIVE, [b, s] = t.el.children, set = (e, x) => { if (e.textContent !== x) e.textContent = x; };
  set(b, `🚆 ${t.who} ${t.num}`); set(s, (old ? L(`seen here ${age(now - t.t)} ago`, `vu ici il y a ${age(now - t.t)}`) : L('live, about here', 'en direct, à peu près ici')) + ' · Amtraker'); t.el.classList.toggle('old', old);
  const at = !old && t.show || t.at; t.mk.setLngLat(at); if (!t.mk._map) t.mk.addTo(map);
}
let card = null;
function show(id) {
  const t = all.get(id); if (!t) return; open = id;
  if (!card) { card = document.createElement('div'); card.id = 'trainCard'; card.className = 'card'; document.body.appendChild(card); card.addEventListener('click', e => { if (e.target.closest('button')) close(); }); }
  const p = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; }, a = p('a', 'Amtraker'); a.href = 'https://amtraker.com'; a.target = '_blank'; a.rel = 'noopener';
  const src = p('p', L('Positions: ', 'Positions : ')); src.className = 'muted small'; src.append(a, ' (ODC-By 1.0)');
  const x = p('button', '✕'); x.type = 'button'; x.setAttribute('aria-label', L('Close', 'Fermer'));
  card.replaceChildren(x, p('h3', `🚆 ${t.who} ${t.num}` + (t.to ? ' → ' + t.to : '')), p('p', Math.round(t.v * 3.6) + ' km/h · ' + L(`reported ${age(Date.now() - t.t)} ago`, `signalé il y a ${age(Date.now() - t.t)}`)),
    p('p', L('The place is an estimate and can be wrong by hundreds of metres. Freight trains and many others are never shown. At a crossing, trust only the signals and your eyes.', 'La position est une estimation et peut être fausse de plusieurs centaines de mètres. Les trains de marchandises et bien d’autres ne sont jamais affichés. Au passage à niveau, fiez-vous seulement aux signaux et à vos yeux.')), src);
  card.hidden = false;
}
function close() { open = null; if (card) card.hidden = true; }

function tick() {
  if (!wanted()) { if (all.size && (!on || !S.pos || S.mode === 'plane')) for (const t of [...all.values()]) drop(t); near.length = 0; return; }
  const now = Date.now(), p = me(), aboard = !!window.gpsTrain?.aboard?.(), c = map.getCenter(), z = map.getZoom(), mid = [c.lng, c.lat];
  if (!busy && (now >= nextAll || (now - lastOne > 30e3 && [...all.values()].some(t => dist(p, t.at) < NEAR)))) look();
  near.length = 0; let moving = false;
  for (const t of [...all.values()]) {
    if (now - t.t > OLD) { drop(t); continue; }
    const live = now - t.t <= LIVE; if (live) place(t, [[0, 8]]);
    const at = live && t.show || t.at;
    if (z < 9 || (aboard && dist(p, at) < 2500)) { t.mk?.remove(); if (t.mk) t.mk._map = null; continue; } // on board, your own train is already there
    const see = z > 14.2 && dist(mid, at) < 2500 && live && !((window.gpsPerf?.level || 0) > 1) && !!path(t);
    if (see) { t.place = place.bind(null, t); t.pt = at; near.push(t); if (t.v > 1 && map.getBounds().contains(at)) moving = true; }
    label(t, now);
  }
  if (near.length || had) map.triggerRepaint(); had = near.length;
  clearInterval(anim); if (moving) { const gap = window.gpsPerf?.level ? 160 : 80; anim = setInterval(() => { if (!document.hidden) map.triggerRepaint(); }, gap); }
}
let anim = 0, had = 0;
setInterval(tick, 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearInterval(anim); });

/* ---------- the switch, under the map layers ---------- */
const row = $('optBuildings')?.closest('label');
if (row) { const l = document.createElement('label'); l.className = 'row'; const i = document.createElement('input'); i.type = 'checkbox'; i.id = 'optTrains'; i.checked = on; l.append(i, ' ' + L('Real trains passing by (VIA Rail, Amtrak)', 'Vrais trains qui passent (VIA Rail, Amtrak)')); row.after(l);
  i.addEventListener('change', () => { on = i.checked; try { localStorage.setItem('gpsos.trains', on); } catch {} if (on) nextAll = 0; tick(); }); }
const css = document.createElement('style');
css.textContent = `.trainTag{display:flex;flex-direction:column;align-items:center;gap:0;padding:3px 9px;border:1px solid #d9b45a;border-radius:10px;background:rgba(12,16,26,.88);color:#fff;font:600 12px/1.25 system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.trainTag small{font-weight:500;font-size:10.5px;color:#cfd6e6}.trainTag.old{opacity:.72;border-color:#8b93a7}
#trainCard{position:fixed;z-index:60;left:50%;top:50%;transform:translate(-50%,-50%);width:min(330px,calc(100vw - 32px));padding:14px 16px}#trainCard[hidden]{display:none}#trainCard h3{margin:0 34px 6px 0}#trainCard p{margin:6px 0}#trainCard button{position:absolute;right:8px;top:8px;width:36px;height:36px;border-radius:50%}`;
document.head.appendChild(css);
window.gpsTrains = { near, all, read, put, look, ahead, get next() { return nextAll; } };
})();
