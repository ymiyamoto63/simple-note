import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

const TABLE = "| 品目 | 担当 | 金額 |\n| --- | --- | ---: |\n| 書籍 | 鈴木 | 300 |\n| 備品 | 佐藤 | 100 |\n| 交通費 | 田中 | 200 |";

/** サーバーにある今のページ */
const SAVED = `fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id)))`;
const saved = (page: Page) => page.evaluate(`${SAVED}.then((p) => p.body)`) as Promise<string>;
const cell = (page: Page, r: number, c: number) => page.locator(`.cm-table [data-r="${r}"][data-c="${c}"]`);
const input = (page: Page) => page.locator(".cm-cell-input");

async function openTable(page: Page, md = TABLE) {
  await login(page);
  await createFromPalette(page, uniqueTitle("表"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.evaluate(`(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", ${JSON.stringify(`前の文\n\n${md}\n\n後の文`)});
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await expect(page.locator(".cm-table")).toBeVisible();
}

test("表のセルをその場で書き換え、キーで移動できる", async ({ page }) => {
  await openTable(page);
  await cell(page, 1, 0).click();
  await expect(input(page)).toHaveValue("書籍");
  await page.keyboard.type("本|雑誌");
  await page.keyboard.press("Tab");
  await expect(input(page)).toHaveValue("鈴木");
  await page.keyboard.press("Enter");
  await expect(input(page)).toHaveValue("佐藤");
  await page.keyboard.type("山田");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("高橋");
  await page.keyboard.press("Tab");
  await page.keyboard.type("999");
  await page.keyboard.press("Escape"); // 取り消し
  await expect(input(page)).toHaveCount(0);
  await expect(page.locator(".cm-table")).toBeVisible();
  await waitSaved(page);
  const body = await saved(page);
  expect(body).toContain("| 本\\|雑誌 | 鈴木 | 300 |");
  expect(body).toContain("| 山田<br>高橋 | 100 |");
  expect(body).toContain("| 交通費 | 田中 | 200 |");
});

test("行と列をボタンで足し、最後のセルの Tab で行が増える", async ({ page }) => {
  await openTable(page);
  await cell(page, 3, 2).click();
  await page.keyboard.press("Tab");
  await expect(cell(page, 4, 0).locator("textarea")).toBeFocused();
  await page.keyboard.type("研修");
  await page.getByRole("button", { name: "右に列", exact: true }).click();
  await expect(cell(page, 0, 1).locator("textarea")).toBeFocused();
  await page.keyboard.type("備考");
  await cell(page, 2, 0).click();
  await page.getByRole("button", { name: "行を削除" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "下に行を追加" }).click();
  await page.keyboard.type("末尾");
  await editor(page).getByText("後の文").click();
  await expect(page.locator(".cm-table thead th[data-c]")).toHaveCount(4);
  await expect(page.locator(".cm-table tbody tr")).toHaveCount(4);
  await waitSaved(page);
  const body = await saved(page);
  expect(body).toMatch(/\| 品目 +\| 備考 +\| 担当 +\| 金額 +\|/);
  expect(body).not.toContain("備品");
  expect(body).toMatch(/\| 研修.*\n\| 末尾.*\n\n後の文/);
});

test("並べ替えと絞り込みの間も、見えている行に書き込む", async ({ page }) => {
  await openTable(page);
  await cell(page, 0, 2).click({ position: { x: 5, y: 5 } }); // 金額の昇順
  await expect(page.locator(".cm-table tbody tr").first()).toContainText("備品");
  await page.locator(".cm-table tbody tr").first().locator("td").nth(1).click();
  await page.keyboard.type("変更");
  await page.keyboard.press("Enter");
  await expect(input(page)).toHaveValue("田中"); // 見えている次の行
  await page.keyboard.press("Escape");
  await waitSaved(page);
  expect(await saved(page)).toMatch(/\| 備品 +\| 変更 +\| 100 \|/);
  // 集計は合計と平均だけ
  const foot = page.locator(".cm-table tfoot");
  await expect(foot).toContainText("合計 600");
  await foot.locator("[data-agg]").last().click();
  await expect(foot).toContainText("平均 200");
  await foot.locator("[data-agg]").last().click();
  await expect(foot).toContainText("合計 600");
});

test("編集中にほかの人が同じ表を変えても、書きかけを失わない", async ({ page, request }) => {
  await openTable(page);
  await waitSaved(page);
  await cell(page, 3, 0).click();
  await page.keyboard.type("書きかけ");
  await signIn(request, "別の人");
  const p = await page.evaluate<{ id: string; title: string; body: string; etag: string }>(SAVED);
  const theirs = p.body.replace("| 書籍 | 鈴木 | 300 |", "| 追加 | 佐々木 | 50 |\n| 書籍 | 鈴木 | 333 |");
  expect((await request.put(`/api/pages/${p.id}`, { data: { ...p, body: theirs, baseEtag: p.etag } })).ok()).toBe(true);
  await expect(page.locator(".cm-table")).toContainText("佐々木");
  await expect(input(page)).toHaveValue("書きかけ");
  await expect(input(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await waitSaved(page);
  const body = await saved(page);
  expect(body).toContain("| 追加 | 佐々木 | 50 |\n| 書籍 | 鈴木 | 333 |");
  expect(body).toMatch(/\| 書きかけ +\| 田中 \| 200 \|/);
});

test("Markdown のまま編集にも切り替えられ、/表 は最初の見出しから入力できる", async ({ page }) => {
  await openTable(page);
  await cell(page, 1, 0).click();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect(editor(page)).toContainText("| 書籍 | 鈴木 | 300 |");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Alt+t");
  await expect(input(page)).toHaveValue("項目");
  await page.keyboard.type("名前");
  await page.keyboard.press("Escape");
});

test("集計の列と行を消せて、開き直しても消えたまま、戻せる", async ({ page }) => {
  await openTable(page);
  await waitSaved(page);
  const before = await saved(page);
  const column = page.locator(".cm-table [data-row-agg]:visible");
  const foot = page.locator(".cm-table tfoot tr");
  const back = page.getByRole("button", { name: "集計を戻す" });
  await expect(column).toHaveCount(4);
  await expect(back).toBeHidden();
  await page.getByRole("button", { name: "集計の列を消す" }).click();
  await expect(column).toHaveCount(0);
  await expect(foot).toContainText("合計 600"); // 下の行はそのまま
  await page.reload();
  await expect(foot).toHaveCount(1);
  await expect(column).toHaveCount(0);
  // 見出しを変えても、消したまま
  await page.getByRole("button", { name: "見出しを編集" }).first().click();
  await page.keyboard.type("名目");
  await editor(page).getByText("後の文").click();
  await expect(page.locator(".cm-table thead")).toContainText("名目");
  await expect(column).toHaveCount(0);
  await page.getByRole("button", { name: "集計の行を消す" }).click();
  await expect(foot).toHaveCount(0);
  await back.click();
  await expect(column).toHaveCount(4);
  await expect(foot).toHaveCount(1);
  await waitSaved(page);
  expect((await saved(page)).replace(/\| 名目 +\|/, "| 品目 |")).toBe(before); // 本文は見出しのほか変わらない
});
