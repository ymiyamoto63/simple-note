import { dayOff, workday } from "../../shared/holiday.ts";
import { daysLeft, dueLabel, dueOf, withoutDue } from "../../shared/due.ts";
import { fullName, ownerFinder, peopleOf, sameName } from "../../shared/people.ts";
import { pageOwners, taskPages, tasksOf, TEMPLATE_FOLDER } from "../../shared/tasks.ts";
import type { Page } from "../../shared/types.ts";
import type { Db } from "../db.ts";

/**
 * やることの期限 → Teams のチャネル。営業日の決めた時刻以降に、1日1回だけ1通にまとめて送る。
 * 送り先は Teams の「ワークフロー」の受信 URL（TEAMS_WEBHOOK_URL）。知っていれば誰でも投稿できるので、ログにも控えにも書かない。
 * Teams の人との対応は、題名が「Teams の宛先」のページの表（名前とメールアドレス）で決める。
 */
export type DueConfig = {
  webhook: string;
  /** 送り始める時刻（時） */
  hour: number;
  /** ノートを開く時の先頭（https://notes.example.local:8443）。無ければリンクを付けない */
  origin: string | null;
};

export const ADDRESS_PAGE = "Teams の宛先";
/** 送った日と、その日の失敗（kv の teams-due）。connected は、一度でも送れたか */
export type DueState = { day: string; done: boolean; error: string | null; connected: boolean };
export const DUE_STATE = "teams-due";

/** 止まっていて送れなかった分は、この時刻まで遅れて送る */
const LAST_HOUR = 18;
/** 1通に載せる件数、1通でメンションできる人数（Teams の上限）、1通の大きさ（上限は約28KB） */
const MAX_ITEMS = 40;
const MAX_MENTIONS = 20;
const MAX_BYTES = 24_000;

type Address = { name: string; mail: string };
type Item = { text: string; page: Pick<Page, "id" | "title">; at: Date; owners: string[] };
export type DueList = { today: Item[]; next: Item[]; over: Item[]; until: Date };

const compact = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join("")}…` : s);
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const move = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** 「Teams の宛先」の表の、メールアドレスのある行。名前は、アドレスの無い最初の列 */
export function addressesOf(pages: Iterable<Pick<Page, "title" | "body" | "folder">>): Address[] {
  const out: Address[] = [];
  for (const p of pages) {
    if (p.folder === TEMPLATE_FOLDER || compact(p.title) !== compact(ADDRESS_PAGE)) continue;
    for (const line of p.body.split("\n")) {
      if (!/^\s*\|/.test(line)) continue;
      const cells = line.split("|").map((c) => c.trim());
      const mail = cells.map((c) => /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(c)?.[0]).find(Boolean);
      const name = cells.find((c) => c && !c.includes("@"));
      if (mail && name && !out.some((a) => sameName(a.name, name))) out.push({ name, mail });
    }
  }
  return out;
}

/** 今日知らせるもの。過ぎた物は翌営業日に1回と、その後は週の最初の営業日だけ（毎日呼ぶと読まれなくなる） */
export function dueList(all: Page[], people: string[], now: Date): DueList {
  const until = workday(move(now, 1), 1);
  const before = workday(move(now, -1), -1);
  // 今週の月曜から昨日までに営業日が無ければ、今日が週の最初
  const firstOfWeek = +before < +move(now, 1 - (now.getDay() || 7));
  const list: DueList = { today: [], next: [], over: [], until };
  const find = ownerFinder(people);
  for (const page of taskPages(all)) {
    const ownersOf = pageOwners(page.body, find);
    for (const t of tasksOf(page)) {
      const at = dueOf(t.text, now)?.at;
      if (!at) continue;
      const left = daysLeft(at, now);
      const to = left === 0 ? list.today : left > 0 ? (+at <= +until ? list.next : null) : firstOfWeek || +at >= +before ? list.over : null;
      to?.push({ text: withoutDue(t.text, now), page, at, owners: ownersOf(t.raw) });
    }
  }
  for (const items of [list.today, list.next, list.over]) items.sort((a, b) => +a.at - +b.at);
  return list;
}

/** アダプティブ カード1枚。載せる件数は max まで */
function card(list: DueList, addresses: Address[], people: string[], origin: string | null, now: Date, max: number) {
  const body: object[] = [{ type: "TextBlock", text: `やることの期限　${now.getMonth() + 1}/${now.getDate()}`, weight: "Bolder", size: "Medium" }];
  const mentions = new Map<string, object>();
  const open = (path: string) => (origin ? { selectAction: { type: "Action.OpenUrl", url: origin + path } } : {});
  // 同じ人が二度あると、「佐藤」だけの担当者がだれか決められない
  const known: string[] = [];
  for (const n of [...people, ...addresses.map((a) => a.name)]) if (!known.some((k) => sameName(k, n))) known.push(n);
  /** 名前は Markdown として読まれる所に入るので、記号を除く */
  const label = (owner: string) => {
    const full = fullName(owner, known);
    const name = full.replace(/[<>*_~`[\]()\\]/g, "");
    const mail = addresses.find((a) => sameName(a.name, full))?.mail;
    if (!mail || (!mentions.has(mail) && mentions.size >= MAX_MENTIONS)) return name;
    const text = `<at>${name}</at>`;
    mentions.set(mail, { type: "mention", text, mentioned: { id: mail, name } });
    return text;
  };
  let room = max;
  let rest = 0;
  const section = (title: string, items: Item[], color: string, dates: boolean) => {
    const shown = items.slice(0, room);
    room -= shown.length;
    rest += items.length - shown.length;
    if (!shown.length) return;
    body.push({ type: "TextBlock", text: title, weight: "Bolder", color, spacing: "Large", wrap: true });
    for (const i of shown) {
      const notes = [dates ? dueLabel(i.at, now) : "", cut(i.page.title.trim() || "無題", 40)].filter(Boolean).join("・");
      // 本文は書式として読まれない TextRun に入れる（「*」や「_」がそのまま出る）
      body.push({ type: "RichTextBlock", inlines: [{ type: "TextRun", text: cut(i.text, 100), ...open(`/p/${i.page.id}`) }, { type: "TextRun", text: `　${notes}`, isSubtle: true, size: "Small" }] });
      body.push({ type: "TextBlock", text: i.owners.length ? i.owners.map(label).join("、") : "担当なし", isSubtle: !i.owners.length, spacing: "None", wrap: true });
    }
  };
  section("今日まで", list.today, "Attention", false);
  section(daysLeft(list.until, now) === 1 ? "明日まで" : `次の営業日 ${dueLabel(list.until, now)}まで`, list.next, "Default", daysLeft(list.until, now) > 1);
  section("期限を過ぎています", list.over, "Warning", true);
  if (body.length === 1) body.push({ type: "TextBlock", text: "期限の近いやることはありません。ノートとつながりました。", wrap: true });
  if (rest) body.push({ type: "TextBlock", text: `ほか ${rest} 件は、ノートの「やること」で見られます。`, isSubtle: true, wrap: true, spacing: "Large" });
  const content = {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.4",
    body,
    ...(origin ? { actions: [{ type: "Action.OpenUrl", title: "やることを開く", url: `${origin}/tasks` }] } : {}),
    msteams: { width: "Full", entities: [...mentions.values()] },
  };
  return { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content }] };
}

/** 送る JSON。大きすぎれば、入る件数まで減らす */
export function dueMessage(list: DueList, addresses: Address[], people: string[], origin: string | null, now: Date): string {
  for (let max = MAX_ITEMS; ; max -= 5) {
    const text = JSON.stringify(card(list, addresses, people, origin, now, max));
    if (max <= 5 || Buffer.byteLength(text) <= MAX_BYTES) return text;
  }
}

export function dueNotifier(db: Db, cfg: DueConfig, fetchImpl: typeof fetch = fetch, log = console) {
  const last = () => db.get<DueState>(DUE_STATE);
  let running = false;

  /** 今日の分をまだ送っておらず、営業日の決めた時刻を過ぎているか */
  function due(now = new Date()) {
    const s = last();
    const h = now.getHours();
    return h >= cfg.hour && h < Math.max(LAST_HOUR, cfg.hour + 1) && !dayOff(now) && !(s?.day === dayKey(now) && s.done);
  }

  /** 戻り値は送ったか。該当が無い日は送らない（初めての時だけ、つながったことを知らせる） */
  async function run(now = new Date()): Promise<boolean> {
    if (running) return false;
    running = true;
    const day = dayKey(now);
    const connected = last()?.connected ?? false;
    try {
      const { pages } = db.changes(0);
      const addresses = addressesOf(pages);
      const people = [...peopleOf(pages), ...addresses.map((a) => a.name)];
      const list = dueList(pages, people, now);
      const count = list.today.length + list.next.length + list.over.length;
      const send = count > 0 || !connected;
      if (send) {
        const res = await fetchImpl(cfg.webhook, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: dueMessage(list, addresses, people, cfg.origin, now),
          signal: AbortSignal.timeout(30_000),
        });
        await res.body?.cancel();
        if (!res.ok) throw new Error(`Teams が ${res.status} を返しました`);
        log.info(`[teams-due] ${count} 件の期限を Teams へ送信`);
      }
      db.set(DUE_STATE, { day, done: true, error: null, connected: true } satisfies DueState);
      return send;
    } catch (e) {
      // 返事が来なかっただけなら届いているかもしれない。二重に送らないよう、その日はやり直さない
      const timeout = e instanceof Error && e.name === "TimeoutError";
      const error = timeout ? "Teams から返事がありませんでした" : String(e instanceof Error ? e.message : e).slice(0, 200);
      db.set(DUE_STATE, { day, done: timeout, error, connected } satisfies DueState);
      throw new Error(error, { cause: e });
    } finally {
      running = false;
    }
  }

  return { due, run };
}

/** 利用者がノートを開く時の先頭。PUBLIC_URL が無ければ、TLS_HOSTS の最初の名前と外側のポートから作る */
export function publicOrigin(env: Record<string, string | undefined>): string | null {
  const http = env.HTTPS === "0";
  const host = env.TLS_HOSTS?.split(",")[0]?.trim();
  const port = http ? env.HOST_PORT || env.PORT || "8080" : env.PUBLIC_HTTPS_PORT || env.HTTPS_PORT || "8443";
  const url = env.PUBLIC_URL || (host ? `${http ? "http" : "https"}://${host}:${port}` : "");
  return URL.canParse(url) && /^https?:/.test(url) ? new URL(url).origin : null;
}
