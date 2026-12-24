import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

const paragraphs = (n: number, label = "段落") => Array.from({ length: n }, (_, i) => `${label}${i + 1}`).join("\n\n");

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
  return page.url();
}
async function search(page: Page, q: string) {
  await page.getByRole("button", { name: /ページを開く・作る/ }).click();
  await page.locator(".palette-input").fill(q);
}
const inView = (page: Page, text: string) => expect(editor(page).getByText(text, { exact: true })).toBeInViewport();

test("本文の検索結果を開くと、その場所まで移って言葉が光り、Esc で消える", async ({ page }) => {
  await login(page);
  const word = uniqueTitle("かくれんぼ");
  const title = uniqueTitle("長い");
  await write(page, title, `${paragraphs(80)}\n\n<details>\n<summary>奥</summary>\n\nここに${word}がある\n\n</details>\n\n${paragraphs(40, "続き")}`);
  await page.locator(".brand").click();
  await search(page, word);
  await page.locator(".palette-item.kind-hit").first().click();
  // 閉じたトグルの中でも開いて見せる
  await expect(page.locator(".cm-hit")).toHaveText(word);
  await expect(page.locator(".cm-hit")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-hit")).toHaveCount(0);

  // 開いているページの中を指した時も移る
  await page.evaluate("scrollTo(0, 0)");
  await search(page, word);
  await page.locator(".palette-item.kind-hit").first().click();
  await expect(page.locator(".cm-hit")).toBeInViewport();
});

test("リンク先から戻ると読んでいた位置に戻り、リンク先は先頭から始まる", async ({ page }) => {
  await login(page);
  const to = uniqueTitle("リンク先");
  const target = new URL(await write(page, to, paragraphs(80, "先"))).pathname;
  await write(page, uniqueTitle("リンク元"), `${paragraphs(60)}\n\n[${to}](${target})\n\n${paragraphs(60, "後")}`);
  const link = editor(page).locator(".cm-link", { hasText: to });
  await page.evaluate("document.activeElement.blur()");
  // 上の帯の下に隠れた位置だと、クリック前に Playwright がリンクを見える所へ動かして位置がずれるので、帯より下に来るまで送る
  await expect(async () => {
    await page.mouse.wheel(0, -400);
    await expect(link).toBeInViewport({ timeout: 200 });
    expect((await link.boundingBox())!.y).toBeGreaterThan(80);
  }).toPass();
  await page.waitForTimeout(200);
  const before = (await link.boundingBox())!.y;
  await link.click();
  await expect(page.locator(".title-input")).toHaveValue(to);
  await expect(page.locator(".title-input")).toBeInViewport();
  await page.goBack();
  await expect(link).toBeInViewport();
  await expect.poll(async () => Math.abs((await link.boundingBox())!.y - before)).toBeLessThan(8);
  await page.reload();
  await expect(link).toBeInViewport();
});

test("ピン留めは自分だけに効き、ページを更新したことにならない", async ({ page, browser }) => {
  await login(page, "留める人");
  const title = uniqueTitle("ピン");
  const url = await write(page, title, "本文");
  await page.getByTitle("ピン留め（自分だけ）").click();
  await page.locator(".brand").click();
  const pinned = page.locator("section", { has: page.getByRole("heading", { name: "ピン留め" }) });
  await expect(pinned).toContainText(title);
  await page.reload();
  await expect(pinned).toContainText(title);

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, "ほかの人");
  await p2.goto(url);
  await expect(p2.getByTitle("ピン留め（自分だけ）")).toHaveAttribute("aria-pressed", "false");
  await other.close();
});

test("呼ばれるとお知らせが届き、やること一覧の自分の分で完了にできる", async ({ page, browser }) => {
  const me = uniqueTitle("宮本");
  await login(page, me);
  const mine = uniqueTitle("自分のページ");
  await write(page, mine, "書いたことがある");
  await page.locator(".brand").click();

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, "頼む人");
  const title = uniqueTitle("依頼");
  await createFromPalette(p2, title);
  await editor(p2).click();
  await p2.keyboard.press("Control+End");
  await p2.keyboard.insertText("- [ ] ");
  await p2.keyboard.type("@" + me.slice(0, 2));
  await p2.locator(".cm-tooltip-autocomplete li").filter({ hasText: me }).click();
  await p2.keyboard.type("資料を送る");
  await waitSaved(p2);

  await expect(page.locator(".notice-btn .badge")).toHaveText("1");
  await page.locator(".notice-btn").click();
  await expect(page.locator(".notice-item")).toContainText("頼む人さんがあなたを呼んでいます");
  await expect(page.locator(".notice-line")).toHaveText(`@${me} 資料を送る`);
  await page.locator(".notice-item").first().click();
  await expect(page.locator(".cm-hit")).toHaveText(`@${me}`);
  await expect(page.locator(".notice-btn .badge")).toHaveCount(0);

  await page.locator('.side-tasks[href="/tasks"]').click();
  await expect(page.getByRole("button", { name: /自分の分/ })).toHaveAttribute("aria-pressed", "true");
  const task = page.getByRole("checkbox", { name: /資料を送る/ });
  await task.click();
  await expect(task).toHaveAttribute("aria-checked", "true");
  await expect(p2.locator(".cm-task.is-checked")).toBeVisible();
  // 最後の1つなので一覧は片付くが、押し間違いは「終えた分を見る」から戻せる
  await page.getByRole("button", { name: "終えた1件を見る" }).click();
  await task.click();
  await expect(p2.locator(".cm-task.is-checked")).toHaveCount(0);
  await other.close();
});

test("見ていない間の変更に色が付き、変わった場所へ移れる", async ({ page, browser }) => {
  await login(page, "読む人");
  const title = uniqueTitle("変更");
  const url = await write(page, title, `${paragraphs(70)}\n\n| 品 | 数 |\n| --- | --- |\n| りんご | 1 |\n| みかん | 2 |\n\n終わり`);
  await page.locator(".brand").click();

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, "直す人");
  await p2.goto(url);
  await expect(p2.locator(".title-input")).toHaveValue(title);
  await editor(p2).click();
  await p2.keyboard.press("Control+End");
  await p2.keyboard.insertText("ました");
  await waitSaved(p2);
  await other.close();

  await expect(page.locator(".notice-btn .badge")).toHaveText("1");
  await page.locator(".notice-btn").click();
  await page.locator(".notice-item").first().click();
  await expect(page.locator(".changes")).toContainText("1か所");
  await page.getByRole("button", { name: "変更を見る" }).click();
  await inView(page, "終わりました");
  await expect(page.locator(".cm-changed")).toHaveText("終わりました");
  await page.getByRole("button", { name: "色を消す" }).click();
  await expect(page.locator(".cm-changed")).toHaveCount(0);
  // 一度見たら次は出ない。端末への記録はまとめ書き（150ms）なので、書き終わってから読み直す
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(page.locator(".changes")).toHaveCount(0);
});

test("人と時期で絞り込める", async ({ page }) => {
  const me = uniqueTitle("絞る人");
  await login(page, me);
  const title = uniqueTitle("絞り込み");
  await write(page, title, "本文");
  const items = page.locator(".palette-item");
  await search(page, `by:${me} 更新:今日`);
  await expect(items).toHaveCount(1);
  await expect(items).toContainText(title);
  await page.locator(".palette-input").fill(`by:${me} 更新:昨日`);
  await expect(items).toHaveCount(0);
});

test("PDF の添付は、ページを離れずに開いて閉じられる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("PDF"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  // headless の Chromium は PDF ビューアを持たないので、あることにして画面の動きだけを確かめる
  await page.evaluate(() => Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true }));
  await page.evaluate(`{
    const dt = new DataTransfer();
    dt.items.add(new File(["%PDF-1.4"], "見積書.pdf", { type: "application/pdf" }));
    document.querySelector(".main").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true }));
  }`);
  const link = editor(page).locator(".cm-link", { hasText: "見積書.pdf" });
  await expect(link).toHaveAttribute("data-href", /^\/f\/.+\.pdf$/);
  await page.locator(".title-input").click();
  await link.click();
  const dialog = page.getByRole("dialog", { name: "見積書.pdf" });
  await expect(dialog.locator("iframe")).toHaveAttribute("src", /\.pdf\?view=1$/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
