import { describe, expect, it } from "vitest";
import { canDecide, decide, parseDecisions } from "../src/features/decisions/domain/decisions";
import { dueOf, dueText, withDue } from "../src/features/tasks/domain/due";
import { appendTask, replaceLine } from "../src/features/tasks/domain/tasks";

const now = new Date(2026, 11, 24);

describe("やることの期限をその場で変える", () => {
  it("書き換える・足す・外す", () => {
    expect(withDue("- [ ] 送る 〆12/22 @佐藤", new Date(2027, 0, 4), now)).toBe("- [ ] 送る 〆1/4 @佐藤");
    expect(withDue("- [ ] 送る（期限：2026-12-22）", new Date(2026, 11, 28), now)).toBe("- [ ] 送る（〆12/28）");
    expect(withDue("- [ ] 送る", new Date(2026, 11, 28), now)).toBe("- [ ] 送る 〆12/28");
    expect(withDue("- [ ] 送る 〆12/22 @佐藤", null, now)).toBe("- [ ] 送る @佐藤");
    expect(withDue("- [ ] 送る", null, now)).toBe("- [ ] 送る");
  });
  it("遠い日は、読み直しても同じ日になるよう年を付ける", () => {
    for (const at of [new Date(2027, 9, 1), new Date(2027, 1, 1), new Date(2026, 11, 1)]) expect(dueOf(dueText(at, now), now)!.at).toEqual(at);
    expect(dueText(new Date(2027, 9, 1), now)).toBe("〆2027/10/1");
  });
  it("行がずれていたら近い方を直し、無ければ何もしない", () => {
    expect(replaceLine("a\nx\nb\nx", 2, "x", "y")).toBe("a\ny\nb\nx");
    expect(replaceLine("a", 0, "x", "y")).toBeNull();
  });
  it("ページの最後にやることを足す", () => {
    expect(appendTask("", "送る")).toBe("- [ ] 送る\n");
    expect(appendTask("- [x] 前の\n\n", "送る")).toBe("- [x] 前の\n- [ ] 送る\n");
    expect(appendTask("文章", "送る\n急ぎ")).toBe("文章\n\n- [ ] 送る 急ぎ\n");
  });
});

describe("未決をその場で決定にする", () => {
  it("補足ごと「決定事項」の最後へ移す", () => {
    const body = "# 定例\n## 決定事項\n- 甲\n\n## 未決事項\n- 乙\n  - 補足\n- 丙\n\n## 次回\n- 乙\n";
    expect(decide(body, "- 乙", "A案")).toBe("# 定例\n## 決定事項\n- 甲\n- 乙 → A案\n  - 補足\n\n## 未決事項\n- 丙\n\n## 次回\n- 乙\n");
  });
  it("未決が前にあっても、最後の1つでも、「なし」と書いてあっても移せる", () => {
    expect(decide("## 未決\n- [ ] 乙\n\n## 決定\nなし\n\n## 他", "- [ ] 乙", "")).toBe("## 未決\n- なし\n\n## 決定\n- 乙\n\n## 他");
  });
  it("「決定事項」が無ければ、未決の前に同じ形で作る", () => {
    const after = decide("### 未決事項\n1. 乙\n2. 丙", "1. 乙", "する")!;
    expect(after).toBe("### 決定事項\n- 乙 → する\n\n### 未決事項\n2. 丙");
    expect(parseDecisions(after).map((d) => [d.kind, d.text])).toEqual([["decided", "乙 → する"], ["open", "丙"]]);
  });
  it("先頭のメタデータは変えず、書き換えられた行は移さない", () => {
    expect(decide("---\ntype: Note\n---\n## 未決\n- 乙", "- 乙", "可")).toBe("---\ntype: Note\n---\n## 決定事項\n- 乙 → 可\n\n## 未決\n- なし");
    expect(decide("## 未決\n- 甲", "- 乙", "")).toBeNull();
    expect(decide("- 乙\n## 未決\n- 甲", "- 乙", "")).toBeNull();
  });
  it("表の行は、その場では移せない", () => {
    const [d] = parseDecisions("## 未決\n| 件 | 担当 |\n| --- | --- |\n| 乙 | 佐藤 |");
    expect(canDecide(d)).toBe(false);
  });
});
