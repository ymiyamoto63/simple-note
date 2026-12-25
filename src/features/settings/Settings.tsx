import { useEffect, useState } from "preact/hooks";
import type { DiskSpace, ServerStatus } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { serverStatus, state } from "../../store";
import { setTheme } from "../../kit/theme";
import { ProfileForm } from "../account/ProfileForm";
import { SignedIn } from "../account/SignedIn";
import { useTheme } from "../../kit/useTheme";
import { fileSize as size, timeAgo } from "../../kit/util";

const when = (t: number) => new Date(t).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const space = (d: DiskSpace) => (d ? `空き ${size(d.free)} / ${size(d.total)}` : "分かりません");

/** プロファイルとログイン、サーバーの調子（バックアップ・ディスク） */
export function Settings() {
  const [status, setStatus] = useState<ServerStatus | null | undefined>(undefined);
  const [err, setErr] = useState("");
  useEffect(() => {
    serverStatus().then(setStatus, (e) => setErr(errorText(e)));
  }, []);
  const theme = useTheme();
  const b = status?.backup;
  return (
    <div class="home settings">
      <h1>設定</h1>
      <section>
        <h2>プロファイル</h2>
        {state.account && <ProfileForm key={state.account.id} me={state.account} />}
      </section>
      {state.account && import.meta.env.VITE_DEMO !== "1" && (
        <section>
          <h2>ログイン</h2>
          <SignedIn me={state.account} />
        </section>
      )}
      <section>
        <h2>画面の明るさ</h2>
        <div class="seg">
          <button class={theme === "dark" ? "" : "is-on"} aria-pressed={theme !== "dark"} onClick={() => setTheme("light")}>
            ライト
          </button>
          <button class={theme === "dark" ? "is-on" : ""} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
            ダーク
          </button>
        </div>
      </section>
      {(err || status !== null) && (
        <section>
          <h2>サーバーの状態</h2>
          {err && <p class="muted">{err}</p>}
          {!err && status === undefined && <p class="muted">読み込み中…</p>}
          {status?.warnings.map((w) => (
            <p key={w} class="status-warn">{w}。管理者に知らせてください。</p>
          ))}
          {status && (
            <dl class="status">
              <dt>最後のバックアップ</dt>
              <dd>{!b ? "自動バックアップは止めてあります" : b.last ? `${when(b.last.at)}（${timeAgo(b.last.at)}）・${b.last.pages}ページ・${size(b.last.size)}` : "まだありません。毎晩1回、自動で取ります"}</dd>
              {b?.error && (
                <>
                  <dt>失敗の理由</dt>
                  <dd>
                    {when(b.error.at)}　{b.error.message}
                  </dd>
                </>
              )}
              {status.skipped?.length > 0 && (
                <>
                  <dt>SharePoint に未コピー</dt>
                  <dd>
                    {status.skipped.slice(0, 20).map((s) => (
                      <div key={s.title} title={s.error}>
                        {s.title}
                      </div>
                    ))}
                    {status.skipped.length > 20 && <div>ほか {status.skipped.length - 20} 件</div>}
                  </dd>
                </>
              )}
              <dt>サーバーのディスク</dt>
              <dd>{space(status.dataDisk)}</dd>
              {b && (
                <>
                  <dt>バックアップ先のディスク</dt>
                  <dd>
                    {space(status.backupDisk)}
                    {status.sameDisk && <div class="muted">本体と同じディスクのようです。故障すると両方失うので、NAS など別のディスクを勧めます（.env の BACKUP_PATH）</div>}
                  </dd>
                </>
              )}
            </dl>
          )}
        </section>
      )}
    </div>
  );
}
