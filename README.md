# 軽量ノート

社内30名ほどで使う、Notion の代わりのとにかく速いノート。本文はただの Markdown。社内サーバー1台で `docker compose up` するだけで動きます。

## 起動

```sh
git clone https://github.com/ymiyamoto63/simple-note.git
cd simple-note
cp .env.example .env     # TLS_HOSTS にサーバー名・IP を書く（下の「HTTPS」）
docker compose up -d --build
# → https://<このサーバー>:8443（http://<このサーバー>:8080 で開いても https へ移ります）
```

- 初回はブラウザで名前を聞かれます。編集者として表示されるだけで、ログインはありません（社内 LAN 限定で使う前提）。
- データは `./data/` に入ります（`notes.db` と添付の `files/`）。
- 止める: `docker compose down`。更新: `git pull` してから `docker compose up -d --build`。
- ポートを変える: `.env` に `PORT=80`（http）・`HTTPS_PORT=443`（https）など。

### HTTPS

https で開くと、音声入力（マイク）やクリップボードへの直接コピーなど、安全な接続でしか使えないブラウザの機能が使えます。社内 LAN には公開ドメインが無いので、次のどちらかの証明書を使います。

**A. 自動のローカル CA（既定）** — 初回起動時に「軽量ノート ローカル CA」とサーバー証明書を `./data/tls/` に作ります。

1. `.env` の `TLS_HOSTS` に、利用者がアドレスバーに打つ名前と IP をすべて書く（例: `TLS_HOSTS=notes.example.local,192.168.1.10`）。書き換えたら `docker compose up -d` で再起動すると、サーバー証明書だけ作り直します（CA はそのままなので入れ直し不要）。
2. 各 PC・スマホに CA を1回入れる。`http://<このサーバー>:8080/ca.crt` からダウンロードできます。
   - Windows（Chrome・Edge）: ダウンロードした `light-notes-ca.crt` を開く →「証明書のインストール」→「現在のユーザー」→「証明書をすべて次のストアに配置する」→「信頼されたルート証明機関」。台数が多ければ情シスにグループ ポリシー / Intune で配ってもらうのが楽です。
   - Mac: ダブルクリックでキーチェーンに追加 → 証明書を開いて「信頼」を「常に信頼」に。
   - Android: 設定 →「セキュリティ」→「暗号化と認証情報」→「証明書のインストール」→「CA 証明書」で選ぶ（機種で名前が少し違います）。
   - iPhone / iPad: ダウンロード後に 設定 →「プロファイルがダウンロードされました」でインストール → 一般 → 情報 →「証明書信頼設定」でオンにする。
3. サーバー証明書は 825 日有効で、期限の 30 日前に自動で作り直します（再起動不要）。

CA の秘密鍵（`./data/tls/ca.key`）があると、CA を入れた端末に対してどのサイトの偽証明書も作れてしまいます。`./data` は今までどおりサーバー管理者だけが触れるようにしてください。CA を入れていない端末は https を開くと警告が出ます（その間は http のままでも使えます）。

**B. 会社の証明書** — 社内 CA などが出したサーバー証明書があれば、`./data/tls/` に置いて `.env` で指します。各端末への CA の配布は不要です。

```sh
TLS_CERT=/data/tls/company.crt   # 中間証明書があれば後ろにつなげる
TLS_KEY=/data/tls/company.key
```

ファイルを差し替えると翌日までに読み直します（すぐ反映したい時は再起動）。

**http からの移り方** — http で開くと https へ転送します。前から使っていた端末は、手元に残った送信待ちの変更を http のまま送り終えてから自動で https に移ります（https 側の証明書が信頼されていない端末は移らずに http のまま）。移った先では最初の1回だけ全ページを読み込み直し、名前は引き継ぎます（トグルの開閉・最近見たページ・更新のお知らせは端末内の記録なので引き継がれません）。https をやめる時は `.env` に `HTTPS=0`。

### バックアップ

毎晩3時以降に1回、`./backups/` へ自動で取ります（`notes-YYYY-MM-DD.db` を14日分と、添付の `files/`）。`./backups` は NAS など別のディスクにしておくと安心です（`compose.yaml` の `./backups:/backups` の左側を書き換える）。時刻と日数は `.env` の `BACKUP_HOUR` / `BACKUP_KEEP_DAYS` で変えられます。

戻すとき: `docker compose down` → `./data/notes.db` を消して、戻したい日の `notes-….db` を `./data/notes.db` としてコピー、`./backups/files/` の中身を `./data/files/` にコピー → `docker compose up -d`。

手で取る場合は `./data/` を丸ごとコピーすれば足ります。動かしたままコピーする場合は、SQLite の安全なコピーを取ってから `./data/backup.db` と `./data/files/` を退避してください。

```sh
docker compose exec notes node -e "new (require('node:sqlite').DatabaseSync)('/data/notes.db').exec(\"VACUUM INTO '/data/backup.db'\")"
```

SharePoint への自動コピー（下記）を有効にすると、全ページが `.md` で SharePoint にも残ります。

## 使い方

| 操作 | キー |
|---|---|
| ページを探す・新規作成・コマンド | Cmd/Ctrl + K |
| 新しいページ | `c`（入力欄の外で） |
| ブロックを挿入（見出し・表・トグル・図…） | 行頭で `/` |
| 見出し1〜3 | Cmd+Option / Ctrl+Alt + 1〜3 |
| チェックリスト・箇条書き・番号リスト | Cmd+Option / Ctrl+Alt + 4・5・6 |
| トグル・コード・ページへのリンク | Cmd+Option / Ctrl+Alt + 7・8・9 |
| 表・Mermaid 図・引用 | Cmd+Option / Ctrl+Alt + T・G・Q |
| 区切り線・画像/ファイル・今日の日付 | Cmd+Option / Ctrl+Alt + -・P・; |
| ページへのリンク | `[[` |
| トグルの開閉 | Cmd/Ctrl + Enter |
| 戻る・進む | Cmd/Ctrl + [ / ] |
| 音声入力の開始・停止 | Cmd/Ctrl + Shift + Space（話している間は Esc でも止まる） |

- `/` メニューの各項目の右にショートカットが出ます。見出し・リスト・引用のキーは今の行（選んだ行）を変え、もう一度押すと元に戻ります。トグルとコードは選んだ行を中に包みます。数字の並びは Notion と同じです。
- Excel の範囲を貼ると Markdown の表になります（Shift を押しながら貼るとそのまま）。
- 表は見出しのクリックで並べ替え、「絞り込み」で行を絞り込めます（例: `担当:佐藤`、`金額>1000`、`-完了`）。数の列には下に合計が出て、クリックで平均・最大・最小に切り替わります。どれも見え方が変わるだけで、本文の Markdown は変わりません（ページを開き直すと元の並びに戻ります）。
- 画像を貼るとすぐ表示され、裏でサーバーに保存されます。
- 同じページを同時に編集しても、別の行なら自動で統合します。同じ行がぶつかった時だけ、どちらを残すか聞きます。
- 履歴は「10分おき」か「編集者が替わった時」に控えます。ゴミ箱は30日。
- **ワークスペース**：左メニューに、ページの置き場所（ディレクトリのようなもの）が入れ子で並びます。ページ上部の欄に「開発/設計」のように `/` 区切りで書くと入れ子になります。左メニューの ＋ で新しいワークスペース（最初のページも一緒に作ります）、名前のダブルクリックか ✎ で改名（配下ごと移ります）、ページをドラッグして別のワークスペースへ移せます。Cmd+K で `in:開発` と打つと配下も含めて絞り込めます。狭い画面では左上の ☰ で開きます。タグは廃止しました（過去のタグの値はデータベースに残っていますが、表示も検索もしません）。
- **テンプレート**：ワークスペースを「テンプレート」にしたページが、空のページの上にボタンで出ます。`{{日付}}` `{{時刻}}` `{{名前}}` `{{タイトル}}` は作成時に埋まります（タイトルにも使えます）。
- **更新のお知らせ**：自分が書いたことのあるページを他の人が更新すると、右上の 🔔 に件数が出ます。Cmd+K を開いた直後の一番上にも出ます（この端末だけで数えます）。
- **このページへのリンク**：ページの下に、リンクしているページとその行、リンクはないが名前が出てくるページが出ます。
- **表の書き出し**：表の上の「CSV」「Excel」で、表示中（絞り込み・並べ替え後）の行をダウンロードします。数は Excel でも数として入ります。
- **目次**：見出しが2つ以上あるページは、広い画面では右側に、狭い画面では ☰ で目次が出ます。🔗 でその見出しへのリンクをコピーでき、Teams やメールから開くとその位置まで飛びます（`/p/ID#見出し`）。⋯ メニューの「リンクをコピー」でページのリンクも取れます。
- **名前を変えてもリンクはそのまま**：リンクはページの ID を指すので切れません。さらに、他のページに貼ったリンクの表示名が旧名のままなら、自動で新しい名前に書き換えます。
- **ファイルの添付**：PDF・Excel などをページのどこに落としても添付され、本文にリンク（📎）が入ります。貼り付けでも可。100MBまで。
- **ゴミ箱**：削除の直後に出る「元に戻す」で一手で戻せます。30日間はゴミ箱からも戻せます。
- **音声入力**：ページ右上の 🎤（または Cmd/Ctrl + Shift + Space）で話すと、カーソル位置に文字が入ります（話し途中は薄く表示、確定した文だけ本文に入る。もう一度押すと止まる。Cmd/Ctrl+Z で1文ずつ戻せる）。認識は Chrome が端末の中だけで行い、**音声は社外にもサーバーにも送りません**。使えるのは PC 版の Chrome 139 以降（Windows / Mac / Linux）で、初回だけ日本語の認識データを端末に入れます。Android など端末内で認識できないブラウザではボタンは出ません（スマホは Gboard などキーボードのマイクを使ってください）。
  - **https が必要です**。ブラウザは http のページにマイクを使わせません。社内 CA の証明書で https にするか、情シスに Chrome ポリシー [`OverrideSecurityRestrictionsOnInsecureOrigin`](https://chromeenterprise.google/policies/#OverrideSecurityRestrictionsOnInsecureOrigin) へ `http://<このサーバー>:8080` を登録してもらってください（試すだけなら `chrome://flags/#unsafely-treat-insecure-origin-as-secure`）。http のままだと 🎤 を押したときに案内が出ます。

## しくみ

```
ブラウザ（Preact + CodeMirror 6）
  全ページを手元のメモリと IndexedDB に持つ → 表示・検索・ページ移動は通信なし
  ↕ HTTPS（保存・差分の取得） / WebSocket wss（「変わった」「編集中」の合図）
社内サーバー: Docker コンテナ1つ（Node.js 24 + Hono）
  ./data/notes.db  … SQLite。正本
  ./data/files/    … 添付（中身の sha256 がファイル名）
  ./data/tls/      … 証明書（自動のローカル CA とサーバー証明書）
  ↓ 外向きのみ（任意）
Microsoft 365: SharePoint へのコピー / Teams 会議の要約の取り込み
```

- 打鍵が0.8秒止まったらサーバーへ送ります。手元（IndexedDB）には即時保存するので、サーバーが止まっていても書けて、復帰後に送ります。
- 競合は版番号で検知し、ブラウザで3方向マージします。
- サーバーの TypeScript は Node.js がそのまま実行します（ビルド不要）。DB は Node.js 内蔵の `node:sqlite`。

## Microsoft 365 連携（任意）

`.env.example` を `.env` にコピーし、必要な所を埋めて `docker compose up -d` し直します。サーバーから `login.microsoftonline.com` と `graph.microsoft.com` へ外向きに出られれば動きます（外からの受信は不要）。

### 共通: Entra ID のアプリ登録

1. Entra 管理センター → アプリの登録 → 新規登録（リダイレクト URI は不要）
2. 証明書とシークレット → クライアント シークレットを作成
3. API のアクセス許可 → Microsoft Graph → **アプリケーションの許可** を追加し、管理者の同意を与える
4. `.env` に `M365_TENANT_ID` / `M365_CLIENT_ID` / `M365_CLIENT_SECRET`

### SharePoint への自動コピー

- 正本はサーバーで、変わったページだけを数分おき（既定5分）に `.md` で書き出します。SharePoint 側で編集しても取り込みません（片方向）。
- 置き方: `/<ワークスペース>/<タイトル>.md`（入れ子のワークスペースはフォルダの入れ子）、添付は `/attachments/`。本文中の画像リンクも `attachments/…` に書き換えます。ゴミ箱に入れたページは SharePoint からも消えます（SharePoint のごみ箱には残ります）。
- 権限: `Sites.Selected`（対象サイトに write を付与）がおすすめ。手軽に済ませるなら `Sites.ReadWrite.All`。
- `.env`: `SP_SITE=contoso.sharepoint.com:/sites/notes`、`SP_LIBRARY=軽量ノート`（先にドキュメントライブラリを作っておく）

### Teams 会議の議事録を自動で作る

- 15分おきに対象メンバーの予定表を見て、終わった Teams 会議に Copilot の要約ができていれば「議事録」ワークスペースにページを作ります。要約・宿題（チェックボックス）・録画の振り返りへのリンク入り。
- 同じ会議に対象メンバーが何人いても1ページだけ。要約は会議後、最大4時間ほどでできます（8時間前までさかのぼって確認）。
- 必要なもの:
  - 対象メンバーに **Microsoft 365 Copilot ライセンス**
  - 権限: `Calendars.Read`、`OnlineMeetings.Read.All`、`OnlineMeetingAiInsight.Read.All`
  - Teams 管理者による **アプリケーション アクセス ポリシー**（このアプリが対象メンバーの会議を読めるようにする）
    ```powershell
    New-CsApplicationAccessPolicy -Identity LightNotes -AppIds "<M365_CLIENT_ID>"
    Grant-CsApplicationAccessPolicy -PolicyName LightNotes -Identity sato@contoso.com
    ```
- `.env`: `MEETING_USERS=sato@contoso.com,suzuki@contoso.com`
- チャネル会議は対象外です（Microsoft の API の制限）。

## Copilot 連携（API なし）

社内の Microsoft 365 Copilot を、Web 版を横に並べて使います（Copilot は他のサイトの中に埋め込めず、API も使わない前提のため）。

- 本文を右クリックすると「Copilot」メニューが出ます。選んだ部分（選んでいなければページ全体）をプロンプトに差し込んでクリップボードへ入れ、画面右端に Copilot の窓を開きます。Copilot の入力欄で Ctrl+V → 送信するだけです。Shift+右クリックはブラウザ標準のメニュー。
- 窓は1つだけ。2回目からは前に出すだけなので、会話は消えません。上部の「Copilot」ボタンでも開けます。Chrome で Copilot のページを「アプリとしてインストール」しておくと、アドレスバーのない細い窓になります。
- Copilot の回答をコピーして本文に貼ると、見出し・箇条書き・表・コード・リンクを Markdown に直して入れます（Web ページや Word からの貼り付けも同じ）。Shift を押しながら貼ると文字だけ。
- メニューの中身は「Copilotプロンプト」というページ（右クリック →「メニューを編集…」で作られます）。`## 見出し` がメニュー名、その下がプロンプト。`{選択}` `{タイトル}` が差し込まれます。チーム全員で共有されます。ページ冒頭の `URL:` を書き換えると、開く先を社内の Copilot エージェント等に変えられます。
- https ならクリップボード API で書きます。http のまま使っている時は昔ながらの方法（`execCommand("copy")`）に切り替えます。どちらも Chrome・Edge で動作します。

## 開発

```sh
npm install
npm run build && npm run dev:api   # サーバー :8787（./data を使う）
npm run dev                        # 画面 :5173（/api を :8787 へ転送）
npm run dev:https                  # 画面を https で :5173。LAN のスマホ等からも開ける（証明書は ./data/tls、CA は https://<PC>:5173/ca.crt）
npm test                           # 単体テスト
npm run typecheck
npm run build:demo                 # サーバーをブラウザ内のモックにした1ファイル版（dist-demo/demo.html）
```

Node.js 22.18 以上が必要です（TypeScript をそのまま実行するため）。

PC の `localhost` は http でも安全な接続として扱われるので、マイク・クリップボードは `npm run dev` のままで試せます。スマホなど別の端末から試す時だけ `npm run dev:https` を使います（`dev:api` は Vite の裏にいるので http のまま）。証明書に入る名前は PC の名前と IP、足りなければ `TLS_HOSTS=... npm run dev:https`。

## 構成

```
server/      サーバー（main: 起動と WebSocket、app: API、db: SQLite、tls: 証明書、sharepoint / meetings: Microsoft 365 連携）
shared/      サーバーと画面で共有する型と front matter
src/lib/     ストア（ローカル優先・同期・マージ）、検索（Web Worker）、remote/server.ts（サーバーとの通信）
src/editor/  CodeMirror 6 のライブプレビュー、表・トグル・Mermaid、補完、貼り付け
src/ui/      画面
src/demo/    デモ版のモック
```
