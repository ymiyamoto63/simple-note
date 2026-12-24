/**
 * コードブロック（``` や ~~~）の行か。先頭の行から順に渡す。閉じるのは、開いた時と同じ記号で同じ長さ以上の行だけ。
 * 1行で終わる ```これ``` は行内のコードなので、開いたとはみなさない
 */
export function fenceScanner() {
  let open = "";
  return (line: string): boolean => {
    const [, mark = "", rest = ""] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (open) {
      if (mark[0] === open[0] && mark.length >= open.length && !rest.trim()) open = "";
      return true;
    }
    if (!mark || (mark[0] === "`" && rest.includes("`"))) return false;
    open = mark;
    return true;
  };
}

/** text の終わりが、まだ閉じていないコードブロックの中か */
export function endsInFence(text: string): boolean {
  const lines = text.split("\n");
  const inside = fenceScanner();
  let last = "";
  let open = false;
  for (last of lines) open = inside(last);
  // 閉じた行そのものも「コードブロックの行」なので、次の行がどう見えるかで決める
  return open && inside("");
}
