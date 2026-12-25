import { useEffect, useRef, useState } from "preact/hooks";
import { confirmRemove } from "../../kit/confirmRemove";
import { errorText } from "../../kit/errorText";
import { sameName } from "../../../shared/people";
import { askRead, hasRead, isAsked, markRead, notYet, readAsk, readCandidates } from "./reads";
import { toast } from "../../kit/toast";
import { nameOf, timeAgo } from "../../kit/util";
import { Icon } from "../../kit/icons";

const failed = (e: unknown) => toast(`できませんでした。${errorText(e)}`);

/** 読んだ確認。頼まれた人には「読みました」を、全員にまだの人を見せる */
export function ReadBar({ id, asking, onAsked }: { id: string; asking: boolean; onAsked: () => void }) {
  const ask = readAsk(id);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (asking) return <AskForm id={id} names={ask?.names} onDone={onAsked} />;
  if (!ask) return null;
  const left = notYet(ask);
  const read = hasRead(ask);
  const run = (fn: Promise<void>) => {
    setBusy(true);
    void fn.catch(failed).finally(() => setBusy(false));
  };
  const end = async () => {
    const yes = await confirmRemove({ title: "読んだ確認を終えますか？", final: "だれが読んだかの記録も消え、元に戻せません。", ok: "確認を終える" });
    if (yes) run(askRead(id, null));
  };
  return (
    <div class="read-bar" role="status">
      <div class="read-bar-row">
        <span>
          <b>読んだ確認</b>
          <span class="muted">
            {nameOf(ask.by)}さん・{timeAgo(ask.at)}
          </span>
        </span>
        {isAsked(ask) &&
          (read ? (
            <button class="ghost small did" title="押すと取り消します" disabled={busy} onClick={() => run(markRead(id, false))}>
              <Icon name="done" size={15} />
              読みました
            </button>
          ) : (
            <button class="primary" disabled={busy} onClick={() => run(markRead(id, true))}>
              読みました
            </button>
          ))}
        <button class="ghost small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {left.length ? `まだ ${left.length}人` : "全員が読みました"}（{ask.names.length - left.length}/{ask.names.length}）
        </button>
      </div>
      {open && (
        <div class="read-bar-names">
          {left.length > 0 && (
            <p>
              <b>まだの人</b>
              {left.map(nameOf).join("、")}
            </p>
          )}
          {ask.reads.length > 0 && (
            <p>
              <b>読んだ人</b>
              {ask.reads.map((r) => `${nameOf(r.name)}（${timeAgo(r.at)}）`).join("、")}
            </p>
          )}
          <button class="ghost small" disabled={busy} onClick={() => void end()}>
            確認を終える
          </button>
        </div>
      )}
    </div>
  );
}

function AskForm({ id, names, onDone }: { id: string; names?: string[]; onDone: () => void }) {
  const [list, setList] = useState<string[]>(names ?? []);
  const [on, setOn] = useState(new Set(names ?? []));
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  // ページの途中まで読んでから頼んだ時も、選ぶ所を見せる
  useEffect(() => form.current?.scrollIntoView({ block: "nearest" }), [list.length]);
  useEffect(() => {
    void readCandidates().then((found) => {
      const all = [...(names ?? []), ...found.filter((f) => !names?.some((n) => sameName(n, f)))];
      setList(all);
      // 初めて頼む時は、全員を選んでおく
      if (!names) setOn(new Set(all));
    });
  }, []);
  const add = () => {
    const name = extra.trim().slice(0, 40);
    if (!name) return;
    const known = list.find((n) => sameName(n, name));
    if (!known) setList([...list, name]);
    setOn(new Set([...on, known ?? name]));
    setExtra("");
  };
  const flip = (name: string) => {
    const next = new Set(on);
    if (!next.delete(name)) next.add(name);
    setOn(next);
  };
  return (
    <div ref={form} class="read-bar is-form" role="group" aria-label="読んだ確認を頼む">
      <p>
        <b>だれに読んでもらいますか？</b>
        <button class="ghost small" onClick={() => setOn(on.size ? new Set() : new Set(list))}>
          {on.size ? "すべて外す" : "すべて選ぶ"}
        </button>
      </p>
      <div class="read-people">
        {list.map((n) => (
          <label key={n}>
            <input type="checkbox" checked={on.has(n)} onChange={() => flip(n)} />
            {nameOf(n)}
          </label>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input class="list-filter" value={extra} maxLength={40} placeholder="一覧にない人の名前" aria-label="一覧にない人の名前" onInput={(e) => setExtra(e.currentTarget.value)} />
        <button class="ghost small" type="submit">
          足す
        </button>
      </form>
      <p class="muted">名前は、その人のプロファイルの名前と同じにしてください。{names && "頼み直すと、「読みました」は全員分が数え直しになります。"}</p>
      <div class="read-bar-row">
        <button
          class="primary"
          disabled={busy || !on.size}
          onClick={() => {
            setBusy(true);
            askRead(id, list.filter((n) => on.has(n)))
              .then(() => (toast(`${on.size}人に読んだ確認を頼みました`), onDone()), failed)
              .finally(() => setBusy(false));
          }}
        >
          {on.size}人に頼む
        </button>
        <button class="ghost" onClick={onDone}>
          やめる
        </button>
      </div>
    </div>
  );
}
