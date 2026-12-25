import type { Page } from "../../shared/types";
import { errorText } from "../kit/errorText";
import * as idb from "../kit/idb";
import { peopleOf } from "../../shared/people";
import { remote } from "./connection";
import { toSearchDoc } from "./indexing";
import { takeKept } from "./kept";
import { noticeChange } from "./notices";
import { indexDocs, removeDocs } from "./search";
import { dropSeen, keepSeen, watchingLive } from "./seen";
import { savedMeanwhile, scheduleFlush } from "./send";
import { appToast, emitPage, notify, pageChanged, putOutbox, putPage, state, writers } from "./state";

let pulling: Promise<void> | null = null;

/** 取り込みの最中に「変わった」の合図が来た。その分は今の返事に入っていないかもしれないので、続けてもう一度取りに行く */
let pullAgain = false;

export function pullChange() {
  if (pulling) pullAgain = true;
  else void pull();
}

export function pull(): Promise<void> {
  const from = remote;
  if (!from || state.needLogin) return Promise.resolve();
  if (pulling) return pulling;
  savedMeanwhile.clear();
  pulling = (async () => {
    try {
      const { changed, removed, workspaces, workspaceOrder, notebooks, reset } = await from.pull();
      if (workspaces) takeKept(workspaces, workspaceOrder ?? [], notebooks ?? [], movesOf(changed));
      applyRemote(changed, reset ? [...removed, ...reconcile(changed, reset.at)] : removed, { reset: !!reset });
      state.firstSyncDone = true;
      state.error = "";
    } catch (e) {
      // ログインが切れた時は、ログインの画面が出る
      if (navigator.onLine && !state.needLogin) state.error = "サーバーと同期できません。" + errorText(e);
    } finally {
      pulling = null;
      notify();
      if (pullAgain) {
        pullAgain = false;
        void pull();
      }
    }
  })();
  return pulling;
}

/** 届いたページのうち、置き場所が変わった物の [前, 今] */
const movesOf = (changed: Page[]) =>
  changed.flatMap((p): [string, string][] => {
    const from = state.pages.get(p.id)?.folder;
    return from && p.folder && from !== p.folder ? [[from, p.folder]] : [];
  });

/** 開いている間に消えたページ。ゴミ箱から戻った時に「新しいページ」と知らせない */
const gone = new Set<string>();

/**
 * サーバーのデータがバックアップから戻された時に、手元だけにあるページを片付ける。
 * バックアップより後に書かれたページは送り直して助け、それより前からあるもの（消えたはずのページ）は手元からも消す。
 * 両方にあるページはサーバーの版に合わせる。返り値は手元から消すページ
 */
function reconcile(changed: Page[], at: number | null): string[] {
  const there = new Set(changed.map((p) => p.id));
  const gone: string[] = [];
  for (const o of [...state.outbox.values()]) {
    // 前の系譜の版番号で上書きしないよう、必ず競合として統合させる
    if (there.has(o.id) && !o.conflict) putOutbox({ ...o, baseEtag: "" });
  }
  if (at === null) return gone;
  let rescued = 0;
  for (const p of [...state.pages.values()]) {
    if (there.has(p.id) || state.outbox.has(p.id)) continue;
    if (p.updatedAt <= at) gone.push(p.id);
    else {
      putPage({ ...p, etag: null });
      putOutbox({ id: p.id, baseEtag: null, baseTitle: "", baseBody: "", rev: 1 });
      rescued++;
    }
  }
  if (rescued) {
    scheduleFlush(0);
    appToast(`サーバーがバックアップから戻されたため、この端末に残っていた${rescued}ページを送り直します`);
  }
  return gone;
}

export function applyRemote(changed: Page[], removed: string[], opts: { quiet?: boolean; reset?: boolean } = {}) {
  const indexed: Page[] = [];
  const people = changed.length ? peopleOf(writers(changed), state.me) : [];
  for (const p of changed) {
    const local = state.pages.get(p.id);
    // 版の番号が同じでも、サーバーのデータが入れ替わった時は中身が違うことがある
    if (local && local.etag === p.etag && !(opts.reset && (local.body !== p.body || local.title !== p.title || local.folder !== p.folder || (local.position ?? null) !== (p.position ?? null)))) continue;
    // 保存と行き違いに届いた、保存する前の版。後から来るもっと新しい版を待つ
    if (!opts.reset && savedMeanwhile.has(p.id) && Number(p.etag) < Number(local?.etag)) continue;
    if (state.outbox.has(p.id)) continue; // 自分の未送信の編集を優先。送信時に統合する
    const rewritten = local?.body !== p.body;
    if (p.updatedBy && p.updatedBy !== state.me && (rewritten || local?.folder !== p.folder)) {
      // 初回の全件取得と、ゴミ箱から戻した時は知らせない
      if (!opts.quiet && !opts.reset && (local || state.firstSyncDone)) noticeChange(local, p, people, gone.has(p.id));
      if (local && rewritten && state.opened.has(p.id) && !watchingLive(p.id)) keepSeen(local);
    }
    putPage(p);
    indexed.push(p);
    emitPage(p, true);
  }
  for (const id of removed) {
    const local = state.pages.get(id);
    if (!local || state.outbox.has(id)) continue;
    pageChanged(local, undefined);
    state.pages.delete(id);
    gone.add(id);
    idb.del("pages", id);
    dropSeen(id);
    emitPage(local, true);
  }
  indexDocs(indexed.map(toSearchDoc));
  removeDocs(removed);
  notify();
}
