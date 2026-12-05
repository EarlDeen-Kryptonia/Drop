/* DROP web app service worker. Scope: /app/.
 * - Pages and the app's own files: network first, so a new release shows up at once; the saved copy is used offline.
 * - Brand pictures and fonts: saved copy first.
 * - Never touches /api/, maps, payments or anything from another site, and never saves a signed-in page's data. */
var VERSION = "drop-app-v1";
var SHELL = ["/app/offline.html", "/app/app.css", "/app/pwa.js", "/assets/logo-light.png", "/assets/favicon-192.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () { /* one missing file must not block install */ }); }));
  }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("drop-app-") === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// The page asks for the waiting worker to take over when the person taps "Refresh".
self.addEventListener("message", function (e) { if (e.data === "skip-waiting") self.skipWaiting(); });

function networkFirst(req, fallbackUrl) {
  return fetch(req).then(function (res) {
    if (res && res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(req, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(req).then(function (hit) { return hit || (fallbackUrl ? caches.match(fallbackUrl) : Response.error()); });
  });
}

function cacheFirst(req) {
  return caches.match(req).then(function (hit) {
    return hit || fetch(req).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(VERSION).then(function (c) { c.put(req, copy); }); }
      return res;
    });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;           // maps, fonts CDNs, payments
  if (url.pathname.indexOf("/api/") === 0 && url.pathname.indexOf("/api/brand/icons/") !== 0) return; // live data is never cached
  if (url.pathname === "/app/sw.js") return;

  if (req.mode === "navigate") { e.respondWith(networkFirst(req, "/app/offline.html")); return; }
  if (url.pathname.indexOf("/app/") === 0) { e.respondWith(networkFirst(req)); return; }
  if (url.pathname.indexOf("/assets/") === 0 || url.pathname.indexOf("/api/brand/icons/") === 0) { e.respondWith(cacheFirst(req)); return; }
});
