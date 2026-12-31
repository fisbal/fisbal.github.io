/* GPS OS · Your watch
   The next turn, the distance and the arrival time, and every spoken alert (turns, "get off at the next stop",
   arrival, SOS position) as one phone notification that is updated in place. Wear OS watches (and Galaxy, Pixel,
   Garmin, Fitbit... through their phone app) copy phone notifications, so it shows on the wrist and the watch buzzes
   for alerts. In the Android app it uses the shell's MBWatch bridge; in the browser, the standard Notification API. */
(() => {
const S = window.gpsS; if (!S) return;
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const W = { on: store.get('watch', false), title: '', t: 0, shown: false };
const supported = () => !!window.MBWatch || ('Notification' in window && 'serviceWorker' in navigator);
async function allow() {
  if (window.MBWatch) { try { return MBWatch.allow(); } catch { return false; } }
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  try { return (await Notification.requestPermission()) === 'granted'; } catch { return false; }
}
async function show(title, text, alert, a) {
  if (!W.on || !title) return;
  W.shown = true;
  if (window.MBWatch) {
    try {
      // the newer Android app draws the arrow big as a picture; an older one gets the arrow as a line of text
      const png = a && typeof MBWatch.showTurn === 'function' ? picFor(a) : '';
      if (png) MBWatch.showTurn(title, text || '', !!alert, png); else MBWatch.show(title, withArrow(a, text || ''), !!alert);
    } catch {}
    return;
  }
  text = withArrow(a, text || '');
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(title, { body: text || '', tag: 'gpsos-live', renotify: !!alert, silent: !alert, vibrate: alert ? [220, 120, 220] : undefined, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', image: a ? picFor(a) || undefined : undefined });
  } catch {}
}
async function clear() {
  if (!W.shown) return; W.shown = false; W.title = '';
  if (window.MBWatch) { try { MBWatch.clear(); } catch {} return; }
  try { const reg = await navigator.serviceWorker.getRegistration(); (await reg?.getNotifications({ tag: 'gpsos-live' }) || []).forEach(n => n.close()); } catch {}
}
const txt = id => ($(id) && !$(id).hidden ? $(id).textContent.trim() : '');
// the turn as a colour arrow: a watch shows it before the words, so the direction is read at a glance (watches show emoji in colour; a drawn picture would need the Android shell)
function arrow() {
  const st = S.route?.steps?.[Math.min(S.stepIdx ?? 1, (S.route?.steps?.length || 1) - 1)], m = st?.maneuver || {};
  const t = m.type || '', d = m.modifier || '';
  if (t === 'arrive') return '🏁';
  if (/roundabout|rotary/.test(t)) return '🔄';
  if (d === 'uturn') return '↩️';
  if (d === 'sharp left') return '↙️';
  if (d === 'sharp right') return '↘️';
  if (d === 'slight left') return '↖️';
  if (d === 'slight right') return '↗️';
  if (d === 'left') return '⬅️';
  if (d === 'right') return '➡️';
  return st ? '⬆️' : '';
}
// a big drawn arrow for watches that show pictures (Android app with MBWatch.showTurn): thick orange arrow, 320 px
const PIC = {};
function picFor(a) {
  if (!a) return '';
  if (PIC[a]) return PIC[a];
  try {
    const c = document.createElement('canvas'); c.width = c.height = 320; const g = c.getContext('2d');
    g.translate(160, 160); g.scale(0.72, 0.72); g.translate(-160, -160); // everything well inside the round screen
    g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = '#ff8a1f'; g.lineWidth = 46;
    const head = (x, y, ang) => { // arrowhead pointing along ang (radians, 0 = up)
      g.save(); g.translate(x, y); g.rotate(ang); g.beginPath(); g.moveTo(0, -62); g.lineTo(58, 8); g.lineTo(-58, 8); g.closePath(); g.fill(); g.restore(); };
    const turn = deg => { // stem up from the bottom, then a bend of `deg` degrees (+ right, - left)
      const r = deg * Math.PI / 180, bx = 160, by = Math.abs(deg) > 100 ? 110 : 170, L = Math.abs(deg) > 100 ? 110 : 92, ex = bx + Math.sin(r) * L, ey = by - Math.cos(r) * L;
      g.beginPath(); g.moveTo(160, 300); g.lineTo(bx, by); g.lineTo(ex, ey); g.stroke(); head(ex + Math.sin(r) * 18, ey - Math.cos(r) * 18, r); };
    if (a === '🏁') { g.lineWidth = 30; g.beginPath(); g.arc(160, 130, 70, 0, 7); g.stroke(); g.beginPath(); g.arc(160, 130, 24, 0, 7); g.fill();
      g.beginPath(); g.moveTo(160, 200); g.lineTo(160, 300); g.stroke(); }
    else if (a === '🔄') { // in from the bottom, around the circle to the right (counter-clockwise, as driven here), out at the top
      g.globalAlpha = 0.45; g.lineWidth = 22; g.beginPath(); g.arc(160, 150, 66, 0, 7); g.stroke(); g.globalAlpha = 1;
      g.lineWidth = 34; g.beginPath(); g.moveTo(160, 300); g.lineTo(160, 216); g.arc(160, 150, 66, Math.PI / 2, -Math.PI / 2, true); g.lineTo(160, 40); g.stroke(); head(160, 22, 0); }
    else if (a === '↩️') { g.beginPath(); g.moveTo(210, 300); g.lineTo(210, 140); g.arc(155, 140, 55, 0, Math.PI, true); g.lineTo(100, 190); g.stroke(); head(100, 220, Math.PI); }
    else turn({ '⬅️': -90, '➡️': 90, '↖️': -45, '↗️': 45, '↙️': -135, '↘️': 135 }[a] || 0);
    return (PIC[a] = c.toDataURL('image/png'));
  } catch { return ''; }
}
function live() {
  const dist = txt('hudDist'), road = txt('hudRoad'), a = arrow();
  const title = [dist, road].filter(Boolean).join(' · ') || 'TruVoie OS';
  const more = [txt('hudToward'), txt('hudArr') && `${gpsL('ETA', 'Arrivée')} ${txt('hudArr')}`, txt('hudKm') && `${txt('hudKm')} km`].filter(Boolean).join(' · ');
  return { title, more, a };
}
// the arrow stands alone on the first line of the message, so the watch shows it centred in the middle of its screen
const withArrow = (a, rest) => (a ? a + (rest ? '\n' + rest : '') : rest);
// a spoken alert while navigating = a buzz on the watch with the same words
function alert(spoken) {
  if (!W.on) return;
  const l = S.nav ? live() : { title: 'TruVoie OS', more: '' };
  show(S.nav ? l.title : 'TruVoie OS', spoken + (l.more ? '\n' + l.more : ''), true, S.nav ? l.a : '');
  W.title = l.title + (l.a || ''); W.t = Date.now();
}
// quiet live updates: the distance counts down on the wrist
setInterval(() => {
  if (!W.on) return;
  if (!S.nav) { if (W.shown && !W.keep) clear(); return; }
  const l = live();
  if (txt('hudRoad') === gpsL('Start', 'Départ')) return; // the card before the first fix
  if (l.title + l.a !== W.title && Date.now() - W.t > 3000) { W.title = l.title + l.a; W.t = Date.now(); show(l.title, l.more, false, l.a); }
}, 2000);
async function setOn(v) {
  if (v && !(await allow())) {
    // Android asks now; try again once the person answers
    setTimeout(async () => { if (await allow()) { W.on = true; store.set('watch', true); window.gpsToast?.(fr() ? 'Montre connectée' : 'Watch connected'); } }, 4000);
  }
  W.on = !!v; store.set('watch', W.on);
  if (!W.on) clear();
  else W.keep = true, setTimeout(() => { W.keep = false; }, 15000), show('TruVoie OS', fr() ? 'Votre montre recevra les virages et les alertes.' : 'Your watch will get turns and alerts here.', true);
}
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
window.gpsWatch = { get on() { return W.on; }, setOn, show: (t, x, a) => { W.keep = true; show(t, x, a); setTimeout(() => { W.keep = false; }, 600e3); }, alert, clear, supported };
})();
