/* ── Curran's Shot Reader — service worker ─────────────────────────────
   Put this file next to index.html. index.html registers './sw.js'.

   WHY THIS EXISTS IN THIS FORM
   The app promises that after one online session it keeps working with no
   signal. That is only true if the things it fetches at runtime are cached,
   and it fetches four:

     1. TensorFlow.js            lib/ beside the page (Dec 18 2026; it came
     2. the COCO-SSD fallback    from cdn.jsdelivr.net - see LOCAL LIBS below)
     3. the two ball finders     model-v102 (Tiny) and model-v99 (Nano), in
        folders beside the page: model.json + .bin weight shards (23 MB)
     4. Playfair / Barlow fonts  fonts.googleapis.com + fonts.gstatic.com

   Without caching those, an installed app opens offline and then fails at
   AI Detect with no explanation, in system fonts. So:

     - the page itself is NETWORK-FIRST, so a fresh upload always wins and
       nobody gets stuck on a stale build;
     - everything above is CACHE-FIRST, because those files are versioned or
       immutable and are the expensive part to re-fetch;
     - anything else is network-first with a cache fallback.

   Bumping SHELL_CACHE forces the page cache to refresh. The runtime cache is
   left alone on purpose - re-downloading the model on every deploy would be
   wasteful and slow. */

var SHELL_CACHE   = 'shot-reader-shell-v1';
var RUNTIME_CACHE = 'shot-reader-runtime-v1';

/* These must match what index.html actually links. The manifest is
   "manifest.webmanifest" - naming it manifest.json here made addAll reject,
   and addAll is all-or-nothing, so a single wrong name silently cached
   nothing at all. Each entry is now cached on its own for that reason. */
var SHELL = ['./', './index.html', './manifest.webmanifest'];

/* LOCAL LIBS (Dec 18 2026). TF.js and COCO-SSD now sit beside the page in lib/
   (they came from cdn.jsdelivr.net). Kept from the first visit, so the AI works
   offline after one online open. A new version gets a new file name, so
   cache-first never strands a phone on an old copy. */
var LIBS = ['./lib/tf-4.22.0.min.js', './lib/coco-ssd-2.2.3.min.js'];
SHELL = SHELL.concat(LIBS);

/* Hosts and paths whose responses are worth keeping for offline use. */
function isCacheFirst(url) {
  return /\/lib\/[^\/]+\.js$/.test(url.pathname)          // tfjs + coco-ssd, beside the page (LOCAL LIBS)
      || url.hostname === 'fonts.googleapis.com'          // font CSS
      || url.hostname === 'fonts.gstatic.com'             // font files
      || url.pathname.endsWith('.bin')                    // model weight shards
      || url.pathname.endsWith('model.json')              // model graph
      || /\/(model|pose)-v\d+\//.test(url.pathname);    // anything else in a model folder (a new model = a new folder); pose-v*: the
                                                          // body tracker, fetched only when its screen opens, then kept like the rest
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      .then(function (c) {
        /* One entry per promise: a 404 on any one of them must not throw away
           the others, which is exactly what addAll would do. */
        return Promise.all(SHELL.map(function (u) {
          return c.add(u).catch(function () { /* that one file only */ });
        }));
      })
      .catch(function () { /* a missing shell entry must not block install */ })
      .then(function () { return self.skipWaiting(); })
  );
});

/* RETIRED MODELS (Dec 14 2026). The ball finders the page no longer loads -
   model-v2 (12 MB), the original rack-reader-v3 model and, since Dec 2026,
   model-v93 and model-v94 (23 MB) - would otherwise sit
   in every installed phone's offline store for good. A model folder is never
   reused (sw.js keeps model files forever), so a retired one is safe to drop. */
var RETIRED_MODELS = /\/(model-v2|model-v93|model-v94|rack-reader-v3)\//;

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL_CACHE && k !== RUNTIME_CACHE) return caches.delete(k);
      }));
    })
    /* a weather answer the worker before this one may have kept (it holds a rough area) goes */
    .then(function () { return caches.open(SHELL_CACHE); })
    .then(function (c) {
      return c.keys().then(function (reqs) {
        return Promise.all(reqs.filter(function (r) { return /^https:\/\/api\.(weather\.gov|met\.no)\//.test(r.url); })
                               .map(function (r) { return c.delete(r, { ignoreVary: true }); }));
      });
    })
    .then(function () { return caches.open(RUNTIME_CACHE); })
    .then(function (c) {
      /* LOCAL LIBS: the old jsDelivr copies go too, once both local ones are kept */
      return Promise.all(LIBS.map(function (u) { return caches.match(u); })).then(function (hits) {
        var libsKept = hits.every(Boolean);
        return c.keys().then(function (reqs) {
          return Promise.all(reqs.filter(function (r) { return RETIRED_MODELS.test(r.url) || (libsKept && /^https:\/\/cdn\.jsdelivr\.net\//.test(r.url)); })
                                 .map(function (r) { return c.delete(r); }));
        });
      });
    })
    .catch(function () { /* housekeeping only - never block the new worker */ })
    .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  /* the menu's UPDATE check: straight to the site, never kept, never answered from the cache (Dec 11 2026) */
  if (url.searchParams.has('sr-check')) return;
  /* the game's weather (Dec 22 2026): straight to the weather service. A copy kept here would hold a player's rough area and old weather */
  if (url.hostname === 'api.weather.gov' || url.hostname === 'api.met.no') return;

  /* ── the heavy, stable things: cache first ───────────────────────────── */
  if (isCacheFirst(url)) {
    e.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          /* Opaque cross-origin responses still cache and still replay
             offline, which is what matters here. */
          if (res && (res.ok || res.type === 'opaque')) {
            var copy = res.clone();
            caches.open(RUNTIME_CACHE).then(function (c) { c.put(req, copy); });
          }
          return res;
        });
      })
    );
    return;
  }

  /* ── the page: network first, so a new upload always wins ────────────── */
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(SHELL_CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        if (hit) return hit;
        /* A navigation with nothing cached for that exact URL still wants
           the app, not a browser error page. */
        if (req.mode === 'navigate') return caches.match('./index.html');
        return new Response('', { status: 504, statusText: 'Offline' });
      });
    })
  );
});

/* index.html posts this when the user taps Refresh on the update notice. */
self.addEventListener('message', function (e) {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
