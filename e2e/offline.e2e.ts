import { expect, test } from "@playwright/test";
import { createFromPalette, editor, login, putPage, savedPage, uniqueTitle, waitSaved } from "./helpers.ts";

test("つながらない間に書いた・作った・消した分が、開き直しても残り、つながると届く", async ({ page, context }) => {
  await login(page, uniqueTitle("出先の人"));
  const written = await putPage(page.request, uniqueTitle("書き足す"), "前からの本文");
  const removedTitle = uniqueTitle("消す");
  // 未分類はほかのテストのページが増えると「ほか N 件」に畳まれるので、自分だけのワークスペースに置いて開いておく
  const ws = uniqueTitle("出先");
  const removed = await putPage(page.request, removedTitle, "消すページ", ws);
  await page.goto(`/p/${removed}`);
  await expect(editor(page)).toContainText("消すページ");
  await page.goto(`/p/${written}`);
  await expect(editor(page)).toContainText("前からの本文");
  await page.locator(`.ws-row[data-ws="${ws}"] .ws-select`).click();
  // つながらなくても開けるよう、Service Worker が画面を控え終えるのを待つ
  await page.evaluate("navigator.serviceWorker.ready");
  await expect.poll(() => page.evaluate("caches.match('/').then((r) => !!r)")).toBe(true);
  await page.reload();
  await expect(editor(page)).toContainText("前からの本文");

  await context.setOffline(true);
  await editor(page).getByText("前からの本文").click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("と出先の分");
  const title = uniqueTitle("出先で作成");
  await createFromPalette(page, title);
  const made = new URL(page.url()).pathname.slice(3);
  const gone = page.locator(".sidebar").getByRole("link", { name: removedTitle, exact: true });
  await gone.focus();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(gone).toHaveCount(0);
  // 手元への控えは、打鍵ごとではなく少しまとめて書かれる（idb.ts）。最後の操作の分が書かれるのを待つ
  const queued = `new Promise((ok) => { const r = indexedDB.open("light-notes-v3"); r.onsuccess = () => { const q = r.result.transaction("outbox").objectStore("outbox").getAll(); q.onsuccess = () => ok(q.result.filter((o) => o.trash).length); }; })`;
  await expect.poll(() => page.evaluate(queued)).toBe(1);

  await page.reload();
  await expect(page.locator(".title-input")).toHaveValue(title);
  await expect(gone).toHaveCount(0);
  await page.goto(`/p/${written}`);
  await expect(editor(page)).toContainText("前からの本文と出先の分");
  await expect(page.locator(".save-dot")).not.toHaveClass(/is-saved/);

  await context.setOffline(false);
  await waitSaved(page);
  expect((await savedPage(page.request, written))?.body).toBe("前からの本文と出先の分");
  expect((await savedPage(page.request, made))?.title).toBe(title);
  expect(await savedPage(page.request, removed)).toBeUndefined();
});

test("つながらない間はログアウトせず、書いた分を消さない", async ({ page, context }) => {
  const name = uniqueTitle("急ぐ人");
  await login(page, name);
  await createFromPalette(page, uniqueTitle("送り残し"));
  await waitSaved(page);
  await context.setOffline(true);
  await editor(page).click();
  await page.keyboard.insertText("まだ届いていない");
  await page.getByRole("button", { name: `${name}さんのメニュー` }).click();
  await page.getByRole("button", { name: "ログアウト" }).click();
  await expect(page.locator(".toast")).toContainText("まだサーバーに届いていない変更があります");
  await expect(editor(page)).toContainText("まだ届いていない");
  await context.setOffline(false);
  await waitSaved(page);
});
