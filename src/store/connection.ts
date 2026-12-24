import { remoteP } from "./remote";
import type { Remote } from "./remote/types";

/** つながっている保存先。起動して手元のデータを描いた後に決まる */
export let remote: Remote;

export async function connect(): Promise<Remote> {
  return (remote ??= await remoteP);
}
