import { useEffect, useState } from "preact/hooks";
import { byText } from "../../../shared/collate";
import type { Member } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { navigate } from "../../kit/router";
import { members, state } from "../../store";
import { Avatar } from "./Avatar";

/** アカウントを作った人の一覧。部署ごとに並べる（部署が空の人は最後） */
export function Members() {
  const [all, setAll] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    members().then(setAll, (e) => setError(errorText(e)));
  }, []);
  const list = [...(all ?? [])].sort((a, b) => Number(!a.department) - Number(!b.department) || byText(a.department, b.department) || byText(a.name, b.name));
  return (
    <div class="home settings">
      <h1>メンバー</h1>
      {error && <p class="muted">{error}</p>}
      {!all && !error && <p class="muted">読み込み中…</p>}
      {list.map((m) => (
        <section key={m.id} class="member">
          <h2>
            <Avatar of={m} size={40} />
            {m.name}
            {m.id === state.account?.id && (
              <a
                href="/profile"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/profile");
                }}
              >
                編集する
              </a>
            )}
          </h2>
          <p class="member-line">{[m.department, m.title, m.rank].filter(Boolean).join("・") || "プロファイルはまだありません"}</p>
          {m.about && <p class="member-about">{m.about}</p>}
          <p class="muted">
            <a href={`mailto:${m.email}`}>{m.email}</a>
            {m.extension && `　${m.extension}`}
          </p>
        </section>
      ))}
    </div>
  );
}
