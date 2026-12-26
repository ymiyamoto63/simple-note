import { strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { fileNameFor, parse } from "../shared/frontmatter";
import { okfIndex, okfList, okfText, readOkf, setOkf, toOkfFile } from "../shared/okf";
import { bundle } from "../src/features/transfer/domain/bundle";
import { headingsOf } from "../src/note/headings";

const page = { id: "01JABCDEF0123456789ABCDEFG", title: "設計: \"API\" #1", body: "本文", folder: "開発/設計", pinned: false, updatedBy: "宮本", createdAt: Date.UTC(2026, 11, 18), updatedAt: Date.UTC(2026, 11, 24) };
/** 書き出したファイルを、YAML の部品で読む（書き手と別の実装で確かめる） */
function read(body: string, over = {}) {
  const text = toOkfFile({ ...page, ...over, body });
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text)!;
  return { text, meta: parseYaml(m[1]) as Record<string, unknown>, body: text.slice(m[0].length) };
}
const fm = (yaml: string, body = "本文") => `---\n${yaml}\n---\n${body}`;

describe("OKF のメタデータ", () => {
  it("書いていないページにも、必須の type とアプリの記録が入る", () => {
    const { meta, body } = read("# 見出し\n");
    expect(meta).toEqual({
      type: "ノート",
      title: page.title,
      generated: { by: "human:宮本", at: "2026-12-24T00:00:00.000Z" },
      "x-simple-note-id": page.id,
      "x-simple-note-workspace": "開発/設計",
      "x-simple-note-created": "2026-12-18T00:00:00.000Z",
    });
    expect(body).toBe("# 見出し\n");
    expect(read("", { updatedBy: "Teams 会議" }).meta.generated).toMatchObject({ by: "process:teams-meeting" });
  });

  it("本文の先頭に書いた項目を1つのメタデータにまとめ、知らない項目も残す", () => {
    const { meta, body, text } = read(fm('type: 設計書\n# 注釈\ntitle: 古い題名\ndescription: 認証の設計\nstatus: draft\ntags: [api, "a, b"]\nx-acme-owner: 田中\nsources:\n  - id: s1\n    resource: https://example.com/a#b\n    author: team:infra\n  - resource: 社内の資料\nverified: { by: "human:佐藤", at: 2026-12-20 }\ngenerated: { by: bot/1, at: "2020-01-01T00:00:00Z" }', "# 見出し\n本文"));
    expect(meta).toMatchObject({
      type: "設計書",
      title: page.title,
      description: "認証の設計",
      status: "draft",
      tags: ["api", "a, b"],
      "x-acme-owner": "田中",
      sources: [{ id: "s1", resource: "https://example.com/a#b", author: "team:infra" }, { resource: "社内の資料" }],
      verified: { by: "human:佐藤" },
      generated: { by: "human:宮本" },
    });
    expect(text).toContain("\n# 注釈\n");
    expect(text).toContain("\ndescription: 認証の設計\n"); // 書いた行はそのまま
    expect(body).toBe("# 見出し\n本文");
  });

  it("YAML として読めない書き方は、文字を落とさず読める形に直す", () => {
    const cases: [string, unknown][] = [
      ["設計: API の話", "設計: API の話"],
      ["@担当", "@担当"],
      ["`code` の説明", "`code` の説明"],
      ["[未定] あとで書く", "[未定] あとで書く"],
      ["{日付}", "{日付}"],
      ['"閉じていない', '"閉じていない'],
      ["'it's", "'it's"],
      ["- 箇条書き", "- 箇条書き"],
      ["末尾:", "末尾:"],
      ["*強調*", "*強調*"],
      ["\t字下げ", "字下げ"],
      ["1行目\n  2行目: 続き", "1行目 2行目: 続き"],
      ["|\n  1行目\n  2行目: 続き", "1行目\n2行目: 続き\n"],
      ["|\n    深い\n  浅い", "深い\n浅い\n"],
      ["C# の説明", "C# の説明"],
    ];
    for (const [raw, want] of cases) expect([raw, read(fm(`type: a\ndescription: ${raw}`)).meta.description]).toEqual([raw, want]);
  });

  it("入れ子の書き方が崩れていても、ファイルは必ず YAML として読める", () => {
    const parts = ["  - a", "- b", "  - k: v", "    m: n", "  x: y: z", "    deep: 1", "  - ", "  k:", " - [a", "  text", "  k: 2", "  # c", "  - - q", "  k: {a: b}", "      - r"];
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const yaml = `sources:${rnd(4) ? "" : [" [", " {a: b}", " |", " 'x", " a"][rnd(5)]}\n${Array.from({ length: 1 + rnd(5) }, () => parts[rnd(parts.length)]).join("\n")}\ntype: t`;
      let type: unknown;
      try {
        type = read(fm(yaml)).meta.type;
      } catch (e) {
        type = e;
      }
      expect({ yaml, type }).toEqual({ yaml, type: "t" });
    }
  });

  it("区切り線で始まるだけの文章は、本文のまま", () => {
    for (const body of ["---\n議題\n---\n続き", "---\nmemo: あとで\n---\n", "---\ntype: a\n閉じていない", "---\ntype: a\ntype: b\n---\n", "---\ntype：全角\n---\n"]) {
      expect(readOkf(body)).toBeNull();
      expect(read(body).body).toBe(body);
    }
  });

  it("画面に出す値を読む", () => {
    const okf = readOkf(fm("type: '設計''書'\nstatus: draft # 注釈\ntags:\n  - a\n  - \"b\"\ndescription:"));
    expect([okfText(okf, "type"), okfText(okf, "status"), okfText(okf, "description")]).toEqual(["設計'書", "draft", ""]);
    expect(okfList(okf, "tags")).toEqual(["a", "b"]);
    expect(okfList(readOkf(fm("tags: a, b")), "tags")).toEqual(["a, b"]);
    expect(headingsOf(fm("type: a\n# 注釈", "# 見出し"))).toEqual([{ level: 1, text: "見出し", line: 5 }]);
  });

  it("以前の形式のファイルも読める", () => {
    expect(parse('---\ntitle: "題名"\nid: 01J\nfolder: "開発"\npinned: true\ncreated: 2026-12-18T00:00:00.000Z\n---\n本文')).toEqual({ id: "01J", title: "題名", folder: "開発", pinned: true, created: page.createdAt, body: "本文" });
  });

  it("zip は index.md の付いた OKF の一式になり、決まった名前とぶつからない", () => {
    const base = { ...page, etag: "1" };
    const files = bundle([
      { ...base, title: "index", folder: null },
      { ...base, title: "API (v2)", body: fm("type: a\ndescription: 説明") },
      { ...base, title: "api (V2)" },
    ]);
    expect(Object.keys(files).sort()).toEqual(["index.md", "index_.md", "開発/設計/API (v2).md", "開発/設計/api (V2) (2).md"]);
    const index = strFromU8(files["index.md"]);
    expect(index).toMatch(/^---\nokf_version: "0\.3"\n/);
    expect(index).toContain("# 開発/設計\n\n* [api (V2)](");
    expect(index).toContain("\n* [API (v2)](%E9%96%8B%E7%99%BA/%E8%A8%AD%E8%A8%88/API%20%28v2%29.md) - 説明\n");
    expect(fileNameFor("LOG")).toBe("LOG_.md");
    expect(okfIndex([])).toContain("\n# ");
  });
});

describe("画面の欄から書く", () => {
  const yaml = (text: string) => parseYaml(text.split("---\n")[1] ?? "") as Record<string, unknown>;
  it("無ければ先頭に足し、空にした項目は消し、何も無くなれば --- ごと消す", () => {
    const made = setOkf("本文", [["type", "設計書"], ["status", ""], ["description", "1文"]]);
    expect(made).toBe("---\ntype: 設計書\ndescription: 1文\n---\n本文");
    expect(setOkf(made, [["type", ""], ["description", "1文"]])).toBe("---\ndescription: 1文\n---\n本文");
    expect(setOkf(made, [["type", ""], ["description", ""]])).toBe("本文");
    expect(setOkf("---\n議題\n---\n", [["type", ""]])).toBe("---\n議題\n---\n");
  });
  it("変えていない行と、欄に無い項目は、そのまま残す", () => {
    const body = "---\ntype: '設計書' # メモ\ntags: [a, b]\nowner: 佐藤\nstatus: draft\n---\n本文";
    expect(setOkf(body, [["type", "設計書"], ["status", "stable"], ["description", ""]])).toBe(body.replace("draft", "stable"));
    expect(readOkf(setOkf("---\ntype: x\nowner: 佐藤\n---\n", [["type", ""]]))?.entries.map((e) => e.key)).toEqual(["type", "owner"]);
  });
  it("記号の入った文も、YAML として同じ文に読める", () => {
    for (const text of ['「a」: b', "a # b", '"引用"', "[x]", "- a", "it's", "{a}", "*強調*", "a\\b", "100%"]) {
      const next = setOkf("本文", [["description", text]]);
      expect(yaml(next).description).toBe(text);
      expect(okfText(readOkf(next), "description")).toBe(text);
    }
  });
});
