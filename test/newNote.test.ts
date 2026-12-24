import { describe, expect, it } from "vitest";
import { isBlankNote, newNoteBody, stampOf } from "../src/note/newNote";

describe("新規ノートの作成日時", () => {
  it("1行目に日付と時刻を入れ、空行を置く", () => {
    const d = new Date(2026, 0, 5, 9, 3);
    expect(stampOf(d)).toBe("2026-01-05 09:03");
    expect(newNoteBody(d)).toBe("2026-01-05 09:03\n\n");
  });
  it("空か日時だけなら未記入とみなす", () => {
    expect(isBlankNote("")).toBe(true);
    expect(isBlankNote(" \n")).toBe(true);
    expect(isBlankNote(newNoteBody())).toBe(true);
    expect(isBlankNote("2026-01-05 09:03\n\nメモ")).toBe(false);
    expect(isBlankNote("メモ")).toBe(false);
  });
});
