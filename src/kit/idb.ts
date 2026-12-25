// IndexedDB は「保存専用」。画面はすべてメモリ上のデータから描くので、ここは読み込み時と書き込み時にしか使わない。
const DB_NAME = "light-notes-v3"; // v3: 保存先を社内サーバーに変えた
const STORES = ["pages", "outbox", "kv"] as const;
type Store = (typeof STORES)[number];

// IndexedDB が使えない環境（プライベートブラウズ、制限された iframe 等）ではメモリだけで動かす
let dbp: Promise<IDBDatabase | null> | null = null;
function open(): Promise<IDBDatabase | null> {
  if (!dbp) {
    dbp = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("pages", { keyPath: "id" });
        db.createObjectStore("outbox", { keyPath: "id" });
        db.createObjectStore("kv");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(() => null);
  }
  return dbp;
}

const wrap = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function getAll<T>(store: Store): Promise<T[]> {
  const db = await open();
  if (!db) return [];
  return wrap(db.transaction(store).objectStore(store).getAll() as IDBRequest<T[]>).catch(() => []);
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return wrap(db.transaction("kv").objectStore("kv").get(key) as IDBRequest<T | undefined>).catch(() => undefined);
}

// 書き込みはまとめて1トランザクションで流す（打鍵ごとの書き込みを間引く）
type Op = { store: Store; key: string; value?: unknown; del?: boolean };
const pending = new Map<string, Op>();
let timer: ReturnType<typeof setTimeout> | null = null;

function schedule() {
  if (closed) pending.clear();
  if (timer) return;
  timer = setTimeout(flush, 150);
}

export async function flush() {
  timer = null;
  if (!pending.size) return;
  const ops = [...pending.values()];
  pending.clear();
  const db = await open();
  if (!db) return;
  const tx = db.transaction(STORES, "readwrite");
  for (const op of ops) {
    const s = tx.objectStore(op.store);
    if (op.del) s.delete(op.key);
    else if (op.store === "kv") s.put(op.value, op.key);
    else s.put(op.value);
  }
  // 自動の確定は、書き込みの返事をこの画面が受け取った後になる。閉じる・開き直す間際（pagehide）でも残るように、待たずに確定する
  tx.commit();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  }).catch((e) => reportError(new Error(`この端末に保存できませんでした: ${String(e)}`)));
}

export function put(store: Store, key: string, value: unknown) {
  pending.set(`${store}:${key}`, { store, key, value });
  schedule();
}

export function del(store: Store, key: string) {
  pending.set(`${store}:${key}`, { store, key, del: true });
  schedule();
}

/** この端末の控えをすべて消す。行き違いに届いた分がまた入らないよう、開き直すまで何も書かない */
let closed = false;
export async function clear() {
  closed = true;
  pending.clear();
  const db = await open();
  if (!db) return;
  const tx = db.transaction(STORES, "readwrite");
  for (const s of STORES) tx.objectStore(s).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const kvSet = (key: string, value: unknown) => put("kv", key, value);

addEventListener("pagehide", () => void flush());
