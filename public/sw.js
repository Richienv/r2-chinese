/* Yulu Service Worker — Network-First HTML/API (never stale on iPhone PWA) + VAPID Web Push */

const VERSION = "v4-yulu-push-sin1";
const STATIC_CACHE = `yulu-static-${VERSION}`;
const SHELL_CACHE = `yulu-shell-${VERSION}`;

const SHELL_ASSETS = [
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL_ASSETS.map((u) => cache.add(u).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith("yulu-") &&
                key !== STATIC_CACHE &&
                key !== SHELL_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting" || event.data?.type === "skip-waiting") {
    self.skipWaiting();
  }
});

function isImmutableAsset(url) {
  if (url.origin !== self.location.origin) return false;
  return (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/beasts/") ||
    url.pathname.startsWith("/icons/")
  );
}

async function cacheFirstStatic(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(STATIC_CACHE);
    void cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function networkFirstNavigation(request) {
  try {
    const fresh = await fetch(request, { cache: "no-store" });
    if (fresh && fresh.ok && (fresh.headers.get("content-type") || "").includes("text/html")) {
      const cache = await caches.open(SHELL_CACHE);
      void cache.put("/index.html", fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch {
    const cached = (await caches.match("/index.html")) || (await caches.match("/"));
    if (cached) return cached;
    return new Response("Offline — buka kembali saat terhubung internet.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept /api/* or /study-music/* (music uses dedicated smart cache in studyMusicCache.ts)
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/api/") || url.pathname.startsWith("/study-music/"))
  ) {
    return;
  }

  if (isImmutableAsset(url)) {
    event.respondWith(cacheFirstStatic(request));
    return;
  }

  // Always network-first for HTML navigations so iPhone Home Screen PWA never gets stuck on old builds
  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
  }
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }
  const title = payload.title || "Yulu · Ruang Berdua";
  const targetUrl = payload.url || (payload.data && payload.data.url) || "/?tab=couple";
  const options = {
    body: payload.body || "Ada panggilan manis dari pasanganmu ✨",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: payload.tag || "yulu-couple",
    renotify: true,
    data: { ...(payload.data || {}), url: targetUrl },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || "/?tab=couple";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientsArr) => {
        const targetAbs = new URL(targetUrl, self.location.origin).href;
        for (const client of clientsArr) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            return client.focus().then((focused) => {
              if (focused && "navigate" in focused && focused.url !== targetAbs) {
                return focused.navigate(targetAbs).catch(() => focused);
              }
              return focused;
            });
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetAbs);
        }
        return undefined;
      }),
  );
});
