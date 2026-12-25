import { readFileSync } from "node:fs";
import { type Download, expect, type Page, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { chooseAction, createFromPalette, editor, login, putPage, rewrite, savedPage, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

const text = async (d: Download) => readFileSync(await d.path(), "utf8");
const idOf = (page: Page) => new URL(page.url()).pathname.slice(3);

test("履歴で前の版との違いを見て戻せる。戻す前の版も履歴に残る", async ({ page, request }) => {
  await signIn(request, "直した人");
  await login(page, uniqueTitle("戻す人"));
  const id = await putPage(page.request, uniqueTitle("履歴"), "はじめの文\n\n変わらない文");
  await rewrite(request, id, (b) => b.replace("はじめの文", "書き換えた文"));
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toContainText("書き換えた文");
  await chooseAction(page, "履歴");
  const drawer = page.locator(".drawer");
  await expect(drawer.locator(".is-current")).toContainText("直した人");
  await drawer.locator("button.version").click();
  await expect(drawer.locator(".diff-del")).toContainText("はじめの文");
  await expect(drawer.locator(".diff-add")).toContainText("書き換えた文");
  await drawer.getByRole("button", { name: "この版に戻す" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(editor(page)).toContainText("はじめの文");
  await waitSaved(page);
  expect((await savedPage(request, id))?.body).toBe("はじめの文\n\n変わらない文");

  // 題名の下からも開け、戻す前の版が増えている
  await page.locator(".last-edit").click();
  await expect(drawer.locator("button.version")).toHaveCount(2);
  await drawer.locator("button.version").first().click();
  await expect(drawer.locator(".diff-del")).toContainText("書き換えた文");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
});

test("題名を変えると、リンクしているページの表示も変わる。リンク元と、名前だけ出てくるページが下に並ぶ", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("リンク先");
  const id = await putPage(page.request, title, "本文");
  const from = uniqueTitle("リンク元");
  const fromId = await putPage(page.request, from, `詳しくは [${title}](/p/${id}) を見る`);
  const mention = uniqueTitle("名前だけ");
  await putPage(page.request, mention, `${title} の話をした`);
  await page.goto(`/p/${id}`);
  const links = page.locator(".backlinks");
  await expect(links.getByRole("heading")).toHaveText("このページへのリンク（1）");
  await expect(links.locator(".backlink")).toContainText(`詳しくは ${title} を見る`);
  await links.locator("summary").click();
  await expect(links.locator(".mentions a")).toHaveText(mention);

  const next = uniqueTitle("新しい名前");
  await page.locator(".title-input").fill(next);
  await expect(page.locator(".toast")).toContainText("1ページのリンクを新しい名前に書き換えました");
  await waitSaved(page);
  expect((await savedPage(page.request, fromId))?.body).toBe(`詳しくは [${next}](/p/${id}) を見る`);
  await links.locator(".backlink").click();
  await expect(page.locator(".title-input")).toHaveValue(from);
  await editor(page).getByText(next).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}`));
});

test("ページを複製すると、元のページはそのままで、同じワークスペースに写しができる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("複製元");
  const ws = uniqueTitle("棚");
  const id = await putPage(page.request, title, "写す本文", ws);
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toBeVisible();
  await chooseAction(page, "このページを複製");
  await expect(page.locator(".title-input")).toHaveValue(`${title} のコピー`);
  await expect(page.locator(".folder-input")).toHaveValue(ws);
  await editor(page).getByText("写す本文").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("の続き");
  await waitSaved(page);
  expect((await savedPage(page.request, idOf(page)))?.body).toBe("写す本文の続き");
  expect((await savedPage(page.request, id))?.body).toBe("写す本文");
});

test("ゴミ箱の画面から、本文もワークスペースもそのままで戻せる。ほかの人の画面からも消えて、戻る", async ({ page, browser }) => {
  await login(page, uniqueTitle("消す人"));
  const title = uniqueTitle("戻すページ");
  const ws = uniqueTitle("元の場所");
  const id = await putPage(page.request, title, "消えてはいけない本文", ws);
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, uniqueTitle("見ている人"));
  await p2.goto(`/p/${id}`);
  await expect(editor(p2)).toContainText("消えてはいけない本文");

  await page.goto(`/p/${id}`);
  await expect(editor(page)).toBeVisible();
  await chooseAction(page, "ゴミ箱へ移動");
  await expect(page.locator(".home")).toBeVisible();
  await expect(p2.locator(".notfound")).toContainText("このページは見つかりません");
  await waitSaved(page);
  await page.locator(".side-foot").getByRole("link", { name: "ゴミ箱" }).click();
  await page.locator(".row", { hasText: title }).getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(page.locator(".folder-input")).toHaveValue(ws);
  await expect(editor(page)).toContainText("消えてはいけない本文");
  await expect(editor(p2)).toContainText("消えてはいけない本文");
  await other.close();
});

test("見守ったページは、ほかの人が更新するとお知らせに出る。止めると出ない", async ({ page, request }) => {
  await signIn(request, "更新する人");
  const title = uniqueTitle("見守る");
  const id = await putPage(request, title, "はじめ");
  await login(page, uniqueTitle("見守る人"));
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toContainText("はじめ");
  await chooseAction(page, "このページを見守る");
  await page.locator(".brand").click();
  await rewrite(request, id, (b) => `${b}\n\n二回目`);
  await expect(page.getByRole("button", { name: "お知らせ 1件" })).toBeVisible();
  await page.getByRole("button", { name: "お知らせ 1件" }).click();
  await expect(page.locator(".notice-item", { hasText: title })).toContainText("更新する人さんが更新");
  await page.locator(".notice-item", { hasText: title }).click();
  await expect(editor(page)).toContainText("二回目");
  await expect(page.getByRole("button", { name: "お知らせ 0件" })).toBeVisible();

  await chooseAction(page, "更新のお知らせを止める");
  await page.locator(".brand").click();
  await rewrite(request, id, (b) => `${b}\n\n三回目`);
  // 更新が画面に届いてから、お知らせが増えていないことを見る
  await page.getByRole("button", { name: /ページを開く・作る/ }).click();
  await page.locator(".palette-input").fill(title);
  await page.locator(".palette-item.kind-page").filter({ hasText: title }).first().click();
  await expect(editor(page)).toContainText("三回目");
  await page.locator(".notice-btn").click();
  await expect(page.locator(".notice-item")).toHaveCount(1);
});

test("Markdown でダウンロードした物を取り込むと、題名と本文が元のとおりになる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("持ち出し");
  const ws = uniqueTitle("資料/設計");
  const body = "# 見出し\n\n- [ ] やること\n\n| 品 | 数 |\n| --- | --- |\n| りんご | 1 |";
  const id = await putPage(page.request, title, body, ws);
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toBeVisible();
  const one = page.waitForEvent("download");
  await chooseAction(page, "Markdownでダウンロード");
  const file = await one;
  expect(file.suggestedFilename()).toBe(`${title}.md`);
  const md = await text(file);
  expect(md).toContain(body);

  await page.locator(".brand").click();
  const all = page.waitForEvent("download");
  await page.getByRole("button", { name: "すべてMarkdownでダウンロード（zip）" }).click();
  const zip = unzipSync(readFileSync(await (await all).path()));
  const inZip = Object.entries(zip).find(([name]) => name.endsWith(`${ws}/${title}.md`));
  expect(new TextDecoder().decode(inZip?.[1])).toContain(body);

  const again = uniqueTitle("取り込み");
  const picking = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Markdownを取り込む（.md・zip）" }).click();
  await (await picking).setFiles({ name: `${again}.md`, mimeType: "text/markdown", buffer: Buffer.from(body) });
  await page.locator(".sidebar").getByRole("link", { name: again, exact: true }).click();
  await expect(page.locator(".title-input")).toHaveValue(again);
  await waitSaved(page);
  expect((await savedPage(page.request, idOf(page)))?.body).toBe(body);
});

test("自分たちで作ったテンプレートから始めると、日付や名前が埋まる", async ({ page }) => {
  const me = uniqueTitle("書く人");
  await login(page, me);
  const name = uniqueTitle("日報");
  await putPage(page.request, name, "担当: {{名前}}\n\n日付: {{日付}}\n\n題名: {{タイトル}}", "テンプレート");
  await page.reload();
  const title = uniqueTitle("今日の分");
  await createFromPalette(page, title);
  await page.locator(".templates").getByRole("button", { name, exact: true }).click();
  await expect(editor(page)).toContainText(`担当: ${me}`);
  await expect(editor(page)).toContainText(`題名: ${title}`);
  await expect(editor(page)).toContainText(/日付: \d{4}-\d{2}-\d{2}/);
  await expect(page.locator(".templates")).toHaveCount(0);
});

test("ワークスペースを見守ると、新しいページがお知らせに出て、名前を変えても続く", async ({ page, request }) => {
  await signIn(request, "案件の人");
  const ws = uniqueTitle("案件");
  await putPage(request, uniqueTitle("前からある"), "はじめ", ws);
  await login(page, uniqueTitle("案件を見守る人"));
  const row = page.locator(".ws-row", { hasText: ws }).first();
  const menu = page.getByRole("button", { name: `ワークスペース「${ws}」のメニュー` });
  await row.hover();
  await menu.click();
  await page.getByRole("menuitem", { name: "このワークスペースを見守る" }).click();
  await expect(row.getByTitle("見守っています")).toBeVisible();

  const title = uniqueTitle("増えたページ");
  await putPage(request, title, "本文", `${ws}/設計`);
  await page.getByRole("button", { name: "お知らせ 1件" }).click();
  await expect(page.locator(".notice-item", { hasText: title })).toContainText(`「${ws}/設計」に新しいページを作成`);
  await page.locator(".notice-item", { hasText: title }).click();
  await expect(page.getByRole("button", { name: "お知らせ 0件" })).toBeVisible();

  const renamed = `${ws}改`;
  await row.hover();
  await menu.click();
  await page.getByRole("menuitem", { name: "名前を変える" }).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(renamed);
  await page.keyboard.press("Enter");
  await page.goto(`/w/${encodeURIComponent(renamed)}`);
  await expect(page.getByRole("button", { name: "見守り中" })).toBeVisible();
  await page.getByRole("button", { name: "見守り中" }).click();
  await expect(page.getByRole("button", { name: "見守る", exact: true })).toBeVisible();
});
