import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

async function blank(page: Page, label: string) {
  await login(page);
  await createFromPalette(page, uniqueTitle(label));
  await editor(page).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
}
const lines = (page: Page) => editor(page).locator(".cm-line");
const selected = (page: Page) => page.evaluate("getSelection().toString()");
const menu = (page: Page) => page.locator(".cm-tooltip-autocomplete li");

test("かっこ付きの太字と、日本語に続く URL を正しく描く", async ({ page }) => {
  await blank(page, "描画");
  await page.keyboard.insertText("重要なのは**「納期」**です\n\nhttps://example.com/docsを見てください\n\n終");
  await expect(lines(page).first()).toHaveText("重要なのは「納期」です");
  await expect(editor(page).locator(".cm-strong")).toHaveText("「納期」");
  await expect(editor(page).locator(".cm-link")).toHaveAttribute("data-href", "https://example.com/docs");
});

test("ダブルクリック・Ctrl+矢印・Ctrl+Backspace が単語ごとに働く", async ({ page }) => {
  await blank(page, "単語");
  await page.keyboard.insertText("議事録を佐藤さんに共有しました");
  await lines(page).first().dblclick({ position: { x: 20, y: 14 } });
  expect(await selected(page)).toBe("議事録");
  await page.keyboard.press("Home");
  await page.keyboard.press("Control+ArrowRight");
  await page.keyboard.press("Control+ArrowRight");
  await page.keyboard.press("Control+Shift+ArrowRight");
  expect(await selected(page)).toBe("佐藤");
  await page.keyboard.press("End");
  await page.keyboard.press("Control+Backspace");
  await expect(lines(page).first()).toContainText("議事録を佐藤さんに共有");
  await expect(lines(page).first()).not.toContainText("しました");
});

test("全角のままの記号で、見出し・リスト・メニュー・リンクが使える", async ({ page }) => {
  await blank(page, "全角");
  await page.keyboard.type("＃　見出し");
  await expect(lines(page).first()).toHaveText("# 見出し");
  await page.keyboard.press("Enter");
  await page.keyboard.type("１．　一つ目");
  await expect(lines(page).nth(1)).toHaveText("1. 一つ目");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  // 直したくなければ、1回で打ったままに戻せる
  await page.keyboard.type("・　");
  await expect(lines(page).first()).toHaveText("•"); // 「- 」になり、記号は • で見せる
  await page.keyboard.press("Control+z");
  await expect(lines(page).first()).toHaveText("・　");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("／みだし");
  await expect(menu(page).first()).toContainText("見出し1");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("・");
  await expect(menu(page).first()).toContainText("箇条書き");
  // 「・表」と書いて改行しただけで、表が入らない
  await page.keyboard.type("表");
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveText(["・表", "・"]);
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveText(["・表", ""]);
  await page.keyboard.type("「「無い名前");
  await expect(menu(page).last()).toContainText("新規作成：無い名前");
});

test("変換中は書き換えず、確定してから記号を直す", async ({ page, context }) => {
  await blank(page, "変換");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "＃　", selectionStart: 2, selectionEnd: 2 });
  await page.waitForTimeout(100);
  await expect(lines(page).first()).toHaveText("＃　");
  await cdp.send("Input.insertText", { text: "＃　" });
  await expect(lines(page).first()).toHaveText("# ");
});

test("書き方が違っても検索で見つかり、変換中の Esc と Enter では動かない", async ({ page }) => {
  const id = uniqueTitle("揺れ");
  await blank(page, "本文");
  await page.keyboard.insertText(`${id} ユーザ一覧 髙橋様 打ち合わせ`);
  await waitSaved(page);
  await page.goto("/");
  await page.getByRole("button", { name: /ページを開く・作る/ }).click();
  const input = page.locator(".palette-input");
  for (const q of ["ユーザー", "高橋", "打合せ"]) {
    await input.fill(`${id} ${q}`);
    await expect(page.locator(".palette-item.kind-hit")).toHaveCount(1);
  }
  // e2e の型には DOM が無いので、ブラウザのコードは文字列で渡す
  const press = (key: string, isComposing: boolean) =>
    page.evaluate(`document.querySelector(".palette-input").dispatchEvent(new KeyboardEvent("keydown", ${JSON.stringify({ key, isComposing, keyCode: 229, bubbles: true, cancelable: true })}))`);
  await press("Escape", true);
  await press("Enter", false);
  await expect(input).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(editor(page)).toContainText("髙橋様");
});

test("行の頭に「ー」を置かず、見出しは文節で折り返す", async ({ page }) => {
  await blank(page, "折り返し");
  const css = (selector: string, name: string) => page.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)}))[${JSON.stringify(name)}]`);
  await page.keyboard.insertText("## 見出し\n\n本文");
  expect(await css(".cm-content .cm-line", "lineBreak")).toBe("strict");
  expect(await css(".cm-content .cm-line", "textAutospace")).toBe("normal");
  expect(await css(".cm-h", "wordBreak")).toBe("auto-phrase");
  expect(await css(".title-input", "wordBreak")).toBe("auto-phrase");
});
