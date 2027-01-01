/* GPS OS: free, open-source navigation for phone, tablet and PC.
   Map: MapLibre GL JS + OpenStreetMap (OpenFreeMap tiles), EOX Sentinel-2 imagery, AWS Terrain Tiles.
   Routing: FOSSGIS OSRM. Search: Photon. No keys, no accounts. */
(() => { // a function, not a bare { }: Safari up to iOS 16 loses sight of the constants in there ("Can't find variable: store") and the app stayed on its first screen
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
/* The person's own vehicle and the colour chosen for each style. Before 1.0.560 (2026-12-31) some colours were vehicles of their own: they stay as they were. */
const colours = (c => { const o = {}; for (const k in c) if (/^#[0-9a-f]{6}$/.test(c[k])) o[k] = c[k]; return o; })(store.get('vehicleColours', {}) || {});
const VEHICLES = 'dot sport porsche mustang sedan electric mini concept gclass jeep suv van pickup taxi police bus school boxtruck bigtruck holo'.split(' ');
function ownVehicle() {
  const v = store.get('vehicle', 'sport'), old = { black: ['sport', '#07080a'], pearl: ['sport', '#f2f2ee'], blue: ['sport', '#0a3d9e'], jeepblk: ['jeep', '#0a0b0d'], jeepred: ['jeep', '#8e0a12'], pickupblk: ['pickup', '#0a0b0d'], pickupred: ['pickup', '#8e0a12'], bike: ['dot'] }[v];
  if (old) { store.set('vehicle', old[0]); if (old[1]) { colours[old[0]] = old[1]; store.set('vehicleColours', colours); } return old[0]; }
  return VEHICLES.includes(v) ? v : 'sport';
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- sources ---------- */
const STREETS = 'https://tiles.openfreemap.org/styles/liberty';
const SAT_TILES = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg';
const USGS_TILES = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const PHOTON = 'https://photon.komoot.io';
const ROUTER = mode => `https://routing.openstreetmap.de/routed-${mode}/route/v1/driving/`;

const SAT_STYLE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    sat: { type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 15, attribution: 'Sentinel-2 cloudless by EOX (CC BY-NC-SA 4.0)' },
    usgs: { type: 'raster', tiles: [USGS_TILES], tileSize: 256, minzoom: 12, maxzoom: 16, bounds: [-125, 24, -66, 50], attribution: 'USGS National Map imagery (public domain)' }
  },
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0b1a2a' } },
    { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-contrast': 0.12, 'raster-saturation': 0.15 } },
    { id: 'usgs', type: 'raster', source: 'usgs', minzoom: 12 }]
};

/* ---------- state ---------- */
const S = {
  style: store.get('style', 'streets'),
  terrain: store.get('terrain', true),
  buildings: store.get('buildings', true),
  voice: store.get('voice', true),
  mode: store.get('mode', 'car') === 'bike' ? 'bike' : 'car', // the app opens with your car: after one look at Train, Plane or Walk, a walking person stood there instead at every opening (Martin, 2026-12-31). A saved trip brings its own mode back (resumeTrip)
  vehicle: ownVehicle(),
  pos: null, heading: null, follow: false, watch: null, northUp: store.get('northUp', false),
  place: null, route: null, nav: false, stepIdx: 0, offCount: 0, lastReroute: 0, spoken: {},
  wake: null,
  free: false // free drive / free walk: following you with no destination (freedrive.js)
};
const onRoad = () => S.nav || S.free; // the driving camera is on: a trip, or free mode
const onTrain = () => !!window.gpsTrain?.aboard(); // on board a train now: Train mode, or the train part of a trip (train.js)
const depot = () => window.gpsDepot?.at() || null; // Train and Plane mode before a trip: the train waits at a station, the plane at an airport (depot.js)
const smooth = () => S.mode === 'car' || onTrain() || !!depot(); // moved every picture between two GPS fixes: the car, and the train on its track
const bySched = () => S.mode === 'transit' || S.mode === 'train'; // trips made of timetables
window.gpsSmooth = smooth;
const view = store.get('view', { center: [-79.3832, 43.6532], zoom: 12, pitch: 50, bearing: 0 });

/* ---------- map ---------- */
// whatever happens next, never leave the person stuck on the splash screen
if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add('android');
setTimeout(() => document.body.classList.add('ready'), 6000);
addEventListener('error', e => { if (/already running|shaderPreludeCode/.test(e.message || '')) return; const t = $('toast'); if (t && e.message) { t.textContent = gpsL('Something went wrong: ', 'Un problème est survenu : ') + e.message; t.hidden = false; } });
if (!window.maplibregl) {
  document.body.classList.add('ready');
  $('toast').textContent = gpsL('The map engine did not load. Check the internet connection and open the app again.', 'La carte n’a pas pu se charger. Vérifiez la connexion Internet et ouvrez l’appli de nouveau.'); $('toast').hidden = false;
  throw new Error('maplibre-gl missing');
}
const map = new maplibregl.Map({
  container: 'map',
  style: STREETS,
  // open straight where you were last seen, already at street level (no globe intro: it showed only sky on phones)
  center: store.get('lastPos', null) || view.center, zoom: store.get('lastPos', null) ? 16.5 : Math.min(view.zoom, 15), pitch: 45, bearing: 0,
  maxPitch: 80,
  // the map's road lines are simplified for zoom 14; past ~19 junctions turn into blobs and markings break up,
  // so stop where the drawing still matches the real road (Google stops at a similar real-world scale)
  maxZoom: 19.2,
  attributionControl: false,
  // smooth edges on lines, kerbs and buildings (thin lines looked stitched, like dots); the lighter picture levels go without
  canvasContextAttributes: { antialias: !(window.gpsPerf?.level > 1) },
  locale: gpsL({}, { 'Map.Title': 'Carte', 'Marker.Title': 'Repère', 'Popup.Close': 'Fermer' }),
  // saved maps first when they are fresh or there is no signal (worldmap.js)
  transformRequest: window.gpsWorld?.transform,
  // phones with little memory keep fewer old map pieces around
  ...(window.gpsPerf?.level > 1 ? { maxTileCacheSize: 24 } : {}),
  hash: false
});
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
window.gpsMap = map; window.gpsS = S;
window.gpsPerf?.attach(map, S); // measures the speed of this device and adjusts the picture (perf.js)
const lite = () => window.gpsPerf?.level || 0;

function toast(msg, ms = 3200) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}

/* Build the realistic look after any style load: globe, sky, terrain, hillshade, 3D buildings, satellite blend. */
function decorate() {
  const st = map.getStyle(); if (!st) return;
  try { map.setProjection({ type: onRoad() ? 'mercator' : 'globe' }); } catch {}
  try {
    const night = S.style === 'neon';
    map.setSky({
      'sky-color': night ? '#03060f' : '#5fa3ff', 'horizon-color': night ? '#1b2f66' : '#cfe6ff', 'fog-color': night ? '#0a1124' : '#d9ecff',
      'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.6, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0]
    });
  } catch {}

  if (S.style === 'hybrid' && !map.getSource('sat')) {
    map.addSource('sat', SAT_STYLE.sources.sat);
    const firstNonBg = st.layers.find(l => l.type !== 'background');
    map.addSource('usgs', SAT_STYLE.sources.usgs);
    map.addLayer({ id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-contrast': 0.12, 'raster-saturation': 0.15 } }, firstNonBg && firstNonBg.id);
    map.addLayer({ id: 'usgs', type: 'raster', source: 'usgs', minzoom: 12 }, firstNonBg && firstNonBg.id);
    for (const l of map.getStyle().layers) {
      if (l.id === 'sat' || l.id === 'usgs') continue;
      if (l.type === 'background') map.setPaintProperty(l.id, 'background-color', '#1d2a1f');
      if (l.type === 'fill') map.setLayoutProperty(l.id, 'visibility', 'none');
      if (l.type === 'fill-extrusion') map.setPaintProperty(l.id, 'fill-extrusion-opacity', 0.8);
      if (l.type === 'line') {
        if (/road|highway|street|bridge|tunnel|motorway|trunk|primary|secondary/.test(l.id)) { map.setPaintProperty(l.id, 'line-opacity', 0.45); if (/casing/.test(l.id)) map.setLayoutProperty(l.id, 'visibility', 'none'); }
        else map.setLayoutProperty(l.id, 'visibility', 'none');
      }
      if (l.type === 'symbol' && l.layout && l.layout['text-field']) {
        try { map.setPaintProperty(l.id, 'text-color', '#ffffff'); map.setPaintProperty(l.id, 'text-halo-color', 'rgba(0,0,0,0.85)'); map.setPaintProperty(l.id, 'text-halo-width', 1.6); } catch {}
      }
    }
  }

  if (!map.getSource('dem')) {
    map.addSource('dem', { type: 'raster-dem', tiles: [DEM_TILES], tileSize: 256, encoding: 'terrarium', maxzoom: 15 });
    map.addSource('dem-hs', { type: 'raster-dem', tiles: [DEM_TILES], tileSize: 256, encoding: 'terrarium', maxzoom: 15 });
  }
  if (!map.getLayer('hillshade')) {
    const before = map.getStyle().layers.find(l => l.type === 'line' || l.type === 'symbol' || l.type === 'fill-extrusion');
    map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'dem-hs',
      paint: { 'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 13.5, S.style === 'streets' ? 0.35 : 0.15, 15.5, 0], // up close it is only grey smudges
         'hillshade-shadow-color': '#3d3d3d' } }, before && before.id);
  }
  applyTerrain();

  try { map.setLight({ anchor: 'map', position: [1.4, 210, 35], color: '#fff6e8', intensity: 0.45 }); } catch {}
  if (S.style !== 'satellite') ensureBuildings();
  ensureDriveRoads();
  applyBuildings();
  if (S.style === 'neon') neonize();
  window.gpsWater?.dress(map, S); // real-looking water (water.js)
  window.gpsNature?.dress(map, S); // real-looking trees, grass and woods (nature.js)
  // French: countries, cities, lakes and airports by their French name when the map has one (street names stay as on the signs)
  if (gpsL(false, true)) for (const l of map.getStyle().layers) if (l.type === 'symbol' && ['place', 'water_name', 'aerodrome_label'].includes(l['source-layer']) && l.layout?.['text-field'])
    try { map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:fr'], l.layout['text-field']]); } catch {}
  ensureBridgeFar();
  railsVisible();
  // up close, the map's own flat road lines give way to the real-width roads above
  if (map.getLayer('drv-asphalt-0-1')) for (const l of map.getStyle().layers) {
    if (l.type !== 'line' || l['source-layer'] !== 'transportation' || l.id.startsWith('drv-') || (/rail|transit/.test(l.id) && !/^bridge_/.test(l.id)) || /path|ferry|aerial|pier|tunnel|track|cable/.test(l.id)) continue;
    try { map.setPaintProperty(l.id, 'line-opacity', ['interpolate', ['linear'], ['zoom'], 14.5, 1, 15.5, 0]); } catch {}
  }
  // up close the ground turns from paper-white to a soft earthy tone, like real ground beside a road
  if (map.getLayer('drv-asphalt-0-1') && S.style !== 'neon') for (const l of map.getStyle().layers) if (l.type === 'background') {
    const c0 = map.getPaintProperty(l.id, 'background-color');
    if (typeof c0 === 'string') try { map.setPaintProperty(l.id, 'background-color', ['interpolate', ['linear'], ['zoom'], 14.5, c0, 16, '#e3dfd3']); } catch {}
  }
  addRouteLayers();
  ensureCarLayer();
  colorRoute();
  if (gliding()) GL.ring = null; else drawAccuracy();
  if (S.route) { if (!S.route.lane) laneGeom(); setRouteData(S.route.trip ? { type: 'LineString', coordinates: [] } : { type: 'LineString', coordinates: S.route.lane }); }
}

/* Close-to-reality roads for the driving view: asphalt at its real width (metres, not pixels),
   dashed lane lines and a yellow centre line on two-way roads, the way roads really look from a car. */
// road widths in metres per class: [two-way road, one carriageway of a divided road]. Each class gets its own
// layers so widths stay zoom-only (exact on the GPU), and divided roads are drawn as two narrower carriageways.
const ROAD_W = [[['motorway', 'trunk'], 14, 11.5], [['primary'], 13, 7.5], [['secondary'], 11, 7], [['tertiary'], 9.5, 6.5], [['minor', 'raceway', 'busway'], 8, 5], [['service'], 5, 3.5]];
const RAMP_W = 6; // a one-way ramp or slip road: one lane with narrow shoulders, whatever the class of the road it serves (same in roads3d.js)
const metres = m => ['interpolate', ['exponential', 2], ['zoom'], 14, m * 0.28, 22, m * 0.28 * 256]; // ground metres → pixels (512 px tiles, ~43° lat)
const mark = m => ['interpolate', ['exponential', 2], ['zoom'], 14, 0.7, 22, m * 0.28 * 256]; // painted lines: never thinner than ~1 px
/* Close-to-reality roads for the driving view: asphalt at its real width, kerbs,
   dashed lane lines and a yellow centre line on two-way roads, the way roads really look from a car. */
function ensureDriveRoads() {
  if (S.style === 'satellite' || S.style === 'hybrid' || map.getLayer('drv-asphalt-0-1')) return;
  const st = map.getStyle(), src = Object.keys(st.sources).find(k => st.sources[k].type === 'vector' && k !== 'route');
  if (!src) return;
  // the map style hatches square areas in white; the outline of a bridge is one of those, and showed as a striped band on the river beside the bridge
  const area = st.layers.find(l => l.id === 'road_area_pattern'); if (area) try { map.setFilter(area.id, ['all', area.filter, ['!=', ['get', 'class'], 'bridge']]); map.setPaintProperty(area.id, 'fill-pattern', null); map.setPaintProperty(area.id, 'fill-color', S.style === 'neon' ? '#10182a' : '#e9e5dc'); } catch (e) { console.warn(e); } // squares: plain paving
  const N = S.style === 'neon';
  const before = (st.layers.find(l => l.type === 'fill-extrusion') || st.layers.find(l => l.type === 'symbol') || {}).id;
  const fade = v => ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, v];
  const add = l => { try { map.addLayer(l, before); } catch (e) { console.warn(e); } };
  const RAMP = ['all', ['==', ['get', 'oneway'], 1], ['==', ['get', 'ramp'], 1]];
  const ONE = ['all', ['==', ['get', 'oneway'], 1], ['!=', ['get', 'ramp'], 1]], TWO = ['!=', ['get', 'oneway'], 1];
  const L = (id, cls, dir, paint, cap) => add({ id, type: 'line', source: src, 'source-layer': 'transportation', minzoom: 12,
    filter: ['all', ['match', ['get', 'class'], cls, true, false], ['!=', ['get', 'brunnel'], 'tunnel'], dir], layout: { 'line-join': 'round', 'line-cap': cap || 'butt' }, paint });
  // ramps come first, so the road they join or leave is drawn over their ends; no verge, barrier or yellow line of their
  // own (those stuck out past the far side of the street as green patches and white spikes)
  const V = [{ i: 4, cls: ROAD_W.flatMap(r => r[0]), w: RAMP_W, dir: RAMP, two: false, ramp: true }]; ROAD_W.forEach(([cls, w2, w1], i) => { V.push({ i, cls, w: w2, dir: TWO, two: true }); V.push({ i, cls, w: w1, dir: ONE, two: false }); });
  const key = v => v.ramp ? 'ramp' : `${v.i}-${v.two ? 2 : 1}`;
  const cap = v => (!v.two || v.w <= 8 ? 'round' : 'butt'); // round ends close the hairline cracks where two pieces of road meet in a bend; wide two-way roads keep flat ends, a round one would poke out past the street they end on
  // Painted like a real road and drawn in passes, so crossings stay clean: soft kerb, then asphalt on top.
  // No lines along the edges: Martin found them extra lines that make the map heavy (2026-12-28).
  // Roadside, under everything: concrete sidewalks and footpaths, then a grass verge and gravel edge along highways.
  const walk = (id, w, col) => add({ id, type: 'line', source: src, 'source-layer': 'transportation', minzoom: 12,
    filter: ['all', ['==', ['get', 'class'], 'path'], ['!=', ['get', 'brunnel'], 'tunnel'], ['match', ['get', 'subclass'], ['footway', 'sidewalk', 'pedestrian', 'path', 'steps', 'crossing'], true, false]],
    layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': col, 'line-opacity': fade(1), 'line-width': metres(w) } });
  walk('drv-walk-edge', 2.4, N ? '#0d1526' : '#cbc6bc'); walk('drv-walk', 1.9, N ? '#141c30' : '#e6e3dc');
  // the map's own footpaths and cycle paths are fat white dashes: solid pavement instead
  for (const l of st.layers) if (/^(road|bridge)_path_pedestrian$/.test(l.id)) try { map.setPaintProperty(l.id, 'line-dasharray', null); map.setPaintProperty(l.id, 'line-color', N ? '#141c30' : '#e6e3dc'); map.setPaintProperty(l.id, 'line-width', metres(1.9)); } catch (e) { console.warn(e); }
    else if (l.id === 'bridge_path_pedestrian_casing') try { map.setPaintProperty(l.id, 'line-color', N ? '#0d1526' : '#cbc6bc'); map.setPaintProperty(l.id, 'line-width', metres(2.6)); } catch (e) { console.warn(e); }
  V.filter(v => v.i === 0).forEach(v => {
    L('drv-verge-' + key(v), v.cls, v.dir, { 'line-color': N ? '#15291c' : '#8fae62', 'line-opacity': fade(0.9), 'line-width': metres(v.w + 9) });
    L('drv-gravel-' + key(v), v.cls, v.dir, { 'line-color': N ? '#101626' : '#b9b3a6', 'line-opacity': fade(1), 'line-width': metres(v.w + 3.4) });
    for (const id of ['drv-verge-' + key(v), 'drv-gravel-' + key(v)]) if (map.getLayer(id)) map.setFilter(id, [...map.getFilter(id), ['!=', ['get', 'brunnel'], 'bridge']]); // no grass across a river
  });
  // kerb / paved shoulder: highways keep 1 m of asphalt outside the lanes, like real paved shoulders
  V.forEach(v => L('drv-kerb-' + key(v), v.cls, v.dir, { 'line-color': N ? '#0f1830' : v.i === 0 ? '#3f434a' : '#d5d1c8', 'line-opacity': fade(1), 'line-width': metres(v.w + (v.i === 0 ? 2 : 1.2)) }, cap(v)));
  // curb face: a thin shadow line where the kerb drops to the road, so curbs read as raised
  V.filter(v => v.i > 0).forEach(v => L('drv-curb-' + key(v), v.cls, v.dir, { 'line-color': N ? '#0f1830' : '#9c978c', 'line-opacity': fade(1), 'line-width': metres(v.w + 0.35) }, cap(v)));
  V.forEach(v => L('drv-asphalt-' + key(v), v.cls, v.dir, { 'line-color': N ? '#161d2e' : v.i === 0 ? '#3f434a' : '#474c54', 'line-opacity': fade(1), 'line-width': metres(v.w) }, cap(v)));
  // divided highways: concrete median barrier along the left edge (light top, shadowed side)
  V.filter(v => v.i === 0 && !v.two).forEach(v => {
    L('drv-barrier-s-' + key(v), v.cls, v.dir, { 'line-color': N ? '#22304f' : '#8e8b85', 'line-opacity': fade(1), 'line-width': metres(0.7), 'line-offset': metres(-(v.w / 2 + 0.75)) });
    L('drv-barrier-' + key(v), v.cls, v.dir, { 'line-color': N ? '#3b4a7a' : '#d9d6cf', 'line-opacity': fade(1), 'line-width': metres(0.45), 'line-offset': metres(-(v.w / 2 + 0.85)) });
  });
  // Lane paint at real proportions: 12 cm wide, 3 m dashes with 6 m gaps (dash lengths are in line-width units).
  const dash = { 'line-color': N ? 'rgba(160,220,255,.8)' : '#f1f0ea', 'line-opacity': fade(0.82), 'line-width': mark(0.12), 'line-dasharray': [25, 50] };
  V.forEach(v => {
    const k = key(v);
    const lanes = v.ramp ? 1 : Math.max(1, Math.round(v.w / 3.5)); // lanes across this road (or carriageway)
    if (v.two) {
      if (v.i <= 3) L('drv-centre-' + k, v.cls, v.dir, { 'line-color': N ? '#ff9a2e' : '#f2c230', 'line-opacity': fade(1), 'line-width': mark(0.12), 'line-gap-width': mark(0.2) });
      else if (v.i === 4) L('drv-centre-' + k, v.cls, v.dir, { ...dash, 'line-color': N ? '#ff9a2e' : '#f2c230', 'line-dasharray': [25, 40] }); // broken yellow: passing allowed
      if (lanes >= 4) for (const sg of [-1, 1]) L(`drv-lane-${k}${sg}`, v.cls, v.dir, { ...dash, 'line-offset': metres(sg * v.w / 4) });
    } else {
      // North American divided roads: solid yellow on the left edge, white on the right.
      if (v.i <= 2) L('drv-ledge-' + k, v.cls, v.dir, { 'line-color': N ? '#ff9a2e' : '#f2c230', 'line-opacity': fade(1), 'line-width': mark(0.15), 'line-offset': metres(-(v.w - 0.9) / 2 + 0.35) });
    }
    if (!v.two && lanes >= 2) {
      for (let j = 1; j < lanes; j++) L(`drv-lane-${k}-${j}`, v.cls, v.dir, { ...dash, 'line-offset': metres((j / lanes - 0.5) * v.w) });
    }
  });
}
function ensureBuildings() {
  const layers = map.getStyle().layers;
  if (layers.some(l => l.type === 'fill-extrusion')) return;
  const src = Object.keys(map.getStyle().sources).find(k => map.getStyle().sources[k].type === 'vector');
  if (!src) return;
  const firstSymbol = layers.find(l => l.type === 'symbol');
  map.addLayer({
    id: 'gpsos-3d-buildings', type: 'fill-extrusion', source: src, 'source-layer': 'building', minzoom: 14,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8], 0, '#e6e1d8', 60, '#cfc8bc', 200, '#b9b2a6'],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 0.9
    }
  }, firstSymbol && firstSymbol.id);
}
function applyBuildings() {
  for (const l of map.getStyle().layers) if (l.type === 'fill-extrusion') map.setLayoutProperty(l.id, 'visibility', S.buildings ? 'visible' : 'none');
  window.gpsPerf?.dress();
}
map.on('zoomend', () => { if (!!map.getTerrain() !== (S.terrain && !(onRoad() && smooth()) && map.getZoom() < 14 && !lite())) applyTerrain(); });
addEventListener('gps-perf', () => { if (map.style?._loaded && map.getSource('dem')) applyTerrain(); });
function applyTerrain() {
  // While driving, the road is laid flat (like Google and Apple driving views): draped terrain made far map pieces
  // load 5x slower and shifted roads sideways at piece edges. Hills come back as soon as the trip ends.
  // Street level (zoom 14+) is also laid flat: on phones, draped terrain left the ground near the camera blank in
  // tilted views (roads, names and lights missing). Hills and mountains still show when zoomed out.
  const on = S.terrain && !(onRoad() && smooth()) && map.getZoom() < 14 && !lite();
  try { if (!!map.getTerrain() !== on) map.setTerrain(on ? { source: 'dem', exaggeration: 1.3 } : null); } catch {}
  if (map.getLayer('hillshade')) map.setLayoutProperty('hillshade', 'visibility', S.terrain && lite() < 2 ? 'visible' : 'none');
}

function addRouteLayers() {
  if (!map.getSource('route')) map.addSource('route', { type: 'geojson', data: empty() });
  if (!map.getSource('acc')) map.addSource('acc', { type: 'geojson', data: empty() });
  if (!map.getLayer('acc-fill')) {
    map.addLayer({ id: 'acc-fill', type: 'fill', source: 'acc', paint: { 'fill-color': '#0a5cff', 'fill-opacity': 0.12 } });
    map.addLayer({ id: 'acc-line', type: 'line', source: 'acc', paint: { 'line-color': '#0a5cff', 'line-opacity': 0.5, 'line-width': 1.5 } });
  }
  // The route's own road: drawn from the route line itself, above the map's roads, so the route always sits centred
  // in a real-looking lane (map tiles are simplified and can sit a few metres off the true road line).
  const drvAny = map.getStyle().layers.some(l => l.id.startsWith('drv-asphalt-'));
  if (drvAny && !map.getLayer('drv-route-asphalt')) {
    const N = S.style === 'neon', fade = v => ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, v], lay = { 'line-cap': 'round', 'line-join': 'round' };
    const before = (map.getStyle().layers.find(l => l.type === 'fill-extrusion') || map.getStyle().layers.find(l => l.type === 'symbol') || {}).id;
    map.addLayer({ id: 'drv-route-asphalt', type: 'line', source: 'route', layout: lay, paint: { 'line-color': N ? '#161d2e' : '#474c54', 'line-opacity': fade(1), 'line-width': metres(6.2) } }, before);
  }
  if (!map.getLayer('route-casing')) {
    const c = MODE_COLOR[S.mode] || MODE_COLOR.car, lay = { 'line-cap': 'round', 'line-join': 'round' };
    // Route widths in real metres (thinner than one lane-pair) so the asphalt shows on both sides, with a pixel floor when zoomed out.
    const rw = (m, min) => { const zc = Math.max(15, 14 + Math.log2(min / (m * 0.28))); return ['interpolate', ['exponential', 2], ['zoom'], 10, min * 0.7, zc, min, 22, m * 0.28 * 256]; };
    map.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: lay,
      paint: { 'line-color': c[1], 'line-blur': 3, 'line-opacity': 0.25, 'line-width': rw(4, 9) } });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: lay,
      paint: { 'line-color': c[0], 'line-width': rw(3.2, 6) } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: lay,
      paint: { 'line-color': c[1], 'line-width': rw(2.5, 4) } });
    map.addLayer({ id: 'route-flash', type: 'line', source: 'route', layout: lay, // lights up before a turn (turnview.js)
      paint: { 'line-color': '#e2f3ff', 'line-opacity': 0, 'line-opacity-transition': { duration: 380, delay: 0 }, 'line-width': rw(3, 8) } });
    map.addLayer({ id: 'route-flow', type: 'line', source: 'route', layout: lay,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-dasharray': [0, 4, 3], 'line-width': rw(0.7, 1.5) } });
  }
}
/* Train tracks read clearly up close: a wider rail line with sleepers across it, in steel grey (silver at night). */
function railsVisible() {
  if (S.style === 'satellite') return;
  const N = S.style === 'neon', set = (id, k, v) => { try { map.setPaintProperty(id, k, v); } catch {} };
  for (const l of map.getStyle().layers) {
    if (l.type !== 'line' || !/_rail/.test(l.id) || /^tunnel/.test(l.id)) continue;
    const ties = /hatching/.test(l.id);
    set(l.id, 'line-color', N ? '#a3aed0' : '#6d717a'); set(l.id, 'line-opacity', ties ? 0.85 : 1);
    set(l.id, 'line-width', ties ? ['interpolate', ['exponential', 1.4], ['zoom'], 14.5, 0, 15, 5, 17, 9, 20, 16]
      : ['interpolate', ['exponential', 1.4], ['zoom'], 10, 0.8, 14, 1.8, 17, 4, 20, 7]);
  }
}
/* Big bridges stand out from far away: a bold steel outline under the bridge deck (day: dark steel, night: bright
   silver), on motorway/trunk/primary/secondary bridges, until the real 3D bridge takes over up close (zoom 15). */
function ensureBridgeFar() {
  if (S.style === 'satellite' || map.getLayer('bridge-far')) return;
  const L = map.getStyle().layers, first = L.find(l => /^bridge_.*casing$/.test(l.id)) || L.find(l => /^bridge_/.test(l.id));
  if (!first || !first.source) return;
  const N = S.style === 'neon';
  try {
    map.addLayer({ id: 'bridge-far', type: 'line', source: first.source, 'source-layer': 'transportation', minzoom: 10,
      filter: ['all', ['==', ['get', 'brunnel'], 'bridge'], ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false]],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': N ? '#e6eeff' : '#26313f',
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 5, 13, 13, 15, 26, 16, 36],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 15, 0.9, 16, 0] } }, first.id);
  } catch (e) { console.warn(e); }
}
/* Night neon: a dark city with glowing roads, inspired by futuristic navigation displays. */
function neonize() {
  const set = (id, k, v) => { try { map.setPaintProperty(id, k, v); } catch {} };
  const lay = (id, k, v) => { try { map.setLayoutProperty(id, k, v); } catch {} };
  for (const l of map.getStyle().layers) {
    const id = l.id; if (id.startsWith('drv-') || /^(road|bridge)_path_pedestrian$/.test(id)) continue; // ensureDriveRoads() paints these
    if (l.type === 'background') set(id, 'background-color', '#060a16');
    else if (l.type === 'fill') {
      if (/water/.test(id)) { set(id, 'fill-color', '#0f4a8a'); set(id, 'fill-opacity', 1); }
      else if (/park|wood|forest|grass|landcover|green/.test(id)) { set(id, 'fill-color', '#0b1c1d'); set(id, 'fill-opacity', 0.8); }
      else if (/building/.test(id)) set(id, 'fill-color', '#121a30');
      else { set(id, 'fill-color', '#0b1122'); set(id, 'fill-opacity', 0.9); }
      set(id, 'fill-outline-color', 'rgba(0,0,0,0)');
    } else if (l.type === 'fill-extrusion') {
      set(id, 'fill-extrusion-color', ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8], 0, '#141d36', 60, '#1d2b52', 200, '#2a3f78']);
      set(id, 'fill-extrusion-opacity', 0.92);
    } else if (l.type === 'line') {
      if (/casing|outline/.test(id)) { lay(id, 'visibility', 'none'); continue; }
      if (/water|river|stream|canal/.test(id)) { set(id, 'line-color', '#2f86e0'); set(id, 'line-opacity', 1); }
      else if (/rail|transit/.test(id)) { set(id, 'line-color', '#a3aed0'); set(id, 'line-opacity', 0.95); }
      else if (/boundary|admin/.test(id)) set(id, 'line-color', '#3a4f86');
      else if (/motorway|trunk|primary/.test(id)) { set(id, 'line-color', '#ff9a2e'); set(id, 'line-blur', 0.6); }
      else if (/secondary|tertiary/.test(id)) set(id, 'line-color', '#e8b04a');
      else if (/road|street|highway|bridge|tunnel|minor|service|path|track/.test(id)) { set(id, 'line-color', '#2fd3ff'); set(id, 'line-opacity', 0.45); }
      else set(id, 'line-color', '#25345e');
    } else if (l.type === 'symbol') {
      set(id, 'text-color', '#d6e6ff'); set(id, 'text-halo-color', '#060a16'); set(id, 'text-halo-width', 1.4);
    } else if (l.type === 'hillshade') {
      set(id, 'hillshade-shadow-color', '#000000'); set(id, 'hillshade-highlight-color', '#1b2b55'); set(id, 'hillshade-accent-color', '#0a1226');
    }
  }
  // water must read clearly at night: a deep blue fill with a bright shoreline, like the river seen from the road
  try {
    const L = map.getStyle().layers, wi = L.findIndex(l => l.type === 'fill' && /water/.test(l.id) && l['source-layer'] === 'water');
    if (wi >= 0 && !map.getLayer('water-shore')) {
      const w = L[wi];
      map.addLayer({ id: 'water-shore', type: 'line', source: w.source, 'source-layer': 'water', filter: w.filter || true,
        paint: { 'line-color': '#4fb0ff', 'line-opacity': 0.75, 'line-blur': 0.5,
          'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 14, 1.6, 18, 3] } }, (L[wi + 1] || {}).id);
    }
  } catch (e) { console.warn(e); }
  for (const l of map.getStyle().layers) if (l.type === 'symbol' && /water/.test(l.id)) { set(l.id, 'text-color', '#7cc4ff'); }
  if (map.getLayer('acc-fill')) { set('acc-fill', 'fill-color', '#2fd3ff'); set('acc-line', 'line-color', '#2fd3ff'); }
}
const MODE_COLOR = { car: ['#0436a8', '#2f8bff'], bike: ['#00703f', '#19d27c'], foot: ['#5a1aa8', '#b06cff'], transit: ['#0b5d3b', '#16a36a'], train: ['#3b2590', '#7c5cff'], plane: ['#0c2f6e', '#4aa3ff'] };
function colorRoute() {
  const c = S.style === 'neon' ? (S.mode === 'car' ? ['#7a2c00', '#ff8a1f'] : S.mode === 'bike' ? ['#00525e', '#2fe6ff'] : ['#5e0a5a', '#ff4fd8']) : (MODE_COLOR[S.mode] || MODE_COLOR.car);
  if (!map.getLayer('route-line')) return;
  map.setPaintProperty('route-glow', 'line-color', c[1]); map.setPaintProperty('route-casing', 'line-color', c[0]); map.setPaintProperty('route-line', 'line-color', c[1]);
  if (map.getLayer('route-flash')) map.setPaintProperty('route-flash', 'line-color', S.style === 'neon' ? '#fff1d0' : '#e2f3ff');
}
/* flowing dashes along the route, like light moving toward the destination */
const DASH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
let dashStep = -1;
function flow(ts) {
  // each step makes the map redraw, so slower devices get still dashes and the loop only runs while a route is up
  // stopping for the drive: back to the plain dashes, some of the steps leave a dot between two dashes
  if (S.nav && dashStep > 0 && map.getLayer('route-flow')) { dashStep = 0; map.setPaintProperty('route-flow', 'line-dasharray', DASH[0]); }
  if (!S.route || lite() || S.nav) return void setTimeout(() => requestAnimationFrame(flow), 500);
  const n = Math.floor(ts / 60) % DASH.length;
  if (n !== dashStep && S.route && map.getLayer('route-flow') && !matchMedia('(prefers-reduced-motion: reduce)').matches) { dashStep = n; map.setPaintProperty('route-flow', 'line-dasharray', DASH[n]); }
  requestAnimationFrame(flow);
}
requestAnimationFrame(flow);
const empty = () => ({ type: 'FeatureCollection', features: [] });

map.on('style.load', decorate);
/* Readable street and place names: scale every text size (phones get the biggest boost). */
function scaleSize(v, k) {
  if (typeof v === 'number') return +(v * k).toFixed(2);
  if (Array.isArray(v) && v[0] === 'interpolate') return v.map((x, i) => (i > 2 && i % 2 === 0 ? scaleSize(x, k) : x));
  if (Array.isArray(v) && v[0] === 'step') return v.map((x, i) => (i >= 2 && i % 2 === 0 ? scaleSize(x, k) : x));
  if (v && Array.isArray(v.stops)) return { ...v, stops: v.stops.map(([z, x]) => [z, scaleSize(x, k)]) };
  return v;
}
map.on('style.load', () => {
  const k = innerWidth < 760 ? 1.32 : 1.12;
  // a sidewalk or cycle path that only repeats the name of its street or bridge wrote that name a second time, pale, beside it
  try { const n = ['downcase', ['coalesce', ['get', 'name'], '']], old = map.getFilter('highway-name-path'); if (old && !JSON.stringify(old).includes('downcase')) map.setFilter('highway-name-path', ['all', old, ['!', ['any', ['match', ['slice', n, 0, 4], ['rue ', 'pont', 'aven', 'boul', 'chem', 'rout', 'auto', 'call', 'park'], true, false], ['match', ['slice', n, -6], ['street', 'avenue', 'bridge', ' drive', 'levard', 'iveway'], true, false], ['match', ['slice', n, -5], [' road'], true, false], ['in', ' avenue ', n], ['in', ' street ', n], ['in', ' boulevard ', n]]]]); } catch (e) { console.warn(e); }
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol') continue;
    const t = map.getLayoutProperty(l.id, 'text-size'); if (t == null) continue;
    try { map.setLayoutProperty(l.id, 'text-size', scaleSize(t, k)); } catch {}
    try { if (/road|street|transportation|highway/.test(l.id)) { map.setPaintProperty(l.id, 'text-halo-width', 2); } } catch {}
    // street names on the road itself: up close they sit on dark asphalt, so they turn white with a dark outline
    // and grow, like the names painted in Google and Apple driving views (the default grey had no outline at all)
    try { if (/^highway-name-(minor|major)$/.test(l.id) && S.style !== 'neon') {
      map.setPaintProperty(l.id, 'text-color', ['step', ['zoom'], '#4a4f57', 15, '#ffffff']);
      map.setPaintProperty(l.id, 'text-halo-color', ['step', ['zoom'], '#ffffff', 15, '#1f2329']);
      map.setPaintProperty(l.id, 'text-halo-width', 2.2); map.setPaintProperty(l.id, 'text-halo-blur', 0);
      map.setLayoutProperty(l.id, 'text-size', ['interpolate', ['linear'], ['zoom'], 13, 13.5 * k / 1.32, 15, 16 * k / 1.32 + 2, 18, 19 * k / 1.32 + 2]);
      map.setLayoutProperty(l.id, 'text-font', ['Noto Sans Bold']);
    } } catch {}
    // route number shields (369, 73…): one every ~400 px instead of a row of them along every road
    try { if (/shield/.test(l.id)) map.setLayoutProperty(l.id, 'symbol-spacing', 420); } catch {}
  }
});
let introDone = false;
map.once('style.load', () => {
  setTimeout(() => {
    document.body.classList.add('ready');
    introDone = true;
  }, 350);
});
let viewT = 0; // while driving the camera "stops" at every picture: write the view to storage at most every 2 s
map.on('moveend', () => { viewT ||= setTimeout(() => { viewT = 0;
  const c = map.getCenter();
  store.set('view', { center: [c.lng, c.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() });
}, 2000); });
map.on('rotate', () => { const b = map.getBearing(); $('needle').style.transform = `rotate(${-b}deg)`;
  const c = $('cardinal'); if (c) c.textContent = ['N', 'NE', 'E', 'SE', 'S', gpsL('SW', 'SO'), gpsL('W', 'O'), gpsL('NW', 'NO')][Math.round(((b % 360) + 360) % 360 / 45) % 8]; });
map.on('error', e => { if (e && e.error && /Failed to fetch|NetworkError/i.test(String(e.error.message))) window.gpsWorld?.gapWarn?.(); }); // silent while the saved map covers the road

function setStyle(name) {
  S.style = name; store.set('style', name);
  for (const b of $('styleSeg').children) b.setAttribute('aria-pressed', String(b.dataset.style === name));
  document.documentElement.style.colorScheme = name === 'neon' ? 'dark' : '';
  document.body.classList.toggle('neon', name === 'neon');
  // drop 3D terrain before swapping styles: MapLibre 5 crashes a frame (and then every frame: "already running")
  // if terrain is still attached while the new style's shaders load. decorate() puts it back after style.load.
  try { map.setTerrain(null); } catch {}
  map.setStyle(name === 'satellite' ? SAT_STYLE : STREETS, { diff: false });
}
if (S.style !== 'streets') setStyle(S.style);
/* A phone can take the map's picture memory away while another app (music, a call) is used, and give it back later.
   MapLibre then throws the whole map style away at once: every part of the app that touched the map failed until it came
   back, and it came back without the car. Here the map only stops drawing, the guidance goes on, and when the memory is
   back the picture is made again the same way as a change of style. If it does not come back, the app opens again by
   itself, and the trip goes on from where it was. */
if (map._contextLost && map._contextRestored && map._setupPainter && map._render) {
  const cv = map.getCanvas(), draw = map._render.bind(map); let lost = false, timer = 0;
  cv.removeEventListener('webglcontextlost', map._contextLost, false); cv.removeEventListener('webglcontextrestored', map._contextRestored, false);
  map._render = t => (lost ? map : draw(t));
  const wait = () => { clearTimeout(timer); if (lost && !document.hidden) timer = setTimeout(() => { if (lost && !document.hidden) again(); }, 5000); };
  const again = () => { // not over and over on a phone that has none left
    let at = 0; try { at = +sessionStorage.getItem('gpsos.again') || 0; } catch {}
    if (Date.now() - at < 120e3) return;
    try { sessionStorage.setItem('gpsos.again', Date.now()); } catch {}
    saveLastPos(); location.reload();
  };
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; map._frameRequest?.abort(); map._frameRequest = null; wait(); });
  cv.addEventListener('webglcontextrestored', () => {
    try {
      try { map.setTerrain(null); } catch {}
      map._setupPainter(); lost = false; map.resize(); setStyle(S.style); map.triggerRepaint();
    } catch (e) { console.warn('map picture', e); lost = true; wait(); }
  });
  document.addEventListener('visibilitychange', wait);
}

/* ---------- location ---------- */
/* Original top-down vehicle icons, drawn in code (pointing up, rotated to your heading). */
const VEH = {
  dot: { label: 'Dot' },
  car: { label: 'Car', body: '#2f8bff', roof: '#1d5fc4' },
  taxi: { label: 'Taxi', body: '#ffc21a', roof: '#e0a400', sign: 'TAXI' },
  police: { label: 'Police', body: '#f4f6fa', roof: '#1b2233', bar: true },
  ambulance: { label: 'Ambulance', body: '#ffffff', roof: '#ffffff', cross: true, len: 78 },
  truck: { label: 'Truck', body: '#2a9d8f', roof: '#21867a', trailer: '#e9edf2', len: 110 },
  bus: { label: 'Bus', body: '#17b6c4', roof: '#119aa6', bus: true, len: 120 },
  bike: { label: 'Bike' }
};
function vehicleSVG(k) {
  const v = VEH[k];
  if (k === 'bike') return `<svg viewBox="0 0 30 60" width="22" height="44"><rect x="13" y="2" width="4" height="16" rx="2" fill="#222"/><rect x="13" y="42" width="4" height="16" rx="2" fill="#222"/><rect x="11" y="16" width="8" height="28" rx="3" fill="#19d27c"/><rect x="5" y="14" width="20" height="3" rx="1.5" fill="#333"/><circle cx="15" cy="30" r="6.5" fill="#ffd27a" stroke="#333"/></svg>`;
  const L = v.len || 72, W = 36, s = [];
  s.push(`<svg viewBox="0 0 ${W + 4} ${L + 4}" width="${(W + 4) * 0.8}" height="${(L + 4) * 0.8}">`);
  s.push(`<rect x="3" y="4" width="${W}" height="${L}" rx="9" fill="rgba(0,0,0,.35)"/>`);
  if (v.trailer) {
    s.push(`<rect x="2" y="2" width="${W}" height="30" rx="8" fill="${v.body}" stroke="rgba(0,0,0,.35)"/><rect x="6" y="6" width="${W - 8}" height="9" rx="3" fill="#13202e"/>`);
    s.push(`<rect x="2" y="35" width="${W}" height="${L - 33}" rx="3" fill="${v.trailer}" stroke="#9aa6b4"/>`);
    for (let y = 44; y < L; y += 12) s.push(`<line x1="5" x2="${W - 1}" y1="${y}" y2="${y}" stroke="#c3ccd6"/>`);
  } else if (v.bus) {
    s.push(`<rect x="2" y="2" width="${W}" height="${L}" rx="7" fill="${v.body}" stroke="rgba(0,0,0,.35)"/><rect x="6" y="5" width="${W - 8}" height="10" rx="3" fill="#13202e"/>`);
    s.push(`<rect x="8" y="22" width="${W - 12}" height="${L - 30}" rx="4" fill="${v.roof}"/>`);
    for (let y = 30; y < L - 14; y += 22) s.push(`<rect x="12" y="${y}" width="${W - 20}" height="12" rx="3" fill="#0e8590"/>`);
  } else {
    s.push(`<rect x="2" y="2" width="${W}" height="${L}" rx="11" fill="${v.body}" stroke="rgba(0,0,0,.35)"/>`);
    s.push(`<path d="M7 ${L * 0.25} Q${W / 2 + 2} ${L * 0.17} ${W - 3} ${L * 0.25} L${W - 5} ${L * 0.36} L9 ${L * 0.36} Z" fill="#13202e"/>`);
    s.push(`<rect x="8" y="${L * 0.38}" width="${W - 12}" height="${L * 0.36}" rx="5" fill="${v.roof}"/>`);
    s.push(`<path d="M9 ${L * 0.76} L${W - 5} ${L * 0.76} L${W - 6} ${L * 0.86} L10 ${L * 0.86} Z" fill="#13202e"/>`);
    if (v.sign) s.push(`<rect x="11" y="${L * 0.5}" width="${W - 18}" height="8" rx="2" fill="#222"/><text x="${W / 2 + 2}" y="${L * 0.5 + 6.5}" font-size="6.5" font-family="sans-serif" font-weight="700" fill="#ffc21a" text-anchor="middle">${v.sign}</text>`);
    if (v.bar) s.push(`<rect x="7" y="${L * 0.52}" width="${(W - 10) / 2}" height="6" rx="2" fill="#ff2b2b"/><rect x="${W / 2 + 2}" y="${L * 0.52}" width="${(W - 10) / 2}" height="6" rx="2" fill="#2b6bff"/><rect x="4" y="${L * 0.38}" width="4" height="${L * 0.36}" fill="#f4f6fa"/><rect x="${W - 4}" y="${L * 0.38}" width="4" height="${L * 0.36}" fill="#f4f6fa"/>`);
    if (v.cross) s.push(`<rect x="${W / 2 - 3}" y="${L * 0.46}" width="10" height="22" fill="#e6261f"/><rect x="${W / 2 - 9}" y="${L * 0.46 + 6}" width="22" height="10" fill="#e6261f"/><rect x="2" y="${L * 0.88}" width="${W}" height="4" fill="#e6261f"/>`);
  }
  s.push(`<rect x="6" y="1" width="7" height="3" rx="1.5" fill="#fff6c2"/><rect x="${W - 9}" y="1" width="7" height="3" rx="1.5" fill="#fff6c2"/>`);
  s.push(`<rect x="6" y="${L}" width="7" height="3" rx="1.5" fill="#ff3b30"/><rect x="${W - 9}" y="${L}" width="7" height="3" rx="1.5" fill="#ff3b30"/></svg>`);
  return s.join('');
}
/* Marker choices: 3D glossy vehicles (car3d.js), with flat drawings as a fallback. */
const PICK = [['dot', gpsL('Dot', 'Point')], ['sport', 'Sport'], ['porsche', '911'], ['mustang', 'Mustang'], ['sedan', gpsL('Sedan', 'Berline')], ['electric', gpsL('Electric', 'Électrique')], ['mini', 'Mini'], ['concept', 'Concept'], ['gclass', 'G-Class'], ['jeep', 'Jeep'], ['suv', gpsL('SUV', 'VUS')], ['van', gpsL('Van', 'Fourgonnette')], ['pickup', 'Pickup'], ['taxi', 'Taxi'], ['police', 'Police'], ['bus', gpsL('City bus', 'Autobus')], ['school', gpsL('School bus', 'Autobus scolaire')], ['boxtruck', gpsL('Delivery truck', 'Camion de livraison')], ['bigtruck', gpsL('Big truck', 'Camion lourd')], ['holo', gpsL('Hologram', 'Holo')]];
const FLAT = { school: 'bus', boxtruck: 'truck', bigtruck: 'truck' }, flatOf = k => FLAT[k] || (VEH[k] || !PICK.some(p => p[0] === k) ? k : 'car');
let car3d = null;
// the 3D figure that moves for you: your car, or a walking person on foot and on transit (until you board)
const riding = () => bySched() && !!window.gpsModes?.riding?.();
const asTrain = () => !!window.gpsTrain?.isTrain(); // the marker is a train
const use3d = () => car3d && (S.show || S.mode === 'car' ? S.vehicle !== 'dot' : S.mode === 'foot' || (S.mode === 'plane' && onRoad()) || asTrain() || (bySched() && !riding()));
const kind3d = () => (S.show ? 'plane' : S.mode === 'car' ? use3dKind() : S.mode === 'plane' && onRoad() ? 'plane' : asTrain() ? 'train' : 'walker');
const meEl = document.createElement('div'); meEl.className = 'me';
function drawMe() {
  // walking and transit: the classic blue dot with a heading cone; bike and plane: their own top-down icon
  const k = S.mode === 'car' ? S.vehicle : S.mode === 'bike' ? 'bike' : S.mode === 'plane' && onRoad() ? 'plane' : asTrain() ? 'train' : riding() ? window.gpsModes.riding() : 'walker';
  // (modes.js loads after this file: until then a walker or bus has no drawing yet, so show the dot, never crash)
  const art = k === 'dot' || use3d() ? '' : window.gpsModeIcon?.(k) || (VEH[flatOf(k)] ? vehicleSVG(flatOf(k)) : '');
  const flat = k === 'dot' || (!art && !use3d()) ? '<b></b><i></i>' : art ? `<u>${art}</u>` : '';
  meEl.innerHTML = '<s></s><s></s>' + flat;
  meEl.classList.toggle('veh', !flat.startsWith('<b>'));
  if (car3d && car3d.st.kind !== kind3d()) car3d.setKind(kind3d());
  sync3d(); window.gpsCarRing?.();
}
// with a 3D car the circle is drawn on the road under it (car3d.js), so the one of the flat marker, which covers the car, is hidden
window.gpsCarRing = () => meEl.classList.toggle('under', !!(use3d() && car3d.st.car));
window.gpsDrawMe = () => { drawMe(); updateHeadingMarker(); };
function sync3d() {
  if (!car3d || S.show) return; // the take-off show moves the plane itself (takeoff.js)
  car3d.setSpeed?.(S.pos?.spd);
  if (use3d() && S.pos && !depot()?.wait) { if (gliding()) car3d.setPose(GL.disp[0], GL.disp[1], GL.hdg); else car3d.setPose(S.pos.lng, S.pos.lat, S.heading ?? 0); } else car3d.hide();
}
(() => { // its own names: every script of the page shares one space
const grid = $('vehGrid'), tiles = () => [...grid.querySelectorAll('[data-v]')];
function drawPicker() {
  grid.innerHTML = PICK.map(([k, label]) => `<button data-v="${k}" aria-pressed="${k === S.vehicle}" title="${label}">${k === 'dot' ? '<span class="dotprev"></span>' : `<img src="models/thumbs/${k}.webp" alt="" loading="lazy">`}<small>${label}</small></button>`).join('');
  for (const k in colours) paintTile(k);
  colourPad();
}
grid.addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  // the colours open under the row of the choice: keep the button that was touched where it is
  const y = b.getBoundingClientRect().top, box = $('layerMenu');
  store.set('vehicle', b.dataset.v); window.gpsSetVehicle(b.dataset.v);
  box.scrollTop += b.getBoundingClientRect().top - y;
});
/* Show another vehicle for a while (the truck and bus modes) without forgetting the person's own; with no id, back to their own. */
window.gpsSetVehicle = id => {
  S.vehicle = PICK.some(([k]) => k === id) ? id : ownVehicle();
  if (use3d()) car3d.setKind(kind3d());
  drawMe(); updateHeadingMarker();
  for (const x of tiles()) x.setAttribute('aria-pressed', String(x.dataset.v === S.vehicle));
  colourPad();
};
/* ---------- the colour of each vehicle ---------- */
const NAMED = [['#f4f4f2', 'White', 'Blanc'], ['#a9b0b8', 'Silver', 'Argent'], ['#4a4f57', 'Grey', 'Gris'], ['#0a0b0d', 'Black', 'Noir'], ['#a00712', 'Red', 'Rouge'], ['#d9480f', 'Orange', 'Orange'], ['#ffb300', 'Yellow', 'Jaune'], ['#0f4a2c', 'Green', 'Vert'], ['#17a2a2', 'Turquoise', 'Turquoise'], ['#0a3d9e', 'Blue', 'Bleu'], ['#5b2a9d', 'Purple', 'Violet'], ['#d6458b', 'Pink', 'Rose'], ['#c7a35a', 'Gold', 'Or']];
const FIXED = { dot: 1, school: 1 }; // no paint; a school bus is always yellow
const num = c => parseInt(c.slice(1), 16);
let padOpen = false, hsv = [0, 1, 1];
function setColour(k, c) { // c = '#rrggbb', or null for its first colour
  if (c) colours[k] = c; else delete colours[k];
  store.set('vehicleColours', colours);
  window.Car3D?.setColour(k, c && num(c)); car3d?.repaint?.(k); paintTile(k);
}
/* The picture in the list: mixed from one of the vehicle in white and one in black, so no 3D has to be drawn for it. */
const pics = {}, pic = u => pics[u] ||= new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = e => { delete pics[u]; no(e); }; i.src = u; });
async function paintTile(k) {
  const im = grid.querySelector(`[data-v="${k}"] img`), c = colours[k]; if (!im) return;
  if (!c) { im.src = `models/thumbs/${k}.webp`; return; }
  try {
    const [w, b] = await Promise.all(['w', 'b'].map(x => pic(`models/thumbs/${k}-${x}.webp`))); if (colours[k] !== c) return;
    const read = i => { const v = document.createElement('canvas'); v.width = i.naturalWidth; v.height = i.naturalHeight; const g = v.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); return [v, g, g.getImageData(0, 0, v.width, v.height)]; };
    const [v, g, W] = read(w), B = read(b)[2].data, D = W.data, n = num(c), f = [n >> 16, n >> 8 & 255, n & 255].map(x => x / 244);
    for (let i = 0; i < D.length; i += 4) for (let j = 0; j < 3; j++) D[i + j] = B[i + j] + (D[i + j] - B[i + j]) * f[j];
    g.putImageData(W, 0, 0); im.src = v.toDataURL();
  } catch {}
}
const toHex = ([h, s, v]) => '#' + [5, 3, 1].map(n => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0'); }).join('');
const toHsv = c => { const n = num(c), [r, g, b] = [n >> 16, n >> 8 & 255, n & 255].map(x => x / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b); return [d ? (60 * (v === r ? (g - b) / d : v === g ? 2 + (b - r) / d : 4 + (r - g) / d) + 360) % 360 : hsv[0], v ? d / v : 0, v]; };
const pad = document.createElement('div'); pad.id = 'vehColour';
function colourPad() { // under the row of the chosen vehicle
  const all = tiles(), i = all.findIndex(x => x.dataset.v === S.vehicle); pad.remove(); if (i < 0 || FIXED[S.vehicle]) return;
  const c = colours[S.vehicle] || '';
  pad.innerHTML = `<div class="sw" role="group" aria-label="${gpsL('Colour', 'Couleur')}">${NAMED.map(([x, en, fr]) => `<button data-c="${x}" style="--c:${x}" aria-pressed="${x === c}" aria-label="${gpsL(en, fr)}" title="${gpsL(en, fr)}"></button>`).join('')}<button data-pad class="any" aria-expanded="${padOpen}" aria-label="${gpsL('More colours', 'Plus de couleurs')}" title="${gpsL('More colours', 'Plus de couleurs')}"></button></div>${padOpen ? `<div class="sv"><i></i></div><input type="range" class="hue" min="0" max="359" aria-label="${gpsL('Shade', 'Teinte')}">` : ''}${c ? `<button data-first>${gpsL('First colour', 'Couleur d’origine')}</button>` : ''}`;
  all[Math.min(all.length - 1, (i >> 2) * 4 + 3)].after(pad); if (padOpen) { hsv = toHsv(c || '#a00712'); showPad(); }
}
function showPad() {
  const sv = pad.querySelector('.sv'); if (!sv) return; sv.style.setProperty('--h', hsv[0]); const p = sv.firstChild; p.style.left = hsv[1] * 100 + '%'; p.style.top = (1 - hsv[2]) * 100 + '%'; p.style.background = toHex(hsv); pad.querySelector('.hue').value = hsv[0];
}
const mix = () => { const c = toHex(hsv); showPad(); setColour(S.vehicle, c); for (const x of pad.querySelectorAll('[data-c]')) x.setAttribute('aria-pressed', String(x.dataset.c === c)); };
pad.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; e.stopPropagation();
  if (b.dataset.c) setColour(S.vehicle, b.dataset.c); else if ('pad' in b.dataset) padOpen = !padOpen; else setColour(S.vehicle, null);
  colourPad();
});
pad.addEventListener('input', e => { if (e.target.className === 'hue') { hsv[0] = +e.target.value; if (hsv[1] < 0.05) hsv[1] = 0.85; if (hsv[2] < 0.05) hsv[2] = 0.7; mix(); } });
const drag = e => { const r = pad.querySelector('.sv').getBoundingClientRect(), at = (x, a, l) => Math.max(0, Math.min(1, (x - a) / l)); hsv[1] = at(e.clientX, r.left, r.width); hsv[2] = 1 - at(e.clientY, r.top, r.height); mix(); };
pad.addEventListener('pointerdown', e => { const s = e.target.closest('.sv'); if (!s) return; e.preventDefault(); s.setPointerCapture(e.pointerId); drag(e); });
pad.addEventListener('pointermove', e => { if (e.target.closest?.('.sv')?.hasPointerCapture(e.pointerId)) drag(e); });
drawPicker();
})();
/* Headlights: on after sunset, or whenever the night map is showing. */
function carLights() { car3d?.setDark?.(S.style === 'neon' || window.gpsWeather?.isDay?.() === false); }
setInterval(carLights, 30e3);
map.on('style.load', () => setTimeout(carLights, 0));
/* Turn signal: which way the car is about to turn, '' when it is not. On from 10 seconds before the turn at the speed you
   drive (about 140 m at 50 km/h, 280 m at 100 km/h), kept on while waiting at the light, off once the car is in the new road. The next turn
   always wins over the one just made: on a short street between a left and a right turn, the left must not keep flashing. */
function signalSide(s) {
  const m = s?.maneuver, mod = m?.modifier || '', side = /left/.test(mod) ? 'left' : /right/.test(mod) ? 'right' : '', near = s?.driving_side === 'left' ? 'left' : 'right';
  if (!m || s.stop) return '';
  if (mod === 'uturn') return near === 'left' ? 'right' : 'left';
  switch (m.type) {
    case 'turn': case 'end of road': case 'fork': case 'off ramp': case 'merge': return side;
    case 'on ramp': return side || near;
    case 'continue': return /slight/.test(mod) ? '' : side; // the same road bending: no signal
    case 'exit roundabout': case 'exit rotary': return near;
    default: return ''; // a new street name, going straight, arriving
  }
}
/* Every turn that needs the signal, in order: { at, from, end, side } in metres along the route. Beside the turns that are
   announced, the bends at a junction nobody announces (a short link between two roads) count too. The signal stays on until
   the car has finished turning ('end'), not at the point where the turn is announced: on a ramp the bend comes 40 to 100 m later. */
function signalList(R) {
  const c = R.geometry.coordinates, T = R.turnAt || (R.turnAt = turnsAt(R)), cum = R.cum, tot = cum[cum.length - 1], out = [];
  const ptAt = x => { x = Math.max(0, Math.min(tot, x)); let lo = 1, hi = c.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; }
    const p = c[lo - 1], q = c[lo], f = (x - cum[lo - 1]) / ((cum[lo] - cum[lo - 1]) || 1); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; };
  const turn = (a, b, x, y) => ((gBrg(ptAt(x), ptAt(y)) - gBrg(ptAt(a), ptAt(b)) + 540) % 360) - 180; // + is to the right
  const corner = x => (x < 12 || x > tot - 12 ? 0 : turn(x - 25, x - 6, x + 6, x + 25));
  R.steps.forEach((s, k) => {
    const last = k === R.steps.length - 1, at = T[k], round = /roundabout|rotary/.test(s.maneuver?.type || '');
    if (k && !last && at != null) { let side = signalSide(s);
      if (!side && !round && !s.stop) { const g = corner(at); if (Math.abs(g) >= 50) side = g > 0 ? 'right' : 'left'; } // called "straight" or a new name, but it is a street corner
      if (side) out.push({ at, side }); }
    if (last || at == null || round) return;
    const to = T.slice(k + 1).find(x => x != null) ?? tot; let from = at;
    for (const x of [...(s.intersections || []).slice(1).filter(x => x.bearings?.length > 2), ...(s.corners || []).map(q => ({ location: q }))]) {
      const p = x.location; let bd = 15, bx = null; for (let i = Math.max(0, firstAt(cum, from) - 1); i < c.length && cum[i] <= to; i++) { const d = gDist(c[i], p); if (d < bd) { bd = d; bx = cum[i]; if (d < 1) break; } }
      if (bx == null) continue; from = bx;
      // a short link that leaves the road going straight on: its bend comes up to 45 m after the point where it leaves
      if (x.bearings && x.out != null && x.in != null && Math.abs(corner(bx)) < 50) { const on = x.bearings[x.in] + 180;
        if (x.bearings.some((b, j) => j !== x.in && j !== x.out && Math.abs(((b - on + 540) % 360) - 180) < 30)) { let g = 0, w = bx; for (let y = bx; y <= bx + 45; y += 3) if (Math.abs(corner(y)) > Math.abs(g)) { g = corner(y); w = y; } bx = w; } }
      if (bx - at < 25 && k || to - bx < 25) continue; // part of the announced turn
      const g = corner(bx); if (Math.abs(g) >= 50 && !(out.length && bx - out[out.length - 1].at < 25)) out.push({ at: bx, side: g > 0 ? 'right' : 'left' });
    }
  });
  out.forEach((t, i) => { const sg = t.side === 'right' ? 1 : -1, max = Math.min(t.at + 150, out[i + 1]?.at ?? tot); t.end = t.at + 3;
    for (let x = t.at - 6; x < max && x - t.end < 30; x += 4) if (turn(x - 5, x + 5, x + 7, x + 17) * sg >= 6) t.end = Math.min(max, x + 12);
    // the road itself bends sharply the other way first: the signal waits until that bend is behind, so it never shows left in a right bend
    for (let y = Math.max(out[i - 1]?.end ?? 0, t.at - 400); y < t.at - 20; y += 4) if (corner(y) * sg <= -50) t.from = y + 12; });
  return out;
}
const firstAt = (cum, x) => { let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; } return lo; };
function carSignal(at) { // at = { pt, i }: the car's place on the route line, or null when it is not on it
  const R = S.route, c = R?.geometry?.coordinates;
  if (!c || !at || at.i == null || S.wrong || S.aside || R.trip) return '';
  const L = R.signals || (R.signals = signalList(R)), me = R.cum[at.i] + gDist(c[at.i], at.pt), v = S.pos.spd || 0;
  let tail = '';
  for (const t of L) {
    if (me > t.end + 12) continue;
    if (me > t.end) { // this turn is made: its signal ends 3 seconds later, or at once when the next turn is close
      if (R.signalFor === t) { R.signalEnd ??= Date.now() + 3000; if (Date.now() < R.signalEnd) tail = t.side; }
      continue;
    }
    if (me < t.from) break;
    // once on for a turn it stays on, also while slowing down and waiting in line for the light
    if (t.at - me > (R.signalFor === t ? 450 : Math.max(40, Math.min(400, v * 10)))) break;
    R.signalFor = t; R.signalEnd = null; return t.side;
  }
  return tail;
}
function setup3d() {
  if (car3d || !window.Car3D) return;
  try {
    for (const k in colours) Car3D.setColour(k, parseInt(colours[k].slice(1), 16));
    car3d = Car3D.create(map); window.gpsCar = car3d; car3d.setKind(kind3d()); carLights();
    ensureCarLayer();
    drawMe();
  } catch (err) { console.warn('3D vehicles unavailable', err); car3d = null; }
}
function ensureCarLayer() {
  if (!car3d || map.getLayer('gpsos-car3d')) return;
  try { map.addLayer(car3d.layer); } catch { map.once('idle', ensureCarLayer); }
}
const use3dKind = () => (S.vehicle === 'dot' ? 'sport' : S.vehicle);
addEventListener('car3d-ready', setup3d);
drawMe();
if (window.Car3D) setup3d();
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
function saveLastPos() {
  if (!S.raw) return;
  store.set('lastPos', [+S.raw.lng.toFixed(6), +S.raw.lat.toFixed(6)]);
  store.set('lastPosX', { hdg: S.heading, t: Date.now(), nav: !!S.nav });
  if (S.nav && S.route?.dest) saveTrip();
}
addEventListener('pagehide', saveLastPos);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveLastPos(); });
/* Right after a restart: the car stands at its last known spot (dimmed) until the GPS answers. */
(() => { const lp = store.get('lastPos', null), x = store.get('lastPosX', null);
  if (!Array.isArray(lp) || lp.length < 2 || S.pos) return;
  if (x && x.hdg != null) S.heading = x.hdg;
  meEl.classList.add('stale');
  try { meMarker.setLngLat(lp).addTo(map); updateHeadingMarker(); } catch {} })();
/* A trip in progress survives a restart: the destination and mode are kept while you drive, and when the app
   opens again within 45 minutes the route is made again from where you are now and the guidance starts by itself.
   Ending the trip (Stop, arrival, or the X) forgets it. */
function saveTrip() {
  const d = S.route?.dest; if (!d || d.lng == null) return;
  let dest; try { dest = JSON.parse(JSON.stringify(d)); } catch { dest = { lng: d.lng, lat: d.lat, name: d.name }; }
  const v = S.route.stop; store.set('trip', { dest, mode: S.mode, t: Date.now(), stop: v ? { lng: v.lng, lat: v.lat, name: v.name } : null });
}
function forgetTrip() { store.set('trip', null); try { caches.delete(TRIP_BOX).catch(() => {}); } catch {} }
/* The route itself is kept too: after a restart with a weak signal the trip goes on with the same route and arrival
   time, instead of a new one planned on the phone. */
const TRIP_BOX = 'gpsos-trip-v1', TRIP_KEY = 'https://gpsos.local/trip.json';
async function keepRoute(r, dest) {
  if (!r || !dest || r.trip || !['car', 'bike', 'foot'].includes(S.mode) || !('caches' in window)) return;
  try { const t = JSON.stringify({ to: [dest.lng, dest.lat], mode: S.mode, r }); await (await caches.open(TRIP_BOX)).put(TRIP_KEY, new Response(t)); } catch {}
}
async function keptRoute(tr) { // the kept route, if it is this trip and the car is on it, going its way
  try {
    if (tr.stop) return null;
    const k = await (await (await caches.open(TRIP_BOX)).match(TRIP_KEY))?.json(); if (!k || k.mode !== tr.mode || k.r.stop || !S.pos || hav(k.to, [tr.dest.lng, tr.dest.lat]) > 30) return null;
    const c = k.r.geometry.coordinates, me = [S.pos.lng, S.pos.lat]; let bi = -1, bd = 1e9;
    for (let i = 0; i < c.length - 1; i++) { const d = distToLine(me, [c[i], c[i + 1]]); if (d < bd) { bd = d; bi = i; } }
    if (bi < 0 || bd > Math.max(25, Math.min(S.pos.acc || 0, 50))) return null;
    if ((S.pos.spd || 0) > 3 && S.pos.hdg != null && Math.abs(((S.pos.hdg - gBrg(c[bi], c[bi + 1]) + 540) % 360) - 180) > 50) return null;
    return k.r;
  } catch { return null; }
}
// the first turn still ahead of the car on the route just set (it may start far behind the car)
function stepAhead(me) {
  const g = S.route.geometry.coordinates; let bi = 0, bd = 1e9;
  for (let i = 0; i < g.length - 1; i++) { const d = distToLine(me, [g[i], g[i + 1]]); if (d < bd) { bd = d; bi = i; } }
  const idxOf = p => { let b = 0, d = 1e9; g.forEach((q, i) => { const e = hav(q, p); if (e < d) { d = e; b = i; } }); return b; };
  let k = 1; while (k < S.route.steps.length - 1 && idxOf(S.route.steps[k].maneuver.location) <= bi) k++;
  return k;
}
/* A route planned on the phone (no signal) is only a stand-in: once the internet answers again, the online route with
   its real arrival time takes its place, quietly, and never just before a turn. */
let bettering = false;
setInterval(async () => {
  const r = S.route; if (bettering || !r?.src?.offline || !S.nav || S.mode !== 'car' || r.stop || !S.pos || !navigator.onLine || !window.gpsTraffic || (S.toStep && S.toStep.d < 600)) return;
  bettering = true;
  try {
    const me = { lng: S.pos.lng, lat: S.pos.lat }, h = S.pos.hdg, v = S.pos.spd || 0;
    if (v > 3 && h != null) { const a = h * Math.PI / 180; me.lng += Math.sin(a) * v * 3 / (Math.cos(me.lat * Math.PI / 180) * 111320); me.lat += Math.cos(a) * v * 3 / 110540; }
    window.gpsSetStart?.();
    const j = await gpsTraffic.plan(me, r.dest), n = j?.code === 'Ok' && j.routes?.[0];
    if (!n || n.offline || S.route !== r || !S.nav || (S.toStep && S.toStep.d < 400)) return;
    const at = [S.pos.lng, S.pos.lat]; if (distToLine(at, n.geometry.coordinates) > 60) return; // the car has gone another way meanwhile
    useRoute(n, null, r.dest); renderRoute(gpsL('From your location', 'Depuis votre position')); window.gpsTraffic.show(j.traffic ? j : null);
    S.backup = { list: j.routes.slice(1).filter(x => x?.geometry?.coordinates?.length > 1 && x.legs).map(x => ({ r: x, why: 'alt' })) };
    S.stepIdx = stepAhead(at); S.spoken = {}; S.offCount = 0; S.lastReroute = Date.now(); showStep();
  } catch {} finally { bettering = false; }
}, 20000);
setTimeout(function resumeTrip() {
  const tr = store.get('trip', null);
  if (!tr || !tr.dest || Date.now() - (tr.t || 0) > 45 * 60e3 || !['car', 'bike', 'foot'].includes(tr.mode)) { if (tr) forgetTrip(); return; }
  const lp = store.get('lastPos', null);
  if (Array.isArray(lp) && hav(lp, [tr.dest.lng, tr.dest.lat]) < 150) { forgetTrip(); return; } // already there
  if (S.mode !== tr.mode) { const b = document.querySelector(`[data-mode="${tr.mode}"]`); if (b) b.click(); else S.mode = tr.mode; }
  const name = tr.dest.name || tr.dest.label || '';
  toast(name ? gpsL('Resuming your trip to ', 'Reprise de votre trajet vers ') + name : gpsL('Resuming your trip', 'Reprise de votre trajet'), 4000);
  let tries = 0;
  const go = async () => {
    if (S.route || S.nav) return;
    if (!S.pos && tries++ < 20) return void setTimeout(go, 1000); // wait up to 20 s for a fresh GPS fix
    const kept = await keptRoute(tr);
    if (S.route || S.nav) return;
    if (kept) { useRoute(kept, null, tr.dest); renderRoute(gpsL('From your location', 'Depuis votre position')); await startNav(); S.stepIdx = stepAhead([S.pos.lng, S.pos.lat]); showStep(); return; }
    await routeTo(tr.dest, true, tr.stop || false);
    if (S.route && !S.nav) startNav();
  };
  go();
}, 1500);

function startLocation() {
  if (!('geolocation' in navigator)) { toast(gpsL('This browser has no location support', 'Ce navigateur ne donne pas la position')); return; }
  if (!window.isSecureContext) { toast(gpsL('Location needs https or localhost', 'La position demande une adresse https')); }
  if (S.watch != null) return;
  $('gpsDot').className = 'wait'; $('gpsTitle').textContent = gpsL('Finding you…', 'Recherche de votre position…'); $('gpsAcc').textContent = gpsL('searching', 'recherche');
  S.watch = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  startCompass();
}
function onPosErr(e) {
  const msg = e.code === 1 ? gpsL('Location permission denied. Allow it in your browser settings.', 'Accès à la position refusé. Autorisez-le dans les réglages.') : e.code === 3 ? gpsL('Still waiting for a GPS fix… go near a window or outside.', 'Toujours en attente du signal GPS… Approchez-vous d’une fenêtre ou sortez.') : gpsL('Position unavailable right now.', 'Position non disponible pour le moment.');
  toast(msg, 5000);
  if (e.code === 1) { store.set('locOk', false); navigator.geolocation.clearWatch(S.watch); S.watch = null; $('gpsDot').className = 'off'; $('gpsTitle').textContent = gpsL('Location blocked', 'Position bloquée'); }
}
/* A PC has no GPS chip: Windows guesses from nearby Wi-Fi, often 100 m or more off, and no code can sharpen that guess.
   So on a PC the person can put themselves on the exact spot once. The spot is kept with the Wi-Fi guess it was set
   from, and is used again whenever the guess lands around the same place. A real GPS fix, movement, or a guess
   somewhere else (a laptop taken along) always wins over it. */
const SPOT_ACC = 10, ROUGH = 50;
const isPC = !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) && !(/Mac/.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
let spots = store.get('pcSpots', []);
const spotDist = (s, c) => gDist(s.near, [c.longitude, c.latitude]);
function spotFor(c) {
  if (!isPC || !(c.accuracy > ROUGH) || (c.speed || 0) > 1.5) return null;
  const ok = spots.filter(s => spotDist(s, c) <= Math.min(2000, Math.max(250, s.acc, c.accuracy)));
  return ok.sort((a, b) => spotDist(a, c) - spotDist(b, c))[0] || null;
}
function saveSpot(lngLat) {
  const c = S.fix?.coords; if (!c) return;
  const old = spotFor(c); spots = spots.filter(s => s !== old);
  if (lngLat) spots.push({ lng: +lngLat.lng.toFixed(6), lat: +lngLat.lat.toFixed(6), near: [c.longitude, c.latitude], acc: c.accuracy });
  spots = spots.slice(-10); store.set('pcSpots', spots);
  onPos.saved = 0; onPos(S.fix);
  S.follow = true; $('btnLocate').classList.add('follow');
  map.flyTo({ center: [S.pos.lng, S.pos.lat], zoom: 17.5, pitch: 55, duration: 1200 });
}
let stopSpot = null;
function pickSpot() {
  if (stopSpot || !S.pos) return;
  const bar = document.createElement('div'); bar.id = 'spotBar'; bar.className = 'card';
  bar.innerHTML = `<span><b>${gpsL('Click exactly where you are', 'Cliquez exactement où vous êtes')}</b><br>${gpsL('Drag and zoom the map first, or search your address.', 'Déplacez et agrandissez d’abord la carte, ou cherchez votre adresse.')}</span><button type="button" class="ghost">${gpsL('Cancel', 'Annuler')}</button>`;
  document.body.append(bar);
  S.follow = false; $('btnLocate').classList.remove('follow');
  map.flyTo({ center: [S.pos.lng, S.pos.lat], zoom: 17.5, pitch: 0, bearing: 0, duration: 900 });
  const box = map.getCanvasContainer(); box.classList.add('spotting');
  let down = null;
  const onDown = e => { down = [e.clientX, e.clientY]; };
  // captured before the map sees it, so the click doesn't also open a shop, a road work or a route under it
  const onClick = e => {
    e.stopPropagation(); e.preventDefault();
    if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return; // that was a drag
    const b = map.getCanvas().getBoundingClientRect();
    const at = map.unproject([e.clientX - b.left, e.clientY - b.top]); stopSpot(); placeSpot(at);
  };
  const onKey = e => { if (e.key === 'Escape') stopSpot(); };
  stopSpot = () => { stopSpot = null; bar.remove(); if (!S.place) pin.remove(); box.classList.remove('spotting'); box.removeEventListener('mousedown', onDown, true); box.removeEventListener('click', onClick, true); removeEventListener('keydown', onKey); };
  box.addEventListener('mousedown', onDown, true); box.addEventListener('click', onClick, true); addEventListener('keydown', onKey);
  bar.querySelector('button').onclick = () => stopSpot();
}
function placeSpot(at) { saveSpot(at); toast(S.pos.pinned ? gpsL('Got it. This PC will remember this spot.', 'C’est noté. Ce PC se souviendra de cette position.') : gpsL('A better position just came in, so that one is used.', 'Une meilleure position vient d’arriver : c’est elle qui est utilisée.'), 4000); }
function showSpot() {
  const p = S.pos;
  $('spotRow').hidden = !(isPC && !onRoad() && (p.pinned || p.acc > ROUGH));
  $('btnSpot').textContent = p.pinned ? gpsL('Move my spot', 'Déplacer ma position') : gpsL('Set my exact spot', 'Placer ma position exacte'); $('btnSpotOff').hidden = !p.pinned;
}
$('btnSpot').addEventListener('click', pickSpot);
$('btnSpotOff').addEventListener('click', () => saveSpot(null));
function onPos(p) {
  const c = p.coords;
  if (S.gpsLost) gpsFound();
  const first = !S.pos, spot = spotFor(c), at = spot || { lng: c.longitude, lat: c.latitude };
  S.fix = p;
  S.raw = { lng: at.lng, lat: at.lat };
  trackCourse(c);
  S.pos = { lng: at.lng, lat: at.lat, acc: spot ? SPOT_ACC : c.accuracy, pinned: !!spot, alt: c.altitude, altAcc: c.altitudeAccuracy, spd: c.speed, hdg: c.heading, t: p.timestamp };
  S.fixAt = performance.now(); hereTick();
  if (c.heading != null && !Number.isNaN(c.heading) && (c.speed || 0) > 1) { S.heading = c.heading; S.movedOnce = true; }
  const seen = [S.pos.lng, S.pos.lat]; snapPos(); if (window.gpsDepot?.fix(seen)) S.freeLn = null; else if (onTrain()) onRails(seen);
  meMarker.setLngLat(gliding() ? GL.disp : [S.pos.lng, S.pos.lat]).addTo(map);
  updateHeadingMarker();
  if (!gliding()) drawAccuracy(); // on a drive the gliding car draws its own ring
  showStats();
  if (first) meEl.classList.remove('stale');
  // the last position is kept so a restart (app closed, phone off) opens right where you were: every 3 s while
  // driving or on a trip, every 30 s when standing still
  const every = S.nav || (c.speed || 0) > 2 ? 3000 : 30000;
  if (first || !onPos.saved || Date.now() - onPos.saved > every) { onPos.saved = Date.now(); saveLastPos(); store.set('locOk', true); }
  if (first && S.free) { introDone = true; S.follow = true; followCam(); } // free mode was asked for before the GPS answered
  else if (first) { introDone = true; S.follow = true; map.flyTo({ center: [at.lng, at.lat], zoom: Math.max(map.getZoom(), 16), pitch: 55, duration: 1800 }); }
  else if (S.follow) followCam();
  $('btnLocate').classList.toggle('follow', S.follow);
  if (S.nav) navTick(); else if (S.free) window.gpsFree?.tick();
}
/* No GPS (a tunnel, a parking garage, tall buildings): say so instead of showing old numbers as if they were live.
   Checked every second on the road. On a trip by car, the car keeps rolling along the route at its last speed for up to
   30 s, never into the next turn; then it waits. Its accuracy is shown as poor, and nothing guessed is learned or saved. */
const LOST = { tick: 0, from: 0, said: 0 };
setInterval(() => {
  const now = performance.now(), gap = now - LOST.tick; LOST.tick = now;
  if (gap > 3000 || document.hidden) LOST.from = now; // the phone was asleep or busy, not the GPS
  if (!S.pos || !onRoad()) { if (S.gpsLost) { gpsFound(); showStats(); } return; }
  const car = S.mode === 'car', quiet = (now - Math.max(S.fixAt || now, LOST.from)) / 1000;
  if (!S.gpsLost) {
    if (quiet < (car ? 5 : 10) || !((S.pos.spd || 0) > (S.mode === 'foot' ? 0.5 : 1.5))) return; // standing still: nothing to warn about
    S.gpsLost = { at: S.fixAt, spd: S.pos.spd, run: car && S.nav && S.route && !S.route.trip && S.snapped && S.snapPt && S.routeIdx != null && !S.wrong && !S.aside && !S.offCount };
    S.pos = { ...S.pos, est: true, acc: Math.max(40, S.pos.acc || 0) };
    document.body.classList.add('gpsLost');
    if (!bySched() && S.mode !== 'plane' && Date.now() - LOST.said > 60000) { LOST.said = Date.now(); say(gpsL('GPS signal lost', 'Signal GPS perdu'), false, { far: 300 }); }
  }
  const G = S.gpsLost, age = (now - G.at) / 1000;
  if (G.run && (age > 30 || !rollOn(G, age))) { G.run = false; S.pos = { ...S.pos, spd: 0 }; }
  $('gpsLost').hidden = false; $('gpsLostT').textContent = G.run || (onTrain() && age < TRAIN_ROLL) ? gpsL('GPS signal lost · position estimated', 'Signal GPS perdu · position estimée') : gpsL('GPS signal lost', 'Signal GPS perdu');
  $('gpsDot').className = 'wait'; $('gpsTitle').textContent = gpsL('GPS signal lost', 'Signal GPS perdu');
  $('gpsAcc').textContent = gpsL(`last signal ${Math.round(age)} s ago`, `dernier signal il y a ${Math.round(age)} s`); $('sSpd').textContent = '–';
  window.gpsHud?.drawSpeed();
}, 1000);
function gpsFound() { S.gpsLost = null; $('gpsLost').hidden = true; document.body.classList.remove('gpsLost'); }
// moves the car along the route to where its last speed would have brought it; false = stop guessing
function rollOn(G, age) {
  const r = S.route; if (!r || !S.nav || !S.snapPt || S.routeIdx == null) return false;
  const c = r.geometry.coordinates, turns = r.turnAt || (r.turnAt = turnsAt(r)), here = r.cum[S.routeIdx] + gDist(c[S.routeIdx], S.snapPt);
  G.start ??= here;
  let k = Math.max(1, S.stepIdx || 1); // the next real turn: a road that only changes its name is not one
  while (k < r.steps.length - 1 && /new name|notification/.test(r.steps[k].maneuver?.type)) k++;
  if (turns[k] == null) return false;
  const want = G.start + G.spd * age, end = turns[k] - 70, to = Math.min(want, end);
  if (to > here) {
    let i = S.routeIdx; while (i < c.length - 2 && r.cum[i + 1] <= to) i++;
    const f = Math.min(1, (to - r.cum[i]) / Math.max(0.01, r.cum[i + 1] - r.cum[i])), pt = [c[i][0] + (c[i + 1][0] - c[i][0]) * f, c[i][1] + (c[i + 1][1] - c[i][1]) * f];
    S.routeIdx = i; S.snapPt = pt; S.heading = gBrg(c[i], c[i + 1]); S.fixAt = performance.now();
    S.pos = { ...S.pos, lng: pt[0], lat: pt[1], hdg: S.heading, spd: G.spd, acc: Math.max(40, G.spd * age * 0.3) };
    navTick();
  }
  return want < end;
}
/* Map matching: keep the car on the road. While navigating it locks onto the route line (and the
   route is drawn from the car onward); when driving without a route it locks onto the nearest road. */
// hdg (optional): the way you travel. Where the route uses the same street both ways, the part going your way wins.
function nearestOn(coords, p, from = 0, to = coords.length - 1, hdg = null) {
  const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540;
  let best = { d: Infinity };
  for (let i = Math.max(0, from); i < Math.min(coords.length - 1, to); i++) {
    const ax = (coords[i][0] - p[0]) * k, ay = (coords[i][1] - p[1]) * ky, bx = (coords[i + 1][0] - p[0]) * k, by = (coords[i + 1][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    const brg = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360, cost = hdg != null && L && apart(brg, hdg) > 120 ? d + 40 : d;
    if (cost < (best.cost ?? Infinity)) best = { cost, d, i, t, pt: [coords[i][0] + t * (coords[i + 1][0] - coords[i][0]), coords[i][1] + t * (coords[i + 1][1] - coords[i][1])], brg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
  }
  return best;
}
/* Drive on the right like a real car: the car and the route sit in the right-hand lane, half a lane
   (1.8 m) right of the road's centre line, not across both directions. */
const LANE_OFF = 1.8;
/* Which lane: the route and the car sit in the centre of the right-hand lane of the real road under them, from the
   map's own road class and one-way flag (same road widths as the 3D roads): the right half of a two-way street,
   the middle of a one-lane one-way street, the right lane of a wide one-way carriageway. */
const LANE_W = { motorway: [14, 11.5], trunk: [14, 11.5], primary: [13, 7.5], secondary: [11, 7], tertiary: [9.5, 6.5], minor: [8, 5], service: [5, 3.5] };
function laneFor(cls, oneway, ramp) {
  const w = LANE_W[cls]; if (!w) return LANE_OFF;
  if (oneway && ramp) return 0; // one lane: its middle
  if (oneway) return w[1] >= 7 ? w[1] / 2 - 1.75 : 0;
  return w[0] >= 12 ? w[0] / 2 - 1.9 : w[0] / 4;
}
// the real lanes painted on the 3D roads (lanes.js), or null: then the usual width of that kind of road decides
const realLanes = (p, dx, dy, pr) => window.gpsRoads3d?.on && window.gpsLanes?.ready ? gpsLanes.at(p, dx, dy, pr.class, pr.oneway === 1 || pr.oneway === -1, pr.ramp === 1 && pr.oneway === 1) : null;
function keepRight(pt, brg, off) {
  if (S.mode !== 'car' || brg == null) return pt;
  if (off == null) off = LANE_OFF;
  const r = (brg + 90) * Math.PI / 180, k = Math.cos(pt[1] * Math.PI / 180) * 111320;
  return [pt[0] + Math.sin(r) * off / k, pt[1] + Math.cos(r) * off / 110540];
}
const laneOff = i => (S.mode === 'car' && S.route?.off) ? S.route.off[Math.max(0, Math.min(S.route.off.length - 1, i ?? 0))] : (S.mode === 'car' ? LANE_OFF : 0);
window.gpsLaneOff = laneOff;
function applyLane() { // the route geometry itself is moved into the lane now, so no screen offset
  for (const id of ['route-glow', 'route-casing', 'route-line', 'route-flash', 'route-flow']) if (map.getLayer(id) && map.getPaintProperty(id, 'line-offset')) map.setPaintProperty(id, 'line-offset', 0);
}
/* Smooth corners: the route comes as straight pieces between road points, so each bend is rounded into a curve
   (up to 7 m before and after a turn, less on short pieces), like a real car's path. */
// a drive across a continent (60,000 points): the first few hundred km are drawn as finely as any trip, the rest keeps only
// the points that matter (within 3 m), so the phone does not run out of memory. A new route while driving is fine again ahead.
function thinLine(c, tol = 3) {
  const out = [c[0]]; let a = 0;
  for (let i = 2; i < c.length; i++) {
    const A = c[a], B = c[i], k = Math.cos(A[1] * Math.PI / 180) * 111320, dx = (B[0] - A[0]) * k, dy = (B[1] - A[1]) * 110540, L = Math.hypot(dx, dy) || 1; let far = i - a > 60;
    for (let j = a + 1; j < i && !far; j++) { const x = (c[j][0] - A[0]) * k, y = (c[j][1] - A[1]) * 110540, t = (x * dx + y * dy) / L; far = Math.abs(x * dy - y * dx) / L > tol || t < 0 || t > L; }
    if (far) { out.push(c[i - 1]); a = i - 1; }
  }
  out.push(c[c.length - 1]); return out;
}
function smoothRoute(c) {
  if (c.length > 20000) return [...smoothRoute(c.slice(0, 5000)), ...thinLine(c.slice(4999)).slice(1)];
  if (c.length < 3) return c;
  const k = Math.cos(c[0][1] * Math.PI / 180) * 111320, ky = 110540, out = [c[0]];
  for (let i = 1; i < c.length - 1; i++) {
    const a = c[i - 1], p = c[i], b = c[i + 1];
    const ux = (p[0] - a[0]) * k, uy = (p[1] - a[1]) * ky, vx = (b[0] - p[0]) * k, vy = (b[1] - p[1]) * ky;
    const la = Math.hypot(ux, uy), lb = Math.hypot(vx, vy);
    if (la < 0.05 || lb < 0.05) { out.push(p); continue; }
    const turn = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (la * lb)))) * 180 / Math.PI;
    if (turn < 6 || turn > 150) { out.push(p); continue; } // nearly straight, or a U-turn: keep the point
    const r = Math.min(la / 2, lb / 2, turn > 45 ? 7 : 4), n = Math.max(2, Math.round(turn / 12));
    const A = [p[0] - ux / la * r / k, p[1] - uy / la * r / ky], B = [p[0] + vx / lb * r / k, p[1] + vy / lb * r / ky];
    for (let j = 0; j <= n; j++) { const t = j / n, q = 1 - t; out.push([q * q * A[0] + 2 * q * t * p[0] + t * t * B[0], q * q * A[1] + 2 * q * t * p[1] + t * t * B[1]]); }
  }
  out.push(c[c.length - 1]);
  // then two gentle passes (each corner cut by at most 3 m) take out the small kinks left between short pieces
  const chaikin = l => { const o = [l[0]];
    for (let i = 0; i + 1 < l.length; i++) { const a = l[i], b = l[i + 1], d = Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * ky), f = d > 0 ? Math.min(0.25, 3 / d) : 0.25;
      o.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], [b[0] - (b[0] - a[0]) * f, b[1] - (b[1] - a[1]) * f]); }
    o.push(l[l.length - 1]); return o; };
  return chaikin(chaikin(out));
}
/* Fill S.route.off (lane offset per route point) from the map tiles around the next ~1.5 km, then rebuild the
   lane-centred copy of the route that is drawn on screen. Runs after a route is set and every few seconds. */
/* Before a turn the line moves into a lane the card shows (same lane data), so both always agree: over the last
   110 m in town, 350 m on a highway. A lane that is already right for the turn is kept. */
function laneTurns(R, cum) {
  const c = R.geometry.coordinates, out = []; let from = 0; R.bends = [];
  R.steps.forEach((s, k) => {
    const L = s.intersections?.[0]?.lanes, p = s.maneuver?.location; if (!p) return;
    let bi = from, bd = 1e9; const near = k ? cum[from] + (R.steps[k - 1].distance || 0) * 1.3 + 200 : 2000;
    for (let i = from; i < c.length && cum[i] <= near; i++) { const d = gDist(c[i], p); if (d < bd) { bd = d; bi = i; } }
    if (bd > 40) return; from = bi;
    const mod = s.maneuver.modifier || '', street = k && /left|right/.test(mod) && !/slight/.test(mod) && !/roundabout|rotary|ramp|fork|merge|arrive/.test(s.maneuver.type), bend = street ? { i: bi, at: cum[bi], left: /left/.test(mod), k: null } : null;
    if (bend) R.bends.push(bend);
    if (k && L?.length > 1 && L.some(l => l.valid) && L.some(l => !l.valid)) {
      // the lane is held until the line has really turned (big junctions: up to 40 m past the point), so it never swings back before the turn
      let q = bi; while (q > 0 && cum[bi] - cum[q] < 12) q--; const way = gBrg(c[q], c[bi]); let e = bi; while (e < c.length - 2 && cum[e] - cum[bi] < 40 && Math.abs(((gBrg(c[e], c[e + 1]) - way + 540) % 360) - 180) < 45) e++;
      out.push({ at: cum[bi], end: cum[e] - cum[bi] < 40 ? cum[e] : cum[bi], room: (R.steps[k - 1].distance || 0) * 0.8, ok: L.map(l => !!l.valid), last: null, bend }); }
    // no lanes on the card: where the real lanes are known, a left turn is still made from the left lane
    else if (bend && !L?.length) out.push({ at: cum[bi], end: cum[bi], room: (R.steps[k - 1].distance || 0) * 0.8, ok: null, last: null, bend });
  });
  return out;
}
function turnLane(off, pr, turns, at, real) {
  const w2 = LANE_W[pr.class], one = pr.oneway === 1 || pr.oneway === -1; if (!w2 || (pr.ramp === 1 && !real)) return off;
  const t = turns.find(t => t.at >= at && (t.ok || real)); if (!t) return off;
  const reach = Math.min(t.room, /motorway|trunk/.test(pr.class) ? 350 : 110), back = t.at - at; if (back > reach) return off;
  // lanes as painted on our roads: a one-way carriageway from edge to edge, or the right half of a two-way road
  const painted = Math.max(1, Math.round((one ? w2[1] : w2[0]) / 3.5)), n = real ? real.n : one ? painted : Math.floor(painted / 2); if (n < 2) return off;
  const left = real ? real.left : one ? -w2[1] / 2 : 0, lw = real ? real.lw : (one ? w2[1] : w2[0] / 2) / n, cur = Math.max(0, Math.min(n - 1, Math.floor((off - left) / lw)));
  const good = new Set(); if (t.ok) t.ok.forEach((v, i) => { if (v) good.add(Math.floor((i + 0.5) / t.ok.length * n)); }); else good.add(t.bend.left ? 0 : n - 1);
  if (real && t.bend) t.bend.k = good.has(cur) ? cur : [...good].sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur))[0];
  if (good.has(cur)) return off;
  const go = [...good].sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur))[0], x = Math.min(1, (reach - back) / Math.min(50, reach / 2));
  t.last = left + (go + 0.5) * lw;
  return off + (t.last - off) * x * x * (3 - 2 * x);
}
/* Which drawn road does every point of the route lie on? The map tiles carry simplified roads, up to some 10 m beside the exact
   line the route comes with, and at merging ramps the line ran over the grass (Martin, 2027-01-01: A-40 at Rue Cambronne). The
   whole stretch is matched at once, so the line stays on one road and does not hop to another one that happens to run beside it.
   Answer per point: { pr: that road, e: metres it lies to the right of the route point, q: the place on it, all: the other roads here } */
const REACH = { motorway: 14, trunk: 14, primary: 9, secondary: 9 };
function roadUnder(c, i0, i1, segs, k, ky) {
  const G = 20, o = c[i0], grid = new Map(), M = p => [(p[0] - o[0]) * k, (p[1] - o[1]) * ky];
  for (const s of segs) { const a = M(s[0]), b = M(s[1]), n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10) || 1, g = [a, b, s[2]]; let last = '';
    for (let j = 0; j <= n; j++) { const key = Math.floor((a[0] + (b[0] - a[0]) * j / n) / G) + ':' + Math.floor((a[1] + (b[1] - a[1]) * j / n) / G); if (key !== last) { (grid.get(key) || grid.set(key, []).get(key)).push(g); last = key; } } }
  const P = []; let prev = null;
  for (let i = i0; i <= i1; i++) {
    const p = M(c[i]), a = M(c[Math.max(0, i - 1)]), b = M(c[Math.min(c.length - 1, i + 1)]), dx = b[0] - a[0], dy = b[1] - a[1], dl = Math.hypot(dx, dy) || 1, gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G), all = [], had = new Set();
    for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const g of grid.get(x + ':' + y) || []) {
      if (had.has(g)) continue; had.add(g); const pr = g[2], sx = g[1][0] - g[0][0], sy = g[1][1] - g[0][1], sl = Math.hypot(sx, sy); if (sl < 0.01) continue;
      const cos = (sx * dx + sy * dy) / (sl * dl); if (Math.abs(cos) < 0.8 || (pr.oneway === 1 && cos < 0) || (pr.oneway === -1 && cos > 0)) continue; // not along our way
      const t = Math.max(0, Math.min(1, ((p[0] - g[0][0]) * sx + (p[1] - g[0][1]) * sy) / (sl * sl))), f = [g[0][0] + sx * t, g[0][1] + sy * t], ex = f[0] - p[0], ey = f[1] - p[1], d = Math.hypot(ex, ey);
      if (d > (pr.ramp === 1 ? 14 : REACH[pr.class] || 6)) continue;
      const w = all.find(w => w.pr.class === pr.class && w.pr.ramp === pr.ramp && w.pr.oneway === pr.oneway && Math.hypot(w.f[0] - f[0], w.f[1] - f[1]) < 0.4), v = { pr, d, f, e: (ex * dy - ey * dx) / dl, q: [o[0] + f[0] / k, o[1] + f[1] / ky] };
      if (!w) all.push(v); else if (d < w.d) Object.assign(w, v); // tiles overlap: the same road twice
    }
    const ds = prev ? Math.hypot(p[0] - prev.p[0], p[1] - prev.p[1]) : 1, cur = { p, all: all.sort((u, v) => u.d - v.d).slice(0, 6) };
    // the cheapest way here: near the road, and from one point to the next on the same road (its place beside the route hardly changes)
    for (const w of cur.all) { const here = Math.min(4, Math.max(0.2, ds)) * w.d * w.d / 30; let best = prev?.all.length ? 1e9 : prev?.low || 0, from = null;
      for (const u of prev?.all || []) { const z = u.cost + 2 * Math.max(0, Math.hypot(w.f[0] - u.f[0] - p[0] + prev.p[0], w.f[1] - u.f[1] - p[1] + prev.p[1]) - 0.4 * ds) + (w.pr.ramp !== u.pr.ramp || w.pr.class !== u.pr.class ? 1 : 0); if (z < best) { best = z; from = u; } }
      w.cost = best + here; w.from = from; }
    cur.low = cur.all.length ? Math.min(...cur.all.map(w => w.cost)) : prev?.low || 0; P.push(cur); prev = cur;
  }
  const out = new Array(P.length).fill(null); let w = null;
  for (let j = P.length - 1; j >= 0; j--) { if (!w) { for (const u of P[j].all) if (!w || u.cost < w.cost) w = u; }
    if (w) { out[j] = { pr: w.pr, e: w.e, q: w.q, all: P[j].all }; w = w.from; } }
  return out;
}
function laneUpdate(force) {
  const R = S.route; if (!R || R.trip || S.mode !== 'car' || map.getZoom() < 14) return; // the roads of wider views are too rough
  const c = R.geometry.coordinates, n = c.length;
  if (!R.raw || R.raw.length !== n) { R.raw = new Array(n).fill(null); R.dev = new Float32Array(n); R.up = new Uint8Array(n); R.wide = new Float32Array(n).fill(99); R.off = new Float32Array(n).fill(LANE_OFF); }
  const cum = R.cum || (R.cum = c.reduce((a, p, i) => (a.push(i ? a[i - 1] + gDist(c[i - 1], p) : 0), a), []));
  const i0 = Math.max(0, (S.routeIdx ?? 0) - 10); let i1 = i0; while (i1 < n - 1 && cum[i1] - cum[i0] < 1500) i1++;
  let changed = laneWindow(R, i0, i1, force);
  // the map was moved ahead of the car to look at an exit: the line has to lie right there too
  const m = map.getCenter(), at = [m.lng, m.lat]; let bi = 0, bd = 1e9;
  for (let i = 0; i < n; i += 4) { const d = Math.abs(c[i][0] - at[0]) + Math.abs(c[i][1] - at[1]); if (d < bd) { bd = d; bi = i; } }
  if (cum[bi] - cum[i0] > 900 && gDist(c[bi], at) < 900) { let a = bi, b = bi; while (a > 0 && cum[bi] - cum[a] < 700) a--; while (b < n - 1 && cum[b] - cum[bi] < 900) b++;
    if (b > i1) changed = laneWindow(R, Math.max(a, i0), b, force) || changed; }
  if (!changed && !force) return;
  laneShow(R);
}
function laneShow(R) {
  laneGeom();
  // the gliding car redraws its own route, but only once it is on it: parked beside the road, the line stayed in its old lane
  if (!gliding() || !(S.snapped && S.snapPt)) setRouteData({ type: 'LineString', coordinates: S.nav && S.routeIdx != null ? routeFrom([S.pos.lng, S.pos.lat], S.routeIdx) : R.lane });
  window.dispatchEvent(new Event('gps-lane'));
}
function laneWindow(R, i0, i1, force) {
  const c = R.geometry.coordinates, n = c.length, cum = R.cum;
  // only the part that is new, with 300 m of road before it (a ramp there can end in the new part)
  if (!force) { let f = i0; while (f <= i1 && R.raw[f] != null) f++; if (f > i1) return false; const d = cum[f] - 300; while (f > i0 && cum[f] > d) f--; i0 = f; }
  const all = map.getStyle()?.sources; if (!all) return false; const vec = Object.keys(all).filter(s => all[s].type === 'vector'), src = vec.find(s => /openmaptiles|^ofm|omt/.test(s)) || vec[0];
  if (!src) return false;
  let fs; try { fs = window.gpsPerf?.feats?.(src, 'transportation') || map.querySourceFeatures(src, { sourceLayer: 'transportation' }); } catch { return false; }
  let mnx = 180, mny = 90, mxx = -180, mxy = -90;
  for (let i = i0; i <= i1; i++) { mnx = Math.min(mnx, c[i][0]); mxx = Math.max(mxx, c[i][0]); mny = Math.min(mny, c[i][1]); mxy = Math.max(mxy, c[i][1]); }
  const pad = 0.0004, k = Math.cos(c[i0][1] * Math.PI / 180) * 111320, ky = 110540, segs = [];
  for (const f of fs) {
    const pr = f.properties; if (!LANE_W[pr.class] && pr.class !== 'track') continue;
    if (f.tile && f.tile.z < 14) continue; // far away the map uses rougher roads
    if (f.box && (f.box[0] > mxx + pad || f.box[2] < mnx - pad || f.box[1] > mxy + pad || f.box[3] < mny - pad)) continue; // nowhere near the way ahead
    const g = f.geometry, Ls = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const l of Ls) for (let j = 0; j + 1 < l.length; j++) {
      const a = l[j], b = l[j + 1];
      if (Math.max(a[0], b[0]) < mnx - pad || Math.min(a[0], b[0]) > mxx + pad || Math.max(a[1], b[1]) < mny - pad || Math.min(a[1], b[1]) > mxy + pad) continue;
      segs.push([a, b, pr]);
    }
  }
  // places without any road (a car park) stay open: nothing to do again until other map tiles are here
  const key = i0 + ':' + i1 + ':' + segs.length; if (!segs.length || (!force && R.tried === key)) return false; R.tried = key;
  const turns = R.turns || (R.turns = laneTurns(R, cum)), road = roadUnder(c, i0, i1, segs, k, ky), photo = S.style === 'satellite'; // on the plain photo the exact line fits better
  let changed = false;
  for (let i = i0; i <= i1; i++) {
    const r = road[i - i0]; if (!r || r.pr.class === 'track' || (R.raw[i] != null && !force)) continue;
    const p = photo ? c[i] : r.q, a = c[Math.min(n - 1, i + 1)], o = c[Math.max(0, i - 1)], on = r.pr;
    const dx = (a[0] - o[0]) * k, dy = (a[1] - o[1]) * ky; let off = laneFor(on.class, on.oneway === 1 || on.oneway === -1, on.ramp === 1);
    const real = realLanes(p, dx, dy, on); if (real) off = gpsLanes.keep(real); const o0 = off; off = turnLane(off, on, turns, cum[i], real);
    // a left turn ends in the left lane (the second of two turning lanes in the second one), then moves over to the right
    const b = real && real.n > 1 && off === o0 && R.bends.find(b => b.left && cum[i] > b.at && cum[i] < b.at + 110);
    if (b) { const u = Math.max(0, Math.min(1, (cum[i] - b.at - 50) / 60)), x = real.left + (Math.min(b.k || 0, real.n - 1) + 0.5) * real.lw; off = x + (off - x) * u * u * (3 - 2 * u); }
    R.raw[i] = off; R.dev[i] = photo ? 0 : r.e; R.up[i] = on.brunnel === 'bridge' ? 1 : 0; changed = true;
  }
  // a ramp is drawn right to the middle of the road it joins or leaves. Where both lie on top of each other the line is already
  // (or still) in the right-hand lane of that road, as the cars are, and does not cross the lanes to its middle and back
  const wide = R.wide; // how far right of the middle the line may lie: on a ramp 1.2 m, or that lane
  for (let i = i0; i <= i1; i++) { const r = road[i - i0]; if (r && R.raw[i] != null) wide[i] = r.pr.ramp === 1 && r.pr.oneway === 1 ? Math.max(1.2, R.raw[i]) : 99; }
  for (let i = i0; i < i1; i++) { const x = road[i - i0], y = road[i - i0 + 1]; if (!x || !y || x.pr.ramp === y.pr.ramp || R.raw[i] == null || R.raw[i + 1] == null) continue;
    const join = x.pr.ramp === 1, main = (join ? y : x).pr; if (main.oneway !== 1 || !/^(motorway|trunk|primary|secondary)$/.test(main.class)) continue;
    for (let j = join ? i : i + 1, d = join ? -1 : 1; j >= i0 && j <= i1 && Math.abs(cum[j] - cum[i]) < 250; j += d) { const r = road[j - i0]; if (!r || r.pr.ramp !== 1 || r.pr.oneway !== 1) break;
      const m = r.all.find(w => w.pr.class === main.class && w.pr.ramp !== 1 && w.pr.oneway === 1); if (!m || m.e > r.e + 0.5) break;
      const a = c[Math.max(0, j - 1)], b = c[Math.min(n - 1, j + 1)], real = realLanes(m.q, (b[0] - a[0]) * k, (b[1] - a[1]) * ky, m.pr), v = m.e + (real ? real.left + (real.n - 0.5) * real.lw : laneFor(main.class, true, false)) - r.e; if (v <= 0) break;
      if (Math.abs(R.raw[j] - v) > 0.01) { R.raw[j] = v; changed = true; } wide[j] = Math.max(1.2, v); } }
  // hold the lane through the junction, whatever order the map tiles came in
  for (const t of turns) if (t.last != null) for (let i = i0; i <= i1; i++) if (cum[i] > t.at && cum[i] <= t.end && R.raw[i] !== t.last) { R.raw[i] = t.last; changed = true; }
  if (!changed && !force) return false;
  laneEase(R, i0, i1);
  return true;
}
function laneEase(R, i0, i1) {
  const c = R.geometry.coordinates, n = c.length, cum = R.cum;
  // ease from one lane offset to the next over about 20 m each way, so lane changes at junctions are gentle curves
  const e0 = Math.max(0, i0 - 30), e1 = Math.min(n - 1, i1 + 30), lane = new Float32Array(e1 - e0 + 1), far = Float32Array.from(lane, (_, j) => R.wide[e0 + j]);
  for (let i = e0; i <= e1; i++) {
    let s = 0, w = 0;
    for (let j = i; j >= 0 && cum[i] - cum[j] < 30; j--) if (R.raw[j] != null) { const v = 1 - (cum[i] - cum[j]) / 30; s += R.raw[j] * v; w += v; }
    for (let j = i + 1; j < n && cum[j] - cum[i] < 30; j++) if (R.raw[j] != null) { const v = 1 - (cum[j] - cum[i]) / 30; s += R.raw[j] * v; w += v; }
    let e = 0, x = 0; // the place of the road itself is followed more closely: over 8 m each way
    for (let j = i; j >= 0 && cum[i] - cum[j] < 8; j--) if (R.raw[j] != null) { const v = 1 - (cum[i] - cum[j]) / 8; e += R.dev[j] * v; x += v; }
    for (let j = i + 1; j < n && cum[j] - cum[i] < 8; j++) if (R.raw[j] != null) { const v = 1 - (cum[j] - cum[i]) / 8; e += R.dev[j] * v; x += v; }
    if (w) { lane[i - e0] = s / w; R.off[i] = x ? e / x : 0; } else { far[i - e0] = -1; continue; }
    // on a bridge the line keeps 1.6 m from the barrier of the deck as it is drawn, which can have a lane less than the road before it
    if (window.gpsDeckRoom) { const h = gBrg(c[Math.max(0, i - 1)], c[Math.min(n - 1, i + 1)]), q = keepRight(c[i], h, R.off[i]), m = gpsDeckRoom(q[0], q[1], h, !!R.up?.[i]); if (m != null) far[i - e0] = Math.min(far[i - e0], Math.max(0, m - 1.6)); }
  }
  // from a ramp to the lane beside it at a small angle (1 m sideways in 7 m), never over the grass between the two
  for (let j = 1; j < far.length; j++) if (far[j] >= 0 && far[j - 1] >= 0) far[j] = Math.min(far[j], far[j - 1] + 0.15 * (cum[e0 + j] - cum[e0 + j - 1]));
  for (let j = far.length - 2; j >= 0; j--) if (far[j] >= 0 && far[j + 1] >= 0) far[j] = Math.min(far[j], far[j + 1] + 0.15 * (cum[e0 + j + 1] - cum[e0 + j]));
  for (let j = 0; j < far.length; j++) if (far[j] >= 0) R.off[e0 + j] += Math.min(lane[j], far[j]);
}
/* Far ahead the route needs far fewer points: every point less than 1 m off the straight line is left out. The route is
   sent to the map several times a second, and on a long trip the full line was thousands of points each time. */
function thin(l) {
  if (l.length < 400) return null;
  const k = Math.cos(l[0][1] * Math.PI / 180) * 111320, ky = 110540, keep = [0]; let a = 0;
  for (let b = 2; b < l.length; b++) {
    const dx = (l[b][0] - l[a][0]) * k, dy = (l[b][1] - l[a][1]) * ky, L = Math.hypot(dx, dy); let off = b - a > 60;
    for (let i = a + 1; i < b && !off; i++) { const px = (l[i][0] - l[a][0]) * k, py = (l[i][1] - l[a][1]) * ky; off = L < 0.5 ? Math.hypot(px, py) > 1 : Math.abs(px * dy - py * dx) / L > 1; }
    if (off) { a = b - 1; keep.push(a); }
  }
  keep.push(l.length - 1); return keep;
}
function laneGeom() { // the route moved sideways into its lane, point by point along the local right-hand normal
  const R = S.route, c = R.geometry.coordinates, n = c.length;
  R.thin = null;
  if (S.mode !== 'car' || R.trip) { R.lane = c; return; }
  if (!R.off || R.off.length !== n) R.off = new Float32Array(n).fill(LANE_OFF);
  R.lane = c.map((p, i) => { const a = c[Math.max(0, i - 1)], b = c[Math.min(n - 1, i + 1)]; return keepRight(p, gBrg(a, b), R.off[i]); });
  R.arc = null; if (R.bends && R.raw && R.cum && window.gpsLanes?.ready && window.gpsRoads3d?.on) for (const b of R.bends) try { bendArc(R, b); } catch (e) { console.warn('turn', e); }
}
/* Through a junction the line is one clean curve from the lane you leave to the lane you enter (it used to follow the
   middle of the roads and swing out sideways). Only where the real lanes are known. A short road between two bends (a
   driveway, a split entrance) is looked at in smaller and smaller pieces: one curve never skips a piece of road, and a
   curve that leaves the road is not used (it cut across the grass between two entrances). */
function bendArc(R, b) { for (const s of [14, 8, 5]) if (bendTry(R, b, s)) return; soften(R, b); }
// no such curve fits: the line keeps to its lane, with the corner itself rounded a little
function soften(R, b) {
  const l = R.lane, cum = R.cum, n = l.length, out = [];
  let i0 = b.i, i1 = b.i; while (i0 > 1 && b.at - cum[i0] < 12) i0--; while (i1 < n - 2 && cum[i1] - b.at < 30) i1++;
  const at = (i, d) => { const x = Math.max(cum[0], Math.min(cum[n - 1], cum[i] + d)); let j = i; if (d < 0) while (j > 0 && cum[j] > x) j--; else while (j < n - 2 && cum[j + 1] < x) j++;
    const f = Math.min(1, (x - cum[j]) / ((cum[j + 1] - cum[j]) || 1)); return [l[j][0] + (l[j + 1][0] - l[j][0]) * f, l[j][1] + (l[j + 1][1] - l[j][1]) * f]; };
  for (let i = i0; i <= i1 && i < n - 1; i++) { if (R.arc && (R.arc[i] || R.arc[i - 1])) { out.push(l[i]); continue; }
    const w = Math.min(3, cum[i] - cum[i0], cum[i1] - cum[i]), P = [-w, -w / 2, 0, w / 2, w].map(d => at(i, d)); out.push([0, 1].map(q => P.reduce((s, p) => s + p[q], 0) / 5)); }
  out.forEach((p, j) => { l[i0 + j] = p; });
}
function bendTry(R, b, st) { // st: how many metres of straight road it takes to say that the bend is over
  const c = R.geometry.coordinates, cum = R.cum, n = c.length, k = Math.cos(c[b.i][1] * Math.PI / 180) * 111320, ky = 110540, o = c[b.i];
  const M = p => [(p[0] - o[0]) * k, (p[1] - o[1]) * ky], turn = (a, z) => Math.abs(((z - a + 540) % 360) - 180);
  const back = (i, d) => { let j = i; while (j > 0 && cum[i] - cum[j] < d) j--; return j; }, on = (i, d) => { let j = i; while (j < n - 1 && cum[j] - cum[i] < d) j++; return j; };
  const s0 = back(b.i, 14), way = gBrg(c[back(s0, 10)], c[s0]); if (s0 < 2) return;
  let a = s0; while (a < n - 2 && cum[a] < b.at + 45 && turn(way, gBrg(c[a], c[on(a, 3)])) < 12) a++; if (cum[a] >= b.at + 45) return; // the bend starts
  let z = a; while (z < n - 2 && cum[z] - cum[a] < 60 && !(turn(way, gBrg(c[z], c[on(z, 4)])) > 35 && turn(gBrg(c[z], c[on(z, st < 8 ? 2 : 4)]), gBrg(c[on(z, st < 8 ? 2 : 4)], c[on(z, st)])) < 8)) z++; if (cum[z] - cum[a] >= 60) return; // and ends
  const out = gBrg(c[z], c[on(z, Math.min(10, st))]), T = turn(way, out); if (T < 35 || T > 150) return;
  const offAt = (i, st) => { for (let j = i, q = 0; j > 0 && j < n && q < 12; j += st, q++) if (R.raw[j] != null) return R.raw[j] + R.dev[j]; return null; };
  const oa = offAt(back(a, 3), -1), oz = offAt(on(z, 3), 1); if (oa == null || oz == null) return;
  const dir = h => [Math.sin(h * Math.PI / 180), Math.cos(h * Math.PI / 180)], u = dir(way), v = dir(out), A = M(keepRight(c[back(a, 1)], way, oa)), B = M(keepRight(c[on(z, 1)], out, oz));
  const den = u[0] * v[1] - u[1] * v[0], t = ((B[0] - A[0]) * v[1] - (B[1] - A[1]) * v[0]) / den, X = [A[0] + u[0] * t, A[1] + u[1] * t]; if (Math.hypot(X[0], X[1]) > 45) return; // where the two lanes cross
  const r = b.left ? 10 : 6, dot = (p, w) => (p[0] - X[0]) * w[0] + (p[1] - X[1]) * w[1];
  let i0 = back(a, 13), i1 = on(z, Math.min(13, st)); while (i0 > 0 && b.at - cum[i0] < 60 && dot(M(R.lane[i0]), u) > -r - 1) i0--; while (i1 < n - 1 && cum[i1] - b.at < 90 && dot(M(R.lane[i1]), v) < r + 1) i1++;
  if (dot(M(R.lane[i0]), u) > -r || dot(M(R.lane[i1]), v) < r || (R.arc && R.arc[i0])) return;
  const Q = [M(R.lane[i0])]; for (let j = 0; j <= 14; j++) { const f = j / 14, g = 1 - f; Q.push([0, 1].map(d => g * g * (X[d] - u[d] * r) + 2 * f * g * X[d] + f * f * (X[d] + v[d] * r))); } Q.push(M(R.lane[i1]));
  // the curve stays on the road: never farther from the planned way than the lane itself plus the corner a car cuts, and
  // before and after the corner it keeps to its own lane (it does not run straight on through the next bend)
  const P = []; for (let i = Math.max(0, i0 - 3); i <= Math.min(n - 1, i1 + 3); i++) P.push(M(c[i]));
  const lo = Math.min(oa, oz) - 1.4, hi = Math.max(oa, oz) + 1.4, max = Math.max(Math.abs(oa), Math.abs(oz)) + 2.5;
  for (let j = 1; j < Q.length; j++) for (let f = 0, leg = j === 1 || j === Q.length - 1; f < 1; f += leg ? .1 : .5) {
    const x = beside([Q[j - 1][0] + (Q[j][0] - Q[j - 1][0]) * f, Q[j - 1][1] + (Q[j][1] - Q[j - 1][1]) * f], P);
    if (Math.abs(x) > max || (leg && (x < lo || x > hi))) return;
  }
  const L = [0]; for (let j = 1; j < Q.length; j++) L.push(L[j - 1] + Math.hypot(Q[j][0] - Q[j - 1][0], Q[j][1] - Q[j - 1][1]));
  R.arc = R.arc || new Uint8Array(n);
  for (let i = i0, j = 0; i <= i1; i++) { const d = (cum[i] - cum[i0]) / (cum[i1] - cum[i0]) * L[L.length - 1]; while (j < Q.length - 2 && L[j + 1] < d) j++; const f = (d - L[j]) / ((L[j + 1] - L[j]) || 1);
    R.lane[i] = [o[0] + (Q[j][0] + (Q[j + 1][0] - Q[j][0]) * f) / k, o[1] + (Q[j][1] + (Q[j + 1][1] - Q[j][1]) * f) / ky]; if (i < i1) R.arc[i] = 1; }
  return true;
}
// how many metres p is to the right of the line l (left: below zero), both already in metres
function beside(p, l) {
  let m = Infinity, side = 1;
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], x = l[i][0] - a[0], y = l[i][1] - a[1], q = x * x + y * y, px = p[0] - a[0], py = p[1] - a[1], t = q ? Math.max(0, Math.min(1, (px * x + py * y) / q)) : 0, d = Math.hypot(x * t - px, y * t - py);
    if (d < m) { m = d; side = px * y - py * x < 0 ? -1 : 1; }
  }
  return m * side;
}
// where the car drives when it is at `on` between route points i and i+1: on that curve, else in its lane beside the route
function inLane(on, brg, i) {
  const R = S.route, c = R?.geometry.coordinates;
  if (S.mode !== 'car' || !R.arc || !R.arc[i] || S.wrong || R.lane?.length !== c.length) return keepRight(on, brg, laneOff(i));
  const d = gDist(c[i], c[i + 1]), f = d ? Math.min(1, gDist(c[i], on) / d) : 0, a = R.lane[i], b = R.lane[i + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
// the route drawn from point pt (already in the lane) onward from route index i
function routeFrom(pt, i) { const R = S.route; if (!R.lane || R.lane.length !== R.geometry.coordinates.length) laneGeom();
  const l = R.lane, n = l.length, ix = [i]; if (R.thin === null || R.thin === undefined) R.thin = thin(l) || false;
  if (!R.thin) { const all = [pt, ...l.slice(i + 1)]; for (let q = i + 1; q < n; q++) ix.push(q); all.ix = ix; return all; }
  let j = i + 1, d = 0; while (j < n - 1 && d < 2500) { d += gDist(l[j], l[j + 1]); j++; } // every point for the next 2.5 km
  const out = [pt]; for (let q = i + 1; q < j; q++) { out.push(l[q]); ix.push(q); }
  let lo = 0, hi = R.thin.length; while (lo < hi) { const m = (lo + hi) >> 1; if (R.thin[m] < j) lo = m + 1; else hi = m; }
  if (j < n) { out.push(l[j]); ix.push(j); }
  for (; lo < R.thin.length; lo++) if (R.thin[lo] > j) { out.push(l[R.thin[lo]]); ix.push(R.thin[lo]); }
  out.ix = ix; return out; }
setInterval(() => { if (S.route && S.mode === 'car') laneUpdate(); }, 2500);
// other bridges are drawn now: the line near the middle of the map is fitted to them
addEventListener('gps-decks', () => { const R = S.route; if (!R || !R.raw || R.trip || S.mode !== 'car' || R.raw.length !== R.geometry.coordinates.length) return;
  const c = R.geometry.coordinates, m = map.getCenter(), at = [m.lng, m.lat], near = i => Math.abs(c[i][1] - at[1]) < 0.0065 && Math.abs(c[i][0] - at[0]) < 0.0095; let a = -1, b = -1, moved = false;
  const run = () => { const was = R.off.slice(Math.max(0, a - 30), b + 31); laneEase(R, a, b); for (let j = 0; j < was.length && !moved; j++) moved = Math.abs(was[j] - R.off[Math.max(0, a - 30) + j]) > 0.05; a = -1; };
  for (let i = 0; i < c.length; i++) if (R.raw[i] != null && near(i)) { if (a < 0) a = i; b = i; } else if (a >= 0) run();
  if (a >= 0) run(); if (moved) laneShow(R); });
for (const ev of ['gps-lanes', 'gps-roads3d']) addEventListener(ev, () => { const R = S.route; if (R && R.raw && S.mode === 'car') { R.raw.fill(null); R.tried = null; (R.turns || []).forEach(t => { t.last = null; }); laneUpdate(true); } });
/* The way the car really travels, from the GPS itself and never from the route. It is kept while standing still
   (up to 30 min) and does not flip when backing up: turning right round needs 2 fixes at more than 3 m/s, or 25 m. */
const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const COURSE = { h: null, t: 0, n: 0, m: 0, at: 0 };
function trackCourse(c) {
  const v = c.speed || 0, h = c.heading, now = Date.now(), dt = Math.min(2, (now - COURSE.at) / 1000); COURSE.at = now;
  if (h == null || Number.isNaN(h) || v < 1.5) return;
  if (COURSE.h != null && now - COURSE.t < 18e5 && apart(h, COURSE.h) <= 100) COURSE.n = COURSE.m = 0;
  else { COURSE.n++; COURSE.m += v * dt; if (COURSE.n < 2 || COURSE.m < (v > 3 ? 6 : 25)) return; COURSE.n = COURSE.m = 0; }
  COURSE.h = h; COURSE.t = now;
}
const course = () => ((S.mode === 'car' || S.mode === 'bike') && COURSE.h != null && Date.now() - COURSE.t < 18e5 ? COURSE.h : null);
// a new route starts the way you drive, also when you just stopped (then only on a road within 30 m of you)
function startBrg() {
  const h = S.pos?.hdg, moving = S.mode !== 'plane' && !bySched() && !!S.pos && (S.pos.spd || 0) > 3 && h != null && !isNaN(h);
  window.gpsStartBrg = moving ? h : course(); window.gpsStartNear = !moving && window.gpsStartBrg != null;
  return moving;
}
window.gpsSetStart = startBrg;
// on board: the train stands on its own track, not beside it (train.js finds the track from the GPS and follows it)
const TRAIN_ROLL = 25; // seconds it rolls on by itself without a signal: tunnels, stations with a roof
function onRails(at) { const m = window.gpsTrain.match(at); S.freeLn = m; if (!m) return; S.pos.lng = m.pt[0]; S.pos.lat = m.pt[1]; S.heading = m.brg; if (S.free) S.snapped = true; }
function snapPos() {
  S.snapped = false;
  const me = [S.pos.lng, S.pos.lat], tol = Math.max(35, Math.min(80, (S.pos.acc || 10) * 1.6));
  if (S.nav && S.route) {
    const c = S.route.geometry.coordinates, cs = course();
    // search near the last match first so loops and overpasses don't make the car jump
    let m = S.routeIdx != null ? nearestOn(c, me, S.routeIdx - 5, S.routeIdx + 60, cs) : { d: Infinity };
    if (m.d > tol) m = nearestOn(c, me, 0, c.length - 1, cs);
    if (m.d <= tol) {
      S.routeIdx = m.i; S.snapped = true; S.snapPt = m.pt;
      // driving against the route: the car faces the way it really goes, on its own side of the road, until the
      // new route comes (navTick). It used to be turned to face the route, so it rolled backwards on the screen.
      const opp = cs != null && apart(m.brg, cs) > 120; S.wrongN = opp ? (S.wrongN || 0) + 1 : 0;
      S.wrong = opp && (S.wrongN > 1 || (S.pos.spd || 0) < 1.5);
      // driving straight past a turn: the car keeps to its real way instead of turning into the street it did not take
      S.asideN = !opp && cs != null && (S.pos.spd || 0) > 3 && apart(m.brg, cs) > 40 ? (S.asideN || 0) + 1 : 0;
      S.aside = S.asideN > 1; if (S.aside) { S.heading = cs; return; }
      const b = S.wrong ? (m.brg + 180) % 360 : m.brg;
      if ((S.pos.spd || 0) > 0.5 || S.heading == null || m.d < 15) S.heading = b;
      const lp = inLane(m.pt, b, m.i); S.pos.lng = lp[0]; S.pos.lat = lp[1];
      if (!gliding()) setRouteData({ type: 'LineString', coordinates: routeFrom(lp, m.i) }); // the gliding car trims the route itself
    }
    else S.wrong = S.aside = false;
    return;
  }
  S.freeLn = null;
  // standing still in free mode: the GPS wanders a little; the car or walker does not, so nothing is redrawn
  if (S.free && (S.pos.spd || 0) < 0.4 && S.freeAt && gDist(S.freeAt, me) < (S.mode === 'car' ? 8 : 4)) { S.pos.lng = S.freeAt[0]; S.pos.lat = S.freeAt[1]; me[0] = S.freeAt[0]; me[1] = S.freeAt[1]; }
  else S.freeAt = S.free ? me.slice() : null;
  if (S.free && S.mode === 'car') { // free drive: the road under the car is looked up by freedrive.js, and held at a red light
    const m = window.gpsFree?.match(me); if (!m) return;
    m.off = laneFor(m.pr.class, m.pr.oneway === 1 || m.pr.oneway === -1, m.pr.ramp === 1);
    const real = realLanes(m.pt, Math.sin(m.brg * Math.PI / 180), Math.cos(m.brg * Math.PI / 180), m.pr); if (real) m.off = gpsLanes.keep(real);
    S.freeLn = m; if ((S.pos.spd || 0) > 0.5 || m.held) S.heading = m.brg;
    const lp = keepRight(m.pt, m.brg, m.off); S.pos.lng = lp[0]; S.pos.lat = lp[1]; S.snapped = true; return;
  }
  if (S.mode !== 'car' || (S.pos.spd || 0) < 3) return;
  const pt = map.project(me), r = 40;
  const fs = map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]]).filter(f => f.sourceLayer === 'transportation' && /LineString/.test(f.geometry.type) && !/path|track|rail|ferry|pier|bridleway|cycleway|footway/.test(f.properties.class || ''));
  let best = { d: Infinity };
  for (const f of fs) for (const line of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) {
    const m = nearestOn(line, me); m.off = laneFor(f.properties.class, f.properties.oneway === 1 || f.properties.oneway === -1, f.properties.ramp === 1); m.pr = f.properties;
    const turn = S.heading == null ? 0 : Math.abs(((m.brg - S.heading) % 180 + 270) % 180 - 90); // 0 = same line of travel
    if (turn < 40 && m.d < best.d) best = m;
  }
  if (best.d <= Math.min(25, tol)) {
    const b = Math.abs(((best.brg - S.heading + 540) % 360) - 180) > 90 ? best.brg + 180 : best.brg; // the way we are driving
    const real = realLanes(best.pt, Math.sin(b * Math.PI / 180), Math.cos(b * Math.PI / 180), best.pr); if (real) best.off = gpsLanes.keep(real);
    const lp = keepRight(best.pt, b, best.off); S.pos.lng = lp[0]; S.pos.lat = lp[1]; S.snapped = true;
  }
}
/* Phone turned sideways: the cards sit in a column on the left (style.css, same rule), so the camera, the car and
   the route use the free part of the screen beside it. Upright phones, tablets and PCs are not concerned. */
const SIDE = matchMedia('(orientation:landscape) and (max-height:500px) and (min-width:560px)');
const sideCol = () => Math.round(Math.max(250, Math.min(320, innerWidth * 0.36))) + 8; // --lw + its margin
window.gpsSide = () => (SIDE.matches ? sideCol() : 0);
const drivePad = () => (SIDE.matches ? { top: Math.round(innerHeight * 0.52), bottom: 0, left: sideCol(), right: 50 }
  : { top: Math.round(innerHeight * (innerWidth >= 760 ? 0.36 : 0.32)), bottom: 0, left: 0, right: 0 });
/* Sideways, the road must look as wide as upright. On a short screen the normal lens sits very close to the ground, so
   the road shrinks to a thread and shops fill the picture. So the sideways lens is the one of the upright phone (same
   distance from the car, narrower angle): the picture is the upright one, cut to the short screen, with the same zoom,
   tilted 3° more to see further ahead. */
const LENS = map.getVerticalFieldOfView();
const sideTilt = () => (SIDE.matches ? 3 : 0);
const sideZoom = () => (SIDE.matches && S.northUp ? 0.5 : 0); // north up: a flatter view, so a little wider to see ahead
function sideLens() {
  const want = SIDE.matches && onRoad() && S.mode !== 'plane' ? 2 * Math.atan(innerHeight / 2 / (innerWidth * 1.2)) * 180 / Math.PI : LENS;
  if (Math.abs(map.getVerticalFieldOfView() - want) > 0.05) { GL.sent = null; map.setVerticalFieldOfView(want); }
}
const routePad = () => (SIDE.matches ? { top: 46, bottom: 26, left: sideCol() + 36, right: 128 }
  : innerWidth >= 760 ? { top: 80, bottom: 60, left: 430, right: 80 } : { top: 90, bottom: innerHeight * 0.5, left: 40, right: 40 });
function fitRoute(o) {
  const c = S.route?.geometry?.coordinates; if (!c?.length) return;
  map.fitBounds(c.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(c[0], c[0])), { padding: routePad(), pitch: 30, duration: 1400, ...o });
}
/* The moment the screen changes size, the driving camera gets the spacing of the new size, before anything is drawn.
   With the upright spacing kept on a sideways screen the low camera looked past the horizon and asked for about 2,300
   tiles per layer instead of 17: the map froze when the phone was turned during a trip. */
addEventListener('resize', () => { GL.sent = null; if (onRoad()) try { fitMap(); map.setPadding(drivePad()); sideLens(); } catch {} });
/* The same happens the other way (sideways back to upright): the spacing of the tall screen on a map that is still
   short froze the app for 15 s. So the map always takes its new size first, with no spacing, and the spacing after. */
function fitMap() {
  const c = map.getContainer(), t = map.transform; if (!c.clientWidth || !c.clientHeight || (Math.abs(c.clientWidth - t.width) < 2 && Math.abs(c.clientHeight - t.height) < 2)) return;
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); map.resize();
}
// turning the phone: the car or the planned route comes back into the part of the screen that is free now
SIDE.addEventListener('change', () => setTimeout(() => {
  map.resize();
  if (onRoad()) { if (S.follow) followCam(); }
  else if (S.route && !$('routeCard').hidden) fitRoute({ duration: 500, maxZoom: 17 });
}, 250));
$('gpsHead').addEventListener('click', () => { if (SIDE.matches) document.body.classList.toggle('posOpen'); });
function followCam() {
  if (!S.pos || LOOK.held || S.show) return;
  if (onRoad() && smooth() && (S.free || S.heading != null)) {
    GL.zoom = depot() ? (S.mode === 'plane' ? 17.4 : 17.9) : (onTrain() ? Math.max(16.6, Math.min(18.5, 18.5 - (S.pos.spd || 0) / 22)) : Math.max(17, Math.min(18.8, 18.8 - (S.pos.spd || 0) / 16))) - sideZoom();
    return;
  }
  const opts = { center: [S.pos.lng, S.pos.lat], duration: 900, essential: true };
  if (S.free) { // walking free: standing still draws nothing new, so the phone rests
    const q = followCam.q, b = S.heading ?? map.getBearing(), room = innerWidth + 'x' + innerHeight;
    if (q && !map.isMoving() && gDist(q.at, opts.center) < 0.7 && apart(b, q.b) < 4 && q.room === room) return;
    followCam.q = { at: opts.center, b, room };
  }
  if (onRoad() && (S.free || S.heading != null)) {
    // driving camera: low and close behind the car, the car in the lower third, the road ahead filling the screen.
    // The centre is pinned to the ground height under the car, so hills and terrain don't push the car off screen.
    opts.bearing = S.heading ?? map.getBearing(); opts.pitch = 60; opts.zoom = Math.max(17, Math.min(18.8, 18.8 - (S.pos.spd || 0) / 16)); opts.easing = t => t;
    // walking: close over the shoulder; bike: a bit higher; bus/train: see the next stops; plane: see the land below
    const M = { foot: [18.6, 55], bike: [18, 58], transit: [16.4, 50], train: [16.4, 50], plane: [window.gpsShow?.zoom() ?? 8.5, 45] }[S.mode];
    if (M) { opts.zoom = M[0]; opts.pitch = M[1]; if (bySched()) opts.zoom = Math.max(15, 17.2 - (S.pos.spd || 0) / 12); }
    if (S.mode === 'plane' && (S.pos.spd || 0) < 45) { opts.zoom = Math.max(16, Math.min(18, 18 - (S.pos.spd || 0) / 16)); opts.pitch = 58; } // driving to the airport
    if (S.mode !== 'plane') opts.pitch += sideTilt();
    opts.padding = drivePad();
    // (easeTo ignores elevation in MapLibre 5, so set it first with a jump, then glide)
    try { const el = map.getTerrain() ? map.queryTerrainElevation([S.pos.lng, S.pos.lat]) : 0; if (Number.isFinite(el) && Math.abs(el - map.getCenterElevation()) > 0.5) map.jumpTo({ elevation: el }); } catch {}
  }
  map.easeTo(opts);
}
/* Smooth driving: GPS gives about one fix a second, so between fixes the car keeps rolling along the route at its
   measured speed (dead reckoning, 1.5 s ahead, 6 s when a fix is late) and the car, its marker and the camera are moved every
   frame, easing out small corrections from each new fix, like the car glides in Google Maps or Waze. */
const GL = window.GL = { disp: null, hdg: 0, zoom: 18, z: null, last: 0 };
function gliding() { return !!(onRoad() && smooth() && S.pos && GL && GL.disp); }
function gDist(a, b) { const k = Math.cos(a[1] * Math.PI / 180) * 111320; return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 110540); }
function gBrg(a, b) { const k = Math.cos(a[1] * Math.PI / 180); return (Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180 / Math.PI + 360) % 360; }
function predicted(now) {
  const v = S.pos.spd || 0, late = Math.max(0, (now - (S.fixAt || now)) / 1000);
  // a fix that is late: keep rolling up to 6 s, but never near a turn (after that the signal counts as lost, see LOST)
  const dt = Math.min(late > 1.5 && S.nav && S.snapped && S.route && !S.offCount && S.stepIdx < S.route.steps.length && gpsToTurn(S.route, S.stepIdx) > v * 6 + 70 ? 6 : 1.5, late);
  const wait = depot(); if (wait) return { pt: wait.pt, brg: wait.brg, on: null, park: true, wait: wait.wait };
  if (onTrain()) return window.gpsFree?.ahead(v, Math.min(TRAIN_ROLL, late), pt => pt) || { pt: [S.pos.lng, S.pos.lat], brg: S.heading, on: null };
  if (S.free && !S.nav) return window.gpsFree?.ahead(v, dt, (pt, brg, off) => keepRight(pt, brg, off)) || { pt: [S.pos.lng, S.pos.lat], brg: S.heading, on: null };
  if (!S.snapped || !S.snapPt || !S.route || v < 0.7) return { pt: [S.pos.lng, S.pos.lat], brg: S.heading, on: S.snapped && S.snapPt ? S.snapPt : null, i: S.routeIdx };
  if (S.wrong || S.aside) { // against or past the route: roll on the way the car faces, not along the route
    const a = S.heading * Math.PI / 180, k = Math.cos(S.pos.lat * Math.PI / 180) * 111320;
    return { pt: [S.pos.lng + Math.sin(a) * v * dt / k, S.pos.lat + Math.cos(a) * v * dt / 110540], brg: S.heading, on: null, i: S.routeIdx };
  }
  const c = S.route.geometry.coordinates; let i = S.routeIdx, p = S.snapPt, left = v * dt, brg = S.heading;
  while (i < c.length - 1 && left > 0) {
    const q = c[i + 1], d = gDist(p, q); if (d > 0.3) brg = gBrg(p, q);
    if (d >= left) { const f = left / d; p = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; break; }
    left -= d; p = q; i++;
  }
  // look ahead along the route (about 1 s of driving, 6 to 25 m): the car and camera turn into a bend as it comes,
  // instead of after it, so the road ahead stays straight up the screen
  let la = Math.max(6, Math.min(25, v + 5)), j = i, q = p, look = brg;
  while (j < c.length - 1 && la > 0) { const d = gDist(q, c[j + 1]); if (d >= la) { const f = la / d; q = [q[0] + (c[j + 1][0] - q[0]) * f, q[1] + (c[j + 1][1] - q[1]) * f]; break; } la -= d; q = c[j + 1]; j++; }
  if (gDist(p, q) > 3) look = gBrg(p, q);
  return { pt: inLane(p, brg, i), brg, look, on: p, i };
}
// the way the route goes from here: along it when on it, toward it when still off it (a parking lot, a driveway)
function routeBrg(now) {
  if (GL.rb && now - GL.rbAt < 1000) return GL.rb;
  let b = S.heading;
  if (S.nav && S.route) { const c = S.route.geometry.coordinates, me = [S.pos.lng, S.pos.lat];
    const m = S.snapped && S.routeIdx != null ? { i: S.routeIdx, pt: S.snapPt || me, d: 0 } : nearestOn(c, me);
    if (m.d > 25) b = gBrg(me, m.pt);
    else { let j = m.i + 1; while (j < c.length - 1 && gDist(m.pt, c[j]) < 15) j++; b = gBrg(m.pt, c[Math.min(j, c.length - 1)]); } }
  const cs = course(); if (cs != null && b != null && apart(b, cs) > 120) b = (b + 180) % 360; // the route starts behind the car
  GL.rb = b; GL.rbAt = now; return b;
}
function glide(now) {
  sideLens();
  if (!(onRoad() && smooth() && S.pos)) { GL.disp = null; GL.z = null; GL.p = null; GL.hdgOk = false; GL.rb = null; GL.sent = null; GL.ring = null; meEl.style.visibility = ''; car3d?.setSignal?.(''); setTimeout(() => requestAnimationFrame(glide), 150); return; }
  requestAnimationFrame(glide); if (S.show) return;
  // slower devices: a steady 30 (or 20) pictures a second leaves room for taps, GPS and the voice
  const gap = window.gpsPerf?.gap || 0; if (gap && now - GL.last < gap - 6) return;
  const dt = GL.last ? Math.min(0.1, (now - GL.last) / 1000) : 0.016; GL.last = now; window.gpsPerf?.camera?.();
  const pr = predicted(now);
  if (!GL.disp || gDist(GL.disp, pr.pt) > 80) { GL.disp = pr.pt.slice(); GL.hdg = pr.brg ?? routeBrg(now) ?? 0; }
  const a = 1 - Math.exp(-dt / 0.2);
  GL.disp[0] += (pr.pt[0] - GL.disp[0]) * a; GL.disp[1] += (pr.pt[1] - GL.disp[1]) * a;
  // Steady heading: GPS heading jitters at low speed, so the car and camera only turn when really moving, smoothly
  // and never faster than 75°/s. Standing still (or before the first move) they face along the route instead.
  const v = S.pos.spd || 0;
  let want = null;
  if (pr.park) want = pr.brg;
  else if (v >= 1.5 && pr.brg != null) { want = pr.look ?? pr.brg; GL.hdgOk = true;
    // never turned more than 45° away from the way the GPS says you move: driving past a turn must not swing the car into it
    const cs = v > 3 && !S.pos.est ? course() : null, e = cs == null ? 0 : ((want - cs + 540) % 360) - 180; if (Math.abs(e) > 45) want = (cs + Math.sign(e) * 45 + 360) % 360; }
  else if (!GL.hdgOk) want = routeBrg(now); // not moved yet: face the way the route goes
  if (want != null) { const d = ((want - GL.hdg + 540) % 360) - 180, step = d * (1 - Math.exp(-dt / 0.35)), lim = 90 * dt;
    GL.hdg = (GL.hdg + Math.max(-lim, Math.min(lim, step)) + 360) % 360; }
  meMarker.setLngLat(GL.disp); meMarker.setRotation(GL.hdg);
  if (car3d && now - (GL.sigAt || 0) > 200) { GL.sigAt = now; car3d.setSignal?.(carSignal(pr.on && { pt: pr.on, i: pr.i })); }
  // under a bridge: the car is drawn see-through, so it reads as passing beneath the deck (the marker is drawn over the map)
  if (window.gpsDeckAt && now - (GL.deckAt || 0) > 200) { GL.deckAt = now;
    const top = window.gpsDeckAt(GL.disp[0], GL.disp[1], null), rail = onTrain(), under = top > 2 && (rail ? window.gpsTrain.height(GL.disp) < top - 2 : !window.gpsCarDeck(GL.disp[0], GL.disp[1], GL.hdg).h);
    if (under !== GL.under) { GL.under = under; window.gpsRoads3d && window.gpsRoads3d.seeThrough && window.gpsRoads3d.seeThrough(under, rail); } }
  // 4 times a second the route is trimmed to start under the gliding car, and the accuracy ring follows it
  if (now - (GL.trim || 0) > (lite() ? 400 : 250)) {
    GL.trim = now;
    const ln = S.route?.lane, still = v < 0.3 && ln && GL.trimmed === ln && gDist(GL.trimPt, pr.pt) < 0.3; if (!still) { GL.trimmed = ln; GL.trimPt = pr.pt.slice(); } // waiting at a light: nothing to redraw, unless the lanes were worked out just now
    if (pr.on && S.route && !still) setRouteData({ type: 'LineString', coordinates: routeFrom(pr.pt, pr.i) });
    // while driving the accuracy ring only shows when the fix is poor (it hid the road around the car)
    const src = map.getSource('acc'), ring = (S.pos.acc || 0) > 30; if (src && (ring || GL.ring !== false)) src.setData({ type: 'FeatureCollection', features: ring ? [circle(pr.park ? S.pos.lng : GL.disp[0], pr.park ? S.pos.lat : GL.disp[1], S.pos.acc)] : [] });
    GL.ring = ring;
  }
  meEl.style.visibility = pr.park ? 'hidden' : ''; // waiting at a station: the blue dot is you (depot.js)
  if (car3d && pr.wait) car3d.hide(); else if (car3d && use3d()) car3d.setPose(GL.disp[0], GL.disp[1], GL.hdg, true);
  if (S.follow && !LOOK.held) {
    // chase camera: locked behind the car (heading up), or north up when chosen with the compass button
    fitMap(); const pad = drivePad(); pad.top = Math.round(pad.top * (S.northUp ? 0.45 : 1)); // from the screen as it is now, never a stored value (see the resize note above)
    let tp = S.northUp ? 35 : 60 + sideTilt(), tz = GL.zoom;
    // a turn is coming: the camera steps back to show all of it (turnview.js)
    const far = window.gpsTurnView?.view(now, GL.disp, S.northUp ? 0 : GL.hdg, tz, pad, tp); if (far) { tz = far.zoom; tp = far.pitch; }
    GL.top = (GL.top || 0) + ((far ? (far.top - pad.top) / innerHeight : 0) - (GL.top || 0)) * (1 - Math.exp(-dt / 1)); pad.top = Math.round(pad.top + GL.top * innerHeight);
    GL.z = GL.z == null ? map.getZoom() : Math.abs(tz - GL.z) < 0.01 ? tz : GL.z + (tz - GL.z) * (1 - Math.exp(-dt / 1.2));
    GL.p = GL.p == null ? tp : GL.p + (tp - GL.p) * (1 - Math.exp(-dt / 0.6));
    const brg = S.northUp ? 0 : GL.hdg, q = GL.sent, room = [pad.top, pad.left, pad.right, innerWidth, innerHeight].join();
    // standing still, nothing moves on screen: let the map (and the phone) rest instead of drawing the same picture again
    if (LOOK.back || !q || gDist(q.at, GL.disp) > 0.02 || Math.abs(((brg - q.brg + 540) % 360) - 180) > 0.05 || Math.abs(q.z - GL.z) > 0.001 || Math.abs(q.p - GL.p) > 0.05 || q.room !== room) {
      GL.sent = { at: GL.disp.slice(), brg, z: GL.z, p: GL.p, room };
      const cam = { center: GL.disp, bearing: brg, pitch: GL.p, zoom: GL.z, padding: pad };
      map.jumpTo(LOOK.back ? lookBack(cam, now) : cam);
    }
  } else GL.sent = null;
}
/* Look around during a trip: the driving camera moves the map every frame, which cancels a finger's drag before it
   starts. So the camera rests while a finger or the mouse is down, and a real drag, pinch or wheel lets the map go free.
   "Re-center" (or the blue button) brings it back, and so do 20 s without a touch once the car is moving. */
const LOOK = window.LOOK = { held: false, back: null, at: 0, free: false };
window.gpsFollow = setFollow;
function setFollow(on) {
  if (on && !S.follow && onRoad() && smooth()) { // glide back to the car instead of jumping
    const c = map.getCenter();
    LOOK.back = { t: performance.now(), c: [c.lng, c.lat], z: map.getZoom(), b: map.getBearing(), p: map.getPitch(), pad: map.getPadding() };
    GL.z = GL.p = null;
  }
  if (!on) LOOK.back = null;
  LOOK.free = false; GL.sent = null; followCam.q = null;
  LOOK.at = Date.now(); S.follow = on; $('btnLocate').classList.toggle('follow', on);
  dispatchEvent(new CustomEvent('gps-follow', { detail: on }));
}
function lookBack(cam, now) {
  const B = LOOK.back, k = Math.min(1, (now - B.t) / 700), f = k * k * (3 - 2 * k), mix = (a, b) => a + (b - a) * f;
  if (k >= 1 || gDist(B.c, cam.center) > 5000) { LOOK.back = null; return cam; }
  return { center: [mix(B.c[0], cam.center[0]), mix(B.c[1], cam.center[1])], zoom: mix(B.z, cam.zoom), pitch: mix(B.p, cam.pitch),
    bearing: B.b + (((cam.bearing - B.b + 540) % 360) - 180) * f, padding: Object.fromEntries(Object.entries(cam.padding).map(([s, v]) => [s, Math.round(mix(B.pad[s] || 0, v))])) };
}
function lookAround() { LOOK.at = Date.now(); if (onRoad() && S.follow) { setFollow(false); LOOK.free = true; } } // free: by hand, not the whole-route view
{
  const box = map.getCanvasContainer(), down = new Map();
  box.addEventListener('pointerdown', e => { down.set(e.pointerId, [e.clientX, e.clientY]); LOOK.held = true; LOOK.at = Date.now(); }, true);
  addEventListener('pointermove', e => { const d = down.get(e.pointerId); if (d && Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 6) lookAround(); }, true);
  const up = e => { if (down.delete(e.pointerId)) { LOOK.held = down.size > 0; LOOK.at = Date.now(); GL.sent = null; } };
  addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  addEventListener('blur', () => { down.clear(); LOOK.held = false; });
  box.addEventListener('wheel', lookAround, { capture: true, passive: true });
  map.on('zoomstart', e => { if (e.originalEvent) lookAround(); }); // double tap, + and - keys
  map.on('movestart', e => { if (e.originalEvent) lookAround(); });
  setInterval(() => { if (LOOK.free && onRoad() && !S.follow && !LOOK.held && (S.pos?.spd || 0) > (S.free && S.mode === 'foot' ? 0.6 : 3) && Date.now() - LOOK.at > 20000) setFollow(true); }, 1000);
}
requestAnimationFrame(glide);
function updateHeadingMarker() {
  meEl.classList.toggle('heading', S.heading != null);
  if (!gliding()) meMarker.setRotation(S.heading != null ? S.heading : 0);
  sync3d();
}
function circle(lng, lat, r, n = 72) {
  const pts = [], R = 6378137, d = r / R, la = lat * Math.PI / 180, lo = lng * Math.PI / 180;
  for (let i = 0; i <= n; i++) {
    const b = 2 * Math.PI * i / n;
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    pts.push([lo2 * 180 / Math.PI, la2 * 180 / Math.PI]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} };
}
function drawAccuracy() {
  const src = map.getSource && map.getSource('acc');
  if (!src || !S.pos) return;
  src.setData({ type: 'FeatureCollection', features: [circle(S.pos.lng, S.pos.lat, Math.max(S.pos.acc, 1))] });
}
function grade(acc) {
  if (acc <= 2) return ['Excellent', gpsL('Sub-2 m: dual-frequency or corrected GNSS class.', 'Moins de 2 m : GPS double fréquence ou corrigé.')];
  if (acc <= 5) return [gpsL('Very good', 'Très bon'), gpsL('Clear-sky multi-constellation GNSS.', 'Ciel dégagé, plusieurs familles de satellites.')];
  if (acc <= 15) return [gpsL('Good', 'Bon'), gpsL('Normal phone GNSS; buildings or trees may add error.', 'GPS normal d’un téléphone ; les immeubles ou les arbres peuvent nuire.')];
  if (acc <= 50) return [gpsL('Fair', 'Moyen'), gpsL('Weak satellite view. Move outside for a better fix.', 'Satellites mal captés. Sortez dehors pour une meilleure position.')];
  return [gpsL('Rough', 'Approximatif'), window.gpsSat?.note() || gpsL('Estimated from Wi-Fi or cell towers until the satellites answer. Go outside or near a window.', 'Estimé par le Wi-Fi ou les antennes en attendant les satellites. Sortez dehors ou approchez-vous d’une fenêtre.')];
}
function fmtDist(m) { return m >= 1000 ? gpsDec((m / 1000).toFixed(m >= 10000 ? 0 : 1)) + ' km' : Math.round(m / 10) * 10 + ' m'; }
function fmtTime(s) { const t = Math.round(s / 60), h = Math.floor(t / 60), m = t % 60; return h ? `${h} h ${m} min` : `${Math.max(m, 1)} min`; }
const dirs = () => ['N', 'NE', 'E', 'SE', 'S', gpsL('SW', 'SO'), gpsL('W', 'O'), gpsL('NW', 'NO')];
function showStats() {
  const p = S.pos; if (!p) return;
  const [g, note] = p.pinned ? [gpsL('Your spot', 'Votre position'), gpsL('You placed this spot. It is used while this PC stays around here.', 'Vous avez placé cette position. Elle sert tant que ce PC reste dans les environs.')]
    : isPC && p.acc > ROUGH ? [gpsL('Rough', 'Approximatif'), gpsL(`This PC has no GPS signal, so this is a guess from Wi-Fi or the internet. You can be ${fmtDist(p.acc)} away or more.`, `Ce PC n’a pas de signal GPS : c’est une estimation par le Wi-Fi ou Internet. Vous pouvez être à ${fmtDist(p.acc)} ou plus.`)] : grade(p.acc);
  $('gpsDot').className = p.acc > ROUGH ? 'wait' : 'on'; // amber, not green, for a rough guess
  showSpot();
  $('gpsTitle').textContent = g;
  $('gpsAcc').textContent = p.pinned ? gpsL('set by you', 'placée par vous') : '± ' + (p.acc < 10 ? gpsDec(p.acc.toFixed(1)) : Math.round(p.acc)) + ' m';
  $('sLat').textContent = p.lat.toFixed(6) + '°';
  $('sLon').textContent = p.lng.toFixed(6) + '°';
  $('sAlt').textContent = p.alt != null ? Math.round(p.alt) + ' m' + (p.altAcc ? ' ±' + Math.round(p.altAcc) : '') : '–';
  $('sSpd').textContent = p.spd != null ? Math.round(p.spd * 3.6) + ' km/h' : '–';
  $('sHdg').textContent = S.heading != null ? Math.round(S.heading) + '° ' + dirs()[Math.round(S.heading / 45) % 8] : '–';
  $('accNote').textContent = note;
  const x = Math.min(1, Math.max(0, 1 - Math.log10(Math.max(p.acc, 1)) / Math.log10(200)));
  $('accFill').style.left = `calc(${(x * 100).toFixed(1)}% - 7px)`;
}
setInterval(() => { if (S.pos) $('sAge').textContent = Math.max(0, Math.round((Date.now() - S.pos.t) / 1000)) + ' s'; }, 1000);

/* compass heading when standing still */
let compassOn = false;
function startCompass() {
  if (compassOn) return;
  const handler = e => {
    let h = null;
    if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
    else if (e.absolute && e.alpha != null) h = (360 - e.alpha) % 360;
    if (h == null) return;
    // In a car the phone sits in a mount at any angle, so its compass would spin the car sideways at red lights:
    // while driving (or once the car has moved) the car keeps the road's direction instead.
    if ((S.mode === 'car' || onTrain()) && (onRoad() || S.movedOnce)) return;
    if (!S.pos || (S.pos.spd || 0) < 1) { S.heading = h; updateHeadingMarker(); }
  };
  const go = () => {
    compassOn = true;
    if ('ondeviceorientationabsolute' in window) addEventListener('deviceorientationabsolute', handler);
    else addEventListener('deviceorientation', handler);
  };
  if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(r => r === 'granted' && go()).catch(() => {});
  } else if (window.DeviceOrientationEvent) go();
}

$('btnLocate').addEventListener('click', () => {
  if (!S.pos) { startLocation(); return; }
  if (onRoad()) { setFollow(true); followCam(); return; }
  S.follow = true; $('btnLocate').classList.add('follow');
  map.flyTo({ center: [S.pos.lng, S.pos.lat], zoom: Math.max(map.getZoom(), 16), duration: 1000 });
});
map.on('dragstart', () => { if (S.follow && !onRoad()) { S.follow = false; $('btnLocate').classList.remove('follow'); } });
$('btnNorth').addEventListener('click', () => {
  // while driving the compass switches the camera between heading up (behind the car) and north up
  if (onRoad() && smooth()) { S.northUp = !S.northUp; store.set('northUp', S.northUp); setFollow(true);
    toast(S.northUp ? gpsL('North up', 'Nord en haut') : onTrain() ? gpsL('Heading up: the map turns with the train', 'La carte tourne avec le train') : gpsL('Heading up: the map turns with the car', 'La carte tourne avec l’auto'), 1800); return; }
  map.easeTo({ bearing: 0, duration: 600 });
});
$('btn3d').addEventListener('click', () => {
  const flat = map.getPitch() > 10;
  map.easeTo({ pitch: flat ? 0 : 60, duration: 700 });
  $('btn3d').classList.toggle('active', !flat);
});
$('btn3d').classList.toggle('active', view.pitch > 10);

/* ---------- layer menu ---------- */
$('btnLayers').addEventListener('click', e => { e.stopPropagation(); $('layerMenu').hidden = !$('layerMenu').hidden; });
document.addEventListener('click', e => { if (!$('layerMenu').hidden && !$('layerMenu').contains(e.target) && e.target !== $('btnLayers')) $('layerMenu').hidden = true; });
for (const b of $('styleSeg').children) {
  b.addEventListener('click', () => setStyle(b.dataset.style));
  b.setAttribute('aria-pressed', String(b.dataset.style === S.style));
}
$('optTerrain').checked = S.terrain; $('optBuildings').checked = S.buildings; $('optVoice').checked = S.voice;
$('optTerrain').addEventListener('change', e => { S.terrain = e.target.checked; store.set('terrain', S.terrain); applyTerrain(); });
$('optBuildings').addEventListener('change', e => { S.buildings = e.target.checked; store.set('buildings', S.buildings); applyBuildings(); });
$('optVoice').addEventListener('change', e => { S.voice = e.target.checked; store.set('voice', S.voice); });

/* ---------- search (Photon) ---------- */
let searchCtl = null, results = [], sel = -1, debounce;
$('q').addEventListener('input', () => {
  $('clearQ').hidden = !$('q').value;
  clearTimeout(debounce); debounce = setTimeout(search, 280);
});
$('clearQ').addEventListener('click', () => { $('q').value = ''; $('clearQ').hidden = true; hideResults(); $('q').focus(); });
$('q').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); if (!results.length) return;
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length; renderResults();
  } else if (e.key === 'Escape') hideResults();
});
$('searchForm').addEventListener('submit', e => { e.preventDefault(); if (results.length) pick(results[Math.max(sel, 0)]); else search(true); });
function hideResults() { $('results').hidden = true; results = []; sel = -1; }
let photonDown = 0; // when the search server last failed: tried again after 30 s
async function nominatim(q, c) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=7&q=${encodeURIComponent(q)}&accept-language=${gpsL('en', 'fr')}&viewbox=${c.lng - 1},${c.lat + 1},${c.lng + 1},${c.lat - 1}`;
  const j = await (await fetch(url, { signal: AbortSignal.timeout(6000) })).json();
  results = j.map(f => ({ name: f.name || f.display_name.split(',')[0], addr: f.display_name.split(',').slice(1, 4).join(',').trim(), lng: +f.lon, lat: +f.lat }));
  sel = -1; renderResults();
}
async function search(submitted) {
  const q = $('q').value.trim();
  if (q.length < 2) { hideResults(); return; }
  searchCtl?.abort(); searchCtl = new AbortController();
  const c = S.pos ? { lat: S.pos.lat, lng: S.pos.lng } : map.getCenter();
  // your own places show at once, before the search server answers, and still show when it does not
  const mine = [...(window.gpsEV?.match(q) || []), ...(window.gpsPlaces?.match(q) || [])];
  if (mine.length) { results = mine; sel = -1; renderResults(); }
  const offline = async () => { const r = [...mine, ...(await window.gpsOffline?.search(q, c) || [])]; if (r.length) { if ($('q').value.trim() === q) { results = r; sel = -1; renderResults(); } return true; } return false; };
  if (!navigator.onLine) { if (!(await offline())) { results = []; renderResults(); toast(gpsL('No connection, and no saved area has that name. Download areas in Layers → Offline maps.', 'Pas de connexion, et aucun secteur enregistré n’a ce nom. Téléchargez des secteurs dans Couches → Cartes hors ligne.')); } return; }
  if (Date.now() - photonDown < 30e3) { if (submitted) { try { await nominatim(q, c); } catch { if (!(await offline())) toast(gpsL('Search needs a connection', 'La recherche demande une connexion')); } } else await offline(); return; }
  const lang = String(window.gpsI18n?.lang || navigator.language || 'en').slice(0, 2);
  const url = `${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=7&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}${['en', 'de', 'fr', 'it'].includes(lang) ? '&lang=' + lang : ''}`;
  let slow = 0;
  try {
    // a weak signal must not leave the search hanging: after 4 s the saved maps answer instead
    const ctl = searchCtl; slow = setTimeout(() => ctl.abort(new DOMException('slow', 'TimeoutError')), 4000);
    const r = await fetch(url, { signal: ctl.signal });
    const j = await r.json(); clearTimeout(slow);
    results = [...mine, ...(j.features || []).map(f => ({ name: f.properties.name || f.properties.street || q, addr: describe(f.properties), lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], extent: f.properties.extent }))];
    sel = -1; renderResults();
  } catch (err) {
    clearTimeout(slow);
    if (err.name === 'AbortError') return;
    if (await offline() || !navigator.onLine) return;
    photonDown = Date.now(); toast(gpsL('Switching to backup search: press Enter to search', 'Recherche de secours : appuyez sur Entrée pour chercher'));
    if (submitted) try { await nominatim(q, c); } catch {}
  }
}
function describe(p) {
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  return [p.name && street ? street : '', p.city || p.town || p.village || p.county, p.state, p.country].filter(Boolean).join(', ');
}
function renderResults() {
  const ul = $('results');
  if (!results.length) { ul.innerHTML = `<li class="muted">${gpsL('No places found', 'Aucun lieu trouvé')}</li>`; ul.hidden = false; return; }
  ul.innerHTML = results.map((r, i) => `<li role="option" data-i="${i}" aria-selected="${i === sel}"><b>${esc(r.name)}</b><small>${esc(r.addr)}</small></li>`).join('');
  ul.hidden = false;
}
$('results').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) pick(results[+li.dataset.i]); });

const pinEl = document.createElement('div'); pinEl.className = 'pin';
pinEl.innerHTML = '<svg viewBox="0 0 30 40" width="42" height="56"><defs><radialGradient id="pg" cx="35%" cy="28%" r="80%"><stop offset="0" stop-color="#ff8a7e"/><stop offset=".5" stop-color="#e6261f"/><stop offset="1" stop-color="#9c0f0b"/></radialGradient></defs><path d="M15 0C6.7 0 0 6.6 0 14.8 0 26 15 40 15 40s15-14 15-25.2C30 6.6 23.3 0 15 0Z" fill="url(#pg)"/><circle cx="15" cy="14.5" r="6.5" fill="#fff"/><circle cx="15" cy="14.5" r="3.5" fill="#0a5cff"/></svg>';
const pin = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' });

// "8225 1re Avenue" when search only knows the street: go to that exact house (houses.js, official addresses)
async function exactHouse(r, typed) {
  const h = await window.gpsHouses?.refine(r, typed);
  if (!h || S.place !== r || S.route) return;
  showPlace({ ...r, ...h, extent: null }); map.flyTo({ center: [h.lng, h.lat], zoom: 18, pitch: 55, duration: 1200 });
}
function pick(r) {
  const typed = $('q').value;
  hideResults(); $('q').blur();
  if (r.act) { r.act(); return; } // a tool, not a place ("charging stations")
  if (stopSpot) { // placing yourself on the map (PC): go to that address, then click the exact spot
    pin.setLngLat([r.lng, r.lat]).addTo(map);
    if (r.extent) map.fitBounds([[r.extent[0], r.extent[3]], [r.extent[2], r.extent[1]]], { padding: 80, maxZoom: 18, pitch: 0, duration: 1500 });
    else map.flyTo({ center: [r.lng, r.lat], zoom: 18.5, pitch: 0, duration: 1500 });
    return;
  }
  showPlace(r); exactHouse(r, typed);
  if (r.extent) map.fitBounds([[r.extent[0], r.extent[3]], [r.extent[2], r.extent[1]]], { padding: 80, maxZoom: 17, duration: 1500 });
  else map.flyTo({ center: [r.lng, r.lat], zoom: 16.5, pitch: 55, duration: 1500 });
}
function showPlace(r) {
  window.gpsScout?.hold(); window.gpsFree?.pause(); // a place was chosen: free mode makes way, and comes back when the card is closed
  $('wmAsk')?.remove(); // the Wi-Fi question sat on top of Directions; it comes back later by itself
  S.place = r; S.follow = false; $('btnLocate').classList.remove('follow');
  pin.setLngLat([r.lng, r.lat]).addTo(map);
  $('placeName').textContent = r.name; $('placeAddr').textContent = r.addr || `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`;
  $('placeCard').hidden = false; $('routeCard').hidden = true; $('gpsCard').hidden = true;
  $('sheet').classList.remove('min');
}
$('btnClosePlace').addEventListener('click', closePlace);
function closePlace() { S.place = null; pin.remove(); $('placeCard').hidden = true; $('gpsCard').hidden = false; window.gpsScout?.again() || window.gpsFree?.resume(); }

/* pick any point: right-click on PC, long-press on touch */
async function pointPicked(lngLat) {
  if (S.nav || (S.free && smooth())) return; // the place card is hidden during a trip: a long touch there only looks around
  const r = { name: gpsL('Dropped pin', 'Repère placé'), addr: '', lng: lngLat.lng, lat: lngLat.lat };
  showPlace(r);
  try {
    const j = await (await fetch(`${PHOTON}/reverse?lon=${r.lng}&lat=${r.lat}&limit=1${gpsL('', '&lang=fr')}`)).json();
    const p = j.features?.[0]?.properties;
    if (p && S.place === r) { r.name = p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || gpsL('Dropped pin', 'Repère placé'); r.addr = describe(p); $('placeName').textContent = r.name; $('placeAddr').textContent = r.addr; }
  } catch {
    const f = await window.gpsOffline?.nearest(r);
    if (f && S.place === r) { r.name = f.n; r.addr = gpsL('Near here · saved offline', 'Près d’ici · carte enregistrée'); $('placeName').textContent = r.name; $('placeAddr').textContent = r.addr; }
  }
}
map.on('contextmenu', e => pointPicked(e.lngLat));
let lp;
map.on('touchstart', e => { if (e.originalEvent.touches.length !== 1) return; clearTimeout(lp); lp = setTimeout(() => pointPicked(e.lngLat), 600); });
for (const ev of ['touchend', 'touchmove', 'touchcancel', 'movestart']) map.on(ev, () => clearTimeout(lp));

/* ---------- routing (OSRM) ---------- */
if (!['car', 'foot', 'bike', 'transit', 'train', 'plane'].includes(S.mode)) S.mode = 'car';
const modeBtns = () => document.querySelectorAll('.modeSeg button[data-mode]');
function setMode(m, replan) {
  if (S.nav) return;
  S.mode = m; S.modeAt = Date.now(); store.set('mode', m);
  for (const x of modeBtns()) x.setAttribute('aria-pressed', String(x.dataset.mode === m));
  document.body.dataset.mode = m;
  colorRoute(); drawMe(); updateHeadingMarker(); applyTerrain();
  window.gpsModes?.modeChanged(m); window.gpsTruck?.changed();
  if (replan && S.route?.dest) routeTo(S.route.dest);
}
document.body.dataset.mode = S.mode;
for (const b of modeBtns()) {
  b.setAttribute('aria-pressed', String(b.dataset.mode === S.mode));
  b.addEventListener('click', () => { window.gpsTruck?.off(); setMode(b.dataset.mode, !!b.closest('#routeCard')); });
}
window.gpsSetMode = setMode;
/* Walk and Bike stay on from one day to the next, so 329 km to home once read "73 h" (2026-12-27). A far place is a drive,
   unless Walk or Bike was chosen in the last 10 minutes: then the person means it. */
window.gpsTripMode = (from, dest) => {
  const far = { foot: 5000, bike: 30000 }[S.mode];
  return far && from && Date.now() - (S.modeAt || 0) > 600e3 && gDist([from.lng, from.lat], [dest.lng, dest.lat]) > far ? 'car' : S.mode;
};
// the time on the clock, some seconds from now
const clockIn = s => new Date(Date.now() + s * 1000).toLocaleTimeString(gpsL([], 'fr-CA'), { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, m => m.trim().toLowerCase()).replace(/\s/g, '\u00a0');
window.gpsClockIn = clockIn;
// the button says that it is working, and always ends with a route or with a reason
let asking = 0;
$('btnRoute').addEventListener('click', async () => {
  const b = $('btnRoute'), my = ++asking; b.textContent = gpsL('Finding the way…', 'Recherche…'); b.setAttribute('aria-busy', 'true');
  try { await routeTo(S.place); } catch (e) { console.warn('route', e); toast(gpsL('No route found: ', 'Itinéraire introuvable : ') + gpsErr(e.message), 5500); }
  if (my === asking) { b.textContent = gpsL('Directions', 'Itinéraire'); b.removeAttribute('aria-busy'); }
});
// an added stop (gas, food…) stays part of the trip each time the route is made again: me → stop → destination.
// via: the stop to go through; false = none; left out = the one of the trip under way
const joinRoutes = (a, b) => { const x = a.routes[0], y = b.routes[0];
  return { code: 'Ok', routes: [{ distance: x.distance + y.distance, duration: x.duration + y.duration, geometry: { type: 'LineString', coordinates: x.geometry.coordinates.concat(y.geometry.coordinates) }, legs: [...x.legs, ...y.legs] }] }; };
let routeSeq = 0; // the car can leave the road again before the answer comes: only the last question counts
async function routeTo(dest, quiet, via) {
  if (!dest) return;
  const my = ++routeSeq, late = () => my !== routeSeq && (quiet || how !== S.mode); // also when another way to travel was chosen meanwhile
  if (!quiet && !S.nav && S.pos && gpsTripMode(S.pos, dest) !== S.mode) {
    setMode('car'); toast(gpsL('Far away: showing the driving time. Tap the walk or bike button to change.', 'C’est loin : voici le temps en auto. Touchez le bouton marche ou vélo pour changer.'), 5000);
  }
  if (!quiet && !S.nav && S.pos && S.mode === 'car' && gDist([S.pos.lng, S.pos.lat], [dest.lng, dest.lat]) > 2500e3) toast(gpsL('Very far by road. Tap Plane for the flight.', 'Très loin par la route. Touchez Avion pour le vol.'), 6000);
  const how = S.mode, big = S.mode === 'car' && !!window.gpsTruck?.rig();
  const stop = via === false || !quiet || bySched() || S.mode === 'plane' ? null : via || (S.nav && S.route?.stop) || null;
  let from = S.pos ? { lng: S.pos.lng, lat: S.pos.lat } : null, fromLabel = gpsL('From your location', 'Depuis votre position');
  // a new route while driving starts where the car will be when it arrives (~3 s ahead), facing the way it drives
  const hdg = S.pos?.hdg, moving = startBrg();
  if (moving && S.nav) { const ahead = Math.min(60, S.pos.spd * 3), r = hdg * Math.PI / 180, k = Math.cos(from.lat * Math.PI / 180) * 111320; from = { lng: from.lng + Math.sin(r) * ahead / k, lat: from.lat + Math.cos(r) * ahead / 110540 }; }
  if (!from) { const c = map.getCenter(); from = { lng: c.lng, lat: c.lat }; fromLabel = gpsL('From the map centre (turn on location to route from you)', 'Depuis le centre de la carte (activez la position pour partir de chez vous)'); }
  window.gpsModes?.clear();
  // bus, metro and train (Transitous) and flights (great circle) are planned in modes.js
  if ((bySched() || S.mode === 'plane') && window.gpsModes) return gpsModes.plan(from, dest, fromLabel, quiet);
  const url = `${ROUTER(S.mode)}${from.lng},${from.lat};${stop ? `${stop.lng},${stop.lat};` : ''}${dest.lng},${dest.lat}?overview=full&geometries=geojson&steps=true${moving ? `&bearings=${Math.round(hdg)},60;${stop ? ';' : ''}` : ''}`;
  try {
    let j = null, asked = null, tag = '';
    const saved = !!window.gpsOffline && !!(gpsOffline.areas().length || window.gpsWorld?.hasStreets?.());
    if (navigator.onLine) {
      const t0 = Date.now(), main = (async () => {
        let j = null; if (big) return gpsTruck.plan(from, dest, { stop, quick: S.nav && quiet }); // a truck or a bus: only ways checked for its size (truck.js)
        // cars: up to 3 routes timed with live traffic, closures and road works; the fastest wins (traffic.js)
        // your preferences (My places → Preferences): avoid tolls, highways or ferries (places.js, Valhalla)
        if (window.gpsPlaces?.avoiding()) try { j = stop ? await avoidVia(from, stop, dest) : await gpsPlaces.planAvoid(from, dest); tag = ' · ' + gpsPlaces.avoidText(); } catch {}
        if (!j && !stop && S.mode === 'car' && window.gpsTraffic) try { j = await gpsTraffic.plan(from, dest, { quick: S.nav && quiet }); } catch {}
        if (!j || j.code !== 'Ok') try { j = await (await fetch(url, { signal: AbortSignal.timeout(10000) })).json(); const m = j.code === 'Ok' && await stayOnMain(j.routes[0]); if (m) j.routes[0] = m; if (j.code === 'Ok' && S.mode === 'car') j.routes.forEach(r => window.gpsTraffic?.openRoad(r)); } catch {}
        return j;
      })();
      if (big) asked = main; else // the car's servers know nothing of low bridges
      // the first server says no, or nothing for 5 s (2.5 s while driving): ask the second one too, the first good answer wins
      asked = firstGood(main, S.nav && quiet ? 2500 : 5000, () => (window.gpsTraffic?.heard || 0) < t0, async () => { const k = await gpsPlaces.planAvoid(from, dest, stop, S.mode); return S.mode === 'car' && !stop && window.gpsTraffic ? gpsTraffic.dress(k) : k; });
      // bars on the phone but nothing coming through: with saved streets, stop waiting after 9 s (3 s while driving) and plan on the device
      j = await (saved ? Promise.race([asked, new Promise(r => setTimeout(r, big ? (S.nav && quiet ? 8000 : 25000) : S.nav && quiet ? 3000 : 9000))]) : asked) || null;
      if (j) fromLabel += tag;
    }
    if (!j || j.code !== 'Ok') {
      // no connection (or the route server is down): plan the trip on this device from the saved maps
      if (!saved) throw new Error(navigator.onLine ? (j?.message || 'route server unreachable') : gpsL('Directions without internet need saved streets. Open Layers → Offline maps on Wi-Fi first.', 'Un itinéraire sans Internet demande des rues enregistrées. Ouvrez d’abord Couches → Cartes hors ligne en Wi-Fi.'));
      const h0 = S.mode === 'car' && S.pos && (S.pos.spd || 0) > 2 && S.pos.hdg != null && !isNaN(S.pos.hdg) ? S.pos.hdg : S.mode === 'car' ? course() : null, A = [from.lng, from.lat], B = [dest.lng, dest.lat], C = stop && [stop.lng, stop.lat];
      try { j = stop ? joinRoutes(await gpsOffline.route(A, C, S.mode, h0), await gpsOffline.route(C, B, S.mode, null)) : await gpsOffline.route(A, B, S.mode, h0, { quick: S.nav && quiet, back: refusing(dest) }); fromLabel += gpsL(' · planned offline', ' · planifié hors ligne'); j.routes[0].offline = true; if (S.mode === 'car') window.gpsTraffic?.townTime?.(j.routes[0]); }
      catch (e) { j = asked && await asked; if (j?.code !== 'Ok') throw new Error(e.message); fromLabel += tag; } // not on the saved map: a late answer is still welcome
    }
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.message || 'No route');
    if (late()) return false;
    const r = j.routes[0]; if (stop) markStop(r, stop);
    useRoute(r, from, dest);
    S.backup = { list: j.routes.slice(1).filter(x => x?.geometry?.coordinates?.length > 1 && x.legs).map(x => ({ r: x, why: 'alt' })) };
    renderRoute(fromLabel);
    window.gpsTraffic?.show(j.traffic ? j : null);
    if (!quiet) window.gpsPlaces?.went(dest);
    if (!quiet) {
      fitRoute();
    }
  } catch (err) {
    if (late()) return false;
    if (stop) return routeTo(dest, quiet, false); // no way through the stop from here: at least the way to the destination
    toast((navigator.onLine ? gpsL('No route found: ', 'Itinéraire introuvable : ') : '') + gpsErr(err.message), 5500); }
}
/* An exit that only leads back to the same highway (side lanes beside the 40 in Québec, exit 310) can be a second
   "faster" for the route server. Drivers stay on the main road, so the same route is made again without that exit.
   Gives a changed copy, or null when there is nothing to change. Closures and traffic still decide (traffic.js). */
async function stayOnMain(r0, ms = S.nav ? 1800 : 3500) { // under way, a new route must not wait for this
  if (S.mode !== 'car' || !r0?.legs || !r0.legs.some(l => l.steps.some(s => s.maneuver.type === 'off ramp'))) return null;
  const r = structuredClone(r0), stop = Date.now() + ms, base = ROUTER('car'), len = c => c.reduce((a, p, i) => a + (i ? gDist(c[i - 1], p) : 0), 0);
  const get = async u => { const left = stop - Date.now(); if (left < 200) throw 0; const j = await (await fetch(u, { signal: AbortSignal.timeout(left) })).json(); if (j.code !== 'Ok') throw 0; return j; };
  const cut = (c, m) => { let k = 0, d = 0; while (k < c.length - 1 && d < m) d += gDist(c[k], c[++k]); return k; }; // first point at least m metres along
  let done = 0, tries = 0;
  for (const leg of r.legs) for (let i = 1; i < leg.steps.length - 1 && tries < 4; i++) {
    const st = leg.steps, prev = st[i - 1]; if (st[i].maneuver.type !== 'off ramp' || !prev.name || prev.distance < 40) continue;
    let j = i, side = 0; do side += st[j++].distance; while (j < st.length - 1 && side <= 5000 && st[j].name !== prev.name);
    if (side > 5000 || st[j].name !== prev.name || st[j].maneuver.type === 'arrive' || st[j].distance < 40) continue;
    tries++;
    try {
      const way = st.slice(i, j).flatMap(s => s.geometry.coordinates), m = Math.max(1, cut(way, len(way) / 2)), back = [...prev.geometry.coordinates].reverse(), on = st[j].geometry.coordinates;
      const ia = prev.geometry.coordinates.length - 1 - cut(back, 150), ib = cut(on, 150), A = prev.geometry.coordinates[ia], B = on[ib], b = Math.round(gBrg(way[m - 1], way[m]) + 360) % 360;
      const near = (await get(`${base.replace('/route/', '/nearest/')}${way[m]}?number=12&bearings=${b},35`)).waypoints.find(w => w.name === prev.name && w.distance < 250); if (!near) continue;
      const q = (await get(`${base}${A};${near.location};${B}?overview=full&geometries=geojson&steps=true&bearings=;${b},35;`)).routes[0], qs = q.legs.flatMap(l => l.steps);
      const cutA = len(prev.geometry.coordinates.slice(ia)), cutB = len(on.slice(0, ib + 1)), ta = prev.duration * cutA / (prev.distance || 1), tb = st[j].duration * cutB / (st[j].distance || 1);
      const time = st.slice(i, j).reduce((a, s) => a + s.duration, 0) + ta + tb;
      if (qs.some(s => !['depart', 'arrive', 'new name'].includes(s.maneuver.type) || (s.name && s.name !== prev.name)) || q.distance > (side + cutA + cutB) * 1.15 + 100 || q.duration > time + 20) continue;
      prev.geometry = { type: 'LineString', coordinates: [...prev.geometry.coordinates.slice(0, ia + 1), ...qs.flatMap(s => s.geometry.coordinates), ...on.slice(ib)] };
      prev.intersections = [...(prev.intersections || []), ...qs.flatMap(s => s.maneuver.type === 'new name' ? s.intersections : (s.intersections || []).slice(1)), ...(st[j].intersections || []).slice(1)];
      const dd = q.distance - side - cutA - cutB, dt = q.duration - time;
      prev.distance += side + st[j].distance + dd; prev.duration += st.slice(i, j + 1).reduce((a, s) => a + s.duration, 0) + dt;
      leg.distance += dd; leg.duration += dt; r.distance += dd; r.duration += dt;
      st.splice(i, j - i + 1); i--; done++;
    } catch {}
  }
  if (!done) return null;
  r.geometry = { type: 'LineString', coordinates: r.legs.flatMap(l => l.steps.flatMap(s => s.geometry.coordinates)).filter((p, i, c) => !i || p[0] !== c[i - 1][0] || p[1] !== c[i - 1][1]) };
  return r;
}
window.gpsStayOnMain = stayOnMain;
/* Ramps say where they go. A ramp has no name of its own in the map, so it borrows the road, number and signs
   ("toward Saguenay / Alma") of the road it leads to. A ramp taken from a city street is a plain turn at a
   junction, not a highway exit: it is told as "Turn right onto Autoroute Laurentienne", without the exit picture. */
/* A highway that only changes its name (Henri-IV becomes Robert-Cliche, still the 73) asks nothing of the driver: the
   card shows the next real exit instead. The names are kept for the "road you are on" label. */
function joinNames(steps) {
  const refs = s => String(s.ref || '').split(/\s*;\s*/).filter(Boolean), out = [];
  for (const s of steps) {
    const p = out[out.length - 1], m = s.maneuver, L = s.intersections?.[0]?.lanes;
    const same = p && m.type === 'new name' && /^(straight|slight left|slight right|)$/.test(m.modifier || '') && !s.exits && !p.stop && !(L?.some(l => l.valid) && L.some(l => !l.valid))
      && (refs(s).some(x => refs(p).includes(x)) || (!s.name && !p.name && !!s.destinations && s.destinations === p.destinations));
    if (!same) { out.push(s); continue; }
    out[out.length - 1] = { ...p, distance: p.distance + s.distance, duration: p.duration + s.duration, geometry: { type: 'LineString', coordinates: [...p.geometry.coordinates, ...s.geometry.coordinates] },
      intersections: [...(p.intersections || []), ...(s.intersections || [])], parts: [...(p.parts || []).map(q => ({ ...q, left: q.left + s.distance })), { name: s.name, ref: s.ref, left: s.distance }] };
  }
  return out;
}
function enrichSteps(steps) {
  if (S.mode === 'car') steps = joinNames(steps);
  if (gpsL(false, true)) for (const s of steps) if (s.destinations) s.destinations = s.destinations.replace(/\bAirport\b/g, 'Aéroport'); // some signs are written in English in the map data
  const hwy = st => !!st?.intersections?.some(x => (x.classes || []).some(c => c === 'motorway'));
  for (let i = 1; i < steps.length - 1; i++) {
    const s = steps[i], nx = steps[i + 1], t = s.maneuver.type;
    if (s.enriched || !['on ramp', 'off ramp', 'fork'].includes(t)) continue;
    s.enriched = true;
    if (!s.destinations && nx.destinations) s.destinations = nx.destinations;
    if (!s.ref && nx.ref) s.ref = nx.ref;
    if (!s.name && t === 'on ramp' && nx.name) s.name = nx.name;
    // a slip road between city streets (Soumande, Hubert) is not an exit: it is told and drawn as a turn
    if ((t === 'on ramp' || t === 'off ramp') && !hwy(steps[i - 1]) && !s.exits && /left|right/.test(s.maneuver.modifier || '')) { s.cityRamp = true; s.maneuver = { ...s.maneuver, type: 'turn' }; }
    if (t === 'fork' && !hwy(steps[i - 1]) && !s.exits) s.cityFork = true;
  }
  return steps;
}
// tolls or highways avoided, on both halves of the trip (only the first one starts the way the car faces)
/* Two directions servers: `main` is asked first; `spare` when main fails, or when nothing was heard from it after ms. */
function firstGood(main, ms, silent, spare) {
  const ok = j => j?.code === 'Ok' && j.routes?.length;
  return new Promise(res => {
    let left = 2, went = false, said = null;
    const end = j => { said = j || said; if (ok(j) || !--left) res(said); };
    const go = () => { if (went) return; went = true; Promise.resolve().then(spare).then(end, () => end(null)); };
    const t = setTimeout(() => { if (silent()) go(); }, ms);
    main.then(j => { clearTimeout(t); if (!ok(j)) go(); end(j); }, () => { clearTimeout(t); go(); end(null); });
  });
}
async function avoidVia(from, stop, dest) {
  const a = gpsPlaces.planAvoid(from, stop), h = window.gpsStartBrg; window.gpsStartBrg = null;
  const b = gpsPlaces.planAvoid(stop, dest); window.gpsStartBrg = h;
  const [x, y] = await Promise.all([a, b]); return joinRoutes(x, y);
}
const frLang = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
// the end of the first part is the stop, not the end of the trip: the screen and the voice call it by its name
function markStop(r, stop) {
  const a = r.legs[0]?.steps?.at(-1); if (!a || r.legs.length < 2) return;
  a.stop = true; a.name = stop.name || (frLang() ? 'Votre arrêt' : 'Your stop'); a.text = frLang() ? `Arrivée à votre arrêt : ${a.name}` : `Arrive at your stop: ${a.name}`;
  r.stop = stop;
}
window.gpsMarkStop = markStop;
window.gpsDropStop = async () => { const r = S.route; if (!r?.stop) return; r.stop = null; await routeTo(r.dest, true, false); if (S.route && S.nav) { S.stepIdx = 1; S.spoken = {}; S.lastReroute = Date.now(); showStep(); } };
/* Is the stop done? Pulling in or standing at it counts: pumps and parking spots are rarely on the exact point.
   A stop the driver leaves behind (two new routes, then 4 km further away) is dropped instead of calling them back for ever. */
function stopTick(me, r) {
  const v = r.stop; if (!v) return;
  const k = r.steps.findIndex(s => s.stop), at = r.steps[k]?.maneuver?.location, d = Math.min(hav(me, [v.lng, v.lat]), at ? hav(me, at) : 1e9), spd = S.pos.spd || 0;
  v.min = Math.min(v.min ?? 1e9, d);
  const still = S.parkAt && hav(me, S.parkAt) < 12 ? (Date.now() - (S.parkT || Date.now())) / 1000 : 0;
  const to = k < 0 ? null : (r.turnAt || (r.turnAt = turnsAt(r)))[k], far = to != null && roadLeft(r, to) > 120; // beside it, across the other lanes: the way in is still to come
  if (k < 0 || S.stepIdx > k || (d < 60 && spd < 8 && !far) || (d < 150 && still >= 60)) {
    r.stop = null; r.traffic = r.traffic || { delay: 0, live: false, works: 0, features: [] }; S.backup = S.backup || { list: [] }; // faster ways and missed turns are watched again
    if (k >= 0 && S.stepIdx <= k) { if (S.stepIdx < k || !S.spoken[k + 'now']) say(stepText(r.steps[k])); S.stepIdx = Math.min(k + 2, r.steps.length - 1); showStep(); }
  } else if ((v.miss || 0) >= 2 && d > v.min + 4000) {
    const t = frLang() ? `Arrêt retiré : ${v.name || ''}` : `Stop removed: ${v.name || ''}`; toast(t, 5000); say(t); window.gpsDropStop();
  }
}
function useRoute(r, from, dest) {
  // draw the route from the car itself, even when the GPS puts you a few metres off the road
  if (from && !r.trip && hav([from.lng, from.lat], r.geometry.coordinates[0]) > 3) r.geometry.coordinates.unshift([from.lng, from.lat]);
  window.gpsScout?.hold(); window.gpsFree?.pause(); // a route was asked for: free mode makes way
  S.routeIdx = null; S.wrong = S.aside = false; S.wrongN = S.asideN = 0;
  if (!r.trip && !r.geometry.smooth) { r.geometry = { type: 'LineString', coordinates: smoothRoute(r.geometry.coordinates), smooth: true }; }
  S.route = { geometry: r.geometry, distance: r.distance, duration: r.duration, steps: enrichSteps(r.legs.flatMap(l => l.steps)), dest, traffic: r.traffic, stop: r.stop || null, src: r };
  if (S.nav) keepRoute(r, dest);
  window.gpsTruck?.shown(S.route); // every way is looked at again for a truck or a bus, wherever it comes from
  laneGeom();
  setRouteData(r.trip ? { type: 'LineString', coordinates: [] } : { type: 'LineString', coordinates: S.route.lane }); colorRoute();
  setTimeout(() => laneUpdate(), 600); // trips draw their own coloured legs
}
// a bus/train trip or a flight, shaped like an OSRM route (steps with their own text and icons), from modes.js
window.gpsSetTrip = (r, from, dest, label, quiet) => {
  window.gpsTraffic?.show(null);
  useRoute(r, from, dest); S.route.trip = r.trip; renderRoute(label);
  if (!quiet) {
    fitRoute({ pitch: S.mode === 'plane' ? 0 : 30, bearing: 0, maxZoom: 16 });
  }
};
// switch to another route (a choice in the route card, or a faster one found while driving)
window.gpsUseRoute = (r, driving) => {
  const dest = S.route?.dest; if (!dest) return;
  useRoute(r, S.pos ? { lng: S.pos.lng, lat: S.pos.lat } : null, dest);
  renderRoute($('rFrom').textContent);
  if (driving && S.nav) { S.stepIdx = 1; S.spoken = {}; S.lastReroute = Date.now(); showStep(); }
};
let routeShown = null;
/* A small chequered disc where the line ends: without it the end of a trip looked like a route with a piece missing. */
const endMk = (() => { const e = document.createElement('div'); e.style.cssText = 'width:24px;height:24px;border-radius:50%;border:3px solid #fff;box-sizing:border-box;box-shadow:0 1px 5px rgba(0,0,0,.55);background:conic-gradient(#15181e 25%,#fff 0 50%,#15181e 0 75%,#fff 0) 0 0/9px 9px;pointer-events:none'; return new maplibregl.Marker({ element: e }); })();
let endAt = null;
function markEnd(c) { const p = c && c.length > 1 && !S.route?.trip ? c[c.length - 1] : null; if (p ? endAt && p[0] === endAt[0] && p[1] === endAt[1] : !endAt) return;
  endAt = p; if (p) endMk.setLngLat(p).addTo(map); else endMk.remove(); }
function setRouteData(g) { routeShown = g; markEnd(g.coordinates); let cut = null; try { cut = window.gpsRouteCut?.(g.coordinates, g.coordinates.ix); } catch (e) { console.warn('route on bridges', e); }
  map.getSource('route')?.setData({ type: 'Feature', geometry: cut ? { type: 'MultiLineString', coordinates: cut } : g, properties: {} }); applyLane(); }
window.gpsRouteRedraw = () => { if (routeShown) setRouteData(routeShown); }; // which stretches run on a 3D bridge has changed (roads3d.js)

const ICON = { left: '↰', right: '↱', 'sharp left': '↰', 'sharp right': '↱', 'slight left': '↖', 'slight right': '↗', straight: '↑', uturn: '↶' };
function stepIcon(s) {
  if (s.icon) return s.icon;
  const t = s.maneuver.type;
  if (t === 'arrive') return '⚑';
  if (t === 'depart') return '●';
  if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') return '⟳';
  return ICON[s.maneuver.modifier] || '↑';
}
function stepText(s) {
  if (s.text) return s.text;
  if (window.gpsI18n) return gpsI18n.stepText(s);
  const m = s.maneuver, road = s.name || s.ref || '', mod = m.modifier || '';
  const onto = road ? ` onto ${road}` : '';
  switch (m.type) {
    case 'depart': return `Head ${dirWord(m.bearing_after)}${road ? ' on ' + road : ''}`;
    case 'arrive': return 'Arrive at your destination';
    case 'roundabout': case 'rotary': return `At the roundabout, take exit ${m.exit || 1}${onto}`;
    case 'merge': return `Merge${onto}`;
    case 'on ramp': return `Take the ramp${onto}`;
    case 'off ramp': return `Take the exit${onto}`;
    case 'fork': return `Keep ${mod.replace('slight ', '')} at the fork${onto}`;
    case 'end of road': return `At the end of the road, turn ${mod}${onto}`;
    case 'continue': case 'new name': return mod === 'straight' || !mod ? `Continue${onto}` : `Continue ${mod}${onto}`;
    default: return mod === 'straight' ? `Go straight${onto}` : mod === 'uturn' ? 'Make a U-turn' : `Turn ${mod}${onto}`;
  }
}
function dirWord(b) { return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round((b || 0) / 45) % 8]; }
function renderRoute(fromLabel) {
  const r = S.route;
  $('rTime').textContent = fmtTime(r.duration);
  $('rDist').textContent = fmtDist(r.distance) + ' · ' + ({ car: window.gpsTruck?.by || gpsL('by car', 'en auto'), bike: gpsL('by bike', 'à vélo'), foot: gpsL('on foot', 'à pied'), transit: gpsL('by transit', 'en transport en commun'), train: gpsL('by train', 'en train'), plane: gpsL('by plane', 'en avion') }[S.mode] || '') + (r.trip ? '' : ' · ' + gpsL('arrive ', 'arrivée ') + clockIn(r.duration));
  $('rFrom').textContent = fromLabel;
  $('steps').innerHTML = r.steps.map((s, i) => `<li data-i="${i}"><i>${stepIcon(s)}</i><div>${esc(stepText(s))}<small>${s.distance ? fmtDist(s.distance) : ''}</small></div></li>`).join('');
  if ($('routeCard').hidden && !S.nav) $('sheet').classList.remove('min'); // a new route opens the card, even if the last trip left it folded
  $('placeCard').hidden = true; $('routeCard').hidden = false; $('gpsCard').hidden = true; $('wmAsk')?.remove();
  window.gpsModes?.routeShown(r);
  window.gpsWorld?.tripShown?.(r);
  window.gpsParking?.routeShown(r); window.gpsTruck?.card();
}
$('steps').addEventListener('click', e => {
  const li = e.target.closest('li[data-i]'); if (!li || S.nav) return;
  const s = S.route.steps[+li.dataset.i]; map.flyTo({ center: s.maneuver.location, zoom: 17.5, pitch: 60, bearing: s.maneuver.bearing_after || 0 });
});
$('btnEnd').addEventListener('click', endRoute);
window.gpsEndRoute = () => endRoute(); window.gpsSay = (t, force, how) => say(t, force, how); window.gpsToast = (m, ms) => toast(m, ms); window.gpsRouteTo = (d, q) => routeTo(d, q); window.gpsShowPlace = r => pick(r);
let langDirty = false; // the language was changed during a trip
const gpsRelabel = t => [['From your location', 'Depuis votre position'], ['From the map centre (turn on location to route from you)', 'Depuis le centre de la carte (activez la position pour partir de chez vous)'], [' · planned offline', ' · planifié hors ligne']].reduce((s, [e, f]) => s.replace(gpsL(f, e), () => gpsL(e, f)), t);
function endRoute() {
  if (langDirty) setTimeout(() => { if (!S.route) location.reload(); }, 5000);
  stopNav(); S.route = null; S.backup = null; setRouteData({ type: 'LineString', coordinates: [] }); window.gpsModes?.clear();
  $('routeCard').hidden = true; closePlace();
}

/* ---------- turn-by-turn navigation ---------- */
$('btnGo').addEventListener('click', () => (S.nav ? stopNav() : startNav()));
async function startNav() {
  if (window.gpsDepot?.board()) return; // a flight: the car takes you to the airport first (depot.js)
  window.gpsScout?.forget(); window.gpsFree?.trip();
  if (!S.pos) { startLocation(); toast(gpsL('Waiting for your position to start…', 'En attente de votre position pour partir…')); }
  keepRoute(S.route?.src, S.route?.dest);
  HERE.length = 0; S.rrFail = 0;
  S.nav = true; S.follow = true; S.stepIdx = 1; S.spoken = {}; TOLD.length = 0; S.routeIdx = null; S.parkAt = null; S.parkT = Date.now();
  saveTrip();
  document.body.classList.add('nav'); $('banner').hidden = !!window.gpsHud; $('btnGo').textContent = gpsL('Stop', 'Arrêter');
  $('sheet').classList.add('min');
  keepAwake();
  applyTerrain();
  try { map.setProjection({ type: 'mercator' }); } catch {} // flat earth up close: a clean horizon in the low driving view
  window.gpsHud?.start(); showStep(); followCam();
  say(stepText(S.route.steps[0]), false, { turn: true });
}
/* Screen stays on while you are on the road (the Android app also keeps it on by itself): a trip, or driving
   without one. The browser drops the lock when the app is hidden, so it is taken again on return. */
async function keepAwake() {
  if (S.wake || !navigator.wakeLock || document.hidden) return;
  try { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && (onRoad() || (S.pos?.spd || 0) > 3)) keepAwake(); });
setInterval(() => { if (onRoad() || (S.pos?.spd || 0) > 3) keepAwake(); }, 10000);
/* Free mode (freedrive.js): the same camera and road as a trip, with no route. */
window.gpsFreeCam = on => {
  if (on === S.free || (on && S.nav)) return; const away = !on && depot();
  S.free = on; followCam.q = null; S.freeLn = null; document.body.classList.toggle('free', on); document.body.classList.toggle('hudOn', on);
  applyTerrain(); try { map.setProjection({ type: on ? 'mercator' : 'globe' }); } catch {}
  $('hud').hidden = !on; $('hud').classList.remove('looking'); drawMe(); updateHeadingMarker();
  if (on) { if (!S.pos) startLocation(); keepAwake(); setFollow(true); if (S.pos) followCam(); return; }
  LOOK.free = false; LOOK.back = null; try { S.wake?.release(); } catch {} S.wake = null;
  if (away && S.pos) map.jumpTo({ center: [S.pos.lng, S.pos.lat], zoom: 16.5 }); // back from the station (depot.js) to you
  map.easeTo({ pitch: 50, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
};
function stopNav() {
  if (!S.nav) return;
  S.nav = false; forgetTrip(); document.body.classList.remove('nav'); $('banner').hidden = true; $('btnGo').textContent = gpsL('Start', 'Départ'); window.gpsHud?.stop(); applyTerrain(); try { map.setProjection({ type: 'globe' }); } catch {}
  $('sheet').classList.remove('min'); // startNav folds the card: open it again, or Start stays out of reach
  try { S.wake?.release(); } catch {} S.wake = null;
  map.easeTo({ pitch: 50, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
}
function showStep(dist) {
  const s = S.route.steps[Math.min(S.stepIdx, S.route.steps.length - 1)];
  $('bannerIcon').textContent = stepIcon(s);
  $('bannerText').textContent = stepText(s);
  if (dist == null && S.pos && s.maneuver?.location) dist = hav([S.pos.lng, S.pos.lat], s.maneuver.location); // live distance to this turn, never the last step's length
  $('bannerDist').textContent = dist != null ? fmtDist(dist) : fmtDist(S.route.steps[S.stepIdx - 1]?.distance || 0);
  for (const li of $('steps').children) li.classList.toggle('now', +li.dataset.i === S.stepIdx);
  window.gpsHud?.update(dist);
}
function hav(a, b) {
  const R = 6371000, t = Math.PI / 180, dLa = (b[1] - a[1]) * t, dLo = (b[0] - a[0]) * t;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * t) * Math.cos(b[1] * t) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function distToLine(p, coords) {
  let best = Infinity; const k = Math.cos(p[1] * Math.PI / 180) * 111320, ky = 110540;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][0] - p[0]) * k, ay = (coords[i][1] - p[1]) * ky, bx = (coords[i + 1][0] - p[0]) * k, by = (coords[i + 1][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + t * dx, ay + t * dy); if (d < best) best = d;
  }
  return best;
}
/* Close exits or streets just before ours, on the same side: say which one NOT to take.
   Uses OSRM's intersections on the approach (each lists the roads you could enter there). */
function skipCount(step, prev, d) {
  if (!prev?.intersections || !step?.maneuver || step.maneuver.type === 'arrive') return 0;
  const mod = step.maneuver.modifier || '', side = mod.includes('right') ? 1 : mod.includes('left') ? -1 : 0; if (!side) return 0;
  let n = 0;
  for (const x of prev.intersections) {
    const dm = hav(x.location, step.maneuver.location); if (dm < 25 || dm > Math.min(d, 600)) continue; // between us and the turn
    if (x.in == null || !x.bearings) continue;
    const inB = (x.bearings[x.in] + 180) % 360;
    if (x.bearings.some((b, j) => j !== x.in && j !== x.out && x.entry?.[j] && Math.sign(((b - inB + 540) % 360) - 180) === side && Math.abs(((b - inB + 540) % 360) - 180) > 20)) n++;
  }
  return n >= 1 && n <= 3 ? n + 1 : 0;
}
/* Metres still to drive to point `to` of the route (metres from its start; its end when not given), or null when that
   can't be told: not on the route, or facing against it. Walkers cross where they like: for them the straight line decides. */
function roadLeft(r, to) {
  if ((S.mode !== 'car' && S.mode !== 'bike') || r.trip || !S.snapped || !S.snapPt || S.routeIdx == null || S.wrong || S.aside || S.wrongN || S.asideN) return null;
  if (!r.cum) turnsAt(r);
  return Math.max(0, (to ?? r.cum.at(-1)) - r.cum[S.routeIdx] - gDist(r.geometry.coordinates[S.routeIdx], S.snapPt));
}
/* Beside a place is not at the place: on a street with a strip in the middle the door passes by 25 m away, across the other
   lanes, with the turn back still to come (Martin's drive of 2027-01-01: the trip ended there at 29 km/h). So the road that
   is left decides. Off the route (a lot, a driveway, another way in) the car must be slowing down to stop. */
function atDoor(r, dD) {
  if (dD >= 30) return false;
  if (S.mode !== 'car' && S.mode !== 'bike') return true;
  const left = roadLeft(r), slow = !(S.pos.spd > 2.5);
  return left == null ? slow : left < 15 || (left < 35 && slow);
}
/* End the trip by itself once you are really there: at the door (30 m), or parked near it. Parked = stopped for a
   while AND either off the road (a parking lot or driveway) or long enough that it can't be a red light or a jam.
   A stop at a light or in traffic close to the destination keeps the trip going. */
// parked phones send few GPS fixes: check the arrival every 5 s as well
setInterval(() => { if (S.nav && S.route && S.pos && !S.route.trip) arrivedCheck([S.pos.lng, S.pos.lat], S.route); }, 5000);
function arrivedCheck(me, r) {
  const dD = hav(me, [r.dest.lng, r.dest.lat]), now = Date.now(), spd = S.pos.spd;
  const stopped = S.parkAt && hav(me, S.parkAt) < 12 && !(spd > 1.5);
  if (!stopped) { S.parkAt = me; S.parkT = now; }
  const still = (now - (S.parkT || now)) / 1000;
  const offRoad = distToLine(S.raw ? [S.raw.lng, S.raw.lat] : me, r.geometry.coordinates) > Math.max(15, Math.min(S.pos.acc || 0, 40));
  const timed = !bySched() && S.mode !== 'plane';
  const end = r.dest.hub && r.geometry.coordinates[r.geometry.coordinates.length - 1]; // a station or an airport is big: the end of the road is its door (depot.js)
  const done = atDoor(r, dD) || (end && !(spd > 4) && hav(me, end) < 40 && !(roadLeft(r) > 80)) || timed && ((dD < 150 && still >= 30 && offRoad) || (dD < 120 && still >= 90) || (dD < 300 && still >= 180));
  if (!done) return false;
  const door = !r.trip && window.gpsHouses?.arriveText(), t = (window.gpsI18n ? gpsI18n.t('arrived') : 'You have arrived') + (door ? '. ' + door : ''); say(door && toldTurn(r.steps.at(-1).maneuver.location)?.now ? t.slice(0, t.length - door.length - 2) : t); toast(t, door ? 8000 : 5000); // the house was named a moment ago
  window.gpsWear?.arrived(r, door); S.parkAt = null; endRoute(); window.gpsParking?.arrived(r.dest); window.gpsDepot?.arrived(r.dest); return true;
}
/* Always ready before you need it: besides the route, the app keeps the other routes it found (up to 2) and,
   when a turn comes up, plans the trip as if you drove straight past it. Miss the turn or take another road that
   one of them follows, and the app switches to it at once, without waiting for a new route. */
async function planMissed() {
  if (window.gpsTruck?.rig()) return; // those quick guesses are for cars: a truck or a bus gets a new checked way
  const r = S.route, B = S.backup; if (!S.nav || !r || r.trip || r.stop || !B || B.busy || S.mode === 'plane' || bySched()) return;
  B.done = B.done || new Set();
  const me = [S.pos.lng, S.pos.lat];
  // the next two turns within 1.5 km, each planned once
  for (let k = S.stepIdx, n = 0; k < r.steps.length - 1 && n < 2; k++) {
    const st = r.steps[k], L = st.maneuver.location;
    if (hav(me, L) > 1500) break;
    if (!['turn', 'on ramp', 'off ramp', 'fork', 'end of road', 'continue'].includes(st.maneuver.type) || !/left|right/.test(st.maneuver.modifier || '')) continue;
    n++; if (B.done.has(k)) continue;
    // the way in to that turn, from the route itself
    const pc = r.steps[k - 1]?.geometry?.coordinates || []; let q = null;
    for (let i = pc.length - 1; i >= 0; i--) if (hav(pc[i], L) > 15) { q = pc[i]; break; }
    if (!q) { B.done.add(k); continue; }
    const brg = gBrg(q, L), kx = Math.cos(L[1] * Math.PI / 180) * 111320, a = brg * Math.PI / 180, P = [L[0] + Math.sin(a) * 60 / kx, L[1] + Math.cos(a) * 60 / 110540];
    B.done.add(k); B.busy = true;
    try {
      let j; const net = navigator.onLine;
      if (net) j = await (await fetch(`${ROUTER(S.mode)}${P[0]},${P[1]};${r.dest.lng},${r.dest.lat}?overview=full&geometries=geojson&steps=true&bearings=${Math.round(brg)},60;`)).json();
      else if (window.gpsOffline) j = await gpsOffline.route(P, [r.dest.lng, r.dest.lat], S.mode, brg, { quick: true });
      if (S.route === r && j?.code === 'Ok' && j.routes?.[0]) { const m = j.routes[0]; m.offline = !net; if (S.mode === 'car') window.gpsTraffic?.[net ? 'openRoad' : 'townTime']?.(m); m.geometry.coordinates.unshift(L); B.list = B.list.filter(x => x.step !== k).concat({ r: m, why: 'missed', step: k }); }
    } catch {} finally { B.busy = false; }
    return; // one request per tick
  }
}
/* The driver decides. Leaving the route is not a mistake to correct: the road just turned down, and turning back, now
   count as extra time (45 s the first time, 2½ min, then 5 min when the driver insists), so the new way goes on from
   the road being driven unless turning back is really much shorter. Forgotten 8 minutes after the last time. */
function leftRoute(r) {
  const now = Date.now(), o = S.left; if (o && now - o.at < 4000) return;
  const same = o && now - o.at < 48e4 && o.dest[0] === r.dest.lng && o.dest[1] === r.dest.lat, c = r.geometry.coordinates, gates = same ? o.gates.slice(-6) : [];
  if (!S.wrong) for (let i = S.routeIdx ?? c.length, d = 0, want = [60, 200]; i < c.length - 1 && want.length; i++) { d += gDist(c[i], c[i + 1]); if (d >= want[0]) { want.shift(); gates.push([...c[i + 1], gBrg(c[i], c[i + 1])]); } }
  const h = S.pos.hdg ?? course(); if (h != null && !isNaN(h)) gates.push([...(S.raw ? [S.raw.lng, S.raw.lat] : [S.pos.lng, S.pos.lat]), (h + 180) % 360]);
  S.left = { at: now, n: same ? o.n + 1 : 1, dest: [r.dest.lng, r.dest.lat], gates };
}
const refusing = dest => { const o = S.left; if (S.mode !== 'car' || !S.nav || !o || Date.now() - o.at > 48e4 || (dest && (o.dest[0] !== dest.lng || o.dest[1] !== dest.lat))) return null; return { gates: o.gates, n: o.n, pen: [45, 150, 300][Math.min(o.n, 3) - 1] }; };
window.gpsRefusing = refusing;
// seconds to add to a route that goes back to a road the driver has just refused (looked for in its first 6 km)
window.gpsBack = (c, dest) => {
  const o = refusing(dest); if (!o) return 0;
  for (let i = 1, d = 0; i < c.length && d < 6000; i++) { d += gDist(c[i - 1], c[i]); const b = gBrg(c[i - 1], c[i]); for (const g of o.gates) if (apart(b, g[2]) < 50 && Math.abs(g[1] - c[i][1]) < .02 && distToLine(g, [c[i - 1], c[i]]) < 22 && d > 25) return o.pen; }
  return 0;
};
function useBackup(me) {
  const B = S.backup; if (!B?.list?.length || S.pos.hdg == null) return false;
  const raw = S.raw ? [S.raw.lng, S.raw.lat] : me, tol = Math.max(20, Math.min(S.pos.acc || 0, 35));
  for (const c of B.list) {
    if ((S.left?.n || 0) > 1 && window.gpsBack(c.r.geometry.coordinates, S.route.dest)) continue; // the driver insists: no way back
    const g = c.r.geometry.coordinates; let bi = -1, bd = 1e9;
    for (let i = 0; i < g.length - 1; i++) { const d = distToLine(raw, [g[i], g[i + 1]]); if (d < bd) { bd = d; bi = i; } }
    if (bd > tol || bi < 0) continue;
    if ((S.pos.spd || 0) > 3 && Math.abs(((S.pos.hdg - gBrg(g[bi], g[bi + 1]) + 540) % 360) - 180) > 50) continue;
    const dest = S.route.dest, rest = B.list.filter(x => x !== c && x.why === 'alt');
    // a way kept ready was never asked about traffic. Without this mark the traffic watch skipped it for the rest of the trip (drive of 2026-12-31)
    if (S.mode === 'car' && !c.r.offline) c.r.traffic ||= { delay: 0, live: false, works: 0, features: [] };
    useRoute(c.r, null, dest); renderRoute($('rFrom').textContent);
    if (S.mode === 'car') { window.gpsTraffic?.show(c.r.traffic ? { traffic: { live: c.r.traffic.live }, routes: [c.r] } : null); window.gpsTraffic?.checkSoon(); }
    S.backup = { list: rest };
    // the step you are on: the first turn still ahead of you on this route
    const idxOf = p => { let b = 0, d = 1e9; g.forEach((q, i) => { const e = hav(q, p); if (e < d) { d = e; b = i; } }); return b; };
    let k = 1; while (k < S.route.steps.length - 1 && idxOf(S.route.steps[k].maneuver.location) <= bi) k++;
    S.stepIdx = k; S.spoken = {}; S.lastReroute = Date.now(); S.offCount = 0; showStep();
    const t = window.gpsI18n ? gpsI18n.t('rerouting') : 'Rerouting'; toast(t + ' ✓');
    return true;
  }
  return false;
}
/* How far along the route each turn is (metres), found in order so loops can't mix them up; null = not on the line. */
function turnsAt(R) {
  const c = R.geometry.coordinates, cum = R.cum || (R.cum = c.reduce((a, p, i) => (a.push(i ? a[i - 1] + gDist(c[i - 1], p) : 0), a), [])); let from = 0;
  return R.steps.map((s, k) => {
    const p = s.maneuver?.location; if (!p) return null;
    const near = k ? cum[from] + (R.steps[k - 1].distance || 0) * 1.3 + 200 : 2000; let bi = from, bd = 1e9;
    for (let i = from; i < c.length && cum[i] <= near; i++) { const d = gDist(c[i], p); if (d < bd) { bd = d; bi = i; } }
    if (bd > 25) return null; from = bi; return cum[bi];
  });
}
/* Has the car gone past this turn? true / false, or null when it can't be told (then the distance decides, as before).
   Waiting at the light 20-35 m before a turn is not past it, however weak the GPS fix is. */
function turnPassed(R, k) {
  if (S.mode !== 'car' || R.trip || !S.snapped || !S.snapPt || S.routeIdx == null || S.aside || R.steps[k]?.maneuver?.type === 'arrive') return null;
  const at = (R.turnAt || (R.turnAt = turnsAt(R)))[k]; if (at == null) return null;
  const on = R.cum[S.routeIdx] + gDist(R.geometry.coordinates[S.routeIdx], S.snapPt) - at;
  return on >= 3 && on < 150;
}
/* Metres left to turn k along the road. The straight line (d) cuts every bend, so a long highway looked shorter than it is. */
window.gpsToTurn = (R, k, d) => {
  const p = R.steps[k]?.maneuver?.location; if (d == null) d = p && S.pos ? hav([S.pos.lng, S.pos.lat], p) : 0;
  if (S.mode !== 'car' || R.trip || !S.snapped || !S.snapPt || S.routeIdx == null || S.aside) return d;
  const at = (R.turnAt || (R.turnAt = turnsAt(R)))[k]; if (at == null) return d;
  return Math.max(d, at - R.cum[S.routeIdx] - gDist(R.geometry.coordinates[S.routeIdx], S.snapPt));
};
function navTick() {
  const r = S.route; if (!r) return;
  const me = [S.pos.lng, S.pos.lat];
  const MD = { car: [60, 400, 35], bike: [30, 160, 35], foot: [15, 70, 30], transit: [40, 300, 150], train: [40, 300, 150], plane: [3000, 30000, 1e9] }[S.mode] || [60, 400, 35];
  if (!S.pos.est && !r.stop && arrivedCheck(me, r)) return;
  if (r.stop && !S.pos.est) { if (!(S.parkAt && hav(me, S.parkAt) < 12 && !(S.pos.spd > 1.5))) { S.parkAt = me; S.parkT = Date.now(); } stopTick(me, r); }
  const step = r.steps[S.stepIdx];
  if (step) {
    const d = step.maneuver.type === 'arrive' && !r.trip ? window.gpsToTurn(r, S.stepIdx) : hav(me, step.maneuver.location); // the end is as far as the road to it, not as the strip in the middle
    const hit = window.gpsModes?.reached?.(step, d) ?? turnPassed(r, S.stepIdx);
    if (hit ?? d < Math.max(S.mode === 'plane' && step.flight ? 3000 : S.mode === 'foot' ? 10 : 20, Math.min(S.pos.acc || 0, 35))) { // a poor fix (parking lot, garage) must not skip the next turn
      S.stepIdx = Math.min(S.stepIdx + 1, r.steps.length - 1); showStep(); return; }
    // Time to the turn: live speed, or the road's own average speed from the route when slow or unknown.
    const prev = r.steps[S.stepIdx - 1], vRoad = prev && prev.duration > 0 ? prev.distance / prev.duration : 13.9;
    const v = (S.pos.spd || 0) > 3 ? S.pos.spd * 0.7 + vRoad * 0.3 : vRoad, secs = d / Math.max(2, v);
    const nth = step.maneuver.type === 'end of road' ? 0 : skipCount(step, prev, d), /* the road ends there: no wrong street to take */ isExit = /ramp|exit/.test(step.maneuver.type) || !!step.exits || /motorway|trunk/.test(prev?.intersections?.[0]?.classes?.join() || '');
    const skip = nth ? (I0 => I0 ? I0.t('skip')(nth, isExit) : `Not the first ${isExit ? 'exit' : 'street'}: take the ${['', '', 'second', 'third', 'fourth'][nth]} one`)(window.gpsI18n) : '';
    S.toStep = { d, secs, skip };
    showStep(d);
    // Spoken: each turn at most three times, twice in town (Martin, 2026-12-31: "repeats too much, gives headache"):
    // far (a long road only: about 2 minutes before), near (about 20 s before, with the streets not to take), at the turn.
    // The card on the screen counts down in between. Going straight on is said once.
    const I = window.gpsI18n, inTxt = (w, t) => I ? I.t('in')(w, t) : `In ${w}, ${t}`, words = stepText(step).replace(/\s*;\s*/g, ', ');
    // said by voice.js, maybe a few seconds later: the words are made again then, with the distance left, or dropped if this turn is behind
    if (S.mode === 'car') MD[0] = Math.max(60, v * 4.5); // on a highway 60 m is gone before the sentence has begun
    const at = S.stepIdx, tell = (key, make) => { if (S.spoken[at + key]) return;
      const loc = step.maneuver.location, how = { turn: true, now: key === 'now', id: (key === 'now' ? 'now ' : 'soon ') + stepText(step), loc };
      if (wasHere(how.id, how.loc)) return; // a new route from the same spot, the same turn: already said
      S.spoken[at + key] = 1;
      const old = toldTurn(loc); if (old && old.words === words && (old[key] || key === 'far' && old.near)) return; // the route was planned again: same turn, already said
      say(() => { if (S.route !== r || S.stepIdx !== at) return ''; const left = hav([S.pos.lng, S.pos.lat], loc); if (key !== 'now' && left < MD[0]) return '';
        const t = make(left), o = toldTurn(loc, words); if (t) o[key] = Date.now(); return t; }, false, how, make(d)); };
    const sx = skip ? '. ' + skip : '';
    // at the end: which side of the street the house is on, and its number (houses.js)
    const last = step.maneuver.type === 'arrive' && !step.stop && !r.trip, door = last && window.gpsHouses?.arriveText() || '', dx = door ? '. ' + door : '';
    const car = S.mode === 'car', near = car ? Math.min(700, Math.max(200, v * 22)) : MD[1], told = toldTurn(step.maneuver.location);
    const ahead = car && !last && (step.maneuver.type === 'new name' || step.maneuver.type === 'merge' || /^(continue|notification)$/.test(step.maneuver.type) && /^(straight)?$/.test(step.maneuver.modifier || ''));
    if (d < MD[0]) { // the reminder has just been said: that was enough. Same for the end of the trip, "you have arrived" comes next
      if (told?.near && (ahead || last && !door || Date.now() - told.near < 9000)) S.spoken[at + 'now'] = 1; else tell('now', () => door || words); }
    else if (d < near) { if (!car || d > MD[0] + v * 3) tell('near', d => inTxt(fmtDist(d), words) + sx + dx); } // too close for both: the turn itself is said
    else if (S.mode === 'plane' || ahead) { /* flights: the progress card speaks, not turn reminders */ }
    else if (secs <= 125 && d > 1500) tell('far', () => inTxt(I ? I.t('min')(secs < 90 ? 1 : 2) : secs < 90 ? 'one minute' : '2 minutes', words));
    else if (secs <= 65 && d > 1000) tell('far', () => inTxt(I ? I.t('min')(1) : 'one minute', words));
  }
  if (S.pos.est) return; // a guessed position says nothing about leaving the route
  const off = distToLine(S.raw ? [S.raw.lng, S.raw.lat] : me, r.geometry.coordinates);
  // react fast: 2 fixes off the route (about 2 s) trigger a new route. Driving away from the route (another street,
  // a missed turn) counts double as soon as the car is 15 m off and its heading leaves the route's direction.
  const away = S.mode === 'car' && (S.pos.spd || 0) > 4 && S.pos.hdg != null && off > 15 && (() => {
    const c = r.geometry.coordinates, i = Math.max(0, Math.min(c.length - 2, S.routeIdx ?? 0)), rb = gBrg(c[i], c[i + 1]);
    return Math.abs(((S.pos.hdg - rb + 540) % 360) - 180) > 50; })();
  S.offCount = off > Math.max(S.mode === 'car' ? 25 : MD[2], S.pos.acc * 1.3) ? S.offCount + 1 + (away ? 1 : 0) : away ? S.offCount + 1 : 0;
  // going the opposite way on the route's own street: never "off" the route, so it asks for a new one here
  // (again after 5 s, 10 s, 20 s... if there is no other way than turning round)
  const against = S.wrong && (S.pos.spd || 0) > 1.5; if (against) S.offCount = 2; else if (!S.wrong) S.wrongTry = 0;
  const wait = against ? Math.min(60000, 5000 * 2 ** (S.wrongTry || 0)) : bySched() ? 60000 : S.mode === 'car' ? 3000 : 5000;
  window.gpsModes?.tick(me);
  const nearEnd = hav(me, [r.dest.lng, r.dest.lat]) < 200 && !((S.pos.spd || 0) > 3); // looking for a spot by the destination: no new route
  const atStop = r.stop && hav(me, [r.stop.lng, r.stop.lat]) < 200 && !((S.pos.spd || 0) > 3); // looking for a spot or a pump
  planMissed();
  // Standing still, the GPS wanders by itself: the same place needs one new route, not one every 3 s. The next one is for a
  // car that has really gone somewhere. A plan that failed (no signal) is tried again, less and less often.
  const slow = !((S.pos.spd || 0) > 3); if (slow && wasHere('reroute')) return;
  if (S.offCount >= 2 && !nearEnd && S.mode === 'car' && !(slow && S.rrFail)) leftRoute(r); // trying again is not leaving again
  if (S.offCount >= 2 && !nearEnd && !r.stop && useBackup(me)) { markHere('reroute'); return; }
  if (S.offCount >= 2 && !nearEnd && !atStop && Date.now() - S.lastReroute > (slow ? Math.min(60000, wait * 2 ** (S.rrFail || 0)) : wait)) {
    if (against) S.wrongTry = (S.wrongTry || 0) + 1;
    S.lastReroute = Date.now(); S.offCount = 0; { const t = (refusing(r.dest)?.n || 0) > 1 ? gpsL('OK, going your way', 'D’accord, on suit votre chemin') : window.gpsI18n ? gpsI18n.t('rerouting') : 'Rerouting'; toast(t + '…'); say(t, false, { turn: true }); }
    if (r.stop) r.stop.miss = (r.stop.miss || 0) + 1;
    markHere('reroute');
    routeTo(r.dest, true).then(ok => {
      if (ok === false || !S.route) return;
      if (S.route === r) { S.rrFail = (S.rrFail || 0) + 1; leaveHere('reroute'); return; } // no new route came: the old one goes on where it was
      S.rrFail = 0; S.stepIdx = 1; S.spoken = {}; showStep();
    });
  }
}
/* What was said about a turn, by where it is, so that a new plan of the same trip doesn't say it all again (4 minutes). */
const TOLD = [];
function toldTurn(loc, words) {
  for (let i = TOLD.length - 1; i >= 0; i--) if (Date.now() - TOLD[i].t > 240e3) TOLD.splice(i, 1);
  let o = TOLD.find(x => hav(x.loc, loc) < 25 && (words == null || x.words === words)); if (!o && words != null) TOLD.push(o = { loc, words });
  if (o && words != null) o.t = Date.now(); return o;
}
/* What was already said or done at this very place. Stuck in traffic, at a light or parked, nothing is said twice, whatever
   asks for it. An entry is forgotten once the car is really away from there: two fixes in a row farther than `far` metres
   (or twice the GPS error, when that is more) with a measured speed to match, so a position that wanders does not count as driving. */
const HERE = [];
function wasHere(id, loc, by) { return HERE.some(h => h.id === id && !(by && h.by === by) && (!loc || !h.loc || hav(h.loc, loc) < 30)); }
function markHere(id, { loc = null, far = S.mode === 'foot' ? 30 : 60, by = null } = {}) {
  if (S.pos && !(by && HERE.some(h => h.by === by))) HERE.push({ id, loc, far, by, at: [S.pos.lng, S.pos.lat], out: 0, run: 0 });
}
function leaveHere(id) { for (let i = HERE.length - 1; i >= 0; i--) if (HERE[i].id === id) HERE.splice(i, 1); }
function hereTick() {
  const me = [S.pos.lng, S.pos.lat], now = Date.now(), v = S.pos.spd, dt = Math.min(10, (now - (hereTick.t || now)) / 1000); hereTick.t = now;
  const go = v == null ? 1e9 : v > (S.mode === 'foot' ? 0.6 : 1) ? v * dt : 0; // no speed from this device: the distance alone decides
  for (let i = HERE.length - 1; i >= 0; i--) { const h = HERE[i]; h.run += go; h.out = h.run > h.far / 2 && hav(me, h.at) > Math.max(h.far, 2 * (S.pos.acc || 0)) ? h.out + 1 : 0; if (h.out >= 2) HERE.splice(i, 1); }
}
// the same news with another distance, time or speed is the same news
const sameWords = t => String(t).replace(/\d[\d.,\s]*(km\/h|mph|km|mi|min\w*|m|ft|h|kilom[a-zè]+|miles?)(?!\w)/gi, '#');
/* Everything spoken goes through here, then waits its turn in voice.js. text may be a function (see tell); shown = the same words as of now */
function say(text, force, how, shown) {
  if (force) return gpsVoice.say(text, { ...how, force: true });
  const id = how?.id || sameWords(shown || text), loc = how?.loc, mark = { loc, far: how?.far, by: {} };
  if (wasHere(id, loc)) return;
  window.gpsWatch?.alert(shown || text); // the same words on your watch, with a buzz
  if (!S.voice) return markHere(id, mark);
  // marked when it is really said: a sentence dropped while waiting its turn was not heard
  gpsVoice.say(() => { if (wasHere(id, loc, mark.by)) return ''; const t = typeof text === 'function' ? text() : text; if (t) markHere(id, mark); return t; }, { ...how, size: String(shown || text).length });
}
gpsVoice.use({
  speak(text, done) {
    const lang = window.gpsI18n ? gpsI18n.tts() : (navigator.language || 'en-US'), rate = store.get('voiceRate', 1), pick = store.get('voiceName', '');
    // installed Android app: the phone's own voice (Android's web view has no speechSynthesis); it answers in __mbVoice
    if (window.MBVoice) { try { MBVoice.speak(text, lang, pick === 'm' ? 'm' : 'f', pick === 'm' ? 0.9 : 1, rate, 1); } catch { done(); } return; }
    if (!('speechSynthesis' in window)) return done();
    try {
      const u = this.u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = rate; // kept in this.u: Chrome forgets the end of one nobody holds
      const v = speechSynthesis.getVoices().find(x => x.voiceURI === pick) || bestVoice(lang); if (v) u.voice = v;
      u.onend = u.onerror = done;
      speechSynthesis.speak(u);
    } catch { done(); }
  },
  stop() { try { window.MBVoice ? MBVoice.stop() : speechSynthesis.cancel(); } catch {} }
});
// the most natural voice the device has for a language: neural/online voices first, then the exact region
function bestVoice(lang) {
  const vs = (window.speechSynthesis?.getVoices() || []).filter(v => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
  const score = v => (/natural|neural|online|premium|enhanced|google/i.test(v.name) ? 4 : 0) + (v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 2 : 0) + (v.localService ? 0 : 1);
  return vs.sort((a, b) => score(b) - score(a))[0] || null;
}
/* Language and voice settings */
function fillVoices() {
  const sel = $('optVoiceName'), lang = window.gpsI18n ? gpsI18n.tts() : 'en-US', pick = store.get('voiceName', '');
  let opts;
  if (window.MBVoice) opts = [['f', gpsL('Female', 'Féminine')], ['m', gpsL('Male', 'Masculine')]];
  else {
    const vs = (window.speechSynthesis?.getVoices() || []).filter(v => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2)));
    opts = [['', gpsL('Best available', 'La meilleure disponible')], ...vs.map(v => [v.voiceURI, `${v.name.replace(/^(Microsoft|Google)\s*/, '').replace(/\s*-\s*.*$/, '')} (${v.lang})`])];
  }
  sel.innerHTML = opts.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('');
  sel.value = opts.some(o => o[0] === pick) ? pick : opts[0][0];
}
if (window.gpsI18n) {
  $('optLang').innerHTML = gpsI18n.langs.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  $('optLang').value = gpsI18n.lang;
  $('optLang').addEventListener('change', e => {
    gpsI18n.lang = e.target.value; store.set('voiceName', window.MBVoice ? store.get('voiceName', 'f') : ''); fillVoices();
    if (S.route || (!navigator.onLine && !window.MBVoice && !navigator.serviceWorker?.controller)) {
      // a trip is open: its card changes at once, the panels follow when the trip is over
      if (S.route) { langDirty = true; renderRoute(gpsRelabel($('rFrom').textContent)); if (S.nav) showStep(); }
      say(gpsI18n.t('test'), true); return;
    }
    // every panel, card and map name is made again in the new language
    try { sessionStorage.setItem('gpsos.lang', '1'); } catch {}
    location.reload();
  });
  try {
    if (sessionStorage.getItem('gpsos.lang')) { sessionStorage.removeItem('gpsos.lang');
      setTimeout(() => { $('layerMenu').hidden = false; $('voiceBox').scrollIntoView({ block: 'center' }); say(gpsI18n.t('test'), true); }, 900); }
  } catch {}
}
$('optVoiceName').addEventListener('change', e => { store.set('voiceName', e.target.value); say(window.gpsI18n ? gpsI18n.t('test') : 'Voice test', true); });
$('optRate').value = store.get('voiceRate', 1);
$('optRate').addEventListener('change', e => { store.set('voiceRate', +e.target.value); say(window.gpsI18n ? gpsI18n.t('test') : 'Voice test', true); });
$('btnTestVoice').addEventListener('click', () => say(window.gpsI18n ? gpsI18n.t('test') : 'Voice test', true));
fillVoices(); window.speechSynthesis?.addEventListener?.('voiceschanged', fillVoices);

/* ---------- sheet (phone) ---------- */
$('grip').addEventListener('click', () => $('sheet').classList.toggle('min'));
{ // swipe up anywhere on the folded card opens it, swipe down on the handle folds it
  const sheet = $('sheet'); let y0 = null, grip = false;
  sheet.addEventListener('touchstart', e => { y0 = e.touches.length === 1 ? e.touches[0].clientY : null; grip = e.target === $('grip'); }, { passive: true });
  sheet.addEventListener('touchend', e => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0; y0 = null;
    if (dy < -25 && sheet.classList.contains('min')) sheet.classList.remove('min');
    else if (dy > 25 && grip) sheet.classList.add('min');
  }, { passive: true });
  sheet.addEventListener('touchcancel', () => { y0 = null; }, { passive: true });
}

let deferredInstall = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('btnInstall').hidden = false; });
$('btnInstall').addEventListener('click', async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $('btnInstall').hidden = true; });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // a new version takes over as soon as it is downloaded: reload once right away (or as soon as a trip ends),
  // so a fix is live on the first open instead of the second
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  const swap = () => { if (reloaded) return; if (onRoad()) return setTimeout(swap, 5000); reloaded = true; location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) swap(); });
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
}

/* Start locating straight away if permission was already given. */
// (the Android app's web view often can't answer the permission question, so a past success counts too)
if (store.get('locOk', false)) startLocation();
else navigator.permissions?.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted') startLocation(); }).catch(() => {});
window.showStep = showStep; // depot.js calls it
})();

/* The round buttons on the right never run into the bottom card: when the card is up, their column gets only the
   room above it and the extra buttons move into a second column to the left (they used to cover the address and
   the accuracy badge on phones). */
(function fitTools() {
  const tools = document.getElementById('tools'), sheet = document.getElementById('sheet');
  if (!tools || !sheet) return;
  const safari = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|CriOS|Android/.test(navigator.userAgent) || /iPhone|iPad/.test(navigator.userAgent);
  let last = '';
  const fit = () => {
    if (document.body.classList.contains('hudOn')) { if (last) { tools.style.maxHeight = tools.style.height = ''; last = ''; } return; }
    const r = sheet.getBoundingClientRect(), vis = !sheet.hidden && r.height > 0 && r.top < innerHeight - 4;
    const top = tools.getBoundingClientRect().top, room = vis ? Math.max(120, r.top - top - 10) : 0;
    tools.classList.toggle('tight', !!room && room < 280 && innerHeight > 500); // short phones: five smaller buttons in the first column, so that the second stays under the places row
    const v = room ? room + 'px' : '';
    if (v !== last) { tools.style.maxHeight = v; last = v; }
    // Safari: with two columns it needs the height itself, or the second one starts at the top, over the places row
    if (!safari) return;
    const xs = new Set(); for (const b of tools.children) if (b.offsetWidth) xs.add(b.offsetLeft);
    const h = v && xs.size > 1 ? v : ''; if (tools.style.height !== h) tools.style.height = h;
  };
  addEventListener('resize', fit); setInterval(fit, 600); fit();
})();
