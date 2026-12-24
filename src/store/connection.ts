import { remoteP } from "./remote";
import type { Remote } from "./remote/types";

/** つながっている保存先。起動して手元のデータを描いた後に決まる */
export let remote: Remote | null = null;

/** 送る時に使う。つながる前に呼ばれたら、通信できなかった時と同じ扱いになる */
export function connected(): Remote {
  if (!remote) throw new Error("サーバーにまだつながっていません");
  return remote;
}

export async function connect(): Promise<Remote> {
  return (remote ??= await remoteP);
}
