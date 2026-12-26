import { describe, expect, it } from "vitest";
import { checkLists, doneRuns } from "../src/note/doneList";

const read = (body: string) => {
  const lines = body.split("\n");
  const at = (i: number) => lines[i] ?? "";
  return checkLists(at, lines.length).map((l) => ({ ...l, runs: doneRuns(at, l) }));
};

describe("済んだ項目を隠す", () => {
  it("続いた済みの項目を、下の項目ごとまとめる", () => {
    const [l] = read("- [x] a\n  - メモ\n- [x] b\n- [ ] c\n- [x] d");
    expect(l?.runs).toEqual([
      { from: 0, to: 2, count: 2 },
      { from: 4, to: 4, count: 1 },
    ]);
  });
  it("下に終わっていない項目がある物は残し、終わった子だけ隠す", () => {
    const [l] = read("- [x] 親\n  - [ ] 残り\n  - [x] 済み");
    expect(l?.runs).toEqual([{ from: 2, to: 2, count: 1 }]);
  });
  it("名前は、すぐ上の見出しと、その下の何個目か", () => {
    const got = read("- [x] a\n- [ ] b\n\n## 準備 A\n\n- [x] c\n- [ ] d\n\n文\n\n- [ ] e\n- [ ] f\n\n- [ ] 1つだけではない\n");
    expect(got.map((l) => l.key)).toEqual(["\nlist:#0", "\nlist:準備a#0", "\nlist:準備a#1"]);
  });
  it("コードの中のチェックは数えない", () => {
    expect(read("```\n- [x] a\n- [x] b\n```")).toEqual([]);
  });
});
