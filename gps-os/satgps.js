/* Satellites asked directly (Android app only, through the shell's MBGps bridge, GpsBridge.java).
   A web page gets its position from navigator.geolocation. On phones with Google services that is good. Without them
   (Huawei) the phone's maker decides what comes back, and it can stay on a Wi-Fi or cell tower guess, hundreds of
   metres off. So the app also listens to the satellite receiver itself:
   - no Google services: always;
   - any phone: while a trip goes on behind another app;
   - any other phone: only when the normal position has been missing or rough for 20 s, until it is good again.
   The rest of the app sees one position, through the same navigator.geolocation.watchPosition as before.
   Loaded before drivelog.js, so the drive report records what the app really used. */
(() => {
  const B = window.MBGps, geo = navigator.geolocation;
  if (!B || !geo || !geo.watchPosition) return;
  const GOOD = 50, ROUGH = 100, HELP = 20000, FRESH = 10000, HOLD = 120000;
  const now = () => performance.now(), read = () => { try { return JSON.parse(B.state()); } catch (e) { return {}; } };
  const webWatch = geo.watchPosition.bind(geo), webClear = geo.clearWatch.bind(geo);
  let st = read(), watch = null, asked = false, webGood = 0, webAcc = Infinity, satAt = -1e9;

  geo.watchPosition = (ok, err, opt) => {
    if (watch) return webWatch(ok, err, opt); // one listener is all the app uses; a second one gets the plain position
    watch = { ok };
    webGood = now(); webAcc = Infinity; satAt = -1e9;
    watch.id = webWatch(p => {
      const acc = p.coords.accuracy, t = now();
      webAcc = acc;
      if (acc <= ROUGH) webGood = t;
      if (st.google && acc <= GOOD) { if (asked) { asked = false; B.stop(); } satAt = -1e9; ok(p); return; } // the normal way works
      if (t - satAt < FRESH) return; // the satellites are speaking
      if (acc > ROUGH && t - satAt < HOLD) return; // a tunnel: a guess hundreds of metres off must not move the car
      ok(p);
    }, e => {
      if (e.code !== 1 && now() - satAt < FRESH) return;
      if (err) err(e);
    }, opt);
    tick();
    return watch.id;
  };
  geo.clearWatch = id => {
    webClear(id);
    if (watch && watch.id === id) { watch = null; asked = false; B.stop(); }
  };

  // one satellite fix from Android
  window.__mbGps = f => {
    if (window.gpsAway) window.gpsAway.look(); // out of sight a fix may come while every timer of the page stands still
    if (!watch || !asked || (f.acc > ROUGH && f.acc >= webAcc)) return;
    satAt = now();
    const n = v => v == null ? null : v, spd = n(f.spd);
    watch.ok({ timestamp: Date.now() - (f.age || 0), coords: { latitude: f.lat, longitude: f.lng, accuracy: f.acc, altitude: n(f.alt), altitudeAccuracy: n(f.altAcc), speed: spd, heading: spd ? n(f.hdg) : null } });
  };

  function tick() {
    if (!watch) return;
    if (document.hidden) { // a page out of sight gets no normal position: on a trip behind the music app the satellites give it (away.js)
      if (asked && window.gpsAway && window.gpsAway.on && !window.gpsAway.kept) { asked = false; B.stop(); } // only the parked car is watched: no satellites needed
      if (!asked && window.gpsAway && window.gpsAway.kept) { st = read(); if (st.fine) { asked = true; B.start(); } }
      return;
    }
    const t = now(), weak = t - Math.max(webGood, satAt) > 5000;
    if (weak || !asked) st = read(); // the permission or the switch may have changed; not read while all is well
    if (!asked && st.fine && (!st.google || t - webGood > HELP)) { asked = true; B.start(); }
    if (weak) { button(); const el = document.getElementById('accNote'), why = note(); if (el && why) el.textContent = why; }
    else if (row() && !row().hidden) row().hidden = true;
  }
  setInterval(tick, 1000);
  // back in front: the wait starts again, the normal position gets its chance first
  document.addEventListener('visibilitychange', () => { if (!document.hidden) webGood = now(); tick(); });

  const row = () => document.getElementById('satRow');
  const need = () => st.coarse && !st.fine ? 'precise' : st.fine && st.gps === false ? 'switch' : '';
  function button() {
    const r = row(), b = document.getElementById('btnSat'), k = need(); if (!r || !b) return;
    if (k) b.textContent = k === 'precise' ? gpsL('Allow the precise position', 'Autoriser la position précise') : gpsL('Turn on location', 'Activer la localisation');
    r.hidden = !k;
    b.onclick = () => k === 'precise' ? B.askPrecise() : B.openSettings();
  }
  // why the position is still rough, in plain words, for the position card
  function note() {
    const k = need();
    if (k === 'precise') return gpsL('Android only gives TruVoie OS an approximate position. Allow the precise one.', 'Android ne donne à TruVoie OS qu’une position approximative. Autorisez la position précise.');
    if (k === 'switch') return gpsL('Location is off on this phone. Turn it on.', 'La localisation est désactivée sur ce téléphone. Activez-la.');
    if (!asked) return '';
    return st.seen
      ? gpsL(`Looking for satellites: ${st.seen} heard so far. Go outside or near a window; the first time can take a few minutes.`, `Recherche des satellites : ${st.seen} captés pour l’instant. Sortez dehors ou approchez-vous d’une fenêtre ; la première fois peut prendre quelques minutes.`)
      : gpsL('Looking for satellites: none heard yet. Go outside or near a window; the first time can take a few minutes.', 'Recherche des satellites : aucun capté pour l’instant. Sortez dehors ou approchez-vous d’une fenêtre ; la première fois peut prendre quelques minutes.');
  }
  window.gpsSat = { note, state: () => ({ ...st, asked, weak: now() - Math.max(webGood, satAt) > 5000 }) };
})();
