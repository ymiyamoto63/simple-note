import { useState } from "preact/hooks";
import type { Member } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { toast } from "../../kit/toast";
import { changePassword, signOut } from "../../store";
import { Field } from "./Field";

/** パスワードの変更とログアウト */
export function SignedIn({ me }: { me: Member }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await what();
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  const change = async () => {
    await changePassword(current, next);
    setCurrent("");
    setNext("");
    toast("パスワードを変えました。ほかの端末ではログインし直しになります");
  };
  return (
    <>
      <p class="muted">{me.email} でログインしています</p>
      <details>
        <summary>パスワードを変える</summary>
        <form
          class="fields"
          onSubmit={(e) => {
            e.preventDefault();
            void run(change);
          }}
        >
          <input type="hidden" name="username" autoComplete="username" value={me.email} />
          <Field label="今のパスワード" name="current" type="password" autoComplete="current-password" maxLength={200} required value={current} onValue={setCurrent} />
          <Field label="新しいパスワード" name="next" type="password" autoComplete="new-password" minLength={8} maxLength={200} required value={next} onValue={setNext} note="8文字以上" />
          <div class="field-actions">
            <button class="primary" type="submit" disabled={busy}>
              変更する
            </button>
          </div>
        </form>
      </details>
      {error && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
      <button class="plain-button" disabled={busy} onClick={() => void run(signOut)}>
        ログアウト
      </button>
      <p class="muted">ログアウトすると、この端末に控えたページも消します。</p>
    </>
  );
}
