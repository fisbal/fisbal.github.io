'use strict';
/* A trip goes on while another app is in front: Spotify, a call, a message, or the screen switched off.
   Android rests an app the moment another one covers it: map, position and voice all stopped, and a waiting update of the
   app could install itself right then and close it. During a trip or a free drive the page now asks the Android shell to
   keep it running (MBKeepAlive, KeepAliveService.java; Android shows a small notification). The map is not drawn
   meanwhile, only the position and the voice go on. Loaded before satgps.js, which finds the position then.
   In a browser, or an older Android app without MBKeepAlive, nothing changes. */
(() => {
  const B = window.MBKeepAlive; if (!B) return;
  const REST = 30 * 60e3, MOVE = 150; // out of sight and not 150 m further in 30 min: parked with the trip still open, let the phone rest
  let on = false, at = null, since = 0;
  const far = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (a[1] - b[1]) * 110540);
  function look() {
    const S = window.gpsS; if (!S) return;
    const p = S.pos && [S.pos.lng, S.pos.lat], now = Date.now();
    if (!document.hidden || !p || !at || far(p, at) > MOVE) { if (p) at = p; since = now; }
    const want = !!(S.nav || S.free) && now - since < REST;
    if (want === on) return;
    on = want;
    try { B.set(on, 'GPS OS', on ? gpsL('Guiding you. Touch to come back to the map.', 'Guidage en cours. Touchez pour revenir à la carte.') : ''); } catch {}
  }
  setInterval(look, 1000);
  document.addEventListener('visibilitychange', look);
  window.gpsAway = { get kept() { return on; } };
})();
