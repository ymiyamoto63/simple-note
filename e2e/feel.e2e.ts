import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

// 操作の手応え。短い動きは一瞬で消えるので、始まったことを画面側で記録して確かめる
const record = (page: Page) =>
  page.addInitScript(`
    window.__moves = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, opts) {
      window.__moves.push((this.closest(".ws-row")?.dataset.ws ?? "") + "|" + (this.getAttribute("class") ?? this.parentElement?.className));
      return animate.call(this, frames, opts);
    };
  `);
const moves = (page: Page) => page.evaluate("window.__moves.splice(0)") as Promise<string[]>;

test("リンクのコピーとピン留めは、押したボタンが応える", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await record(page);
  await login(page);
  await createFromPalette(page, uniqueTitle("手応え"));
  await page.getByTitle("メニュー").click();
  await page.getByRole("button", { name: "リンクをコピー" }).click();
  await expect(page.locator(".menu .did")).toHaveText("コピーしました");
  await expect(page.locator(".menu")).toBeHidden();
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(page.url());

  await moves(page);
  const pin = page.getByTitle("ピン留め（自分だけ）");
  await pin.click();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  expect(await moves(page)).toEqual(["|ic"]);
  await pin.click(); // 外す時は動かさない
  expect(await moves(page)).toEqual([]);
});

test("チェックすると線が引かれ、最後の1つで粒がはじけて片付く", async ({ page }) => {
  await record(page);
  await login(page);
  await createFromPalette(page, uniqueTitle("達成感"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\n- [ ] 一つ目\n- [ ] 二つ目");
  const boxes = page.locator(".cm-content .cm-task");
  await moves(page);
  await boxes.first().click();
  expect(await moves(page)).toEqual(["|cm-task-done"]);
  await boxes.last().click();
  const last = await moves(page);
  expect(last.filter((m) => m === "|burst")).toHaveLength(11); // 粒10個と「×2」
  await expect(page.locator(".burst")).toHaveCount(0);
  await expect(page.locator(".cm-task.is-checked")).toHaveCount(2);
});

test("移した先が光り、消したページの行は縮んで残らない", async ({ page }) => {
  await record(page);
  await login(page);
  const title = uniqueTitle("移動");
  const ws = uniqueTitle("置き場");
  await createFromPalette(page, title);
  await moves(page);
  await page.locator(".folder-input").fill(ws);
  await page.locator(".folder-input").press("Enter");
  await expect.poll(() => moves(page)).toEqual([`${ws}|ws-row`]);
  await waitSaved(page);
  const row = page.locator(".ws-page-row", { hasText: title });
  await expect(row).toHaveCount(1);
  await page.getByTitle("メニュー").click();
  await page.getByRole("button", { name: "ゴミ箱へ移動" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "元に戻す" }).click();
  await expect(row).toHaveCount(1);
});

test("Ctrl+S ですぐ保存して ✓ を出し、届かない時は ✓ を出さずに知らせる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("保存"));
  await editor(page).click();
  await page.keyboard.insertText("本文");
  await page.keyboard.press("Control+s");
  await expect(page.locator(".save-dot.is-reply")).toBeVisible();
  await expect(page.locator(".save-dot.is-reply")).toHaveCount(0);

  await page.route("**/api/**", (r) => r.abort());
  await page.keyboard.insertText("続き");
  await page.keyboard.press("Control+s");
  await expect(page.locator(".toast")).toContainText("この端末には保存済みです");
  await expect(page.locator(".save-dot.is-reply")).toHaveCount(0);
});

test("動きを減らす設定では動かさない", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await record(page);
  await login(page);
  await createFromPalette(page, uniqueTitle("静か"));
  await page.getByTitle("ピン留め（自分だけ）").click();
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\n- [x] 一つ目\n- [ ] 二つ目");
  await page.locator(".cm-content .cm-task").last().click();
  await expect(page.locator(".cm-task.is-checked")).toHaveCount(2);
  expect(await moves(page)).toEqual([]);
});

test("リストの進み具合が輪で出て、チェックと一緒に伸びる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("進み具合"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\n- [x] 一\n- [ ] 二\n  - [ ] 三\n\n段落\n\n- [ ] 1つだけ");
  const ring = page.locator(".cm-progress");
  await expect(ring).toHaveText("1/3"); // チェックが1つだけのリストには出さない
  await ring.evaluate((el: any) => (el.kept = true));
  await page.locator(".cm-content .cm-task").nth(1).click();
  await expect(ring).toHaveText("2/3");
  expect(await ring.evaluate((el: any) => el.kept)).toBe(true); // 作り直さないので、前の位置から伸びる
  await page.locator(".cm-content .cm-task").nth(2).click();
  await expect(ring).toHaveClass(/is-full/);
});

test("自分の分を全部終えると今日の一枚が出て、終えた分も見直せる", async ({ page }) => {
  const me = uniqueTitle("担当");
  await login(page, me);
  await createFromPalette(page, uniqueTitle("ゼロ"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(`\n- [ ] 見積（${me}）\n\n段落\n\n- [ ] 送付（${me}）`);
  await waitSaved(page);
  await page.locator('.side-tasks[href="/tasks"]').click();
  const boxes = page.locator(".task .cm-task");
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).click();
  await expect(page.locator(".burst")).toHaveCount(0);
  await boxes.nth(1).click();
  await expect(page.locator(".burst b")).toHaveText("×2");
  await expect(page.locator(".day-art")).toBeVisible();
  await expect(boxes).toHaveCount(0);
  await page.getByRole("button", { name: "終えた2件を見る" }).click();
  await boxes.nth(1).click();
  await expect(page.locator(".task.is-done")).toHaveCount(1);
  await expect(page.locator(".day-art")).toHaveCount(0);
  await boxes.nth(1).click();
  await expect(page.locator(".day-art")).toBeVisible();
  // 同じ日に開き直しても見られる
  await page.reload();
  await page.getByRole("button", { name: /^自分の分/ }).click();
  await expect(page.locator(".day-art")).toBeVisible();
});

test("ドラッグすると札が浮いて付いてきて、移すと消え、やめると元に戻る", async ({ page }) => {
  await login(page);
  const ws = uniqueTitle("行き先");
  const title = uniqueTitle("つかむ");
  // ページを見ながら作ると同じワークスペースに入るので、未分類のページを先に作っておく
  await createFromPalette(page, title);
  await createFromPalette(page, uniqueTitle("先客"));
  await page.locator(".folder-input").fill(ws);
  await page.locator(".folder-input").press("Enter");
  const row = page.locator(".ws-page-row", { hasText: title });
  await row.locator(".ws-page").click();
  await expect(page.locator(".title-input")).toHaveValue(title);
  const target = page.locator(`.ws-row[data-ws="${ws}"]`);
  const grab = async () => {
    await row.locator(".ws-page").hover();
    await page.mouse.down();
    await page.mouse.move(600, 300, { steps: 4 });
    await expect(page.locator(".lift")).toHaveText(title);
  };
  await grab();
  await page.mouse.up(); // 何もない所で放す
  await expect(page.locator(".lift")).toHaveCount(0);
  await expect(page.locator(".folder-input")).toHaveValue("");

  await grab();
  const b = (await target.boundingBox())!;
  await page.mouse.move(b.x + 30, b.y + b.height / 2, { steps: 4 });
  await page.mouse.move(b.x + 32, b.y + b.height / 2); // 同じ行の上でもう一度動いて初めて dragover が届く
  await expect(page.locator(".ws-node.is-drop")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".lift")).toHaveCount(0);
  await expect(page.locator(".folder-input")).toHaveValue(ws);
});
