/* GPS OS · Travel modes beyond the car
   - Walk and Bike: FOSSGIS OSRM foot / bike profiles, full voice navigation with distances that fit walking or riding,
     a walker dot or a bike marker, steps and calories in the route card.
   - Transit (bus, metro, tram, train, ferry): Transitous, the free community GTFS router (MOTIS, open source),
     https://transitous.org. Up to 5 trips with real-time delays where agencies publish them, leave-now / depart-at /
     arrive-by, coloured lines as the agencies paint them, stops, platforms, and guidance: walk to the stop, board,
     "3 stops left", "get off at the next stop", transfers.
   - Train: the same planner, only the trips with a train in them (VIA, exo, GO, Amtrak… as the agencies publish them).
     On board, train.js puts a 3D train on the real track.
   - Plane: nearest airports with scheduled flights (OurAirports, public domain), the great-circle flight path,
     flight time, door-to-door time (drive to the airport, airport time, flight, drive from the airport),
     and an in-flight tracker from the phone's GPS (works in airplane mode). No booking, no prices.
   Free sources only. Nothing is sent anywhere except the start and end points to the route servers. */
(() => {
const map = window.gpsMap, S = window.gpsS; if (!map || !S) return;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
const L = (en, f) => (fr() && f ? f : en);
const toast = (m, ms) => window.gpsToast?.(m, ms);
const say = t => { if (S.voice) window.gpsSay?.(t); };
const hav = (a, b) => { const R = 6371e3, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(Math.min(1, x))); };
const lineLen = c => { let d = 0; for (let i = 1; i < c.length; i++) d += hav(c[i - 1], c[i]); return d; };
const fmtD = m => m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', fr() ? ',' : '.') + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
const fmtT = s => { const t = Math.round(s / 60), h = Math.floor(t / 60), m = t % 60; return h ? `${h} h ${String(m).padStart(2, '0')}` : `${Math.max(1, m)} min`; };
const clock = d => new Date(d).toLocaleTimeString(fr() ? 'fr-CA' : [], { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP]M)$/i, (x, y) => ' ' + y.toLowerCase());
const apFr = n => (fr() ? n.replace(/^Quebec /, '').replace('Montreal', 'Montréal').replace(/^(.+?) International Airport$/, 'Aéroport international $1').replace(/^(.+?) Airport$/, 'Aéroport $1') : n); // airport names
const theAp = n => n.replace(/^Aéroport/, 'l\u2019aéroport');
const TRANSITOUS = 'https://api.transitous.org/api';
const OSRM = m => `https://routing.openstreetmap.de/routed-${m}/route/v1/driving/`;

const M = { trips: [], sel: 0, from: null, dest: null, label: '', when: null, arriveBy: false, gen: 0, said: {}, airports: null, flight: null, anim: 0 };

/* ---------- small icons ---------- */
const ICON = {
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="2" fill="currentColor"/><path d="M10.5 21l1.6-6.2 2.4 2.3V21M8 12.5l1.2-4 3-1.2 2.3 2.4 2.5 1.2M12.2 7.3l-1 5.6 2.3 2.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bus: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="15" rx="3" fill="currentColor"/><rect x="7" y="5.5" width="10" height="5.5" rx="1" fill="rgba(255,255,255,.85)"/><circle cx="8.5" cy="14.5" r="1.2" fill="rgba(255,255,255,.9)"/><circle cx="15.5" cy="14.5" r="1.2" fill="rgba(255,255,255,.9)"/><path d="M7.5 18v2.5M16.5 18v2.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  train: '<svg viewBox="0 0 24 24"><rect x="5.5" y="2.5" width="13" height="15" rx="4" fill="currentColor"/><rect x="7.5" y="5" width="9" height="5" rx="1" fill="rgba(255,255,255,.85)"/><circle cx="9" cy="13.5" r="1.2" fill="rgba(255,255,255,.9)"/><circle cx="15" cy="13.5" r="1.2" fill="rgba(255,255,255,.9)"/><path d="M8.5 17.5L6.5 21.5M15.5 17.5l2 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  metro: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7.5 16.5V8l4.5 5.4L16.5 8v8.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  tram: '<svg viewBox="0 0 24 24"><path d="M9 3h6M12 3v3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor"/><rect x="8" y="8" width="8" height="4" rx="1" fill="rgba(255,255,255,.85)"/><path d="M8 18l-2 3M16 18l2 3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  ferry: '<svg viewBox="0 0 24 24"><path d="M4 14h16l-2.5 5h-11Z" fill="currentColor"/><path d="M7 14V9h10v5M10 9V6h4v3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 21c2 1.2 4 1.2 6 0s4-1.2 6 0 4 1.2 6 0" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  plane: '<svg viewBox="0 0 24 24"><path d="M21 15.5v-1.8l-7.6-4.8V4a1.4 1.4 0 0 0-2.8 0v4.9L3 13.7v1.8l7.6-2.3v4.6l-2 1.5V21l3.4-1 3.4 1v-1.7l-2-1.5v-4.6Z" fill="currentColor"/></svg>',
  car: '<svg viewBox="0 0 24 24"><path d="M5 11l1.6-4.2A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11v6.5a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V16H8v1.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Z" fill="currentColor"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M12 2.5c-4 0-7 3-7 6.8 0 5.2 7 12.2 7 12.2s7-7 7-12.2c0-3.8-3-6.8-7-6.8Z" fill="currentColor"/><circle cx="12" cy="9.3" r="2.6" fill="#fff"/></svg>'
};
const kindOf = mode => /SUBWAY|METRO/.test(mode) ? 'metro' : /TRAM|CABLE|FUNICULAR|AERIAL/.test(mode) ? 'tram' : /FERRY/.test(mode) ? 'ferry' : /AIRPLANE/.test(mode) ? 'plane'
  : /RAIL|SUBURBAN|LONG_DISTANCE|HIGHSPEED|NIGHT/.test(mode) ? 'train' : /WALK|FOOT/.test(mode) ? 'walk' : /BIKE/.test(mode) ? 'bike' : /CAR/.test(mode) ? 'car' : 'bus';
const modeWord = k => ({ metro: L('metro', 'métro'), tram: L('tram', 'tramway'), ferry: L('ferry', 'traversier'), plane: L('flight', 'vol'), train: L('train', 'train'), bus: L('bus', 'autobus') }[k] || '');
const hexOk = c => /^[0-9a-f]{6}$/i.test(c || '');
const DEF = { metro: '#0b7a3e', tram: '#c4122f', ferry: '#0a6ea8', plane: '#2b6cd4', train: '#5b3cc4', bus: '#0a5cff' };
const legColor = l => hexOk(l.routeColor) && !/^(ffffff|000000)$/i.test(l.routeColor) ? '#' + l.routeColor : DEF[kindOf(l.mode)] || '#0a5cff';
const legText = l => hexOk(l.routeTextColor) ? '#' + l.routeTextColor : '#fff';
const lineName = l => l.routeShortName || l.displayName || l.tripShortName || l.routeLongName || modeWord(kindOf(l.mode));
function badge(l, big, hud) {
  const k = kindOf(l.mode), slim = hud && lineName(l).length > 4; // a long name (VIA 25) needs the room of the little picture
  if (k === 'walk') return `<span class="tBadge walk">${ICON.walk}${big ? '' : `<small>${Math.max(1, Math.round(l.duration / 60))}</small>`}</span>`;
  return `<span class="tBadge${slim ? ' slim' : ''}" style="background:${legColor(l)};color:${legText(l)}">${slim ? '' : ICON[k] || ICON.bus}<b>${esc(lineName(l))}</b></span>`;
}

/* ---------- Google polyline (any precision) ---------- */
function decode(str, prec = 6) {
  const f = 10 ** prec, out = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, sh = 0, r = 0; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
      const v = r & 1 ? ~(r >> 1) : r >> 1; if (k) lng += v; else lat += v;
    }
    out.push([lng / f, lat / f]);
  }
  return out;
}
const geomOf = g => g?.points ? decode(g.points, g.precision || 6) : [];

/* ---------- map layers: walking dots, coloured transit lines, stops, flight arc, airports ---------- */
const empty = () => ({ type: 'FeatureCollection', features: [] });
let data = empty();
// the airliner of Sky Control seen from above (models/plane-top.png); a drawn plane until it is loaded
const planePic = new Image(); planePic.onload = () => { try { if (map.hasImage('gpsos-plane')) map.updateImage('gpsos-plane', planeImage()); } catch {} }; planePic.src = 'models/plane-top.png';
function planeImage() {
  const n = 128, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d');
  if (planePic.complete && planePic.naturalWidth) { g.drawImage(planePic, 0, 0, n, n); return g.getImageData(0, 0, n, n); }
  const p = new Path2D('M21 15.5v-1.8l-7.6-4.8V4a1.4 1.4 0 0 0-2.8 0v4.9L3 13.7v1.8l7.6-2.3v4.6l-2 1.5V21l3.4-1 3.4 1v-1.7l-2-1.5v-4.6Z');
  g.translate(n / 2, n / 2); g.scale(4.8, 4.8); g.translate(-12, -12.5);
  g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 8; g.shadowOffsetY = 3;
  g.fillStyle = '#ffffff'; g.fill(p); g.shadowColor = 'transparent'; g.lineWidth = 0.7; g.strokeStyle = '#1b4fa8'; g.stroke(p);
  return g.getImageData(0, 0, n, n);
}
function ensureLayers() {
  if (!map.isStyleLoaded?.() && !map.getStyle()) return;
  try {
    if (!map.getSource('gpsos-trip')) map.addSource('gpsos-trip', { type: 'geojson', data });
    if (!map.hasImage('gpsos-plane')) map.addImage('gpsos-plane', planeImage(), { pixelRatio: 2 });
    const before = map.getLayer('gpsos-car3d') ? 'gpsos-car3d' : undefined;
    const add = l => { if (!map.getLayer(l.id)) map.addLayer(l, before); };
    const line = ['==', ['geometry-type'], 'LineString'];
    add({ id: 'trip-walk', type: 'line', source: 'gpsos-trip', filter: ['all', line, ['==', ['get', 'k'], 'walk']], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#5f6b7a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 6, 19, 9], 'line-dasharray': [0, 1.8] } });
    add({ id: 'trip-ride-casing', type: 'line', source: 'gpsos-trip', filter: ['all', line, ['==', ['get', 'k'], 'ride']], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 5, 14, 9, 18, 15] } });
    add({ id: 'trip-ride', type: 'line', source: 'gpsos-trip', filter: ['all', line, ['==', ['get', 'k'], 'ride']], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 14, 6, 18, 10] } });
    add({ id: 'trip-ground', type: 'line', source: 'gpsos-trip', filter: ['all', line, ['==', ['get', 'k'], 'ground']], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#2f8bff', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2, 14, 6], 'line-opacity': 0.9 } });
    add({ id: 'trip-flight-glow', type: 'line', source: 'gpsos-trip', filter: ['all', line, ['==', ['get', 'k'], 'flight']], layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#4aa3ff', 'line-width': 12, 'line-opacity': 0.28 } });
    add({ id: 'trip-flight', type: 'line', source: 'gpsos-trip', filter: ['all', line, ['==', ['get', 'k'], 'flight']], layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 3.5, 'line-dasharray': [2.2, 1.4] } });
    add({ id: 'trip-stops', type: 'circle', source: 'gpsos-trip', filter: ['==', ['get', 'k'], 'stop'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2, 15, 4, 18, 6], 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 2 } });
    add({ id: 'trip-hubs', type: 'circle', source: 'gpsos-trip', filter: ['==', ['get', 'k'], 'hub'],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 5, 10, 7, 16, 9], 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 3.5 } });
    add({ id: 'trip-hub-names', type: 'symbol', source: 'gpsos-trip', filter: ['==', ['get', 'k'], 'hub'],
      layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 12, 'text-optional': true },
      paint: { 'text-color': '#15202e', 'text-halo-color': '#ffffff', 'text-halo-width': 2 } });
    add({ id: 'trip-plane', type: 'symbol', source: 'gpsos-trip', filter: ['==', ['get', 'k'], 'plane'],
      layout: { 'icon-image': 'gpsos-plane', 'icon-size': 1, 'icon-rotate': ['get', 'r'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  } catch (e) { console.warn('trip layers', e); }
}
map.on('style.load', () => setTimeout(() => { ensureLayers(); setData(data); }, 50));
if (map.isStyleLoaded?.()) ensureLayers(); else map.once('load', ensureLayers);
function setData(fc) {
  data = fc; ensureLayers(); map.getSource('gpsos-trip')?.setData(fc);
  // while a trip is shown, hide the plain route line and its asphalt band
  for (const id of ['route-line', 'route-casing', 'route-glow', 'route-flash', 'route-flow', 'drv-route-asphalt']) if (map.getLayer(id)) try { map.setLayoutProperty(id, 'visibility', fc.features.length ? 'none' : 'visible'); } catch {}
}
const F = (k, coords, p = {}) => ({ type: 'Feature', properties: { k, ...p }, geometry: Array.isArray(coords[0]) ? { type: 'LineString', coordinates: coords } : { type: 'Point', coordinates: coords } });

/* ============================== TRANSIT ============================== */
const RAIL = 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN'; // trains only, no metro
async function fetchPlan(from, dest, only, late = 0) { // late: seconds to reach the station first
  const q = new URLSearchParams({ fromPlace: `${from.lat.toFixed(6)},${from.lng.toFixed(6)}`, toPlace: `${dest.lat.toFixed(6)},${dest.lng.toFixed(6)}`,
    arriveBy: String(!!M.arriveBy), numItineraries: '5', detailedTransfers: 'true', maxPreTransitTime: '1500', maxPostTransitTime: '1500', maxDirectTime: '3600' });
  if (only) { q.set('transitModes', only); q.set('maxPreTransitTime', '1800'); q.set('maxPostTransitTime', '1800'); }
  if (M.when || late) q.set('time', new Date((M.when ? +M.when : Date.now()) + (M.arriveBy ? 0 : late * 1000)).toISOString());
  if (fr()) q.set('language', 'fr');
  let last;
  for (const v of ['v6', 'v5']) {
    try {
      const r = await fetch(`${TRANSITOUS}/${v}/plan?${q}`);
      if (r.ok) return r.json();
      last = new Error(r.status === 429 ? L('Transit server is busy, try again in a minute', 'Serveur de transport occupé, réessayez dans une minute') : 'HTTP ' + r.status);
      if (r.status !== 404) break;
    } catch (e) { last = e; }
  }
  throw last || new Error('Transitous');
}

/* An itinerary as an OSRM-shaped route: steps placed where you act (start walking, board, get off) */
function tripRoute(it) {
  const legs = it.legs.map(l => ({ ...l, coords: geomOf(l.legGeometry) }));
  for (const l of legs) if (l.coords.length < 2) l.coords = [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]];
  const coords = legs.flatMap(l => l.coords), steps = [];
  const mk = (loc, text, icon, dist, dur, extra = {}) => steps.push({ maneuver: { type: extra.type || 'continue', modifier: extra.mod || 'straight', location: loc }, name: extra.name ?? text, text, icon, distance: dist, duration: dur, ...extra });
  const dirMod = { LEFT: 'left', HARD_LEFT: 'sharp left', SLIGHTLY_LEFT: 'slight left', RIGHT: 'right', HARD_RIGHT: 'sharp right', SLIGHTLY_RIGHT: 'slight right', UTURN_LEFT: 'uturn', UTURN_RIGHT: 'uturn' };
  legs.forEach((l, i) => {
    const k = kindOf(l.mode), dist = l.distance || lineLen(l.coords), start = [l.from.lon, l.from.lat];
    if (k === 'walk' || k === 'bike') {
      const to = i === legs.length - 1 ? L('your destination', 'votre destination') : l.to.name;
      const t = i === 0 ? L(`Walk ${fmtD(dist)} to ${to}`, `Marchez ${fmtD(dist)} jusqu'à ${to}`) : null;
      if (i === 0) mk(start, t, '🚶', dist, l.duration, { type: 'depart', leg: i, name: to });
      const base = steps[steps.length - 1]; // the step that starts this walk (depart, or the get-off before it)
      // the walking turns MOTIS gives (left onto X...), so you are guided to the stop like on foot
      for (const st of l.steps || []) {
        const m = dirMod[st.relativeDirection], p = geomOf(st.polyline)[0];
        if (!m || !p || hav(p, start) < 8) continue;
        const road = st.streetName || '';
        mk(p, (window.gpsI18n ? gpsI18n.stepText({ maneuver: { type: 'turn', modifier: m }, name: road }) : `Turn ${m}${road ? ' onto ' + road : ''}`), m.includes('left') ? '↰' : m.includes('right') ? '↱' : '↶',
          st.distance || 0, (st.distance || 0) / 1.3, { type: 'turn', mod: m, leg: i, name: road || to });
        if (base) { base.distance = Math.max(0, base.distance - (st.distance || 0)); base.duration = Math.max(0, base.duration - (st.distance || 0) / 1.3); }
      }
      return;
    }
    const prev = legs[i - 1], next = legs[i + 1], nm = lineName(l), head = l.headsign || l.tripTo?.name || '';
    const dep = clock(l.startTime), plat = l.from.track ? L(` · platform ${l.from.track}`, ` · quai ${l.from.track}`) : '';
    const board = L(`Take ${modeWord(k)} ${nm}${head ? ' toward ' + head : ''} at ${dep}${plat}`, `Prenez ${modeWord(k)} ${nm}${head ? ' direction ' + head : ''} à ${dep}${plat}`);
    // board here (after a walk or at the start); a direct transfer is already said by the get-off step before it
    if (!prev || kindOf(prev.mode) === 'walk') mk(start, board, '🚏', dist, l.duration, { type: prev ? 'continue' : 'depart', leg: i, ride: i, board: true, name: l.from.name });
    const stops = (l.intermediateStops || []).length + 1;
    let off = L(`Get off at ${l.to.name}`, `Descendez à ${l.to.name}`);
    if (next && kindOf(next.mode) !== 'walk') off += L(`, then take ${modeWord(kindOf(next.mode))} ${lineName(next)} at ${clock(next.startTime)}${next.from.track ? ' · platform ' + next.from.track : ''}`, `, puis prenez ${modeWord(kindOf(next.mode))} ${lineName(next)} à ${clock(next.startTime)}${next.from.track ? ' · quai ' + next.from.track : ''}`);
    else if (next && legs[i + 2]) off += L(`, then walk ${fmtD(next.distance || lineLen(next.coords))} to ${next.to.name}`, `, puis marchez ${fmtD(next.distance || lineLen(next.coords))} jusqu'à ${next.to.name}`);
    else if (next) off += L(`, then walk ${fmtD(next.distance || lineLen(next.coords))}`, `, puis marchez ${fmtD(next.distance || lineLen(next.coords))}`);
    const nd = next ? next.distance || lineLen(next.coords) : 0;
    mk([l.to.lon, l.to.lat], off, '⇣', nd, next ? next.duration : 0, { leg: i, ride: i, alight: true, stops, name: L(`Get off at ${l.to.name}`, `Descendez à ${l.to.name}`) });
  });
  const last = legs[legs.length - 1];
  mk([last.to.lon, last.to.lat], window.gpsI18n ? gpsI18n.t('arrive') : 'Arrive at your destination', '⚑', 0, 0, { type: 'arrive', name: L('Your destination', 'Votre destination') });
  return { geometry: { type: 'LineString', coordinates: coords }, distance: lineLen(coords), duration: it.duration, legs: [{ steps }], trip: { kind: 'transit', it, legs } };
}
function drawTrip(t) {
  const fs = [];
  for (const l of t.legs) {
    const k = kindOf(l.mode);
    if (k === 'walk' || k === 'bike') { fs.push(F('walk', l.coords)); continue; }
    const c = legColor(l);
    fs.push(F('ride', l.coords, { c }));
    for (const s of l.intermediateStops || []) fs.push(F('stop', [s.lon, s.lat], { c, n: s.name }));
    fs.push(F('hub', [l.from.lon, l.from.lat], { c, n: l.from.name }), F('hub', [l.to.lon, l.to.lat], { c, n: l.to.name }));
  }
  setData({ type: 'FeatureCollection', features: fs });
}
function choose(i, quiet) {
  const it = M.trips[i]; if (!it) return;
  M.sel = i; M.said = {};
  const r = tripRoute(it);
  const on = r.trip.legs.filter(l => kindOf(l.mode) === 'train' && l.coords.length > 2); M.rail = on.length ? window.gpsWorld?.way?.add(on.flatMap(l => l.coords)) || null : null; // to save before leaving
  const s = it.st; M.access = s ? { ...s, it } : null;
  window.gpsSetTrip(r, s ? { lng: s.at[0], lat: s.at[1] } : M.from, M.dest, M.label, quiet);
  drawTrip(r.trip);
  if (s) { const a = M.access, gen = M.gen; drive([M.from.lng, M.from.lat], s.at, s.how).then(w => { if (gen !== M.gen || M.access !== a) return; a.secs = w.duration; if (data.features.length) { data.features.unshift(F(s.how === 'foot' ? 'walk' : 'ground', w.coords)); setData(data); } if (S.route?.trip === r.trip && !S.nav) routeShown(S.route); }); }
}
async function planTransit(from, dest, label, quiet) {
  const gen = ++M.gen; M.from = from; M.dest = dest; M.label = label;
  if (!navigator.onLine) { toast(L('Bus and train schedules need the internet.', 'Les horaires de bus et de train demandent Internet.'), 5000); return; }
  const train = S.mode === 'train', hasTrain = x => x.legs?.some(l => kindOf(l.mode) === 'train');
  toast(train ? L('Looking for trains…', 'Recherche de trains…') : L('Looking for buses, metro and trains…', 'Recherche d\u2019autobus, métro et trains…'), 2500);
  let j;
  try {
    if (!train) j = await fetchPlan(from, dest);
    else { // the trains by themselves, and the trips that reach the train by bus or metro: together, best arrival first
      // a train starts at a station, never at home: the nearest ones are asked, and your way there comes first (depot.js)
      const near = !S.nav && !M.here && await window.gpsDepot?.starts([from.lng, from.lat]).catch(() => null) || [], ask = async (s, only) => { const j = await fetchPlan({ lng: s.at[0], lat: s.at[1] }, dest, only, s.secs + 300); for (const x of j.itineraries || []) x.st = s; return { itineraries: j.itineraries }; };
      let all = await Promise.allSettled(near.length ? [...near.map(s => ask(s, RAIL)), ask(near[0])] : [fetchPlan(from, dest, RAIL), fetchPlan(from, dest)]), ok = all.filter(a => a.status === 'fulfilled').map(a => a.value);
      if (near.length > 1 && gen === M.gen && !ok.some(o => o.itineraries?.some(hasTrain))) { all = await Promise.allSettled(near.slice(1).map(s => ask(s))); ok = [...ok, ...all.filter(a => a.status === 'fulfilled').map(a => a.value)]; }
      if (!ok.length) throw all[0].reason;
      const byRail = x => { const on = x.legs.filter(l => kindOf(l.mode) !== 'walk'), t = on.filter(l => kindOf(l.mode) === 'train').reduce((s, l) => s + l.duration, 0); return t * 2 >= on.reduce((s, l) => s + l.duration, 0); }; // most of the ride is by train
      const good = ok.some(o => o.itineraries?.some(x => hasTrain(x) && byRail(x)));
      const seen = new Set(), key = x => x.legs.filter(l => kindOf(l.mode) !== 'walk').map(l => l.tripId || lineName(l) + l.startTime).join('|');
      j = { itineraries: ok.flatMap(o => o.itineraries || []).filter(x => hasTrain(x) && (!good || byRail(x)) && !seen.has(key(x)) && seen.add(key(x))).sort((a, b) => M.arriveBy ? new Date(b.startTime) - new Date(a.startTime) : new Date(a.endTime) - new Date(b.endTime) || new Date(b.startTime) - new Date(a.startTime)).slice(0, 6) };
    }
  } catch (e) { toast(L('Transit unavailable right now: ', 'Transport en commun indisponible : ') + gpsErr(e.message), 6000); return; }
  if (gen !== M.gen) return;
  const its = (j.itineraries || []).filter(x => x.legs?.some(l => kindOf(l.mode) !== 'walk'));
  const walk = (j.direct || []).find(x => x.legs?.length);
  M.trips = its.length ? its : walk ? [walk] : [];
  if (walk && its.length && walk.duration <= its[0].duration) M.trips.unshift(walk); // walking is quicker: say so
  if (!M.trips.length && train) { toast(L('No train found for this trip at that time. Try another time, or Transit for buses.', 'Aucun train trouvé pour ce trajet à cette heure. Essayez une autre heure, ou Transport pour les autobus.'), 7000); return; }
  if (!M.trips.length) { toast(L('No bus or train found for this trip at that time. Try another time, or walk, bike or drive.', 'Aucun autobus ni train trouvé à cette heure. Essayez une autre heure, ou à pied, à vélo, en auto.'), 7000); return; }
  choose(0, quiet);
}

/* ============================== PLANE ============================== */
async function airports() {
  if (M.airports) return M.airports;
  const r = await fetch('airports.json'); M.airports = (await r.json()).map(a => ({ iata: a[0], name: apFr(a[1]), city: L(a[2], a[2] === 'Quebec' ? 'Québec' : a[2]), cc: a[3], lat: a[4], lng: a[5], big: a[6] }));
  return M.airports;
}
// the airport you would really use: big airports win unless a smaller one with scheduled flights is much closer
function nearAirports(p, n = 4, intl) {
  // long trips: the international hub (CDG over Orly, YUL over St-Hubert), short trips: simply the closest good airport
  return M.airports.map(a => { const d = hav([p.lng, p.lat], [a.lng, a.lat]); return { a, d, score: (d + 8e3) * (a.big ? 1 : 2.2) * (intl && !/international|intl/i.test(a.name) ? 1.7 : 1) }; })
    .filter(x => x.d < 400e3).sort((x, y) => x.score - y.score).slice(0, n);
}
const airportsNear = async (p, n = 6) => { await airports(); return nearAirports({ lng: p[0], lat: p[1] }, n).map(x => x.a); }; // depot.js
function arc(a, b, n = 160) {
  const r = Math.PI / 180, la1 = a[1] * r, lo1 = a[0] * r, la2 = b[1] * r, lo2 = b[0] * r;
  const d = 2 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2), y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2), z = A * Math.sin(la1) + B * Math.sin(la2);
    let lng = Math.atan2(y, x) / r; const lat = Math.atan2(z, Math.hypot(x, y)) / r;
    if (out.length) { const pl = out[out.length - 1][0]; while (lng - pl > 180) lng -= 360; while (lng - pl < -180) lng += 360; } // no jump at the date line
    out.push([lng, lat]);
  }
  return out;
}
const brg = (a, b) => { const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r), x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r); return (Math.atan2(y, x) / r + 360) % 360; };
async function drive(a, b, how = 'car') {
  const km = hav(a, b);
  if (km < 300) return { coords: [a, b], distance: km, duration: km / (how === 'foot' ? 1.3 : 8) };
  try {
    const j = await (await fetch(`${OSRM(how)}${a[0]},${a[1]};${b[0]},${b[1]}?overview=simplified&geometries=geojson`, { signal: AbortSignal.timeout(5000) })).json(); // a silent server must not hold the flight: estimate below
    const r = j.routes?.[0]; if (r) return { coords: r.geometry.coordinates, distance: r.distance, duration: r.duration };
  } catch {}
  return { coords: [a, b], distance: km * 1.3, duration: km * 1.3 / (how === 'foot' ? 1.3 : 16) };
}
// Block time ≈ 30 min (taxi, climb, approach) + distance at ~830 km/h cruise: within a few minutes of airline schedules on most routes.
const flightSecs = m => 1800 + m / 830e3 * 3600;
async function planFlight(from, dest, label, quiet, pickA, pickB) {
  const gen = ++M.gen; M.from = from; M.dest = dest; M.label = label;
  try { await airports(); } catch { toast(L('Airport list did not load.', 'La liste des aéroports n\u2019a pas chargé.')); return; }
  const far = hav([from.lng, from.lat], [dest.lng, dest.lat]) > 1500e3, As = nearAirports(from, 4, far), Bs = nearAirports(dest, 4, far);
  if (!As.length || !Bs.length) { toast(L('No airport with scheduled flights within 400 km.', 'Aucun aéroport avec vols réguliers à moins de 400 km.'), 6000); return; }
  const A = pickA ? As.find(x => x.a.iata === pickA) || As[0] : As[0], B = pickB ? Bs.find(x => x.a.iata === pickB) || Bs[0] : Bs[0];
  const pa = [A.a.lng, A.a.lat], pb = [B.a.lng, B.a.lat], gc = hav(pa, pb);
  if (A.a.iata === B.a.iata || gc < 150e3) { toast(L('Too close to fly: driving, the train or the bus is faster here.', 'Trop proche pour l\u2019avion : l\u2019auto, le train ou le bus sont plus rapides.'), 6000); }
  // cars go to the terminal, not to the middle of the runways (depot.js)
  const door = i => Promise.race([window.gpsDepot?.door(i).catch(() => null), new Promise(r => setTimeout(r, 2500, null))]), [doorA, doorB] = await Promise.all([door(A.a.iata), door(B.a.iata)]);
  const [g1, g2] = await Promise.all([drive([from.lng, from.lat], doorA || pa), drive(doorB || pb, [dest.lng, dest.lat])]);
  if (gen !== M.gen || S.mode !== 'plane') return;
  const intl = A.a.cc !== B.a.cc, before = intl ? 3 * 3600 : 1.5 * 3600, after = intl ? 50 * 60 : 25 * 60, fly = flightSecs(gc);
  const path = arc(pa, pb), unwrap = p => { const l0 = path[path.length - 1][0]; let x = p[0]; while (x - l0 > 180) x -= 360; while (x - l0 < -180) x += 360; return [x, p[1]]; };
  const g2c = g2.coords.map(unwrap);
  const nm = a => `${a.city || a.name} (${a.iata})`;
  const steps = [
    { maneuver: { type: 'depart', modifier: 'straight', location: [from.lng, from.lat] }, name: nm(A.a), text: L(`Drive ${fmtD(g1.distance)} to ${A.a.name} (${A.a.iata})`, `Roulez ${fmtD(g1.distance)} jusqu'à ${theAp(A.a.name)} (${A.a.iata})`), icon: '🚗', distance: g1.distance, duration: g1.duration },
    { maneuver: { type: 'continue', modifier: 'straight', location: pa }, name: `${A.a.iata} → ${B.a.iata}`, text: L(`Check in at ${A.a.iata} (${fmtT(before)} before the flight), then fly ${fmtD(gc)} to ${B.a.iata}, about ${fmtT(fly)}`, `Enregistrement à ${A.a.iata} (${fmtT(before)} avant le vol), puis vol de ${fmtD(gc)} vers ${B.a.iata}, environ ${fmtT(fly)}`), icon: '✈', distance: gc, duration: before + fly, flight: true },
    { maneuver: { type: 'continue', modifier: 'straight', location: pb }, name: nm(B.a), text: L(`Land at ${B.a.name} (${B.a.iata}), then drive ${fmtD(g2.distance)}`, `Atterrissage à ${theAp(B.a.name)} (${B.a.iata}), puis ${fmtD(g2.distance)} en auto`), icon: '🛬', distance: g2.distance, duration: after + g2.duration, flight: true },
    { maneuver: { type: 'arrive', modifier: 'straight', location: g2c[g2c.length - 1] }, name: L('Your destination', 'Votre destination'), text: window.gpsI18n ? gpsI18n.t('arrive') : 'Arrive at your destination', icon: '⚑', distance: 0, duration: 0 }
  ];
  const coords = [...g1.coords, ...path, ...g2c], total = g1.duration + before + fly + after + g2.duration;
  const way = window.gpsWorld?.way?.add(g2.coords, path) || null; // the drive over there, for no signal (worldmap.js)
  M.flight = { way, A, B, As, Bs, path, gc, fly, before, after, g1, g2, intl, total, doorA };
  window.gpsSetTrip({ geometry: { type: 'LineString', coordinates: coords }, distance: g1.distance + gc + g2.distance, duration: total, legs: [{ steps }], trip: { kind: 'plane' } }, from, dest, label, quiet);
  setData({ type: 'FeatureCollection', features: [F('ground', g1.coords), F('ground', g2c), F('flight', path),
    F('hub', pa, { c: '#1a73e8', n: `${A.a.iata} · ${A.a.city || A.a.name}` }), F('hub', path[path.length - 1], { c: '#1a73e8', n: `${B.a.iata} · ${B.a.city || B.a.name}` }), F('plane', path[0], { r: brg(path[0], path[1]) })] });
  animate();
}
// the little plane flies the arc in the preview (one pass every 8 s); while flying for real it sits where you are
function animate() {
  cancelAnimationFrame(M.anim);
  const f = M.flight; if (!f) return;
  const t0 = performance.now(), n = f.path.length;
  const step = now => {
    if (!M.flight || S.route?.trip?.kind !== 'plane') return;
    if (S.nav && S.pos) return; // tick() places it from GPS
    const u = ((now - t0) / 8000) % 1, e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2, i = Math.min(n - 2, Math.floor(e * (n - 1)));
    const pf = data.features.find(x => x.properties.k === 'plane');
    if (pf) { pf.geometry.coordinates = f.path[i]; pf.properties.r = brg(f.path[i], f.path[i + 1]); map.getSource('gpsos-trip')?.setData(data); }
    M.anim = requestAnimationFrame(step);
  };
  M.anim = requestAnimationFrame(step);
}

// the flight on the map while the plane waits or flies (depot.js)
function flightLine(A, B) { const path = arc(A.at, B.at); setData({ type: 'FeatureCollection', features: [F('flight', path), F('hub', A.at, { c: '#1a73e8', n: A.iata }), F('hub', path[path.length - 1], { c: '#1a73e8', n: B.iata })] }); }

/* ============================== route card ============================== */
function walkExtras(r) {
  // a typical stride is ~0.75 m walking; ~0.05 kcal per kg-km... shown for an average 70 kg adult
  if (S.mode === 'foot') return L(`≈ ${Math.round(r.distance / 0.75).toLocaleString()} steps · ${Math.round(r.distance / 1000 * 55)} kcal`, `≈ ${Math.round(r.distance / 0.75).toLocaleString('fr-CA')} pas · ${Math.round(r.distance / 1000 * 55)} kcal`);
  if (S.mode === 'bike') return L(`≈ ${Math.round(r.duration / 3600 * 420)} kcal · avg ${Math.round(r.distance / Math.max(1, r.duration) * 3.6)} km/h`, `≈ ${Math.round(r.duration / 3600 * 420)} kcal · moy. ${Math.round(r.distance / Math.max(1, r.duration) * 3.6)} km/h`);
  return '';
}
function box() {
  let b = $('tripBox');
  if (!b) {
    b = document.createElement('div'); b.id = 'tripBox';
    $('rFrom').after(b);
    b.addEventListener('click', e => {
      const o = e.target.closest('[data-trip]'); if (o) { choose(+o.dataset.trip); return; }
      const a = e.target.closest('[data-ap]'); if (a) { const f = M.flight; planFlight(M.from, M.dest, M.label, false, a.dataset.side === 'A' ? a.dataset.ap : f.A.a.iata, a.dataset.side === 'B' ? a.dataset.ap : f.B.a.iata); return; }
      if (e.target.closest('#flSave button')) { window.gpsWorld.way.save(); flSave(); return; }
      if (e.target.closest('#tripShow')) window.gpsShow.start();
      if (e.target.closest('#tripDrive')) $('btnGo').click(); // the same as Start: the car first, the flight stays remembered
    });
    b.addEventListener('change', e => {
      if (e.target.id === 'tWhen' || e.target.id === 'tKind') {
        const k = $('tKind').value, v = $('tWhen').value;
        M.arriveBy = k === 'arrive'; M.when = k === 'now' || !v ? null : new Date(v);
        $('tWhen').hidden = k === 'now';
        planTransit(M.from, M.dest, M.label);
      }
    });
  }
  return b;
}
function localInput(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 16); }
function routeShown(r) {
  const b = box(), t = S.route?.trip;
  $('routeCard').dataset.kind = t?.kind || S.mode;
  if (!t) {
    const x = walkExtras(r); b.hidden = !x; b.innerHTML = x ? `<p class="tExtra">${esc(x)}</p>` : '';
    return;
  }
  if (t.kind === 'transit') {
    const it = t.it, wk = M.when ? localInput(M.when) : localInput(new Date());
    const kind = M.when ? (M.arriveBy ? 'arrive' : 'depart') : 'now';
    $('rTime').textContent = fmtT(it.duration);
    $('rDist').textContent = `${clock(it.startTime)} → ${clock(it.endTime)} · ${it.transfers ? L(`${it.transfers} transfer${it.transfers > 1 ? 's' : ''}`, `${it.transfers} correspondance${it.transfers > 1 ? 's' : ''}`) : L('direct', 'direct')}`;
    b.hidden = false;
    const ac = M.access, acT = ac && fmtT(Math.max(60, ac.secs));
    b.innerHTML = (ac ? `<p class="tExtra">${ac.how === 'foot' ? '🚶' : '🚗'} ${L(`${acT} to <b>${esc(ac.name)}</b>, then your train. Start shows you the way there first.`, `${acT} jusqu’à <b>${esc(ac.name)}</b>, puis votre train. Départ vous y conduit d’abord.`)}</p>` : '') + `<div class="tWhen"><select id="tKind"><option value="now"${kind === 'now' ? ' selected' : ''}>${L('Leave now', 'Partir maintenant')}</option><option value="depart"${kind === 'depart' ? ' selected' : ''}>${L('Depart at', 'Départ à')}</option><option value="arrive"${kind === 'arrive' ? ' selected' : ''}>${L('Arrive by', 'Arrivée à')}</option></select><input id="tWhen" type="datetime-local" value="${wk}"${kind === 'now' ? ' hidden' : ''}></div>` +
      `<div class="tOpts">${M.trips.map((x, i) => {
        const late = x.legs.some(l => l.realTime && l.startTime !== l.scheduledStartTime);
        const chips = x.legs.filter(l => !(kindOf(l.mode) === 'walk' && l.duration < 90)).map(l => badge(l)).join('<i class="tSep">›</i>');
        return `<button class="tOpt${i === M.sel ? ' on' : ''}" data-trip="${i}"><div class="tChips">${chips}</div><div class="tTimes"><b>${fmtT(x.duration)}</b><span>${clock(x.startTime)} → ${clock(x.endTime)}${late ? ` · <em class="${'rt'}">${L('live', 'en direct')}</em>` : ''}</span></div></button>`;
      }).join('')}</div><div id="flSave" hidden><p class="muted small" role="status"></p><button type="button" class="wide"></button></div>`;
    flSave();
    // timeline instead of the plain list
    $('steps').innerHTML = timeline(t, r);
    return;
  }
  if (t.kind === 'plane') {
    const f = M.flight; if (!f) return;
    const arr = new Date(Date.now() + f.total * 1000);
    $('rTime').textContent = fmtT(f.fly);
    $('rDist').textContent = `${L('flight', 'de vol')} · ${fmtD(f.gc)} · ${L('door to door', 'porte à porte')} ${fmtT(f.total)}`;
    const ap = (list, side, cur) => list.map(x => `<button class="tAp${x.a.iata === cur ? ' on' : ''}" data-ap="${x.a.iata}" data-side="${side}" title="${esc(x.a.name)}"><b>${x.a.iata}</b><small>${fmtD(x.d)}</small></button>`).join('');
    b.hidden = false;
    b.innerHTML = `<div class="fCard"><div class="fRow"><div><b>${f.A.a.iata}</b><small>${esc(f.A.a.city || f.A.a.name)}</small></div><div class="fLine"><i></i>${ICON.plane}<span>${fmtT(f.fly)}</span></div><div><b>${f.B.a.iata}</b><small>${esc(f.B.a.city || f.B.a.name)}</small></div></div>
      <div class="fBar"><span style="flex:${f.g1.duration}" title="${L('Drive', 'Auto')}">${ICON.car}</span><span style="flex:${f.before}" class="air" title="${L('Airport', 'Aéroport')}">${fmtT(f.before)}</span><span style="flex:${f.fly}" class="fly">${ICON.plane}</span><span style="flex:${f.after + f.g2.duration}">${ICON.car}</span></div>
      <p class="muted small">${L(`If you leave now: arrive about ${clock(arr)} (your time). ${f.intl ? 'International: 3 h at the airport before take-off.' : 'Domestic: 1 h 30 at the airport before take-off.'} Flight time is an estimate from the distance; check your airline.`, `En partant maintenant : arrivée vers ${clock(arr)} (votre heure). ${f.intl ? 'International : 3 h à l\u2019aéroport avant le décollage.' : 'Intérieur : 1 h 30 à l\u2019aéroport avant le décollage.'} Durée estimée selon la distance; vérifiez auprès du transporteur.`)}</p>
      <div class="fAps"><span>${L('From', 'Départ')}</span>${ap(f.As, 'A', f.A.a.iata)}</div><div class="fAps"><span>${L('To', 'Arrivée')}</span>${ap(f.Bs, 'B', f.B.a.iata)}</div>
      <div id="flSave" hidden><p class="muted small" role="status"></p><button type="button" class="wide"></button></div>
      ${window.gpsShow?.can() ? `<button id="tripShow" class="wide">${ICON.plane} ${L('See the take-off and landing', 'Voir le décollage et l’atterrissage')}</button>` : ''}
      <button id="tripDrive" class="wide">${ICON.car} ${L(`Drive to ${f.A.a.iata} now`, `Aller à ${f.A.a.iata} en auto`)}</button></div>`;
    flSave();
  }
}
function timeline(t, r) {
  // one row per instruction (keeps the step numbers the navigation highlights), richly drawn for rides
  return r.steps.map((s, i) => {
    const l = s.ride != null ? t.legs[s.ride] : null;
    if (s.board && l) {
      const n = (l.intermediateStops || []).length + 1;
      return `<li data-i="${i}" class="tl ride" style="--lc:${legColor(l)}"><i>${badge(l, true)}</i><div><b>${clock(l.startTime)} · ${esc(l.from.name)}</b>${esc(s.text)}<small>${n} ${L(n > 1 ? 'stops' : 'stop', n > 1 ? 'arrêts' : 'arrêt')} · ${fmtT(l.duration)}${l.agencyName ? ' · ' + esc(l.agencyName) : ''}</small></div></li>`;
    }
    if (s.alight && l) return `<li data-i="${i}" class="tl off" style="--lc:${legColor(l)}"><i>⇣</i><div><b>${clock(l.endTime)} · ${esc(l.to.name)}</b>${esc(s.text)}</div></li>`;
    return `<li data-i="${i}" class="tl"><i>${esc(s.icon || '•')}</i><div>${esc(s.text)}<small>${s.distance ? fmtD(s.distance) : ''}</small></div></li>`;
  }).join('');
}

/* ============================== while travelling ============================== */
// is the phone ready for a flight without internet?
function flSave() {
  const el = $('flSave'), f = M.flight, line = f ? f.way : M.rail, w = window.gpsWorld?.way; if (!el) return; el.hidden = !line || !w; if (el.hidden) return;
  const s = w.state(line), [p, b] = el.children, city = f ? (f.B.a.city || f.B.a.name).replace(/ \(.*/, '') : '';
  if (!f) { const t = s.ok ? L('✓ Ready without internet: the maps along the line are saved', '✓ Prêt sans Internet : les cartes le long de la ligne sont enregistrées') : s.going ? L(`Saving the maps along the line: ${s.pct}%. Keep the app open.`, `Enregistrement des cartes le long de la ligne : ${s.pct} %. Gardez l’appli ouverte.`)
      : s.full ? L('Not enough free space to save the maps along the line.', 'Pas assez d’espace libre pour enregistrer les cartes le long de la ligne.') : L('Trains often lose the internet. Save the maps before you leave.', 'Internet coupe souvent dans le train. Enregistrez les cartes avant de partir.');
    if (p.textContent !== t) p.textContent = t; b.hidden = s.ok || s.going || !navigator.onLine; const n = L(`Save for the train (about ${s.mb} MB)`, `Enregistrer pour le train (environ ${s.mb} Mo)`); if (b.textContent !== n) b.textContent = n; return; }
  const t = s.ok ? L(`✓ Ready without internet: the drive from ${city} is saved`, `✓ Prêt sans Internet : la route depuis ${city} est enregistrée`) : s.going ? L(`Saving the maps for your arrival: ${s.pct}%. Keep the app open.`, `Enregistrement des cartes pour l’arrivée : ${s.pct} %. Gardez l’appli ouverte.`)
    : s.full ? L('Not enough free space to save the maps for your arrival.', 'Pas assez d’espace libre pour enregistrer les cartes de l’arrivée.') : L('There may be no internet when you land. Save the maps before you leave.', 'Il n’y aura peut-être pas d’Internet à l’arrivée. Enregistrez les cartes avant de partir.');
  if (p.textContent !== t) p.textContent = t; b.hidden = s.ok || s.going || !navigator.onLine; const n = L(`Save for the flight (about ${s.mb} MB)`, `Enregistrer pour le vol (environ ${s.mb} Mo)`); if (b.textContent !== n) b.textContent = n;
}
// no GPS in the train (a tunnel, a middle seat): the next stop comes from the timetable
setInterval(() => {
  const r = S.route, t = r?.trip; if (!S.nav || t?.kind !== 'transit' || S.pos && !S.gpsLost) return; const s = r.steps[S.stepIdx], l = s?.alight && t.legs[s.ride]; if (!l) return;
  const now = Date.now(), at = p => new Date(p.arrival || p.departure || p.scheduledArrival || 0), n = [...(l.intermediateStops || []), { ...l.to, arrival: l.to.arrival || l.endTime }].find(p => +at(p) > now);
  hudExtra(n ? L(`No GPS · ${n.name} ≈ ${clock(at(n))}`, `Sans GPS · ${n.name} ≈ ${clock(at(n))}`) : L('No GPS · you should be there', 'Sans GPS · vous devriez y être'));
}, 3000);
setInterval(() => { if ((M.flight || M.rail) && !S.nav && $('flSave')) flSave(); }, 1500);
function tick(me) {
  const r = S.route, t = r?.trip; if (!t || !S.nav) return;
  const s = r.steps[S.stepIdx];
  if (t.kind === 'transit' && s) {
    const l = s.ride != null ? t.legs[s.ride] : null; let extra = '';
    if (s.board && l) {
      const w = Math.round((new Date(l.startTime) - Date.now()) / 60000);
      if (hav(me, s.maneuver.location) < 60 && w >= 0) extra = L(`Wait here for ${lineName(l)} · leaves in ${w} min`, `Attendez ici ${lineName(l)} · départ dans ${w} min`);
      else extra = w > 0 ? L(`Leaves in ${w} min`, `Départ dans ${w} min`) : w === 0 ? L('Leaving now', 'Départ maintenant') : L('Should have left: check the next one', 'Devrait être parti : vérifiez le suivant');
      if (w <= 2 && w >= 0 && hav(me, s.maneuver.location) > 250 && !M.said['hurry' + S.stepIdx]) { M.said['hurry' + S.stepIdx] = 1; say(L(`Hurry, ${modeWord(kindOf(l.mode))} ${lineName(l)} leaves in ${Math.max(1, w)} minutes`, `Dépêchez-vous, ${modeWord(kindOf(l.mode))} ${lineName(l)} part dans ${Math.max(1, w)} minutes`)); }
    } else if (s.alight && l) {
      // stops left: the next stops on the line still ahead of you
      const list = [...(l.intermediateStops || []), l.to]; let best = 0, bd = Infinity;
      list.forEach((p, k) => { const d = hav(me, [p.lon, p.lat]); if (d < bd) { bd = d; best = k; } });
      const passed = best < list.length - 1 && hav(me, [list[best + 1].lon, list[best + 1].lat]) < hav([list[best].lon, list[best].lat], [list[best + 1].lon, list[best + 1].lat]);
      const left = list.length - best - (passed ? 1 : 0), nextName = list[Math.min(list.length - 1, best + (passed || bd > 60 ? 1 : 0))]?.name;
      extra = left <= 1 ? L('Next stop: get off', 'Prochain arrêt : descendez') : L(`${left} stops left · next: ${nextName}`, `${left} arrêts restants · prochain : ${nextName}`);
      if (left <= 1 && !M.said['next' + S.stepIdx]) { M.said['next' + S.stepIdx] = 1; say(L(`Get off at the next stop, ${l.to.name}`, `Descendez au prochain arrêt, ${l.to.name}`)); }
    }
    hudExtra(extra);
  }
  if (t.kind === 'plane' && M.flight) {
    const f = M.flight, c = f.path; let bi = 0, bd = Infinity;
    for (let i = 0; i < c.length; i++) { const d = hav(me, c[i]); if (d < bd) { bd = d; bi = i; } }
    const flying = (S.pos?.spd || 0) > 45 || (S.stepIdx === 2 && bd < 100e3);
    const pf = data.features.find(x => x.properties.k === 'plane');
    if (pf && flying && window.gpsCar) { data.features.splice(data.features.indexOf(pf), 1); map.getSource('gpsos-trip')?.setData(data); } // the 3D plane is where you are: not two planes
    else if (pf && flying) { pf.geometry.coordinates = me; pf.properties.r = S.heading ?? brg(c[bi], c[Math.min(c.length - 1, bi + 1)]); map.getSource('gpsos-trip')?.setData(data); }
    if (flying) {
      const left = lineLen([me, ...c.slice(bi + 1)]), v = (S.pos?.spd || 0) > 45 ? S.pos.spd : 230, eta = new Date(Date.now() + (left / v + 600) * 1000);
      hudExtra(L(`${fmtD(left)} to ${f.B.a.iata} · lands about ${clock(eta)} · ${Math.round((S.pos?.spd || 0) * 3.6)} km/h`, `${fmtD(left)} jusqu'à ${f.B.a.iata} · atterrit vers ${clock(eta)} · ${Math.round((S.pos?.spd || 0) * 3.6)} km/h`));
    }
  }
}
function hudExtra(text) {
  const el = $('hudToward'); if (!el || !text) return;
  el.textContent = text; el.hidden = false; el.classList.add('tExtraHud');
}
// the HUD's arrow for trip steps: the line's badge (bus 24, metro…), the plane, or a walker
if (window.gpsHud) {
  const up = window.gpsHud.update;
  window.gpsHud.update = d => {
    $('hudToward')?.classList.remove('tExtraHud'); up(d);
    if ($('hudToward')?.hidden) hudExtra(window.gpsDepot?.after()); // on the way to the airport: the flight that follows
    const r = S.route, t = r?.trip, s = r?.steps?.[Math.min(S.stepIdx, (r?.steps?.length || 1) - 1)], a = $('hudArrow');
    if (!s || !a) return;
    if (t?.kind === 'transit' && s.ride != null && s.board) a.innerHTML = `<div class="hudBadge">${badge(t.legs[s.ride], true, true)}</div>`;
    else if (t?.kind === 'transit' && s.alight) a.innerHTML = `<div class="hudBadge">${badge(t.legs[s.ride], true, true)}</div>`;
    else if (t?.kind === 'plane' && s.flight && (S.stepIdx === 1 || (S.pos?.spd || 0) > 45)) a.innerHTML = `<div class="hudBadge plane">${ICON.plane}</div>`;
    if (t) tick(S.pos ? [S.pos.lng, S.pos.lat] : s.maneuver.location);
  };
}

/* ---------- markers for the person ---------- */
// flat markers (the walker is 3D when the 3D engine is loaded; this is its stand-in)
const pin = (bg, svg) => `<svg viewBox="0 0 48 48" width="46" height="46"><circle cx="24" cy="24" r="20" fill="${bg}" stroke="#fff" stroke-width="3.5"/><g transform="translate(11 11) scale(1.08)" color="#fff">${svg.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`;
window.gpsModeIcon = k => k === 'walker' ? pin('#0a5cff', ICON.walk) : ICON[k] && k !== 'plane' && k !== 'walk' ? pin(DEF[k] || '#0a5cff', ICON[k]) : k === 'plane' ? '<img src="models/plane-top.png" width="64" height="64" alt="">' : null;

function clear() {
  M.gen++; M.flight = null; M.access = null; M.rail = null; cancelAnimationFrame(M.anim);
  if (data.features.length) setData(empty());
  const b = $('tripBox'); if (b) { b.hidden = true; b.innerHTML = ''; }
}
function modeChanged(m) {
  if (m !== 'transit' && m !== 'train') { M.when = null; M.arriveBy = false; }
}
async function plan(from, dest, label, quiet) {
  if (S.mode === 'transit' || S.mode === 'train') return planTransit(from, dest, label, quiet);
  if (S.mode === 'plane') return planFlight(from, dest, label, quiet);
}
// when is a step done? Boarding counts once you ride away from the stop (not when you reach it and wait)
function distTo(p, c) {
  let best = Infinity; const k = Math.cos(p[1] * Math.PI / 180) * 111320;
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - p[0]) * k, ay = (c[i][1] - p[1]) * 110540, bx = (c[i + 1][0] - p[0]) * k, by = (c[i + 1][1] - p[1]) * 110540, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0; best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
// on board a bus/metro/train right now? (the map then shows that vehicle instead of the walking figure)
function riding() {
  const r = S.route, t = r?.trip; if (!S.nav || t?.kind !== 'transit') return null;
  const s = r.steps[S.stepIdx]; if (!s?.alight) return null;
  const k = kindOf(t.legs[s.ride].mode); return ['bus', 'train', 'metro', 'tram', 'ferry'].includes(k) ? k : 'bus';
}
let wasRiding = null;
setInterval(() => { const k = riding() || !!window.gpsTrain?.isTrain() || (S.mode === 'plane' && (S.nav || S.free)); if (k !== wasRiding) { wasRiding = k; window.gpsDrawMe?.(); } }, 1000);
function reached(step, d) {
  const r = S.route, t = r?.trip; if (!t || !S.pos) return null;
  const me = [S.pos.lng, S.pos.lat];
  if (step?.board && t.kind === 'transit') {
    // on board = moving away from the stop along the line (by speed, or by position when the phone gives no speed)
    const l = t.legs[step.ride], onLine = distTo(me, l.coords) < 40;
    return (d < 250 && (S.pos.spd || 0) > 4 && onLine) || (d > 90 && d < 1500 && onLine);
  }
  // a step you walked past without coming within a few metres (a corner cut, a GPS jump): move on when the next one is closer
  const nx = r.steps[S.stepIdx + 1];
  if (nx && d > 25 && !step?.alight && hav(me, nx.maneuver.location) < d && hav(step.maneuver.location, nx.maneuver.location) > hav(me, nx.maneuver.location)) return true;
  return null;
}
window.gpsDrawMe?.(); // now that the walker / vehicle drawings exist
window.gpsModes = { airportsNear, flightLine, arc, get flight() { return M.flight; }, get access() { return M.access; },
  // the app was opened again on the way: the same trip goes on, also without internet (depot.js)
  resume(it, dest) {
    const a = it.legs[0].from; M.gen++; Object.assign(M, { trips: [{ ...it, st: null }], from: S.pos ? { lng: S.pos.lng, lat: S.pos.lat } : { lng: a.lon, lat: a.lat }, dest, label: '' }); choose(0, true);
    const r = S.route, now = Date.now(); let k = 1; r?.steps.forEach((s, i) => { const l = s.ride != null && r.trip.legs[s.ride]; if (!l) return;
      if (s.board && now > +new Date(l.startTime) + 60e3 && !(S.pos && hav([S.pos.lng, S.pos.lat], s.maneuver.location) < 250)) k = i + 1; if (s.alight && now > +new Date(l.endTime) + 300e3) k = i + 1; });
    return r ? Math.max(1, Math.min(k, r.steps.length - 1)) : 0;
  },
  // at the station: the trip that was chosen, or a new one when its train has gone (depot.js)
  async take(it, dest) { const p = { lng: S.pos.lng, lat: S.pos.lat }, l = it.legs.find(x => kindOf(x.mode) !== 'walk');
    if (l && new Date(l.startTime) > Date.now() - 60e3) { M.gen++; Object.assign(M, { trips: [{ ...it, st: null }], from: p, dest, label: '' }); choose(0, true); return; }
    M.here = true; M.when = null; M.arriveBy = false; try { await planTransit(p, dest, '', true); } finally { M.here = false; } },
  plan, clear, routeShown, reached, riding, tick: () => { /* called each GPS fix; the HUD wrapper does the work */ }, modeChanged };
})();
