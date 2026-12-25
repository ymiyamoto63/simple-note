// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Page } from "../shared/types";
import { dayKey, monthWeeks } from "../src/note/calendar";
import { kindOf, parseDecisions } from "../src/features/decisions/domain/decisions";
import { buildGlossary, glossaryOf, termsOf } from "../src/features/glossary/domain/glossary";
import { renameLinks } from "../src/note/links";
import { hasSteps, newRun, setRunTask, stampLine } from "../src/features/runs/domain/runs";
import { embedText, readEmbed, sectionOf } from "../src/note/section";
import { slidesOf } from "../src/features/slides/domain/slides";
import { monthsLater, pageStale, withStale } from "../src/features/review/domain/stale";
import { isRun, parseTasks, runSource } from "../shared/tasks";
import { DEV_TEMPLATES } from "../src/features/templates/domain/devTemplates";
import { markdownToHtml } from "../src/editor/copyHtml";

const now = new Date(2026, 11, 24, 17, 5);
const page = (id: string, title: string, body: string, folder: string | null = null) => ({ id, title, body, folder }) as Page;

describe("手順書の実行", () => {
  const src = { id: "P1", title: "リリース手順", body: "---\ntype: 手順書\n---\n2026-12-01 10:00\n\n## 手順\n- [x] 止める\n  - [ ] 確かめる\n```\n- [x] コードの中\n```\n" };
  it("チェックを外した写しを作り、元の手順書を覚える", () => {
    const run = newRun(src, "宮本", now);
    expect(run.title).toBe("リリース手順（実行 2026-12-24）");
    expect(run.body).toBe("---\ntype: 作業記録\nresource: /p/P1\n---\n手順書：[リリース手順](/p/P1)\n開始：2026-12-24 17:05 宮本\n\n## 手順\n- [ ] 止める\n  - [ ] 確かめる\n```\n- [x] コードの中\n```\n");
    expect(isRun(run.body)).toBe(true);
    expect(runSource(run.body)).toBe("P1");
    expect(isRun(src.body)).toBe(false);
  });
  it("付けると名前と時刻が残り、外すと消える", () => {
    expect(stampLine("- [x] 止める", "宮本", now)).toBe("- [x] 止める ✓ 宮本 2026-12-24 17:05");
    expect(stampLine("- [x] 止める ✓ 佐藤 2026-12-01 09:00", "宮本", now)).toBe("- [x] 止める ✓ 宮本 2026-12-24 17:05");
    expect(stampLine("- [ ] 止める ✓ 宮本 2026-12-24 17:05", "宮本", now)).toBe("- [ ] 止める");
  });
  it("やることの一覧からも同じ印が付き、元に戻せる", () => {
    const { body } = newRun(src, "宮本", now);
    const task = parseTasks(body)[0];
    const done = setRunTask(body, task, true, "佐藤", now)!;
    expect(done).toContain("- [x] 止める ✓ 佐藤 2026-12-24 17:05\n");
    expect(setRunTask(done, task, false, "佐藤", now)).toBe(body);
    // 作業記録でないページには印を付けない
    expect(setRunTask("- [ ] a", { line: 0, raw: "- [ ] a" }, true, "佐藤", now)).toBe("- [x] a");
  });
  it("チェックの無いページでは出さない", () => {
    expect(hasSteps("- 箇条書き\n```\n- [ ] x\n```")).toBe(false);
    expect(hasSteps("1. [ ] 番号")).toBe(true);
  });
});

describe("決定事項", () => {
  it("見出しの書き方の違いを同じとみなす", () => {
    for (const h of ["決定事項", "3. 決定事項（12/24）", "■本日の決定事項：", "**決定事項**", "決まったこと"].filter((h) => kindOf(h) !== "decided")) expect(h).toBe("decided");
    for (const h of ["未決事項", "保留", "2) 未決事項"].filter((h) => kindOf(h) !== "open")) expect(h).toBe("open");
    for (const h of ["この決定で変わること", "決定の背景", "議題"].filter(kindOf)) expect(h).toBeNull();
  });
  it("見出しの下だけを拾い、済んだ未決と「なし」は除く", () => {
    const d = parseDecisions("## 決定事項\n- 案Aにする\n  - 理由は速さ\n### 認証\n- SSO にする\n\n## 未決事項\n- [ ] 日程\n- [x] 場所\n- なし\n## メモ\n- 関係ない\n");
    expect(d.map((x) => [x.kind, x.text, x.sub])).toEqual([
      ["decided", "案Aにする", false],
      ["decided", "理由は速さ", true],
      ["decided", "SSO にする", false],
      ["open", "日程", false],
    ]);
  });
  it("表と、見出しの代わりの行も読む", () => {
    expect(parseDecisions("■決定事項\n| 項目 | 内容 |\n| --- | --- |\n| DB | SQLite |\n|  |  |\n■次回\n- 1/7").map((x) => x.text)).toEqual(["DB　SQLite"]);
  });
  it("開発文書のテンプレートの見出しに合う", () => {
    const heads = DEV_TEMPLATES.flatMap((t) => [...t.body.matchAll(/^##? (.+)$/gm)].map((m) => kindOf(m[1])));
    expect(heads).toContain("decided");
    expect(heads).toContain("open");
  });
});

describe("用語集", () => {
  const list = page("G", "開発用語集", "| 用語 | 意味 |\n| --- | --- |\n| API、エーピーアイ | 呼び出し口 |\n| サーバ | 機械 |\n- **WBS**：作業の一覧\n- 参考: https://example.com\n");
  it("表と箇条書きと「用語」のページを読む", () => {
    expect(termsOf(list).map((t) => [t.term, t.meaning])).toEqual([["API", "呼び出し口"], ["エーピーアイ", "呼び出し口"], ["サーバ", "機械"], ["WBS", "作業の一覧"], ["参考", "https://example.com"]]);
    expect(termsOf(page("T", "冪等", "---\ntype: 用語\ndescription: 何度やっても同じ\n---\n")).map((t) => t.meaning)).toEqual(["何度やっても同じ"]);
    expect(termsOf(page("T", "冪等", "---\ntype: 用語\n---\n2026-12-24 10:00\n\n何度やっても同じ\n")).map((t) => t.meaning)).toEqual(["何度やっても同じ"]);
    expect(termsOf(page("N", "メモ", "- API：違う"))).toEqual([]);
  });
  it("表の後ろに空白だけの行や、書きかけの空の行があっても、最後の用語を読む", () => {
    const table = "| 用語 | 意味 |\n| --- | --- |\n| API | 呼び出し口 |\n";
    for (const after of ["  \n続き", "|  |  |\n"]) expect(termsOf(page("G", "用語集", table + after)).map((t) => t.term)).toEqual(["API"]);
  });
  it("別の言葉の一部には当てない", () => {
    const { pattern } = buildGlossary(termsOf(list));
    expect("RAPID APIを サーバー サーバの APIs".match(pattern!)).toEqual(["API", "サーバ"]);
  });
  it("用語のページが変わらなければ同じ物を返す", () => {
    const a = glossaryOf([list, page("N", "a", "x")]);
    expect(glossaryOf([list, page("N", "a", "y")])).toBe(a);
    expect(glossaryOf([{ ...list, body: "- XX：あ" }])).not.toBe(a);
  });
});

describe("差し込みと発表", () => {
  const body = "2026-12-24 10:00\n\nはじめに\n\n# 接続先\n本番\n## 詳細 (内部)\nport\n# 次\n終わり";
  it("見出しから次の同じ段の見出しまで", () => {
    expect(sectionOf(body, "接続先")).toBe("本番\n## 詳細 (内部)\nport");
    expect(sectionOf(body, "詳細 (内部)")).toBe("port");
    expect(sectionOf(body, "無い")).toBeNull();
    expect(sectionOf(body)).toMatch(/^はじめに/);
  });
  it("本文にはただのリンクとして書き、題名が変われば追いかける", () => {
    const text = embedText("P1", "接続先[社内]", "詳細 (内部)");
    expect(text).not.toMatch(/\(内部\)/);
    expect(readEmbed(text)).toEqual({ id: "P1", heading: "詳細 (内部)", label: "接続先社内" });
    expect(readEmbed("[接続先](/p/P1)")).toBeNull();
    expect(renameLinks("[差し込み：旧](/p/P1#a) [旧](/p/P1)", "P1", "旧", "新")).toBe("[差し込み：新](/p/P1#a) [新](/p/P1)");
  });
  it("# と ## で区切り、1枚目は題名", () => {
    expect(slidesOf("題名", body).map((s) => [s.title, s.body])).toEqual([["題名", "はじめに"], ["接続先", "本番"], ["詳細 (内部)", "port"], ["次", "終わり"]]);
    expect(slidesOf("題名", "### a\n1\n### b\n2").map((s) => s.title)).toEqual(["題名", "a", "b"]);
    expect(slidesOf("題名", "文だけ")).toEqual([{ title: "題名", body: "文だけ" }]);
  });
  it("書いたタグは動かさない", () => {
    const html = markdownToHtml('<img src=x onerror=alert(1)>\n\n![a"b](/f/x.png)\n\n[x](javascript:alert(1))', "http://h", true)!;
    expect(html).not.toMatch(/onerror=|javascript:/);
    expect(html).toContain('<img referrerpolicy="no-referrer" src="/f/x.png" alt="a&quot;b">');
  });
});

describe("カレンダーと見直し", () => {
  it("日曜始まりで月を並べる", () => {
    const w = monthWeeks(2026, 11);
    expect(w.map((x) => x.length)).toEqual([7, 7, 7, 7, 7]);
    expect([dayKey(w[0][0]), dayKey(w[4][6])]).toEqual(["2026-11-29", "2027-01-02"]);
    expect(monthWeeks(2026, 1)).toHaveLength(4);
  });
  it("見直す日だけを書き換える", () => {
    const body = "---\ntype: 設計書\nstale_after: 2026-12-01\nstatus: stable\n---\nstale_after: 本文\n";
    expect(dayKey(pageStale(body)!.at!)).toBe("2026-12-01");
    expect(withStale(body, new Date(2027, 5, 24))).toBe(body.replace("2026-12-01", "2027-06-24"));
    expect(pageStale("---\ntype: a\nstale_after: 来年\n---\n")).toEqual({ raw: "来年", at: null });
    expect(pageStale("---\ntype: a\nstale_after: 2026-02-30\n---\n")!.at).toBeNull();
    expect(dayKey(monthsLater(3, new Date(2026, 10, 30)))).toBe("2027-02-28");
  });
});
