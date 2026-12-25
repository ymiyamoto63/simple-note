// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "../shared/types";

const mocks = vi.hoisted(() => ({
  pages: new Map<string, Page>(),
  deletePage: vi.fn(),
  deleteWorkspace: vi.fn(),
  restorePage: vi.fn(),
  copyPages: vi.fn(),
  recordUndo: vi.fn(),
  navigate: vi.fn(),
  toast: vi.fn(),
  onNavigate: vi.fn(),
  isMac: false,
}));

vi.mock("../src/store", () => ({
  state: { workspaceOrder: new Map<string, number>(), pages: mocks.pages },
  getWorkspaceTick: () => 0,
  subscribe: () => () => {},
  deletePage: mocks.deletePage,
  deleteWorkspace: mocks.deleteWorkspace,
  workspaces: () => ["開発", "開発/設計"],
  restorePage: mocks.restorePage,
  copyPages: mocks.copyPages,
  recordUndo: mocks.recordUndo,
  editPage: vi.fn(),
  renameWorkspace: vi.fn(),
}));
vi.mock("../src/kit/router", () => ({ navigate: mocks.navigate }));
vi.mock("../src/features/page/newPage", () => ({ newPage: vi.fn() }));
vi.mock("../src/kit/toast", () => ({ toast: mocks.toast }));
vi.mock("../src/kit/util", () => ({ get isMac() { return mocks.isMac; }, isTypingTarget: () => false }));

import { Sidebar } from "../src/features/workspace/Sidebar";

const page = (id: string, folder: string | null, etag: string | null = "1"): Page => ({
  id, title: id, body: "", folder, pinned: false, etag, updatedBy: "", createdAt: 0, updatedAt: 0,
});

describe("左メニューからの削除", () => {
  let host: HTMLDivElement;
  let confirm: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isMac = false;
    mocks.pages.clear();
    mocks.pages.set("表示中", page("表示中", "開発/設計"));
    mocks.pages.set("別ページ", page("別ページ", null));
    mocks.pages.set("未保存", page("未保存", "開発/設計", null));
    mocks.deletePage.mockResolvedValue(undefined);
    mocks.restorePage.mockResolvedValue("表示中");
    mocks.deleteWorkspace.mockReturnValue(2);
    localStorage.setItem("ws-open", JSON.stringify(["開発", "開発/設計", "\u0000"]));
    confirm = vi.fn();
    vi.stubGlobal("confirm", confirm);
    host = document.createElement("div");
    document.body.appendChild(host);
    act(() => render(<Sidebar currentId="表示中" onShow={() => {}} onNavigate={mocks.onNavigate} onResize={() => {}} />, host));
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const click = (label: string) => {
    const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button).not.toBeNull();
    act(() => button!.click());
  };

  /** ワークスペースの ⋯ メニューから選ぶ。メニューは画面の一番外側に出る */
  const choose = (ws: string, label: string) => {
    click(`ワークスペース「${ws}」のメニュー`);
    const item = [...document.querySelectorAll<HTMLButtonElement>(".ws-menu button")].find((b) => b.textContent === label)!;
    act(() => item.click());
    expect(document.querySelector(".ws-menu")).toBeNull();
  };

  it("キャンセルしたページやワークスペースは削除しない", () => {
    confirm.mockReturnValue(false);
    click("「表示中」を削除");
    choose("開発/設計", "ワークスペースを削除");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(mocks.deletePage).not.toHaveBeenCalled();
    expect(mocks.deleteWorkspace).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("表示中のページは確認後に削除し、元に戻せる", async () => {
    confirm.mockReturnValue(true);
    click("「表示中」を削除");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("ゴミ箱へ移動"));
    expect(mocks.deletePage).toHaveBeenCalledWith("表示中");
    expect(mocks.recordUndo).toHaveBeenCalledOnce();
    expect(mocks.navigate).toHaveBeenCalledWith("/", true);
    expect(mocks.onNavigate).toHaveBeenCalledOnce();
    const action = mocks.toast.mock.calls[0][1] as { run: () => void };
    action.run();
    await vi.waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/p/表示中"));
    expect(mocks.restorePage).toHaveBeenCalledWith("表示中");
  });

  it("別ページの削除では表示中のページから移動しない", () => {
    confirm.mockReturnValue(true);
    click("「別ページ」を削除");
    expect(mocks.deletePage).toHaveBeenCalledWith("別ページ");
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.onNavigate).not.toHaveBeenCalled();
  });

  it("複数ページを選択してディレクトリへペーストできる", () => {
    mocks.copyPages.mockReturnValue([page("コピー1", "開発"), page("コピー2", "開発")]);
    const selectA = host.querySelector<HTMLButtonElement>('button[aria-label="「表示中」を選択"]')!;
    const selectB = host.querySelector<HTMLButtonElement>('button[aria-label="「別ページ」を選択"]')!;
    act(() => {
      selectA.click();
      selectB.click();
    });
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    expect(selectA.getAttribute("aria-pressed")).toBe("true");
    expect(selectA.closest(".ws-page-row")?.classList.contains("is-selected")).toBe(true);
    const workspace = host.querySelector<HTMLButtonElement>('button[aria-label="ワークスペース「開発」"]')!;
    act(() => workspace.click());
    expect(host.querySelector(".is-paste-target")).toBeNull(); // 貼り付け先の印は、コピーしている間だけ
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="選択したページをコピー"]')!.click());
    act(() => workspace.click());
    expect(workspace.closest(".ws-node")?.classList.contains("is-paste-target")).toBe(true);
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="ペースト先へ貼り付け"]')!.click());
    expect(mocks.copyPages).toHaveBeenCalledWith(["表示中", "別ページ"], "開発");
  });

  it("Ctrl+クリックで複数選択し Ctrl+C と Ctrl+V でコピー・ペーストする", () => {
    mocks.copyPages.mockReturnValue([page("コピー1", null), page("コピー2", null)]);
    const linkA = host.querySelector<HTMLAnchorElement>('a[href="/p/表示中"]')!;
    const linkB = host.querySelector<HTMLAnchorElement>('a[href="/p/別ページ"]')!;
    const clickA = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    const clickB = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    act(() => {
      linkA.dispatchEvent(clickA);
      linkB.dispatchEvent(clickB);
    });
    expect(clickA.defaultPrevented).toBe(true);
    expect(clickB.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(linkB);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(linkA.closest(".ws-page-row")?.classList.contains("is-selected")).toBe(true);
    expect(linkB.closest(".ws-page-row")?.classList.contains("is-selected")).toBe(true);

    const copyKey = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "c" });
    act(() => {
      linkB.dispatchEvent(copyKey);
    });
    expect(copyKey.defaultPrevented).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith("2ページをコピーしました");

    const pasteKey = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "v" });
    act(() => {
      linkB.dispatchEvent(pasteKey);
    });
    expect(pasteKey.defaultPrevented).toBe(true);
    expect(mocks.copyPages).toHaveBeenCalledWith(["表示中", "別ページ"], null);
    expect(mocks.toast).toHaveBeenCalledWith("2ページを未分類へペーストしました");
  });

  it("ふつうのクリックは1つだけの選択になり、Ctrl+クリックでそこへ足していく", () => {
    const link = (title: string) => host.querySelector<HTMLAnchorElement>(`a[href="/p/${title}"]`)!;
    const ctrl = (title: string) => act(() => void link(title).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })));
    const chosen = () => [...host.querySelectorAll<HTMLElement>(".ws-page-row.is-selected")].map((el) => el.dataset.page).sort();
    ctrl("別ページ"); // クリックで選んでいない表示中のページは、巻き込まない
    expect(chosen()).toEqual(["別ページ"]);
    act(() => link("表示中").click());
    expect(chosen()).toEqual([]);
    expect(mocks.navigate).toHaveBeenCalledWith("/p/表示中");
    ctrl("別ページ");
    expect(chosen()).toEqual(["別ページ", "表示中"].sort());
    ctrl("表示中");
    ctrl("別ページ");
    ctrl("別ページ"); // 一度外したページは、勝手に戻らない
    expect(chosen()).toEqual(["別ページ"]);
  });

  it("修飾キーなしのノート選択ではページへ移動する", () => {
    const link = host.querySelector<HTMLAnchorElement>('a[href="/p/別ページ"]')!;
    act(() => link.click());
    expect(mocks.navigate).toHaveBeenCalledWith("/p/別ページ");
    expect(mocks.onNavigate).toHaveBeenCalledOnce();
  });

  it("未保存ページは復元できないことを確認する", () => {
    confirm.mockReturnValue(true);
    click("「未保存」を削除");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("元に戻せません"));
    expect(mocks.deletePage).toHaveBeenCalledWith("未保存");
    expect(mocks.toast.mock.calls[0][1]).toBeUndefined();
  });

  it("一覧の描画後に保存されたページは最新の保存状態で削除する", () => {
    mocks.pages.set("未保存", page("未保存", "開発/設計"));
    confirm.mockReturnValue(true);
    click("「未保存」を削除");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("ゴミ箱へ移動"));
    expect(mocks.toast.mock.calls[0][1]).toMatchObject({ label: "元に戻す" });
  });

  it("子ワークスペースは内容を残して削除することを確認する", () => {
    confirm.mockReturnValue(true);
    choose("開発/設計", "ワークスペースを削除");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("子ワークスペースは残り"));
    expect(mocks.deleteWorkspace).toHaveBeenCalledWith("開発/設計");
    expect(mocks.deletePage).not.toHaveBeenCalled();
  });

  it("フォーカスしたページを Delete キーで確認して削除する", () => {
    const link = host.querySelector<HTMLAnchorElement>('a[href="/p/別ページ"]')!;
    link.focus();
    confirm.mockReturnValueOnce(false).mockReturnValueOnce(true);
    act(() => void link.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    expect(mocks.deletePage).not.toHaveBeenCalled();
    act(() => void link.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(mocks.deletePage).toHaveBeenCalledWith("別ページ");
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("フォーカスした子ワークスペースを Delete キーで確認して削除する", () => {
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="ワークスペース「開発/設計」"]')!;
    button.focus();
    confirm.mockReturnValue(true);
    act(() => void button.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    expect(confirm).toHaveBeenCalledOnce();
    expect(mocks.deleteWorkspace).toHaveBeenCalledWith("開発/設計");
    expect(mocks.deletePage).not.toHaveBeenCalled();
  });

  it("Mac の delete キーも使え、修飾キーやキーリピートでは削除しない", () => {
    const link = host.querySelector<HTMLAnchorElement>('a[href="/p/別ページ"]')!;
    link.focus();
    confirm.mockReturnValue(true);
    act(() => {
      link.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
      link.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true }));
      link.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", repeat: true, bubbles: true }));
      link.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", isComposing: true, bubbles: true }));
    });
    expect(confirm).not.toHaveBeenCalled();
    mocks.isMac = true;
    act(() => void link.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })));
    expect(confirm).toHaveBeenCalledOnce();
    expect(mocks.deletePage).toHaveBeenCalledWith("別ページ");
  });

  it("ワークスペース名の編集中や操作ボタン上では Delete キーで削除しない", () => {
    const workspace = host.querySelector<HTMLButtonElement>('button[aria-label="ワークスペース「開発/設計」"]')!;
    const row = workspace.parentElement!;
    const action = row.querySelector<HTMLButtonElement>(".ws-more-act")!;
    action.focus();
    act(() => void action.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    choose("開発/設計", "名前を変える");
    const input = host.querySelector<HTMLInputElement>(".ws-input")!;
    input.focus();
    act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.deleteWorkspace).not.toHaveBeenCalled();
    expect(mocks.deletePage).not.toHaveBeenCalled();
  });
});
