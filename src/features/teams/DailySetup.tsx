import { useState } from "preact/hooks";
import { copilotUrl } from "../copilot/promptPage";
import { handToCopilot } from "../copilot/window";
import { DAILY_PROMPT } from "./domain/daily";

/** 出た会議の議事録を、Copilot に毎朝まとめてもらう設定の手順。くり返すのは Copilot で、このアプリは通信しない */
export function DailySetup() {
  const [sent, setSent] = useState<"ok" | "failed" | null>(null);
  return (
    <details class="copilot-panel">
      <summary>毎朝まとめて作る（はじめに1回だけ設定）</summary>
      <ol>
        <li>
          文をコピーして、Copilot に貼って送ります。
          <div class="copilot-row">
            <button class="primary" onClick={() => void handToCopilot(DAILY_PROMPT, copilotUrl()).then((ok) => setSent(ok ? "ok" : "failed"))}>
              コピーして Copilot を開く
            </button>
          </div>
          {sent && <p role="status">{sent === "ok" ? "コピーしました。Copilot の入力欄に貼り付けて送信してください。" : "クリップボードに入れられませんでした。もう一度押してください。"}</p>}
        </li>
        <li>前の営業日からの会議が、正しくまとまっているかを確かめます。</li>
        <li>送った文にマウスを重ねて「スケジュール」のボタンを押し、平日の朝にくり返すように設定します。</li>
        <li>次の朝からは、Copilot に届いた答えをコピーして、下の欄に貼るだけです。</li>
      </ol>
      <p class="muted">くり返しの設定には Microsoft 365 Copilot のライセンスが要ります。ボタンが無い時は、必要な時に同じ文を送れば使えます。</p>
    </details>
  );
}
