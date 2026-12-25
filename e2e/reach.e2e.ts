import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
}
async function bodyOf(page: Page, title: string) {
  const { pages } = (await (await page.request.get("/api/pages")).json()) as { pages: { title: string; body: string }[] };
  return pages.find((p) => p.title === title)?.body;
}
const search = async (page: Page, text: string) => {
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill(text);
};

test("検索欄に名前を打つと、ページの操作や画面を呼べる", async ({ page }) => {
  await login(page);
  await write(page, uniqueTitle("発表資料の元"), "\n# 一枚目\n中身");
  await search(page, "ぷれぜん");
  await expect(page.locator(".palette-item.is-selected")).toHaveText("発表する");
  await page.keyboard.press("Enter");
  await expect(page.locator(".slides")).toBeVisible();
  await page.keyboard.press("Escape");
  await search(page, "カレンダー");
  await page.getByText("やることのカレンダー", { exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.locator(".calendar-head")).toBeVisible();
  // ページを離れたら、ページの操作は出ない。消す操作はいつも出ない
  await search(page, "ぷれぜん");
  await expect(page.locator(".palette-item.kind-command")).toHaveCount(0);
});

test("やることを足し、期限をその場で変えて、元に戻せる", async ({ page }) => {
  const me = uniqueTitle("足す人");
  await login(page, me);
  await page.goto("/tasks");
  await page.getByLabel("足すやること").fill("見積を送る");
  await page.getByLabel("足すやること").press("Enter");
  await expect(page.locator(".toast")).toContainText(`「${me}のやること」に足しました`);
  await expect.poll(() => bodyOf(page, `${me}のやること`)).toBe(`- [ ] 見積を送る @${me}\n`);
  await page.getByRole("button", { name: "自分の分" }).click();
  const row = page.locator(".task", { hasText: "見積を送る" });
  await row.hover();
  await row.getByRole("button", { name: /期限を付ける/ }).click();
  await page.getByRole("button", { name: /^明日/ }).click();
  await expect(row.locator(".task-due")).toHaveText("明日");
  await expect.poll(() => bodyOf(page, `${me}のやること`)).toMatch(/^- \[ \] 見積を送る @\S+ 〆\d+\/\d+\n$/);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect.poll(() => bodyOf(page, `${me}のやること`)).toBe(`- [ ] 見積を送る @${me}\n`);
});

test("未決に結論を書くと、元のページの決定事項へ移る", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("定例");
  const word = uniqueTitle("日程");
  await write(page, title, `## 決定事項\n- 甲\n\n## 未決事項\n- ${word}\n`);
  await page.locator(".sidebar").getByRole("link", { name: "決定事項" }).click();
  await page.getByRole("button", { name: /^未決/ }).click();
  await page.getByRole("button", { name: `「${word}」を決定にする` }).click();
  await page.keyboard.insertText("1月10日");
  await page.keyboard.press("Enter");
  await expect.poll(() => bodyOf(page, title)).toContain(`## 決定事項\n- 甲\n- ${word} → 1月10日\n\n## 未決事項\n- なし`);
  await expect(page.locator(".task", { hasText: word })).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(page.locator(".task", { hasText: word })).toHaveCount(1);
});

test("ワークスペースのまとめに、中のページのやることと未決が出る", async ({ page }) => {
  await login(page);
  const ws = uniqueTitle("案件");
  await write(page, uniqueTitle("議事録"), "- [ ] 図面を直す\n\n## 未決事項\n- 納期\n");
  await page.locator(".folder-input").fill(`${ws}/会議`);
  await page.locator(".folder-input").press("Enter");
  await search(page, ws);
  await page.locator(".kind-command", { hasText: ws }).first().click();
  await expect(page.getByRole("heading", { name: ws })).toBeVisible();
  await expect(page).toHaveTitle(`${ws} のまとめ - ノート`);
  await expect(page.locator(".overview")).toContainText("納期");
  await page.reload();
  await page.getByRole("button", { name: /図面を直す/ }).click();
  await expect(page).toHaveURL(/\/p\//);
});

test("使い方を言葉で探せて、/ の「ほかの項目…」から差し込みにたどり着ける", async ({ page }) => {
  await login(page);
  await page.goto("/help");
  await page.getByLabel("使い方を探す").fill("ガントチャート");
  await expect(page.locator(".help li")).toHaveCount(1);
  await expect(page.locator(".help li")).toContainText("予定表");
  await write(page, uniqueTitle("ほか"), "\n/");
  await page.getByText("ほかの項目…").click();
  await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("差し込み");
});

test("空の行で見出しや図のキーを押すと、そのまま続けて書ける", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("キー");
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  for (const [key, text] of [["Digit1", "見出し"], ["Digit4", "項目"], ["KeyQ", "引用文"]] as const) {
    await page.keyboard.insertText("\n\n");
    await page.keyboard.press(`Control+Alt+${key}`);
    await page.keyboard.insertText(text);
  }
  await expect.poll(() => bodyOf(page, title)).toMatch(/\n\n# 見出し\n\n- \[ \] 項目\n\n> 引用文$/);
  await page.keyboard.insertText("\n\n");
  await page.keyboard.press("Control+Alt+KeyG");
  await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("フローチャート");
});
