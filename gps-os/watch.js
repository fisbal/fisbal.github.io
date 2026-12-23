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
async function show(title, text, alert) {
  if (!W.on || !title) return;
  W.shown = true;
  if (window.MBWatch) { try { MBWatch.show(title, text || '', !!alert); } catch {} return; }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) await reg.showNotification(title, { body: text || '', tag: 'gpsos-live', renotify: !!alert, silent: !alert, vibrate: alert ? [220, 120, 220] : undefined, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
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
function live() {
  const dist = txt('hudDist'), road = txt('hudRoad'), a = arrow();
  const title = [dist, road].filter(Boolean).join(' · ') || 'GPS OS';
  const more = [txt('hudToward'), txt('hudArr') && `ETA ${txt('hudArr')}`, txt('hudKm') && `${txt('hudKm')} km`].filter(Boolean).join(' · ');
  return { title, more, a };
}
// the arrow stands alone on the first line of the message, so the watch shows it centred in the middle of its screen
const withArrow = (a, rest) => (a ? a + (rest ? '\n' + rest : '') : rest);
// a spoken alert while navigating = a buzz on the watch with the same words
function alert(spoken) {
  if (!W.on) return;
  const l = S.nav ? live() : { title: 'GPS OS', more: '' };
  show(S.nav ? l.title : 'GPS OS', withArrow(S.nav ? l.a : '', spoken + (l.more ? '\n' + l.more : '')), true);
  W.title = l.title + (l.a || ''); W.t = Date.now();
}
// quiet live updates: the distance counts down on the wrist
setInterval(() => {
  if (!W.on) return;
  if (!S.nav) { if (W.shown && !W.keep) clear(); return; }
  const l = live();
  if (txt('hudRoad') === 'Start') return; // the card before the first fix
  if (l.title + l.a !== W.title && Date.now() - W.t > 3000) { W.title = l.title + l.a; W.t = Date.now(); show(l.title, withArrow(l.a, l.more), false); }
}, 2000);
async function setOn(v) {
  if (v && !(await allow())) {
    // Android asks now; try again once the person answers
    setTimeout(async () => { if (await allow()) { W.on = true; store.set('watch', true); window.gpsToast?.(fr() ? 'Montre connectée' : 'Watch connected'); } }, 4000);
  }
  W.on = !!v; store.set('watch', W.on);
  if (!W.on) clear();
  else W.keep = true, setTimeout(() => { W.keep = false; }, 15000), show('GPS OS', fr() ? 'Votre montre recevra les virages et les alertes.' : 'Your watch will get turns and alerts here.', true);
}
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
window.gpsWatch = { get on() { return W.on; }, setOn, show: (t, x, a) => { W.keep = true; show(t, x, a); setTimeout(() => { W.keep = false; }, 600e3); }, alert, clear, supported };
})();
