import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

const SITE = "https://img.example.com";
const savedBody = (page: Page) => page.evaluate<string>(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id))?.body ?? "")`);

/** その場で描いた絵（data: の URL） */
const picture = (page: Page) =>
  page.evaluate<string>(`(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 160; const x = c.getContext("2d"); x.fillStyle = "#f2b84b"; x.fillRect(0, 0, 320, 160); x.fillStyle = "#333"; x.fillRect(40, 40, 90, 80); return c.toDataURL("image/png"); })()`);

async function paste(page: Page, html: string, text: string) {
  await editor(page).click();
  await page.evaluate(`navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([${JSON.stringify(html)}], { type: "text/html" }), "text/plain": new Blob([${JSON.stringify(text)}], { type: "text/plain" }) })])`);
  await page.keyboard.press("Control+v");
}
const widths = (page: Page) => editor(page).locator("img[src]").evaluateAll((all) => all.map((img) => (img as unknown as { naturalWidth: number }).naturalWidth));

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await createFromPalette(page, uniqueTitle("画像の貼り付け"));
});

test("Web の文章を貼ると、リンクの付いた画像も表の中の画像も出る", async ({ page }) => {
  const png = Buffer.from((await picture(page)).split(",")[1] ?? "", "base64");
  const referers: (string | undefined)[] = [];
  await page.route(`${SITE}/**`, (route) => {
    referers.push(route.request().headers().referer);
    return route.fulfill({ contentType: "image/png", body: png });
  });
  const html = `<h2>はじめに</h2><p>どうも。</p>
    <figure><a href="${SITE}/a.png"><img alt="画像" src="${SITE}/a.png?width=1200"></a></figure>
    <p><a href="https://example.com/item"><img alt="品" src="${SITE}/b.png"></a></p>
    <table><tr><th>名前</th><th>絵</th></tr><tr><td>甲</td><td><img alt="甲の絵" src="${SITE}/c.png"></td></tr></table><p>おわり</p>`;
  await paste(page, html, "はじめに どうも。");
  await expect.poll(() => widths(page)).toEqual([320, 320, 320]);
  await expect(editor(page)).not.toContainText("](");
  expect(referers.every((r) => r === undefined)).toBe(true);
});

test("文章に埋め込まれた画像は、サーバーに保存される", async ({ page }) => {
  await paste(page, `<p><b>手順</b></p><p><img alt="図1" src="${await picture(page)}"></p><p>おわり</p>`, "手順 おわり");
  await expect.poll(() => savedBody(page)).toMatch(/\*\*手順\*\*\n\n!\[図1\]\(\/f\/[0-9a-f]{32}\.\w+\)\n\nおわり/);
  await waitSaved(page);
  await expect.poll(() => widths(page)).toEqual([320]);
});
