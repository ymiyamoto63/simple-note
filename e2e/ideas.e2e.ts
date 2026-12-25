import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

async function write(page: Page, title: string, body: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(body);
  await waitSaved(page);
}
const body = (page: Page) => page.evaluate<string>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id))?.body)`);
/** ファイルを落とす・貼る（中身は文字だけ） */
const files = (list: [string, string][]) => `const d = new DataTransfer(); for (const [n, t] of ${JSON.stringify(list)}) d.items.add(new File([t], n));`;

test("ログを貼るとコードブロックになり、Ctrl+Z で文字に戻る。コピーのボタンで中身だけを取り出せる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await write(page, uniqueTitle("ログ"), "調べた結果");
  const log = "# 2026-12-24 10:00\n2026-12-24 10:00:01 ERROR db down\n2026-12-24 10:00:02 INFO retry\n    at foo (bar.ts:1:2)";
  await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(log)})`);
  await page.keyboard.press("Control+v");
  await expect.poll(() => body(page)).toContain(`調べた結果\n\`\`\`\n${log}\n\`\`\`\n`);
  await expect(page.locator(".cm-h1")).toHaveCount(0);
  await page.evaluate(`navigator.clipboard.writeText("x")`);
  await page.locator(".cm-code").nth(2).hover();
  await page.getByRole("button", { name: "コードをコピー" }).click();
  await expect(page.locator(".cm-code-copy")).toHaveText("コピーしました");
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(log);
  await page.keyboard.press("Control+z");
  await expect.poll(() => body(page)).toContain(`調べた結果${log}`);
});

test("別のページを見て戻っても、前の編集を Ctrl+Z で戻せる。その間のほかの人の変更は消えない", async ({ page, browser }) => {
  await login(page);
  const title = uniqueTitle("戻す");
  await write(page, title, "\n最初の行\n");
  const url = page.url();
  await page.waitForTimeout(600); // 続けて打った分は、1回で戻る1つの編集になる
  await page.keyboard.insertText("間違えた文");
  await waitSaved(page);
  await page.locator(".brand").click();
  await expect(page.locator(".home")).toBeVisible();
  const other = await (await browser.newContext()).newPage();
  await login(other, "ほかの人");
  await other.goto(url);
  await other.getByText("最初の行").click();
  await other.keyboard.press("End");
  await other.keyboard.type("（追記）");
  await waitSaved(other);
  await other.close();
  await page.goBack();
  await expect(editor(page)).toContainText("最初の行（追記）");
  // 読んでいる状態のままでも効く
  await page.keyboard.press("Control+z");
  await expect(editor(page)).not.toContainText("間違えた文");
  await expect(editor(page)).toContainText("最初の行（追記）");
  await page.keyboard.press("Control+y");
  await expect(editor(page)).toContainText("間違えた文");
});

test("落とした .md は新しいページになり、互いのリンクも張り替わる。取り消せる", async ({ page }) => {
  await login(page);
  await write(page, uniqueTitle("受け皿"), "ここ");
  const [a, b] = [uniqueTitle("移行A"), uniqueTitle("移行B")];
  const drop = (list: [string, string][]) =>
    page.evaluate(`{ ${files(list)} document.querySelector(".cm-content").dispatchEvent(new DragEvent("drop", { dataTransfer: d, bubbles: true, cancelable: true })); }`);
  await drop([[`${a}.md`, `# ${a}\n\n[次へ](${b}.md)`], [`${b}.md`, "中身B"]]);
  await expect(page.locator(".toast")).toContainText("2ページを取り込みました");
  await page.locator(".sidebar").getByText(a, { exact: true }).click();
  await expect(page.locator(".title-input")).toHaveValue(a);
  await expect(page.locator(".cm-h1")).toHaveCount(0);
  await page.locator(".cm-link", { hasText: "次へ" }).click();
  await expect(page.locator(".title-input")).toHaveValue(b);
  await expect(editor(page)).toContainText("中身B");
  const c = uniqueTitle("移行C");
  await drop([[`${c}.md`, "1つだけ"]]);
  await expect(page.locator(".title-input")).toHaveValue(c);
  await page.getByRole("button", { name: "取り消す" }).click();
  await expect(page.locator(".sidebar").getByText(c, { exact: true })).toHaveCount(0);
});

test("画像の大きさをボタンとドラッグで変えられ、本文には幅だけが書かれる", async ({ page }) => {
  await login(page);
  await write(page, uniqueTitle("画像"), "上\n");
  await page.evaluate(`(async () => {
    const c = document.createElement("canvas"); c.width = 1000; c.height = 500; c.getContext("2d").fillRect(0, 0, 1000, 500);
    const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], "図.png", { type: "image/png" }));
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
  })()`);
  await expect.poll(() => body(page)).toMatch(/!\[図\.png\]\(\/f\//);
  const img = page.locator(".cm-image img");
  await img.hover();
  await page.getByRole("button", { name: "小", exact: true }).click();
  await expect.poll(() => body(page)).toMatch(/!\[図\.png\|240\]\(\/f\//);
  await expect.poll(async () => (await img.boundingBox())!.width).toBe(240);
  await img.hover();
  const grip = (await page.locator(".cm-image-grip").boundingBox())!;
  await page.mouse.move(grip.x + 10, grip.y + 10);
  await page.mouse.down();
  await page.mouse.move(grip.x + 110, grip.y + 10, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => body(page)).toMatch(/!\[図\.png\|340\]\(\/f\//);
  const box = (await img.boundingBox())!;
  expect(Math.round(box.width / box.height)).toBe(2);
});

test("[[ の候補にワークスペース名が出て、# で見出しへリンクできる。載せると行き先が見える", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("行き先");
  const ws = uniqueTitle("場所");
  await write(page, title, "\n冒頭の文\n\n## 画面一覧\n\n- **会員**登録\n\n## 後の節\n\nおわり");
  await page.locator(".folder-input").fill(ws);
  await page.locator(".folder-input").press("Enter");
  await waitSaved(page);
  await write(page, uniqueTitle("リンク元"), "");
  await page.keyboard.type("[[");
  await page.keyboard.insertText(title);
  const first = page.locator(".cm-tooltip-autocomplete li").first();
  await expect(first).toContainText(ws);
  await page.keyboard.insertText("#画面");
  await expect(first).toContainText(`${title} › 画面一覧`);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const link = page.locator(".cm-link", { hasText: "画面一覧" });
  await link.hover();
  const pop = page.locator(".link-preview");
  await expect(pop).toContainText(ws);
  await expect(pop.locator("li strong")).toHaveText("会員");
  await expect(pop).not.toContainText("冒頭の文");
  await link.click();
  await expect(pop).toHaveCount(0);
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(page).toHaveURL(/#/);
});

test("選んだページをまとめて移動・削除し、元に戻せる", async ({ page }) => {
  await login(page);
  const names = [uniqueTitle("まとめ1"), uniqueTitle("まとめ2")];
  const ws = uniqueTitle("移す先");
  await write(page, uniqueTitle("置き場"), "あ");
  await page.locator(".folder-input").fill(ws);
  await page.locator(".folder-input").press("Enter");
  await waitSaved(page);
  for (const n of names) {
    await write(page, n, "い");
    await page.locator(".folder-input").fill("");
    await page.locator(".folder-input").press("Enter");
    await waitSaved(page);
  }
  const side = page.locator(".sidebar");
  const row = (n: string) => side.getByText(n, { exact: true });
  const node = side.locator(".ws-node", { has: page.locator(`[data-ws="${ws}"]`) });
  for (const n of names) await row(n).click({ modifiers: ["Control"] });
  await expect(side.locator(".ws-selected-count")).toHaveText("2件");
  // ふつうのクリックは、題名の左の端でも1つだけを開き、複数の選択を外す
  await row(names[0]!).click({ position: { x: 3, y: 10 } });
  await expect(side.locator(".ws-selected-count")).toHaveCount(0);
  await expect(page.locator(".title-input")).toHaveValue(names[0]!);
  await row(names[1]!).click({ modifiers: ["Control"] });
  await expect(side.locator(".ws-selected-count")).toHaveText("2件");
  await page.getByRole("button", { name: "選択したページを移動" }).click();
  await page.getByRole("menuitem", { name: ws, exact: true }).click();
  for (const n of names) await expect(node.getByText(n, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "元に戻す" }).click();
  for (const n of names) await expect(node.getByText(n, { exact: true })).toHaveCount(0);
  await waitSaved(page);
  for (const n of names) await row(n).click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "選択したページを削除" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "2ページを削除" }).click();
  for (const n of names) await expect(row(n)).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  for (const n of names) await expect(row(n)).toBeVisible();
});
