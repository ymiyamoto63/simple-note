import { devices, expect, test } from "@playwright/test";
import { chooseAction, editor, login, putPage, rewrite, savedPage, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

const LONG = Array.from({ length: 40 }, (_, i) => `${i + 1}行目`).join("\n\n");
const TABLE = `| No | 課題 | 担当 | 状態 | 期限 | 対応内容 |\n|---|---|---|---|---|---|\n| 1 | 受注画面で納期が空のまま登録できる | 佐藤 花子 | 対応中 | 2026-12-10 | 入力チェックを足して、既存のデータは一覧で洗い出す |`;

test.describe("スマホ", () => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  test.use(phone);

  test("履歴は一覧と中身を1画面ずつ出し、変わった所だけを見せる", async ({ page, request }) => {
    await signIn(request, "相手");
    await login(page);
    const id = await putPage(page.request, uniqueTitle("履歴"), LONG);
    await rewrite(request, id, (b) => b.replace("30行目", "30行目を変えた"));
    await page.goto(`/p/${id}`);
    await chooseAction(page, "履歴");
    const drawer = page.locator(".drawer");
    await drawer.locator("button.version").first().click();
    await expect(drawer.locator(".versions")).toBeHidden();
    await expect(drawer.locator(".diff-add")).toContainText("30行目を変えた");
    await expect(drawer.locator(".diff-add")).toBeInViewport();
    await expect(drawer.locator(".diff")).not.toContainText("10行目");
    expect((await drawer.getByRole("button", { name: "この版に戻す" }).boundingBox())?.height).toBeLessThan(60);
    await drawer.getByRole("button", { name: /変わっていない.*行を表示/ }).first().click();
    await expect(drawer.locator(".diff")).toContainText("10行目");
    await drawer.getByRole("button", { name: "版の一覧" }).click();
    await expect(drawer.locator(".versions")).toBeVisible();
  });

  test("ゴミ箱で題名が読め、どのボタンも画面の中にある", async ({ page }) => {
    await login(page);
    const title = uniqueTitle("消したページ");
    const id = await putPage(page.request, title, "x");
    const etag = (await savedPage(page.request, id))?.etag ?? "";
    await page.request.delete(`/api/pages/${id}`, { headers: { "if-match": etag } });
    await page.goto("/trash");
    const row = page.locator(".trash-row", { hasText: title });
    expect((await row.locator(".row-title").boundingBox())?.width).toBeGreaterThan(200);
    for (const name of ["元に戻す", "完全に消す"]) {
      const box = await row.getByRole("button", { name }).boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(phone.viewport.width);
      expect(box?.height).toBeLessThan(60);
    }
  });

  test("やることの絞り込みは1つのボタンから開く", async ({ page }) => {
    await login(page);
    await page.goto("/tasks");
    const all = page.getByRole("button", { name: /^すべて/ });
    await expect(all).toBeHidden();
    await page.getByRole("button", { name: /絞り込みと見え方/ }).click();
    await all.click();
    await expect(page.getByRole("button", { name: "絞り込みと見え方：すべて" })).toBeVisible();
  });
});

test("横に長い表は、横に送っても課題の名前が左に残る", async ({ page }) => {
  await login(page);
  const id = await putPage(page.request, uniqueTitle("課題"), `前\n\n${TABLE}\n\n後`);
  await page.setViewportSize({ width: 700, height: 700 });
  await page.goto(`/p/${id}`);
  const wrap = page.locator(".cm-table-wrap");
  await expect(wrap).toHaveClass(/has-more/);
  await wrap.locator(".cm-table-grid").evaluate((el) => el.scrollTo(9999, 0));
  await expect(wrap).not.toHaveClass(/has-more/);
  const [grid, name] = [await wrap.locator(".cm-table-grid").boundingBox(), await wrap.locator('td[data-c="1"]').boundingBox()];
  expect(Math.abs((name?.x ?? 0) - (grid?.x ?? 99))).toBeLessThan(3);
  await expect(wrap.locator('td[data-c="5"]')).toBeInViewport();
});

test("空のページから Teams の要約を貼る画面へ移れて、空のページは残らない", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "新しいページ" }).click();
  await expect(page).toHaveURL(/\/p\//);
  const id = page.url().split("/p/")[1] ?? "";
  await page.locator(".templates").getByRole("button", { name: "Teamsの要約から議事録" }).click();
  await expect(page.getByRole("heading", { name: "Teamsの要約から議事録を作る" })).toBeVisible();
  await waitSaved(page);
  expect(await savedPage(page.request, id)).toBeUndefined();
});

test("何か所もぶつかったら、所ごとに選べる", async ({ page, request }) => {
  await signIn(request, "相手");
  await login(page, uniqueTitle("自分"));
  const id = await putPage(page.request, uniqueTitle("ぶつかる"), "一行目\n\n二行目\n\n三行目");
  await page.goto(`/p/${id}`);
  const save = (url: URL) => /^\/api\/pages\/[^/]+$/.test(url.pathname);
  await page.route(save, (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
  for (const line of ["一行目", "二行目"]) {
    await editor(page).getByText(line).click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("は自分");
  }
  await rewrite(request, id, () => "一行目は相手\n\n二行目は相手\n\n三行目は相手");
  await page.unroute(save);
  const panel = page.locator(".conflict");
  await expect(panel).toContainText("2か所");
  const ok = panel.getByRole("button", { name: "選んだ内容にする" });
  await panel.getByRole("group", { name: "ぶつかった所 1" }).getByRole("button", { name: "自分の行" }).click();
  await expect(ok).toBeDisabled();
  await panel.getByRole("group", { name: "ぶつかった所 2" }).getByRole("button", { name: "両方" }).click();
  await ok.click();
  await expect(panel).toHaveCount(0);
  await waitSaved(page);
  expect((await savedPage(request, id))?.body).toBe("一行目は自分\n\n二行目は相手\n二行目は自分\n\n三行目は相手");
});
