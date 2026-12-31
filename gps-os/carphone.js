/* GPS OS "Car phone": a second phone with GPS OS stays in the car and tells its owner's phone where the car is, also when somebody else
   moves it. HIDDEN TEST: shown only on phones where the test of share.js was opened (five taps on the title "Drive report").
   How it works:
   - The phone in the car makes a code of 12 signs. The owner types it on the other phone. Both phones must take part, each can stop it.
   - From the code both phones make the same key. The position is locked with it before it leaves (AES-GCM); the server (factory/gps-share)
     only sees a number made from the code and unreadable text, keeps the last letter of each side in memory, and forgets it after 24 hours.
   - The phone in the car always shows that it tells its place (#cpPill, and Android's notification), and when the other phone last looked.
   - One letter a minute while the car stands, every 10 to 20 seconds while it moves.
   The owner's phone warns while GPS OS is open there, or behind other apps when the owner turns that on (it uses more battery). */
(() => {
'use strict';
const SERVER = 'https://gps-os-roads.gpsos-app.workers.dev', ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const S = window.gpsS, map = window.gpsMap; if (!S || !map || !crypto?.subtle) return;
const $ = id => document.getElementById(id), L = (en, fr) => window.gpsL ? window.gpsL(en, fr) : en, toast = (m, ms) => window.gpsToast?.(m, ms);
const store = { get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { v == null ? localStorage.removeItem('gpsos.' + k) : localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const far = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180) * 111320, (a[1] - b[1]) * 110540), MIN = 60e3;
let server = SERVER, C = store.get('carPhone', null), key = null, busy = false, next = 0, R = null, askWatch = false;
/* C, the pairing kept on this phone: { role: 'car' | 'own', id, k (the key), code (car only, until the other phone came), met, from,
   seen (car: when the owner last looked), last (own: the last letter), known (own: where the car should be), warned, watch, fails } */
const save = () => store.set('carPhone', C), shown = () => !!C || store.get('sharetest', false) === true;
const near = () => S.pos && !S.pos.est ? [S.pos.lng, S.pos.lat] : null;

/* ---------- the lock ---------- */
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), txt = new TextEncoder();
const newCode = () => [...crypto.getRandomValues(new Uint8Array(12))].map(v => ABC[v & 31]).join('');
const clean = s => s.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, ''), nice = s => s.replace(/(.{4})(?=.)/g, '$1-');
async function keys(code) { // slow on purpose: nobody can try all codes
  const m = await crypto.subtle.importKey('raw', txt.encode(code), 'PBKDF2', false, ['deriveBits']), u = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: txt.encode('gps-os car phone 1'), iterations: 300000 }, m, 384));
  return { id: [...u.slice(0, 16)].map(v => v.toString(16).padStart(2, '0')).join(''), k: b64(u.slice(16)) };
}
const lockKey = async c => key?.of === c.k ? key.v : (key = { of: c.k, v: await crypto.subtle.importKey('raw', un64(c.k), 'AES-GCM', false, ['encrypt', 'decrypt']) }).v;
async function lock(c, side, o) { // always the same length, so the length tells nothing
  const iv = crypto.getRandomValues(new Uint8Array(12)), d = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: txt.encode(side) }, await lockKey(c), txt.encode(JSON.stringify(o).padEnd(240)))), u = new Uint8Array(12 + d.length); u.set(iv); u.set(d, 12); return b64(u);
}
async function open(c, side, b) { try { const u = un64(b); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: txt.encode(side) }, await lockKey(c), u.slice(12)))); } catch { return null; } }
async function call(c, letter) { // the other side's letter: { b, age } and, for the car, how long ago the owner looked
  const r = await fetch(server + '/car/' + c.id, { ...(letter ? { method: 'POST', body: JSON.stringify(letter) } : {}), credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(12000) }); if (!r.ok) throw Error('server ' + r.status); return r.json();
}

/* ---------- the phone in the car ---------- */
let bat = null; navigator.getBattery?.().then(b => { bat = b; }).catch(() => {});
const charging = () => { try { if (window.MBHeat) return !!JSON.parse(window.MBHeat.read()).charging; } catch {} return bat ? bat.charging : null; };
function stir() { // is the car moving? R = the last place it stood at, and since when
  const p = near(); if (!p || (S.pos.acc || 999) > 200) return; if (!R || far(p, R.p) > Math.max(40, 1.5 * (S.pos.acc || 0))) { if (R && next > Date.now() + 3e3 && still() > MIN) next = Date.now() + 1e3; R = { p, t: Date.now(), first: !R }; }
}
const still = () => R ? R.first ? 9e5 : Date.now() - R.t : 0;
function carLetter(c) {
  const o = { v: 1, t: c.t = Math.max(Date.now(), (c.t || 0) + 1) }, // always later than the last one, also when the phone's clock was set back
    ch = charging(); if (bat) o.b = Math.round(bat.level * 100); if (ch != null) o.c = ch ? 1 : 0;
  if (S.pos && !S.pos.est) Object.assign(o, { x: +S.pos.lng.toFixed(6), y: +S.pos.lat.toFixed(6), a: Math.round(S.pos.acc || 0), s: Math.round((S.pos.spd || 0) * 3.6), h: Math.max(0, Date.now() - (S.pos.t || Date.now())), z: still() }); return o;
}
async function beat() {
  const c = C, b = await lock(c, 'car', carLetter(c)); if (C !== c) return; const r = await call(c, { w: 'car', b }); if (C !== c) return;
  c.sent = Date.now(); if (r.seen != null) c.seen = Date.now() - r.seen * 1000;
  if (r.b) { const o = await open(c, 'own', r.b); if (C !== c) return; if (o && o.t > (c.own || 0)) { c.own = o.t; if (o.stop) { end(L('The other phone stopped the car phone.', 'L’autre téléphone a arrêté le téléphone d’auto.')); return; } if (!c.met) { c.met = Date.now(); delete c.code; toast(L('Connected. Leave this phone in the car, on a charger if you can.', 'Connecté. Laissez ce téléphone dans l’auto, sur un chargeur si possible.'), 8000); } } }
  save(); next = Date.now() + (!c.met ? 5e3 : still() < MIN ? (Date.now() - (c.seen || 0) < 45e3 ? 10e3 : 20e3) : MIN);
}

/* ---------- the owner's phone ---------- */
async function look() {
  const c = C, r = await call(c); if (C !== c) return; const o = r.b && await open(c, 'car', r.b); if (C !== c) return;
  c.asked = Date.now(); next = Date.now() + (document.hidden ? 30e3 : (c.last?.z ?? 9e9) < MIN ? 10e3 : 15e3);
  if (o && o.t > (c.last?.t || 0)) {
    if (o.stop) { end(L('The phone in the car stopped sharing.', 'Le téléphone dans l’auto a arrêté le partage.'), true); return; }
    if (o.x == null && c.last?.x != null) Object.assign(o, { x: c.last.x, y: c.last.y, a: c.last.a, z: c.last.z, s: 0, h: o.t - (c.last.t - c.last.h) });
    o.got = Date.now() - r.age * 1000; c.last = o; if (o.x != null) place(o);
  }
  if (!c.met) { await call(c, { w: 'own', b: await lock(c, 'own', { v: 1, t: Date.now(), hi: 1 }) }); c.met = Date.now(); }
  save(); mark(); paint();
}
function place(o) { // where the car is now, against where the owner knows it
  const p = [o.x, o.y], me = near(), pk = store.get('parkedCar', null), away = me ? far(me, p) : null, rough = Math.max(150, 2 * o.a + 50), old = o.h > 5 * MIN;
  const withMe = away != null && away < 150 && (S.pos.acc || 0) < 100;
  if (withMe || !C.known) { C.known = p; C.odd = 0; C.warned = false; if (withMe && o.z < 3 * MIN) { if (pk?.live) forget(); return; } }
  else if (o.a <= 100 && !old && far(p, C.known) > rough) { if (++C.odd >= 2 && !C.warned && !C.fine) { C.warned = true; warn(o); } } else C.odd = 0;
  if (C.fine && o.z > 3 * MIN) { C.fine = false; C.known = p; C.odd = 0; } // the trip the owner knows about is over
  if (o.a > 200) return;
  const same = pk && far([pk.lng, pk.lat], p) < Math.max(100, o.a); // the note and the time of the parking stay while the car stays
  if (!same) { store.set('parkedCar', { lng: p[0], lat: p[1], t: o.t - Math.min(o.z, 3 * 864e5), live: true }); window.gpsNearby?.carMark(); }
}
function forget() { store.set('parkedCar', null); window.gpsNearby?.carMark(); }
function mark() { document.querySelector('.carPin')?.classList.toggle('live', C?.role === 'own' && !!store.get('parkedCar', null)?.live && fresh()); }
const fresh = () => !!C?.last && Date.now() - C.last.got < 5 * MIN;
function warn(o) {
  const t = L('Your car is not where you left it', 'Votre auto n’est plus où vous l’avez laissée'), m = o.z < MIN ? L(`It is moving now, ${o.s} km/h.`, `Elle roule maintenant, ${o.s} km/h.`) : L('It has moved and now stands still.', 'Elle a bougé et elle est maintenant arrêtée.');
  if (S.voice || document.hidden) window.gpsSay?.(t + '. ' + m, true); try { navigator.vibrate?.([400, 200, 400, 200, 400]); } catch {}
  if (document.hidden) { if (window.MBWatch) { try { window.MBWatch.show('🚗 ' + t, m, true); } catch {} } else try { if (Notification.permission === 'granted') new Notification('🚗 ' + t, { body: m, icon: 'icons/icon-192.png' }); } catch {} }
  card('warn');
}

/* ---------- both ---------- */
function end(why, keep) { const was = C; C = null; key = null; R = null; save(); if (was?.role === 'own' && !keep && store.get('parkedCar', null)?.live) { const c = store.get('parkedCar', null); delete c.live; store.set('parkedCar', c); } mark(); pill(); if ($('cpCard')) card(); if (why) toast(why, 9000); }
async function stop() { // the other phone is told, then all is forgotten here
  const c = C; if (!c) return; end(L('Stopped. This phone forgot the other one.', 'Arrêté. Ce téléphone a oublié l’autre.'));
  while (busy) await new Promise(r => setTimeout(r, 200)); // a position on its way must not arrive after the goodbye
  for (let i = 0; i < 6; i++) { try { key = null; await call(c, { w: c.role, b: await lock(c, c.role, { v: 1, t: Math.max(Date.now(), (c.t || 0) + 1), stop: 1 }) }); key = null; return; } catch { await new Promise(r => setTimeout(r, 1e4)); } }
  toast(L('No connection: stop it on the other phone too.', 'Pas de connexion : arrêtez-le aussi sur l’autre téléphone.'), 9000);
}
async function start() {
  if (S.pos == null) $('btnLocate')?.click(); if (window.MBWatch) try { window.MBWatch.allow(); } catch {}
  const code = newCode(), k = await keys(code); C = { role: 'car', ...k, code, from: Date.now() }; R = null; save(); next = 0; pill(); card(); tick();
}
async function join(s) {
  const code = clean(s), say = m => { const e = $('cpErr'); if (e) e.textContent = m; }; if (code.length !== 12) { say(L('The code has 12 signs.', 'Le code a 12 signes.')); return; }
  say(L('Looking for the car phone…', 'Recherche du téléphone d’auto…')); const c = { role: 'own', ...await keys(code), from: Date.now() };
  try { const r = await call(c), o = r.b && await open(c, 'car', r.b); if (!o || o.stop) { say(L('No car phone answers to this code. Check it, and keep TruVoie OS open on the other phone.', 'Aucun téléphone d’auto ne répond à ce code. Vérifiez-le et gardez TruVoie OS ouvert sur l’autre téléphone.')); return; } } catch { say(L('No connection. Try again in a moment.', 'Pas de connexion. Réessayez dans un moment.')); return; }
  C = c; save(); next = 0; card(); tick();
}
async function tick() {
  if (!C) return; if (C.role === 'car') { stir(); if (!C.met && Date.now() - C.from > 30 * MIN) { end(L('Nobody used the car phone code. It is closed.', 'Personne n’a utilisé le code du téléphone d’auto. Il est fermé.')); return; } }
  if (busy || Date.now() < next) return; if (C.role === 'own' && document.hidden && !C.watch) return;
  busy = true; const c = C; try { await (C.role === 'car' ? beat() : look()); if (C === c) c.fails = 0; } catch { if (C === c) { c.fails = (c.fails || 0) + 1; next = Date.now() + Math.min(MIN, 5e3 * c.fails); } } finally { busy = false; pill(); paint(); }
}
setInterval(tick, 1000); document.addEventListener('visibilitychange', () => { if (!document.hidden) { next = 0; tick(); } });

/* ---------- what people see ---------- */
const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? L(`${s} s ago`, `il y a ${s} s`) : s < 5400 ? L(`${Math.round(s / 60)} min ago`, `il y a ${Math.round(s / 60)} min`) : L(`${Math.round(s / 3600)} h ago`, `il y a ${Math.round(s / 3600)} h`); };
function pill() { // on the phone in the car, always there while it shares
  let el = $('cpPill'); if (C?.role !== 'car') { el?.remove(); return; }
  if (!el) { el = document.createElement('button'); el.id = 'cpPill'; el.addEventListener('click', () => card()); document.body.appendChild(el); }
  el.textContent = '📱🚗 ' + (C.met ? L('This phone tells where the car is', 'Ce téléphone dit où est l’auto') : L('Car phone: waiting for the other phone', 'Téléphone d’auto : attend l’autre téléphone'));
}
function status() {
  if (C.role === 'car') {
    if (!C.met) return `<p>${L('On your own phone, open the P button, then Car phone, and type this code:', 'Sur votre propre téléphone, ouvrez le bouton P, puis Téléphone d’auto, et tapez ce code :')}</p><p class="cpCode">${nice(C.code)}</p><p class="small muted">${L('Give this code only to a phone you trust. It works for 30 minutes.', 'Donnez ce code seulement à un téléphone de confiance. Il marche 30 minutes.')}${C.fails ? ' ' + L('No connection now.', 'Pas de connexion pour le moment.') : ''}</p>`;
    const ch = charging(); return `<p>${L('This phone tells the other phone where it is. Leave it in the car with TruVoie OS open; the screen may go dark.', 'Ce téléphone dit à l’autre où il est. Laissez-le dans l’auto avec TruVoie OS ouvert ; l’écran peut s’éteindre.')}</p><p class="small muted">${C.sent ? L('Position sent ', 'Position envoyée ') + ago(C.sent) + '. ' : ''}${C.seen ? L('The other phone looked ', 'L’autre téléphone a regardé ') + ago(C.seen) + '. ' : ''}${C.fails ? L('No connection now, it keeps trying.', 'Pas de connexion pour le moment, il réessaie.') : ''}${ch === false ? `<br><em>${L('Not on a charger: the position uses a lot of battery.', 'Pas sur un chargeur : la position use beaucoup la batterie.')}</em>` : ''}</p>`;
  }
  const o = C.last; if (!o) return `<p>${L('Waiting for the first position…', 'En attente de la première position…')}</p>`; if (o.x == null) return `<p>${L('The phone in the car has no position yet.', 'Le téléphone dans l’auto n’a pas encore de position.')}</p>`;
  const age = Date.now() - o.got, me = near(), d = me ? far(me, [o.x, o.y]) : null, km = d == null ? '' : d < 950 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(d < 1e4 ? 1 : 0) + ' km';
  return `<p><b>${age > 5 * MIN ? L('Last known place', 'Dernier endroit connu') : o.z < MIN ? L(`The car is moving, ${o.s} km/h`, `L’auto roule, ${o.s} km/h`) : L('The car is standing still', 'L’auto est arrêtée')}</b>${km ? ' · ' + km + L(' from you', ' de vous') : ''}</p><p class="small muted">${L('Position from ', 'Position d’')}${ago(o.got - (o.h || 0))} · ± ${o.a} m${o.b != null ? ` · ${L('battery there ', 'batterie là-bas ')}${o.b} %${o.c === 0 ? L(', not charging', ', pas en charge') : ''}` : ''}${age > 5 * MIN ? `<br><em>${L('No news since. That phone may be off or without a signal.', 'Pas de nouvelles depuis. Ce téléphone est peut-être éteint ou sans signal.')}</em>` : ''}</p>`;
}
let kind = null;
function card(k) {
  kind = k || (kind === 'warn' && C ? 'warn' : C ? C.role : 'none'); let el = $('cpCard');
  if (!el) { el = document.createElement('div'); el.id = 'cpCard'; el.className = 'card'; el.setAttribute('role', 'dialog'); el.addEventListener('click', tap); document.body.appendChild(el); }
  const b = (a, w, c = 'ghost') => `<button class="${c}" data-a="${a}">${w}</button>`, x = b('x', L('Close', 'Fermer'));
  el.classList.toggle('warn', kind === 'warn');
  if (kind === 'none') el.innerHTML = `<b>📱🚗 ${L('Car phone', 'Téléphone d’auto')} <i class="tag">${L('test', 'essai')}</i></b><p>${L('Leave a second phone with TruVoie OS in your car. This phone then sees where the car is and warns you if it moves without you.', 'Laissez un deuxième téléphone avec TruVoie OS dans votre auto. Ce téléphone voit alors où est l’auto et vous avertit si elle bouge sans vous.')}</p><div class="btnrow">${b('car', '🚗 ' + L('This phone stays in the car', 'Ce téléphone reste dans l’auto'), 'primary')}</div><form class="cpJoin"><label for="cpIn">${L('This is my own phone. Code shown on the car phone:', 'C’est mon propre téléphone. Code affiché sur le téléphone d’auto :')}</label><div><input id="cpIn" type="text" maxlength="18" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX"><button class="primary">OK</button></div></form><p id="cpErr" class="small" role="status"></p><p class="small muted">${L('The position is locked on the phone: our server can’t read it, and forgets it after 24 hours. Use it only for your own car, and tell people who drive it.', 'La position est verrouillée sur le téléphone : notre serveur ne peut pas la lire et l’oublie après 24 heures. À utiliser seulement pour votre propre auto, et dites-le aux personnes qui la conduisent.')}</p><div class="btnrow">${x}</div>`;
  else if (kind === 'car') el.innerHTML = `<b>📱🚗 ${L('Car phone', 'Téléphone d’auto')}</b><div id="cpNow">${status()}</div><div class="btnrow">${b('stop', L('Stop sharing', 'Arrêter le partage'), 'danger')}${x}</div>`;
  else el.innerHTML = `<b>${kind === 'warn' ? '⚠️ ' + L('Your car is not where you left it', 'Votre auto n’est plus où vous l’avez laissée') : '🚗 ' + L('Your car', 'Votre auto')}</b><div id="cpNow">${status()}</div>${kind === 'warn' ? `<p class="small">${L('If you don’t know who moved it, call the police and give them this position. Don’t go after the car yourself.', 'Si vous ne savez pas qui l’a déplacée, appelez la police et donnez-lui cette position. Ne suivez pas l’auto vous-même.')}</p>` : `<label class="row"><input type="checkbox" id="cpWatch" ${C.watch ? 'checked' : ''}> <span>${L('Warn me behind other apps too (uses more battery)', 'M’avertir aussi derrière les autres applis (use plus de batterie)')}</span></label>`}<div class="btnrow">${b('map', L('Show on the map', 'Voir sur la carte'), 'primary')}${kind === 'warn' ? `<a class="btn danger" href="tel:911">📞 911</a>${b('ok', L('I know, it’s OK', 'Je sais, tout va bien'))}` : b('stop', L('Stop', 'Arrêter'), 'danger') + x}</div>`;
  if (kind === 'none') el.querySelector('form').addEventListener('submit', e => { e.preventDefault(); $('cpIn').blur(); join($('cpIn').value); });
  $('cpWatch')?.addEventListener('change', e => { if (!C) return; C.watch = e.target.checked; save(); if (C.watch) { if (window.MBWatch) try { window.MBWatch.allow(); } catch {} else try { Notification.requestPermission(); } catch {} } });
}
function paint() { const n = $('cpNow'); if (!n) return; if (!C || (kind === 'car') !== (C.role === 'car')) { card(); return; } const h = status(); if (n.dataset.h !== h) { n.dataset.h = h; n.innerHTML = h; } }
setInterval(() => { if ($('cpCard') && !document.hidden) paint(); }, 5000);
function tap(e) {
  const a = e.target.closest('button')?.dataset.a; if (!a) return;
  if (a === 'x') shut(); else if (a === 'car') { e.target.closest('button').disabled = true; start(); } else if (a === 'stop') stop();
  else if (a === 'ok') { if (C) { C.fine = C.last?.z < 3 * MIN; /* still on that trip, also at a red light */ if (!C.fine && C.last) C.known = [C.last.x, C.last.y]; C.warned = false; C.odd = 0; save(); } shut(); }
  else if (a === 'map' && C?.last?.x != null) { shut(); window.gpsNearby?.close(); window.gpsNearby?.unfollow(); map.easeTo({ center: [C.last.x, C.last.y], zoom: Math.max(16, map.getZoom()), pitch: 0, padding: window.gpsNearby.pad(), duration: 900 }); }
}
function shut() { $('cpCard')?.remove(); kind = null; }
document.addEventListener('click', e => { if (e.target.closest?.('[data-cp]')) card(); });
window.gpsCarPhone = {
  get keep() { return C?.role === 'car' ? 'car' : C?.role === 'own' && C.watch ? 'own' : ''; }, // for away.js: go on out of sight
  get moved() { return C?.role === 'own' && !!(C.warned || C.fine); }, // parking.js: no "Back to your car?" while it is not where it was left
  row: () => shown() ? `<button class="wide pkHere ghost" data-cp="1">📱 ${C?.role === 'own' ? L('Car phone: see my car live', 'Téléphone d’auto : voir mon auto en direct') : C ? L('Car phone: this phone shares', 'Téléphone d’auto : ce téléphone partage') : L('Car phone (test)', 'Téléphone d’auto (essai)')}</button>` : '',
  _t: { get C() { return C; }, server: u => { server = u; }, lock, open, keys }
};
pill(); mark();
})();
