import { useMemo, useState } from "preact/hooks";
import { nameOf } from "../../kit/util";
import { mergeParts, type Side } from "../../note/merge";
import { settleConflict } from "../../store";

/** 同じ行がぶつかった時に、ぶつかった所ごとに、どちらの行を残すかを選ぶ */
export function ConflictPanel({ id, base, mine, theirs, who }: { id: string; base: string; mine: string; theirs: string; who: string }) {
  const spots = useMemo(() => {
    let above = "";
    return mergeParts(base, mine, theirs).flatMap((p) => {
      if (!("ok" in p)) return [{ ...p, above }];
      above = p.ok.filter((l) => l.trim()).at(-1) ?? above;
      return [];
    });
  }, [base, mine, theirs]);
  // 選んでいる間に本文が変わって、ぶつかる所が変わったら選び直してもらう
  const key = JSON.stringify(spots);
  const [chosen, setChosen] = useState<{ key: string; picks: (Side | undefined)[] }>({ key, picks: [] });
  const picks = chosen.key === key ? chosen.picks : [];
  const other = `${nameOf(who)}さん`;
  const names: [Side, string][] = [
    ["mine", "自分の行"],
    ["theirs", `${other}の行`],
    ["both", "両方"],
  ];
  const settle = (list: Side[]) => void settleConflict(id, list);
  const done = spots.flatMap((_s, i) => picks[i] ?? []);
  const [only] = spots;

  return (
    <div class="conflict">
      <p>
        <b>{other}</b>の変更と同じ行がぶつかりました{spots.length > 1 && `（${spots.length}か所）`}。残す方を選んでください。ほかの行は、両方の変更が入ります。
      </p>
      {spots.map((s, i) => (
        <div class="conflict-spot" key={i} role="group" aria-label={`ぶつかった所 ${i + 1}`}>
          {s.above && <div class="conflict-above">「{s.above}」の下</div>}
          <Lines who="自分" lines={s.mine} off={picks[i] === "theirs"} cls="is-mine" />
          <Lines who={other} lines={s.theirs} off={picks[i] === "mine"} cls="is-theirs" />
          {spots.length > 1 && (
            <div class="conflict-actions">
              {names.map(([side, label]) => (
                <button
                  key={side}
                  class={picks[i] === side ? "is-on" : ""}
                  aria-pressed={picks[i] === side}
                  onClick={() => setChosen({ key, picks: spots.map((_x, j) => (j === i ? side : picks[j])) })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      <div class="conflict-actions">
        {only && spots.length === 1 ? (
          names.map(([side, label]) => (
            <button key={side} onClick={() => settle([side])}>
              {side === "both" ? "両方を残す" : `${label}を残す`}
            </button>
          ))
        ) : (
          <>
            <button class="primary" disabled={done.length < spots.length} onClick={() => settle(done)}>
              {spots.length ? "選んだ内容にする" : "両方の変更を入れる"}
            </button>
            {done.length < spots.length && <span class="muted">あと{spots.length - done.length}か所</span>}
          </>
        )}
      </div>
      <p class="muted conflict-note">残さなかった方も、履歴から戻せます。</p>
    </div>
  );
}

function Lines({ who, lines, off, cls }: { who: string; lines: string[]; off: boolean; cls: string }) {
  const text = lines.join("\n");
  return (
    <div class={`conflict-lines ${cls}` + (off ? " is-off" : "")}>
      <span class="conflict-who">{who}</span>
      {text.trim() ? <pre>{text}</pre> : <span class="muted">（{lines.length ? "空の行" : "行を消した"}）</span>}
    </div>
  );
}
