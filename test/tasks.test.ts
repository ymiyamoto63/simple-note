import { describe, expect, it } from "vitest";
import { changedSpots } from "../src/lib/merge";
import { mentions, mentionText, peopleOf } from "../src/lib/people";
import { isMyTask, listDone, parseTasks, setTask } from "../src/lib/tasks";

const people = ["佐藤", "佐藤太郎", "山田 花子", "sato"];

describe("@名前", () => {
  it("続けて書いても、全角でも、空白があっても分かる", () => {
    expect(mentions("これ@佐藤さんお願いします", "佐藤", people)).toBe(true);
    expect(mentions("＠佐藤 確認", "佐藤", people)).toBe(true);
    expect(mentions("@山田花子 へ", "山田 花子", people)).toBe(true);
    expect(mentions("@山田 花子 へ", "山田 花子", people)).toBe(true);
    expect(mentionText("山田 花子")).toBe("@山田花子");
  });
  it("長い名前の人・メールアドレス・英字の続きは別人", () => {
    expect(mentions("@佐藤太郎さん", "佐藤", people)).toBe(false);
    expect(mentions("@佐藤太郎さん", "佐藤太郎", people)).toBe(true);
    expect(mentions("a@sato.example.com", "sato", people)).toBe(false);
    expect(mentions("@satoshi", "sato", people)).toBe(false);
    expect(mentions("@sato: よろしく", "sato", people)).toBe(true);
    expect(mentions("佐藤さん", "佐藤", people)).toBe(false);
  });
  it("人の一覧は重複と自動作成の名前を除く", () => {
    expect(peopleOf([{ updatedBy: "佐藤" }, { updatedBy: "佐藤" }, { updatedBy: "Teams 会議" }, { updatedBy: "名無し" }], "宮本").sort()).toEqual(["佐藤", "宮本"].sort());
  });
});

describe("やること", () => {
  const body = ["- [ ] 一つ目", "- [x] 済み", "```", "- [ ] コードの中", "```", "  1. [ ] **入れ子** [資料](/p/x)", "- [ ] ", "> - [ ] 引用の中"].join("\n");
  it("未完了だけを拾い、コードの中と空の項目は除く", () => {
    expect(parseTasks(body).map((t) => [t.line, t.text])).toEqual([[0, "一つ目"], [5, "入れ子 資料"], [7, "引用の中"]]);
  });
  it("自分の分は @名前 か、議事録の宿題の（担当者）", () => {
    expect(isMyTask("- [ ] 送る（山田花子）", "山田 花子", people)).toBe(true);
    expect(isMyTask("- [ ] @佐藤 送る", "佐藤", people)).toBe(true);
    expect(isMyTask("- [ ] 送る（佐藤太郎）", "佐藤", people)).toBe(false);
  });
  it("行がずれていても同じ行を探して付け外しする。書き換わっていたら何もしない", () => {
    const t = { line: 0, raw: "- [ ] A" };
    expect(setTask("前\n- [ ] A\n- [ ] B", t, true)).toBe("前\n- [x] A\n- [ ] B");
    expect(setTask("- [x] A", t, false)).toBe("- [ ] A");
    expect(setTask("- [ ] A'", t, true)).toBeNull();
    // 同じ文が2つあれば近い方
    expect(setTask("- [ ] A\n\n- [ ] A", { line: 2, raw: "- [ ] A" }, true)).toBe("- [ ] A\n\n- [x] A");
  });
});

describe("前に見た時からの変更", () => {
  it("続いている行を1か所にまとめ、消えただけの場所と空行だけの増減を区別する", () => {
    expect(changedSpots("a\nb\nc\nd", "a\nB\nB2\nc")).toEqual({ spots: [{ line: 2, lines: 2 }, { line: 5, lines: 0 }], added: 2, removed: 2 });
    expect(changedSpots("a\nb", "a\n\nb")).toEqual({ spots: [], added: 0, removed: 0 });
    expect(changedSpots("a", "a").spots).toEqual([]);
  });
});

describe("リストを全部終えたか", () => {
  const at = (body: string, line: number) => listDone(body, line);
  it("そのリストのチェックが全部済んだ時だけ true", () => {
    expect(at("- [x] 一\n- [x] 二", 1)).toBe(true);
    expect(at("- [x] 一\n- [ ] 二", 0)).toBe(false);
    expect(at("- [x] 一\n  - [ ] 入れ子\n- [x] 二", 2)).toBe(false);
    expect(at("> - [x] 一\n> - [X] 二", 0)).toBe(true);
  });
  it("空行をはさんだ項目は続き、段落や見出しの先は別のリスト", () => {
    expect(at("- [x] 一\n\n- [ ] 二", 0)).toBe(false);
    expect(at("- [ ] 別\n\n## 見出し\n- [x] 一\n- [x] 二\n\n本文\n- [ ] 別", 3)).toBe(true);
  });
  it("1つだけのチェックやリストの外では false", () => {
    expect(at("- [x] 一", 0)).toBe(false);
    expect(at("本文", 0)).toBe(false);
    expect(at("", 5)).toBe(false);
  });
});
