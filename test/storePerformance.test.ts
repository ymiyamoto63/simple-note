// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Page } from "../shared/types";

const mocks = vi.hoisted(() => ({
  pages: [] as Page[],
  pull: vi.fn(),
  restore: vi.fn(),
}));

vi.mock("../src/kit/idb", () => ({
  getAll: async (store: string) => (store === "pages" ? mocks.pages : []),
  kvGet: async () => undefined,
  put: vi.fn(),
  del: vi.fn(),
  kvSet: vi.fn(),
}));
vi.mock("../src/store/search", () => ({ indexDocs: vi.fn(), removeDocs: vi.fn() }));
vi.mock("../src/store/remote", () => ({
  remoteP: Promise.resolve({ init: async () => ({ name: "利用者" }), pull: mocks.pull, restore: mocks.restore, live: { connect() {}, presence() {} } }),
}));

import { backlinksOf, boot, createPage, deletePage, editPage, getReferenceTick, getWorkspaceTick, mentionsOf, pull, restorePage, state } from "../src/store";

const page = (id: string, title: string, body: string): Page => ({
  id, title, body, folder: "開発", pinned: false, etag: "1", updatedBy: "利用者", createdAt: 1, updatedAt: 1,
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("一覧と参照の更新", () => {
  it("起動・編集・同期・削除・復元に応じて必要な計算だけを更新する", async () => {
    vi.useFakeTimers();
    const target = page("target", "設計メモ", "");
    const other = page("other", "参照元", "[設計](/p/target)");
    mocks.pages = [target, other];
    mocks.pull.mockResolvedValue({ changed: [], removed: [] });
    await boot();

    let workspace = getWorkspaceTick();
    let references = getReferenceTick(target.id);
    expect(backlinksOf(target.id).map((b) => b.page.id)).toEqual(["other"]);

    editPage(target.id, { body: "編集中" });
    expect(getWorkspaceTick()).toBe(workspace);
    expect(getReferenceTick(target.id)).toBe(references);

    editPage(target.id, { title: "新しい設計" });
    expect(getWorkspaceTick()).toBeGreaterThan(workspace);
    expect(getReferenceTick(target.id)).toBe(references);
    expect(mentionsOf(state.pages.get(target.id)!, new Set())).toEqual([]);
    workspace = getWorkspaceTick();

    const changed = { ...other, body: "新しい設計を参照", etag: "2", updatedAt: 2 };
    mocks.pull.mockResolvedValueOnce({ changed: [changed], removed: [] });
    await pull();
    expect(getWorkspaceTick()).toBe(workspace);
    expect(getReferenceTick(target.id)).toBeGreaterThan(references);
    expect(backlinksOf(target.id)).toEqual([]);
    expect(mentionsOf(state.pages.get(target.id)!, new Set()).map((p) => p.id)).toEqual(["other"]);
    references = getReferenceTick(target.id);

    mocks.pull.mockResolvedValueOnce({ changed: [{ ...changed, folder: "総務", etag: "3" }], removed: [] });
    await pull();
    expect(getWorkspaceTick()).toBeGreaterThan(workspace);
    expect(getReferenceTick(target.id)).toBeGreaterThan(references);

    const created = createPage({ title: "追加", body: "[設計](/p/target)" });
    expect(backlinksOf(target.id).map((b) => b.page.id)).toEqual([created.id]);
    references = getReferenceTick(target.id);
    await deletePage(created.id);
    expect(getReferenceTick(target.id)).toBeGreaterThan(references);
    expect(backlinksOf(target.id)).toEqual([]);

    references = getReferenceTick(target.id);
    mocks.pull.mockResolvedValueOnce({ changed: [], removed: ["other"] });
    await pull();
    expect(getReferenceTick(target.id)).toBeGreaterThan(references);
    expect(mentionsOf(state.pages.get(target.id)!, new Set())).toEqual([]);

    mocks.restore.mockResolvedValue(changed);
    references = getReferenceTick(target.id);
    await restorePage("other");
    expect(getReferenceTick(target.id)).toBeGreaterThan(references);
    expect(mentionsOf(state.pages.get(target.id)!, new Set()).map((p) => p.id)).toEqual(["other"]);
  });
});
