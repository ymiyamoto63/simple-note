import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { allWorkspaces, ancestors, buildTree, droppedInto, folderAfterWorkspaceDeletion, isUnder, movedFolder } from "../src/note/workspace";

const page = (id: string, title: string, folder: string | null): Page => ({
  id, title, body: "", folder, pinned: false, etag: null, itemId: null, updatedBy: "", createdAt: 0, updatedAt: 0,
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
