// Minimal Service Worker for Flake PWA installability
// IMPORTANT: Never intercept cross-origin media (R2 videos/images), Range requests, or APIs —
// intercepting cross-origin media / 206 Range requests in a Service Worker causes broken
// images ([?]) and MEDIA_ERR_SRC_NOT_SUPPORTED on iOS Safari / WKWebView.
const CACHE_NAME = "flake-shell-v70-no-media-sw-intercept";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(["/icons/icon-192.png"]))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (req.headers.has("range")) return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;
  if (
    req.destination === "video" ||
    req.destination === "audio" ||
    req.destination === "image"
  ) {
    return;
  }

  // Only provide offline fallback for same-origin document navigations
  if (req.mode !== "navigate") return;

  event.respondWith(
    fetch(req).catch(async () => {
      const cached = await caches.match(req);
      return cached || Response.error();
    })
  );
});
