// Rice Ops M10 — the installable app's service worker.
// * The app screens (pages, scripts, styles, fonts, icons) are cached so the app opens
//   with a weak or no signal.
// * API calls are NEVER cached or replayed here: signed steps go through the app's own
//   queue (with an Idempotency-Key), so the server decides, once, what happened.
// * The one exception: product pictures (/public/product-photo/<key>). Each key is a new
//   picture that never changes, so it is kept for good and the POS buttons show it offline.
const CACHE = "tindahan-v2";
// Product pictures live apart from the screens, so a new app version never throws them away.
const PHOTOS = "tindahan-photos-v1";
const SHELL = ["/admin/dashboard", "/admin/login", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];
// A sleeping beta server takes 30 s or more to answer the first page. Past this wait the
// saved copy of the screen opens instead, and the fresh copy is still saved for next time.
const PAGE_WAIT_MS = 3000;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => undefined).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PHOTOS).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// 2026-12-01 — save the whole app ahead, not screen by screen. The page sends the list of this
// build's files (/api/app-files) each time it opens online with a new version. Every file not
// saved yet is fetched and kept; then the pages are saved again so they match these files, and
// files of older builds are thrown away. Answers { ok, saved, failed } on the message port.
const AHEAD_AT_ONCE = 4;
async function saveAhead(files) {
  const cache = await caches.open(CACHE);
  const want = files.filter((f) => typeof f === "string" && f.startsWith("/_next/static/"));
  let saved = 0, failed = 0;
  const queue = want.slice();
  const work = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      try {
        if (await cache.match(f)) continue;
        const res = await fetch(f, { cache: "no-cache" });
        if (!res.ok) { failed++; continue; }
        await cache.put(f, res);
        saved++;
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: AHEAD_AT_ONCE }, work));
  if (failed > 0) return { ok: false, saved, failed };
  // Every file is in: the saved pages must name THESE files, so save them again...
  for (const page of ["/admin/dashboard", "/admin/login"]) {
    try { const res = await fetch(page, { cache: "no-cache" }); if (res.ok) await cache.put(page, res); else return { ok: false, saved, failed: 1 }; }
    catch { return { ok: false, saved, failed: 1 }; }
  }
  // ...and only then drop the files of older builds (a screen left open from before reloads itself onto the new ones).
  const keep = new Set(want);
  for (const req of await cache.keys()) {
    const u = new URL(req.url);
    if (u.origin !== self.location.origin) continue;
    if (u.pathname.startsWith("/_next/static/") && !keep.has(u.pathname)) await cache.delete(req);
    // A page saved with "?tab=..." by an older build names files that are gone now: the plain page above answers for it.
    else if (u.pathname.startsWith("/admin/") && u.search) await cache.delete(req);
  }
  return { ok: true, saved, failed: 0 };
}

self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || d.type !== "save-ahead" || !Array.isArray(d.files)) return;
  const port = event.ports && event.ports[0];
  event.waitUntil(saveAhead(d.files).catch(() => ({ ok: false, saved: 0, failed: 1 })).then((r) => { if (port) port.postMessage(r); }));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.includes("/public/product-photo/")) {
    event.respondWith(caches.open(PHOTOS).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
      // A cross-origin picture is "opaque" (status 0): keep it too; a 404 or error is never kept.
      if (res.ok || res.type === "opaque") c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  // Only this app's own files; the API (another origin or /admin API paths) is never touched.
  if (url.origin !== self.location.origin) {
    if (url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com") {
      event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })));
    }
    return;
  }
  if (req.mode === "navigate") {
    // Pages: the network first (fresh), the cached copy when there is no signal or the
    // server is slow to wake.
    const fresh = fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    });
    event.waitUntil(fresh.catch(() => undefined));
    const saved = () => caches.match(req).then((hit) => hit || caches.match("/admin/dashboard"));
    event.respondWith(new Promise((resolve, reject) => {
      let done = false;
      const finish = (res) => { if (!done && res) { done = true; resolve(res); } };
      const timer = setTimeout(() => saved().then(finish), PAGE_WAIT_MS);
      fresh.then((res) => { clearTimeout(timer); finish(res); })
        .catch(() => { clearTimeout(timer); saved().then((hit) => (hit ? finish(hit) : reject(new Error("offline")))); });
    }));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || /\.(png|svg|ico|woff2?|css|js)$/.test(url.pathname)) {
    // Built files never change under the same name: cache first.
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; })));
  }
});
