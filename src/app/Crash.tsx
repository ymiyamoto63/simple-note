import { Component, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { copyText } from "../kit/clipboard";
import { switchVersion } from "../kit/version";

/** 表示中にエラーが起きた時、真っ白にせず、書いた内容を取り出せるようにする */
export class CrashGuard extends Component<{ body?: () => string | undefined; children: ComponentChildren }, { error: unknown }> {
  state = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error("不明なエラー") };
  }
  componentDidCatch(error: unknown) {
    reportError(error); // コンソールに出し、サーバーの記録にも送る（watchErrors.ts）
  }
  render() {
    return this.state.error ? <Crash error={this.state.error} body={this.props.body?.()} /> : this.props.children;
  }
}

function Crash({ error, body }: { error: unknown; body?: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div class="crash" role="alert">
      <h1>うまく表示できませんでした</h1>
      <p>書いた内容はこのブラウザに残っています。再読み込みしても直らない時は、下のエラーを管理者に知らせてください。</p>
      <div class="crash-actions">
        <button class="primary" onClick={() => void switchVersion()}>
          再読み込み
        </button>
        {body !== undefined && <button onClick={() => void copyText(body).then(setCopied)}>{copied === null ? "本文をコピー" : copied ? "コピーしました" : "コピーできませんでした"}</button>}
        <button onClick={() => location.assign("/")}>ホームへ</button>
      </div>
      <pre>{String((error as Error)?.message ?? error)}</pre>
    </div>
  );
}
