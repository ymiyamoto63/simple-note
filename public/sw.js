// アプリ本体（HTML・JS・CSS）をキャッシュし、2回目以降はネットワークを待たずに起動する。
// API と添付は扱わない（データは IndexedDB、添付はブラウザの HTTP キャッシュに任せる）。
const CACHE = "shell-v1";
// 画面ではない URL（API・添付・CA 証明書のダウンロード）はここを通さずサーバーへ
const PASS = /^\/(api|f|cdn-cgi)\/|^\/ca\.crt$/;

/**
 * 新しい画面（index.html）は、それが使う部品をすべて控え終えてから控える。
 * 画面だけ先に新しくすると、次にサーバーへつながらない時、部品が見つからず真っ白になる
 */
async function keepShell(cache, res) {
  const html = await res.clone().text();
  const files = new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]));
  // 後から読み込む部品のうち、ページを開くのに要るもの（vite.config.ts の app-files）
  for (const f of (/<meta name="app-files" content="([^"]*)"/.exec(html)?.[1] ?? "").split(" ")) if (f) files.add(f);
  await Promise.all([...files].map(async (f) => (await cache.match(f)) || cache.add(f)));
  await cache.put("/", res);
}

self.addEventListener("install", (e) => {
  e.waitUntil(Promise.all([caches.open(CACHE), fetch("/", { redirect: "manual" })]).then(([c, res]) => (res.ok && res.type === "basic" ? keepShell(c, res) : undefined)).catch(() => {}));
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
  if (PASS.test(url.pathname)) return;

  // ログインし直す時はキャッシュを通さない
  if (req.mode === "navigate") {
    if (url.searchParams.has("login")) return;
    // 画面遷移はどの URL でも同じ index.html。キャッシュを即返し、裏で更新する
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const cached = await c.match("/");
        let keeping;
        const fresh = fetch("/", { redirect: "manual" })
          .then((res) => {
            // 控え終わる前に Service Worker が止められないようにする。控えられなければ、前の画面のまま使う
            if (res.ok && res.type === "basic") keeping = keepShell(c, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => cached);
        e.waitUntil(fresh.then(() => keeping));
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
        if (res.ok) void c.put(req, res.clone());
        return res;
      }),
    );
  }
});
