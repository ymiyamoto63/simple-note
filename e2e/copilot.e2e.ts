import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

/** Copilot は開かず、渡した文をクリップボードで確かめて、答えを貼り戻す */
test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript("window.open = () => null");
  await login(page);
});

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
}
const body = (page: Page) => page.evaluate<string>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id))?.body)`);
const clip = (page: Page) => page.evaluate<string>("navigator.clipboard.readText()");
async function answer(page: Page, text: string) {
  await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
  await page.getByRole("textbox", { name: "Copilot の答え" }).focus();
  await page.keyboard.press("Control+v");
}
async function start(page: Page, label: string) {
  await page.getByTitle("メニュー", { exact: true }).click();
  await page.getByRole("button", { name: label }).click();
}
const send = async (page: Page) => {
  await page.getByRole("button", { name: "コピーして Copilot を開く" }).click();
  await expect(page.getByRole("status").filter({ hasText: "コピーしました" })).toBeVisible();
  return clip(page);
};

test("直した文章を元の文章と比べ、選んだ所だけを直す", async ({ page }) => {
  await write(page, uniqueTitle("比べる"), "残す行\n\n一つ目の文\n変わらない\n二つ目の文\n\n後の行");
  const line = editor(page).getByText("一つ目の文");
  await line.click();
  await page.keyboard.press("Home");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await line.click({ button: "right" });
  await page.getByRole("menuitem", { name: "文章を整える" }).click();
  await expect.poll(() => clip(page)).toContain("一つ目の文\n変わらない\n二つ目の文");
  // 選択を外しても、渡した部分と比べる
  await editor(page).getByText("後の行").click();
  await start(page, "答えを取り込む");
  await answer(page, "```markdown\n一つ目を直した文\n変わらない\n二つ目を直した文\n```");
  await page.getByRole("checkbox", { name: "2か所目を入れる" }).uncheck();
  await page.getByRole("button", { name: "1か所を直す" }).click();
  await waitSaved(page);
  await expect.poll(() => body(page)).toContain("残す行\n\n一つ目を直した文\n変わらない\n二つ目の文\n\n後の行");
});

test("設計書の指摘と、図・予定表の下書きをページに足す", async ({ page }) => {
  await write(page, uniqueTitle("設計書"), "## API\n\n注文を登録する");
  await start(page, "設計書をレビューする");
  expect(await send(page)).toContain("注文を登録する");
  await answer(page, "```markdown\n## レビュー指摘\n- [ ] 【API】失敗時の扱いが無い → 書く\n```");
  await page.getByRole("button", { name: "1件を取り込む" }).click();
  await waitSaved(page);
  await expect.poll(() => body(page)).toContain("## レビュー指摘\n\n- [ ] 【API】失敗時の扱いが無い → 書く");

  const panel = page.getByRole("region", { name: "Copilotで図・WBSを下書きする" });
  await start(page, "図・WBSを下書きする");
  expect(await send(page)).toContain("「フローチャート」の図");
  await answer(page, "```mermaid\nflowchart TD\n  A[ --> \n```");
  await expect(panel.getByRole("alert")).toContainText("図として描けません");
  await panel.getByRole("button", { name: "答えを貼り直す" }).click();
  await answer(page, "こちらです。\n```mermaid\nflowchart TD\n  A[注文] --> B[登録]\n```");
  await expect(panel.locator(".read-diagram svg")).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await panel.getByRole("button", { name: "ページに足す" }).click();
  await waitSaved(page);
  await expect.poll(() => body(page)).toContain("書く\n\n```mermaid\nflowchart TD\n  A[注文] --> B[登録]\n```\n");

  await start(page, "図・WBSを下書きする");
  await panel.getByRole("combobox").selectOption("予定表（WBS）");
  expect(await send(page)).toContain("作業の予定表（WBS）");
  await answer(page, "| No | 作業 | 担当 | 開始 | 終了 | 進捗 |\n| --- | --- | --- | --- | --- | --- |\n| 1 | 実装 |  | 2027-01-12 | 2027-01-20 | 0% |");
  await panel.getByRole("button", { name: "ページに足す" }).click();
  await waitSaved(page);
  await expect.poll(() => body(page)).toContain("| 1 | 実装 |");
});

test("検索欄から質問し、関係するページを添えて渡す。答えは新しいページになる", async ({ page }) => {
  const word = `架空${Date.now().toString(36)}`;
  const title = uniqueTitle("更新の手順");
  await write(page, title, `${word}の証明書は、管理画面で差し替える`);
  const id = page.url().split("/p/")[1];
  await page.keyboard.press("Control+k");
  await page.locator(".palette-input").fill(`${word}の証明書はどうやって差し替える？`);
  await page.getByText("この文でノートに質問する").click();
  await expect(page).toHaveURL(/\/ask$/);
  await expect(page.getByRole("textbox", { name: "質問" })).toHaveValue(`${word}の証明書はどうやって差し替える？`);
  await expect(page.getByRole("checkbox", { name: title })).toBeChecked();
  const sent = await send(page);
  expect(sent).toContain(`${word}の証明書は、管理画面で差し替える`);
  expect(sent).toContain(`/p/${id}`);
  await answer(page, `管理画面で差し替えます。[手順](${new URL(page.url()).origin}/p/${id})`);
  await expect(page).toHaveURL(/\/p\//);
  await waitSaved(page);
  await expect.poll(() => body(page)).toContain(`管理画面で差し替えます。[手順](/p/${id})`);
});

test("ワークスペースの近況を渡し、週報を同じワークスペースに作る", async ({ page }) => {
  const ws = uniqueTitle("案件");
  await write(page, uniqueTitle("定例"), "## 未決事項\n\n- 予算の上限\n\n## やること\n\n- [ ] 見積もりを送る 〆2020/1/10");
  await page.locator(".folder-input").fill(ws);
  await page.locator(".folder-input").press("Enter");
  await waitSaved(page);
  await page.goto(`/w/${encodeURIComponent(ws)}`);
  await page.getByRole("button", { name: "近況をまとめる" }).click();
  const sent = await send(page);
  expect(sent).toContain("週報を書いてください");
  expect(sent).toMatch(/期限切れのやること：\n- 見積もりを送る/);
  expect(sent).toMatch(/未決事項：\n- 予算の上限/);
  await answer(page, "## 今週の動き\n\n見積もりが遅れている");
  await expect(page.locator(".title-input")).toHaveValue(new RegExp(`^${ws} 週報 \\d{4}-\\d{2}-\\d{2}$`));
  await expect(page.locator(".folder-input")).toHaveValue(ws);
});
