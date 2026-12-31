
var SHELL_CACHE = 'shot-reader-shell-v1';
var RUNTIME_CACHE = 'shot-reader-runtime-v1';
var PAGE_WAIT = 4000;
var SHELL = ['./', './manifest.webmanifest'];
var LIBS = ['./lib/tf-4.22.0.min.js', './lib/coco-ssd-2.2.3.min.js'];
SHELL = SHELL.concat(LIBS);
function isCacheFirst(url) {
return /\/lib\/[^\/]+\.js$/.test(url.pathname)
|| url.hostname === 'fonts.googleapis.com'
|| url.hostname === 'fonts.gstatic.com'
|| url.pathname.endsWith('.bin')
|| url.pathname.endsWith('model.json')
|| (url.hostname === 'storage.googleapis.com' && url.pathname.indexOf('/tfjs-models/') === 0)
|| /\/(model|pose)-v\d+\//.test(url.pathname);
}
function keepAs(url) { var p = url.pathname; return url.origin + (p.slice(-1) === '/' ? p + 'index.html' : /\.[^\/]*$/.test(p) ? p : p + '.html'); }
function isPage(res) { return !!res && res.type !== 'opaque' && /text\/html/i.test(res.headers.get('content-type') || ''); }
var FINDERS = ['model-v109', 'model-v112'];
function keepFinders() {
var at = function (p) { return new URL(p, self.location.href).href; };
return caches.open(RUNTIME_CACHE).then(function (c) {
var one = function (u) {
return c.match(u).then(function (hit) {
return hit || fetch(u).then(function (r) {
if (!r.ok || isPage(r)) throw new Error('not there');
var q = r.clone(); return c.put(u, r).then(function () { return q; });
});
});
};
return c.keys().then(function (reqs) {
if (!reqs.some(function (r) { return RETIRED_MODELS.test(r.url); })) return null;
return Promise.all(FINDERS.map(function (d) {
return one(at('./' + d + '/model.json')).then(function (r) { return r.json(); }).then(function (j) {
var files = []; (j.weightsManifest || []).forEach(function (g) { files = files.concat(g.paths || []); });
return Promise.all(files.map(function (p) { return one(at('./' + d + '/' + p)); }));
});
}));
});
}).catch(function () {});
}
self.addEventListener('install', function (e) {
e.waitUntil(
caches.open(SHELL_CACHE)
.then(function (c) {
var again = !!(self.registration && self.registration.active);
return Promise.all(SHELL.map(function (u) {
return (u === './' && again ? fetch(u, { cache: 'no-cache' }) : fetch(u)).then(function (r) {
if (!r.ok || (u !== './' && isPage(r))) return null;
return c.put(u === './' ? './index.html' : u, r);
}).catch(function () { });
}));
})
.catch(function () { })
.then(keepFinders)
.then(function () { setTimeout(function () { self.skipWaiting(); }, 3000); })
);
});
var RETIRED_MODELS = /\/(model-v2|model-v93|model-v94|model-v99|model-v102|rack-reader-v3)\//;
self.addEventListener('activate', function (e) {
e.waitUntil(
caches.keys().then(function (keys) {
return Promise.all(keys.map(function (k) {
if (k !== SHELL_CACHE && k !== RUNTIME_CACHE) return caches.delete(k);
}));
})
.then(function () { return caches.open(SHELL_CACHE); })
.then(function (c) {
return Promise.all([['./', './index.html'], ['./chalkup', './chalkup.html']].map(function (n) {
return Promise.all([c.match(n[0], { ignoreVary: true }), c.match(n[1], { ignoreVary: true })]).then(function (r) {
var at = function (x) { return x ? Date.parse(x.headers.get('date') || '') || 0 : -1; };
return r[0] && at(r[0]) > at(r[1]) ? c.put(n[1], r[0]) : null;
});
})).catch(function () {}).then(function () { return c.keys(); }).then(function (reqs) {
return Promise.all(reqs.filter(function (r) { var u = new URL(r.url); return /^https:\/\/api\.(weather\.gov|met\.no)\//.test(r.url) || (u.origin === self.location.origin && keepAs(u) !== u.href); })
.map(function (r) { return c.delete(r, { ignoreVary: true }); }));
});
})
.then(function () { return caches.open(RUNTIME_CACHE); })
.then(function (c) {
return Promise.all(LIBS.map(function (u) { return caches.match(u); })).then(function (hits) {
var libsKept = hits.every(Boolean);
return c.keys().then(function (reqs) {
return Promise.all(reqs.filter(function (r) { return RETIRED_MODELS.test(r.url) || (libsKept && /^https:\/\/cdn\.jsdelivr\.net\//.test(r.url)); })
.map(function (r) { return c.delete(r); }));
});
});
})
.catch(function () { })
.then(function () { return self.clients.claim(); })
);
});
self.addEventListener('fetch', function (e) {
var req = e.request;
if (req.method !== 'GET') return;
var url;
try { url = new URL(req.url); } catch (_) { return; }
if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
if (url.searchParams.has('sr-check')) return;
if (url.hostname === 'api.weather.gov' || url.hostname === 'api.met.no') return;
if (/\.workers\.dev$/.test(url.hostname)) return;
if (isCacheFirst(url)) {
var afresh = req.cache === 'reload', keep = null;
var get = function () {
return fetch(req).then(function (res) {
if (res && (res.ok || res.type === 'opaque') && !isPage(res)) {
var copy = res.clone();
keep = caches.open(RUNTIME_CACHE).then(function (c) { return c.put(req, copy); }).catch(function () { });
}
return res;
});
};
var kept = function () { return caches.match(req, { ignoreVary: true }); };
var got = afresh ? get().catch(function () { return kept().then(function (hit) { return hit || Response.error(); }); })
: kept().then(function (hit) { return hit || get(); });
e.respondWith(got);
e.waitUntil(got.then(function () { return keep; }, function () {}));
return;
}
var nav = req.mode === 'navigate', key = nav && url.origin === self.location.origin ? keepAs(url) : req, IV = { ignoreVary: true }, stored = null;
var net = fetch(req).then(function (res) {
if (res && res.ok) {
var copy = res.clone();
stored = caches.open(SHELL_CACHE).then(function (c) { return c.put(key, copy); }).catch(function () { });
}
return res;
});
e.waitUntil(net.then(function () { return stored; }, function () {}));
e.respondWith(new Promise(function (give) {
var t = setTimeout(function () { caches.match(key, IV).then(function (hit) { if (hit) give(hit); }).catch(function () {}); }, PAGE_WAIT);
net.then(function (res) {
clearTimeout(t);
if (!res || res.status < 400) { give(res); return; }
caches.match(key, IV).then(function (hit) { give(hit || res); }, function () { give(res); });
}, function () {
clearTimeout(t);
caches.match(key, IV).then(function (hit) {
return hit || (nav ? caches.match('./index.html', IV) : null);
}).catch(function () { return null; }).then(function (hit) { give(hit || new Response('', { status: 504, statusText: 'Offline' })); });
});
}));
});
self.addEventListener('message', function (e) {
if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
