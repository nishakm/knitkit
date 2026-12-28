// Offline support: use the newest files when there is a connection, and the saved copy when there isn't.
// Bump VERSION when files are added to or removed from SHELL.
const VERSION = "v5";
const PATIENCE = 4000; // on a very slow connection, open the saved copy after this many ms
const CACHE = `knit-helper-${VERSION}`;
const SHELL = [
  "./", "styles.css", "manifest.webmanifest",
  "js/app.js", "js/account.js", "js/api.js", "js/sync.js", "js/records.js", "js/store.js", "js/stitches.js", "js/calculators.js",
  "data/stitches.json", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  // "reload" skips the browser's own cache, which may still hold the previous version.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Versions up to v4 opened the saved copy first, so the page on screen is out of date: reload it once.
    if (old.some((k) => /^knit-helper-v[1-4]$/.test(k))) {
      for (const page of await self.clients.matchAll({ type: "window" })) page.navigate(page.url).catch(() => {});
    }
  })());
});

async function newest(request) {
  const saved = await caches.match(request);
  const fresh = fetch(request, { cache: "no-cache" }).then(async (res) => {
    if (res.ok) {
      const copy = res.clone();
      await caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {}); // a full disk mustn't block the page
    }
    return res;
  });
  if (!saved) return fresh;
  const slow = new Promise((resolve) => setTimeout(resolve, PATIENCE, saved));
  // A server error also falls back to the saved copy.
  return Promise.race([fresh.then((res) => (res.status >= 500 ? saved : res), () => saved), slow]);
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Account data must always come from the server, never from the saved copy.
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(newest(e.request));
});
