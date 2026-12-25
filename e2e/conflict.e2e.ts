import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { editor, login, putPage, rewrite, savedPage, signIn, uniqueTitle, waitSaved } from "./helpers.ts";

const BODY = "一行目\n\n二行目\n\n三行目";
const save = (url: URL) => /^\/api\/pages\/[^/]+$/.test(url.pathname);
const bodyOf = async (request: APIRequestContext, id: string) => (await savedPage(request, id))?.body;

/** 自分の保存が届かない間に、ほかの人が同じページを変えた状態を作る。返すのは、つながるようにする関数 */
async function writeApart(page: Page, request: APIRequestContext, mine: string, theirs: (body: string) => string) {
  await signIn(request, "相手");
  await login(page, uniqueTitle("自分"));
  const id = await putPage(page.request, uniqueTitle("ぶつかる"), BODY);
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toContainText("三行目");
  await page.route(save, (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
  await editor(page).getByText("一行目").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(mine);
  await expect(page.locator(".save-dot")).not.toHaveClass(/is-saved/);
  await rewrite(request, id, theirs);
  return { id, connect: () => page.unroute(save) };
}

test("別の行への編集は、選ばせずに両方とも残る", async ({ page, request }) => {
  const { id, connect } = await writeApart(page, request, "に自分が足した", (b) => b.replace("三行目", "三行目に相手が足した"));
  await connect();
  await waitSaved(page);
  await expect(page.locator(".conflict")).toHaveCount(0);
  await expect(editor(page)).toContainText("三行目に相手が足した");
  expect(await bodyOf(request, id)).toBe("一行目に自分が足した\n\n二行目\n\n三行目に相手が足した");
});

for (const { pick, kept, lost } of [
  { pick: "自分の版を使う", kept: "一行目は自分", lost: "一行目は相手" },
  { pick: "相手さんの版を使う", kept: "一行目は相手", lost: "一行目は自分" },
]) {
  test(`同じ行がぶつかったら選んでもらい、「${pick}」を選んでも、もう片方は履歴に残る`, async ({ page, request }) => {
    const { id, connect } = await writeApart(page, request, "は自分", (b) => b.replace("一行目", "一行目は相手"));
    await connect();
    const panel = page.locator(".conflict");
    await expect(panel).toContainText("相手さんの変更と同じ行がぶつかりました");
    await expect(panel.locator(".diff-add")).toContainText("一行目は自分");
    await expect(panel.locator(".diff-del")).toContainText("一行目は相手");
    // 選ぶまでは、相手の版を上書きしない
    expect(await bodyOf(request, id)).toContain("一行目は相手");

    await panel.getByRole("button", { name: pick }).click();
    await expect(panel).toHaveCount(0);
    await expect(editor(page)).toContainText(kept);
    await waitSaved(page);
    expect(await bodyOf(request, id)).toBe(BODY.replace("一行目", kept));
    const versions = (await (await request.get(`/api/pages/${id}/versions`)).json()) as { id: string }[];
    const bodies = await Promise.all(versions.map(async (v) => (await (await request.get(`/api/pages/${id}/versions/${v.id}`)).json()).body));
    expect(bodies).toContain(BODY.replace("一行目", lost));
  });
}

test("ほかの人が消したページに書いていたら、書いた内容ごと元に戻る", async ({ page, request }) => {
  const { id, connect } = await writeApart(page, request, "に書き足した", (b) => b);
  await request.delete(`/api/pages/${id}`);
  expect(await savedPage(request, id)).toBeUndefined();
  await connect();
  await expect(page.locator(".toast")).toContainText("書いた内容を残すため元に戻しました");
  await waitSaved(page);
  expect(await bodyOf(request, id)).toContain("一行目に書き足した");
});

test("ほかの人が書いている間は、名前が出る", async ({ page, browser }) => {
  await login(page, uniqueTitle("読む人"));
  const id = await putPage(page.request, uniqueTitle("編集中"), BODY);
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toBeVisible();
  await expect(page.locator(".presence")).toHaveCount(0);
  const other = await browser.newContext();
  const p2 = await other.newPage();
  const writer = uniqueTitle("書く人");
  await login(p2, writer);
  await p2.goto(`/p/${id}`);
  await editor(p2).getByText("三行目").click();
  await p2.keyboard.type("a");
  await expect(page.locator(".presence")).toHaveText(`${writer}さんが編集中`);
  await other.close();
});
