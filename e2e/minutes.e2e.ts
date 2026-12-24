import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

/** 議事録を書いて、共有して、次の回へつなぐまで */
async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
}
const body = (page: Page) =>
  page.evaluate<string>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id))?.body)`);
const paste = (page: Page, text: string) =>
  page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`).then(() => page.keyboard.press("Control+v"));

test("コピーに書式が付き、このアプリに貼り戻すと Markdown のまま", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await write(page, uniqueTitle("書式"), "## 議題\n\n- 親\n    - **子**\n\n| 件 | 額 |\n| --- | --- |\n| a | 1 |\n\n終わり");
  const before = await body(page);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  const html = await page.evaluate<string>(`navigator.clipboard.read().then(([item]) => item.getType("text/html")).then((b) => b.text())`);
  expect(html).toContain("<h2>議題</h2>");
  expect(html).toContain("<li>親<ul><li><strong>子</strong></li></ul></li>");
  expect(html).toContain("<table");
  await page.keyboard.press("Control+x");
  await expect(editor(page)).not.toContainText("議題");
  await page.keyboard.press("Control+v");
  await expect(editor(page)).toContainText("終わり");
  await waitSaved(page);
  await expect.poll(() => body(page)).toBe(before);
});

test("長い URL は短いリンクになり、Ctrl+Z で URL に戻る。ドットの無いサーバー名も押せる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  const title = uniqueTitle("リンク");
  await write(page, title, "会議：");
  const url = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d";
  await paste(page, url);
  await expect(editor(page).locator(".cm-link")).toHaveText("Teams 会議");
  await page.keyboard.press("Control+z");
  await expect(editor(page).locator(".cm-link")).toHaveText(url);
  await page.keyboard.press("Enter");
  await paste(page, page.url());
  await expect(editor(page).locator(".cm-link").last()).toHaveText(title);
  await page.keyboard.press("Enter");
  await paste(page, "http://note-server:8080/doc");
  await expect(editor(page).locator('.cm-link[data-href="http://note-server:8080/doc"]')).toBeVisible();
});

test("次回のページに、終わっていないやることだけを引き継ぐ", async ({ page }) => {
  await login(page);
  const name = uniqueTitle("定例");
  await write(page, `${name} 第9回`, "参加者：佐藤\n\n## 議事\n決めたこと\n\n## TODO\n- [x] 終わり\n- [ ] 残り\n");
  const old = page.url();
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "次回のページを作る" }).click();
  await expect(page.locator(".title-input")).toHaveValue(`${name} 第10回`);
  await expect(editor(page)).toContainText("参加者：佐藤");
  await expect(editor(page)).toContainText("残り");
  await expect(editor(page)).not.toContainText("決めたこと");
  await expect(editor(page)).not.toContainText("終わり");
  await page.getByRole("button", { name: "前回の分は済みにする" }).click();
  await waitSaved(page);
  await page.goto(old);
  await expect(editor(page).locator(".cm-task.is-checked")).toHaveCount(2);
});

test("Alt+↑ で、箇条書きが下の項目ごと動く", async ({ page }) => {
  await login(page);
  await write(page, uniqueTitle("移動"), "- A\n  - a1\n- B\n  - b1");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await body(page)).split("\n").slice(-4)).toEqual(["- B", "  - b1", "- A", "  - a1"]);
  await page.keyboard.press("Control+z");
  await expect(editor(page).locator(".cm-line").last()).toContainText("b1");
});

test("ワークスペースは一覧から選べて、長い名前も最後まで見える。題名の下から履歴を開ける", async ({ page }) => {
  await login(page, "一覧の人");
  const ws = `${uniqueTitle("開発")}/受発注システムの再構築プロジェクト/第2期の設計と議事録の置き場`;
  const field = page.locator(".folder-input");
  await write(page, uniqueTitle("置き場所1"), "あ");
  await field.fill(ws);
  await field.press("Enter");
  await waitSaved(page);
  expect(await field.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await write(page, uniqueTitle("置き場所2"), "い");
  await field.click();
  await field.fill(ws.slice(0, 8));
  await page.keyboard.press("Escape");
  // 新しいページは、見ていたページと同じ場所に作られる
  await expect(field).toHaveValue(ws);
  const top = ws.split("/")[0] ?? ws;
  await field.fill(top);
  await expect(page.getByRole("option")).toHaveCount(3);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue(ws);
  await field.click();
  await page.getByRole("option", { name: top, exact: true }).click();
  await expect(field).toHaveValue(top);
  await field.click();
  await field.fill("");
  await page.getByRole("option", { name: "ワークスペースから外す" }).click();
  await expect(field).toHaveValue("");
  await page.locator(".last-edit").click();
  await expect(page.locator(".last-edit")).toHaveText("一覧の人・たった今に更新");
  await expect(page.locator(".drawer")).toBeVisible();
});

test("やることを人で絞る", async ({ page }) => {
  await login(page);
  const who = `田中${Math.random().toString(36).slice(2, 6).replace(/\d/g, "x")}`;
  const mine = uniqueTitle("頼んだこと");
  await write(page, uniqueTitle("宿題"), `参加者：${who}\n\n- [ ] ${mine}（${who}）\n- [ ] ほかの用事\n`);
  await page.locator('.side-tasks[href="/tasks"]').click();
  await page.getByRole("combobox", { name: "人で絞る" }).selectOption(who);
  await expect(page.locator(".task")).toHaveCount(1);
  await expect(page.locator(".task")).toContainText(mine);
  await page.locator(".task .cm-task").click();
  await expect(page.locator(".task.is-done")).toHaveCount(1);
  await page.getByRole("button", { name: /^すべて/ }).click();
  await expect(page.locator(".tasks")).toContainText("ほかの用事");
});

test("走り書きを Copilot に渡し、答えから選んだ物だけをページに足せる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Copilot の窓は開かず、行き先だけを控える
  await page.addInitScript("window.open = (url) => { (window.opened ??= []).push(url); return null; }");
  await login(page);
  await write(page, uniqueTitle("仕上げ"), "佐藤さんが見積もり。公開は1/20\n\n- [ ] 資料を直す");
  const before = await body(page);
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: "Copilotで議事録を仕上げる" }).click();
  const panel = page.getByRole("region", { name: "Copilotで議事録を仕上げる" });
  await panel.getByRole("button", { name: "コピーして Copilot を開く" }).click();
  await expect(panel.getByRole("status")).toContainText("コピーしました");
  expect(await page.evaluate("window.opened.at(-1)")).toContain("https://");
  expect(await page.evaluate("navigator.clipboard.readText()")).toContain("佐藤さんが見積もり。公開は1/20");
  // 答えの代わりに、渡した文をそのまま貼った時
  await page.keyboard.press("Control+v");
  await expect(panel.getByRole("alert")).toContainText("Copilot に渡す文です");
  // 書式付きの答え
  const html = "<p>整理しました。</p><h2>決定事項</h2><ul><li>公開は<strong>1/20</strong></li><li>いらない件</li></ul><h2>やること</h2><ul><li><input type='checkbox'>見積もりを送る @架空 〆12/25</li><li><input type='checkbox'>資料を直す @仮名</li></ul>";
  await page.evaluate(`navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([${JSON.stringify(html)}], { type: "text/html" }), "text/plain": new Blob(["整理しました。"], { type: "text/plain" }) })])`);
  await panel.getByRole("textbox").focus();
  await page.keyboard.press("Control+v");
  await expect(panel.getByRole("checkbox")).toHaveCount(4);
  await panel.getByText("いらない件").click();
  await panel.getByRole("button", { name: "3件を取り込む" }).click();
  await expect(panel).toHaveCount(0);
  await waitSaved(page);
  await expect.poll(() => body(page)).toBe(`${before?.replace("資料を直す", "資料を直す @仮名")}\n\n## 決定事項\n\n- 公開は**1/20**\n\n## やること\n\n- [ ] 見積もりを送る @架空 〆12/25\n`);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await waitSaved(page);
  await expect.poll(() => body(page)).toBe(before);
  // 選んだ部分だけを渡す。右クリックからも始められる
  const line = editor(page).getByText("資料を直す");
  await line.click();
  await page.keyboard.press("Shift+Home");
  await line.click({ button: "right" });
  await page.getByRole("menuitem", { name: "議事録を仕上げる…" }).click();
  await expect(panel).toContainText("選んだ部分");
});
