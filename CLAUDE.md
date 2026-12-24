# CLAUDE.md

社内30名ほどで使う、Notion 代わりの高速 Markdown ノート「軽量ノート」。使い方・運用・M365 連携は README.md を参照。

## 方針

- 回答・コメント・コミットメッセージ・ドキュメントは日本語。
- 一番の売りは**速度**。機能追加は「速さと単純さを損なわないか」で判断する。
- 本文はただの Markdown。表示を変える機能（表の並べ替え・絞り込み、トグルの開閉状態など）は本文を書き換えない。
- 社内サーバー1台・`docker compose up` だけで動くこと。認証なし（社内 LAN 前提）、編集者名はブラウザで入力した名前。
- HTTPS が標準（:8443、http :8080 は画面を転送）。証明書は自動のローカル CA か会社の証明書（`TLS_CERT`/`TLS_KEY`）。マイク・クリップボード API など安全な接続が要る機能はこれを前提にしてよいが、http（`HTTPS=0`）でも壊れないようにする。
- 外部サービスは任意。M365 連携（SharePoint への片方向コピー、Teams 会議要約の取り込み）は `.env` が無くても本体が動くこと。

## 構成

- `server/` Node.js 24 が TypeScript をそのまま実行（ビルドなし）。Hono + `node:sqlite` + ws。DB は生 SQL（ORM なし）。
  - `main.ts` 起動（http/https）と WebSocket、`app.ts` API、`db.ts` SQLite、`tls.ts` 証明書（ローカル CA を node:crypto で発行）、`backup.ts` 毎晩のバックアップ、`hosts.ts` 開ける名前の確認、`compress.ts` 圧縮、`status.ts` サーバーの状態と警告、`sharepoint.ts` / `meetings.ts` / `graph.ts` M365 連携
- `shared/` サーバーと画面で共有する型と、書き出すファイルの形式（`okf.ts`）
- `src/` 画面。Preact + CodeMirror 6、Vite でビルド
  - `lib/` ローカル優先ストア（全ページをメモリ＋IndexedDB に保持）、検索（Web Worker、線形走査）、3方向マージ、`remote/` サーバー通信
  - `editor/` ライブプレビュー、表・トグル・Mermaid、補完、貼り付け（HTML→Markdown）
  - `ui/` 画面、`demo/` サーバーをブラウザ内モックにしたデモ版
- `public/sw.js` Service Worker
- `test/` vitest の単体テスト
- `.github/workflows/check.yml` PR と main への変更のたびに、静的解析・型チェック・単体テスト・E2E・Docker での起動・依存の脆弱性を確かめる（`codeql.yml` はセキュリティの解析）
- `e2e/` Playwright の E2E テスト（`*.e2e.ts`。`e2e/server.ts` が一時データで server/main.ts を http 起動）

## コマンド

```sh
npm ci
npm test            # 単体テスト（vitest）
npm run typecheck   # tsc -b
npm run lint        # 静的解析（oxlint。決まりは .oxlintrc.json）
npm run test:e2e    # E2E（build → Playwright。初回は npx playwright install chromium）
npm run build       # 画面を dist/ へ
npm run dev:api     # サーバー :8787（要 build 済み）
npm run dev         # 画面 :5173（/api を :8787 へ転送）
npm run dev:https   # 画面を https で :5173（LAN の他端末から試す用）
npm run build:demo  # 1ファイルのデモ版 dist-demo/demo.html
docker compose up -d --build   # 本番相当 https :8443 / http :8080
```

Node.js 22.18 以上（TS 直接実行のため）。Docker イメージは Node 24。

## 注意

- `data/`・`backups/`・`.env` はコミットしない（.gitignore 済み）。
- 変更したら `npm test`・`npm run typecheck`・`npm run lint` を通す。PR は CI がすべて通ってからマージする。画面の動きを変えたら `npm run test:e2e` も。
- 依存: サーバーが実行時に使うものだけ `dependencies`、画面側は Vite でまとめるので `devDependencies`。
- ワークスペースの実体は `pages.folder`（`/` 区切りで入れ子）だけで、専用の表は無い（`src/lib/workspace.ts`）。タグは廃止済み（DB の `tags` 列は過去の値を残すためだけにある）。
- ピン留め・見守り・お知らせ・「前に見た時からの変更」は端末ごとの記録で、サーバーには送らない（`src/lib/personal.ts` と `store.ts`）。`pages.pinned` は以前の共通ピンの値を残すためだけにある。
- バックアップの DB には元と違う `epoch`（kv）を付ける。戻したことにブラウザが気付いて全件を取り直すための印なので、消さない（`db.ts`・`store.ts` の `reconcile`）。
- 添付を消すのは `server/files.ts` の `removeFile` だけ。バックアップ・SharePoint・書き出し先からは `removed_files` 表を見て後から消す。
- `.md` を書き出す所はすべて `shared/okf.ts` の OKF v0.3 を通す。ページごとのメタデータ（type・description・status など）は本文の先頭の `---` の中にあり、DB の列は増やさない。知らない項目を落とさず、必ず YAML として読める形で書く。
- ほかのページから集めて見せる物（やること・決定事項・用語集・見直し・差し込み）は、本文を読むだけで専用の表を持たない。例外は「読んだ確認」（`read_asks`・`read_marks`）で、押すたびにページの版や更新日時が動かないよう本文と分ける。
- 操作を足したら、使い方の画面（`src/ui/Help.tsx`）も直す。
- M365 連携は実環境で未検証。Graph API の仕様はテストのモックが前提。
