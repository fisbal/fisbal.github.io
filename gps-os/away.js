'use strict';
/* A trip goes on while another app is in front: Spotify, a call, a message, or the screen switched off.
   Android rests an app the moment another one covers it: map, position and voice all stopped, and a waiting update of the
   app could install itself right then and close it. During a trip or a free drive the page now asks the Android shell to
   keep it running (MBKeepAlive, KeepAliveService.java; Android shows a small notification). The map is not drawn
   meanwhile, only the position and the voice go on. Loaded before satgps.js, which finds the position then.
   The web view itself also stops a page: 1 minute out of sight without a sound, and every timer stands still (Blink's
   "stop in background"). The trip then missed its waits, and a parked phone never got to rest: the satellites stayed on
   for hours. A page that makes a sound is left alone, so voice.js gives its faint one, too soft to hear, now and then.
   In a browser, or an older Android app without MBKeepAlive, nothing changes. */
(() => {
  const B = window.MBKeepAlive; if (!B) return;
  const MOVE = 150, STIR = 40e3; // out of sight and not 150 m further in 30 min (rest): parked with the trip still open, let the phone rest
  let on = false, at = null, since = 0, stirred = 0;
  const A = window.gpsAway = { get kept() { return on; }, look, rest: 30 * 60e3 };
  const far = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (a[1] - b[1]) * 110540);
  function look() {
    const S = window.gpsS; if (!S) return;
    const p = S.pos && [S.pos.lng, S.pos.lat], now = Date.now();
    if (!document.hidden || !p || !at || far(p, at) > Math.max(MOVE, 2 * (S.pos.acc || 0))) { if (p) at = p; since = now; }
    const want = !!(S.nav || S.free) && now - since < A.rest;
    if (!document.hidden) stirred = now;
    else if (want && now - stirred > STIR) { stirred = now; try { window.gpsVoice.stir(); } catch {} }
    if (want === on) return;
    on = want;
    try { B.set(on, 'GPS OS', on ? gpsL('Guiding you. Touch to come back to the map.', 'Guidage en cours. Touchez pour revenir à la carte.') : ''); } catch {}
  }
  setInterval(look, 1000);
  document.addEventListener('visibilitychange', look);
})();
