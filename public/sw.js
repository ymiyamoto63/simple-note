// アプリ本体（HTML・JS・CSS）をキャッシュし、2回目以降はネットワークを待たずに起動する。
// API と添付は扱わない（データは IndexedDB、添付はブラウザの HTTP キャッシュに任せる）。
const CACHE = "shell-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add("/")).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/f/") || url.pathname.startsWith("/cdn-cgi/")) return;

  // ログインし直す時はキャッシュを通さない
  if (req.mode === "navigate") {
    if (url.searchParams.has("login")) return;
    // 画面遷移はどの URL でも同じ index.html。キャッシュを即返し、裏で更新する
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const cached = await c.match("/");
        const fresh = fetch("/", { redirect: "manual" })
          .then((res) => {
            if (res.ok && res.type === "basic") c.put("/", res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || fresh;
      }),
    );
    return;
  }

  // ビルド成果物はファイル名にハッシュが入っているので、一度取れば永久に使える
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
  }
});
