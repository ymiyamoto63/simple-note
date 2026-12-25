import { useEffect, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { addCommands } from "../../kit/commands";
import { Icon } from "../../kit/icons";
import { navigate } from "../../kit/router";
import { toast } from "../../kit/toast";
import { useDismiss } from "../../kit/useDismiss";
import { nextBody, nextTitle } from "../../note/nextPage";
import { isBlankNote } from "../../note/newNote";
import { checkTask, createPage, isWatched, setWatched, state } from "../../store";
import { type PanelKind, panelsFor } from "../copilot/domain/panels";
import { pageStale } from "../review/domain/stale";
import { pageKind } from "./domain/pageKind";
import { removePage } from "./removePage";
import { readAsk } from "../reads/reads";
import { hasSteps, newRun } from "../runs/domain/runs";
import { isRun, parseTasks } from "../../../shared/tasks";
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
  onStale: () => void;
  onEditInfo: () => void;
  onPrint: () => void;
  onCopilot: (kind: PanelKind) => void;
};

/** keys は検索欄（Ctrl+K）から呼ぶ時の別の呼び方。null は検索欄に出さない */
/** main は、開いてすぐ見える所に出す物。ほかは「ほかの操作…」の中 */
type Action = { label: string; keys: string | null; title?: string; danger?: boolean; main?: boolean; run: () => void };
type Group = { name?: string; actions: Action[] };

const DEMO = import.meta.env.VITE_DEMO === "1";
const COPILOT = "Copilot";
const COPY = "リンクをコピー";
const MANAGE = "管理";

/** ページの「⋯」メニュー。同じ操作を検索欄からも名前で呼べる */
export function PageMenu(props: Props) {
  const { copied } = props;
  const [menu, setMenu] = useState(false);
  /** 「ほかの操作…」を開いているか */
  const [rest, setRest] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), ".page-meta .menu-wrap");
  const swap = (on: boolean) => {
    setRest(on);
    // 押したボタンが消えるので、キーで続けられるように
    setTimeout(() => (box.current?.scrollTo(0, 0), box.current?.querySelector("button")?.focus()));
  };
  const groups = menu ? groupsOf(props).map((g) => ({ ...g, actions: g.actions.filter((a) => !a.main === rest) })).filter((g) => g.actions.length) : [];
  const latest = useRef(props);
  latest.current = props;
  useEffect(
    () =>
      addCommands(() =>
        groupsOf(latest.current)
          .flatMap(({ name, actions }) => actions.map((a) => ({ ...a, hint: name === COPILOT ? name : undefined })))
          .flatMap(({ label, keys, hint, run }) => (keys === null ? [] : [{ label, keys, hint, run }])),
      ),
    [],
  );
  return (
    <div class="menu-wrap">
      <button class="icon" title="メニュー" aria-expanded={menu} onClick={() => (setRest(false), setMenu(!menu))}>
        <Icon name="more" />
      </button>
      {menu && (
        <div class="menu page-menu" ref={box}>
          {rest && (
            <button class="menu-back" onClick={() => swap(false)}>
              <Icon name="back" size={14} />
              戻る
            </button>
          )}
          {groups.map((g) => (
            <div key={g.name} class="menu-group" role="group" aria-label={g.name}>
              {!rest && g.name === MANAGE && (
                <button aria-haspopup="menu" onClick={() => swap(true)}>
                  ほかの操作…
                </button>
              )}
              {rest && g.name && <div class="menu-head">{g.name}</div>}
              {g.actions.map((a) =>
                a.label === COPY ? (
                  // コピーできたことを、押した場所で見せてから閉じる
                  <button key={a.label} onClick={() => void props.onCopyLink().then((ok) => setTimeout(() => setMenu(false), ok ? 700 : 0))}>
                    {copied ? (
                      <span class="did">
                        <Icon name="done" size={16} />
                        コピーしました
                      </span>
                    ) : (
                      COPY
                    )}
                  </button>
                ) : (
                  <button key={a.label} title={a.title} class={a.danger ? "danger" : ""} onClick={() => (setMenu(false), a.run())}>
                    {a.label}
                  </button>
                ),
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function groupsOf({ page, onCopyLink, onHistory, onFiles, onSlides, onAskRead, onStale, onEditInfo, onPrint, onCopilot }: Props): Group[] {
  const { id } = page;
  const kind = pageKind(page);
  const stale = pageStale(page.body);
  const watched = isWatched(page);
  return [
    {
      actions: [
        { main: true, label: COPY, keys: "link url りんく URL 共有 きょうゆう コピー", run: () => void onCopyLink().then((ok) => ok && toast("リンクをコピーしました")) },
        { main: true, label: "履歴", keys: "history りれき 前の版 バージョン 版", run: onHistory },
        {
          main: true,
          label: watched ? "更新のお知らせを止める" : "このページを見守る",
          keys: "watch みまもる 見守る 通知 お知らせ",
          run: () => {
            setWatched(id, !watched);
            toast(watched ? "このページの更新のお知らせを止めました" : "このページが更新されたら 🔔 でお知らせします");
          },
        },
      ],
    },
    {
      name: "作る",
      actions: [
        {
          main: kind === "minutes",
          label: "次回のページを作る",
          keys: "next じかい 議事録 定例 会議",
          title: "題名と日時を今日に直し、見出し・参加者・リンクと、終わっていないやることだけを引き継ぎます",
          run: () => makeNext(page),
        },
        ...(hasSteps(page.body) && !isRun(page.body)
          ? [{ main: kind === "steps", label: "この手順を実行する", keys: "run てじゅん 手順 実行 作業記録", title: "チェックを外した写しを作り、だれがいつチェックしたかを残します。このページは変わりません", run: () => startRun(page) }]
          : []),
        {
          main: true,
          label: "このページを複製",
          keys: "duplicate ふくせい 複製 コピーを作る",
          run: () => navigate(`/p/${createPage({ title: `${page.title} のコピー`, body: page.body, folder: page.folder }).id}`),
        },
      ],
    },
    {
      name: COPILOT,
      // 何も書いていないページから作れるのは、図だけ
      actions: panelsFor(page.body).filter((p) => p.kind === "draft" || !isBlankNote(page.body)).map(({ kind: panel, ...p }) => ({ ...p, main: panel === (kind === "design" ? "review" : kind), run: () => onCopilot(panel) })),
    },
    {
      name: "見せる・渡す",
      actions: [
        { main: true, label: "発表する", keys: "slide presentation はっぴょう スライド 全画面 プレゼン", run: onSlides },
        { label: readAsk(id) ? "読んだ確認を頼み直す" : "読んだ確認を頼む", keys: "read 確認 かくにん 既読 回覧", run: onAskRead },
        { main: true, label: "印刷 / PDF に保存", keys: "print pdf いんさつ", run: onPrint },
        { label: "Markdownでダウンロード", keys: "download export 書き出し だうんろーど ダウンロード", run: () => exportPage(page) },
      ],
    },
    {
      name: MANAGE,
      actions: [
        ...(DEMO ? [] : [{ label: "添付ファイル", keys: "file attachment てんぷ ファイル", run: onFiles }]),
        { label: stale ? "見直す日を変える" : "見直す日を決める", keys: "review stale みなおす 見直し 古い 期限", title: "その日になると、ホームの「見直し」に出ます", run: onStale },
        { label: "ページ情報（OKF）", keys: "okf metadata メタデータ 状態 種類", run: onEditInfo },
        // 消す操作は、早打ちの Enter で動かないように検索欄へ出さない
        { main: true, label: "ゴミ箱へ移動", keys: null, danger: true, run: () => void removePage(id, () => {}) },
      ],
    },
  ];
}

function makeNext(page: Page) {
  const next = createPage({ title: nextTitle(page.title, new Date(), new Date(page.createdAt)), body: nextBody(page.body), folder: page.folder });
  const left = parseTasks(page.body);
  navigate(`/p/${next.id}`);
  // 前回のページは変えないので、そのままだと「やること」に同じものが2つ並ぶ
  if (left.length) toast(`終わっていないやること${left.length}件を引き継ぎました`, { label: "前回の分は済みにする", run: () => left.forEach((t) => checkTask(page.id, t, true)) });
  else toast("次回のページを作りました");
}

function startRun(page: Page) {
  const run = createPage({ ...newRun(page, state.me), folder: page.folder });
  navigate(`/p/${run.id}`);
  toast("今回の作業記録を作りました。チェックを付けると、名前と時刻が残ります");
}
