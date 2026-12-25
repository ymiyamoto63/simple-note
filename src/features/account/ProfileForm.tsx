import { useEffect, useState } from "preact/hooks";
import type { Member } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { members, saveProfile } from "../../store";
import { Field } from "./Field";

/** 書き方がそろうよう、ほかの人が入れた値を候補に出す項目 */
const SHARED = [
  ["department", "部署"],
  ["title", "役職"],
  ["rank", "ランク"],
] as const;

/** 自分のプロファイル。ログインした全員に見える */
export function ProfileForm({ me }: { me: Member }) {
  const [draft, setDraft] = useState(me);
  const [all, setAll] = useState<Member[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    members().then(setAll, () => {}); // 候補が出ないだけなので、つながらなくても入力はできる
  }, []);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await saveProfile(draft);
      toast("プロファイルを保存しました");
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <form
      class="fields"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="お名前" name="name" autoComplete="name" maxLength={40} required value={draft.name} onValue={(name) => setDraft({ ...draft, name })} />
      {draft.name.trim() !== me.name && <p class="muted">新しい名前は、これから書く分に付きます。過去に書いたページの名前は変わりません。「@{me.name}」と書かれたお知らせとやることは、新しい名前には届かなくなります。</p>}
      {SHARED.map(([key, label]) => (
        <div key={key}>
          <Field label={label} name={key} list={`all-${key}`} autoComplete="off" maxLength={60} value={draft[key]} onValue={(v) => setDraft({ ...draft, [key]: v })} />
          <datalist id={`all-${key}`}>
            {[...new Set(all.map((m) => m[key]).filter(Boolean))].map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </div>
      ))}
      <Field label="内線・連絡先" name="extension" autoComplete="off" maxLength={60} value={draft.extension} onValue={(extension) => setDraft({ ...draft, extension })} />
      <label class="field">
        <span>自己紹介</span>
        <textarea class="name-input" name="about" rows={3} maxLength={500} placeholder="担当している案件、得意なことなど" value={draft.about} onInput={(e) => setDraft({ ...draft, about: e.currentTarget.value })} />
      </label>
      {error && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
      <div class="field-actions">
        <button class="primary" type="submit" disabled={busy}>
          保存する
        </button>
        <a
          href="/members"
          onClick={(e) => {
            e.preventDefault();
            navigate("/members");
          }}
        >
          メンバーの一覧を見る
        </a>
      </div>
      <p class="muted">メールアドレスとプロファイルは、ログインした全員に見えます。</p>
    </form>
  );
}
