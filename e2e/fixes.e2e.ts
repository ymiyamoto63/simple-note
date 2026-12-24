import { expect, test, type Page } from "@playwright/test";
import { editor, login, uniqueTitle } from "./helpers.ts";

// 総点検（2026-12-24）で見つけて直した不具合
const body = async (page: Page) => {
  const id = new URL(page.url()).pathname.slice(3);
  const all = await (await page.request.get("/api/pages?since=0")).json();
  return all.pages.find((p: { id: string }) => p.id === id)?.body as string;
};
const id = () => "01" + Math.random().toString(36).slice(2, 12).toUpperCase() + "ABCDEFGH";
async function make(page: Page, text: string, title = uniqueTitle("点検")) {
  const i = id();
  const r = await page.request.put(`/api/pages/${i}`, { data: { title, body: text, folder: null, createdAt: Date.now(), baseEtag: null }, headers: { "x-user": "tester" } });
  expect(r.ok()).toBe(true);
  return i;
}
const paste = (page: Page, data: Record<string, string>) =>
  page.locator(".cm-content").evaluate((el: any, data) => {
    const w = el.ownerDocument.defaultView;
    const d = new w.DataTransfer();
    for (const [k, v] of Object.entries(data)) d.setData(k, v);
    el.dispatchEvent(new w.ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
  }, data);

test("表の中のリンクで移る", async ({ page }) => {
  await login(page);
  const to = await make(page, "行き先の本文");
  const from = await make(page, `上\n\n| 名前 | 先 |\n| --- | --- |\n| a | [ここ](/p/${to}) |\n`);
  await page.goto(`/p/${from}`);
  await page.locator(".cm-table a.cm-link").click();
  await expect(page).toHaveURL(new RegExp(to));
});

test("本文で Ctrl+] を押しても字下げしない", async ({ page }) => {
  await login(page);
  const i = await make(page, "一行目\n\n二行目\n");
  await page.goto(`/p/${i}`);
  await page.getByText("二行目").click();
  await page.keyboard.press("Control+]");
  await page.waitForTimeout(1500);
  expect(await body(page)).toBe("一行目\n\n二行目\n");
});

test("開いて書き足したトグルを閉じられる", async ({ page }) => {
  await login(page);
  const i = await make(page, "上\n\n<details>\n<summary>詳しく</summary>\n\n中身\n\n</details>\n\n下\n");
  await page.goto(`/p/${i}`);
  await page.locator(".cm-toggle-arrow").click();
  await page.getByText("中身").click();
  await page.keyboard.press("End");
  await page.keyboard.type("にたくさん書き足しました。とても長い文章をここに書き足していきます。さらに書きます。もっと書きます");
  await page.locator(".cm-toggle-arrow").click();
  await expect(page.locator(".cm-toggle")).not.toHaveClass(/is-open/);
  await expect(editor(page)).not.toContainText("<details>");
  await expect(editor(page)).not.toContainText("中身");
});

test("表より上を消した後も並べ替えできる", async ({ page }) => {
  await login(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const i = await make(page, `${"長い前置き".repeat(60)}\n\n| 名前 | 数 |\n| --- | --- |\n| b | 1 |\n| a | 2 |\n`);
  await page.goto(`/p/${i}`);
  await editor(page).locator(".cm-line").first().click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Backspace");
  await page.locator('.cm-table th[data-col="0"]').click();
  await expect(page.locator(".cm-table tbody td").first()).toHaveText("a");
  expect(errors).toEqual([]);
});

test("同じ見出しの表は、別々に絞り込める", async ({ page }) => {
  await login(page);
  const t = "| 列名 | 型 |\n| --- | --- |\n";
  const i = await make(page, `一\n\n${t}| id | int |\n| name | text |\n\n二\n\n${t}| code | text |\n| price | int |\n\n終わり\n`);
  await page.goto(`/p/${i}`);
  await page.locator(".cm-table-filter-btn").first().click({ force: true });
  await page.locator(".cm-table-filter").first().fill("name");
  await page.getByText("二", { exact: true }).click();
  await page.locator('.cm-table-wrap').nth(1).locator('[data-r="1"][data-c="1"]').click();
  await page.keyboard.type("varchar");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-table-wrap").nth(1).locator("tbody tr")).toHaveCount(2);
});

test("コードの中と、字下げしたコードの貼り付けは表にしない", async ({ page }) => {
  await login(page);
  const i = await make(page, "上\n\n```\nx\n```\n\n終わり\n");
  await page.goto(`/p/${i}`);
  await page.getByText("x", { exact: true }).click();
  await page.keyboard.press("End");
  await paste(page, { "text/plain": "a\tb\nc\td" });
  await page.waitForTimeout(1500);
  expect(await body(page)).toContain("xa\tb\nc\td\n```");
  await page.getByText("終わり").click();
  await page.keyboard.press("End");
  await paste(page, { "text/plain": "func main() {\n\tfmt.Println()\n}" });
  await page.waitForTimeout(1500);
  expect(await body(page)).toContain("func main() {\n\tfmt.Println()\n}");
});

test("元に戻して中身が空の完了チェックになっても、本文の表示が素の Markdown に戻らない", async ({ page }) => {
  await login(page);
  await page.goto(`/p/${await make(page, "# 見出し\n\n本文\n\n- [x] \n")}`);
  const heading = page.locator(".cm-h1");
  await expect(heading).toHaveText("見出し");
  await page.locator(".cm-line", { has: page.locator(".cm-task") }).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("資料");
  await expect(page.locator(".cm-task-done")).toHaveText("資料");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".cm-task-done")).toHaveCount(0);
  await expect(page.locator(".cm-task.is-checked")).toHaveCount(1);
  await expect(heading).toHaveText("見出し");
});

test("中身が空のチェックを押しても、本文の表示が素の Markdown に戻らない", async ({ page }) => {
  await login(page);
  await page.goto(`/p/${await make(page, "# 見出し\n\n- [ ] \n- [ ] \n")}`);
  await page.locator(".cm-task").first().click();
  await expect(page.locator(".cm-task.is-checked")).toHaveCount(1);
  await expect(page.locator(".cm-h1")).toHaveText("見出し");
});

test("途中で改行したリンクや画像があっても、本文を表示する", async ({ page }) => {
  await login(page);
  await page.goto(`/p/${await make(page, "# 見出し\n\n[資料](/p/x\n\"説明\") の後\n\n![図](/f/x.png\n\"説明\")\n\n終わり\n")}`);
  await expect(page.locator(".cm-h1")).toHaveText("見出し");
  await expect(page.locator(".cm-link").first()).toHaveText("資料");
  await expect(page.locator(".cm-content")).toContainText("終わり");
  await expect(page.locator(".cm-content")).not.toContainText("/p/x");
});
