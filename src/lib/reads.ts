import type { ReadAsk } from "../../shared/types";
import { peopleOf, sameName } from "./people";
import { remoteP } from "./remote";
import { notify, onReadsChanged, people, state, usedNames } from "./store";

/** 読んだ確認。サーバーが持つ一覧の写しで、変わった合図が来るたびに取り直す */
let asks = new Map<string, ReadAsk>();
export const readAsk = (pageId: string) => asks.get(pageId);

let loading: Promise<void> | null = null;
let again = false;
function load() {
  if (loading) return void (again = true);
  loading = remoteP
    .then((r) => r.reads())
    .then((list) => {
      asks = new Map(list.map((a) => [a.pageId, a]));
      notify();
    })
    .catch(() => {}) // つながらない時は、次の合図で取り直す
    .finally(() => {
      loading = null;
      if (again) load();
      again = false;
    });
}
onReadsChanged(load);

const has = (names: string[], me: string) => names.some((n) => sameName(n, me));
export const isAsked = (a: ReadAsk, me = state.me) => has(a.names, me);
export const hasRead = (a: ReadAsk, me = state.me) => has(a.reads.map((r) => r.name), me);
export const notYet = (a: ReadAsk) => a.names.filter((n) => !hasRead(a, n));
/** 自分がまだ押していないページ */
export const toRead = () => [...asks.values()].filter((a) => state.pages.has(a.pageId) && isAsked(a) && !hasRead(a));

export async function askRead(pageId: string, names: string[] | null) {
  await (await remoteP).askRead(pageId, names);
  load();
}
export async function markRead(pageId: string, on: boolean) {
  await (await remoteP).markRead(pageId, on);
  load();
}
/** 頼む相手の候補（自分以外の、このアプリで書いたことのある人） */
export async function readCandidates(): Promise<string[]> {
  return peopleOf([...people(), ...(await usedNames())].map((updatedBy) => ({ updatedBy }))).filter((n) => !sameName(n, state.me));
}
