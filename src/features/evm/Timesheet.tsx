import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Page } from "../../../shared/types";
import { dayOf } from "../../../shared/due";
import { fullName, sameName } from "../../../shared/people";
import { currentAnchor } from "../../kit/router";
import { Icon } from "../../kit/icons";
import { isImeKey } from "../../kit/ime";
import { toast } from "../../kit/toast";
import { createPage, editPage, getReferenceTick, people, state, TEMPLATE_FOLDER } from "../../store";
import { openAt } from "../../store/jump";
import { addDays, readProgress } from "../schedule/domain/schedule";
import { type Entry, matcher, newSheetBody, parseHours, parseProgress, relabel, setHours, setProgress, SHEET_FOLDER, sheetsOf, sheetTitle, timesheetsOf, weekOf, type WorkItem, workItemsOf } from "./domain/timesheet";

const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
const num = (n: number) => n.toLocaleString("ja-JP", { maximumFractionDigits: 2 });
const sum = (list: Entry[]) => list.reduce((n, e) => n + e.hours, 0);
const open = (id: string) => (e: Event) => {
  e.preventDefault();
  openAt(id, {});
};

/** 実績の入力。週ごと・作業ごとに、自分のかけた時間を入れる。書く先は自分の実績表のページ */
export function Timesheet() {
  const tick = getReferenceTick("");
  const thisWeek = weekOf(new Date());
  const [week, setWeek] = useState(thisWeek);
  /** ほかの人の作業も出している工数管理表 */
  const [wide, setWide] = useState<Set<string>>(new Set());
  const [from] = useState(currentAnchor);
  const { me } = state;
  const all = useMemo(() => timesheetsOf(state.pages.values(), TEMPLATE_FOLDER), [tick]);
  const mine = sheetsOf(all, me);
  const entries = mine.flatMap((s) => s.entries);
  const now = entries.filter((e) => +e.week === +week);
  const books = useMemo(() => {
    const names = people();
    const isMine = (t: WorkItem) => t.who.split(/[、,，・/／&＆\s]+/).some((n) => n && sameName(fullName(n.replace(/^[@＠]/, "").replace(/(?:さん|様)$/, ""), names), me)) || sameName(t.who, me);
    return [...state.pages.values()]
      .filter((p) => p.folder !== TEMPLATE_FOLDER)
      .flatMap((page) => {
        const items = workItemsOf(page);
        return items.length ? [{ page, find: matcher(items), items: items.map((item) => ({ item, own: isMine(item) })) }] : [];
      })
      .sort((a, b) => Number(b.page.id === from) - Number(a.page.id === from) || b.page.updatedAt - a.page.updatedAt);
  }, [tick, me]);

  // 工数管理表から来た時は、その表の作業を先頭に出す
  const save = (page: Page, item: WorkItem, find: ReturnType<typeof matcher>, hours: number | null) => {
    const isSame = (e: Pick<Entry, "label" | "no">) => find(e) === item;
    // 押した時の最新の本文に書く。実績表が2つある時は、古い方にまとめる
    const sheets = sheetsOf(timesheetsOf(state.pages.values(), TEMPLATE_FOLDER), me);
    if (!sheets.length && hours !== null) createPage({ title: sheetTitle(me), folder: SHEET_FOLDER, body: setHours(newSheetBody(), week, page, item, isSame, hours) });
    sheets.forEach((s, i) => {
      const body = state.pages.get(s.pageId)?.body ?? "";
      const next = setHours(body, week, page, item, isSame, i ? null : hours);
      if (next !== body) editPage(s.pageId, { body: next });
    });
  };

  /** 100% にした作業も、直せるように、この画面を離れるまで残す */
  const [touched, setTouched] = useState(new Set<string>());
  const saveProgress = (page: Page, item: WorkItem, value: number | null) => {
    const body = state.pages.get(page.id)?.body ?? "";
    const next = setProgress(body, item, value);
    if (next === null) return toast(`「${item.label}」が見つかりません。工数管理表を開いて直してください`);
    setTouched((now) => new Set(now).add(`${page.id}:${item.label}`));
    if (next !== body) editPage(page.id, { body: next });
  };

  /** 最近（この週と前の週）入れた作業は、担当でなくても出す */
  const recent = entries.filter((e) => +e.week === +week || +e.week === +addDays(week, -7));
  const views = books.map(({ page, find, items }) => {
    const used = new Set(recent.flatMap((e) => (e.target === page.id ? (find(e) ?? []) : [])));
    const main = items.filter(({ item, own }) => used.has(item) || touched.has(`${page.id}:${item.label}`) || (own && readProgress(item.progress) !== 100));
    return { page, find, items, main };
  });
  const shown = views.filter((v) => v.main.length || wide.has(v.page.id) || v.page.id === from);
  const rest = views.filter((v) => !shown.includes(v));
  const lost = books.flatMap(({ page, find, items }) => {
    const found = new Map<string, { page: Page; items: WorkItem[]; e: Entry; list: Entry[] }>();
    for (const e of all.byTarget.get(page.id) ?? []) {
      if (find(e)) continue;
      const k = `${e.no}\n${e.label}`;
      const g = found.get(k) ?? { page, items: items.map((i) => i.item), e, list: [] };
      g.list.push(e);
      found.set(k, g);
    }
    return [...found.values()];
  });
  const hours = sum(now);
  const flip = (id: string) => {
    const next = new Set(wide);
    if (!next.delete(id)) next.add(id);
    setWide(next);
  };

  return (
    <div class="home tasks timesheet">
      <div class="tasks-head">
        <h1>実績の入力</h1>
        <div class="week-nav" role="group" aria-label="週">
          <button class="icon" title="前の週" aria-label="前の週" onClick={() => setWeek(addDays(week, -7))}>
            <Icon name="back" size={16} />
          </button>
          <b>
            {week.getFullYear() !== thisWeek.getFullYear() && `${week.getFullYear()}/`}
            {md(week)}〜{md(addDays(week, 6))}
          </b>
          <button class="icon is-next" title="次の週" aria-label="次の週" onClick={() => setWeek(addDays(week, 7))}>
            <Icon name="back" size={16} />
          </button>
          {+week !== +thisWeek && (
            <button class="ghost small" onClick={() => setWeek(thisWeek)}>
              今週
            </button>
          )}
        </div>
      </div>
      <p class="timesheet-sum" role="status">
        <b>この週の合計 {num(hours)}時間</b>
        {mine[0] && (
          <a href={`/p/${mine[0].pageId}`} onClick={open(mine[0].pageId)}>
            自分の実績表を開く
          </a>
        )}
      </p>
      {!books.length && <p class="muted tasks-empty">工数管理表がまだありません。ページで `/工数` と打つと、ひな形が入ります。</p>}
      {books.length > 0 && !shown.length && <p class="muted tasks-empty">担当の作業がありません。下の工数管理表から選んでください。</p>}
      {shown.map(({ page, find, items, main }) => {
        const list = wide.has(page.id) ? items : main;
        return (
          <section key={page.id}>
            <h2>
              <a href={`/p/${page.id}`} onClick={open(page.id)}>
                {page.title || "無題"}
              </a>
              {page.folder && <span class="row-folder">{page.folder}</span>}
            </h2>
            {list.map(({ item }) => {
              const own = entries.filter((e) => e.target === page.id && find(e) === item);
              const value = own.filter((e) => +e.week === +week);
              return <Row key={`${+week}:${item.table}:${item.row}:${item.label}`} item={item} total={sum(own)} value={value.length ? sum(value) : null} onSave={(h) => save(page, item, find, h)} onProgress={(v) => saveProgress(page, item, v)} />;
            })}
            {!list.length && <p class="muted">担当の作業はありません。</p>}
            {items.length > main.length && (
              <button class="ghost small" aria-expanded={wide.has(page.id)} onClick={() => flip(page.id)}>
                {wide.has(page.id) ? "自分の作業だけにする" : `ほかの作業も出す（${items.length - main.length}件）`}
              </button>
            )}
          </section>
        );
      })}
      {rest.length > 0 && (
        <section>
          <h2>ほかの工数管理表</h2>
          <div class="timesheet-rest">
            {rest.map(({ page }) => (
              <button key={page.id} class="ghost small" onClick={() => flip(page.id)}>
                {page.title || "無題"}
              </button>
            ))}
          </div>
        </section>
      )}
      {lost.length > 0 && (
        <section class="timesheet-lost">
          <h2>行き先の無い実績</h2>
          <p class="muted">作業の名前が変わったか、消えたため、工数管理表の合計に入っていません。今の作業を選ぶと、入力した全員の分を付け直します。</p>
          {lost.map((g) => (
            <Lost key={`${g.page.id}:${g.e.no}:${g.e.label}`} {...g} />
          ))}
        </section>
      )}
    </div>
  );
}

function Row({ item, value, total, onSave, onProgress }: { item: WorkItem; value: number | null; total: number; onSave: (hours: number | null) => void; onProgress: (value: number | null) => void }) {
  const [badHours, setBadHours] = useState(false);
  const [badProgress, setBadProgress] = useState(false);
  const now = new Date();
  const [start, end] = [item.start, item.end].map((d) => dayOf(d, now)).map((d) => d && md(d));
  const path = item.path.slice(0, -1).join(" › ");
  return (
    <div class="timesheet-row">
      <span class="timesheet-name">
        {item.no && item.no !== item.name && <span class="muted">{item.no} </span>}
        {item.name}
        <small>{[path, item.who, start || end ? `${start ?? ""}〜${end ?? ""}` : ""].filter(Boolean).join("　")}</small>
      </span>
      <span class="timesheet-total" title="自分がこれまでに入れた時間の合計">
        累計 {num(total)}
      </span>
      <NumberField label={`${item.label} の時間`} unit="時間" value={value} parse={parseHours} onBad={setBadHours} onSave={onSave} />
      <NumberField label={`${item.label} の今の進捗`} unit="%" before="進捗" value={readProgress(item.progress)} parse={parseProgress} onBad={setBadProgress} onSave={onProgress} />
      {badHours && <span class="timesheet-bad" role="alert">時間は 0〜168 の数で入れてください。まだ保存していません</span>}
      {badProgress && <span class="timesheet-bad" role="alert">進捗は 0〜100 の数で入れてください。まだ保存していません</span>}
    </div>
  );
}

/** 数を1つ入れる欄。離れた時に保存する。Enter で、下の行の同じ欄へ移る */
function NumberField({ label, unit, before, value, parse, onBad, onSave }: { label: string; unit: string; before?: string; value: number | null; parse: (text: string) => number | null | undefined; onBad: (bad: boolean) => void; onSave: (value: number | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [bad, setBad] = useState(false);
  const text = value === null ? "" : String(value);
  const mark = (on: boolean) => {
    setBad(on);
    onBad(on);
  };
  // 打っている間は、ほかの端末からの変更で書き換えない
  useLayoutEffect(() => {
    if (input.current && document.activeElement !== input.current) input.current.value = text;
  }, [text]);
  const save = useRef(() => {});
  save.current = () => {
    const el = input.current;
    if (!el || el.value === text) return mark(false);
    const next = parse(el.value);
    mark(next === undefined);
    if (next !== undefined && next !== value) onSave(next);
  };
  // 打ったまま週を変えたり、画面を離れたりしても落とさない
  useEffect(() => () => save.current(), []);
  return (
    <label class={"timesheet-input" + (bad ? " is-bad" : "")}>
      {before}
      <input
        ref={input}
        inputMode="decimal"
        autoComplete="off"
        defaultValue={text}
        data-unit={unit}
        aria-label={label}
        aria-invalid={bad}
        onBlur={() => save.current()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || isImeKey(e)) return;
          e.preventDefault();
          const list = [...document.querySelectorAll<HTMLInputElement>(`.timesheet-input input[data-unit="${unit}"]`)];
          const next = list[list.indexOf(e.currentTarget) + 1];
          if (next) next.focus();
          else e.currentTarget.blur();
        }}
      />
      {unit}
    </label>
  );
}

/** 名前の変わった作業の実績を、今の作業に付け直す */
function Lost({ page, items, e, list }: { page: Page; items: WorkItem[]; e: Entry; list: Entry[] }) {
  const [to, setTo] = useState(() => Math.max(0, items.findIndex((t) => t.no && t.no === e.no)));
  const who = [...new Set(list.map((x) => x.who))];
  const move = () => {
    const item = items[to];
    if (!item) return;
    for (const id of new Set(list.map((x) => x.sheetId))) {
      const sheet = state.pages.get(id);
      if (sheet) editPage(id, { body: relabel(sheet.body, page.id, e, item) });
    }
    toast(`「${e.label}」の実績を「${item.label}」に付け直しました`);
  };
  return (
    <div class="timesheet-row">
      <span class="timesheet-name">
        {e.no && <span class="muted">{e.no} </span>}
        {e.label}
        <small>
          {page.title || "無題"}　{who.join("、")}　{num(sum(list))}時間
        </small>
      </span>
      <select value={String(to)} aria-label={`「${e.label}」の付け直し先`} onChange={(ev) => setTo(Number(ev.currentTarget.value))}>
        {items.map((t, i) => (
          <option key={i} value={String(i)}>
            {[t.no, t.label].filter(Boolean).join(" ")}
          </option>
        ))}
      </select>
      <button class="ghost small" onClick={move}>
        付け直す
      </button>
    </div>
  );
}
