import { useCallback, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { openAt } from "../lib/jump";
import { navigate, takeRestore, usePath } from "../lib/router";
import { createPage, login, markNoticesRead, redo, saveNow, state, undo, unreadCount } from "../lib/store";
import { useStore } from "../lib/useStore";
import { Palette } from "./Palette";
import { PageView } from "./PageView";
import { Home } from "./Home";
import { Trash } from "./Trash";
import { Tasks } from "./Tasks";
import { noticeJump, noticeText } from "./notice";
import { plainText } from "../lib/tasks";
import { Sidebar } from "./Sidebar";
import { isTypingTarget, modKey, nameOf, timeAgo } from "./util";
import { lazy, memo, Suspense } from "preact/compat";
import { openCopilot } from "../lib/copilot";
import { copilotUrl } from "./copilot";
import { toast as showToast, type ToastAction } from "./toast";
import { newNoteBody } from "../lib/newNote";
import { getTheme, onThemeChange, setTheme } from "../lib/theme";
import { Icon } from "./icons";

const DemoBar = import.meta.env.VITE_DEMO === "1" ? lazy(() => import("../demo/DemoBar").then((m) => ({ default: m.DemoBar }))) : null;
const MemoSidebar = memo(Sidebar);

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
          void undo();
          return;
        }
        if ((key === "y") || (key === "z" && e.shiftKey)) {
          e.preventDefault();
          void redo();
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
      // エディタの外で c 一打で新規作成（Cmd+N はブラウザに奪われるため）
      if (!mod && !e.altKey && e.key === "c" && !isTypingTarget(e.target) && !palette) {
        e.preventDefault();
        newPage();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [palette]);

  const pageId = path.startsWith("/p/") ? path.slice(3) : null;
  // タブ・ブックマーク・閲覧履歴で見分けられるように
  const title = pageId ? state.pages.get(pageId)?.title.trim() || "無題" : path === "/tasks" ? "やること" : path === "/trash" ? "ゴミ箱" : "";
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
        <button class="copilot-trigger" title="Copilot を画面の右に開く。本文を右クリックすると、選んだ部分を Copilot に頼めます" onClick={() => openCopilot(copilotUrl())}>
          <Icon name="sparkle" size={16} />
          <span class="copilot-label">Copilot</span>
        </button>
        <ThemeToggle />
        <Notices />
        <SaveDot />
      </header>
      {DemoBar && (
        <Suspense fallback={null}>
          <DemoBar pageId={pageId} />
        </Suspense>
      )}
      {state.error && <div class="banner">{state.error}</div>}
      <div class="body">
        {state.ready && !state.needLogin && (
          <>
            <MemoSidebar currentId={pageId} onNavigate={closeDrawer} onResize={resizeSide} />
            {drawer && <div class="side-backdrop" onClick={() => setDrawer(false)} />}
          </>
        )}
        <div class="main-wrap">
          <main class="main">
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
            ) : (
              <Home onOpenPalette={() => setPalette(true)} />
            )}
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

function ThemeToggle() {
  const [theme, set] = useState(getTheme);
  useEffect(() => onThemeChange(() => set(getTheme())), []);
  const next = theme === "dark" ? "light" : "dark";
  const label = next === "dark" ? "ダークモードにする" : "ライトモードにする";
  return (
    <button class="icon theme-toggle" title={label} aria-label={label} onClick={() => setTheme(next)}>
      <Icon name={next === "dark" ? "moon" : "sun"} />
    </button>
  );
}

/** Ctrl/Cmd+S のあと、サーバーに届くのを待つ時間。過ぎたら届いていないことを知らせる */
const SAVE_WAIT = 3000;

function SaveDot() {
  const s = state.saveState;
  /** Ctrl/Cmd+S への返事。saved になった時だけ ✓ を出す */
  const [reply, setReply] = useState<{ at: number; done: boolean } | null>(null);
  useEffect(() => {
    const ask = () => {
      if (!state.ready || state.needLogin) return;
      saveNow();
      setReply({ at: Date.now(), done: state.saveState === "saved" });
    };
    addEventListener("save-asked", ask);
    return () => removeEventListener("save-asked", ask);
  }, []);
  useEffect(() => {
    if (reply && !reply.done && s === "saved") setReply({ ...reply, done: true });
  }, [reply, s]);
  useEffect(() => {
    if (!reply) return;
    const t = setTimeout(
      () => {
        setReply(null);
        if (reply.done) return;
        const conflict = [...state.outbox.values()].some((o) => o.conflict);
        showToast(conflict ? "ほかの人の変更とぶつかっているページがあります。ページを開いて、残す版を選んでください" : "この端末には保存済みです。サーバーへは、つながり次第送ります");
      },
      reply.done ? 1200 : SAVE_WAIT,
    );
    return () => clearTimeout(t);
  }, [reply]);
  if (reply?.done && s === "saved") {
    return (
      <span class="save-dot is-saved is-reply" role="status" title="保存済み" aria-label="保存済み">
        <Icon name="done" size={16} />
      </span>
    );
  }
  const label = s === "saved" ? "保存済み" : s === "pending" ? "保存中" : s === "offline" ? "オフライン（手元に保存済み・復帰後に送信）" : "保存できていません";
  return <span class={`save-dot is-${s}`} title={label} aria-label={label} />;
}

/** ログインは無い。誰が書いたかを表示するための名前を、最初に一度だけ入れてもらう */
function Login() {
  return (
    <form
      class="login-page"
      onSubmit={(e) => {
        e.preventDefault();
        const v = (new FormData(e.currentTarget).get("name") as string) ?? "";
        if (v.trim()) void login(v);
      }}
    >
      <div class="login-card">
        <div class="login-brand" aria-hidden="true">
          <span class="brand-mark" />
        </div>
        <h1>ノートへようこそ</h1>
        <p class="login-lead">はじめに、お名前を教えてください。</p>
        <p class="login-note">編集した人として表示されます。</p>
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
              ref={(el) => el?.focus()}
            />
            <button class="primary login-submit" type="submit">
              はじめる
            </button>
          </span>
        </label>
        <p class="login-storage">このブラウザに保存されます</p>
      </div>
    </form>
  );
}

/** 更新のお知らせ: 自分が書いたページを誰かが変えた時。この端末だけで数える（サーバーには何も足さない） */
function Notices() {
  const [open, setOpen] = useState(false);
  const n = unreadCount();
  const list = state.notices.filter((x) => state.pages.has(x.pageId)).slice(0, 20);
  return (
    <div class="notice-wrap">
      <button class="notice-btn" title="お知らせ" aria-label={`お知らせ ${n}件`} onClick={() => setOpen(!open)}>
        <Icon name="bell" />
        {n > 0 && <span class="badge">{n > 9 ? "9+" : n}</span>}
      </button>
      {open && (
        <div class="notice-pop" onMouseLeave={() => setOpen(false)}>
          <h4>
            お知らせ
            {n > 0 && <button onClick={() => markNoticesRead()}>すべて既読</button>}
          </h4>
          {list.map((x) => (
            <button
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
          {!list.length && <div class="notice-empty">まだありません。自分が書いたページや見守っているページの更新と、「@自分の名前」で呼ばれた時に、ここに出ます。</div>}
        </div>
      )}
    </div>
  );
}
