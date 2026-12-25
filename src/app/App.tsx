import { useCallback, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { navigate, takeRestore, usePath } from "../kit/router";
import { redo, state, undo } from "../store";
import { useStore } from "../store/useStore";
import { Palette } from "../features/search/Palette";
import { PageView } from "../features/page/PageView";
import { Home } from "../features/home/Home";
import { Trash } from "../features/trash/Trash";
import { openCalendar, Tasks } from "../features/tasks/Tasks";
import { Decisions } from "../features/decisions/Decisions";
import { Overview } from "../features/overview/Overview";
import { Review } from "../features/review/Review";
import { SaveStatus } from "./SaveStatus";
import { Settings } from "../features/settings/Settings";
import { CrashGuard } from "./Crash";
import { isStale, onStale, switchVersion } from "../kit/version";
import { uploadCount } from "../features/files/domain/uploads";
import { Sidebar } from "../features/workspace/Sidebar";
import { isTypingTarget, modKey } from "../kit/util";
import { lazy, memo, Suspense } from "preact/compat";
import { askNotes } from "../features/copilot/askNotes";
import { copilotUrl } from "../features/copilot/promptPage";
import { openCopilot } from "../features/copilot/window";
import { AccountMenu } from "../features/account/AccountMenu";
import { Notices } from "../features/notices/Notices";
import { currentFolder, newPage } from "../features/page/newPage";
import { exportZip } from "../features/transfer/export";
import { pickNotes } from "../features/transfer/importNotes";
import { addCommands, type Command } from "../kit/commands";
import { allWorkspaces, summaryOf, summaryPath } from "../note/workspace";
import { toast as showToast, type ToastAction } from "../kit/toast";
import { getTheme, setTheme } from "../kit/theme";
import { useTheme } from "../kit/useTheme";
import { Icon } from "../kit/icons";

const DemoBar = import.meta.env.VITE_DEMO === "1" ? lazy(() => import("../demo/DemoBar").then((m) => ({ default: m.DemoBar }))) : null;
const Help = lazy(() => import("./Help").then((m) => ({ default: m.Help })));
const Ask = lazy(() => import("../features/copilot/Ask").then((m) => ({ default: m.Ask })));
const SignIn = lazy(() => import("../features/account/SignIn").then((m) => ({ default: m.SignIn })));
const ProfileScreen = lazy(() => import("../features/account/ProfileScreen").then((m) => ({ default: m.ProfileScreen })));
const Members = lazy(() => import("../features/account/Members").then((m) => ({ default: m.Members })));
const Timesheet = lazy(() => import("../features/evm/Timesheet").then((m) => ({ default: m.Timesheet })));
const RecapPaste = lazy(() => import("../features/teams/RecapPaste").then((m) => ({ default: m.RecapPaste })));
const SCREEN_TITLES: Record<string, string> = { "/ask": "ノートに質問する", "/minutes": "Teamsの要約から議事録を作る", "/tasks": "やること", "/timesheet": "実績の入力", "/decisions": "決定事項", "/review": "見直し", "/trash": "ゴミ箱", "/settings": "設定", "/profile": "プロファイル", "/members": "メンバー", "/help": "使い方" };

/** どの画面からでも、検索欄に名前を打って呼べる操作 */
function commands(): Command[] {
  const to = (label: string, keys: string, path: string): Command => ({ label, keys, run: () => navigate(path) });
  const next = getTheme() === "dark" ? "light" : "dark";
  return [
    to("ホーム", "home ほーむ トップ", "/"),
    to("やること", "todo task タスク 期限", "/tasks"),
    { label: "やることのカレンダー", keys: "calendar カレンダー かれんだー 予定 期限", run: openCalendar },
    to("実績の入力", "timesheet じっせき 工数 時間 作業時間 週次 実績表 EVM 工数管理", "/timesheet"),
    to("決定事項", "decision けってい 未決 みけつ 決まったこと", "/decisions"),
    to("見直し", "review みなおし 古いページ", "/review"),
    to("使い方", "help つかいかた ヘルプ ショートカット", "/help"),
    to("EVM の用語の説明", "evm 用語集 ようご 指標 SPI CPI EAC PV EV AC BAC SV CV ETC VAC TCPI 工数管理表", "/help#evm"),
    to("プロファイル", "profile ぷろふぁいる プロフィール 名前を変える 画像 写真 アイコン 部署 役職 ランク パスワード ログアウト logout", "/profile"),
    to("メンバー", "members めんばー 部署 役職 ランク 内線 連絡先 名簿", "/members"),
    to("設定", "settings せってい 明るさ バックアップ サーバーの状態", "/settings"),
    to("ゴミ箱", "trash ごみばこ 削除したページ", "/trash"),
    { label: "新しいページ", keys: "new しんき 新規作成", run: () => newPage("", currentFolder()) },
    { label: "Markdownを取り込む", keys: "import とりこみ 取り込み notion zip インポート", run: () => pickNotes(currentFolder()) },
    to("Teamsの要約から議事録を作る", "teams recap minutes ぎじろく 議事録 会議 まとめ 貼り付け 毎朝 定期 自動", "/minutes"),
    { label: "すべてMarkdownでダウンロード", keys: "export 書き出し エクスポート", run: () => void exportZip(state.pages.values()) },
    { label: next === "dark" ? "ダークモードにする" : "ライトモードにする", keys: "theme dark light ダーク ライト 配色 明るさ", run: () => setTheme(next) },
    { label: "ノートに質問する", keys: "ask copilot しつもん 質問 聞く AI", hint: "Copilot", run: () => askNotes() },
    { label: "Copilot を開く", keys: "copilot ai", run: () => openCopilot(copilotUrl()) },
    ...allWorkspaces(state.pages.values()).map((ws) => {
      const at = ws.lastIndexOf("/");
      return { label: `${ws.slice(at + 1)} のまとめ`, keys: "まとめ", hint: ws.slice(0, Math.max(0, at)), run: () => navigate(summaryPath(ws)) };
    }),
  ];
}
/** ログインが切れると、手元にページが残っていても、検索や新規作成は出さない */
const inUse = () => state.ready && !state.needLogin;
/** 左メニューを ☰ で引き出す幅か */
const isNarrow = () => matchMedia("(max-width: 899px)").matches;
const MemoSidebar = memo(Sidebar);

export function App() {
  useStore();
  const path = usePath();
  const [palette, setPalette] = useState(false);
  // 左メニュー: 広い画面では常に出す（隠したらこの端末に覚える）、狭い画面では ☰ で引き出す
  const [sideHidden, setSideHidden] = useState(() => localStorage.getItem("side-hidden") === "1");
  const [sideWidth, setSideWidth] = useState(() => {
    const saved = Number(localStorage.getItem("side-width"));
    return Number.isFinite(saved) && saved >= 180 && saved <= 480 ? saved : 260;
  });
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const resizeSide = useCallback((width: number) => {
    const next = Math.round(Math.min(480, Math.max(180, width)));
    setSideWidth(next);
    localStorage.setItem("side-width", String(next));
  }, []);
  /** 隠していても左メニューを出す */
  const showSide = useCallback(() => {
    if (isNarrow()) setDrawer(true);
    else {
      localStorage.setItem("side-hidden", "0");
      setSideHidden(false);
    }
  }, []);
  const toggleSide = () => {
    if (isNarrow()) setDrawer(!drawer);
    else {
      localStorage.setItem("side-hidden", sideHidden ? "0" : "1");
      setSideHidden(!sideHidden);
    }
  };
  const [toast, setToast] = useState<{ text: string; action?: ToastAction } | null>(null);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const show = (v: { text: string; action?: ToastAction }, ms: number) => {
      setToast(v);
      clearTimeout(t);
      t = setTimeout(() => setToast(null), ms);
    };
    const onDemo = (e: Event) => show({ text: (e as CustomEvent<string>).detail }, 3000);
    const onApp = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; action?: ToastAction; ms: number }>).detail;
      show(d, d.ms);
    };
    addEventListener("demo-toast", onDemo);
    addEventListener("app-toast", onApp);
    return () => {
      removeEventListener("demo-toast", onDemo);
      removeEventListener("app-toast", onApp);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.isComposing && !e.repeat && !isTypingTarget(e.target)) {
        const key = e.key.toLowerCase();
        if (key === "z" && !e.shiftKey) {
          e.preventDefault();
          void undo().then((did) => did || dispatchEvent(new CustomEvent("edit-undo", { detail: true })));
          return;
        }
        if ((key === "y") || (key === "z" && e.shiftKey)) {
          e.preventDefault();
          void redo().then((did) => did || dispatchEvent(new CustomEvent("edit-undo", { detail: false })));
          return;
        }
      }
      // 自動保存なので本来は要らないが、つい押す人に「保存できている」と返す（ブラウザの「ページを保存」は出さない）
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!e.repeat) dispatchEvent(new Event("save-asked"));
        return;
      }
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (!inUse()) return;
        setPalette((v) => !v);
        return;
      }
      if (mod && e.key === "[") {
        e.preventDefault();
        history.back();
        return;
      }
      if (mod && e.key === "]") {
        e.preventDefault();
        history.forward();
        return;
      }
      // 画像・図・履歴などを上に重ねて見ている間は、後ろの画面を動かさない
      if (document.querySelector(".drawer-backdrop, .image-view, .diagram-view, .slides")) return;
      if (!inUse()) return;
      // エディタの外で c 一打で新規作成（Cmd+N はブラウザに奪われるため）
      if (!mod && !e.altKey && e.key === "c" && !isTypingTarget(e.target) && !palette) {
        e.preventDefault();
        newPage("", currentFolder());
      }
      if (!mod && !e.altKey && e.key === "?" && !isTypingTarget(e.target) && !palette) {
        e.preventDefault();
        navigate("/help");
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [palette]);

  useEffect(() => addCommands(commands), []);

  const workspace = summaryOf(path);
  const pageId = path.startsWith("/p/") ? path.slice(3) : null;
  // タブ・ブックマーク・閲覧履歴で見分けられるように
  const title = pageId ? state.pages.get(pageId)?.title.trim() || "無題" : workspace ? `${workspace} のまとめ` : (SCREEN_TITLES[path] ?? "");
  useEffect(() => {
    document.title = title && inUse() ? `${title} - ノート` : "ノート";
  }, [title, inUse()]);
  // ページ以外の画面は中身がすぐ出るので、ここで位置を決める（ページは PageView が本文を出してから）
  const shown = state.ready && state.firstSyncDone;
  useLayoutEffect(() => {
    if (shown && !pageId) scrollTo(0, takeRestore()?.y ?? 0);
  }, [path, shown]);

  return (
    <div class={"app" + (sideHidden ? "" : " has-side") + (drawer ? " is-drawer" : "")} style={`--side-width: ${sideWidth}px`}>
      <header class="topbar">
        <button class="icon side-toggle" title="ワークスペース" aria-label="ワークスペースを開く・閉じる" onClick={toggleSide}>
          <Icon name="menu" />
        </button>
        <a
          class="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <span class="brand-mark" />
          <span class="brand-name">ノート</span>
        </a>
        {state.needLogin ? (
          <span class="spacer" />
        ) : (
          <button class="search-trigger" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} />
            <span class="search-label">ページを開く・作る</span>
            <kbd>{modKey}K</kbd>
          </button>
        )}
        {inUse() && (
          <button
            class="new-page"
            title="新しいページ（入力欄の外で C）。ページを見ている時は、同じワークスペースに作ります"
            aria-label="新しいページ"
            onClick={() => {
              setDrawer(false);
              newPage("", currentFolder());
            }}
          >
            <Icon name="plus" size={16} />
            <span class="new-label">新規</span>
          </button>
        )}
        {!state.needLogin && (
          <button class="copilot-trigger" title="Copilot を画面の右に開く。本文の右クリックから、選んだ部分を Copilot に頼めます" onClick={() => openCopilot(copilotUrl())}>
            <Icon name="sparkle" size={16} />
            <span class="copilot-label">Copilot</span>
          </button>
        )}
        <ThemeToggle />
        {!state.needLogin && <Notices />}
        <SaveStatus />
        {!state.needLogin && <AccountMenu />}
      </header>
      {DemoBar && (
        <Suspense fallback={null}>
          <DemoBar pageId={pageId} />
        </Suspense>
      )}
      <UpdateBar />
      {state.error && <div class="banner">{state.error}</div>}
      <div class="body">
        {inUse() && (
          <>
            <CrashGuard>
              <MemoSidebar currentId={pageId} onNavigate={closeDrawer} onShow={showSide} onResize={resizeSide} />
            </CrashGuard>
            {drawer && <div class="side-backdrop" onClick={() => setDrawer(false)} />}
          </>
        )}
        <div class="main-wrap">
          <main class="main">
            {/* key を変えて、別の画面へ移ればエラーの表示も消えるようにする */}
            <CrashGuard key={path} body={() => (pageId ? state.pages.get(pageId)?.body : undefined)}>
            {!state.ready ? null : state.needLogin ? (
              <Suspense fallback={null}>
                <SignIn />
              </Suspense>
            ) : !state.firstSyncDone ? (
              <div class="notfound">
                <p class="muted">ページを読み込んでいます…</p>
              </div>
            ) : pageId ? (
              <PageView key={pageId} id={pageId} />
            ) : workspace ? (
              <Overview path={workspace} />
            ) : path === "/trash" ? (
              <Trash />
            ) : path === "/tasks" ? (
              <Tasks />
            ) : path === "/decisions" ? (
              <Decisions />
            ) : path === "/review" ? (
              <Review />
            ) : path === "/settings" ? (
              <Settings />
            ) : path === "/profile" ? (
              <Suspense fallback={null}>
                <ProfileScreen />
              </Suspense>
            ) : path === "/members" ? (
              <Suspense fallback={null}>
                <Members />
              </Suspense>
            ) : path === "/ask" ? (
              <Suspense fallback={null}>
                <Ask />
              </Suspense>
            ) : path === "/minutes" ? (
              <Suspense fallback={null}>
                <RecapPaste />
              </Suspense>
            ) : path === "/timesheet" ? (
              <Suspense fallback={null}>
                <Timesheet />
              </Suspense>
            ) : path === "/help" ? (
              <Suspense fallback={null}>
                <Help />
              </Suspense>
            ) : (
              <Home onOpenPalette={() => setPalette(true)} />
            )}
            </CrashGuard>
          </main>
        </div>
      </div>
      {palette && !state.needLogin && <Palette onClose={() => setPalette(false)} />}
      {toast && (
        <div class="toast">
          {toast.text}
          {toast.action && (
            <button
              class="toast-action"
              onClick={() => {
                toast.action?.run();
                setToast(null);
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** サーバーが新しくなったのに、開いたままの画面が古い時の案内 */
function UpdateBar() {
  const [stale, set] = useState(isStale);
  const [busy, setBusy] = useState(false);
  useEffect(() => onStale(() => set(true)), []);
  if (!stale) return null;
  return (
    <div class="banner update-bar" role="status">
      新しい版があります。
      <button
        disabled={busy}
        onClick={() => {
          if (uploadCount()) return showToast("添付のアップロードが終わってから切り替えてください");
          setBusy(true);
          void switchVersion();
        }}
      >
        {busy ? "切り替えています…" : "切り替える"}
      </button>
    </div>
  );
}

function ThemeToggle() {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const label = next === "dark" ? "ダークモードにする" : "ライトモードにする";
  return (
    <button class="icon theme-toggle" title={label} aria-label={label} onClick={() => setTheme(next)}>
      <Icon name={next === "dark" ? "moon" : "sun"} />
    </button>
  );
}
