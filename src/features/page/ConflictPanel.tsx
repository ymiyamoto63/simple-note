import { nameOf } from "../../kit/util";
import { lineDiff } from "../../note/merge";
import { chooseVersion } from "../../store";

/** 同じ行がぶつかった時に、どちらの版を残すかを選ぶ */
export function ConflictPanel({ id, mine, theirs, who }: { id: string; mine: string; theirs: string; who: string }) {
  const diff = lineDiff(theirs, mine);
  return (
    <div class="conflict">
      <p>
        <b>{nameOf(who)}さん</b>の変更と同じ行がぶつかりました。どちらの版を残しますか？ 残さなかった方も履歴から戻せます。
      </p>
      <pre class="diff">
        {diff.map((d, i) => (
          <div key={i} class={`diff-${d.kind}`}>
            {d.kind === "add" ? "自分 + " : d.kind === "del" ? "相手 − " : "       "}
            {d.text}
          </div>
        ))}
      </pre>
      <div class="conflict-actions">
        <button class="primary" onClick={() => void chooseVersion(id, "mine")}>
          自分の版を使う
        </button>
        <button onClick={() => void chooseVersion(id, "theirs")}>{nameOf(who)}さんの版を使う</button>
      </div>
    </div>
  );
}
