/* GPS OS shared road speeds: drivers who choose it tell each other how fast the roads go, for places no traffic service covers.
   NOT OPEN: while OPEN is false nothing is shown, asked or sent, except on a phone chosen for the test: five taps on the title "Drive
   report" in the settings show the choice there (five more taps hide it and turn it off). OPEN becomes true only when the owner of the
   app says yes.
   Even then it stays off on each device until its driver turns it on. What leaves the device is one small note at a time:
     {"v":1,"p":[-71.2437,46.8012],"d":90,"s":45,"t":29870150}
     p = a place on the road, d = the way the road runs there (to 10°), s = speed (to 5 km/h), t = minutes, to 5 minutes
   - No name, account, device number, trip number or path. Each note goes alone, at a random moment, so two notes can't be told to be of one car.
   - The first and last part of each trip, and all around saved places, is never sent: a note waits until the car is far past it.
   - Notes wait in memory only. A trip that ends, or the app closing, throws them away. */
(() => {
'use strict';
const SERVER = 'https://gps-os-roads.gpsos-app.workers.dev', OPEN = false;
const PIECE = 400, HIDE = 800, EXTRA = 600, AROUND = 600, GAP = 180e3; // metres, metres, metres at random, metres, ms
const S = window.gpsS; if (!S) return;
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const L = (en, fr) => window.gpsL ? window.gpsL(en, fr) : en;
let server = SERVER, test = store.get('sharetest', false) === true, on = store.get('share', false) === true;
let tally = store.get('sharetally', null); // for the test: how many notes left in the last day, also after the app was closed
if (!(tally?.from > Date.now() - 864e5)) tally = { from: Date.now(), sent: 0, failed: 0, got: 0 };
const ready = () => !!server && (OPEN || test), sharing = () => ready() && on;
const far = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180) * 111320, (a[1] - b[1]) * 110540);
const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180);
let trip = null, soon = [];
const drop = () => { trip = null; };
function note(q) { return { v: 1, p: [+q.p[0].toFixed(4), +q.p[1].toFixed(4)], d: Math.round(q.d / 10) * 10 % 360, s: Math.round(q.m / q.t * 3.6 / 5) * 5, t: Math.round(q.at / 3e5) * 5 }; }
/* one small step of the drive, from speeds.js: the place on the road, the way it runs, metres and seconds */
function road(lng, lat, d, m, t, now) {
  if (!sharing() || S.mode !== 'car') { drop(); return; }
  const p = [lng, lat];
  if (trip && now - trip.seen > GAP) drop(); // the car was parked: that trip is over, what still waited is thrown away
  trip ||= { from: p, run: 0, hide: HIDE + Math.random() * EXTRA, wait: [], cur: null };
  trip.seen = now; trip.run += m;
  let q = trip.cur;
  if (q && apart(q.d0, d) > 30) q = trip.cur = null; // a turn: another road
  q ||= trip.cur = { d0: d, m: 0, t: 0, run: trip.run, steps: [] };
  q.m += m; q.t += t; q.steps.push([p, d, q.m]);
  if (q.m >= PIECE) {
    const mid = q.steps.find(s => s[2] >= q.m / 2); trip.cur = null;
    if (q.run > trip.hide) trip.wait.push({ p: mid[0], d: mid[1], m: q.m, t: q.t, run: trip.run, at: now, hide: HIDE + Math.random() * EXTRA });
  }
  // far enough behind the car, from where it started and from the saved places
  trip.wait = trip.wait.filter(w => {
    if (trip.run - w.run < w.hide || far(w.p, p) < AROUND) return trip.run - w.run < 5000; // driving in circles: not sent at all
    if (far(w.p, trip.from) < AROUND || (window.gpsPlaces?.all?.() || []).some(x => far(w.p, [x.lng, x.lat]) < AROUND)) return false;
    soon.push({ n: note(w), when: now + 20e3 + Math.random() * 160e3 }); return false;
  });
}
async function send(n) { // a plain note: no cookie, no address of the page
  try { const r = await fetch(server + '/note', { method: 'POST', body: JSON.stringify(n), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(10000) }); if (r.ok) tally.sent++; else tally.failed++; } catch { tally.failed++; }
  store.set('sharetally', tally); if (!OPEN) count();
}
function tick(now = Date.now()) {
  if (!sharing()) { soon = []; drop(); return; }
  if (trip && now - trip.seen > GAP) drop();
  if (!navigator.onLine) { soon = soon.filter(x => now - x.when < 6e5); return; }
  const i = soon.findIndex(x => x.when <= now); if (i >= 0) send(soon.splice(i, 1)[0].n); // one at a time
}
setInterval(tick, 7000);

/* ---------- what the others tell: only roads with several notes, never one car alone ---------- */
const tiles = new Map(), T = .25, key = (x, y) => Math.floor(x / T) + '_' + Math.floor(y / T);
async function load(box) { // the roads around a trip or the map
  if (!sharing() || !navigator.onLine) return;
  const ask = []; for (let x = Math.floor(box[0] / T); x <= Math.floor(box[2] / T); x++) for (let y = Math.floor(box[1] / T); y <= Math.floor(box[3] / T); y++) ask.push(x + '_' + y);
  if (ask.length > 24) return;
  await Promise.all(ask.map(async k => {
    const was = tiles.get(k); if (was && Date.now() - was.t < 120e3) return;
    try { const r = await fetch(server + '/live/' + k, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) }); if (r.ok) tiles.set(k, { t: Date.now(), v: (await r.json()).roads || [] }); } catch {}
  }));
  let n = 0; for (const t of tiles.values()) n += t.v.length; if (n > tally.got) { tally.got = n; store.set('sharetally', tally); }
}
function at(lng, lat, d) { // metres per second told by others in the last minutes, or null
  if (!sharing()) return null; const t = tiles.get(key(lng, lat)); if (!t || Date.now() - t.t > 6e5) return null;
  let best = null, near = 260; // a note speaks for the 400 m around it, on a line along the road
  for (const [x, y, b, s] of t.v) {
    if (apart(b, d) > 30) continue; const dx = (lng - x) * Math.cos(lat * Math.PI / 180) * 111320, dy = (lat - y) * 110540, r = b * Math.PI / 180;
    const along = Math.abs(dx * Math.sin(r) + dy * Math.cos(r)), side = Math.abs(dx * Math.cos(r) - dy * Math.sin(r));
    if (side < 14 + along * .12 && along < near) { near = along; best = s / 3.6; }
  }
  return best;
}

/* ---------- the choice, in the settings ---------- */
function count() { // on a test phone only: does it work?
  const el = document.getElementById('shareCount'); if (!el) return; const wait = soon.length + (trip?.wait.length || 0), { sent, failed, got } = tally;
  el.textContent = L(`Test, last 24 hours: ${sent} notes sent, ${wait} waiting, ${failed} failed, ${got} road speeds received.`, `Essai, dernières 24 heures : ${sent} notes envoyées, ${wait} en attente, ${failed} échouées, ${got} vitesses de routes reçues.`);
}
function dress() {
  let box = document.getElementById('shareBox'); if (!ready()) { box?.remove(); return; }
  if (!box) {
    const at = document.getElementById('btnInstall'); if (!at) return;
    box = document.createElement('div'); box.id = 'shareBox'; at.before(box);
    box.innerHTML = '<h3></h3><label class="row"><input type="checkbox" id="optShare"> <span></span></label><p class="muted"></p><a class="muted" target="_blank" rel="noopener"></a><p class="muted" id="shareCount"></p>';
    box.querySelector('input').addEventListener('change', e => set(e.target.checked));
  }
  box.querySelector('h3').textContent = L('Share road speeds', 'Partager la vitesse des routes');
  box.querySelector('span').textContent = L('Help other drivers, without my name or my trip', 'Aider les autres conducteurs, sans mon nom ni mon trajet');
  box.querySelector('p').textContent = L('Sends only: a place on the road, its direction, the speed and the time to 5 minutes. Never the start or the end of a trip. You also get the speeds of the others.', 'Envoie seulement : un endroit sur la route, son sens, la vitesse et l’heure à 5 minutes près. Jamais le début ni la fin d’un trajet. Vous recevez aussi les vitesses des autres.');
  const a = box.querySelector('a'); a.textContent = L('Read exactly what is sent', 'Lire exactement ce qui est envoyé'); a.href = 'privacy.html';
  if (!OPEN) count();
  box.querySelector('input').checked = on;
}
function set(v) { on = v === true; store.set('share', on); if (!on) { soon = []; drop(); tiles.clear(); } dress(); }
if (!OPEN) {
  let n = 0, last = 0; // five quick taps on the title "Drive report"
  document.getElementById('btnDriveLog')?.parentElement?.addEventListener('click', e => {
    if (e.target.tagName !== 'H3' || e.target !== [...e.currentTarget.querySelectorAll('h3')].find(h => h.nextElementSibling?.nextElementSibling?.id === 'btnDriveLog')) return;
    n = Date.now() - last < 1200 ? n + 1 : 1; last = Date.now(); if (n < 5) return; n = 0;
    test = !test; store.set('sharetest', test); set(false); if (test) document.getElementById('shareBox')?.scrollIntoView({ block: 'center' });
  });
  setInterval(() => { if (test && document.getElementById('shareCount')?.offsetParent) count(); }, 3000);
}
dress(); new MutationObserver(dress).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
window.gpsShare = { road, load, at, set, get on() { return sharing(); }, get report() { return { shown: ready(), on: sharing(), ...tally }; }, _t: { note, tick, get soon() { return soon; }, get trip() { return trip; }, get sent() { return tally.sent; }, server: u => { server = u; test = !!u; dress(); } } };
})();
