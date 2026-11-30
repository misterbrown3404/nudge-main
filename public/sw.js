const CACHE_NAME = "nudge-shell-v3";
const OFFLINE_URL = "/offline.html";
const STATIC_PREFIXES = ["/_next/static/", "/icons/"];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.add(OFFLINE_URL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("nudge-shell-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname === "/admin" || url.pathname.startsWith("/admin/") || url.pathname === "/api" || url.pathname.startsWith("/api/") || url.search) return;

  if (request.mode === "navigate") {
    const networkResponse = fetch(request);
    event.respondWith(networkResponse.catch(async () => (await caches.match(request)) || (await caches.match(OFFLINE_URL))));
    event.waitUntil(networkResponse.then(response => {
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return undefined;
      const copy = response.clone();
      return caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
    }).catch(error => console.error("Nudge could not cache the static app shell.", error)));
    return;
  }

  if (STATIC_PREFIXES.some(prefix => url.pathname.startsWith(prefix))) {
    const cachedResponse = caches.match(request);
    const networkResponse = fetch(request);
    event.respondWith(cachedResponse.then(cached => cached || networkResponse));
    event.waitUntil(networkResponse.then(response => {
      if (!response.ok) return undefined;
      const copy = response.clone();
      return caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
    }).catch(error => console.error("Nudge could not cache a static app asset.", error)));
  }
});

self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let data = {};
    try { data = event.data?.json() || {}; } catch { /* Use the safe default notification. */ }
    await self.registration.showNotification("Nudge reviewer reminder", {
      body: typeof data.body === "string" ? data.body.slice(0, 180) : "A check-in is waiting for your review. Open Nudge to review it.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: typeof data.tag === "string" ? data.tag.slice(0, 100) : "nudge-review-reminder",
      renotify: false,
      data: { url: "/dashboard/" },
    });
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      if ("focus" in client) { await client.focus(); if ("navigate" in client) await client.navigate("/dashboard/"); return; }
    }
    await self.clients.openWindow("/dashboard/");
  })());
});
