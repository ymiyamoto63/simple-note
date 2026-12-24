/**
 * 以前の画面のための項目。サーバーを更新しても、開いたままのタブと、Service Worker が控えた画面は、次に開き直すまで以前のまま動く。
 * 以前の画面は、itemId が無いページを「まだ保存していない」とみなして削除を送らず、email が無いと「編集中」の表示で止まる。
 * 全員の画面が新しくなったら、このファイルと使っている所を消してよい（今の画面はどちらも読まない）
 */
export const oldPage = <T extends { id: string }>(p: T) => ({ ...p, itemId: p.id });
export const oldEditor = (e: { name: string; at: number }) => ({ ...e, email: e.name });
