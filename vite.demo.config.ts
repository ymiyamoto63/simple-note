import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// デモ版: サーバーをブラウザ内のモックにし、1つの JS にまとめる（scripts/inline-demo.mjs で HTML に埋め込む）
export default defineConfig({
  plugins: [preact()],
  define: { "import.meta.env.VITE_DEMO": JSON.stringify("1") },
  build: {
    outDir: "dist-demo",
    target: "es2022",
    chunkSizeWarningLimit: 3000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
