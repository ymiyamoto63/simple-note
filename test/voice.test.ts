// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { startVoice, tidyTranscript, voiceInput, voiceStatus } from "../src/editor/voice";
import { PARAGRAPH_PAUSE, type Polisher } from "../src/editor/voiceAuto";

class FakeRec {
  static last: FakeRec;
  static status = "available";
  static available = vi.fn(async () => FakeRec.status);
  static install = vi.fn(async () => true);
  lang = "";
  continuous = false;
  interimResults = false;
  processLocally = false;
  starts = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRec.last = this;
  }
  start() {
    this.starts++;
  }
  stop() {
    this.onend?.();
  }
  abort() {}
  /** 確定した1文を、候補つきで届ける */
  sayFinal(...alts: string[]) {
    const r = Object.assign(alts.map((transcript) => ({ transcript })), { isFinal: true });
    this.onresult?.({ resultIndex: 0, results: [r] });
  }
  say(...parts: [string, boolean][]) {
    this.onresult?.({ resultIndex: 0, results: parts.map(([t, isFinal]) => ({ isFinal, 0: { transcript: t } })) });
  }
}

function editor(doc: string, cursor = doc.length) {
  const parent = document.createElement("div");
  document.body.append(parent);
  return new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: cursor }, extensions: [voiceInput] }) });
}

// happy-dom は navigator.webdriver が true なので、普通のブラウザとして扱う
beforeEach(() => {
  vi.spyOn(navigator, "webdriver", "get").mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("音声入力", () => {
  it("日本語の間の空白を詰め、英数字が続くときだけ空白を足す", () => {
    expect(tidyTranscript(" 今日 は 晴れ です ", "")).toBe("今日は晴れです");
    expect(tidyTranscript("Teams で 会議", "")).toBe("Teamsで会議");
    expect(tidyTranscript("hello world", "abc")).toBe(" hello world");
    expect(tidyTranscript("こんにちは", "abc")).toBe("こんにちは");
    expect(tidyTranscript("  ", "a")).toBe("");
  });

  it("端末内で認識できないときはボタンを出さない（クラウド認識しかない Chrome でも）", async () => {
    vi.stubGlobal("isSecureContext", true);
    expect(await voiceStatus()).toBe("unavailable");
    vi.stubGlobal("webkitSpeechRecognition", class {});
    expect(await voiceStatus()).toBe("unavailable");
    vi.stubGlobal("SpeechRecognition", FakeRec);
    FakeRec.status = "unavailable";
    expect(await voiceStatus()).toBe("unavailable");
    FakeRec.status = "downloadable";
    expect(await voiceStatus()).toBe("downloadable");
    FakeRec.status = "available";
    expect(await voiceStatus()).toBe("available");
    expect(FakeRec.available).toHaveBeenCalledWith({ langs: ["ja-JP"], processLocally: true });
  });

  it("前回 available() でタブが落ちたブラウザ・自動操作のブラウザでは呼ばない", async () => {
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("SpeechRecognition", FakeRec);
    FakeRec.status = "available";
    FakeRec.available.mockClear();
    // 確認中に落ちると印が残る
    localStorage.setItem("light-notes-voice-probe", navigator.userAgent);
    expect(await voiceStatus()).toBe("unavailable");
    expect(FakeRec.available).not.toHaveBeenCalled();
    // ブラウザが更新されたらもう一度試し、終われば印を消す
    localStorage.setItem("light-notes-voice-probe", "古いブラウザ");
    expect(await voiceStatus()).toBe("available");
    expect(localStorage.getItem("light-notes-voice-probe")).toBeNull();
    vi.spyOn(navigator, "webdriver", "get").mockReturnValue(true);
    FakeRec.available.mockClear();
    expect(await voiceStatus()).toBe("unavailable");
    expect(FakeRec.available).not.toHaveBeenCalled();
  });

  it("http では使えないことを伝える", async () => {
    vi.stubGlobal("isSecureContext", false);
    vi.stubGlobal("SpeechRecognition", FakeRec);
    expect(await voiceStatus()).toBe("insecure");
  });

  it("話し途中の文字は本文に入れず、確定した文だけカーソル位置に入れる", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRec);
    const view = editor("前後", 1);
    const onEnd = vi.fn();
    const stop = startVoice(view, onEnd);
    const rec = FakeRec.last;
    await vi.waitFor(() => expect(rec.starts).toBe(1));
    expect(rec.processLocally).toBe(true);
    expect(rec.lang).toBe("ja-JP");

    rec.say(["今日は", false]);
    expect(view.state.doc.toString()).toBe("前後");
    expect(view.dom.querySelector(".cm-voice-interim")?.textContent).toBe("今日は");

    rec.say(["今日は 晴れ", true]);
    expect(view.state.doc.toString()).toBe("前今日は晴れ、後");
    expect(view.state.selection.main.head).toBe(7);
    expect(view.dom.querySelector(".cm-voice-interim")).toBeNull();

    // 黙って自動で止まっても、ボタンで止めるまでは続ける
    rec.onend?.();
    expect(rec.starts).toBe(2);
    expect(onEnd).not.toHaveBeenCalled();

    stop();
    expect(onEnd).toHaveBeenCalledWith(undefined);
  });

  it("認識がマイクを断られたら止めて理由を伝える", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRec);
    const view = editor("");
    const onEnd = vi.fn();
    startVoice(view, onEnd);
    await vi.waitFor(() => expect(FakeRec.last.starts).toBe(1));
    FakeRec.last.onerror?.({ error: "not-allowed" });
    FakeRec.last.onend?.();
    expect(FakeRec.last.starts).toBe(1);
    expect(onEnd.mock.calls[0][0]).toMatch(/証明書/);
  });

  function stubMic(impl: () => Promise<unknown>) {
    const getUserMedia = vi.fn(impl);
    vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia } });
    return getUserMedia;
  }
  const domErr = (name: string, message = "") => Object.assign(new Error(message), { name });

  it("認識の前にふつうのマイク確認を出し、すぐ閉じる", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRec);
    const track = { stop: vi.fn() };
    const gum = stubMic(async () => ({ getTracks: () => [track] }));
    startVoice(editor(""), vi.fn());
    await vi.waitFor(() => expect(FakeRec.last.starts).toBe(1));
    expect(gum).toHaveBeenCalledWith({ audio: true });
    expect(track.stop).toHaveBeenCalled();
  });

  it("マイクを断られたら認識を始めず、原因ごとに案内する", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRec);
    const cases: [Error, RegExp][] = [
      [domErr("NotAllowedError", "Permission denied"), /証明書.*サイトの設定/],
      [domErr("NotAllowedError", "Permission denied by system"), /OS の設定/],
      [domErr("NotFoundError"), /マイクが見つかりません/],
    ];
    for (const [err, msg] of cases) {
      stubMic(async () => {
        throw err;
      });
      const onEnd = vi.fn();
      startVoice(editor(""), onEnd);
      await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
      expect(onEnd.mock.calls[0][0]).toMatch(msg);
      expect(FakeRec.last.starts).toBe(0);
    }
  });

  it("マイクの確認中に止めたら、認識を始めずに終わる", async () => {
    vi.stubGlobal("SpeechRecognition", FakeRec);
    let allow!: (v: unknown) => void;
    stubMic(() => new Promise((r) => (allow = r)));
    const onEnd = vi.fn();
    const stop = startVoice(editor(""), onEnd);
    stop();
    allow({ getTracks: () => [] });
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledWith(undefined));
    expect(FakeRec.last.starts).toBe(0);
  });

  describe("声のコマンド", () => {
    async function listen(doc = "", cursor = doc.length) {
      vi.stubGlobal("SpeechRecognition", FakeRec);
      const view = editor(doc, cursor);
      const notify = vi.fn();
      startVoice(view, vi.fn(), notify);
      await vi.waitFor(() => expect(FakeRec.last.starts).toBe(1));
      return { view, rec: FakeRec.last, notify, text: () => view.state.doc.toString() };
    }

    it("句読点・改行を声で入れる", async () => {
      const { rec, text } = await listen();
      rec.sayFinal("今日は晴れ 読点 明日は雨 句点 改行");
      rec.sayFinal("まる");
      expect(text()).toBe("今日は晴れ、明日は雨。\n。");
      expect(rec.maxAlternatives).toBeGreaterThan(1);
    });

    it("「変換」で直前の文を次の候補に置き換え、一周したら元に戻る", async () => {
      const { rec, text, notify } = await listen("メモ：");
      rec.sayFinal("機械学習", "器械学習", "機械学習");
      expect(text()).toBe("メモ：機械学習、");
      rec.sayFinal("変換");
      expect(text()).toBe("メモ：器械学習、");
      rec.sayFinal("変換");
      expect(text()).toBe("メモ：機械学習、");
      rec.sayFinal("ほかの話");
      rec.sayFinal("変換");
      expect(notify).toHaveBeenCalledWith("ほかの候補がありません");
    });

    it("「カタカナ」「ひらがな」「取り消し」は直前の文だけに効く", async () => {
      const { rec, text, view } = await listen("前。");
      rec.sayFinal("ぷりんたー");
      rec.sayFinal("カタカナに変換");
      expect(text()).toBe("前。プリンター、");
      rec.sayFinal("ひらがな");
      expect(text()).toBe("前。ぷりんたー、");
      rec.sayFinal("取り消し");
      expect(text()).toBe("前。");
      expect(view.state.selection.main.head).toBe(2);
    });

    it("手で直した文には「変換」が効かない", async () => {
      const { rec, view, notify } = await listen();
      rec.sayFinal("あいう", "アイウ");
      view.dispatch({ changes: { from: 1, to: 2, insert: "X" } });
      rec.sayFinal("変換");
      expect(view.state.doc.toString()).toBe("あXう。");
      expect(notify).toHaveBeenCalledWith("直前に声で入れた文が見つかりません");
    });
  });

  describe("自動の句読点・改行・清書", () => {
    async function listen(doc = "", polisher: Polisher | null = null) {
      vi.stubGlobal("SpeechRecognition", FakeRec);
      const view = editor(doc);
      const onEnd = vi.fn();
      const stop = startVoice(view, onEnd, vi.fn(), Promise.resolve(polisher));
      await vi.waitFor(() => expect(FakeRec.last.starts).toBe(1));
      return { view, rec: FakeRec.last, stop, onEnd, text: () => view.state.doc.toString() };
    }

    it("区切りごとに句読点を補い、言い終えたら最後の「、」を「。」にする", async () => {
      const { rec, text, stop } = await listen();
      rec.sayFinal("明日の会議は");
      rec.sayFinal("10時からです");
      rec.sayFinal("場所は会議室ですか");
      rec.sayFinal("資料の準備");
      expect(text()).toBe("明日の会議は、10時からです。場所は会議室ですか？資料の準備、");
      stop();
      expect(text()).toBe("明日の会議は、10時からです。場所は会議室ですか？資料の準備。");
    });

    it("しばらく黙ってから話し始めたら改行する", async () => {
      const now = vi.spyOn(Date, "now");
      const { rec, text } = await listen();
      now.mockReturnValue(1_000);
      rec.sayFinal("一つ目の話です");
      now.mockReturnValue(1_000 + PARAGRAPH_PAUSE + 100);
      rec.say(["次", false]);
      rec.sayFinal("次の話です");
      now.mockReturnValue(1_000 + PARAGRAPH_PAUSE + 600);
      rec.sayFinal("続きです");
      expect(text()).toBe("一つ目の話です。\n次の話です。続きです。");
      now.mockRestore();
    });

    it("文を言い終えたら、段落を端末内 AI で清書する（誤変換・句読点）", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const polish = vi.fn(async (t: string) => t.replace("機会", "機械").replace("、です", "です"));
      const { rec, text } = await listen("", { polish });
      rec.sayFinal("機会学習の");
      rec.sayFinal("話です");
      expect(text()).toBe("機会学習の、話です。");
      await vi.advanceTimersByTimeAsync(1500);
      vi.useRealTimers();
      await vi.waitFor(() => expect(text()).toBe("機械学習の、話です。"));
      expect(polish).toHaveBeenCalledWith("機会学習の、話です。");
    });

    it("清書の間に手で直された段落や、言葉が大きく変わる清書は採らない", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let release!: (v: string) => void;
      const { rec, text, view } = await listen("", { polish: () => new Promise((r) => (release = r)) });
      rec.sayFinal("今日は晴れです");
      await vi.advanceTimersByTimeAsync(1500);
      view.dispatch({ changes: { from: 0, to: 2, insert: "明日" } });
      release("今日は快晴です。");
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 10));
      expect(text()).toBe("明日は晴れです。");

      const { rec: rec2, text: text2 } = await listen("", { polish: async () => "全く別の文章になってしまいました。" });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      rec2.sayFinal("今日は晴れです");
      await vi.advanceTimersByTimeAsync(1500);
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 10));
      expect(text2()).toBe("今日は晴れです。");
    });
  });
});
