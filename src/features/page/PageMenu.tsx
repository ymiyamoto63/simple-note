import { useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { shrinkPageRow } from "../../kit/feel";
import { Icon } from "../../kit/icons";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { useDismiss } from "../../kit/useDismiss";
import { nextBody, nextTitle } from "../../note/nextPage";
import { checkTask, createPage, deletePage, isWatched, restorePage, setWatched, state } from "../../store";
import { readAsk } from "../reads/reads";
import { hasSteps, isRun, newRun } from "../runs/domain/runs";
import { parseTasks } from "../tasks/domain/tasks";
import { exportPage } from "../transfer/export";

type Props = {
  page: Page;
  /** リンクをコピーした直後か */
  copied: boolean;
  onCopyLink: () => Promise<boolean>;
  onHistory: () => void;
  onFiles: () => void;
  onSlides: () => void;
  onAskRead: () => void;
  onEditInfo: () => void;
  onPrint: () => void;
};

/** ページの「⋯」メニュー */
export function PageMenu({ page, copied, onCopyLink, onHistory, onFiles, onSlides, onAskRead, onEditInfo, onPrint }: Props) {
  const id = page.id;
  const [menu, setMenu] = useState(false);
  useDismiss(menu, () => setMenu(false), ".page-meta .menu-wrap");
  return (
    <div class="menu-wrap">
      <button class="icon" title="メニュー" aria-expanded={menu} onClick={() => setMenu(!menu)}>
        <Icon name="more" />
      </button>
      {menu && (
        <div class="menu">
          <button onClick={() => (onHistory(), setMenu(false))}>履歴</button>
          {import.meta.env.VITE_DEMO !== "1" && <button onClick={() => (onFiles(), setMenu(false))}>添付ファイル</button>}
          <button
            onClick={() => {
              const on = !isWatched(id);
              setWatched(id, on);
              setMenu(false);
              toast(on ? "このページが更新されたら 🔔 でお知らせします" : "このページの更新のお知らせを止めました");
            }}
          >
            {isWatched(id) ? "更新のお知らせを止める" : "このページを見守る"}
          </button>
          <button onClick={() => void onCopyLink().then((ok) => setTimeout(() => setMenu(false), ok ? 700 : 0))}>
            {copied ? (
              <span class="did">
                <Icon name="done" size={16} />
                コピーしました
              </span>
            ) : (
              "リンクをコピー"
            )}
          </button>
          <button
            onClick={() => {
              const copy = createPage({ title: `${page.title} のコピー`, body: page.body, folder: page.folder });
              navigate(`/p/${copy.id}`);
            }}
          >
            このページを複製
          </button>
          <button
            title="題名と日時を今日に直し、見出し・参加者・リンクと、終わっていないやることだけを引き継ぎます"
            onClick={() => {
              const next = createPage({ title: nextTitle(page.title, new Date(), new Date(page.createdAt)), body: nextBody(page.body), folder: page.folder });
              const left = parseTasks(page.body);
              navigate(`/p/${next.id}`);
              // 前回のページは変えないので、そのままだと「やること」に同じものが2つ並ぶ
              if (left.length) toast(`終わっていないやること${left.length}件を引き継ぎました`, { label: "前回の分は済みにする", run: () => left.forEach((t) => checkTask(id, t, true)) });
              else toast("次回のページを作りました");
            }}
          >
            次回のページを作る
          </button>
          {hasSteps(page.body) && !isRun(page.body) && (
            <button
              title="チェックを外した写しを作り、だれがいつチェックしたかを残します。このページは変わりません"
              onClick={() => {
                const run = createPage({ ...newRun(page, state.me), folder: page.folder });
                navigate(`/p/${run.id}`);
                toast("今回の作業記録を作りました。チェックを付けると、名前と時刻が残ります");
              }}
            >
              この手順を実行する
            </button>
          )}
          <button onClick={() => (onSlides(), setMenu(false))}>発表する</button>
          <button onClick={() => (onAskRead(), setMenu(false))}>{readAsk(id) ? "読んだ確認を頼み直す" : "読んだ確認を頼む"}</button>
          <button
            onClick={() => {
              setMenu(false);
              onEditInfo();
            }}
          >
            ページ情報（OKF）
          </button>
          <button onClick={() => (setMenu(false), onPrint())}>印刷 / PDF に保存</button>
          <button onClick={() => (exportPage(page), setMenu(false))}>Markdownでダウンロード</button>
          <button
            class="danger"
            onClick={() => {
              const title = page.title || "無題";
              const saved = !!page.itemId;
              shrinkPageRow(id);
              const done = deletePage(id);
              navigate("/", true);
              // 認証が無く誰でも消せるので、消した直後に一手で戻せるようにする（30日間はゴミ箱からも戻せる）
              toast(
                `「${title}」をゴミ箱に移しました`,
                saved
                  ? {
                      label: "元に戻す",
                      run: () =>
                        void done.then(async () => {
                          const back = await restorePage(page.itemId!);
                          if (back) navigate(`/p/${back}`);
                        }).catch((e) => toast(`元に戻せませんでした。${errorText(e)}`)),
                    }
                  : undefined,
              );
            }}
          >
            ゴミ箱へ移動
          </button>
        </div>
      )}
    </div>
  );
}
