import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { ancestors } from "../shared/frontmatter";
import { allWorkspaces, buildTree, byPlace, reorder, droppedInto, folderAfterWorkspaceDeletion, isUnder, movedFolder, renamedTo } from "../src/note/workspace";

const page = (id: string, title: string, folder: string | null): Page => ({
  id, title, body: "", folder, pinned: false, etag: null, updatedBy: "", createdAt: 0, updatedAt: 0,
});

describe("ワークスペース", () => {
  const pages = [page("1", "設計メモ", "開発/設計"), page("2", "手順", "開発"), page("3", "雑記", null), page("4", "入社", "総務"), page("5", "API", "開発/設計")];

  it("ページの置き場所から入れ子の木を作る", () => {
    const { roots, loose } = buildTree(pages);
    expect(roots.map((n) => n.path)).toEqual(["開発", "総務"]);
    const dev = roots[0];
    expect(dev.total).toBe(3);
    expect(dev.pages.map((p) => p.id)).toEqual(["2"]);
    expect(dev.children.map((n) => [n.name, n.path, n.total])).toEqual([["設計", "開発/設計", 2]]);
    expect(dev.children[0].pages.map((p) => p.title)).toEqual(["API", "設計メモ"]);
    expect(loose.map((p) => p.id)).toEqual(["3"]);
  });

  it("途中の段も候補に出す", () => {
    expect(allWorkspaces([page("1", "", "a/b/c")])).toEqual(["a", "a/b", "a/b/c"]);
    expect(ancestors("a/b")).toEqual(["a", "a/b"]);
  });

  it("名前を変えると配下も一緒に移る。似た名前の別ワークスペースは動かさない", () => {
    expect(movedFolder("開発", "開発", "技術")).toBe("技術");
    expect(movedFolder("開発/設計", "開発", "技術/開発")).toBe("技術/開発/設計");
    expect(movedFolder("開発部", "開発", "技術")).toBeUndefined();
    expect(movedFolder(null, "開発", "技術")).toBeUndefined();
    expect(isUnder("開発/設計", "開発")).toBe(true);
    expect(isUnder("開発部", "開発")).toBe(false);
  });

  it("ワークスペースを別のワークスペースへドラッグすると、その中に入れ子で移る", () => {
    expect(droppedInto("総務", "管理")).toBe("管理/総務");
    expect(droppedInto("開発/設計", "管理")).toBe("管理/設計");
    expect(droppedInto("開発/設計", null)).toBe("設計"); // 一番上の段へ
    expect(droppedInto("開発/設計", "開発")).toBe("開発/設計"); // 今の親 → 動かない
    expect(droppedInto("開発", "開発")).toBe("開発");
    expect(droppedInto("開発", "開発/設計")).toBeNull(); // 自分の配下へは移せない
    expect(droppedInto("開発", "開発部")).toBe("開発部/開発");
  });

  it("ワークスペースを削除すると配下のページは一段上へ移る", () => {
    expect(folderAfterWorkspaceDeletion("開発/設計", "開発/設計")).toBe("開発");
    expect(folderAfterWorkspaceDeletion("開発/設計/画面", "開発/設計")).toBe("開発/画面");
    expect(folderAfterWorkspaceDeletion("開発", "開発")).toBeNull();
    expect(folderAfterWorkspaceDeletion("開発/設計", "開発")).toBe("設計");
    expect(folderAfterWorkspaceDeletion("総務", "開発")).toBeUndefined();
  });
});

it("数字は数の順に並べる（第2回は第10回より前）", () => {
  const page = (title: string, folder: string | null = null) => ({ id: title, title, folder }) as Page;
  const titles = ["見積 11回", "見積 2回", "第10回", "第2回", "第１回"].map((t) => page(t));
  expect(buildTree(titles).loose.map((p) => p.title)).toEqual(["見積 2回", "見積 11回", "第１回", "第2回", "第10回"]);
  expect(allWorkspaces([page("a", "10月"), page("b", "9月")])).toEqual(["9月", "10月"]);
});

describe("ページの並べ替え", () => {
  const pages = (spec: Record<string, number | null>): Page[] => Object.entries(spec).map(([id, position]) => ({ ...page(id, id, "開発"), position }));
  /** 動かした後の並びと、位置を書き換えたページ */
  const after = (all: Page[], ids: string[], at: string, below = false) => {
    const sorted = [...all].sort(byPlace);
    const changed = reorder(sorted.filter((p) => p.folder === "開発"), sorted.filter((p) => ids.includes(p.id)), { id: at, after: below });
    const next = all.map((p) => ({ ...p, folder: ids.includes(p.id) ? "開発" : p.folder, position: changed.get(p.id) ?? p.position }));
    return { order: next.sort(byPlace).map((p) => p.id).join(""), wrote: [...changed.keys()].sort().join("") };
  };
  const plain = pages({ a: null, b: null, c: null, d: null });

  it("手で並べた物が先、残りは名前の順", () => {
    expect(pages({ a: null, b: 2, c: 1, d: null }).sort(byPlace).map((p) => p.id).join("")).toBe("cbad");
  });
  it("落とした所に入り、それより下は名前の順のまま触らない", () => {
    expect(after(plain, ["d"], "a")).toEqual({ order: "dabc", wrote: "d" });
    expect(after(plain, ["d"], "b")).toEqual({ order: "adbc", wrote: "ad" });
    expect(after(plain, ["a"], "d", true)).toEqual({ order: "bcda", wrote: "abcd" });
    expect(after(plain, ["a", "b"], "c", true)).toEqual({ order: "cabd", wrote: "abc" });
  });
  it("並べた後は、動かしたページだけを書き換える", () => {
    const placed = pages({ a: 1, b: 2, c: 3, d: 4 });
    expect(after(placed, ["d"], "b")).toEqual({ order: "adbc", wrote: "d" });
    expect(after(placed, ["d"], "a")).toEqual({ order: "dabc", wrote: "d" });
    expect(after(placed, ["a"], "d", true)).toEqual({ order: "bcda", wrote: "a" });
  });
  it("並びが変わらない時は何も書き換えない", () => {
    expect(after(plain, ["b"], "a", true).wrote).toBe("");
    expect(after(plain, ["b"], "c").wrote).toBe("");
    expect(after(plain, ["b"], "b").wrote).toBe("");
  });
  it("位置の間が詰まったら番号を振り直す", () => {
    expect(after(pages({ a: 1, b: 1, c: 2, d: null }), ["c"], "b")).toEqual({ order: "acbd", wrote: "abc" });
  });
  it("ほかのワークスペースからも、好きな位置に入る", () => {
    expect(after([...plain, page("x", "x", "総務")], ["x"], "b")).toEqual({ order: "axbcd", wrote: "ax" });
  });
});

describe("ワークスペースの新しい名前を見分ける", () => {
  const to = (ws: string, before: string[], after: string[], moved?: [string, string][]) => renamedTo(ws, new Set(before), new Set(after), moved);
  it("改名・移動・上の段の改名に付いていく", () => {
    expect(to("A", ["A", "A/x"], ["B", "B/x"])).toBe("B");
    expect(to("A", ["A", "N"], ["N", "N/A"])).toBe("N/A");
    expect(to("A/x", ["A", "A/x"], ["B", "B/x"])).toBe("B/x");
  });
  it("削除された時は付いていかず、中の段は1つ上へ付いていく", () => {
    expect(to("A/B", ["A", "A/B", "A/B/C"], ["A", "A/C"])).toBeNull();
    expect(to("A/B/C", ["A", "A/B", "A/B/C"], ["A", "A/C"])).toBe("A/C");
    expect(to("A", ["A", "Z"], ["Z"])).toBeNull();
  });
  it("ほかにも増えた時は、ページの移り先で決める。決められなければ動かさない", () => {
    expect(to("A", ["A"], ["B", "C"])).toBeNull();
    expect(to("A", ["A"], ["B", "C"], [["A", "C"]])).toBe("C");
  });
});
