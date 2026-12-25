import { useState } from "preact/hooks";
import { sameName } from "../../../shared/people";
import { saveMyName, state, usedNames } from "../../store";

/**
 * 編集者として表示する名前。ログインが無いので、同じ名前の人がいるとお知らせややることが混ざる。
 * すでに使われている名前なら、本人か（別の端末・ブラウザ）を確かめてから決める
 */
export function NameForm({ submit, autoFocus = false }: { submit: string; autoFocus?: boolean }) {
  const [name, setName] = useState(state.me);
  const [taken, setTaken] = useState("");
  const [busy, setBusy] = useState(false);
  const value = name.trim();
  const ask = async () => {
    if (!value || value === state.me || busy) return;
    setBusy(true);
    // 返事が遅い時に、使い始めるのを待たせない
    const names = await Promise.race([usedNames(), new Promise<string[]>((r) => setTimeout(() => r([]), 3000))]);
    setBusy(false);
    const same = names.find((n) => sameName(n, value));
    if (same && !(state.me && sameName(same, state.me))) setTaken(value);
    else void saveMyName(value);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void ask();
      }}
    >
      <label class="name-field">
        <span>お名前</span>
        <span class="name-row">
          <input
            class="name-input"
            name="name"
            placeholder="例：宮本"
            maxLength={40}
            autoComplete="name"
            required
            value={name}
            onInput={(e) => {
              setName(e.currentTarget.value);
              setTaken("");
            }}
            ref={(el) => {
              if (el && autoFocus && !el.dataset.focused) {
                el.dataset.focused = "1";
                el.focus();
              }
            }}
          />
          <button class="primary name-submit" type="submit" disabled={busy || !!taken}>
            {submit}
          </button>
        </span>
      </label>
      {taken && (
        <div class="name-taken" role="alert">
          <p>
            「{taken}」さんはすでに使っています。別の方なら、「{taken}（営業）」のように見分けられる名前にしてください。同じ名前だと、互いの更新のお知らせが届きません。
          </p>
          <button type="button" onClick={() => void saveMyName(taken)}>
            これは自分です（別の端末・ブラウザ）
          </button>
        </div>
      )}
    </form>
  );
}
