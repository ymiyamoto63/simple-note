import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { defaultHosts, ensureLocalCerts } from "./server/tls.ts";

// `npm run dev:https` の時だけ、サーバーと同じローカル CA（./data/tls）の証明書で https にし、LAN の他の端末からも開けるようにする。
// スマホでマイク・クリップボードを試す用（PC の localhost は http のままでも使える）
const tls = process.env.DEV_HTTPS === "1" ? ensureLocalCerts("data/tls", defaultHosts(process.env.TLS_HOSTS)) : null;

// フロントは Vite で dist/ にビルドし、Node のサーバー（server/main.ts）が同じポートで配る。
// 開発時は `npm run dev:api`（:8787）と `npm run dev`（Vite, :5173）を並べて起動する。https で試す時は `npm run dev:https`。
export default defineConfig({
  plugins: [
    preact(),
    // 画面の版。中身のハッシュ入りのファイル名が並んだ index.html から作るので、何か変われば必ず変わる
    {
      name: "app-version",
      apply: "build",
      transformIndexHtml: {
        order: "post",
        handler: (html) => ({ html, tags: [{ tag: "meta", attrs: { name: "app-version", content: createHash("sha256").update(html).digest("hex").slice(0, 12) }, injectTo: "head" }] }),
      },
    },
    // フォントは woff2 だけ配る（今のブラウザは旧形式の woff を使わない）。ライセンス（OFL）の決まりで、その文書も一緒に置く
    {
      name: "font-files",
      enforce: "pre",
      transform(code, id) {
        if (/@fontsource\/.*\.css$/.test(id)) return { code: code.replace(/,\s*url\([^)]+\.woff\) format\('woff'\)/g, ""), map: null };
      },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "assets/LINE-Seed-JP-LICENSE.txt", source: readFileSync("node_modules/@fontsource/line-seed-jp/LICENSE", "utf8") });
      },
    },
    // 開発中もスマホに CA を入れられるように /ca.crt を配る
    tls && {
      name: "ca-crt",
      configureServer(server) {
        server.middlewares.use("/ca.crt", (_req, res) => {
          res.setHeader("content-type", "application/x-x509-ca-cert");
          res.setHeader("content-disposition", 'attachment; filename="light-notes-ca.crt"');
          res.end(tls.ca);
        });
      },
    },
  ],
  worker: { format: "es" },
  server: {
    ...(tls ? { https: { key: tls.key, cert: tls.cert }, host: true } : {}),
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true },
      "/f": "http://127.0.0.1:8787",
    },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 800,
    // フォントを CSS に埋め込むと、使わない字まで読むことになる
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
  },
});
