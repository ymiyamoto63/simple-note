# CLAUDE.md

社内30名ほどで使う、Notion 代わりの高速 Markdown ノート「サクノ」（Sakuno。「サクサク」＋「ノート」。以前の名前は「軽量ノート」）。使い方・運用は README.md を参照。

## 方針

- 回答・コメント・コミットメッセージ・ドキュメントは日本語。
- 一番の売りは**速度**。機能追加は「速さと単純さを損なわないか」で判断する。
- 本文はただの Markdown。表示を変える機能（表の並べ替え・絞り込み、トグルの開閉・畳んだ見出しなど）は本文を書き換えない。
- 社内サーバー1台・`docker compose up` だけで動くこと。社内 LAN 前提。メールアドレスとパスワードでログインし（登録は各自）、編集者名はプロファイルの名前。権限の区別は無い。
- HTTPS が標準（:8443、http :8080 は画面を転送）。証明書は自動のローカル CA か会社の証明書（`TLS_CERT`/`TLS_KEY`）。クリップボード API など安全な接続が要る機能はこれを前提にしてよいが、http（`HTTPS=0`）でも壊れないようにする。
- 外部サービスは任意。管理者へのメール（社内のメールサーバーから）は、`.env` が無くても本体が動くこと。Microsoft 365 の API は使わない（管理者の許可が下りない）。

## 構成

分け方・依存の向き・言葉の決まりは docs/architecture.md。`test/architecture.test.ts` が機械的に確かめる。

- `server/` Node.js 24 が TypeScript をそのまま実行（ビルドなし）。Hono + `node:sqlite` + ws。DB は生 SQL（ORM なし）。
  - `main.ts` 起動（http/https）と定期処理、`app.ts` API の組み立て、`live.ts` WebSocket、`db.ts` SQLite
  - `http/` 証明書（ローカル CA を node:crypto で発行）・開ける名前の確認・圧縮・画面の配信、`accounts/` ログインとプロファイル（管理者の道具は `cli.ts`）、`pages/` `files/` 機能ごとの API、`ops/` バックアップ（別スレッド）と復元・状態・記録（ログ）・管理者へのメール、`export/` フォルダへの書き出し
- `shared/` サーバーと画面で共有する型・書き出すファイルの形式（`okf.ts`）・やることと期限の読み方（`tasks.ts`・`due.ts`・`holiday.ts`・`people.ts`）
- `src/` 画面。Preact + CodeMirror 6、Vite でビルド
  - `note/` 本文（Markdown）の読み方・書き換え方。DOM もストアも使わない
  - `features/<機能>/` 機能ごと。`domain/` は決まり（DOM もストアも使わない）、`editor/` はエディタの部品、直下は画面
  - `store/` ローカル優先ストア（全ページをメモリ＋IndexedDB に保持）、検索（Web Worker、線形走査）、`remote/` サーバー通信
  - `editor/` ライブプレビュー、補完、貼り付け（HTML→Markdown）。各機能の `editor/` を組み立てる
  - `kit/` ノートを知らない道具、`app/` 全体の枠、`demo/` サーバーをブラウザ内モックにしたデモ版
- `public/sw.js` Service Worker
- `test/` vitest の単体テスト
- `.github/workflows/check.yml` PR と main への変更のたびに、静的解析・型チェック・単体テスト・E2E・Docker での起動・依存の脆弱性を確かめる（`codeql.yml` はセキュリティの解析）
- `e2e/` Playwright の E2E テスト（`*.e2e.ts`。`e2e/server.ts` が一時データで server/main.ts を http 起動）。`speed.e2e.ts` は2,000ページで起動・切り替え・検索の速さを測り、上限を超えたら落ちる

## コマンド

```sh
npm ci
npm test            # 単体テスト（vitest）
npm run typecheck   # tsc -b
npm run lint        # 静的解析（oxlint。決まりは .oxlintrc.json）
npm run check:deps  # 依存の向きだけを確かめる（npm test にも入っている）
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

- `/api/` と `/f/` は、`accountRoutes`（`server/app.ts`）より後に登録した物がすべてログイン必須になる。だれが書いたかは `who(c)` で取り、ブラウザから届いた名前を信じない。
- ローカル CA が証明できる名前は、作った時の `TLS_HOSTS` だけに絞ってある（`server/http/tls.ts` の nameConstraints）。端末に配った後の CA を自動で作り直さない。証明できない名前をサーバー証明書に混ぜると、全部の名前で開けなくなる。
- ページ・担当と人とは、アカウントの id ではなく名前でつながる（`shared/people.ts`）。名前はアカウントどうしで重ならない。
- プロファイル画像は `avatars` 表の中（`server/accounts/avatar.ts`）。ページの添付（`files`）とは別で、書き出しやコピーの対象にしない。
- ログインが切れても、手元のページと送り残しは消さない（消すのは「ログアウト」だけ）。401 は「受け付けられない」ではなく「ログインし直せば送れる」として扱う（`ServerError.refused`）。
- 人に見せる名前は「サクノ」。内部の名前（`light-notes…` の保存先やキー・`x-simple-note-…`・Docker のイメージ・`SP_LIBRARY` の既定）は、今のデータ・ログイン・コピー先が切れないよう以前のまま変えない。
- `data/`・`backups/`・`.env` はコミットしない（.gitignore 済み）。
- 変更したら `npm test`・`npm run typecheck`・`npm run lint` を通す。PR は CI がすべて通ってからマージする。画面の動きを変えたら `npm run test:e2e` も。
- null かもしれない値を `!` や `as` で言い切らない（配列や辞書の取り出し・正規表現の組も対象。型チェックと oxlint が止める）。無い時の動きを書く。外から届いた JSON は `server/http/json.ts` で読む。
- 依存: サーバーが実行時に使うものだけ `dependencies`、画面側は Vite でまとめるので `devDependencies`。
- ページがどのワークスペースにあるかは `pages.folder`（`/` 区切りで入れ子）が決める（`src/note/workspace.ts`）。空になっても残すため、名前の一覧と手で並べた位置だけを `workspaces` 表に持つ。消すのは利用者の削除と改名だけ（`src/store/workspaces.ts`・`kept.ts`）。ノートブック（切り替えて使うまとまり）は、`workspaces.notebook` の印が付いた一番上の段のワークスペースで、別の表は持たない。どれを見ているかは端末ごと（`src/store/notebooks.ts`）。ページの並び順は全員で共通で `pages.position`（手で並べた所だけに入り、無い物は下に名前の順）。並べ替えただけの保存は、書いた人と更新日時を変えない。タグは廃止済み（DB の `tags` 列は過去の値を残すためだけにある）。
- ピン留め・見守り（ページとワークスペース）・お知らせ・「前に見た時からの変更」は端末ごとの記録で、サーバーには送らない（`src/store/personal.ts`・`mine.ts`・`notices.ts`・`seen.ts`）。`pages.pinned` は以前の共通ピンの値を残すためだけにある。
- バックアップの DB には元と違う `epoch`（kv）を付ける。戻したことにブラウザが気付いて全件を取り直すための印なので、消さない（`db.ts`・`src/store/pull.ts` の `reconcile`）。
- バックアップは2週間で必ず消す（1時間おきの分も）。戻すのは `restore.sh`（中身は `server/ops/restore.ts`）。
- 操作の記録は、`console.info("[種類] だれが何をした")` と書けば `data/logs` に残る（`server/ops/log.ts`）。本文・パスワード・トークンは書かない。取り消せない操作や権限に関わる操作を足したら、記録も足す。
- 添付を消すのは `server/files/remove.ts` の `removeFile` だけ。バックアップと書き出し先からは `removed_files` 表を見て後から消す。
- `.md` を書き出す所はすべて `shared/okf.ts` の OKF v0.3 を通す。ページごとのメタデータ（type・description・status など）は本文の先頭の `---` の中にあり、DB の列は増やさない。知らない項目を落とさず、必ず YAML として読める形で書く。
- ほかのページから集めて見せる物（やること・決定事項・用語集・差し込み・単価表・実績表）は、本文を読むだけで専用の表を持たない。2026-12 より前からの DB には、消した機能の表（`read_asks`・`read_marks`・`meetings`・`exports`）が残っていることがある。使わないが、消しもしない。
- Copilot は API を使わず、コピーと貼り戻しだけでつなぐ（`src/features/copilot/`）。頼む文（`domain/` の `…Prompt`）と答えの読み取りは対なので、片方だけ変えない。元の文章は、利用者が選んだ所のほかは消さない。
- 見出しの名前を変えた時のリンクの書き換えは、書いた人の画面だけが行う（`src/store/pages.ts` の `followHeadings`）。ほかの人の変更や自動の書き換えでは動かさない（全員の画面が同時に書き換えるのを防ぐ）。
- 端末に本文を残す物を増やしたら、ログアウト（`src/store/account.ts` の `signOut`）で消す。取り消しの記録（`src/store/undoStates.ts`）は本文が入っているので、タブの間だけの sessionStorage に置く。
- ページ内検索の間は、表を記号に戻さず、描いたセルに色を重ねる（`src/editor/findInBlocks.ts`）。
- 済んだ項目を隠すか・長いコードを開いたかは、トグルの開閉と同じ所（`toggleOpen`）に、頭に改行を付けた名前で覚える。検索などで中を指す時は、`src/editor/index.ts` の `unhide` で開く。隠す物を足したら、ここと印刷（`printCode`）も見る。
- 消す・捨てる前の確認は `src/kit/confirmRemove.tsx`（`window.confirm` は使わない。oxlint が止める）。元に戻せない事は `final` に書く。
- 画面に出すキーは `combo("K")`（`src/kit/util.ts`）で書く（「Ctrl+K」「⌘K」にそろえる）。角の丸みは 4・6・8・12・16px から選ぶ。
- 左メニューで自動で開いたワークスペースは、ほかのページへ移ると閉じる（`src/features/workspace/domain/autoOpen.ts`）。
- 操作を足したら、使い方の文（`src/app/helpTopics.ts`）も直す。ページや画面の操作は、検索欄（Ctrl+K）からも名前で呼べるようにする（`src/kit/commands.ts`。消す操作は出さない）。
