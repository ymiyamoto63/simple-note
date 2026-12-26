import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createFromPalette, editor, login, uniqueTitle, waitSaved } from "./helpers.ts";

const TABLE = `基準日：2026-12-25

| No | 作業 | 担当 | 開始 | 終了 | 計画工数(人日) | 実績工数(人日) | 進捗 |
| --- | --- | --- | --- | --- | ---: | ---: | ---: |
| 1 | 設計 |  |  |  |  |  |  |
| 1.1 | 要件定義 | 佐藤 | 2026-12-07 | 2026-12-11 | 10 | 11 | 100% |
| 1.2 | 基本設計 | 鈴木 | 2026-12-14 | 2026-12-25 | 20 | 18 | 80% |
| 2 | 開発 |  |  |  |  |  |  |
| 2.1 | 実装 | 田中 | 2026-12-21 | 2027-01-15 | 30 | 7 | 20% |`;
// 単価は架空の値
const RATES = `| ランク | 単価 |
| --- | ---: |
| 標準単価 | 1,000,000 |
| A | 1,200,000 |

| 名前 | ランク |
| --- | --- |
| 佐藤 | A |`;

const saved = (page: Page) => page.evaluate(`fetch("/api/pages").then((r) => r.json()).then((d) => d.pages.find((p) => location.pathname.endsWith(p.id)).body)`) as Promise<string>;
async function write(page: Page, title: string, text: string) {
  await createFromPalette(page, title);
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.evaluate(`(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", ${JSON.stringify(`${text}\n\n後の文`)});
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await waitSaved(page);
}

test("工数管理表に EVM の指標が出て、金額に切り替え、推移を記録できる", async ({ page }) => {
  await login(page);
  await write(page, `${uniqueTitle("e2e")} 単価表`, RATES);
  await write(page, uniqueTitle("工数"), TABLE);
  const band = page.locator(".cm-evm");
  const tile = (key: string) => band.locator(".cm-evm-tile", { has: page.getByText(key, { exact: true }) }).locator("b");
  await expect(tile("SPI")).toHaveText("▼ 0.80");
  await expect(tile("CPI")).toHaveText("▼ 0.89");
  await expect(tile("EAC")).toHaveText("67.5");
  await expect(page.locator(".cm-table tr.is-group").first()).toContainText("87%");

  // 用語の説明を開くと、この表の値と並ぶ
  await band.getByRole("button", { name: "用語の説明" }).click();
  const terms = page.getByRole("region", { name: "用語の説明" });
  await expect(terms.locator("dt")).toHaveCount(12);
  await expect(terms.locator("dl > div", { hasText: "Schedule Performance Index" })).toContainText("この表 ▼ 0.80");
  await band.getByRole("button", { name: "用語の説明" }).click();
  await expect(terms).toHaveCount(0);

  // 絞り込むと、その行だけの指標になる
  await page.locator(".cm-table").hover();
  await page.getByRole("button", { name: "絞り込み" }).click();
  await page.keyboard.type("担当:佐藤");
  await expect(band).toContainText("絞り込み中");
  await expect(tile("SPI")).toHaveText("1.00");
  await page.keyboard.press("Escape");

  await band.getByRole("button", { name: "金額" }).click();
  await expect(tile("EAC")).not.toHaveText("67.5");
  await expect(band.locator(".cm-evm-notes")).toContainText("標準単価で計算しています：基本設計、実装");

  // CSV には、計算した列も入る
  await page.locator(".cm-table").first().hover();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "CSV" }).click()]);
  const csv = readFileSync(await file.path(), "utf8").split("\r\n");
  expect(csv[0]).toContain("進捗,SPI,CPI,BAC(円)");
  expect(csv[2]).toBe("1.1,要件定義,佐藤,2026-12-07,2026-12-11,10,11,100%,1,0.91,600000,660000,600000,600000,0,-60000");

  // 実績工数は直接入れられない。Tab でも飛ばす
  const cell = (r: number, c: number) => page.locator(`.is-evm .cm-table [data-r="${r}"][data-c="${c}"]`);
  await cell(5, 6).click();
  await expect(page.locator(".toast")).toContainText("自分の実績を入れる");
  await expect(page.locator(".cm-cell-input")).toHaveCount(0);
  await cell(5, 5).click();
  await page.keyboard.press("Tab");
  await expect(cell(5, 7).locator("textarea")).toBeFocused();
  await page.keyboard.press("Escape");

  // 書きかけのセルも反映してから記録し、同じ基準日なら1行のまま
  await cell(5, 5).click();
  await page.keyboard.type("40");
  await band.getByRole("button", { name: "この時点を記録" }).click();
  await expect(page.locator(".toast")).toContainText("の値を記録しました");
  await waitSaved(page);
  await expect.poll(() => saved(page)).toMatch(/\*\*推移の記録\*\*\n\n\| 基準日 .*\n.*\n\| 2026-12-25 \| 70 \| 43.33 \| 34 \| 36 \| 3,600,000 /);
  await band.getByRole("button", { name: "この時点を記録" }).click();
  await waitSaved(page);
  expect((await saved(page)).match(/^\| 2026-12-25/gm)).toHaveLength(1);
  // 1回の記録でも、予測の線が出る
  const ahead = page.locator(".cm-trend-line.is-ahead");
  await expect(ahead).toHaveCount(2);

  // 基準日の行を変えると計算し直し、次の記録でグラフになる
  await page.locator(".cm-line", { hasText: "基準日：" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("18");
  const day = band.getByLabel("基準日");
  await expect(day).toHaveValue("2026-12-18");
  await band.getByRole("button", { name: "この時点を記録" }).click();
  await expect(page.locator(".cm-trend-line:not(.is-ahead)")).toHaveCount(4); // 記録の3本と、計画の先

  // 人日の表は、推移の記録ごと人時に直せて、戻せる
  await band.getByRole("button", { name: "工数", exact: true }).click();
  await band.getByRole("button", { name: "人時に直す" }).click();
  await expect(cell(2, 5)).toHaveText("70");
  await expect(page.locator(".is-evm th").nth(5)).toContainText("計画工数(人時)");
  await expect(band).toContainText("単位：人時");
  await expect(page.locator(".cm-trend-line:not(.is-ahead)")).toHaveCount(4); // 記録の3本と、計画の先
  await waitSaved(page);
  expect(await saved(page)).toMatch(/BAC\(人時\)[^]*\| 2026-12-25 \| 490 \|/);
  await page.locator(".toast").getByRole("button", { name: "元に戻す" }).click();
  await expect(cell(2, 5)).toHaveText("10");

  // 手で書いてある実績工数は、まとめて消せて、戻せる
  await expect(band.locator(".cm-evm-notes")).toContainText("手で書いてある実績工数で計算しています：要件定義、基本設計、実装");
  await band.getByRole("button", { name: "手で書いた値を消す" }).click();
  await expect(cell(2, 6)).toHaveText("—");
  await waitSaved(page);
  expect(await saved(page)).not.toMatch(/\| 10 \| 11 /);
  await page.locator(".toast").getByRole("button", { name: "元に戻す" }).click();
  await expect(cell(2, 6)).toHaveText("11");
});

test("基準日はいつもは今日で、入力欄で好きな日付にできる。本文は変わらない", async ({ page }) => {
  await login(page);
  await write(page, uniqueTitle("工数の基準日"), TABLE.slice(TABLE.indexOf("|")));
  await waitSaved(page);
  const before = await saved(page);
  const band = page.locator(".cm-evm");
  const day = band.getByLabel("基準日");
  const spi = band.locator(".cm-evm-tile b").first();
  const today = await page.evaluate(`(() => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); })()`);
  await expect(day).toHaveValue(String(today));
  await expect(band.locator(".cm-evm-head")).toContainText("今日");
  await expect(band.getByRole("button", { name: "今日に戻す" })).toHaveCount(0);

  await day.fill("2026-12-18");
  await expect(spi).toHaveText("1.60"); // PV は、要件定義 10 と、基本設計 20 の10営業日のうち5日分
  await expect(band.locator(".cm-evm-notes")).toContainText("2026/12/18 までの分");
  // 打っている途中で入力欄が外れない
  await day.click();
  await day.press("ArrowUp");
  await expect(day).toBeFocused();
  await expect(day).not.toHaveValue("2026-12-18");

  // セルを直している途中でも押せて、書きかけは残る
  await page.locator('.cm-table [data-r="2"][data-c="5"]').click();
  await page.keyboard.type("12");
  await day.click();
  await expect(day).toBeFocused();
  await expect(page.locator('.cm-table [data-r="2"][data-c="5"]')).toHaveText("12");
  await page.getByRole("button", { name: "今日に戻す" }).click();
  await expect(day).toHaveValue(String(today));
  await waitSaved(page);
  expect(await saved(page)).toBe(before.replace("| 10 | 11 |", "| 12 | 11 |"));
});

test("工数管理表のあるページだけ、横に広く使う。文章の幅と、狭い画面は変わらない", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await login(page);
  const width = (selector: string) => page.locator(selector).first().evaluate((e) => e.getBoundingClientRect().width);
  const title = uniqueTitle("普通のページ");
  await write(page, title, "# 一\n\n# 二\n\n文章");
  expect(await width(".main")).toBe(780);
  await write(page, uniqueTitle("広いページ"), `# 一\n\n# 二\n\n${"長い文章。".repeat(60)}\n\n${TABLE}`);
  await expect(page.locator(".cm-evm")).toBeVisible();
  expect(await width(".main")).toBeGreaterThan(1200);
  expect(await page.locator(".cm-table-grid").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); // 横に送らずに全部見える
  expect(await width(".cm-line")).toBeLessThanOrEqual(780);
  await expect(page.locator(".toc")).toBeHidden();
  await page.locator(".toc-toggle").click();
  await expect(page.locator(".toc")).toBeVisible();
  await page.keyboard.press("Escape");
  for (const w of [1440, 1280, 390]) {
    await page.setViewportSize({ width: w, height: 900 });
    expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
  }
});

test("/工数 でひな形が入り、最初の作業の名前から直せる", async ({ page }) => {
  await login(page);
  await createFromPalette(page, uniqueTitle("工数のひな形"));
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n/工数");
  await page.locator(".cm-tooltip-autocomplete li", { hasText: "工数管理表" }).click();
  await expect(page.locator(".cm-cell-input")).toHaveValue("要件定義");
  await expect(page.locator(".cm-evm")).toBeVisible();

  // 実績の日付を入れると、予定表に計画と並んで出る
  await page.locator('.cm-table [data-r="2"][data-c="5"]').click();
  await page.keyboard.type("2026-12-07");
  await page.keyboard.press("Tab");
  await page.keyboard.type("2026-12-11");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-evm-notes")).toContainText("進捗が 100% ではありません（進捗のとおりに計算）：要件定義");
  await page.locator(".cm-table-wrap").hover();
  await page.getByRole("button", { name: "予定表", exact: true }).click();
  await expect(page.locator(".cm-sch-row", { hasText: "要件定義" }).locator(".cm-sch-actual")).toHaveCount(1);
  await expect(page.locator(".cm-sch-actual")).toHaveCount(1);
});

test("各人が週ごとに入れた時間の合計が、工数管理表の実績になる", async ({ page }) => {
  await login(page);
  const title = uniqueTitle("工数の実績");
  await write(page, title, TABLE);
  const actual = page.locator('.cm-table [data-r="2"][data-c="6"]');
  await expect(actual).toHaveText("11");
  await page.getByRole("button", { name: "自分の実績を入れる" }).click();
  await expect(page.getByRole("heading", { name: "実績の入力" })).toBeVisible();

  // 担当でない作業も入れられる。基準日より前の週に入れる
  const book = page.locator("section", { has: page.getByRole("link", { name: title }) });
  await book.getByRole("button", { name: /ほかの作業も出す/ }).click();
  for (let i = 0; i < 300 && !(await page.locator(".week-nav b").textContent())?.startsWith("12/14"); i++) await page.getByRole("button", { name: "前の週" }).click();
  const cell = book.getByLabel("要件定義 の時間");
  await cell.fill("たくさん");
  await cell.press("Enter");
  await expect(book.getByRole("alert")).toBeVisible();
  await cell.fill("14");
  await cell.press("Enter");
  await expect(book.getByLabel("基本設計 の時間")).toBeFocused();
  await page.keyboard.type("7");
  // 打ったまま週を変えても残る
  await page.getByRole("button", { name: "前の週" }).click();
  await expect(cell).toHaveValue("");
  await cell.fill("3.5");
  await page.getByRole("button", { name: "次の週" }).click();
  await expect(cell).toHaveValue("14");
  await expect(page.locator(".timesheet-sum")).toContainText("21時間");

  await book.getByRole("link", { name: title }).click();
  await expect(actual).toHaveText("2.5");
  await expect(actual).toHaveAttribute("title", /17\.5時間/);
  await expect(page.locator(".cm-evm-notes")).toContainText("各人の実績表の合計を使っています");
  expect(await saved(page)).toContain("| 10 | 11 | 100% |"); // 本文は変わらない

  // 作業の名前を変えると行き先が無くなったと知らせ、付け直せる
  await page.locator('.cm-table [data-r="2"][data-c="1"]').click();
  await page.locator(".cm-cell-input").fill("要求定義");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-evm-notes")).toContainText("要件定義 17.5時間");
  await page.getByRole("button", { name: "自分の実績を入れる" }).click();
  await page.locator(".timesheet-lost").getByRole("button", { name: "付け直す" }).click();
  await expect(page.locator(".timesheet-lost")).toHaveCount(0);
  await expect(book.getByLabel("要求定義 の時間")).toBeVisible();
});

test("まとめの行は帯になり、担当を引き継ぎ、折りたたみと作業の追加ができる", async ({ page }) => {
  await login(page);
  const me = "テスト";
  const title = uniqueTitle("工数のまとめ");
  await write(page, title, `| No | 作業 | 担当 | 開始 | 終了 | 計画工数 | 実績工数 | 進捗 |
| --- | --- | --- | --- | --- | ---: | ---: | ---: |
| 1 | 設計 | ${me} | 2026-11-01 | | | | |
| 1.1 | 要件定義 | | 2026-12-25 | 2026-12-31 | 5 | | 0% |
| 1.2 | 基本設計 | | 2027-01-01 | 2027-01-10 | 8 | | 0% |
| 2 | 開発 | | | | | | |
| 2.1 | 実装 | | 2027-01-11 | 2027-02-01 | 15 | | 0% |`);
  const cell = (r: number, c: number) => page.locator(`.cm-table [data-r="${r}"][data-c="${c}"]`);
  await expect(cell(1, 3)).toHaveText("2026-12-25");
  await expect(cell(1, 4)).toHaveText("2027-01-10");
  await expect(cell(2, 2)).toHaveText(me);
  await expect(cell(5, 2)).toHaveText("");
  await expect(page.locator(".cm-evm-notes")).toContainText("使っていません（下の作業から出しています。消してかまいません）：設計");

  // 書いてある日付は消せて、空の所は押しても入れられない。Enter と Tab は飛ばす
  await cell(1, 3).click();
  await expect(page.locator(".cm-cell-input")).toHaveValue("2026-11-01");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(cell(2, 3).locator("textarea")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-evm-notes")).toHaveCount(0);
  await cell(1, 3).click();
  await expect(page.locator(".toast")).toContainText("下の作業から自動で出ます");
  await expect(page.locator(".cm-cell-input")).toHaveCount(0);
  await cell(3, 3).click();
  await page.keyboard.press("Enter");
  await expect(cell(5, 3).locator("textarea")).toBeFocused();
  await page.keyboard.press("Escape");

  // 折りたたんでも合計は変わらない
  const bac = page.locator(".cm-table tfoot td").nth(5);
  await page.getByRole("button", { name: "設計：下の作業を隠す" }).click();
  await expect(cell(2, 1)).toHaveCount(0);
  await expect(cell(5, 1)).toBeVisible();
  await expect(bac).toHaveText("28");
  await page.getByRole("button", { name: "設計：下の作業を出す" }).click();

  // 次の番号の行が、まとめの行の最後に入る
  await page.getByRole("button", { name: "設計に作業を足す" }).click();
  await page.keyboard.type("レビュー");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await waitSaved(page);
  expect(await saved(page)).toMatch(/基本設計.*\n\| 1\.3 \| レビュー \|.*\n\| 2 \| 開発/);

  await page.getByRole("button", { name: "自分の実績を入れる" }).click();
  const book = page.locator("section", { has: page.getByRole("link", { name: title }) });
  await expect(book.getByLabel("要件定義 の時間")).toBeVisible();
  await expect(book.getByLabel("実装 の時間")).toHaveCount(0);
});

test("検索欄から、使い方の EVM の用語を開ける", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: /ページを開く・作る/ }).click();
  await page.locator(".palette-input").fill("EVM の用語");
  await page.getByRole("dialog").getByText("EVM の用語の説明").click();
  await expect(page.getByRole("button", { name: "EVM の用語" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".help li", { hasText: "EAC（完成時の見込み）" })).toBeVisible();
});

test("実績表に、時間 × 単価の金額と合計が出る", async ({ page }) => {
  await login(page);
  // ほかのテストの単価表に左右されないよう、ここだけの名前とランクを使う
  const who = uniqueTitle("実績").replace(/\s/g, "");
  await write(page, `${uniqueTitle("実績")} 単価表`, `| ランク | 単価(円/人時) |\n| --- | ---: |\n| ${who}級 | 8,000 |\n\n| 名前 | ランク |\n| --- | --- |\n| ${who} | ${who}級 |`);
  await write(page, `実績表：${who}`, `| 週 | 工数管理表 | No | 作業 | 時間 |
| --- | --- | --- | --- | ---: |
| 2026-12-21 | [工数](/p/x1) | 1.1 | 要件定義 | 3.5 |
| 2026-12-14 | [工数](/p/x1) | 1.2 | 基本設計 | 12 |
| いつか | [工数](/p/x1) | 1.2 | 基本設計 | 1 |`);
  await expect(page.locator(".cm-table th").last()).toHaveText("金額(円)");
  await expect(page.locator(".cm-table tbody td.is-calc")).toHaveText(["28,000", "96,000", "—"]);
  await expect(page.locator(".cm-table tfoot td.is-calc")).toHaveText("合計 124,000");
  await expect(page.locator(".cm-pay-note")).toContainText("1時間 8,000円");

  await page.locator(".cm-table-wrap").hover();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV" }).click();
  expect(readFileSync(await (await download).path(), "utf8")).toContain("要件定義,3.5,28000");
  expect(await saved(page)).not.toContain("28,000"); // 本文は変わらない

  // 時間を直すと、その場で計算し直す
  await page.locator('.cm-table [data-r="1"][data-c="4"]').click();
  await page.locator(".cm-cell-input").fill("5");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-table tbody td.is-calc").first()).toHaveText("40,000");
});

test("Copilot の評価を貼り戻すと、表の下に残り、指標に青・黄・赤が付く", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript("window.open = () => null");
  await login(page);
  await write(page, uniqueTitle("評価"), TABLE.replaceAll("人日", "人時"));
  await page.getByRole("button", { name: "Copilotで評価" }).click();
  await page.getByRole("button", { name: "コピーして Copilot を開く" }).click();
  await expect(page.getByRole("status").filter({ hasText: "コピーしました" })).toBeVisible();
  const prompt = await page.evaluate<string>("navigator.clipboard.readText()");
  expect(prompt).toContain("| 基本設計 |");
  expect(prompt).not.toContain("佐藤");

  const paste = async (text: string) => {
    await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
    await page.getByRole("textbox", { name: "Copilot の答え" }).focus();
    await page.keyboard.press("Control+v");
  };
  await paste("| 指標 | 評価 | 理由 |\n| --- | --- | --- |\n| 総合 | 黄 | 基本設計の遅れを取り戻す。次に担当を足す |\n| SPI | 赤 | 実装が遅れている |\n| CPI | 黄 | 要件定義が超過 |");
  await expect(page.getByText("答えに評価の無い指標があります")).toContainText("TCPI");
  await page.getByRole("button", { name: "ページに足す" }).click();
  await expect(page.locator(".cm-evm-tile .judge-level")).toHaveText(["赤", "黄"]);
  await expect(page.locator(".cm-evm-tile .judge-level.is-old")).toHaveCount(0);
  await expect(page.locator(".cm-evm-judged")).toContainText("基本設計の遅れを取り戻す");
  await waitSaved(page);
  expect(await saved(page)).toMatch(/\*\*Copilot の評価\*\*\n\n\| 指標 \| 評価（2026-12-25） \| 値\(人時\) \| 理由 \|/);

  // 進捗を直すと、評価は今の値と合わないと分かる
  await page.locator(".cm-table").first().locator('[data-r="5"][data-c="7"]').click();
  await page.locator(".cm-cell-input").fill("60%");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-evm-tile .judge-level.is-old")).toHaveCount(2);
  await expect(page.locator(".cm-evm-judged")).toContainText("その後に数字が変わった");

  // 評価し直すと入れ替わる
  await page.getByRole("button", { name: "Copilotで評価" }).click();
  await paste("- **SPI**：青。追い付いた");
  await expect(page.getByRole("checkbox", { name: /前の評価/ })).toBeChecked();
  await page.getByRole("button", { name: "ページに足す" }).click();
  await expect(page.locator(".cm-evm-tile .judge-level")).toHaveText(["青"]);
  await waitSaved(page);
  expect((await saved(page)).match(/評価（/g)).toHaveLength(1);
});

test("推移のグラフに、完了の見込みまでの予測が点線で出て、隠せる", async ({ page }) => {
  await login(page);
  await write(page, uniqueTitle("予測"), `| No | 作業 | 担当 | 開始 | 終了 | 計画工数(人時) | 実績工数(人時) | 進捗 |
| --- | --- | --- | --- | --- | ---: | ---: | ---: |
| 1 | 設計 | 佐藤 | 2026-11-02 | 2026-11-27 | 200 | 230 | 100% |
| 2 | 実装 | 鈴木 | 2026-11-24 | 2027-01-29 | 400 | 130 | 30% |
| 3 | 試験 | 田中 | 2027-01-18 | 2027-02-26 | 200 |  | 0% |

**推移の記録**

| 基準日 | BAC(人時) | PV(人時) | EV(人時) | AC(人時) |
| --- | ---: | ---: | ---: | ---: |
| 2026-11-13 | 800 | 100 | 80 | 90 |
| 2026-11-27 | 800 | 227 | 160 | 180 |
| 2026-12-11 | 800 | 318 | 250 | 280 |
| 2026-12-25 | 800 | 409 | 320 | 360 |`);
  const trend = page.locator(".cm-trend");
  const ahead = trend.locator(".cm-trend-line.is-ahead");
  await expect(ahead).toHaveCount(2);
  await expect(trend.locator(".cm-trend-note")).toContainText(/完了は 2027\/\d+\/\d+（計画の 2027\/2\/26 より\d+日遅れ）、AC は 900人時（計画は 800人時）/);
  const before = await saved(page);

  // 上の表の計画を短くすると、予測も変わる
  await page.locator('.is-evm .cm-table [data-r="3"][data-c="4"]').click();
  await page.locator(".cm-cell-input").fill("2027-02-12");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(trend.locator(".cm-trend-note")).toContainText("計画の 2027/2/12");
  await waitSaved(page);
  expect(await saved(page)).toBe(before.replace("2027-02-26", "2027-02-12")); // 予測は本文に書かない

  await page.getByRole("button", { name: "予測", exact: true }).click();
  await expect(ahead).toHaveCount(0);
  await expect(trend.locator(".cm-trend-line")).toHaveCount(3);
});

test("過ぎた基準日では、その日に入っていた進捗で計算する", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript("window.open = () => null");
  await login(page);
  const now = TABLE.slice(TABLE.indexOf("|")).replaceAll("人日", "人時");
  await write(page, uniqueTitle("過去の進捗"), now);
  // 履歴に残る時刻は変えられないので、サーバーの答えを差し替える
  let answer: { status: number; body: string } = { status: 200, body: JSON.stringify({ body: now.replace("80%", "30%").replace("| 2.1 | 実装 |", "| 2.1 | 別の名前 |") }) };
  const asked: string[] = [];
  await page.route("**/api/pages/*/at/*", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: answer.status, contentType: "application/json", body: answer.body });
  });
  const before = await saved(page);
  const band = page.locator(".cm-evm");
  const spi = band.locator(".cm-evm-tile b").first();
  await band.getByLabel("基準日").fill("2026-12-18");
  await expect(spi).toHaveText("1.10"); // EV は 10 + 20×30% + 30×20%、PV は 10 + 20×5/10
  const progress = page.locator('.is-evm .cm-table [data-r="3"][data-c="7"]');
  await expect(progress).toHaveText("30%今は 80%");
  await expect(band.locator(".cm-evm-notes")).toContainText("その日の値です（ページの履歴から）");
  await expect(band.locator(".cm-evm-notes")).toContainText("同じ名前の作業が無いので、今の進捗で計算しています：実装");
  expect(asked.at(-1)).toContain(String(await page.evaluate("+new Date(2026, 11, 19) - 1")));

  // Copilot にも同じ値を渡す
  await band.getByRole("button", { name: "Copilotで評価" }).click();
  await page.getByRole("button", { name: "コピーして Copilot を開く" }).click();
  await expect(page.getByRole("status").filter({ hasText: "コピーしました" })).toBeVisible();
  expect(await page.evaluate<string>("navigator.clipboard.readText()")).toMatch(/\| SPI \| 1\.10 \|/);

  // 押すと、直すのは今の値
  await progress.click();
  await expect(page.locator(".cm-cell-input")).toHaveValue("80%");
  await page.keyboard.press("Escape");
  expect(await saved(page)).toBe(before);

  // 取り出せない日は今の値で出し、記録はしない
  answer = { status: 500, body: "{}" };
  await band.getByLabel("基準日").fill("2026-12-17");
  await expect(band.locator(".cm-evm-notes")).toContainText("取り出せなかったので");
  await band.getByRole("button", { name: "この時点を記録" }).click();
  await expect(page.locator(".toast")).toContainText("記録していません");
  expect(await saved(page)).toBe(before);

  await band.getByRole("button", { name: "今日に戻す" }).click();
  await expect(progress).toHaveText("80%");
});
