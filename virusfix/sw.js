// VirusFix OS on the web: works offline, always prefers the newest version when online.
const C = "virusfix-5", FILES = ["./", "index.html", "style.css", "words.js", "vpn-ui.js", "vpn.css", "app.js", "team.js", "account.js", "account.css", "account-config.js", "privacy.html", "privacy.js", "engine/rules.js", "engine/engine.js", "engine/stalkerware.js", "engine/threats.js", "sig/signatures.bin", "manifest.webmanifest", "icon-192.png"];
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(FILES))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith("virusfix-") && x !== C).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith(new URL("./", location).pathname)) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const k = r.clone(); caches.open(C).then((c) => c.put(e.request, k)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
