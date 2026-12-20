import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// フロントは Vite で dist/ にビルドし、Node のサーバー（server/main.ts）が同じポートで配る。
// 開発時は `npm run dev:api`（:8787）と `npm run dev`（Vite, :5173）を並べて起動する。
export default defineConfig({
  plugins: [preact()],
  worker: { format: "es" },
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true },
      "/f": "http://127.0.0.1:8787",
    },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 800,
  },
});
