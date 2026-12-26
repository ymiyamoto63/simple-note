import { useState } from "preact/hooks";
import { MIN_PASSWORD } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { Logo } from "../../kit/Logo";
import { register, signIn, state } from "../../store";
import { Field, FieldError } from "./Field";

/**
 * ログインとアカウント作り。
 * 名前だけで使っていた端末では、その名前を入れてアカウント作りから始める（同じ名前なら、書いたページやお知らせがつながる）
 */
export function SignIn() {
  const [isNew, setIsNew] = useState(!state.account && !!state.me);
  const [email, setEmail] = useState(state.account?.email ?? "");
  const [password, setPassword] = useState("");
  const [name, setName] = useState(state.me);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await (isNew ? register({ email, password, name }) : signIn(email, password)); // 済むと画面を開き直す
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const waiting = state.outbox.size;
  return (
    <div class="welcome-page">
      <div class="welcome-card">
        <div class="welcome-brand">
          <Logo height={52} />
        </div>
        <h1>{isNew ? "アカウントを作る" : "ログイン"}</h1>
        {waiting > 0 && <p class="welcome-note">まだ送っていない変更が {waiting} 件、この端末に残っています。ログインすると送られます。</p>}
        <form
          class="fields"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {isNew && (
            <Field label="お名前" name="name" autoComplete="name" placeholder="例：宮本" maxLength={40} required value={name} onValue={setName} note="書いた人として表示されます。前から使っている方は、同じ名前にすると、書いたページや自分宛てのやることがそのままつながります。" />
          )}
          <Field label="メールアドレス" name="email" type="email" autoComplete="username" maxLength={254} required value={email} onValue={setEmail} />
          <Field label="パスワード" name="password" type="password" autoComplete={isNew ? "new-password" : "current-password"} minLength={isNew ? MIN_PASSWORD : undefined} maxLength={200} required value={password} onValue={setPassword} note={isNew ? `${MIN_PASSWORD}文字以上` : undefined} />
          {!isSecureContext && <p class="muted">この接続は暗号化されていません。ほかのサービスで使っているパスワードは使わないでください。</p>}
          <FieldError text={error} />
          <button class="primary" type="submit" disabled={busy}>
            {isNew ? "アカウントを作って始める" : "ログイン"}
          </button>
        </form>
        <button
          class="ghost small"
          onClick={() => {
            setIsNew(!isNew);
            setError("");
          }}
        >
          {isNew ? "アカウントを持っている方はログイン" : "はじめての方はアカウントを作る"}
        </button>
        {!isNew && <p class="muted">パスワードを忘れた時は、サーバーの管理者に仮のパスワードを頼んでください。</p>}
      </div>
    </div>
  );
}
