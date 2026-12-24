import { useState } from "preact/hooks";
import { rememberMine } from "../store";
import { colleagueEdits, resetDemo } from "./mockRemote";
import { WELCOME_ID } from "./samples";

const LINES = [
  "- 佐藤：この件、明日の朝までに確認しておきます",
  "- 佐藤：数字を最新に更新しました（12/19 時点）",
  "- 佐藤：関連資料を共有フォルダに置きました",
  "- [ ] 佐藤：来週の定例で再確認",
];

/** デモ専用の帯。同僚の編集を再現して、リアルタイム配信と「編集中」表示を見せる */
export function DemoBar({ pageId }: { pageId: string | null }) {
  const [n, setN] = useState(0);
  const [note, setNote] = useState("");
  return (
    <div class="demo-bar">
      <span class="demo-label">デモ版：データはこの端末にだけ保存されます</span>
      <button
        class="demo-btn"
        onClick={() => {
          // ホームで押すと、自分が書いた「はじめに」を佐藤さんが更新する（🔔 のお知らせを見せる）
          const target = pageId ?? WELCOME_ID;
          if (!pageId) rememberMine(WELCOME_ID);
          colleagueEdits(target, LINES[n % LINES.length] ?? "");
          setN(n + 1);
          setNote(pageId ? "佐藤さんが末尾に追記中…" : "佐藤さんが「はじめに」を更新しました。右上の 🔔 を見てください");
          setTimeout(() => setNote(""), 2500);
        }}
      >
        同僚の編集を再現
      </button>
      <button
        class="demo-btn ghost-btn"
        onClick={() => {
          resetDemo();
          location.hash = "";
          location.reload();
        }}
      >
        最初に戻す
      </button>
      {note && <span class="demo-note">{note}</span>}
    </div>
  );
}
