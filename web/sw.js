/* LittleSteps service worker.
 *
 * Cache policy (GOAL.md §7): only the public static app shell is cached.
 * Every /api/ request and every non-GET request goes straight to the network
 * and is never written to or read from a cache — authenticated traffic must
 * never be persisted by the service worker.
 */
(function () {
  'use strict';

  var CACHE = 'littlesteps-shell-v3';
  var SHELL = [
    './',
    './index.html',
    './app.js',
    './style.css',
    './icon.svg',
    './manifest.webmanifest'
  ];
  var SHELL_FILES = ['', 'index.html', 'app.js', 'style.css', 'icon.svg', 'manifest.webmanifest'];

  function sameOrigin(url) {
    return url.origin === self.location.origin;
  }

  function isApi(url) {
    return url.pathname.indexOf('/api/') === 0;
  }

  function isShellFile(url) {
    var path = url.pathname;
    var file = path.substring(path.lastIndexOf('/') + 1);
    return SHELL_FILES.indexOf(file) !== -1;
  }

  self.addEventListener('install', function (event) {
    event.waitUntil(
      caches.open(CACHE).then(function (cache) {
        return Promise.all(SHELL.map(function (asset) {
          return cache.add(new Request(asset, { cache: 'reload' })).catch(function () {
            /* one missing asset must not break installation */
          });
        }));
      }).then(function () {
        return self.skipWaiting();
      })
    );
  });

  self.addEventListener('activate', function (event) {
    event.waitUntil(
      caches.keys().then(function (keys) {
        return Promise.all(keys.map(function (key) {
          if (key !== CACHE) return caches.delete(key);
          return undefined;
        }));
      }).then(function () {
        return self.clients.claim();
      })
    );
  });

  self.addEventListener('fetch', function (event) {
    var request = event.request;

    // Authenticated traffic: network only, never cached, never replayed.
    if (request.method !== 'GET') return;

    var url;
    try {
      url = new URL(request.url);
    } catch (err) {
      return;
    }
    if (!sameOrigin(url)) return;
    if (isApi(url)) return;

    // Offline navigation falls back to the cached app shell.
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request).catch(function () {
          return caches.match('./index.html').then(function (cached) {
            return cached || caches.match('./');
          }).then(function (cached) {
            if (cached) return cached;
            return new Response('当前离线，且没有可用缓存。请恢复网络后重新加载。', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            });
          });
        })
      );
      return;
    }

    if (!isShellFile(url)) return;

    event.respondWith(
      caches.match(request).then(function (cached) {
        var network = fetch(request).then(function (response) {
          if (response && response.ok && response.type !== 'opaque') {
            var copy = response.clone();
            caches.open(CACHE).then(function (cache) {
              cache.put(request, copy).catch(function () { /* quota or opaque */ });
            });
          }
          return response;
        }).catch(function () {
          if (cached) return cached;
          throw new Error('offline');
        });
        return network;
      })
    );
  });

  self.addEventListener('message', function (event) {
    if (event.data === 'skip-waiting') self.skipWaiting();
  });
})();
