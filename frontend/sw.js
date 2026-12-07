/* Till Service Worker — Offline App-Shell Cache (Never caches /api/v1/* data) */
const CACHE_NAME = "till-shell-v1";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/login.html",
  "/customer-display.html",
  "/manifest.webmanifest",
  "/css/tokens.css",
  "/css/base.css",
  "/css/components.css",
  "/css/print-80mm.css",
  "/css/themes/light.css",
  "/css/themes/dark.css",
  "/js/app.js",
  "/js/login.js",
  "/js/core/api.js",
  "/js/core/db.js",
  "/js/core/sync.js",
  "/js/core/store.js",
  "/js/core/router.js",
  "/js/core/i18n.js",
  "/js/core/permissions.js",
  "/js/core/utils.js",
  "/js/components/dialog.js",
  "/js/components/table.js",
  "/js/components/toast.js",
  "/js/components/keypad.js",
  "/js/components/chart.js",
  "/js/components/scanner.js",
  "/js/modules/sell/index.js",
  "/js/modules/hospitality/index.js",
  "/js/modules/pharmacy/index.js",
  "/js/modules/services/index.js",
  "/js/modules/inventory/index.js",
  "/js/modules/purchasing/index.js",
  "/js/modules/customers/index.js",
  "/js/modules/reports/index.js",
  "/js/modules/settings/index.js",
  "/js/modules/users/index.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept API mutations or read endpoints in Service Worker Cache Storage.
  if (request.method !== "GET" || url.pathname.startsWith("/api/")) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((networkRes) => {
        if (networkRes && networkRes.ok && url.origin === self.location.origin) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return networkRes;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match("/index.html")))
  );
});
