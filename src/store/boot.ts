import type { Member, Page } from "../../shared/types";
import { errorText } from "../kit/errorText";
import { carriedName } from "../kit/https";
import * as idb from "../kit/idb";
import { members, onOtherLogin, setAccount } from "./account";
import { connect } from "./connection";
import { toSearchDoc } from "./indexing";
import { loadKept } from "./kept";
import { mineIds, noticeList, openedIds, pins, recentList } from "./mine";
import { recoverUploads } from "./pages";
import { pull, pullChange } from "./pull";
import { indexDocs } from "./search";
import { scheduleFlush } from "./send";
import { type Notice, type OutboxItem, hasUnsent, notify, pageChanged, state } from "./state";

const POLL_MS = 60_000; // 合図は WebSocket で即時に届く。これは取りこぼし対策

/** 読んだ確認（reads.ts）を取り直す合図。reads.ts がこのファイルを使うので、向こうから登録してもらう */
let readsChanged = () => {};
export const onReadsChanged = (fn: () => void) => void (readsChanged = fn);

export async function boot() {
  const [pages, outbox, account, names, me, recent, mine, notices, opened, unseen] = await Promise.all([
    idb.getAll<Page>("pages"),
    idb.getAll<OutboxItem>("outbox"),
    idb.kvGet<Member>("account"),
    idb.kvGet<string[]>("members"),
    idb.kvGet<string>("me"), // 名前だけで使っていた頃の記録。アカウントを作る時の名前に使う
    idb.kvGet<{ id: string; at: number }[]>("recent"),
    idb.kvGet<string[]>("mine"),
    idb.kvGet<Notice[]>("notices"),
    idb.kvGet<string[]>("opened"),
    idb.kvGet<string[]>("unseen"),
  ]);
  await loadKept();
  // 以前は IndexedDB に置いていた。使っていた端末では、その分を引き継ぐ
  state.mine = new Set(mineIds.open(mine ?? []));
  state.notices = noticeList.open(notices ?? []);
  for (const p of pages) {
    pageChanged(state.pages.get(p.id), p);
    state.pages.set(p.id, p);
  }
  for (const o of outbox) state.outbox.set(o.id, o);
  state.members = names ?? [];
  state.account = account ?? null;
  state.me = account?.name || me || carriedName();
  state.recent = recentList.open(recent ?? []);
  state.opened = new Set(openedIds.open(opened ?? [...state.recent.map((r) => r.id), ...state.mine]));
  state.unseen = new Set(unseen ?? []);
  // ピン留めは以前は全員共通だった。使っていた端末では、見えていたピンを自分の分として引き継ぐ
  pins.seed(pages.filter((p) => p.pinned).map((p) => p.id));
  state.firstSyncDone = pages.length > 0;
  // 手元のデータで先に描く。サーバーとの確認は裏で進める
  state.ready = true;
  if (hasUnsent()) state.saveState = "pending";
  notify();
  recoverUploads();
  indexDocs(pages.map(toSearchDoc));

  onOtherLogin(() => location.reload());
  const remote = await connect();
  let who: Member | null = null;
  try {
    who = await remote.init(() => {
      state.needLogin = true;
      notify();
    });
  } catch (e) {
    // つながらない間は、前にログインした人のまま手元のページで書ける
    who = state.account;
    state.error = errorText(e);
  }
  if (!who) {
    state.needLogin = true;
    notify();
    return;
  }
  setAccount(who);
  members().catch(() => {}); // つながらなければ、前に控えた分を使う
  await pull();
  readsChanged();
  remote.live.connect({
    onChanged: pullChange,
    onReads: () => readsChanged(),
    onPresence: (pageId, editors) => {
      state.presence.set(pageId, editors);
      notify();
    },
    onPresencePing: (pageId, name, at) => {
      if (name === state.me) return;
      const list = (state.presence.get(pageId) ?? []).filter((x) => x.name !== name);
      list.push({ name, at });
      state.presence.set(pageId, list);
      notify();
    },
  });
  if (hasUnsent()) scheduleFlush(0);
  addEventListener("focus", () => void pull());
  addEventListener("online", () => {
    void pull();
    scheduleFlush(0);
  });
  setInterval(() => document.visibilityState === "visible" && void pull(), POLL_MS);
}
