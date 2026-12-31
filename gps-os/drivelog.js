/* Drive report: records what the app saw while driving (every GPS fix, how smoothly the map drew, how many map
   pieces were still loading, the route, and any error) so a drive can be replayed exactly later.
   Kept on this device only (last ~3 hours) until you press "Save drive report". */
(() => {
  const KEY = 'gpsos.drivelog', MAX = 12000;
  const LOG = { v: 1, started: Date.now(), ua: navigator.userAgent, screen: [innerWidth, innerHeight, devicePixelRatio], fixes: [], perf: [], errors: [], routes: [], eta: [] };
  try { const old = JSON.parse(localStorage.getItem(KEY) || 'null'); if (old && Date.now() - old.started < 6 * 3600e3) Object.assign(LOG, old, { ua: LOG.ua, screen: LOG.screen }); } catch {}
  fetch('sw.js').then(r => r.text()).then(t => { LOG.app = t.match(/gpsos-shell-(v\d+)/)?.[1]; }).catch(() => {}); // which version of the app made this report
  const S = () => window.gpsS, M = () => window.gpsMap;

  // every GPS fix, as the phone reported it (raw), plus where the app put the car
  if (navigator.geolocation?.watchPosition) {
    const orig = navigator.geolocation.watchPosition.bind(navigator.geolocation);
    navigator.geolocation.watchPosition = (ok, err, opt) => orig(p => {
      try {
        const c = p.coords, s = S();
        LOG.fixes.push([p.timestamp, +c.longitude.toFixed(7), +c.latitude.toFixed(7), Math.round(c.accuracy * 10) / 10, c.speed == null ? null : Math.round(c.speed * 100) / 100, c.heading == null ? null : Math.round(c.heading), s?.nav ? 1 : 0]);
        if (LOG.fixes.length > MAX) LOG.fixes.splice(0, LOG.fixes.length - MAX);
      } catch {}
      ok(p);
    }, err, opt);
  }
  // frames per second and map loading, every 2 s while driving
  let frames = 0; const tick = () => { if (!S()?.nav && !S()?.free) return void setTimeout(tick, 1000); frames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  setInterval(() => {
    const s = S(), m = M(), fps = frames / 2; frames = 0;
    if ((!s?.nav && !s?.free) || !m) return;
    let tiles = null;
    try { const sc = (m.style.sourceCaches || m.style.tileManagers).openmaptiles; const t = sc._inViewTiles.getAllTiles(); tiles = [t.filter(x => x.state === 'loaded').length, t.length]; } catch {}
    LOG.perf.push([Date.now(), fps, tiles, +m.getZoom().toFixed(2), Math.round(m.getPitch()), s.stepIdx, s.snapped ? 1 : 0, window.gpsRoads3d ? (window.gpsRoads3d.mode || '-') + (window.gpsRoads3d.on ? '+' : '') : '', window.gpsPerf?.level ?? null]);
    if (LOG.perf.length > MAX / 2) LOG.perf.splice(0, LOG.perf.length - MAX / 2);
  }, 2000);
  // the time left the app shows, every 30 s, to compare with the real arrival
  setInterval(() => {
    const s = S(); if (!s?.nav || !s.route) return; const left = window.gpsTraffic?.timeLeft?.(s.route); if (!Number.isFinite(left)) return;
    LOG.eta.push([Date.now(), Math.round(left), s.stepIdx]); if (LOG.eta.length > 1500) LOG.eta.shift();
  }, 30000);
  // the route of each trip, its time and how many pieces of it had a learned speed
  let lastRoute = null;
  setInterval(() => {
    const r = S()?.route; if (!r || r === lastRoute) return; lastRoute = r;
    LOG.routes.push({ t: Date.now(), coords: r.geometry.coordinates.slice(0, 20000).map(c => [+c[0].toFixed(6), +c[1].toFixed(6)]), time: Math.round(r.duration), learned: r.traffic?.learned ?? null, pieces: r.traffic?.pieces ?? null, live: r.traffic?.live ?? null, steps: r.steps.map(st => [st.maneuver.type, st.maneuver.modifier || '', st.name || '']) });
    if (LOG.routes.length > 6) LOG.routes.shift();
  }, 3000);
  const err = m => { LOG.errors.push([Date.now(), String(m).slice(0, 300)]); if (LOG.errors.length > 200) LOG.errors.shift(); };
  addEventListener('error', e => err(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
  addEventListener('unhandledrejection', e => err('promise: ' + (e.reason?.message || e.reason)));
  const ce = console.error.bind(console); console.error = (...a) => { err(a.map(x => x?.message || x).join(' ')); ce(...a); };
  // keep it across app restarts
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(LOG)); } catch { LOG.fixes.splice(0, LOG.fixes.length >> 1); } };
  setInterval(persist, 30000); addEventListener('pagehide', persist); document.addEventListener('visibilitychange', () => document.hidden && persist());

  function save() {
    persist();
    const d = new Date(), pad = n => String(n).padStart(2, '0');
    const name = `gps-os-drive-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...LOG, laneTest: window.gpsLaneCam?.log(), share: window.gpsShare?.report, speeds: window.gpsSpeeds?.count })], { type: 'application/json' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
    const st = document.getElementById('driveLogStatus');
    if (st) st.textContent = gpsL(`Saved ${name} (${LOG.fixes.length} GPS points) to your Downloads. Send it in the chat.`, `${name} (${LOG.fixes.length} points GPS) est dans vos Téléchargements. Envoyez-le dans la conversation.`);
  }
  addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnDriveLog')?.addEventListener('click', save);
    document.getElementById('btnDriveLogClear')?.addEventListener('click', () => { LOG.fixes = []; LOG.perf = []; LOG.errors = []; LOG.routes = []; LOG.eta = []; LOG.started = Date.now(); persist(); const st = document.getElementById('driveLogStatus'); if (st) st.textContent = gpsL('Drive report cleared.', 'Rapport de conduite effacé.'); });
  });
  window.gpsDriveLog = { save, data: () => LOG };
})();
