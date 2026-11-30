/*
 * 来财 · 离线缓存（service worker）
 *
 * 加到手机主屏幕以后，没网也能打开：
 *   页面        先走网络（有网时总是最新版），拿到就更新缓存；没网时用缓存。
 *   静态文件    css / js / 图标都带 ?v= 版本号，先用缓存，缓存里没有再走网络并存下。
 *   其他        别的网站（汇率接口）和这个目录以外的请求（/api/ 登录同步）不经过这里，直接走网络。
 * 安装时从 index.html 里找出它引用的文件一起缓存，所以这里不用手抄文件清单；
 * 改了 css / js 照常改 index.html 里的 ?v=，新版本的文件第一次用到时会自动存进来。
 * 只有改了这个文件的缓存逻辑时才需要改 CACHE 的名字。
 */
const CACHE = "laicai-v2";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch("./", { cache: "no-cache" });
    if (!res.ok) throw new Error("index.html " + res.status);
    const html = await res.clone().text();
    await cache.put("./", res);
    const urls = [...html.matchAll(/(?:src|href)="([^"#]+)"/g)]
      .map((m) => m[1])
      .filter((u) => !/^(?:[a-z]+:|\/\/)/i.test(u));
    urls.push("manifest.webmanifest");
    await Promise.all(urls.map((u) => cache.add(u).catch(() => { /* 个别文件取不到不影响安装 */ })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.searchParams.has("update-check")) return;   // 页面自己的「有没有新版本」检查：直接走网络，也不存
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;

  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(CACHE)).put("./", res.clone());
        return res;
      } catch (e) {
        return (await caches.match("./")) || (await caches.match(req)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
    return res;
  })());
});
