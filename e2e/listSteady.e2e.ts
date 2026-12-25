import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle } from "./helpers.ts";

// 箇条書きを書いている間に、文字の位置が左右にも上下にも動かないこと

/** その文字が今どこに描かれているか */
const placeOf = (page: Page, text: string) =>
  page.evaluate(`(() => {
    const text = ${JSON.stringify(text)};
    const walker = document.createTreeWalker(document.querySelector(".editor-host .cm-content"), NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.textContent.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(n, at);
      range.setEnd(n, at + text.length);
      const { left, top } = range.getBoundingClientRect();
      return { left: Math.round(left * 10) / 10, top: Math.round(top * 10) / 10 };
    }
    return null;
  })()`) as Promise<{ left: number; top: number } | null>;

for (const [kind, mark] of [
  ["箇条書き", "- "],
  ["チェックリスト", "- [ ] "],
  ["番号", "1. "],
] as const) {
  test(`${kind}に項目を足しても、書いた文字の位置が動かない`, async ({ page }) => {
    await login(page);
    await createFromPalette(page, uniqueTitle(kind));
    await editor(page).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type(`${mark}いちばん`);
    const first = await placeOf(page, "いちばん");
    expect(first).not.toBeNull();

    await page.keyboard.press("Enter");
    expect(await placeOf(page, "いちばん")).toEqual(first);
    await page.keyboard.type("にばん");
    const second = await placeOf(page, "にばん");
    if (kind !== "番号") expect(second?.left).toBe(first?.left); // 数字は 1 と 2 で幅が違う

    // 字下げした項目
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type("さんばん");
    const third = await placeOf(page, "さんばん");
    expect(await placeOf(page, "にばん")).toEqual(second);

    // 行を移っても動かない
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    expect(await placeOf(page, "いちばん")).toEqual(first);
    expect(await placeOf(page, "にばん")).toEqual(second);
    expect(await placeOf(page, "さんばん")).toEqual(third);

    // 記号の中へ入っても動かない（1回目は文字の先頭、2回目は記号の前）
    await page.keyboard.press("Home");
    await page.keyboard.press("Home");
    expect(await placeOf(page, "いちばん")).toEqual(first);
  });
}

test("箇条書きの記号は、カーソルを入れれば直せる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("記号"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- [ ] やること");
  await expect(page.locator(".cm-raw-task")).toHaveCount(0);
  await page.keyboard.press("Home");
  await page.keyboard.type("今日");
  await expect(page.locator(".cm-content .cm-li-task")).toHaveText("今日やること");
  await page.keyboard.press("Home");
  await page.keyboard.press("Home");
  await expect(page.locator(".cm-raw-task")).toHaveText("- ");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Delete");
  await expect(page.locator(".cm-content .cm-task")).toHaveCount(0);
  await expect(editor(page)).toContainText("[ ] 今日やること");

  // 空の項目で Enter を押すと、箇条書きが終わる
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- ひとつ");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ふたつ");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-bullet")).toHaveCount(3);
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-bullet")).toHaveCount(2);
});
