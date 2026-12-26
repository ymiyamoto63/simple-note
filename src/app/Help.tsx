import { useEffect, useMemo, useState } from "preact/hooks";
import { useAnchor } from "../kit/router";
import { combo } from "../kit/util";
import { searchFold } from "../../shared/normalize";
import { SCENES, SHORTCUTS, type Topic } from "./helpTopics";

/** `…` をキーの見た目にする */
const Text = ({ text }: { text: string }) => <>{text.split("`").map((s, i) => (i % 2 ? <kbd key={i}>{s}</kbd> : s))}</>;

/** 使い方。初めは覚える3つだけを見せ、残りはしたいことを選ぶか、言葉で探す */
export function Help() {
  const [scene, setScene] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const anchor = useAnchor();
  useEffect(() => {
    const at = SCENES.find((s) => s.id && s.id === anchor);
    if (at) setScene(at.name);
  }, [anchor]);
  const words = searchFold(q).split(/\s+/).filter(Boolean);
  const has = (s: string) => words.every((w) => searchFold(s).includes(w));
  const shown = useMemo(() => {
    if (!words.length) return SCENES.filter((s) => s.name === scene);
    // 場面の名前に当たれば、その場面を全部出す
    return SCENES.map((s) => ({ ...s, topics: has(s.name) ? s.topics : s.topics.filter((t) => has(plain(t))) })).filter((s) => s.topics.length);
  }, [q, scene]);
  const keys = words.length ? SHORTCUTS.filter(([what]) => has(what)) : SHORTCUTS;

  return (
    <div class="home help">
      <h1>使い方</h1>
      {!words.length && (
        <section>
          <h2>まず覚える3つ</h2>
          <ol>
            <li>
              <kbd>{combo("K")}</kbd> でページを探す。見つからない名前を打って Enter で、新しいページになります。上の「新規」からも作れます。
            </li>
            <li>
              行の先頭で <kbd>/</kbd> を打つと、見出し・表・チェックリスト・図などを入れられます。日本語入力のままの「／」や「・」でも出ます。
            </li>
            <li>保存は自動です。右上に「未保存」（スマホでは赤い件数）と出た時だけ、押して理由を確かめてください。</li>
          </ol>
        </section>
      )}
      <section>
        <h2>したいことから探す</h2>
        <input class="list-filter help-search" type="search" value={q} placeholder="言葉で探す（例：議事録、期限、画像）" aria-label="使い方を探す" onInput={(e) => setQ(e.currentTarget.value)} />
        {!words.length && (
          <div class="help-scenes" role="group" aria-label="したいこと">
            {SCENES.map((s) => (
              <button key={s.name} aria-pressed={s.name === scene} onClick={() => setScene(s.name === scene ? null : s.name)}>
                {s.name}
              </button>
            ))}
          </div>
        )}
        <div aria-live="polite">
          {shown.map((s) => (
            <div key={s.name}>
              <h3>{s.name}</h3>
              <ul>
                {s.topics.map((t) => (
                  <li key={t.text}>
                    <Text text={t.text} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {words.length > 0 && !shown.length && !keys.length && <p class="muted">見つかりません。別の言葉で探すか、したいことを選んでください。</p>}
        </div>
      </section>
      {keys.length > 0 && (
        <section>
          <h2>ショートカット</h2>
          <dl class="keys">
            {keys.map(([what, key]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>
                  <kbd>{key}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

const plain = (t: Topic) => `${t.text} ${t.keys ?? ""}`;
