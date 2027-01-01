/* GPS OS service worker: app shell offline + map tile cache (stale-while-revalidate). */
const SHELL = 'gpsos-shell-v191', TILES = 'gpsos-tiles-v1', MAX_TILES = 20000;
const SHELL_FILES = ['./', 'index.html', 'maplibre-gl.css', 'style.css', 'packs.js', 'pack-worker.js', 'worldmap.js', 'city.js', 'kerbs.js', 'world/city/index.json', 'world/countries.json', 'world/streets.json', 'world/signs.pack', 'world/lanes.pack', 'world/trees.pack', 'world/lots.pack', 'lanes.js', 'lanecam.js', 'lanecam/see.js', 'perf.js', 'turnview.js', 'voice.js', 'water.js', 'water.png', 'nature.js', 'nature/trees.webp', 'nature/grass.webp', 'nature/forest.webp', 'app.js', 'offline.js', 'navui.js', 'freedrive.js', 'guide.js', 'scout.js', 'signs.js', 'lots.js', 'roads3d.js', 'bridges.js', 'clipper.js', 'share.js', 'privacy.html', 'speeds.js', 'buses.js', 'roadinfo.js', 'traffic.js', 'parking.js', 'carphone.js', 'world/park-mtl.pack', 'world/park-ca.pack', 'world/park-cities.pack', 'world/stations.pack', 'ev.js', 'world/ev-ca.pack', 'world/ev-prices.json', 'tools.js', 'trucklaw.js', 'truck.js', 'world/truck-ca.pack', 'modes.js', 'train.js', 'depot.js', 'takeoff.js', 'trains.js', 'safety.js', 'places.js', 'watch.js', 'hear.js', 'wear.js', 'wake.js', 'weather.js', 'houses.js', 'houses-worker.js', 'airports.json', 'i18n.js', 'compat.js', 'fflate.js', 'away.js', 'satgps.js', 'drivelog.js', 'router-worker.js', 'car3d.js', 'manifest.webmanifest', 'icons/apple-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'three/three.module.js', 'three/three.core.js', 'three/addons/loaders/GLTFLoader.js', 'three/addons/loaders/DRACOLoader.js', 'three/addons/utils/BufferGeometryUtils.js', 'three/addons/utils/SkeletonUtils.js', 'three/addons/environments/RoomEnvironment.js', 'three/addons/draco/draco_wasm_wrapper.js', 'three/addons/draco/draco_decoder.wasm', 'models/ferrari.glb', 'models/ferrari-lite.glb', 'models/jeep-lite.glb', 'models/gwagon.glb', 'models/porsche.glb', 'models/mustang.glb', 'models/sedan.glb', 'models/electric.glb', 'models/mini.glb', 'models/suv.glb', 'models/van.glb', 'models/jeep.glb', 'models/pickup.glb', 'models/citybus.glb', 'models/schoolbus.glb', 'models/boxtruck.glb', 'models/bigtruck.glb', 'models/trailer.glb', 'models/walker.glb', 'models/train.glb', 'models/coach.glb', 'models/railcar.glb', 'models/railcar-mid.glb', 'models/plane.glb', 'models/plane-top.png', 'models/ferrari_ao.png',
  ...['sport','porsche','mustang','sedan','electric','mini','concept','gclass','jeep','suv','van','pickup','taxi','police','bus','boxtruck','bigtruck','holo'].flatMap(k => ['', '-w', '-b'].map(x => `models/thumbs/${k}${x}.webp`)), 'models/thumbs/school.webp', // first colour, and white and black to mix any other
  'https://unpkg.com/maplibre-gl@5.24.1/dist/maplibre-gl.js'];
const TILE_HOSTS = ['tiles.openfreemap.org', 'tiles.maps.eox.at', 's3.amazonaws.com', 'fonts.gstatic.com', 'fonts.googleapis.com'];

self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  const keep = k => [SHELL, TILES].includes(k) || k.startsWith('gpsos-area-') || k === 'gpsos-offline-base' || k === 'gpsos-packs' || k === 'gpsos-houses' || k === 'gpsos-signs' || k === 'gpsos-ev' || k === 'gpsos-park' || k === 'gpsos-hear';
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => !keep(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// OpenFreeMap puts a weekly version in tile paths: store and look up tiles under a stable key.
const canon = u => u.replace(/^(https:\/\/tiles\.openfreemap\.org\/planet)\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '$1/_/$2');
let writes = 0;
async function trim() {
  const c = await caches.open(TILES), keys = await c.keys();
  if (keys.length > MAX_TILES) for (const k of keys.slice(0, keys.length - MAX_TILES)) await c.delete(k);
}
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.searchParams.has('gpsos-dl')) return; // offline-area downloads are stored by the page itself
  if (TILE_HOSTS.includes(url.hostname)) {
    const key = canon(req.url);
    e.respondWith((async () => {
      const hit = await caches.match(key); // saved areas first, then the rolling tile cache
      // A saved-area tile older than a day is shown at once and quietly refreshed in its area,
      // so being online keeps the offline maps up to date.
      const area = hit?.headers.get('x-gpsos-area');
      if (area && Date.now() - +(hit.headers.get('x-gpsos-saved') || 0) > 864e5) {
        e.waitUntil(fetch(req).then(async r => {
          if (!r.ok) return; const buf = await r.arrayBuffer();
          await (await caches.open('gpsos-area-' + area)).put(key, new Response(buf, { headers: { 'Content-Type': r.headers.get('Content-Type') || '', 'x-gpsos-area': area, 'x-gpsos-saved': String(Date.now()) } }));
        }).catch(() => {}));
        return hit;
      }
      if (area) return hit;
      const net = fetch(req).then(r => {
        if (r.ok) { const copy = r.clone(); caches.open(TILES).then(c => c.put(key, copy)); if (++writes % 200 === 0) trim(); }
        return r;
      }).catch(() => hit || Response.error());
      return hit || net;
    })());
    return;
  }
  if (url.pathname.endsWith('/world.pack')) return; // kept by worldmap.js, no second copy here
  if (url.origin === location.origin || url.hostname === 'unpkg.com') {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => {
      let kept = null; // copied before the page starts to read it: big files (the cities) were never kept for offline use
      const net = fetch(req).then(r => { if (r.ok) { const copy = r.clone(); kept = caches.open(SHELL).then(c => c.put(req, copy)); } return r; }).catch(() => hit);
      e.waitUntil(net.then(() => kept).catch(() => {}));
      return hit || net;
    }));
  }
});
// tapping the live card (phone or watch) brings the app back
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow('./')));
});
