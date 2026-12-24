import { useCallback, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { openAt } from "../lib/jump";
import { currentPath, navigate, takeRestore, usePath } from "../lib/router";
import { createPage, markNoticesRead, redo, state, undo, unreadCount } from "../lib/store";
import { useStore } from "../lib/useStore";
import { useDismiss } from "./useDismiss";
import { Palette } from "./Palette";
import { PageView } from "./PageView";
import { Home } from "./Home";
import { Trash } from "./Trash";
import { Tasks } from "./Tasks";
import { Decisions } from "./Decisions";
import { Review } from "./Review";
import { toRead } from "../lib/reads";
import { SaveStatus } from "./SaveStatus";
import { NameForm } from "./NameForm";
import { Settings } from "./Settings";
import { CrashGuard } from "./Crash";
import { isStale, onStale, switchVersion } from "../lib/version";
import { uploadCount } from "../lib/uploads";
import { noticeJump, noticeText } from "./notice";
import { plainText } from "../lib/tasks";
import { Sidebar } from "./Sidebar";
import { isTypingTarget, modKey, nameOf, timeAgo } from "./util";
import { lazy, memo, Suspense } from "preact/compat";
import { openCopilot } from "../lib/copilot";
import { copilotUrl } from "./copilot";
import { toast as showToast, type ToastAction } from "./toast";
import { newNoteBody } from "../lib/newNote";
import { setTheme } from "../lib/theme";
import { useTheme } from "./useTheme";
import { Icon } from "./icons";

const DemoBar = import.meta.env.VITE_DEMO === "1" ? lazy(() => import("../demo/DemoBar").then((m) => ({ default: m.DemoBar }))) : null;
const Help = lazy(() => import("./Help").then((m) => ({ default: m.Help })));
const SCREEN_TITLES: Record<string, string> = { "/tasks": "やること", "/decisions": "決定事項", "/review": "見直し", "/trash": "ゴミ箱", "/settings": "設定", "/help": "使い方" };
const MemoSidebar = memo(Sidebar);

/** 今見ているページのワークスペース。新しいページはここに作る（ページを見ていなければ未分類） */
export function currentFolder(): string | null {
  const path = currentPath();
  return (path.startsWith("/p/") && state.pages.get(path.slice(3))?.folder) || null;
}

export function newPage(title = "", folder: string | null = null) {
  const p = createPage({ title, folder, body: newNoteBody() });
  navigate(`/p/${p.id}`);
  return p;
}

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
  const toggleSide = () => {
    if (matchMedia("(max-width: 899px)").matches) setDrawer(!drawer);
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

  const pageId = path.startsWith("/p/") ? path.slice(3) : null;
  // タブ・ブックマーク・閲覧履歴で見分けられるように
  const title = pageId ? state.pages.get(pageId)?.title.trim() || "無題" : (SCREEN_TITLES[path] ?? "");
  useEffect(() => {
    document.title = title && state.ready ? `${title} - ノート` : "ノート";
  }, [title, state.ready]);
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
        <button class="search-trigger" onClick={() => setPalette(true)}>
          <Icon name="search" size={16} />
          <span class="search-label">ページを開く・作る</span>
          <kbd>{modKey}K</kbd>
        </button>
        {state.ready && !state.needLogin && (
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
        <button class="copilot-trigger" title="Copilot を画面の右に開く。本文の右クリックから、選んだ部分を Copilot に頼めます" onClick={() => openCopilot(copilotUrl())}>
          <Icon name="sparkle" size={16} />
          <span class="copilot-label">Copilot</span>
        </button>
        <ThemeToggle />
        <Notices />
        <SaveStatus />
      </header>
      {DemoBar && (
        <Suspense fallback={null}>
          <DemoBar pageId={pageId} />
        </Suspense>
      )}
      <UpdateBar />
      {state.error && <div class="banner">{state.error}</div>}
      <div class="body">
        {state.ready && !state.needLogin && (
          <>
            <CrashGuard>
              <MemoSidebar currentId={pageId} onNavigate={closeDrawer} onResize={resizeSide} />
            </CrashGuard>
            {drawer && <div class="side-backdrop" onClick={() => setDrawer(false)} />}
          </>
        )}
        <div class="main-wrap">
          <main class="main">
            {/* key を変えて、別の画面へ移ればエラーの表示も消えるようにする */}
            <CrashGuard key={path} body={() => (pageId ? state.pages.get(pageId)?.body : undefined)}>
            {!state.ready ? null : state.needLogin ? (
              <Login />
            ) : !state.firstSyncDone ? (
              <div class="notfound">
                <p class="muted">ページを読み込んでいます…</p>
              </div>
            ) : pageId ? (
              <PageView key={pageId} id={pageId} />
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
      {palette && <Palette onClose={() => setPalette(false)} />}
      {toast && (
        <div class="toast">
          {toast.text}
          {toast.action && (
            <button
              class="toast-action"
              onClick={() => {
                toast.action!.run();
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

/** ログインは無い。誰が書いたかを表示するための名前を、最初に一度だけ入れてもらう */
function Login() {
  return (
    <div class="login-page">
      <div class="login-card">
        <div class="login-brand" aria-hidden="true">
          <span class="brand-mark" />
        </div>
        <h1>ノートへようこそ</h1>
        <p class="login-lead">はじめに、お名前を教えてください。</p>
        <p class="login-note">編集した人として表示されます。</p>
        <NameForm submit="はじめる" autoFocus />
        <p class="login-storage">このブラウザに保存されます。後から「設定」で変えられます</p>
      </div>
    </div>
  );
}

/** 更新のお知らせ: 自分が書いたページを誰かが変えた時。この端末だけで数える（サーバーには何も足さない） */
function Notices() {
  const [open, setOpen] = useState(false);
  useDismiss(open, () => setOpen(false), ".notice-wrap");
  // 読んだ確認は、押すまで残す
  const asks = toRead();
  const n = unreadCount() + asks.length;
  const list = state.notices.filter((x) => state.pages.has(x.pageId)).slice(0, 20);
  return (
    <div class="notice-wrap">
      <button class="notice-btn" title="お知らせ" aria-label={`お知らせ ${n}件`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bell" />
        {n > 0 && <span class="badge">{n > 9 ? "9+" : n}</span>}
      </button>
      {open && (
        <div class="notice-pop">
          <h4>
            お知らせ
            {n > asks.length && <button onClick={() => markNoticesRead()}>すべて既読</button>}
          </h4>
          {asks.map((a) => (
            <button
              key={`ask:${a.pageId}`}
              class="notice-item is-unread"
              onClick={() => {
                setOpen(false);
                navigate(`/p/${a.pageId}`);
              }}
            >
              {state.pages.get(a.pageId)!.title || "無題"}
              <small>{nameOf(a.by)}さんが、読んだ確認を頼んでいます・{timeAgo(a.at)}</small>
            </button>
          ))}
          {list.map((x) => (
            <button
              key={`${x.pageId}:${x.at}:${x.kind ?? ""}`}
              class={"notice-item" + (x.read ? "" : " is-unread")}
              onClick={() => {
                setOpen(false);
                openAt(x.pageId, noticeJump(x) ?? {});
              }}
            >
              {state.pages.get(x.pageId)!.title || "無題"}
              <small>
                {noticeText(x)}・{timeAgo(x.at)}
                {x.line && <span class="notice-line">{plainText(x.line.replace(/^[\s>#]*(?:[-*+]\s+)?(?:\[[ xX]\]\s*)?/, "")).slice(0, 120)}</span>}
              </small>
            </button>
          ))}
          {!list.length && !asks.length && <div class="notice-empty">まだありません。自分が書いたページや見守っているページの更新と、「@自分の名前」で呼ばれた時に、ここに出ます。</div>}
        </div>
      )}
    </div>
  );
}
