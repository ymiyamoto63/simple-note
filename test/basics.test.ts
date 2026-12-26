import { describe, expect, it } from "vitest";
import { closeGap, continuation, indentItems, nextMark, pasteInList } from "../src/note/listEdit";
import { renamedHeadings, retargetHeadings } from "../src/note/links";
import { sectionAt, takeOut } from "../src/note/takeOut";
import { parseQuery } from "../src/features/search/domain/query";

const L = (s: string) => s.split("\n");

describe("リストの字下げ", () => {
  const move = (s: string, first: number, dir: 1 | -1, last = first) => indentItems(L(s), first, last, dir)?.join("\n") ?? null;
  it("番号の下は、番号の幅だけ字下げして 1 から数え、残りを詰める", () => {
    expect(move("1. あ\n2. い\n3. う", 1, 1)).toBe("1. あ\n   1. い\n2. う");
    expect(move("1. あ\n   1. い\n2. う", 2, 1)).toBe("1. あ\n   1. い\n   2. う");
    expect(move("1. あ\n   1. い\n2. う", 1, -1)).toBe("1. あ\n2. い\n3. う");
  });
  it("下の項目も一緒に動く。親の無い項目は動かない", () => {
    expect(move("- あ\n- い\n  - 子\n- う", 1, 1)).toBe("- あ\n  - い\n    - 子\n- う");
    expect(move("- あ\n- い", 0, 1)).toBe("- あ\n- い");
    expect(move("- あ\n  - い", 1, 1)).toBe("- あ\n  - い");
    expect(move("ただの文", 0, 1)).toBeNull();
  });
  it("何行か選んでもよい。もうある子にそろえる", () => {
    expect(move("- あ\n- い\n- う", 1, 1, 2)).toBe("- あ\n  - い\n  - う");
    expect(move("- あ\n    - 子\n- い", 2, 1)).toBe("- あ\n    - 子\n    - い");
  });
  it("わざと全部 1. にしている並びは、振り直さない", () => expect(move("1. あ\n1. い\n1. う", 1, 1)).toBe("1. あ\n   1. い\n1. う"));
  it("浅くした後に残った物は、その子になる", () => expect(move("1. 親\n   1. あ\n   2. い", 1, -1)).toBe("1. 親\n2. あ\n   1. い"));
});

describe("番号を詰める", () => {
  it("途中・先頭を消したら詰める", () => {
    expect(closeGap(L("1. あ\n2. い\n3. う"), L("1. あ\n3. う"), 1)).toEqual(L("1. あ\n2. う"));
    expect(closeGap(L("3. あ\n4. い\n5. う"), L("4. い\n5. う"), 0)).toEqual(L("3. い\n4. う"));
  });
  it("けたが減ったら、下の行の字下げも合わせる", () => {
    const before = ["前", ...Array.from({ length: 10 }, (_, i) => `${i + 1}. x`), "    - 子"];
    expect(closeGap(before, before.toSpliced(3, 1), 3).slice(-2)).toEqual(["9. x", "   - 子"]);
  });
  it("続いていない番号と、リストの外には触らない", () => {
    expect(closeGap(L("1. あ\n1. い\n1. う"), L("1. あ\n1. う"), 1)).toEqual(L("1. あ\n1. う"));
    expect(closeGap(L("あ\nい\n\n文\n5. う"), L("あ\n\n文\n5. う"), 1)).toEqual(L("あ\n\n文\n5. う"));
  });
});

it("項目の中の改行は、文字の位置にそろえる", () => {
  expect(continuation(["- あ"], 0)).toBe("  ");
  expect(continuation(["- [ ] あ"], 0)).toBe("  ");
  expect(continuation(["10. あ", "    続き"], 1)).toBe("    ");
  expect(continuation(["文"], 0)).toBeNull();
  expect(nextMark(["9. あ", "   続き"], 1)).toBe("10. ");
  expect(nextMark(["- [x] あ", "  続き"], 1)).toBe("- [ ] ");
  expect(nextMark(["- あ"], 0)).toBeNull();
});

describe("リストの中に貼る", () => {
  const paste = (s: string, line: number, text: string) => {
    const lines = L(s);
    const r = pasteInList(lines, line, lines[line]!.length, text);
    return r && { text: r.lines.join("\n"), at: `${r.line}:${r.col}` };
  };
  it("箇条書きは、同じ深さに並ぶ", () => {
    expect(paste("- 親\n  - 子\n  - ", 2, "- x\n  - y\n- z\n")).toEqual({ text: "- 親\n  - 子\n  - x\n    - y\n  - z", at: "4:5" });
    expect(paste("- 親", 0, "- x")).toEqual({ text: "- 親\n- x", at: "1:3" });
  });
  it("何行かの文は、1行を1つの項目にする", () => {
    expect(paste("- 親\n- ", 1, "一\n二")).toEqual({ text: "- 親\n- 一\n- 二", at: "2:3" });
    expect(paste("- [x] ", 0, "一\n二")).toEqual({ text: "- [x] 一\n- [ ] 二", at: "1:7" });
    expect(paste("1. あ\n2. \n3. う", 1, "一\n二")).toEqual({ text: "1. あ\n2. 一\n3. 二\n4. う", at: "2:4" });
  });
  it("段落・見出し・表は、文字のまま", () => {
    for (const t of ["一\n\n二", "# 見出し\n文", "| a |\n| - |", "1行だけ"]) expect(paste("- ", 0, t)).toBeNull();
    expect(paste("文", 0, "- x\n- y")).toBeNull();
  });
});

describe("見出しの名前を変えた時のリンク", () => {
  it("名前を変えた見出しを見つける", () => {
    expect([...renamedHeadings("## 手順A\n本文\n## 他", "## 手順A改\n本文\n## 他")!]).toEqual([["手順a", "手順A改"]]);
    expect([...renamedHeadings("## 概要\n本文", "## はじめに\n本文")!]).toEqual([["概要", "はじめに"]]);
  });
  it("消した・足した・別の節に替えた時は、変更とみなさない", () => {
    expect(renamedHeadings("## あ\n文\n## い", "## い")!.size).toBe(0);
    expect(renamedHeadings("## 予算\n金額の話", "## 体制\n人の話")!.size).toBe(0);
    expect(renamedHeadings("## あ", "## あ\n## い")!.size).toBe(0);
  });
  it("打ち直している途中は待つ", () => expect(renamedHeadings("## 手順", "## \n本文")).toBeNull());
  it("リンクの行き先と、見出しの名前のままの表示名を直す", () => {
    const h = encodeURIComponent("手順 A");
    const to = (x: string) => (x === "手順a" ? { id: "P", heading: "手順(B)" } : null);
    const n = "%E6%89%8B%E9%A0%86%28B%29";
    expect(retargetHeadings(`[題 › 手順 A](/p/P#${h}) [手順 A](/p/P#${h}) [ここ](/p/P#${h}) [差し込み：題](/p/P#${h}) [手順 A](/p/Q#${h})`, "P", to)).toBe(
      `[題 › 手順(B)](/p/P#${n}) [手順(B)](/p/P#${n}) [ここ](/p/P#${n}) [差し込み：題](/p/P#${n}) [手順 A](/p/Q#${h})`,
    );
    expect(retargetHeadings(`[ここ](/p/P#${h})`, "P", () => ({ id: "N", heading: "" }))).toBe("[ここ](/p/N)");
  });
});

describe("新しいページに切り出す", () => {
  const take = (src: string) => {
    const from = src.indexOf("«");
    const to = src.indexOf("»") - 1;
    const body = src.replace(/[«»]/g, "");
    const t = takeOut(body, from, to);
    return t && { title: t.title, body: t.body, left: `${body.slice(0, t.from)}${t.before}＠${body.slice(t.to)}` };
  };
  it("言葉・項目・節", () => {
    expect(take("まず«認証方式»を決める")).toEqual({ title: "認証方式", body: "", left: "まず＠を決める" });
    expect(take("- «調べる»\n- 他")).toEqual({ title: "調べる", body: "", left: "- ＠\n- 他" });
    expect(take("- [ ] «調べる\n  - 細かい\n»- 他")).toEqual({ title: "調べる", body: "- 細かい\n", left: "- [ ] ＠\n- 他" });
    expect(take("前\n\n«## 手順\n\n1. あ\n»\n## 次")).toEqual({ title: "手順", body: "1. あ\n", left: "前\n\n＠\n\n## 次" });
    expect(take("一«行目\n二行»目\n三")).toEqual({ title: "一行目", body: "一行目\n二行目\n", left: "＠\n三" });
  });
  it("作成日時は残す。コードやトグルは途中で切らない", () => {
    expect(take("«2026-12-26 10:00\n\n本文\n二»")).toMatchObject({ title: "本文", left: "2026-12-26 10:00\n\n＠" });
    expect(take("```\n«a\nb»\n```")).toBeNull();
    expect(take("«前\n```\na»\n```")).toBeNull();
    expect(take("«前\n<details>\n<summary>x</summary>»\n\n</details>")).toBeNull();
    expect(take("« \n »")).toBeNull();
  });
  it("カーソルのある節", () => {
    const b = "# 題\n## A\nあ\n### A1\nい\n## B\nう";
    const cut = (pos: number) => { const r = sectionAt(b, pos); return r && b.slice(r.from, r.to); };
    expect(cut(b.indexOf("あ"))).toBe("## A\nあ\n### A1\nい");
    expect(cut(b.indexOf("い"))).toBe("### A1\nい");
    expect(cut(b.length)).toBe("## B\nう");
    expect(sectionAt("文だけ", 1)).toBeNull();
  });
});

describe("検索の語句と除外", () => {
  it("語句は空白ごと1つの言葉になる", () => {
    expect(parseQuery('"売上 の三" 予算')).toMatchObject({ terms: ["売上 の三", "予算"], phrases: ["売上 の三"], exclude: [] });
    expect(parseQuery("“売上 の")).toMatchObject({ terms: ["売上 の"] });
  });
  it("- の付いた言葉を除く", () => {
    expect(parseQuery('売上 -予算 -"来 年"')).toMatchObject({ terms: ["売上"], exclude: ["予算", "来 年"], text: "売上" });
    expect(parseQuery("in:開発 -予算")).toMatchObject({ terms: [], exclude: ["予算"], folder: "開発" });
    expect(parseQuery("売上 -")).toMatchObject({ terms: ["売上"], exclude: [] });
  });
  it("オプションや、1つだけの -v はそのまま探す", () => {
    expect(parseQuery("docker --rm")).toMatchObject({ terms: ["docker", "--rm"], exclude: [] });
    expect(parseQuery("-v")).toMatchObject({ terms: ["-v"], exclude: [] });
  });
});
