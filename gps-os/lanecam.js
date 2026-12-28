/* Silent lane test (Android app only, off until the driver turns it on): before a turn the back camera looks at the road for a
   few seconds and the phone works out which lane the car is in. Nothing is shown while driving. After the turn the answer is
   compared with the lane the turn needed, and the heat of the phone is noted. It all goes in the drive report.
   Rules: short looks only, never when the phone is warm, pictures stay on the phone and are kept only if the driver asks. */
(() => {
const KEY = 'gpsos.lanecam', MAXC = 42, FAR = 130, NEAR = 25, SHOTS = 6, W = 640, H = 360;
const heat = () => { try { return JSON.parse(window.MBHeat.read()); } catch { return {}; } };
const cfg = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const LOG = cfg.log || (cfg.log = []); const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { LOG.forEach(l => delete l.pic); try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { LOG.splice(0, LOG.length >> 1); } } };
const strong = () => (navigator.deviceMemory || 0) >= 4 && (window.gpsPerf?.level ?? 0) < 3; // an old phone is busy enough with the map
const cool = h => h.c != null && h.c <= MAXC && h.status >= 0 && h.status <= 1;
let worker = null, wait = new Map(), n = 0, look = null, idle = 0;
function read(rgba) { // one picture to the reader
  if (!worker) { worker = new Worker('lanecam/worker.js'); worker.onmessage = e => { wait.get(e.data.id)?.(e.data); wait.delete(e.data.id); }; worker.onerror = e => { for (const f of wait.values()) f({ err: 'worker ' + (e.message || '') }); wait.clear(); worker = null; }; }
  return new Promise(ok => { const id = ++n; wait.set(id, ok); setTimeout(() => { if (wait.delete(id)) ok({ err: 'slow' }); }, 15000); worker.postMessage({ id, rgba }, [rgba.buffer]); });
}
const rest = () => { if (worker && !wait.size) { worker.terminate(); worker = null; } }; // give the memory back
async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { exact: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 10, max: 15 } } });
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play(); return { stream, v, stop() { stream.getTracks().forEach(t => t.stop()); v.srcObject = null; } };
}
const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
function shot(v) { // the middle of the picture, 16:9 like the model wants (a phone held upright gives a tall picture)
  const g = cv.getContext('2d', { willReadFrequently: true }), w = v.videoWidth, h = v.videoHeight, ch = Math.min(h, w * 9 / 16), cw = ch * 16 / 9;
  g.drawImage(v, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; }
const small = () => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; c.getContext('2d').drawImage(cv, 0, 0, 320, 180); return c.toDataURL('image/jpeg', .55); };
const S = () => window.gpsS;
const next = () => { const s = S(), R = s?.route; if (!s?.nav || s.mode !== 'car' || !R?.cum || !R.turns || s.routeIdx == null) return null;
  const at = R.cum[s.routeIdx], t = R.turns.find(t => t.at > at && t.ok); return t ? { R, t, d: t.at - at } : null; };
// the lane most pictures agree on: at least two pictures, and nobody says something else more than one time in four
function vote(a) { const c = {}; let k = 0; for (const x of a) if (x) { c[x.i] = (c[x.i] || 0) + x.sure; k += x.sure; } const b = Object.entries(c).sort((p, q) => q[1] - p[1])[0];
  return b && a.filter(x => x && x.i === +b[0]).length >= 2 && b[1] / k >= .75 ? +b[0] : null; }
async function go(q) {
  const h0 = heat(), L = q.t.ok.length, e = { t: Date.now(), n: L, ok: q.t.ok.map(v => +v), d0: Math.round(q.d), c0: h0.c, h0: h0.status, ans: [], ms: [], raw: [] }; look = { e, R: q.R, t: q.t };
  let cam = null;
  try {
    cam = await openCamera(); e.cam = [cam.v.videoWidth, cam.v.videoHeight]; await new Promise(r => setTimeout(r, 500)); // the light settles
    for (let i = 0; i < SHOTS && Date.now() - e.t < 14000; i++) {
      const p = next(); if (document.hidden || !cfg.on || !p || p.t !== q.t || p.d < NEAR) break;
      const d = shot(cam.v); if (cfg.pics && i === 1) e.pic = small();
      const r = await read(d); if (r.err) { e.err = r.err; break; }
      const a = laneSee.lane(r.see, L); e.ans.push(a); e.ms.push(r.ms); const s = r.see; e.raw.push(s.left ? [s.left.c, +s.left.edge, s.right.c, +s.right.edge, Math.round(p.d)] : [s.why, Math.round(p.d)]);
      if (!cool(heat())) { e.stop = 'warm'; break; }
    }
  } catch (err) { e.err = String(err?.name || err).slice(0, 60); if (err?.name === 'NotAllowedError') { cfg.on = false; show(); } }
  cam?.stop(); e.said = vote(e.ans); const h1 = heat(); e.c1 = h1.c; e.h1 = h1.status; e.took = Date.now() - e.t;
  LOG.push(e); while (LOG.length > 80) LOG.shift(); LOG.slice(0, -20).forEach(l => delete l.pic); keep(); clearTimeout(idle); idle = setTimeout(rest, 60000);
}
// after the turn: did the car follow it? Then its lane had to be one of the good ones
function check() { const s = S(), R = s?.route, l = look; if (!l || !l.e.took) return;
  if (R !== l.R || !s.nav || Date.now() - l.e.t > 300000) { l.e.turn = 'not followed'; look = null; keep(); return; }
  if (s.routeIdx != null && R.cum[s.routeIdx] > l.t.at + 60) { if ((s.offCount || 0) > 0) return; const e = l.e, good = e.ok.filter(Boolean).length; e.turn = 'done';
    if (e.said != null) e.res = e.ok[e.said] ? (good === 1 ? 'right' : 'fits') : 'wrong'; look = null; keep(); } }
setInterval(() => { check(); if (!cfg.on || look || document.hidden || !strong()) return; const q = next(); if (!q || q.d > FAR || q.d < 45 || q.t.seen || q.t.ok.length < 2 || q.t.ok.every(Boolean) || (S().pos?.spd || 0) < 2) return;
  q.t.seen = true; const h = heat(); if (!cool(h)) { LOG.push({ t: Date.now(), skip: h.c == null ? 'heat unknown' : 'warm', c0: h.c, h0: h.status }); keep(); return; } go(q); }, 1000);

// ---- settings: only in the Android app, and only on a phone that is strong enough ----
let box, chk, pics, note;
const tr = (a, b) => window.gpsL ? gpsL(a, b) : a;
function sum() { const a = LOG.filter(l => !l.skip), c = k => a.filter(l => l.res === k).length, hot = Math.max(...LOG.map(l => l.c1 || l.c0 || 0), 0), deg = window.gpsDec ? gpsDec(hot.toFixed(1)) : hot.toFixed(1);
  if (!LOG.length) return tr('No looks yet.', 'Aucun essai pour le moment.');
  return tr(`Looks: ${a.length}. ${c('right')} right, ${c('fits')} possible, ${c('wrong')} wrong, ${a.filter(l => l.said == null).length} not sure. Warmest: ${deg} °C.`, `Essais : ${a.length}. ${c('right')} justes, ${c('fits')} possibles, ${c('wrong')} faux, ${a.filter(l => l.said == null).length} incertains. Maximum : ${deg} °C.`); }
function show() { if (!box) return; box.hidden = !strong(); if (box.hidden) return; chk.checked = !!cfg.on; pics.checked = !!cfg.pics;
  box.querySelector('h3').textContent = tr('Lane test (camera)', 'Test des voies (caméra)');
  box.querySelector('p').textContent = tr('Before a turn, the back camera looks at the road for a few seconds. Nothing is shown while you drive. It rests when the phone is warm. The results go in your drive report.', 'Avant un virage, la caméra arrière regarde la route quelques secondes. Rien ne s’affiche pendant la conduite. Elle se repose quand le téléphone est chaud. Les résultats vont dans votre rapport de conduite.');
  chk.nextSibling.textContent = ' ' + tr('Run the lane test', 'Faire le test des voies'); pics.nextSibling.textContent = ' ' + tr('Keep one small road picture per look (last 20, on this phone)', 'Garder une petite photo de la route par essai (20 dernières, sur ce téléphone)'); note.textContent = sum(); }
function panel() {
  if (!window.MBHeat || !navigator.mediaDevices?.getUserMedia) return; const at = document.getElementById('btnDriveLog')?.previousElementSibling?.previousElementSibling; if (!at) return;
  box = document.createElement('div'); box.id = 'laneCam'; const row = () => { const l = document.createElement('label'), i = document.createElement('input'); l.className = 'row'; i.type = 'checkbox'; i.style.flex = 'none'; l.append(i, ''); l.append(document.createTextNode('')); return [l, i]; };
  const h = document.createElement('h3'), p = document.createElement('p'); p.className = 'muted'; note = document.createElement('p'); note.className = 'muted small'; let a, b; [a, chk] = row(); [b, pics] = row(); box.append(h, p, a, b, note); at.before(box);
  chk.addEventListener('change', async () => { cfg.on = chk.checked; if (cfg.on) try { (await openCamera()).stop(); } catch { cfg.on = false; } keep(); show(); if (chk.checked !== cfg.on) chk.checked = cfg.on; if (!cfg.on && note && !LOG.length) note.textContent = tr('Test off.', 'Test arrêté.'); });
  pics.addEventListener('change', () => { cfg.pics = pics.checked; if (!cfg.pics) LOG.forEach(l => delete l.pic); keep(); });
  document.getElementById('btnLayers')?.addEventListener('click', show); document.getElementById('optLang')?.addEventListener('change', () => setTimeout(show, 0));
  document.getElementById('btnDriveLogClear')?.addEventListener('click', () => { LOG.length = 0; keep(); show(); }); show();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) rest(); });
panel();
window.gpsLaneCam = { log: () => LOG, cfg, next, vote };
})();
