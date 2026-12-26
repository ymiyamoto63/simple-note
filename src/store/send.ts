import type { Page } from "../../shared/types";
import { isUploading } from "../features/files/domain/uploads";
import { errorText } from "../kit/errorText";
import * as idb from "../kit/idb";
import { nameOf } from "../kit/util";
import { joinParts, merge3, mergeParts, type Side } from "../note/merge";
import { connected, remote } from "./connection";
import { indexSoon } from "./indexing";
import { sendKept } from "./kept";
import { ServerError } from "./remote/types";
import { removeDocs } from "./search";
import { dropSeen } from "./seen";
import { type OutboxItem, appToast, dropOutbox, emitPage, hasUnsent, notify, pageChanged, putOutbox, putPage, state, unsentWorkspaces } from "./state";

// 打鍵が0.8秒止まったらサーバーへ送る（手元への保存は即時）。社内 LAN なら往復は数ミリ秒
const SAVE_DELAY = 800;

/** 今の取り込みを始めてから（pull.ts が空にする）、ここから保存し終えたページ */
export const savedMeanwhile = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
export let flushing = false;
let failingSince = 0;

export function scheduleFlush(delay = SAVE_DELAY) {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flushOutbox(), delay);
}

/** Ctrl/Cmd+S。自動保存を待たずに今すぐ送る */
export function saveNow() {
  if (unsentWorkspaces() || [...state.outbox.values()].some((o) => !o.conflict)) scheduleFlush(0);
}

export async function flushOutbox() {
  flushTimer = null;
  if (!remote || state.needLogin) return;
  if (flushing) return scheduleFlush();
  flushing = true;
  let retry = false;
  let failed = false;
  try {
    // 名前の変更や削除は、中のページが移るより先に届ける（移った後の空の置き場所が残らないように）
    try {
      await sendKept();
    } catch {
      retry = failed = true;
    }
    for (const { id } of [...state.outbox.values()]) {
      const item = state.outbox.get(id);
      if (!item || item.conflict || item.error) continue;
      const page = state.pages.get(id);
      if (!page && !item.trash) {
        dropOutbox(id);
        continue;
      }
      // 添付のアップロード中（仮の blob: URL が残っている）は、終わるまで送らない
      if (page && isUploading(page.body)) {
        retry = true;
        continue;
      }
      try {
        if (item.trash) await sendTrash(item, item.trash);
        else if (page) await sendOne(item, page);
      } catch (e) {
        // 1ページの失敗で、後ろに並んでいる他のページまで止めない
        if (e instanceof ServerError && e.refused) {
          const now = state.outbox.get(id);
          // 送っている間に書き直していたら、その分でもう一度送る
          if (now && now.rev === item.rev) putOutbox({ ...now, error: rejected(e) });
          continue;
        }
        retry = failed = true;
        const now = state.outbox.get(id);
        if (now && page && !now.trash) putOutbox({ ...now, lost: [now.lost?.[0] ?? page, page].map(({ title, body }) => ({ title, body })) });
        if (!(e instanceof ServerError) || e.status === 401) break; // つながらない、ログインが切れた。残りも同じなので後でまとめて送る
      }
    }
  } finally {
    flushing = false;
  }
  failingSince = failed ? failingSince || Date.now() : 0;
  const items = [...state.outbox.values()];
  if (!hasUnsent()) state.saveState = "saved";
  else if (items.some((o) => o.conflict || o.error)) state.saveState = "error";
  else if (failingSince && Date.now() - failingSince > 30_000) state.saveState = navigator.onLine ? "error" : "offline";
  notify();
  if (retry || unsentWorkspaces() || items.some((o) => !o.conflict && !o.error)) scheduleFlush(failingSince ? 5000 : SAVE_DELAY);
}

const rejected = (e: ServerError) => (e.status === 413 ? "ページが大きすぎて保存できません（約200万文字まで）。いくつかのページに分けてください" : `サーバーが受け付けませんでした（${e.status}）`);

async function sendOne(item: OutboxItem, page: Page) {
  const sentRev = item.rev;
  const res = await connected().save(page, item.baseEtag, item.keep);
  const latest = state.pages.get(item.id);
  const now = state.outbox.get(item.id);
  if (res.ok) {
    savedMeanwhile.add(item.id);
    if (latest) putPage({ ...latest, etag: res.etag });
    // 初めての保存を送っている間に消された。届いてしまったので、サーバーからも消す
    if (!latest && !now) putOutbox(trashItem({ ...page, etag: res.etag }));
    else if (now?.trash) putOutbox({ ...now, baseEtag: res.etag, trash: { page: { ...now.trash.page, etag: res.etag }, edited: now.rev !== sentRev } });
    else if (now && now.rev === sentRev) dropOutbox(item.id);
    else if (now) putOutbox({ ...now, baseEtag: res.etag, baseTitle: page.title, baseBody: page.body, baseFolder: page.folder, basePosition: page.position, lost: undefined, keep: item.keep ? undefined : now.keep });
    return;
  }
  if (!latest || !now || now.trash) return; // 送っている間にここでも消した
  if (!res.current) {
    if (now.auto) {
      // 他の人が消したページで、自分は何も書いていない。消えたままにする
      dropOutbox(item.id);
      forgetPage(latest);
      emitPage(latest, true);
      return;
    }
    // 他の人が消したページに書いていた。書いた内容を失わないよう、版なしで送り直して元に戻す
    putPage({ ...latest, etag: null });
    putOutbox({ ...now, baseEtag: null, baseTitle: "", baseBody: "" });
    appToast(`「${latest.title || "無題"}」は他の人が削除しましたが、書いた内容を残すため元に戻しました`);
    return;
  }
  await resolveConflict(now, latest, res.current);
}

export const trashItem = (page: Page, edit?: OutboxItem): OutboxItem => ({
  id: page.id,
  baseEtag: page.etag,
  baseTitle: page.title,
  baseBody: page.body,
  ...edit,
  conflict: undefined,
  error: undefined,
  rev: (edit?.rev ?? 0) + 1,
  trash: { page, edited: !!edit },
});

/** 削除を届ける。消す前の編集が残っていれば先に保存して、ゴミ箱から戻した時に最後の内容が出るようにする */
async function sendTrash(item: OutboxItem, { page, edited }: { page: Page; edited: boolean }) {
  // 競合や大きすぎて保存できない時は、サーバーにある版のまま消す
  if (edited && !page.body.includes("](blob:")) {
    await connected().save(page, item.baseEtag).catch((e) => {
      if (!(e instanceof ServerError) || !e.refused) throw e;
    });
  }
  await connected().trash(page);
  if (state.outbox.get(item.id)?.trash) dropOutbox(item.id);
}

export function forgetPage(page: Page) {
  pageChanged(page, undefined);
  state.pages.delete(page.id);
  idb.del("pages", page.id);
  dropSeen(page.id);
  removeDocs([page.id]);
}

export type Unsaved = { id: string; title: string; reason: string; canOpen: boolean; stuck: boolean };

/** まだサーバーに届いていないページと、その理由。stuck は放っておいても送られないもの */
export function unsavedPages(): Unsaved[] {
  const pages = [...state.outbox.values()].map((o) => {
    const page = state.pages.get(o.id) ?? o.trash?.page;
    const reason = o.conflict
      ? `${nameOf(o.conflict.updatedBy)}さんの変更とぶつかっています。開いてどちらを残すか選んでください`
      : o.error
        ? o.error
        : failingSince
          ? `サーバーにつながりません。つながると自動で${o.trash ? "削除を" : ""}送ります`
          : o.trash
            ? "削除を送信中"
            : page && isUploading(page.body)
              ? "添付をアップロード中"
              : "送信中";
    return { id: o.id, title: page?.title.trim() || "無題", reason, canOpen: !o.trash, stuck: !!(o.conflict || o.error) };
  });
  if (!unsentWorkspaces()) return pages;
  return [...pages, { id: "workspaces", title: "ワークスペースの変更", reason: failingSince ? "サーバーにつながりません。つながると自動で送ります" : "送信中", canOpen: false, stuck: false }];
}

/** 受け付けられなかった分も含めて、今すぐ送り直す */
export function retrySave() {
  for (const o of [...state.outbox.values()]) if (o.error) putOutbox({ ...o, error: undefined });
  notify();
  scheduleFlush(0);
}

/** 置き場所と並び順の統合。自分が動かした分だけを残す。相手が別の置き場所へ移していたら、前の置き場所での位置は意味が無いので使わない */
function mergePlace(item: OutboxItem, page: Page, theirs: Page): Pick<Page, "folder" | "position"> {
  if (item.baseFolder === undefined || page.folder !== item.baseFolder) return { folder: page.folder, position: page.position };
  const kept = page.folder !== theirs.folder || (page.position ?? null) === (item.basePosition ?? null) ? theirs : page;
  return { folder: theirs.folder, position: kept.position };
}

/** 版が違った時: まず行単位の 3-way merge。重ならなければ黙って統合して再送する */
async function resolveConflict(item: OutboxItem, page: Page, theirs: Page) {
  // 返事が届かなかっただけで、サーバーにあるのは自分が送った版。そこからの続きとして扱う
  const arrived = item.lost?.some((l) => l.title === theirs.title && l.body === theirs.body);
  const body = arrived ? page.body : merge3(item.baseBody, page.body, theirs.body);
  const title = arrived || page.title !== item.baseTitle ? page.title : theirs.title;
  const place = mergePlace(item, page, theirs);
  if (body !== null) {
    const merged: Page = { ...page, title, body, ...place, etag: theirs.etag };
    putPage(merged);
    putOutbox({ ...item, baseEtag: theirs.etag, baseTitle: theirs.title, baseBody: theirs.body, baseFolder: theirs.folder, basePosition: theirs.position, lost: undefined, rev: item.rev + 1 });
    emitPage(merged, true);
    indexSoon(merged);
  } else if (item.auto) {
    // 本人は書いていない（リンク名の追従・一覧でのチェックなど）ので、選ばせずに相手の版を使う。こちらの版は履歴に残す
    await connected().keepVersion?.(page);
    if (state.outbox.get(item.id)?.rev !== item.rev) return; // 待っている間に書き始めた。送り直して、改めて比べる
    const back: Page = { ...theirs, ...place };
    putPage(back);
    if (place.folder === theirs.folder && (place.position ?? null) === (theirs.position ?? null)) dropOutbox(item.id);
    else putOutbox({ id: item.id, baseEtag: theirs.etag, baseTitle: theirs.title, baseBody: theirs.body, baseFolder: theirs.folder, basePosition: theirs.position, rev: item.rev + 1, auto: true });
    emitPage(back, true);
    indexSoon(back);
    appToast(`「${theirs.title || "無題"}」は${nameOf(theirs.updatedBy)}さんが同じ行を書き換えたため、そちらを残しました（こちらの変更は履歴にあります）`);
  } else {
    putOutbox({ ...item, conflict: theirs });
  }
  notify();
}

/**
 * 同じ行がぶつかった所を、上から順に picks のとおりに選ぶ。ぶつかっていない所は、両方の変更を入れる。
 * 相手の分を選んで自分の文が落ちる所があれば、自分の版を一度保存してから上書きし、両方を履歴に残す（相手の版はサーバーにもうある）。
 */
export async function settleConflict(id: string, picks: Side[]) {
  const item = state.outbox.get(id);
  const page = state.pages.get(id);
  if (!item?.conflict || !page) return;
  let theirs = item.conflict;
  const spots = (t: Page) => mergeParts(item.baseBody, page.body, t.body).filter((p) => !("ok" in p)).length;
  const count = spots(theirs);
  let saved: string | null = null;
  if (picks.includes("theirs")) {
    try {
      let r = await connected().save(page, theirs.etag);
      // 選んでいる間に、また書き換えられていたら新しい方に合わせる。ぶつかる所が変わっていたら選び直してもらう
      for (let i = 0; i < 3 && !r.ok; i++) {
        theirs = r.current ?? { ...theirs, etag: null };
        if (spots(theirs) !== count) {
          putOutbox({ ...item, conflict: theirs });
          notify();
          return appToast(`${nameOf(theirs.updatedBy)}さんがさらに書き換えました。もう一度選んでください`);
        }
        r = await connected().save(page, theirs.etag);
      }
      if (r.ok) saved = r.etag;
    } catch (e) {
      // 自分の版を履歴に残せないうちは、捨てずに選び直してもらう（大きすぎて受け付けられない時だけは残せない）
      if (!(e instanceof ServerError) || !e.refused) return appToast(`まだ選べませんでした。${errorText(e)}`);
    }
  }
  const body = joinParts(mergeParts(item.baseBody, page.body, theirs.body), picks);
  const allTheirs = picks.length > 0 && picks.every((p) => p === "theirs");
  const title = allTheirs || page.title === item.baseTitle ? theirs.title : page.title;
  const next: Page = { ...page, title, body, ...mergePlace(item, page, theirs), etag: saved ?? theirs.etag };
  const from = saved === null ? theirs : page;
  putPage(next);
  putOutbox({ id, baseEtag: next.etag, baseTitle: from.title, baseBody: from.body, baseFolder: from.folder, basePosition: from.position, rev: item.rev + 1, keep: true });
  emitPage(next, true);
  indexSoon(next);
  scheduleFlush(0);
  notify();
}
