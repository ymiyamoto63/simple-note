// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { blocks, blocksField } from "../src/editor/blocks";
import { findToggles, loadToggleState, migrateToggles, setToggle } from "../src/editor/toggles";

const FAQ = ["<details>", "<summary>締め日</summary>", "", "25日", "", "</details>", "", "<details>", "<summary>会議室</summary>", "", "予約", "", "</details>", ""].join("\n");

const make = (doc: string) => EditorState.create({ doc, extensions: blocks });
/** 閉じた状態で描かれているトグル（まるごと置き換えた範囲） */
const collapsed = (s: EditorState) => {
  const out: number[] = [];
  s.field(blocksField).atomic.between(0, s.doc.length, (from) => {
    out.push(from);
  });
  return out;
};

describe("トグル", () => {
  it("開閉状態は summary の文字と何個目かで覚える", () => {
    const keys = findToggles(Text.of(["<details><summary>a</summary>", "</details>", "<details>", "<summary><b>a</b></summary>", "</details>", "<details>", "</details>"])).map((t) => t.key);
    expect(keys).toEqual(["a#0", "a#1", "#0"]);
  });

  it("前にトグルを足しても、開いたトグルは開いたまま", () => {
    let s = make(FAQ);
    s = s.update({ effects: setToggle.of({ key: "会議室#0", open: true }) }).state;
    expect(collapsed(s)).toEqual([0]);
    s = s.update({ changes: { from: 0, insert: "<details>\n<summary>新しい</summary>\n\nx\n\n</details>\n\n" } }).state;
    const open = s.field(blocksField).toggles.find((t) => t.key === "会議室#0")!;
    expect(collapsed(s)).not.toContain(open.from);
    expect(collapsed(s)).toHaveLength(2);
  });

  it("以前の形式（通し番号の配列）を読み替える", () => {
    expect(migrateToggles([null, true], Text.of(FAQ.split("\n")))).toEqual({ "会議室#0": true });
    let s = make(FAQ);
    s = s.update({ effects: loadToggleState.of([true, null]) }).state;
    expect(collapsed(s)).toEqual([FAQ.indexOf("<details>", 1)]);
  });

  it("開いた直後のカーソル（先頭）では、先頭のトグルを生の HTML に戻さない", () => {
    let s = make(FAQ);
    expect(collapsed(s)).toEqual([0, FAQ.indexOf("<details>", 1)]);
    // 人がカーソルを置いたら、その中は生の Markdown で編集できる
    s = s.update({ selection: { anchor: 3 }, userEvent: "select.pointer" }).state;
    expect(collapsed(s)).toEqual([FAQ.indexOf("<details>", 1)]);
  });
});
