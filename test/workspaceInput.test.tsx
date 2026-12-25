// @vitest-environment happy-dom
import { render } from "preact";
import { expect, it } from "vitest";
import { WorkspaceInput } from "../src/features/workspace/WorkspaceInput";

it("打った直後、描き直す前に Enter を押しても、打った名前に移す", () => {
  const picked: string[] = [];
  render(<WorkspaceInput value="" all={[]} onChange={(v) => picked.push(v)} />, document.body);
  const input = document.querySelector("textarea")!;
  input.value = "開発";
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(picked).toEqual(["開発"]);
});
