/* =========================================================
   NEON PINBALL — Service Worker
   首次访问后缓存整个游戏外壳，断网也能继续玩。
   更新资源后请把 CACHE_VERSION 改成 v2 / v3 ……
   ========================================================= */
const CACHE_VERSION = "neon-pinball-v3";

const APP_SHELL = [
  "./",
  "./index.html",
  "./404.html",
  "./assets/css/game.css",
  "./assets/js/game.js",
  "./assets/js/leaderboard.js",
  "./assets/js/leaderboard-config.js",
  "./assets/img/favicon.svg",
  "./assets/img/icon-192.png",
  "./assets/img/icon-512.png",
  "./assets/img/apple-touch-icon.png",
  "./favicon.ico",
  "./site.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // 以后如果加排行榜接口，不做缓存
  if (url.pathname.startsWith("/api/")) return;

  // 页面导航：优先联网拿最新 HTML，失败时回退到缓存的首页
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // 排行榜配置要优先拿最新版本，避免旧 key 被缓存
  if (url.pathname.endsWith("/assets/js/leaderboard-config.js")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // 静态资源：先用缓存，后台顺便更新（stale-while-revalidate）
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => null);

      return cached || network;
    })
  );
});
