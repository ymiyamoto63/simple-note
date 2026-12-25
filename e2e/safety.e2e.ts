import { expect, test } from "@playwright/test";
import { editor, login, putPage, uniqueTitle } from "./helpers.ts";

const NEXT = "next password";

test("ログインしていないと、ページも添付も読み書きできない", async ({ page, playwright, baseURL }) => {
  await login(page);
  const title = uniqueTitle("社外秘");
  const id = await putPage(page.request, title, "社外秘の本文");
  const { url } = await (await page.request.post("/api/files", { headers: { "x-filename": "a.txt" }, data: Buffer.from("社外秘の添付") })).json();
  const stranger = await playwright.request.newContext({ baseURL });
  for (const path of ["/api/pages?since=0", `/api/pages/${id}/versions`, "/api/trash", "/api/members", url]) {
    const res = await stranger.get(path);
    expect(res.status(), path).toBe(401);
    expect(await res.text()).not.toContain("社外秘");
  }
  expect((await stranger.put(`/api/pages/${id}`, { data: { title, body: "書き換え", baseEtag: null } })).status()).toBe(401);
  expect((await stranger.delete(`/api/pages/${id}`)).status()).toBe(401);
  await stranger.dispose();
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toContainText("社外秘の本文");
});

test("パスワードを変えると、ほかの端末はログインし直しになり、新しいパスワードだけで入れる", async ({ page, browser }) => {
  const name = uniqueTitle("変える人");
  await login(page, name);
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await login(p2, name);

  await page.goto("/profile");
  await page.getByText("パスワードを変える", { exact: true }).click();
  await page.getByLabel("今のパスワード").fill("まちがい");
  await page.getByLabel("新しいパスワード").fill(NEXT);
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.getByRole("alert")).toContainText("今のパスワードが違います");
  await page.getByLabel("今のパスワード").fill("e2e password");
  await page.getByRole("button", { name: "変更する" }).click();
  await expect(page.locator(".toast")).toContainText("パスワードを変えました");
  await page.reload();
  await expect(page.getByRole("button", { name: `${name}さんのメニュー` })).toBeVisible(); // 変えた端末はそのまま

  await p2.reload();
  await expect(p2.getByRole("heading", { name: "ログイン" })).toBeVisible();
  const enter = async (password: string) => {
    await p2.getByLabel("パスワード").fill(password);
    await p2.getByRole("button", { name: "ログイン", exact: true }).click();
  };
  await enter("e2e password");
  await expect(p2.getByRole("alert")).toContainText("メールアドレスかパスワードが違います");
  await enter(NEXT);
  await expect(p2.getByRole("button", { name: `${name}さんのメニュー` })).toBeVisible();
  await other.close();
});

test("本文に仕込まれたスクリプトは動かない", async ({ page }) => {
  await login(page);
  const attack = "globalThis.hacked=1";
  const id = await putPage(
    page.request,
    uniqueTitle("仕込み"),
    [
      `<img src=x onerror="${attack}">`,
      `<script>${attack}</script>`,
      `[押す](javascript:${attack})`,
      `![図](x" onerror="${attack})`,
      `| 表 |\n| --- |\n| <img src=x onerror="${attack}"> [中](javascript:${attack}) |`,
      `\`\`\`mermaid\nflowchart LR\n  A["<img src=x onerror='${attack}'>"] --> B[終わり]\n  click B "javascript:${attack}"\n\`\`\``,
      "最後の行",
    ].join("\n\n"),
  );
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toContainText("最後の行");
  await expect(page.locator(".cm-mermaid svg")).toBeVisible();
  await editor(page).getByText("押す", { exact: true }).click();
  await editor(page).getByRole("cell", { name: "中" }).click();
  await expect(page.locator(`a[href^="javascript:" i], [onerror]`)).toHaveCount(0);
  expect(await page.evaluate("globalThis.hacked")).toBeUndefined();
  await expect(page).toHaveURL(new RegExp(id));
});
