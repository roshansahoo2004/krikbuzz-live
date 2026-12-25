// Replaced at build time. Only the exact same-origin, versioned app shell is cached.
const cacheName = "krikbuzz-shell-__VERSION__";
const files = ["__FILES__"];
const sw = globalThis;
sw.addEventListener("install", (event) => {
  event.waitUntil(
    sw.caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(
          files.map(
            (path) =>
              new sw.Request(path, { cache: "reload", credentials: "omit" }),
          ),
        ),
      ),
  );
});
sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await sw.caches.keys())
        if (key.startsWith("krikbuzz-shell-") && key !== cacheName)
          await sw.caches.delete(key);
      await sw.clients.claim();
    })(),
  );
});
sw.addEventListener("message", (event) => {
  if (event.data === "apply-update") event.waitUntil(sw.skipWaiting());
});
sw.addEventListener("fetch", (event) => {
  const r = event.request,
    url = new sw.URL(r.url);
  if (
    r.method !== "GET" ||
    url.origin !== sw.location.origin ||
    r.headers.has("authorization") ||
    url.search
  )
    return;
  const file = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!files.includes(file)) return;
  event.respondWith(
    sw.caches
      .open(cacheName)
      .then(async (cache) => (await cache.match(file)) ?? sw.fetch(r)),
  );
});
sw.addEventListener("push", (event) => {
  const n = event.data?.json();
  if (
    !n ||
    typeof n.title !== "string" ||
    typeof n.body !== "string" ||
    !/^(demo-[0-9]+|test)$/.test(n.tag) ||
    n.expires < Date.now()
  )
    return;
  event.waitUntil(
    sw.registration.showNotification(n.title, {
      body: n.body,
      tag: n.tag,
      icon: "/icon-192.png",
      renotify: false,
    }),
  );
});
sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const target = new sw.URL("/#live", sw.location.origin).href;
      for (const client of await sw.clients.matchAll({ type: "window" })) {
        if (new sw.URL(client.url).pathname !== "/") continue;
        client.postMessage("show-match");
        return client.focus();
      }
      return sw.clients.openWindow(target);
    })(),
  );
});
