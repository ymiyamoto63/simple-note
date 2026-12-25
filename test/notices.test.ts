// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "../shared/types";

const mocks = vi.hoisted(() => ({ pages: [] as Page[], pull: vi.fn() }));
vi.mock("../src/kit/idb", () => ({
  getAll: async (store: string) => (store === "pages" ? mocks.pages : []),
  kvGet: async (k: string) => (k === "mine" ? ["mine"] : k === "recent" ? [{ id: "read", at: 1 }] : undefined),
  put: vi.fn(),
  del: vi.fn(),
  kvSet: vi.fn(),
}));
vi.mock("../src/store/search", () => ({ indexDocs: vi.fn(), removeDocs: vi.fn() }));
vi.mock("../src/store/remote", () => ({ remoteP: Promise.resolve({ init: async () => ({ name: "宮本" }), pull: mocks.pull, live: { connect() {}, presence() {} } }) }));

import { boot, isWatched, markNoticesRead, pins, pull, setViewing, setWatched, state, takeSeen, watchedWs, watchWs } from "../src/store";

const page = (id: string, body: string, etag = "1", updatedBy = "佐藤"): Page => ({ id, title: id, body, folder: null, pinned: id === "read", etag, updatedBy, createdAt: 1, updatedAt: 1 });
let n = 1;
const arrive = async (id: string, body: string, by = "佐藤") => {
  mocks.pull.mockResolvedValueOnce({ changed: [page(id, body, String(++n), by)], removed: [] });
  await pull();
};
const list = () => state.notices.filter((x) => !x.read).map((x) => [x.pageId, x.kind ?? "update", x.line]);

describe("お知らせと、前に見た時からの変更", () => {
  beforeEach(async () => {
    if (state.ready) return markNoticesRead();
    localStorage.clear();
    mocks.pages = [page("mine", "a"), page("read", "a"), page("other", "a")];
    mocks.pull.mockResolvedValue({ changed: [], removed: [] });
    await boot();
  });

  it("共通だったピンは、使っていた端末の自分の分に引き継ぐ", () => {
    expect(pins.ids()).toEqual(["read"]);
  });

  it("自分が書いたページと見守るページだけ知らせ、止めることもできる", async () => {
    await arrive("other", "b");
    expect(list()).toEqual([]);
    setWatched("other", true);
    await arrive("other", "c");
    await arrive("mine", "b");
    expect(list().map((x) => x[0]).sort()).toEqual(["mine", "other"]);
    markNoticesRead();
    setWatched("mine", false);
    expect(isWatched({ id: "mine", folder: null })).toBe(false);
    await arrive("mine", "c");
    expect(list()).toEqual([]);
  });

  it("@名前 で呼ばれたら、書いていないページや新しいページでも知らせ、続きの保存では増やさない", async () => {
    await arrive("new", "@宮本 これ");
    expect(list()).toEqual([["new", "mention", "@宮本 これ"]]);
    await arrive("new", "@宮本 これお願いします");
    expect(list()).toEqual([["new", "mention", "@宮本 これお願いします"]]);
    markNoticesRead();
    await arrive("new", "@宮本 これお願いします。");
    expect(list()).toEqual([]);
    await arrive("new2", "@宮本 自分で書いた", "宮本");
    expect(list()).toEqual([]);
  });

  describe("ワークスペースの見守り", () => {
    const sync = async (workspaces: string[] | undefined, ...changed: Page[]) => {
      mocks.pull.mockResolvedValueOnce({ changed, removed: [], workspaces });
      await pull();
    };
    const at = (id: string, folder: string | null, body = "a", by = "佐藤") => ({ ...page(id, body, String(++n), by), folder });

    it("新しいページ・移ってきたページ・更新を知らせ、自分の分と外の分は知らせない", async () => {
      await sync(["案件", "案件/設計", "ほか"], at("w1", "案件/設計"), at("out", "ほか"));
      watchWs("案件", true);
      await sync(undefined, at("w2", "案件/設計"), at("w3", "ほか"), at("w4", "案件", "a", "宮本"));
      expect(list()).toEqual([["w2", "new", undefined]]);
      await sync(undefined, at("w2", "案件/設計", "書き足した"));
      expect(list()).toEqual([["w2", "new", undefined]]);
      markNoticesRead();
      await sync(undefined, at("w1", "案件/設計", "b"), at("out", "案件"), at("w3", "ほか", "b"));
      expect(list().sort()).toEqual([["out", "moved", undefined], ["w1", "update", undefined]]);
      markNoticesRead();
      setWatched("w1", false);
      await sync(undefined, at("w1", "案件/設計", "c"));
      expect(list()).toEqual([]);
    });

    it("名前が変わっても付いていき、その移動は知らせない", async () => {
      await sync(["案件B", "案件B/設計", "ほか", "新しい所"], at("w1", "案件B/設計", "c"), at("w2", "案件B/設計", "書き足した"));
      expect(watchedWs("案件B/設計")).toBe("案件B");
      expect(watchedWs("案件")).toBeNull();
      expect(list()).toEqual([]);
      await sync(undefined, at("w5", "案件B"));
      expect(list()).toEqual([["w5", "new", undefined]]);
    });

    it("ゴミ箱から戻ったページは、新しいページとして知らせない", async () => {
      mocks.pull.mockResolvedValueOnce({ changed: [], removed: ["w5"] });
      await pull();
      markNoticesRead();
      await sync(undefined, at("w5", "案件B"));
      expect(list()).toEqual([]);
    });

    it("まとめて届いても、呼ばれた未読は押し出されない", async () => {
      await sync(undefined, at("call", "ほか", "@宮本 確認"));
      await sync(undefined, ...Array.from({ length: 60 }, (_, i) => at(`many${i}`, "案件B")));
      expect(state.notices).toHaveLength(50);
      expect(list().some(([id]) => id === "call")).toBe(true);
      watchWs("案件B", false);
    });
  });

  it("開いたことのあるページだけ、最後に見た時の本文を1つ控える", async () => {
    await arrive("read", "b");
    await arrive("read", "c");
    expect(await takeSeen("read")).toBe("a");
    expect(await takeSeen("read")).toBeNull();
    expect(state.unseen.has("new")).toBe(false);
    // 見ている目の前で変わった分は控えない
    vi.useFakeTimers();
    setViewing("read");
    vi.advanceTimersByTime(6000);
    await arrive("read", "d");
    expect(state.unseen.has("read")).toBe(false);
    setViewing(null);
    await arrive("read", "e");
    expect(await takeSeen("read")).toBe("d");
    vi.useRealTimers();
  });
});
