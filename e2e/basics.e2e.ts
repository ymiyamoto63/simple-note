import { expect, test, type Page } from "@playwright/test";
import { chooseAction, editor, login, putPage, savedPage, uniqueTitle } from "./helpers.ts";

// 書く・貼る・つなぐ・探すの基本の操作

const body = (page: Page, id: string) => expect.poll(async () => (await savedPage(page.request, id))?.body);
const line = (page: Page, text: string) => editor(page).locator(".cm-line", { hasText: text }).first();

/** ページを作って開き、text のある行の終わりにカーソルを置く */
async function openAt(page: Page, label: string, content: string, text: string) {
  const id = await putPage(page.request, uniqueTitle(label), content);
  await page.goto(`/p/${id}`);
  await line(page, text).click();
  await page.keyboard.press("End");
  return id;
}
/** カーソルのある行の文字を選ぶ */
async function selectLine(page: Page) {
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
}
const paste = (page: Page, text: string) =>
  page.evaluate(`(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", ${JSON.stringify(text)});
    document.querySelector(".editor-host .cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  })()`);

test.beforeEach(({ page }) => login(page));

test("番号リストは Tab で子になり、消すと番号が詰まる", async ({ page }) => {
  const id = await openAt(page, "番号", "前\n\n1. あ\n2. い\n3. う\n", "い");
  await page.keyboard.press("Tab");
  await body(page, id).toBe("前\n\n1. あ\n   1. い\n2. う\n");
  await page.keyboard.press("Shift+Tab");
  await body(page, id).toBe("前\n\n1. あ\n2. い\n3. う\n");
  await page.keyboard.press("Control+Shift+K");
  await body(page, id).toBe("前\n\n1. あ\n2. う\n");
  await page.keyboard.press("Control+z");
  await body(page, id).toBe("前\n\n1. あ\n2. い\n3. う\n");
});

test("項目が1つでも Enter 2回で抜け、Shift+Enter の続きは文字の位置にそろう", async ({ page }) => {
  const id = await openAt(page, "改行", "前\n\n- あいう\n", "あいう");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("続き");
  await body(page, id).toBe("前\n\n- あいう\n  続き\n");
  const left = (text: string) =>
    page.evaluate(`(() => {
      const w = document.createTreeWalker(document.querySelector(".editor-host .cm-content"), NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const at = n.textContent.indexOf(${JSON.stringify(text)});
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + 1);
        return Math.round(r.getBoundingClientRect().left);
      }
    })()`);
  expect(await left("続き")).toBe(await left("あいう"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("外");
  await body(page, id).toBe("前\n\n- あいう\n  続き\n外\n");
});

test("箇条書きの中に貼ると、同じ深さの項目になる", async ({ page }) => {
  const id = await openAt(page, "貼る", "- 親\n  - 子\n", "子");
  await page.keyboard.press("Enter");
  await paste(page, "- x\n  - y\n- z");
  await body(page, id).toBe("- 親\n  - 子\n  - x\n    - y\n  - z\n");
  await page.keyboard.press("Enter");
  await paste(page, "一行目\n二行目");
  await body(page, id).toBe("- 親\n  - 子\n  - x\n    - y\n  - z\n  - 一行目\n  - 二行目\n");
  await page.keyboard.press("Control+z");
  await body(page, id).toBe("- 親\n  - 子\n  - x\n    - y\n  - z\n  - 一行目\n二行目\n");
});

test("選んだ文字は、記号を打っても消えずに囲まれる", async ({ page }) => {
  const id = await openAt(page, "囲む", "資料\n", "資料");
  await selectLine(page);
  await page.keyboard.type("`");
  await body(page, id).toBe("`資料`\n");
  await page.keyboard.press("Control+e");
  await body(page, id).toBe("資料\n");
  await page.keyboard.type("**");
  await body(page, id).toBe("**資料**\n");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+Shift+X");
  await body(page, id).toBe("~~資料~~\n");
});

test("選んだ文字を、ページへのリンクにする", async ({ page }) => {
  const title = uniqueTitle("行き先");
  const to = await putPage(page.request, title, "x\n");
  const id = await openAt(page, "リンク", "この資料\n", "この資料");
  await selectLine(page);
  await page.keyboard.press("Control+Alt+Digit9");
  await page.keyboard.type(title);
  await expect(page.locator(".cm-tooltip-autocomplete li")).toHaveText([new RegExp(title)]); // 絞り込みが済むまで待つ
  await page.waitForTimeout(100); // 候補は、出た直後の Enter では選ばれない
  await page.keyboard.press("Enter");
  await body(page, id).toBe(`[この資料](/p/${to})\n`);
});

test("マウスで選ぶと書式のバーが出て、続けて押せる", async ({ page }) => {
  const id = await openAt(page, "バー", "重要な話\n", "重要な話");
  const bar = page.locator(".cm-selection-bar");
  await line(page, "重要な話").click({ clickCount: 3 });
  await bar.getByRole("button", { name: "太字" }).click();
  await bar.getByRole("button", { name: "強調" }).click();
  await body(page, id).toContain("==**重要な話**==");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
});

test("Ctrl+Enter でチェックを付け外しする", async ({ page }) => {
  const id = await openAt(page, "チェック", "- [ ] やる\n- [ ] 次\n", "やる");
  await page.keyboard.press("Control+Enter");
  await body(page, id).toBe("- [x] やる\n- [ ] 次\n");
  await page.keyboard.press("Control+Enter");
  await body(page, id).toBe("- [ ] やる\n- [ ] 次\n");
});

test("見出しの名前を変えると、そこへのリンクも変わる", async ({ page }) => {
  const from = await putPage(page.request, uniqueTitle("元"), "");
  const id = await openAt(page, "見出し", "## 手順A\n\n本文\n", "手順A");
  const etag = (await savedPage(page.request, from))?.etag;
  await page.request.put(`/api/pages/${from}`, { data: { title: "元", folder: null, baseEtag: etag, body: `[手順A](/p/${id}#${encodeURIComponent("手順A")})\n` } });
  await expect(page.locator(".backlinks")).toContainText("元");
  await page.keyboard.type("改");
  await body(page, from).toBe(`[手順A改](/p/${id}#${encodeURIComponent("手順A改")})\n`);
});

test("消したページへのリンクは、見た目で分かる", async ({ page }) => {
  const to = await putPage(page.request, uniqueTitle("消す"), "x\n");
  const id = await putPage(page.request, uniqueTitle("残る"), `見て [資料](/p/${to}) ね\n`);
  await page.goto(`/p/${id}`);
  const link = page.locator(".cm-link", { hasText: "資料" });
  await expect(link).not.toHaveClass(/is-gone/);
  await page.request.delete(`/api/pages/${to}`);
  await expect(link).toHaveClass(/is-gone/);
});

test("見出しの節を新しいページに切り出し、元に戻せる", async ({ page }) => {
  const before = "前\n\n## 手順\n\n1. あ\n\n## 次\n";
  const id = await openAt(page, "切り出し", before, "あ");
  await chooseAction(page, "選んだ所を新しいページにする");
  const link = page.locator(".cm-link", { hasText: "手順" });
  await expect(link).toBeVisible();
  const to = (await link.getAttribute("data-href"))?.slice(3) ?? "";
  await body(page, id).toBe(`前\n\n[手順](/p/${to})\n\n## 次\n`);
  await body(page, to).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d\n\n1\. あ\n$/);
  await page.locator(".toast").getByRole("button", { name: "元に戻す" }).click();
  await body(page, id).toBe(before);
  await expect.poll(async () => savedPage(page.request, to).then((p) => p?.title)).toBeUndefined();
});

test("強調・注意書き・脚注を、記号を隠して見せる", async ({ page }) => {
  const id = await putPage(page.request, uniqueTitle("表示"), "==大事==な話[^1]。x==1 && y==2\n\n> [!WARNING]\n> 消えます\n\n[^1]: 出典 その1\n[^2]: 二つめ\n");
  await page.goto(`/p/${id}`);
  const text = editor(page);
  await expect(text.locator(".cm-highlight")).toHaveText(["大事"]);
  await expect(text.locator(".cm-callout-label")).toHaveText("注意");
  await expect(text.locator(".cm-callout.is-warning")).toHaveCount(2);
  await expect(text.locator(".cm-footnote-line")).toHaveCount(2);
  await expect(text.locator(".cm-footnote").first()).toHaveAttribute("title", "出典 その1");
  await expect(text).toContainText("大事な話1。x==1 && y==2");
});

test("検索で、語句・除外・ページの中の別の場所を選べる", async ({ page }) => {
  const key = uniqueTitle("k").replace("-", "");
  const long = `${key} の一\n\n${"間\n\n".repeat(60)}${key} の二\n\n${key} の三 予算\n`;
  await putPage(page.request, uniqueTitle("本文"), long);
  await putPage(page.request, uniqueTitle("別"), `${key} だけ\n`);
  await page.reload();
  await expect(page.locator(".home")).toBeVisible(); // 起動が済むまで、キーは効かない
  await page.keyboard.press("Control+k");
  const input = page.locator(".palette-input");
  const hits = page.locator(".palette-item.kind-hit");
  await input.fill(key);
  await expect(hits).toHaveCount(2);
  await input.fill(`${key} -予算`);
  await expect(hits).toHaveCount(1);
  await expect(hits).toContainText("だけ");
  await input.fill(`"${key} の二"`);
  await expect(hits).toHaveCount(1);
  await input.fill(`${key} 予算`);
  await expect(hits).toHaveCount(1);
  await expect(hits).toContainText("本文に3か所");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".palette-item.kind-place")).toHaveCount(3);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(line(page, `${key} の二`)).toBeInViewport();
});
