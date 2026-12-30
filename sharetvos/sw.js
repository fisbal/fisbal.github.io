/**
 * Plays a film that is still arriving from the other people in the room. The page keeps the pieces (js/files.js);
 * the video asks for any part of it at own/<file>/<size>/<type>, and gets it as soon as the page has it.
 * Nothing else goes through here, and nothing is cached: the app itself always comes fresh from the site.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const m = new URL(e.request.url).pathname.match(/\/own\/([0-9a-f]{16})\/(\d+)\/([\w%.+-]+)$/);
  if (m) e.respondWith(part(e, m[1], Number(m[2]), decodeURIComponent(m[3])));
});

async function part(e, file, size, type) {
  const page = await self.clients.get(e.clientId);
  const r = e.request.headers.get('range')?.match(/bytes=(\d+)-(\d*)/);
  const start = r ? Number(r[1]) : 0;
  if (!page || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  const end = r?.[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
  const { port1, port2 } = new MessageChannel();
  const data = await new Promise((ok) => {
    port1.onmessage = (x) => ok(x.data);
    page.postMessage({ t: 'part', file, start, end }, [port2]);
  });
  port1.close();
  if (!data) return new Response(null, { status: 404 });
  // Less than was asked for is allowed: the video comes back for the rest.
  return new Response(data, {
    status: 206,
    headers: { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-length': String(data.byteLength), 'content-range': `bytes ${start}-${start + data.byteLength - 1}/${size}` },
  });
}
