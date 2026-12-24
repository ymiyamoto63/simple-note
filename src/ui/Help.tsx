import type { ComponentChildren } from "preact";
import { isMac, modKey } from "./util";

const alt = isMac ? "⌘⌥" : "Ctrl+Alt+";
const mod = isMac ? "⌘" : "Ctrl+";

function Keys({ rows }: { rows: [string, string][] }) {
  return (
    <dl class="keys">
      {rows.map(([what, key]) => (
        <div key={what}>
          <dt>{what}</dt>
          <dd>
            <kbd>{key}</kbd>
          </dd>
        </div>
      ))}
    </dl>
  );
}
const Part = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <section>
    <h2>{title}</h2>
    {children}
  </section>
);

/** 使い方。初めての人が読み切れる長さに保つ（細かい説明と管理者向けの手順は README） */
export function Help() {
  return (
    <div class="home help">
      <h1>使い方</h1>
      <Part title="まず覚える3つ">
        <ol>
          <li>
            <kbd>{modKey} K</kbd> でページを探す。見つからない名前を打って Enter で、新しいページになります。上の「新規」からも作れます。
          </li>
          <li>
            行の先頭で <kbd>/</kbd> を打つと、見出し・表・チェックリスト・図などを入れられます。
          </li>
          <li>保存は自動です。右上に「未保存」と出た時だけ、押して理由を確かめてください。</li>
        </ol>
      </Part>
      <Part title="書く">
        <ul>
          <li>ページは読む状態で開きます。書きたい所をクリックするか、Enter で書き始めます。</li>
          <li>
            <kbd>[[</kbd> で他のページへのリンク、<kbd>@</kbd> で人の名前、<kbd>〆</kbd> で期限を入れます。
          </li>
          <li>画像やファイルは、貼り付けるかページに落とすと添付されます（100MBまで）。</li>
          <li>Excel の範囲を貼ると表になります。表は見出しを押すと並べ替わります。</li>
          <li>
            <kbd>/</kbd> の「図」で、フローチャートやER図などのひな形を選べます。図は押すと大きく見られます。
          </li>
          <li>「開始」と「終了」の列がある表は、表の上の「予定表」で横棒のスケジュールになります。ひな形は <kbd>/wbs</kbd> で入ります。</li>
          <li>
            ページの種類・説明・状態（下書きなど）は、右上の … の「ページ情報（OKF）」か <kbd>/okf</kbd> で書けます。書かなくても構いません。
          </li>
          <li>同じページを何人で編集しても構いません。同じ行がぶつかった時だけ、どちらを残すか聞きます。</li>
        </ul>
      </Part>
      <Part title="探す・気付く">
        <ul>
          <li>
            <kbd>in:開発</kbd> <kbd>by:佐藤</kbd> <kbd>更新:今週</kbd> を付けると、場所・人・時期で絞り込めます。
          </li>
          <li>自分が書いたページや見守っているページの更新と、「@自分の名前」で呼ばれた時に、右上のベルに届きます。</li>
          <li>「やること」には、全ページの未完了のチェックが集まります。「@自分の名前」のある行が自分の分です。</li>
          <li>チェックが2つ以上あるリストには、進み具合の輪が出ます。自分の分を全部終えると、その日だけの絵が出ます（終えた分はそこから見直せます）。</li>
        </ul>
      </Part>
      <Part title="間違えた時">
        <ul>
          <li>削除したページは、直後の「元に戻す」か、30日間はゴミ箱から戻せます。</li>
          <li>ページ右上の … の「履歴」から、前の版に戻せます。戻しても今の版は残ります。</li>
        </ul>
      </Part>
      <Part title="ショートカット">
        <Keys
          rows={[
            ["ページを探す・作る", `${mod}K`],
            ["見つかっても新しく作る（検索中）", `${mod}Enter`],
            ["新しいページ（入力欄の外で）", "C"],
            ["この使い方（入力欄の外で）", "?"],
            ["戻る・進む", `${mod}[ / ]`],
            ["書き始める（読んでいる時）", "Enter"],
            ["ページの中を探す", `${mod}F`],
            ["太字・斜体", `${mod}B・I`],
            ["見出し1〜3", `${alt}1〜3`],
            ["チェックリスト・箇条書き・番号", `${alt}4・5・6`],
            ["トグル・コード・リンク", `${alt}7・8・9`],
            ["表・図・引用", `${alt}T・G・Q`],
            ["トグルの開閉", isMac ? "⌘Enter" : "Ctrl+Enter"],
          ]}
        />
      </Part>
    </div>
  );
}
