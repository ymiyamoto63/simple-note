// dist-demo の index.html に JS と CSS を埋め込み、1ファイルの demo.html にする
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
const dir = "dist-demo";
let html = readFileSync(`${dir}/index.html`, "utf8");
const assets = readdirSync(`${dir}/assets`);
html = html.replace(/<script type="module" crossorigin src="\/assets\/([^"]+)"><\/script>/, (_m, f) => {
  const js = readFileSync(`${dir}/assets/${f}`, "utf8").replace(/<\/script/gi, "<\\/script");
  return `<script type="module">${js}</script>`;
});
html = html.replace(/<link rel="stylesheet" crossorigin href="\/assets\/([^"]+)">/, (_m, f) => `<style>${readFileSync(`${dir}/assets/${f}`, "utf8")}</style>`);
html = html.replace(/<link rel="modulepreload"[^>]*>/g, "");
html = html.replace(
  "<title>サクノ</title>",
  `<title>サクノ デモ</title>\n    <meta name="claude:search" content="社内向けの軽量なMarkdownノートアプリ「サクノ」（Sakuno）のデモ。ページを検索・作成し、チェックリストやトグル、表、図を書ける。Notionに似た情報共有ツールの試作品で、ブラウザだけで動く。" />`,
);
writeFileSync(`${dir}/demo.html`, html);
console.log("demo.html", (html.length / 1024).toFixed(0) + "KB", "assets:", assets.join(", "));
