import type { Page } from "../../shared/types";
import { isUploading } from "../features/files/domain/uploads";
import { errorText } from "../kit/errorText";
import * as idb from "../kit/idb";
import { nameOf } from "../kit/util";
import { merge3 } from "../note/merge";
import { connected, remote } from "./connection";
import { indexSoon } from "./indexing";
import { sendKept } from "./kept";
import { type SaveResult, ServerError } from "./remote/types";
import { removeDocs } from "./search";
import { dropSeen } from "./seen";
import { type OutboxItem, appToast, dropOutbox, emitPage, hasUnsent, notify, pageChanged, putOutbox, putPage, state } from "./state";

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
  if (state.workspaceChanges.size || [...state.outbox.values()].some((o) => !o.conflict)) scheduleFlush(0);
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
  if (retry || state.workspaceChanges.size || items.some((o) => !o.conflict && !o.error)) scheduleFlush(failingSince ? 5000 : SAVE_DELAY);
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
  if (!state.workspaceChanges.size) return pages;
  return [...pages, { id: "workspaces", title: "ワークスペースの追加・削除", reason: failingSince ? "サーバーにつながりません。つながると自動で送ります" : "送信中", canOpen: false, stuck: false }];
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
 * 同じ行がぶつかった時の選択。どちらを選んでも負けた側も履歴に残る。
 * 「相手の版」を選んだ時は、自分の版を一度保存してから相手の版で上書きし、両方を履歴に残す。
 */
export async function chooseVersion(id: string, which: "mine" | "theirs") {
  const item = state.outbox.get(id);
  const page = state.pages.get(id);
  if (!item?.conflict || !page) return;
  let theirs = item.conflict;
  if (which === "mine") {
    putOutbox({ id, baseEtag: theirs.etag, baseTitle: theirs.title, baseBody: theirs.body, baseFolder: theirs.folder, basePosition: theirs.position, rev: item.rev + 1 });
    putPage({ ...page, ...mergePlace(item, page, theirs), etag: theirs.etag });
    scheduleFlush(0);
  } else {
    let r: SaveResult | null = null;
    try {
      r = await connected().save(page, theirs.etag);
      // 選んでいる間に、また書き換えられていたら新しい方に合わせる
      for (let i = 0; i < 3 && !r.ok; i++) {
        theirs = r.current ?? { ...theirs, etag: null };
        r = await connected().save(page, theirs.etag);
      }
    } catch (e) {
      // 自分の版を履歴に残せないうちは、捨てずに選び直してもらう（大きすぎて受け付けられない時だけは残せない）
      if (!(e instanceof ServerError) || !e.refused) return appToast(`まだ選べませんでした。${errorText(e)}`);
    }
    const back: Page = { ...theirs, etag: r && r.ok ? r.etag : theirs.etag };
    putPage(back);
    if (r && r.ok) putOutbox({ id, baseEtag: r.etag, baseTitle: page.title, baseBody: page.body, baseFolder: page.folder, basePosition: page.position, rev: 1, keep: true });
    else dropOutbox(id);
    emitPage(back, true);
    indexSoon(back);
    scheduleFlush(0);
  }
  notify();
}
