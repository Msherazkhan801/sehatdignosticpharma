/* Brothers Pharmacy service worker
 *
 * - App shell ("/") is network-first so new deploys show up, with the cached
 *   copy as an offline fallback.
 * - Hashed build assets (/_next/static/*) are cache-first: their URLs change
 *   on every deploy, so a cached copy is never stale.
 * - Everything else same-origin is stale-while-revalidate.
 * - Firestore / Google APIs are never touched here: the Firestore SDK keeps its
 *   own offline cache in IndexedDB and queues writes until the network returns.
 */

const VERSION = "v2";
const SHELL_CACHE = `brx-shell-${VERSION}`;
const STATIC_CACHE = `brx-static-${VERSION}`;
const RUNTIME_CACHE = `brx-runtime-${VERSION}`;
const KEEP = [SHELL_CACHE, STATIC_CACHE, RUNTIME_CACHE];

const SHELL_URLS = [
  "/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/favicon.ico",
  "/logo.png",
  "/logo-print.png",
];

/** Pull every /_next/static asset referenced by the HTML so the app boots
 *  offline even if the user never revisits while this worker is in control. */
async function precacheShell() {
  const shell = await caches.open(SHELL_CACHE);
  await shell.addAll(SHELL_URLS);

  const res = await shell.match("/");
  if (!res) return;
  const html = await res.clone().text();
  const assets = new Set(
    Array.from(html.matchAll(/\/_next\/static\/[^"'\s)\\]+/g), (m) => m[0]),
  );
  const stat = await caches.open(STATIC_CACHE);
  await Promise.all(
    Array.from(assets).map((url) =>
      stat.add(url).catch(() => {
        /* a single missing chunk shouldn't fail the install */
      }),
    ),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith("brx-") && !KEEP.includes(n)).map((n) => caches.delete(n)),
      );
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function handleNavigation(event) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const preload = event.preloadResponse ? await event.preloadResponse : null;
    const res = preload || (await Promise.race([fetch(event.request), timeout(4000)]));
    if (res && res.ok) cache.put("/", res.clone());
    return res;
  } catch {
    // Single-page app: every route boots from the same shell.
    const cached = (await cache.match(event.request)) || (await cache.match("/"));
    if (cached) return cached;
    return new Response(
      "<h1>Offline</h1><p>Open the app once while online so it can be saved to this device.</p>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || network;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Firestore, analytics, etc.
  if (url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Skip dev-only and HMR endpoints.
  if (url.pathname.startsWith("/_next/webpack-hmr") || url.pathname.startsWith("/__nextjs")) return;

  event.respondWith(staleWhileRevalidate(request));
});
