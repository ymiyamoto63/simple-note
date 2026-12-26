import { devices, expect, test, type Page } from "@playwright/test";
import { editor, login, putPage, savedPage, uniqueTitle } from "./helpers.ts";

// 行のドラッグ・済んだ項目を隠す・同じ言葉をまとめて直す・検索欄の前の言葉・長いコード・スマホの検索と書式バー

const body = (page: Page, id: string) => expect.poll(async () => (await savedPage(page.request, id))?.body);
const line = (page: Page, text: string) => editor(page).locator(".cm-line", { hasText: text }).first();
const handle = (page: Page) => page.getByRole("button", { name: "ドラッグで動かす" });
async function open(page: Page, label: string, content: string) {
  const id = await putPage(page.request, uniqueTitle(label), content);
  await page.goto(`/p/${id}`);
  await expect(editor(page)).toBeVisible();
  return id;
}
/** 行のつまみを持って、to の行の上端（end なら下端）まで運ぶ */
async function carry(page: Page, from: string, to: string, end = false, dx = 0) {
  await line(page, from).hover();
  await expect(handle(page)).toBeVisible();
  const h = await handle(page).boundingBox();
  const t = await line(page, to).boundingBox();
  if (!h || !t) throw new Error("位置が取れない");
  await page.mouse.move(h.x + 8, h.y + 12);
  await page.mouse.down();
  await page.mouse.move(h.x + 20, h.y + 20);
  await page.mouse.move(dx ? t.x + dx : h.x + 8, end ? t.y + t.height + 2 : t.y + 1, { steps: 3 });
  await expect(page.locator(".cm-drag-line")).toBeVisible();
}

test.describe("PC", () => {
  test.beforeEach(async ({ page }) => login(page));

  test("行をつまんで離れた所へ動かし、Ctrl+Z で戻せる", async ({ page }) => {
    const id = await open(page, "行のドラッグ", "いち\n\nに\n\nさん\n\n- a\n  - b\n- c");
    await carry(page, "いち", "さん", true);
    await page.mouse.up();
    await body(page, id).toBe("に\n\nさん\n\nいち\n\n- a\n  - b\n- c");
    await expect(page.locator(".cm-drag-line")).toHaveCount(0);
    // 箇条書きは下の項目ごと
    await carry(page, "a", "c", true);
    await page.mouse.up();
    await body(page, id).toBe("に\n\nさん\n\nいち\n\n- c\n- a\n  - b");
    await line(page, "さん").click();
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await body(page, id).toBe("いち\n\nに\n\nさん\n\n- a\n  - b\n- c");
  });

  test("Esc でやめられ、見出しは中身ごと、表は丸ごと動く", async ({ page }) => {
    const id = await open(page, "節のドラッグ", "## 一\n\n中身\n\n## 二\n\n| a |\n| --- |\n| 1 |\n\n終わり");
    await carry(page, "一", "終わり", true);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator(".cm-drag-line")).toHaveCount(0);
    await carry(page, "一", "終わり", true);
    await page.mouse.up();
    await body(page, id).toBe("## 二\n\n| a |\n| --- |\n| 1 |\n\n終わり\n\n## 一\n\n中身");
    await page.locator(".cm-table td").first().hover();
    await expect(handle(page)).toBeVisible();
    const [h, t] = [await handle(page).boundingBox(), await line(page, "中身").boundingBox()];
    if (!h || !t) throw new Error("位置が取れない");
    await page.mouse.move(h.x + 8, h.y + 12);
    await page.mouse.down();
    await page.mouse.move(h.x + 8, t.y + t.height + 4, { steps: 4 });
    await page.mouse.up();
    await body(page, id).toBe("## 二\n\n終わり\n\n## 一\n\n中身\n\n| a |\n| --- |\n| 1 |");
  });

  test("右へ寄せると、入れ子の深さに置ける", async ({ page }) => {
    const id = await open(page, "深さ", "- 親\n  - 子\n- 次\n- 動かす物");
    await carry(page, "動かす物", "次", false, 60);
    await page.mouse.up();
    await body(page, id).toBe("- 親\n  - 子\n  - 動かす物\n- 次");
  });

  test("済んだ項目を隠し、開き直しても隠れたまま。本文は変わらない", async ({ page }) => {
    const content = "- [x] 済み1\n- [ ] 残り\n- [x] 親\n  - [ ] 子の残り\n- [x] 済み2\n\n終わり";
    const id = await open(page, "済みを隠す", content);
    await page.locator(".cm-progress").click();
    await page.getByRole("menuitem", { name: "済んだ項目を隠す" }).click();
    await expect(page.locator(".cm-done-bar")).toContainText("3/5 完了・済んだ2件を隠しています");
    await expect(line(page, "済み1")).toHaveCount(0);
    await expect(line(page, "子の残り")).toBeVisible();
    await page.waitForTimeout(400); // 端末の控えに書き終わるのを待つ
    await page.reload();
    await expect(page.locator(".cm-done-bar")).toBeVisible();
    await expect(line(page, "済み2")).toHaveCount(0);
    expect((await savedPage(page.request, id))?.body).toBe(content);
    await page.getByRole("button", { name: "見せる" }).click();
    await expect(line(page, "済み1")).toBeVisible();
    await expect(page.locator(".cm-progress")).toBeVisible();
  });

  test("チェックをまとめて外し、元に戻せる", async ({ page }) => {
    const id = await open(page, "まとめて外す", "- [x] a\n  - [x] b\n- [ ] c\n\n文\n\n- [x] 別\n- [x] 別2");
    await page.locator(".cm-progress").first().click();
    await page.getByRole("menuitem", { name: "チェックをすべて外す（2件）" }).click();
    await body(page, id).toBe("- [ ] a\n  - [ ] b\n- [ ] c\n\n文\n\n- [x] 別\n- [x] 別2");
    await page.getByRole("button", { name: "元に戻す" }).click();
    await body(page, id).toBe("- [x] a\n  - [x] b\n- [ ] c\n\n文\n\n- [x] 別\n- [x] 別2");
  });

  test("Ctrl+D で同じ言葉を続けて選び、まとめて打ち替える", async ({ page }) => {
    const id = await open(page, "同じ言葉", "りんごを買う\n\n青いりんごとりんご\n\nみかん");
    await line(page, "買う").click();
    await page.keyboard.press("Home");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Control+d");
    await page.keyboard.type("nashi");
    await body(page, id).toBe("nashiを買う\n\n青いnashiとnashi\n\nみかん");
  });

  test("Ctrl+D で選んだ所を、日本語の変換でもまとめて打ち替える", async ({ page }) => {
    const id = await open(page, "変換", "りんごを買う\n\n青いりんごとりんご\n\nみかん");
    await line(page, "買う").click();
    await page.keyboard.press("Home");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Control+d");
    const ime = await page.context().newCDPSession(page);
    for (const text of ["な", "なし", "梨"]) await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await ime.send("Input.insertText", { text: "梨" });
    await body(page, id).toBe("梨を買う\n\n青い梨と梨\n\nみかん");
    // 続けて変換しても、同じ所に入る
    await ime.send("Input.imeSetComposition", { text: "の", selectionStart: 1, selectionEnd: 1 });
    await ime.send("Input.insertText", { text: "の実" });
    await body(page, id).toBe("梨の実を買う\n\n青い梨の実と梨の実\n\nみかん");
  });

  test("検索欄は、前に探した言葉と開いた物を覚えている", async ({ page }) => {
    const word = `ぬぺ${[...String(Date.now())].map((d) => "あかさたなはまやら"[Number(d)]).join("")}`;
    await putPage(page.request, uniqueTitle("甲"), `ここに${word}`);
    const second = uniqueTitle("乙");
    await putPage(page.request, second, `そこに${word}`);
    await page.goto("/");
    await expect(page.getByText(second).first()).toBeVisible(); // 作ったページが届いてから探す
    await page.keyboard.press("Control+k");
    await page.keyboard.type(word);
    const hits = page.locator(".palette-item.kind-hit");
    await expect(hits).toHaveCount(2);
    await page.keyboard.press("ArrowDown");
    const chosen = await page.locator(".palette-item.is-selected .pi-title").innerText();
    await page.keyboard.press("Enter");
    await expect(page.locator(".palette")).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await expect(page.locator(".palette-input")).toHaveValue(word);
    await expect(page.locator(".palette-item.is-selected .pi-title")).toHaveText(chosen);
    // 打てば、新しい検索になる
    await page.keyboard.type("設定");
    await expect(page.locator(".palette-input")).toHaveValue("設定");
    await page.keyboard.press("Escape");
  });

  test("長いコードは続きを隠し、押すと出る。検索から開いた時も出る", async ({ page }) => {
    const code = Array.from({ length: 50 }, (_, i) => `row${i + 1}`).join("\n");
    await open(page, "長いコード", `前\n\n\`\`\`\n${code}\n\`\`\`\n\n後`);
    const more = page.getByRole("button", { name: "続きを表示（残り30行）" });
    await expect(more).toBeVisible();
    await expect(line(page, "row21")).toHaveCount(0);
    await more.click();
    await expect(line(page, "row21")).toBeVisible();
    await page.getByRole("button", { name: "短くする" }).click();
    await expect(line(page, "row21")).toHaveCount(0);
    await page.keyboard.press("Control+f");
    await page.keyboard.type("row44");
    await page.keyboard.press("Enter");
    await expect(line(page, "row44")).toBeVisible();
  });

  test("長い行を折り返さずに横へ送って見られ、押せばそこから書ける", async ({ page }) => {
    const id = await open(page, "折り返し", `前\n\n\`\`\`js\nconst a = "${"x".repeat(200)}";\nlet b;\n\`\`\`\n\n後`);
    await line(page, "const a").hover();
    await page.getByRole("button", { name: "長い行を折り返さず、横に送って見る" }).click();
    const pre = page.locator(".cm-code-wide pre");
    await expect(pre).toBeVisible();
    expect(await page.evaluate("(() => { const e = document.querySelector('.cm-code-wide pre'); return e.scrollWidth > e.clientWidth + 200; })()")).toBe(true);
    await expect(pre.locator(".tok-keyword").first()).toHaveText("const");
    await page.reload();
    await expect(pre).toBeVisible();
    await pre.click({ position: { x: 300, y: 48 } });
    await page.keyboard.type("let c;");
    await body(page, id).toContain("let b;let c;\n```");
    await line(page, "後").click();
    await page.locator(".cm-code-wide").hover();
    await page.getByRole("button", { name: "長い行を折り返す" }).click();
    await expect(pre).toHaveCount(0);
  });
});

test.describe("スマホ", () => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"] ?? {};
  test.use(phone);
  test.beforeEach(async ({ page }) => login(page));

  test("メニューからページ内を検索できる", async ({ page }) => {
    await open(page, "スマホの検索", "いぬ\n\nねこ\n\nいぬ");
    await page.locator(".page-meta button[title='メニュー']").tap();
    await page.getByRole("button", { name: "ページ内を検索" }).tap();
    await expect(page.locator(".find-input").first()).toBeFocused();
    await page.keyboard.type("いぬ");
    await expect(page.locator(".find-count")).toHaveText("2件");
  });

  test("書式バーで、番号・画像・元に戻すが使える", async ({ page }) => {
    const id = await open(page, "書式バー", "ひとつ\n\nふたつ");
    await line(page, "ふたつ").tap();
    const bar = page.getByRole("toolbar", { name: "書式" });
    await bar.getByRole("button", { name: "番号" }).tap();
    await body(page, id).toBe("ひとつ\n\n1. ふたつ");
    await bar.getByRole("button", { name: "元に戻す" }).tap();
    await body(page, id).toBe("ひとつ\n\nふたつ");
    await expect(editor(page)).toBeFocused();
    const file = page.waitForEvent("filechooser");
    await bar.getByRole("button", { name: "画像" }).tap();
    await file;
  });
});
