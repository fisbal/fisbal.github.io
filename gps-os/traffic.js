/* GPS OS live traffic and fastest routes.
   - Road closures and road works, live and keyless: Québec 511 open data (MTQ WFS, CC BY 4.0).
   - Live speeds on every road: TomTom, only on a device that already holds a key (localStorage, never in the code). Nobody is
     asked for one: TomTom's terms want a written agreement for navigation apps. The key box is hidden; five taps on the
     "Live traffic" title open it, for tests.
   - Speeds learned from your own drives, by road, direction, weekday/weekend and hour (speeds.js, stays on this device).
   - More closures and road works: Ville de Québec, Montréal, Ontario, British Columbia (roadinfo.js).
   Every trip gets up to 3 OSRM alternatives (+ TomTom's traffic-optimal path rebuilt on OSRM for turn-by-turn,
   + a Valhalla detour when every option crosses a closure). Each one is timed with traffic and the fastest wins.
   While driving it re-checks every few minutes and switches to a faster route, like Waze/Google. */
(() => {
const map = window.gpsMap, S = window.gpsS;
if (!map || !S) return;
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const OSRM = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const MTQ = L => `https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=GetFeature&typeNames=ms:${L}&outputFormat=geojson&srsName=EPSG:4326`;
const TT = 'https://api.tomtom.com';
const QC_BOX = [-79.9, 44.9, -56.9, 62.7];
const cfg = { show: store.get('trafficShow', true), key: '', keyOk: null };
// TomTom can be switched off for every device at once (roadinfo.js): a key saved here is then left alone, unused
const savedKey = () => window.gpsRoads?.tomtom === false ? '' : store.get('ttKey', '');
cfg.key = savedKey();

/* ---------- words ---------- */
const W = {
  en: { faster: m => `Faster route found. You save ${m} minutes.`, closed: 'Road closed ahead. Finding a way around.', jam: m => `Heavy traffic ahead, about ${m} minutes of delay.`,
    fastest: 'Fastest', slower: m => `+${m} min`, delay: m => `${m} min traffic`, clear: 'traffic clear', works: 'road works', closure: 'closed road avoided', closedOn: 'road closed on this route', closedShort: 'closed', via: 'via',
    head: 'Live traffic', show: 'Show traffic, closures and road works', key: 'TomTom key', keyPh: 'for tests only',
    on: 'Live speeds on every road: ON (TomTom).', bad: 'Live speeds are off: TomTom refused the key saved on this device. Closures, road works and speeds learned from your drives still work.',
    off: 'Now using: closures and road works (Québec 511, Québec City, Montréal, Ontario, British Columbia) and speeds learned from your drives.', learned: n => `${n} road spots learned from your drives.`, askTitle: m => `Faster route: save ${m} min`, askClosedT: 'Road closed ahead', rJam: (m, r) => `Heavy traffic ahead${r ? ' on ' + r : ''}${m ? `, about ${m} min of delay` : ''}.`, rSlow: (m, r) => `Slow traffic ahead${r ? ' on ' + r : ''}${m ? `, about ${m} min of delay` : ''}.`, rAcc: r => `Accident or incident ahead${r ? ' on ' + r : ''}.`, rWorks: r => `Road works ahead${r ? ' on ' + r : ''}.`, rClosed: r => `The road ahead is closed${r ? ': ' + r : ''}.`, rBetter: 'Traffic is moving better on another way.',
    take: 'Take it', keep: 'Keep my route', save: m => `−${m} min`, sayAsk: (why, m) => `${why} Another way saves ${m} minutes. Tap Take it to switch.`, sayClosed: why => `${why} Tap Take it for the detour.`, switched: 'New route set.', kept: 'Keeping your route.', fJam: 'Heavy traffic (stop and go)', fSlow: 'Slow traffic', fOk: 'Traffic moving normally', fClosed: 'Road closed', fPct: n => `Cars are moving at about ${n}% of the usual speed here, right now.`, legend: ['Moving', 'Slow', 'Heavy', 'Closed', 'Tap a coloured road to see what it means.'] },
  fr: { faster: m => `Itinéraire plus rapide trouvé. Vous gagnez ${m} minutes.`, closed: 'Route fermée devant. Recherche d’un détour.', jam: m => `Circulation dense devant, environ ${m} minutes de retard.`,
    fastest: 'Le plus rapide', slower: m => `+${m} min`, delay: m => `${m} min de trafic`, clear: 'circulation fluide', works: 'travaux', closure: 'fermeture évitée', closedOn: 'route fermée sur ce trajet', closedShort: 'fermé', via: 'par',
    head: 'Trafic en direct', show: 'Afficher le trafic, les fermetures et les travaux', key: 'Clé TomTom', keyPh: 'pour les essais seulement',
    on: 'Vitesses en direct sur toutes les routes : ACTIVÉ (TomTom).', bad: 'Vitesses en direct désactivées : TomTom a refusé la clé de cet appareil. Les fermetures, les travaux et les vitesses apprises de vos trajets fonctionnent toujours.',
    off: 'En ce moment : fermetures et travaux (Québec 511, Ville de Québec, Montréal, Ontario, Colombie-Britannique) et vitesses apprises de vos trajets.', learned: n => `${n} endroits appris de vos trajets.`, askTitle: m => `Itinéraire plus rapide : ${m} min de moins`, askClosedT: 'Route fermée devant', rJam: (m, r) => `Circulation très dense devant${r ? ' sur ' + r : ''}${m ? `, environ ${m} min de retard` : ''}.`, rSlow: (m, r) => `Circulation lente devant${r ? ' sur ' + r : ''}${m ? `, environ ${m} min de retard` : ''}.`, rAcc: r => `Accident ou incident devant${r ? ' sur ' + r : ''}.`, rWorks: r => `Travaux devant${r ? ' sur ' + r : ''}.`, rClosed: r => `La route devant est fermée${r ? ' : ' + r : ''}.`, rBetter: 'La circulation est plus fluide par un autre chemin.',
    take: 'Je le prends', keep: 'Garder mon trajet', save: m => `−${m} min`, sayAsk: (why, m) => `${why} Un autre chemin vous fait gagner ${m} minutes. Touchez Je le prends pour changer.`, sayClosed: why => `${why} Touchez Je le prends pour le détour.`, switched: 'Nouvel itinéraire.', kept: 'Vous gardez votre trajet.', fJam: 'Circulation très dense (arrêts fréquents)', fSlow: 'Circulation lente', fOk: 'Circulation normale', fClosed: 'Route fermée', fPct: n => `Les autos roulent à environ ${n} % de la vitesse habituelle ici, en ce moment.`, legend: ['Fluide', 'Lent', 'Dense', 'Fermé', 'Touchez une route colorée pour savoir ce que ça veut dire.'] }
};
const w = k => (W[String(window.gpsI18n?.lang || navigator.language || 'en').slice(0, 2)] || W.en)[k] ?? W.en[k];
const say = t => { try { window.gpsSay?.(t); } catch {} };
const toast = (t, ms) => { try { window.gpsToast?.(t, ms); } catch {} };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- geometry ---------- */
function hav(a, b) {
  const R = 6371000, t = Math.PI / 180, dLa = (b[1] - a[1]) * t, dLo = (b[0] - a[0]) * t;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * t) * Math.cos(b[1] * t) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function distToLine(p, c) {
  let best = Infinity; const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540;
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - p[0]) * k, ay = (c[i][1] - p[1]) * ky, bx = (c[i + 1][0] - p[0]) * k, by = (c[i + 1][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + t * dx, ay + t * dy); if (d < best) best = d;
  }
  return best;
}
/* "Is this point within r metres of that line?" asked thousands of times: the line's pieces are sorted once into small squares,
   so a trip across a continent (100,000 points) is compared at once instead of freezing the phone. r at most 60 m. */
const grids = new WeakMap(), CELL = 0.01, SLOT = (x, y) => x * 40000 + y;
function nearLine(p, c, r) {
  let g = grids.get(c);
  if (!g || g.n !== c.length) {
    g = { n: c.length, m: new Map() };
    for (let i = 0; i < c.length - 1; i++) {
      const a = c[i], b = c[i + 1], py = 0.0006, px = py / Math.max(0.05, Math.cos(a[1] * Math.PI / 180));
      const x0 = Math.floor((Math.min(a[0], b[0]) - px) / CELL), x1 = Math.floor((Math.max(a[0], b[0]) + px) / CELL), y0 = Math.floor((Math.min(a[1], b[1]) - py) / CELL), y1 = Math.floor((Math.max(a[1], b[1]) + py) / CELL);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 5000) { (g.big ||= []).push(i); continue; } // one very long straight piece (a ferry)
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = SLOT(x, y), l = g.m.get(k); if (l) l.push(i); else g.m.set(k, [i]); }
    }
    grids.set(c, g);
  }
  const hit = i => distToLine(p, [c[i], c[i + 1]]) < r;
  return !!g.m.get(SLOT(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)))?.some(hit) || !!g.big?.some(hit);
}
const lineLen = c => { let s = 0; for (let i = 1; i < c.length; i++) s += hav(c[i - 1], c[i]); return s; };
function sample(c, step) { // points every `step` metres along a line
  const out = [c[0]]; let carry = 0;
  for (let i = 1; i < c.length; i++) {
    const d = hav(c[i - 1], c[i]); let pos = step - carry;
    while (pos <= d) { const f = pos / d; out.push([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f]); pos += step; }
    carry = (carry + d) % step;
  }
  if (out.length < 2) out.push(c[c.length - 1]);
  return out;
}
const bbox = c => c.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [180, 90, -180, -90]);
const meet = (a, b, pad) => a[0] - pad <= b[2] && b[0] - pad <= a[2] && a[1] - pad <= b[3] && b[1] - pad <= a[3];
const inBox = (p, b) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3];
const bearing = (a, b) => { const t = Math.PI / 180, y = Math.sin((b[0] - a[0]) * t) * Math.cos(b[1] * t), x = Math.cos(a[1] * t) * Math.sin(b[1] * t) - Math.sin(a[1] * t) * Math.cos(b[1] * t) * Math.cos((b[0] - a[0]) * t); return (Math.atan2(y, x) / t + 360) % 360; };
function share(a, b) { // how much of route a runs on route b (0..1)
  const pts = sample(a, 150); let n = 0;
  for (const p of pts) if (nearLine(p, b, 25)) n++;
  return n / pts.length;
}

/* ---------- Québec 511: closures and road works, live, no key ---------- */
let qc = { feats: [], t: 0, busy: null };
const parseQC = s => { const d = s ? new Date(String(s).replace(/\//g, '-').replace(' ', 'T')) : null; return d && !isNaN(d) ? d.getTime() : null; };
function classify(entrave, major) {
  const e = String(entrave || '').trim(), x = e.toLowerCase();
  if (!e) return null;
  if (/^fermeture\s*$|route fermée|fermeture complète|pont fermé|accès fermé|fermeture hivernale/.test(x) || x === 'fermeture') return { kind: 'closed', pen: 3600 };
  if (/alternance|contresens/.test(x)) return { kind: 'lane', pen: 240 };
  if (/fermeture de \d+ voies? sur|réduction du nombre|fermeture de la voie|voies? déviées|rétrécies/.test(x)) return { kind: 'lane', pen: major ? 180 : 90 };
  if (/accotement|aucune fermeture|hors normes/.test(x)) return { kind: 'works', pen: 15 };
  if (/traversier|traverse|service/.test(x)) return null;
  return { kind: 'works', pen: 45 };
}
async function loadQC(force) {
  if (!force && Date.now() - qc.t < 4 * 60e3) return qc.feats;
  if (qc.busy) return qc.busy;
  qc.busy = (async () => {
    const fr = String(window.gpsI18n?.lang || 'en').startsWith('fr'), now = Date.now(), out = [];
    const [ev, ch] = await Promise.all(['evenements', 'chantiers_mtmdet'].map(L => fetch(MTQ(L)).then(r => r.json()).catch(() => null)));
    for (const f of ev?.features || []) {
      const p = f.properties || {}, c = classify(p.entrave, true); if (!c || f.geometry?.type !== 'LineString') continue;
      out.push({ ...c, id: 'e' + p.identifiant, coords: f.geometry.coordinates, title: `${p.entrave}${p.cause ? ' · ' + p.cause : ''}`,
        text: [p.localisation, p.municipalite, p.direction, p.duree && 'Durée : ' + p.duree, p.detour && 'Détour : ' + p.detour].filter(Boolean).join('\n') });
    }
    for (const f of ch?.features || []) {
      const p = f.properties || {}, a = parseQC(p.debut), b = parseQC(p.fin);
      if ((a && a > now) || (b && b < now)) continue;
      const c = classify(p.entrave, /majeure/i.test(p.entraveType || '')); if (!c || f.geometry?.type !== 'LineString') continue;
      out.push({ ...c, id: 'c' + p.identifiant, coords: f.geometry.coordinates, title: String(p.entrave || '').split('\n')[0],
        text: (fr ? p.descriptionFrancais : p.descriptionAnglais || p.descriptionFrancais) || p.localisation || '' });
    }
    for (const f of out) f.box = bbox(f.coords);
    if (ev || ch) { qc.feats = out; qc.t = Date.now(); }
    drawQC(); return qc.feats;
  })().finally(() => { qc.busy = null; });
  return qc.busy;
}
/* every official list for a part of the map: Québec 511 here, the cities and other provinces in roadinfo.js.
   ms: how long a trip may wait for it. What is late is there for the next look. */
const roadBox = p => { const b = bbox(p); return [b[0] - .02, b[1] - .02, b[2] + .02, b[3] + .02]; };
const meets = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const boxed = l => { for (const f of l || []) f.box ||= bbox(f.coords); return l || []; };
const known = box => [...(meets(box, QC_BOX) ? qc.feats : []), ...boxed(window.gpsRoads?.feats(box))];
async function roadsFor(box, ms) {
  await Promise.all([meets(box, QC_BOX) && loadQC(), window.gpsRoads?.load(box)].map(p => p && soon(p, ms).catch(() => {})));
  return known(box);
}
function nearSeg(p, c) { // the piece of a line next to a point: how far, and which way the line runs there
  const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540; let d = Infinity, brg = 0;
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - p[0]) * k, ay = (c[i][1] - p[1]) * ky, dx = (c[i + 1][0] - c[i][0]) * k, dy = (c[i + 1][1] - c[i][1]) * ky, l = dx * dx + dy * dy; if (!l) continue;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)), q = Math.hypot(ax + t * dx, ay + t * dy); if (q < d) { d = q; brg = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360; }
  }
  return { d, brg };
}
const plainName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(rue|avenue|av|boulevard|boul|chemin|place|cote|street|road|highway|hwy|route|de la|de|des|du|d|la|le|les|l|est|ouest|nord|sud)\b/g, ' ').replace(/ +/g, ' ').trim();
function onStreet(r, p, street) { // does the trip run on a street with this name at this place?
  const want = plainName(street); if (!want) return false; let best = null, d = 50;
  for (const st of r?.steps || (r?.legs || []).flatMap(l => l.steps || [])) { const c = st.geometry?.coordinates; if (!c || c.length < 2) continue; const x = nearSeg(p, c).d; if (x < d) { d = x; best = st; } }
  return !!best && [best.name, best.ref].some(n => String(n || '').split(';').some(m => plainName(m) === want));
}
// which closures / works does a route run through (not just cross over or under)
function hits(coords, feats, r) {
  if (!feats.length) return [];
  const rb = bbox(coords), out = [];
  for (const f of feats) {
    if (!meet(rb, f.box, 0.002)) continue;
    if (f.point) { // only its place is known: the trip must pass there, on that street
      if (!nearLine(f.coords[0], coords, f.reach || 25) || !onStreet(r, f.coords[0], f.street)) continue;
    } else {
      const len = lineLen(f.coords), pts = sample(f.coords, Math.max(8, Math.min(25, len / 4)));
      let n = 0; for (const p of pts) if (nearLine(p, coords, 18)) n++;
      if (!(n >= 2 && (n / pts.length >= 0.5 || n * 25 >= 120))) continue;
    }
    // closed one way only: the other way is free
    if (f.brg != null && Math.abs((nearSeg(f.coords[f.coords.length >> 1], coords).brg - f.brg + 540) % 360 - 180) > 80) continue;
    out.push(f);
  }
  return out;
}

/* ---------- speeds learned from your own drives (stay on this device) ----------
   speeds.js learns each road in each direction. The first memory below mixed both directions of a road and the roads beside it:
   it learns nothing new and only answers where speeds.js knows nothing yet. */
const learn = store.get('learn', {});
const cell = (lng, lat) => Math.round(lat * 900) + ':' + Math.round(lng * 650); // ~120 m squares
function learned(lng, lat, d) {
  const c = cell(lng, lat), h = d.getHours(), we = d.getDay() % 6 === 0 ? 'e' : 'w';
  for (const hh of [h, (h + 23) % 24, (h + 1) % 24]) { const v = learn[c + '|' + we + hh]; if (v && v[1] >= 3) return v[0]; }
  return null;
}
/* The route server counts every road at 80% of its speed limit (its "speed_reduction"). Too slow in the open:
   100 km/h highways are counted at 80, so Québec to Rimouski came out 40 minutes too long. Open-road steps get the limit back.
   Too fast in town: it counts almost no red lights, stop signs or slow corners. Two real drives (2026-12) took 1.26 and 1.36
   times its town time, so town steps get 30% more, fading out between 50 and 61 km/h. */
const paceFix = (v, town = 1.3) => v >= 17 ? 0.8 : v <= 14 ? town : town - (town - 1) * (v - 14) / 3;
// routes planned on the device already count about 10% more than the server in town, and open roads right
function townTime(r) {
  if (!r || r._open || !r.legs) return r; r._open = true; let more = 0;
  for (const l of r.legs) { let c = 0; for (const s of l.steps || []) { const v = s.duration > 0 ? s.distance / s.duration : 99; if (v < 17) { const x = s.duration * (paceFix(v, 1.18) - 1); s.duration += x; c += x; } } l.duration += c; more += c; }
  r.duration += more; return r;
}
function openRoad(r) {
  if (!r || r._open || !r.legs) return r; r._open = true;
  let cut = 0;
  for (const l of r.legs) {
    let c = 0;
    for (const s of l.steps || []) if (s.duration > 0) { const x = s.duration * (1 - paceFix(s.distance / s.duration)); c += x; s.duration -= x; }
    const a = l.annotation; if (a?.duration) a.duration = a.duration.map((t, i) => t > 0 ? t * paceFix(a.distance[i] / t) : t);
    l.duration -= c; cut += c;
  }
  r.duration -= cut; return r;
}
/* Time left on the way being driven: the steps still ahead, the same sum the trip bar shows (navui.js). */
function timeLeft(r) {
  const i = Math.max(1, S.stepIdx || 1), p = r.steps[i - 1], d = window.gpsToTurn?.(r, i);
  let t = p?.distance ? p.duration * (d == null ? 1 : Math.min(1, d / p.distance)) : 0;
  for (let k = i; k < r.steps.length; k++) t += r.steps[k].duration;
  return t;
}
function keylessTime(r) { // OSRM time, with your learned speeds where you have driven before
  const d = new Date(), pts = r.geometry?.coordinates || []; let t = r.duration, any = 0, j = 0, gone = 0; // gone = seconds driven when the car gets to this place
  for (const leg of r.legs || []) {
    const a = leg.annotation;
    if (!a?.distance) continue;
    for (let i = 0; i < a.distance.length; i++, j++) { // annotation i spans overview points j..j+1
      const dist = a.distance[i], base = a.duration[i], sp = dist / Math.max(base, 0.1), p = pts[Math.min(j, pts.length - 1)];
      const q = pts[Math.min(j + 1, pts.length - 1)], top = sp * (sp < 15 ? 1.7 : 1.3); if (!p || !dist) continue;
      const brg = (Math.atan2((q[0] - p[0]) * Math.cos(p[1] * Math.PI / 180), q[1] - p[1]) * 180 / Math.PI + 360) % 360;
      const n = Math.max(1, Math.ceil(dist / 50)); // long straight pieces are asked every 50 m
      let hit = 0;
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n, x = p[0] + (q[0] - p[0]) * f, y = p[1] + (q[1] - p[1]) * f, v = window.gpsSpeeds?.at(x, y, brg, d);
        const now = gone < 1500 ? window.gpsShare?.at(x, y, brg) : null, ls = now || v || learned(x, y, d); // what others tell counts for the next 25 minutes only
        const usual = ls ? null : window.gpsBuses?.at(x, y, brg, +d + gone * 1000); // Montréal: how slow it usually is at the hour the car gets there
        if (usual) { t += base / n / usual - base / n; }
        if (ls) { hit = 1; t += dist / n / Math.max(now || v ? 0.3 : 1.5, Math.min(ls, top)) - base / n; }
      }
      any += hit; gone += base;
    }
  }
  r.pieces = j; return { time: t, learned: any };
}

/* ---------- TomTom (only on a device that holds a key) ---------- */
const ttQ = () => `key=${encodeURIComponent(cfg.key)}&traffic=true&travelMode=car&routeType=fastest&sectionType=traffic&computeTravelTimeFor=all&routeRepresentation=polyline`;
function ttParse(j) {
  const r = j?.routes?.[0]; if (!r) throw new Error('no TomTom route');
  const pts = r.legs.flatMap(l => l.points).map(p => [p.longitude, p.latitude]);
  const secs = (r.sections || []).filter(s => s.sectionType === 'TRAFFIC' && s.endPointIndex > s.startPointIndex).map(s => ({
    a: s.startPointIndex, b: s.endPointIndex, delay: s.delayInSeconds || 0, speed: s.effectiveSpeedInKmh,
    cat: s.simpleCategory === 'ROAD_CLOSURE' ? 'closed' : s.simpleCategory === 'ROAD_WORK' ? 'works' : s.magnitudeOfDelay >= 3 ? 'jam' : 'slow', raw: s.simpleCategory, tec: s.tec?.causes?.[0]?.mainCauseCode
  }));
  return { pts, secs, time: r.summary.travelTimeInSeconds, base: r.summary.noTrafficTravelTimeInSeconds ?? r.summary.travelTimeInSeconds - (r.summary.trafficDelayInSeconds || 0), delay: r.summary.trafficDelayInSeconds || 0, dist: r.summary.lengthInMeters };
}
async function ttFetch(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  if (r.status === 401 || r.status === 403) { cfg.keyOk = false; status(); throw new Error('TomTom key refused'); }
  if (!r.ok) throw new Error('TomTom ' + r.status);
  if (cfg.keyOk !== true) { cfg.keyOk = true; status(); }
  return ttParse(await r.json());
}
const ll = p => `${p[1].toFixed(6)},${p[0].toFixed(6)}`;
const ttBest = (a, b) => ttFetch(`${TT}/routing/1/calculateRoute/${ll(a)}:${ll(b)}/json?${ttQ()}`);
function ttScore(coords) { // live travel time of exactly this path
  let gap = 15, pts;
  do { pts = [coords[0]]; for (const p of coords) if (hav(pts[pts.length - 1], p) >= gap) pts.push(p); gap *= 1.6; } while (pts.length > 1500);
  if (pts[pts.length - 1] !== coords[coords.length - 1]) pts.push(coords[coords.length - 1]);
  return ttFetch(`${TT}/routing/1/calculateRoute/${ll(coords[0])}:${ll(coords[coords.length - 1])}/json?${ttQ()}`,
    { supportingPoints: pts.map(p => ({ latitude: +p[1].toFixed(6), longitude: +p[0].toFixed(6) })) });
}

/* ---------- routes ---------- */
const OSRM_Q = 'overview=full&geometries=geojson&steps=true', EACH = '&annotations=distance,duration,speed', FAR = 1000e3; // farther than this (straight line, metres): one route, without the details of every small piece
function mergeLegs(r) { // one leg, one depart and one arrive, so via points never show up as stops
  if (r.legs.length < 2) return r;
  const steps = r.legs.flatMap((l, i) => l.steps.filter(s => !((s.maneuver.type === 'arrive' && i < r.legs.length - 1) || (s.maneuver.type === 'depart' && i > 0))));
  const ann = { distance: [], duration: [], speed: [] };
  for (const l of r.legs) for (const k in ann) ann[k].push(...(l.annotation?.[k] || []));
  r.legs = [{ steps, distance: r.distance, duration: r.duration, summary: r.legs.map(l => l.summary).filter(Boolean).join(', '), annotation: ann }];
  return r;
}
async function osrm(pts, extra = '', via = null) { // via: direction and radius of each point between, [[degrees, metres], ...]
  // moving car: start the way it drives (no route that begins with a U-turn behind you)
  const mid = via || Array(pts.length - 2).fill(null), b = window.gpsStartBrg, brgs = s => s || via ? '&bearings=' + [s, ...mid.map(v => v ? v[0] + ',35' : ''), ''].join(';') : '', rads = s => s || via ? '&radiuses=' + [s || 'unlimited', ...mid.map(v => v ? v[1] : 'unlimited'), 'unlimited'].join(';') : '';
  const brg = brgs(b != null ? Math.round(b) % 360 + ',60' : '');
  // standing still: the way you were facing, on a road within 30 m; no such road = any direction
  const close = b != null && window.gpsStartNear, near = rads(close ? '30' : '');
  const ask = async q => (await fetch(`${OSRM}${pts.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join(';')}?${OSRM_Q}${hav(pts[0], pts[pts.length - 1]) > FAR ? '' : EACH}${extra}${q}`, { signal: AbortSignal.timeout(12000) })).json();
  let j = await ask(brg + near); if (j.code !== 'Ok' && close) j = await ask(brgs('') + rads(''));
  window.gpsTraffic.heard = Date.now();
  if (j.code !== 'Ok') throw new Error(j.message || j.code);
  return j;
}
// seconds lost at works. An unsure closing (soft) sends the trip around when that is easy, but is not counted in the arrival time
const waits = h => h.reduce((s, x) => s + (x.kind === 'closed' || x.soft ? 0 : x.pen), 0), doubt = h => h.reduce((s, x) => s + (x.soft ? x.pen : 0), 0);
// a route from the second server (places.js), given the same closures, road works and later checks as the others
function dress(j) {
  const routes = j.routes.map(r => { const h = hits(r.geometry.coordinates, known(roadBox(r.geometry.coordinates)), r), block = h.filter(x => x.kind === 'closed').length * 3600;
    return finish({ r, src: 'valhalla', hits: h, block, time: r.duration + block + waits(h) }); });
  return { code: 'Ok', routes, traffic: { live: false } };
}
// TomTom's traffic-optimal path, rebuilt on OSRM through 3 via points so turn-by-turn works the same
async function guided(tb, n = 3) {
  const c = tb.pts, L = lineLen(c), want = Array.from({ length: n }, (_, i) => (i + 1) / (n + 1)).map(f => f * L), vias = [];
  let s = 0, k = 0;
  for (let i = 1; i < c.length && k < want.length; i++) { s += hav(c[i - 1], c[i]); if (s >= want[k]) { vias.push([c[i], Math.round(bearing(c[i - 1], c[Math.min(i + 3, c.length - 1)]))]); k++; } }
  const pts = [c[0], ...vias.map(v => v[0]), c[c.length - 1]];
  const j = await osrm(pts, '&continue_straight=true', vias.map(v => [v[1], 40]));
  const r = mergeLegs(j.routes[0]);
  if (r.distance > tb.dist * 1.15 + 300) throw new Error('guided route drifted');
  return r;
}
// a Valhalla route that steers around closed roads (OSRM can't avoid an area)
async function aroundClosures(a, b, closed) {
  // a long closure is a few small gates across the road: a box around all of it would close the roads beside it too
  const gates = closed.slice(0, 20).flatMap(f => { const c = f.coords; if (lineLen(c) < 400) return [f.box]; const q = sample(c, lineLen(c) / 6); return [1, 3, 5].map(i => q[Math.min(i, q.length - 1)]).map(p => [...p, ...p]); });
  const polys = gates.map(([x0, y0, x1, y1]) => { const p = 0.0004; return [[x0 - p, y0 - p], [x1 + p, y0 - p], [x1 + p, y1 + p], [x0 - p, y1 + p], [x0 - p, y0 - p]]; });
  const body = { locations: [{ lon: a[0], lat: a[1] }, { lon: b[0], lat: b[1] }], costing: 'auto', format: 'osrm', shape_format: 'geojson', exclude_polygons: polys, directions_options: { units: 'kilometers', language: String(window.gpsI18n?.lang || 'en').startsWith('fr') ? 'fr-FR' : 'en-US' } };
  const j = await (await fetch(VALHALLA + '?json=' + encodeURIComponent(JSON.stringify(body)))).json();
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error('no detour');
  return j.routes[0];
}
function trafficFeatures(c) {
  const f = [];
  if (c.tt) for (const s of c.tt.secs) f.push({ type: 'Feature', properties: { cat: s.cat }, geometry: { type: 'LineString', coordinates: c.tt.pts.slice(s.a, s.b + 1) } });
  for (const h of c.hits) if (h.kind !== 'closed' && !h.point) f.push({ type: 'Feature', properties: { cat: h.kind === 'lane' ? 'slow' : 'works' }, geometry: { type: 'LineString', coordinates: h.coords } });
  return f;
}
function finish(c) { // traffic time into the route itself, so every ETA in the app includes traffic
  const r = c.r, base = r.duration, eta = Math.max(c.time - c.block, base * 0.45);
  const k = eta / (base || 1);
  if (!r._base) { r._base = base; for (const l of r.legs) for (const s of l.steps) s.duration *= k; r.duration = eta; }
  r.traffic = { delay: Math.max(0, Math.round(eta - (c.tt ? c.tt.base : base))), live: !!c.tt, works: c.hits.filter(h => h.kind !== 'closed').length, closedAvoided: c.avoided, closed: c.block > 0, src: c.src, features: trafficFeatures(c), learned: c.learned || 0, pieces: c.r.pieces || 0 };
  return r;
}
const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
// the way this device finds by itself on the saved streets: a second opinion on the server's (which counts highways too slow)
function ownWay(a, b, quick) {
  const o = window.gpsOffline; if (!o || S.mode !== 'car' || hav(a, b) > 60000 || !window.gpsWorld?.saved?.(a) || !window.gpsWorld.saved(b)) return Promise.reject(new Error('no saved streets'));
  return o.route(a, b, 'car', window.gpsStartBrg, { quick, back: window.gpsRefusing?.(null) }).then(j => { const r = j.routes[0]; return { pts: r.geometry.coordinates, dist: r.distance }; });
}
// the driver left the route: ways that go on along the road being driven, past a point ahead
function onward(a, b) {
  const h = window.gpsStartBrg; if (h == null) return [];
  return [900, 2500].filter(d => d < hav(a, b) * .8).map(d => { const r = h * Math.PI / 180, p = [a[0] + Math.sin(r) * d / (Math.cos(a[1] * Math.PI / 180) * 111320), a[1] + Math.cos(r) * d / 110540]; return osrm([a, p, b], '&continue_straight=true').then(j => mergeLegs(j.routes[0])); });
}
/* quick: a new route while driving. It must come at once: nothing is waited for longer than about a second, and the
   regular check every few minutes does the rest. */
async function plan(from, dest, { quick = false } = {}) {
  if (window.gpsTruck?.rig()) return window.gpsTruck.plan(from, dest, { quick }); // a truck or a bus has its own planner
  const a = [from.lng, from.lat], b = [dest.lng, dest.lat];
  const quebec = inBox(a, QC_BOX) || inBox(b, QC_BOX), area = roadBox([a, b]);
  const live = !!cfg.key && cfg.keyOk !== false && navigator.onLine;
  const back = r => window.gpsBack?.(r.geometry.coordinates, dest) || 0;
  const own = S.nav && !quick ? Promise.resolve(null) : ownWay(a, b, quick).catch(() => null), t0 = Date.now();
  const [j, feats, , , tb] = await Promise.all([
    osrm([a, b], hav(a, b) > FAR ? '' : '&alternatives=3'),
    roadsFor(area, quick ? 1200 : 5000), // a service that does not answer must not hold the route
    window.gpsBuses ? soon(window.gpsBuses.load(area), quick ? 300 : 2500).catch(() => {}) : null,
    window.gpsShare?.on ? soon(window.gpsShare.load(area), quick ? 800 : 2500).catch(() => {}) : null,
    live ? soon(ttBest(a, b), quick ? 1200 : 8000).catch(() => null) : null
  ]);
  const cands = j.routes.map(r => ({ r, src: 'osrm' }));
  // the best route without exits that only lead back to the same highway, judged on traffic and closures like the others
  if (hav(a, b) <= FAR) try { const m = await window.gpsStayOnMain?.(j.routes[0]); if (m) cands.unshift({ r: m, src: 'osrm', stay: 30 }); } catch {}
  // the driver has just refused this way: look for one that goes on ahead
  const stuck = !!window.gpsRefusing?.(dest) && cands.every(c => back(c.r));
  if (stuck) for (const x of await Promise.allSettled(onward(a, b).map(p => soon(p, 1200)))) if (x.status === 'fulfilled') cands.push({ r: x.value, src: 'osrm' });
  // the device's own way, when it is another one, told by the server so the turns, lanes and signs are the same as always
  try {
    const o = await soon(own, Math.max(50, (!quick ? 3000 : stuck ? 1200 : 300) - (Date.now() - t0)));
    if (o && !cands.some(c => share(o.pts, c.r.geometry.coordinates) > 0.92)) cands.push({ r: await soon(guided(o, Math.max(3, Math.min(12, Math.round(o.dist / 1200)))), quick ? 1200 : 3000), src: 'own' });
  } catch {}
  for (const c of cands) openRoad(c.r); // after gpsStayOnMain, which compares the server's own times
  for (const c of cands) c.hits = hits(c.r.geometry.coordinates, feats, c.r);
  if (cands.every(c => c.hits.some(h => h.kind === 'closed'))) {
    const closed = [...new Set(cands.flatMap(c => c.hits.filter(h => h.kind === 'closed')))];
    try { const r = await aroundClosures(a, b, closed); cands.push({ r, src: 'valhalla', hits: hits(r.geometry.coordinates, feats, r), avoided: true }); } catch {}
  }
  const score = async c => {
    c.block = c.hits.filter(h => h.kind === 'closed').length * 3600;
    if (live) { try { c.tt = await soon(ttScore(c.r.geometry.coordinates), quick ? 1500 : 8000); c.time = c.tt.time + c.block; return; } catch {} }
    const k = keylessTime(c.r); c.learned = k.learned;
    c.time = k.time + c.block + waits(c.hits);
  };
  await Promise.all(cands.map(score));
  // live times for some and not for others can't be compared: all of them without, then
  if (cands.some(c => c.tt) && !cands.every(c => c.tt)) for (const c of cands) { c.tt = null; const k = keylessTime(c.r); c.learned = k.learned; c.time = k.time + c.block + waits(c.hits); }
  if (tb) {
    const best = Math.min(...cands.map(c => c.time));
    if (!quick && tb.time < best - Math.max(60, best * 0.04) && !cands.some(c => share(tb.pts, c.r.geometry.coordinates) > 0.92)) {
      try { const r = openRoad(await guided(tb)); const c = { r, src: 'tomtom', hits: hits(r.geometry.coordinates, feats, r) }; await score(c); cands.push(c); } catch {}
    }
  }
  // fastest first; between two that take about the same time, the shorter one (10 s for each km more)
  for (const c of cands) c.rank = c.time + doubt(c.hits) - (c.stay || 0) + back(c.r) + c.r.distance * .01;
  cands.sort((x, y) => x.rank - y.rank);
  // drop near-duplicates of a faster route
  const keep = [];
  for (const c of cands) if (!keep.some(k => share(c.r.geometry.coordinates, k.r.geometry.coordinates) > 0.9)) keep.push(c);
  const routes = keep.slice(0, 3).map(finish);
  return { code: 'Ok', routes, traffic: { live: routes[0].traffic.live, quebec } };
}

/* ---------- map layers ---------- */
const empty = () => ({ type: 'FeatureCollection', features: [] });
const fc = f => ({ type: 'FeatureCollection', features: f });
const FLOW_IDS = ['tt-flow-ok', 'tt-flow-full', 'tt-flow-side'], TAP_IDS = [...FLOW_IDS, 'r3d-tslow', 'r3d-tjam', 'r3d-tclosed'], JAM = 0.35, SLOW = 0.6;
let askOpen = null, declined = 0;
const TCOL = { closed: '#7a0010', red: '#e3261f', yellow: '#ff8a1f', green: '#1fb455' }; // same colours as the lane tint in roads3d.js
const COL = { closed: '#b0001e', jam: '#e5252a', slow: '#ff9500', works: '#f5c400', lane: '#ff9500' };
let altData = empty(), trafficData = empty();
function firstOf(test) { return map.getStyle()?.layers.find(test)?.id; }
function addLayers() {
  if (!map.getStyle()) return;
  const night = S.style === 'neon';
  // live flow (TomTom vector flow tiles): thin bands drawn on the road, each direction just right of the centre line.
  // Only real slowdowns are coloured up close; green on main roads only when zoomed out (city overview).
  for (const id of FLOW_IDS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource('tt-flow')) map.removeSource('tt-flow');
  if (cfg.show && cfg.key && cfg.keyOk !== false) {
    map.addSource('tt-flow', { type: 'vector', minzoom: 5, maxzoom: 18, attribution: 'Traffic © TomTom',
      tiles: [`${TT}/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf?key=${encodeURIComponent(cfg.key)}`] });
    const lvl = ['to-number', ['get', 'traffic_level'], 1], closed = ['has', 'road_closure'];
    const big = ['in', ['get', 'road_type'], ['literal', ['Motorway', 'International road', 'Major road', 'Secondary road']]];
    const one = ['==', ['get', 'traffic_road_coverage'], 'one_side'];
    const slow = ['any', closed, ['<', lvl, SLOW]];
    const color = ['case', closed, TCOL.closed, ['step', lvl, TCOL.red, JAM, TCOL.yellow, SLOW, TCOL.green]];
    const width = ['interpolate', ['linear'], ['zoom'], 6, 1, 12, 2, 15, 3, 18, 4, 22, 6];
    // a small offset: TomTom's road lines are not the OSM ones, so a big offset would push bands onto kerbs
    const off = ['interpolate', ['linear'], ['zoom'], 10, 1, 15, 2.2, 18, 3.5, 22, 6];
    const before = firstOf(l => l.id === 'route-alts-casing') || firstOf(l => l.id === 'route-glow') || firstOf(l => l.type === 'symbol');
    const lay = { 'line-cap': 'round', 'line-join': 'round' }, src = { type: 'line', source: 'tt-flow', 'source-layer': 'Traffic flow', layout: lay };
    const paint = o => ({ 'line-color': color, 'line-width': width, 'line-opacity': 0.92, 'line-blur': 0.4, ...(o ? { 'line-offset': off } : {}) });
    map.addLayer({ id: 'tt-flow-ok', ...src, maxzoom: 14, filter: ['all', big, ['!', slow]], paint: { ...paint(false), 'line-opacity': 0.75 } }, before);
    map.addLayer({ id: 'tt-flow-full', ...src, filter: ['all', ['!', one], slow], paint: paint(false) }, before);
    map.addLayer({ id: 'tt-flow-side', ...src, filter: ['all', one, slow], paint: paint(true) }, before);
  }
  if (!map.getSource('route-alts')) map.addSource('route-alts', { type: 'geojson', data: altData });
  if (!map.getLayer('route-alts')) {
    const before = map.getLayer('route-glow') ? 'route-glow' : undefined, lay = { 'line-cap': 'round', 'line-join': 'round' };
    map.addLayer({ id: 'route-alts-casing', type: 'line', source: 'route-alts', layout: lay, paint: { 'line-color': night ? '#0b1224' : '#5f6b7d', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 5, 15, 11] } }, before);
    map.addLayer({ id: 'route-alts', type: 'line', source: 'route-alts', layout: lay, paint: { 'line-color': night ? '#5d6c8f' : '#aab6c8', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 15, 7.5] } }, before);
    map.addLayer({ id: 'route-alts-label', type: 'symbol', source: 'route-alts', layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 15, 'text-allow-overlap': true },
      paint: { 'text-color': '#1d2533', 'text-halo-color': '#ffffff', 'text-halo-width': 2.5 } });
  }
  if (!map.getSource('route-traffic')) map.addSource('route-traffic', { type: 'geojson', data: trafficData });
  if (!map.getLayer('route-traffic') && map.getLayer('route-line')) {
    const wd = map.getPaintProperty('route-line', 'line-width');
    map.addLayer({ id: 'route-traffic', type: 'line', source: 'route-traffic', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'cat'], 'closed', COL.closed, 'jam', COL.jam, 'works', COL.works, COL.slow], 'line-width': wd ?? 6 } }, map.getLayer('route-flow') ? 'route-flow' : undefined);
  }
  // Québec 511 closures and road works
  if (!map.getSource('tq')) map.addSource('tq', { type: 'geojson', data: qcData() });
  if (!map.getSource('tq-pt')) map.addSource('tq-pt', { type: 'geojson', data: qcPts() });
  if (!map.getLayer('tq-line')) {
    map.addLayer({ id: 'tq-line', type: 'line', source: 'tq', layout: { 'line-cap': 'round' },
      paint: { 'line-color': ['match', ['get', 'kind'], 'closed', COL.closed, 'lane', COL.lane, COL.works], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 16, 9], 'line-opacity': 0.9, 'line-dasharray': [1.2, 0.8] } },
      map.getLayer('route-glow') ? 'route-glow' : undefined);
    map.addLayer({ id: 'tq-pt', type: 'circle', source: 'tq-pt', minzoom: 7,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4, 14, 9], 'circle-color': ['match', ['get', 'kind'], 'closed', COL.closed, 'lane', COL.lane, COL.works], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'tq-pt-x', type: 'symbol', source: 'tq-pt', minzoom: 11, layout: { 'text-field': ['match', ['get', 'kind'], 'closed', '×', '!'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#ffffff' } });
  }
  vis();
}
function vis() {
  const put = (id, x) => { if (map.getLayer(id) && (map.getLayoutProperty(id, 'visibility') || 'visible') !== x) map.setLayoutProperty(id, 'visibility', x); };
  const v = cfg.show ? 'visible' : 'none';
  for (const id of ['tq-line', 'tq-pt', 'tq-pt-x']) put(id, v);
  const a = S.nav && !askOpen ? 'none' : 'visible';
  for (const id of ['route-alts', 'route-alts-casing', 'route-alts-label']) put(id, a);
}
let others = []; // the lists of roadinfo.js for the map on screen
const drawn = () => [...qc.feats, ...others];
const qcData = () => fc(drawn().filter(f => !f.point).map(f => ({ type: 'Feature', properties: { kind: f.kind, id: f.id }, geometry: { type: 'LineString', coordinates: f.coords } })));
const qcPts = () => fc(drawn().map(f => ({ type: 'Feature', properties: { kind: f.kind, id: f.id }, geometry: { type: 'Point', coordinates: f.coords[Math.floor(f.coords.length / 2)] } })));
function drawQC() { map.getSource('tq')?.setData(qcData()); map.getSource('tq-pt')?.setData(qcPts()); }
map.on('style.load', addLayers);
if (map.style?._loaded) addLayers(); // not isStyleLoaded(): that waits for the first map pieces, and 'style.load' may be past already
for (const id of ['tq-pt', 'tq-line']) {
  map.on('click', id, e => {
    const f = drawn().find(x => x.id === e.features?.[0]?.properties?.id); if (!f) return;
    const d = document.createElement('div'); d.className = 'tqPop';
    const b = document.createElement('b'); b.textContent = f.title; const p = document.createElement('p'); p.textContent = f.text;
    const s = document.createElement('small'); s.textContent = f.src || 'Québec 511 · MTMD';
    d.append(b, p, s); new maplibregl.Popup({ maxWidth: '300px' }).setLngLat(e.lngLat).setDOMContent(d).addTo(map);
  });
  map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
}
// tap a traffic band: say what it is
const tapBound = new Set(), ROADT = { Motorway: 'Autoroute', 'International road': 'Route internationale', 'Major road': 'Route principale', 'Secondary road': 'Route secondaire', 'Connecting road': 'Route de liaison', 'Major local road': 'Rue principale', 'Local road': 'Rue locale', 'Minor local road': 'Petite rue' };
function bindTaps() { for (const id of TAP_IDS) { if (tapBound.has(id) || !map.getLayer(id)) continue; tapBound.add(id);
  map.on('click', id, e => {
    const f0 = e.features?.[0], p = { ...(f0?.properties || {}) }; if (/^r3d-t/.test(f0?.layer?.id || '')) { if (p.lvl == null) { p.traffic_level = { 'r3d-tjam': 0.2, 'r3d-tslow': 0.5 }[f0.layer.id]; p.est = true; } else p.traffic_level = p.lvl; if (f0.layer.id === 'r3d-tclosed') p.road_closure = true; }
    const l = +p.traffic_level, pct = Math.round((isFinite(l) ? l : 1) * 100);
    const kind = p.road_closure ? w('fClosed') : l < JAM ? w('fJam') : l < SLOW ? w('fSlow') : w('fOk');
    const d = document.createElement('div'); d.className = 'tqPop';
    const b = document.createElement('b'); b.textContent = kind;
    const q = document.createElement('p'); q.textContent = p.road_closure || p.est ? '' : w('fPct')(pct);
    const s = document.createElement('small'); s.textContent = (p.road_type ? gpsL(p.road_type, ROADT[p.road_type]) + ' · ' : '') + gpsL('TomTom live traffic', 'Trafic en direct TomTom');
    d.append(b, q, s); new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setDOMContent(d).addTo(map);
  });
  map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
} }
setInterval(bindTaps, 3000); map.on('styledata', () => setTimeout(bindTaps, 500));
// keep the Québec layer fresh when the map is in Québec
let lastQC = 0, lastOthers = 0;
async function maybeOthers() { // 'moveend' fires at every picture of a drive: looked at once every 5 s
  if (Date.now() - lastOthers < 5000 || !window.gpsRoads) return; lastOthers = Date.now();
  let l = []; if (map.getZoom() >= 7) { const b = map.getBounds(); l = await window.gpsRoads.load([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).catch(() => []); }
  if (l.length === others.length && l.every((f, i) => f.id === others[i].id && f.kind === others[i].kind)) return;
  others = l; drawQC();
}
function maybeQC() {
  if (!cfg.show || !navigator.onLine) return;
  maybeOthers();
  if (Date.now() - lastQC < 5 * 60e3) return;
  const c = map.getCenter();
  if (inBox([c.lng, c.lat], QC_BOX)) { lastQC = Date.now(); loadQC(true).catch(() => {}); }
}
map.on('moveend', maybeQC); setTimeout(maybeQC, 2500); setInterval(maybeQC, 60e3);

/* ---------- route choices in the route card ---------- */
let shown = null;
function label(r, best) {
  if (r.traffic?.closed) return '⛔ ' + w('closedShort');
  const d = Math.round((r.duration - best.duration) / 60);
  return d > 0 ? w('slower')(d) : d < 0 ? `−${-d} min` : '=';
}
function show(res) {
  shown = res?.traffic ? res : null;
  const box = altBox();
  if (!shown) { altData = empty(); trafficData = empty(); map.getSource('route-alts')?.setData(altData); map.getSource('route-traffic')?.setData(trafficData); box.hidden = true; return; }
  const cur = S.route, routes = shown.routes, best = routes[0];
  const sel = routes.findIndex(r => r.geometry === cur?.geometry || r.geometry?.coordinates === cur?.geometry?.coordinates);
  altData = fc(routes.map((r, i) => i === sel ? null : { type: 'Feature', properties: { i, label: label(r, routes[sel < 0 ? 0 : sel]) }, geometry: r.geometry }).filter(Boolean));
  map.getSource('route-alts')?.setData(altData);
  setTraffic((routes[sel] || best).traffic.features);
  box.hidden = false;
  const quickest = routes.reduce((x, y) => y.duration < x.duration - 20 ? y : x);
  box.innerHTML = routes.map((r, i) => {
    const t = r.traffic, d = Math.round(t.delay / 60), road = (r.legs?.[0]?.summary || '').split(',')[0];
    const bits = [fmtDist(r.distance), road && `${w('via')} ${esc(road)}`,
      t.live || t.learned ? (d >= 1 ? `<em class="${d >= 10 ? 'red' : 'amb'}">${w('delay')(d)}</em>` : `<em class="grn">${w('clear')}</em>`) : '',
      t.works ? `<em class="amb">${t.works} ${w('works')}</em>` : '', t.closedAvoided ? `<em class="red">${w('closure')}</em>` : '', t.closed ? `<em class="red">⛔ ${w('closedOn')}</em>` : ''].filter(Boolean);
    return `<button class="alt${i === sel ? ' on' : ''}" data-i="${i}"><b>${fmtTime(r.duration)}</b><span>${r === quickest ? w('fastest') + ' · ' : ''}${bits.join(' · ')}</span></button>`;
  }).join('');
}
function setTraffic(f) { trafficData = fc(f || []); map.getSource('route-traffic')?.setData(trafficData); }
function fmtDist(m) { return m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 10000 ? 0 : 1)) + ' km' : Math.round(m / 10) * 10 + ' m'; }
function fmtTime(s) { const t = Math.round(s / 60), h = Math.floor(t / 60), m = t % 60; return h ? `${h} h ${m} min` : `${Math.max(m, 1)} min`; }
function altBox() {
  let b = $('altBox');
  if (!b) {
    b = document.createElement('div'); b.id = 'altBox'; b.hidden = true;
    const after = $('rFrom'); after?.parentNode?.insertBefore(b, after.nextSibling);
    b.addEventListener('click', e => { const x = e.target.closest('.alt'); if (x) pick(+x.dataset.i); });
  }
  return b;
}
function pick(i) {
  const r = shown?.routes[i]; if (!r || !window.gpsUseRoute) return;
  window.gpsUseRoute(r, S.nav); show(shown);
}
for (const id of ['route-alts', 'route-alts-casing']) map.on('click', id, e => { const i = e.features?.[0]?.properties?.i; if (i == null) return; if (askOpen) choose(askOpen.opts[+i], askOpen.res); else pick(+i); });

/* ---------- while driving: watch traffic ahead, switch to a faster route ---------- */
let lastCheck = 0, checking = false, sawClosed = new Set(), sawJam = [];
function nearestIdx(c, p) { let bi = 0, bd = Infinity; for (let i = 0; i < c.length; i++) { const d = hav(c[i], p); if (d < bd) { bd = d; bi = i; } } return bi; }
async function recheck() {
  const r = S.route, pos = S.pos; if (!r || !pos || !navigator.onLine || r.traffic == null) return;
  checking = true;
  try {
    const me = [pos.lng, pos.lat], c = r.geometry.coordinates, i = nearestIdx(c, me), rest = [me, ...c.slice(i + 1)];
    if (rest.length < 3 || lineLen(rest) < 1500) return;
    const restBase = timeLeft(r);
    const live = !!cfg.key && cfg.keyOk !== false;
    const feats = await roadsFor(roadBox(rest), 8000);
    const blocked = hits(rest, feats, S.route).filter(h => h.kind === 'closed' && !sawClosed.has(h.id));
    let cur = restBase, curTT = null;
    if (live) { try { curTT = await ttScore(rest); cur = curTT.time; setTraffic(trafficFeatures({ tt: curTT, hits: hits(rest, feats, S.route) })); } catch {} }
    // same road, new traffic: the time left becomes the live time. The factor must come from the steps it is applied to:
    // measured any other way it is applied again at every check and the arrival time runs away (45 min for 24 km, 2026-12-23)
    if (curTT && restBase > 0 && S.route === r) { const k = cur / restBase; for (const s of r.steps.slice(Math.max(0, (S.stepIdx || 1) - 1))) s.duration *= k; r.duration += cur - restBase; }
    // heavy traffic ahead (live): say it once
    if (curTT) for (const s of curTT.secs) if ((s.cat === 'jam' || s.cat === 'closed') && s.delay >= 120) {
      const ahead = lineLen(curTT.pts.slice(0, s.a + 1)); if (ahead > 4000) continue;
      // one jam is said once, by where it ends (its start moves with the car); again only if it got 10 minutes worse
      const end = curTT.pts[Math.min(s.b ?? s.a, curTT.pts.length - 1)], old = sawJam.find(j => hav(j.end, end) < 1000);
      if (old && s.delay < old.delay + 600) { old.end = end; continue; }
      if (old) Object.assign(old, { end, delay: s.delay }); else sawJam.push({ end, delay: s.delay });
      say(w('jam')(Math.round(s.delay / 60))); break;
    }
    window.gpsSetStart?.(); // the way you drive now, not when the trip was planned
    const res = await plan({ lng: me[0], lat: me[1] }, r.dest);
    const best = res.routes[0], gain = cur - best.duration;
    const different = share(best.geometry.coordinates, rest) < 0.9;
    // other ways to the same place that beat the current one; the driver decides (closures: the detour is taken if no answer)
    const opts = res.routes.filter(o => (blocked.length || !window.gpsBack?.(o.geometry.coordinates, r.dest)) && share(o.geometry.coordinates, rest) < 0.9 && (blocked.length || cur - o.duration >= Math.max(120, cur * 0.08)))
      .filter(o => blocked.length || cur - o.duration >= declined + 180 || declined === 0).slice(0, 2);
    if (opts.length) {
      blocked.forEach(h => sawClosed.add(h.id));
      ask({ opts, cur, closed: blocked.length ? blocked[0] : null, why: reason(curTT, rest, feats, blocked), res });
      return;
    }
  } catch {} finally { checking = false; }
}
// why the current way is worse: the first problem ahead
function reason(tt, rest, feats, blocked) {
  if (blocked.length) return w('rClosed')(blocked[0].title);
  if (tt) {
    const s = tt.secs.filter(x => x.cat !== 'works' || x.delay > 60).sort((a, b) => a.a - b.a)[0];
    if (s) {
      const m = Math.round(s.delay / 60), road = roadAt(tt.pts[s.a]);
      if (s.raw === 'OTHER' || s.tec === 1 || s.tec === 2) return w('rAcc')(road); // TPEG cause 1/2: traffic congestion/accident
      return s.cat === 'jam' ? w('rJam')(m, road) : s.cat === 'works' ? w('rWorks')(road) : s.cat === 'closed' ? w('rClosed')(road) : w('rSlow')(m, road);
    }
  }
  const h = hits(rest, feats, S.route).find(x => x.kind !== 'closed');
  if (h) return w('rWorks')(h.title);
  return w('rBetter');
}
function roadAt(p) { // the step name of the current route nearest to a point
  const st = S.route?.steps || []; let best = '', bd = 400;
  for (const s of st) { const d = s.maneuver?.location ? hav(s.maneuver.location, p) : 1e9; if (d < bd && (s.name || s.ref)) { bd = d; best = s.name || s.ref; } }
  return best;
}
function ask(o) {
  closeAsk();
  const card = document.createElement('div'); card.id = 'askCard'; card.setAttribute('role', 'alertdialog');
  const best = o.opts[0], m = Math.max(1, Math.round((o.cur - best.duration) / 60));
  const h = document.createElement('b'); h.className = 'askT'; h.textContent = o.closed ? w('askClosedT') : w('askTitle')(m);
  const why = document.createElement('p'); why.className = 'askWhy'; why.textContent = o.why;
  card.append(h, why);
  o.opts.forEach((r, i) => {
    const b = document.createElement('button'); b.className = 'askTake' + (i ? ' alt2' : '');
    const save = Math.round((o.cur - r.duration) / 60), road = (r.legs?.[0]?.summary || '').split(',')[0];
    b.innerHTML = `<span>${esc(w('take'))}</span><small>${save > 0 ? esc(w('save')(save)) + ' · ' : ''}${esc(fmtTime(r.duration))}${road ? ' · ' + esc(w('via')) + ' ' + esc(road) : ''}</small>`;
    b.addEventListener('click', () => choose(r, o.res));
    card.append(b);
  });
  const k = document.createElement('button'); k.className = 'askKeep'; k.textContent = w('keep');
  k.addEventListener('click', () => { declined = Math.max(declined, o.cur - best.duration); closeAsk(); toast(w('kept'), 2500); });
  const bar = document.createElement('i'); bar.className = 'askBar';
  card.append(k, bar);
  document.body.appendChild(card);
  askOpen = { card, opts: o.opts, res: o.res, timer: setTimeout(() => { if (o.closed) choose(best, o.res); else { declined = Math.max(declined, o.cur - best.duration); closeAsk(); } }, 20000) };
  // show the other ways on the map while the driver decides
  altData = fc(o.opts.map((r, i) => ({ type: 'Feature', properties: { i, label: w('save')(Math.max(0, Math.round((o.cur - r.duration) / 60))) }, geometry: r.geometry })));
  map.getSource('route-alts')?.setData(altData); vis();
  say(o.closed ? w('sayClosed')(o.why) : w('sayAsk')(o.why, m));
}
function choose(r, res) { closeAsk(); declined = 0; window.gpsUseRoute(r, true); show(res); say(w('switched')); }
function closeAsk() {
  if (!askOpen) return; clearTimeout(askOpen.timer); askOpen.card.remove(); askOpen = null;
  if (S.nav) { altData = empty(); map.getSource('route-alts')?.setData(altData); } vis();
}
setInterval(() => {
  vis();
  if (!S.route && shown) show(null);
  if (!S.nav) { sawClosed.clear(); sawJam = []; declined = 0; if (askOpen) closeAsk(); return; }
  const every = cfg.key && cfg.keyOk !== false ? 3 * 60e3 : 4 * 60e3;
  if (!checking && !askOpen && Date.now() - lastCheck > every && Date.now() - (S.lastReroute || 0) > 20000) { lastCheck = Date.now(); recheck(); } // just after a new route it waits 20 s, not a whole turn
}, 2000);
// a new trip starts a fresh check cycle
const _start = () => { lastCheck = Date.now(); };
document.addEventListener('click', e => { if (e.target.closest?.('#btnGo')) _start(); }, true);

/* ---------- settings ---------- */
function status() {
  const p = $('trafficStatus'); if (!p) return;
  const n = Object.keys(learn).length + (window.gpsSpeeds?.count || 0);
  if (cfg.key && cfg.keyOk === false) { p.textContent = w('bad'); p.className = 'muted small bad'; return; }
  p.className = 'muted small';
  if (cfg.key) { p.textContent = w('on') + (n ? ' ' + w('learned')(n) : ''); return; }
  p.textContent = w('off') + (n ? ' ' + w('learned')(n) : '');
}
function settings() {
  const menu = $('layerMenu'); if (!menu || $('trafficBox')) return;
  // right under Map style, so it is found without scrolling on a phone
  const anchor = [...menu.querySelectorAll('h3')].find(h => /marker|marqueur/i.test(h.textContent)) || [...menu.querySelectorAll('h3')].find(h => /offline|hors ligne/i.test(h.textContent));
  const box = document.createElement('div'); box.id = 'trafficBox';
  box.innerHTML = `<h3>${esc(w('head'))}</h3>
    <label class="row"><input type="checkbox" id="optTraffic"> ${esc(w('show'))}</label>
    <label class="field" id="ttKeyRow" style="display:none"><span>${esc(w('key'))}</span><input id="optTTKey" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(w('keyPh'))}"></label>
    <p id="trafficStatus" class="muted small"></p>
    <p class="tLegend small">${[TCOL.green, TCOL.yellow, TCOL.red, TCOL.closed].map((c, i) => `<i style="background:${c}"></i>${esc(w('legend')[i])}`).join(' ')}<br><span class="muted">${esc(w('legend')[4])}</span></p>`;
  menu.insertBefore(box, anchor || null);
  $('optTraffic').checked = cfg.show; $('optTTKey').value = store.get('ttKey', '');
  let taps = 0, tapT = 0;
  box.querySelector('h3').addEventListener('click', () => { taps = Date.now() - tapT < 1500 ? taps + 1 : 1; tapT = Date.now(); if (taps === 5) $('ttKeyRow').style.display = ''; });
  $('optTraffic').addEventListener('change', e => { cfg.show = e.target.checked; store.set('trafficShow', cfg.show); addLayers(); if (cfg.show) { lastQC = 0; maybeQC(); } });
  $('optTTKey').addEventListener('change', async e => {
    store.set('ttKey', e.target.value.trim()); cfg.key = savedKey(); cfg.keyOk = null; status();
    if (cfg.key) { try { const r = await fetch(`${TT}/traffic/map/4/tile/flow/relative0/0/0/0.png?key=${encodeURIComponent(cfg.key)}`); cfg.keyOk = r.ok; } catch { cfg.keyOk = null; } }
    status(); addLayers();
  });
  status();
}
settings();
window.addEventListener('gps-tomtom', () => { cfg.key = savedKey(); cfg.keyOk = null; status(); addLayers(); if (!cfg.key) setTraffic([]); });
if (cfg.key) fetch(`${TT}/traffic/map/4/tile/flow/relative0/0/0/0.png?key=${encodeURIComponent(cfg.key)}`).then(r => { cfg.keyOk = r.ok; status(); if (!r.ok) addLayers(); }).catch(() => {});

const css = document.createElement('style');
css.textContent = `#altBox{display:flex;flex-direction:column;gap:6px;margin:8px 0 10px}
#altBox .alt{display:flex;flex-direction:column;align-items:flex-start;text-align:left;padding:9px 12px;border-radius:12px;border:2px solid var(--line);background:none;color:var(--ink);font:inherit;cursor:pointer}
#altBox .alt.on{border-color:var(--blue);background:light-dark(rgba(10,92,255,.07),rgba(47,139,255,.14))}
#altBox .alt b{font-size:18px}#altBox .alt span{font-size:13px;color:var(--muted)}
#altBox em{font-style:normal;font-weight:600}#altBox em.grn{color:var(--green)}#altBox em.amb{color:#d98200}#altBox em.red{color:var(--red)}
#trafficStatus.bad{color:var(--red)}.tLegend{margin:2px 0 8px}.tLegend i{display:inline-block;width:18px;height:5px;border-radius:3px;margin:0 5px 2px 0;vertical-align:middle}.tLegend i:not(:first-child){margin-left:10px}.small{font-size:13px}
#askCard{position:fixed;z-index:8;left:10px;right:10px;bottom:calc(92px + var(--safe-b));max-width:480px;margin:0 auto;background:var(--panel);color:var(--ink);border-radius:20px;padding:14px 14px 10px;box-shadow:0 10px 34px rgba(0,0,0,.35);overflow:hidden;animation:askIn .25s ease-out}
@keyframes askIn{from{transform:translateY(30px);opacity:0}}
#askCard .askT{display:block;font-size:21px;line-height:1.2}#askCard .askWhy{margin:4px 0 10px;color:var(--muted);font-size:15px}
#askCard button{display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;min-height:64px;border:0;border-radius:16px;font:inherit;cursor:pointer;margin-top:8px}
#askCard .askTake{background:#0a7d3b;color:#fff}#askCard .askTake span{font-size:21px;font-weight:800}#askCard .askTake small{font-size:14px;opacity:.92}
#askCard .askTake.alt2{background:#14592f;min-height:54px}#askCard .askTake.alt2 span{font-size:17px}
#askCard .askKeep{background:light-dark(#eef1f5,#1b2029);color:var(--ink);font-size:18px;font-weight:700;min-height:56px}
#askCard .askBar{position:absolute;left:0;bottom:0;height:4px;width:100%;background:var(--blue);transform-origin:left;animation:askT 20s linear forwards}
@keyframes askT{to{transform:scaleX(0)}}
.tqPop b{display:block;margin-bottom:4px}.tqPop p{margin:0 0 6px;white-space:pre-line;font-size:13px}.tqPop small{color:#667}`;
document.head.appendChild(css);

window.gpsTraffic = { plan, timeLeft, openRoad, townTime, dress, heard: 0, show, checkSoon: () => { lastCheck = 0; }, loadQC, _ask: ask, _hits: hits, roadsFor, roadBox, get live() { return !!cfg.key && cfg.keyOk !== false; } };
})();
