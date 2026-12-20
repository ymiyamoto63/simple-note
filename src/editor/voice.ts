import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { parseVoice, toHiragana, toKatakana, type VoiceCommand } from "./voiceCommands";

/**
 * 音声入力。Chrome の端末内音声認識（Web Speech API の processLocally）だけを使い、音声は端末の外に出さない。
 * 端末内で認識できない環境（Android の Chrome、Safari など）ではボタンを出さない
 * （クラウド認識にこっそり切り替わらないよう、processLocally に対応した SpeechRecognition.available が無ければ使わない）。
 * 話している途中の文字は本文に入れず、カーソル位置に薄く重ねて見せるだけ。確定した文だけを本文に入れる。
 */

const LANG = "ja-JP";
const OPTS = { langs: [LANG], processLocally: true };

type RecResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type RecEvent = { resultIndex: number; results: ArrayLike<RecResult> };
type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecCtor = {
  new (): Rec;
  available?: (o: typeof OPTS) => Promise<string>;
  install?: (o: typeof OPTS) => Promise<boolean>;
};

function recognition(): RecCtor | null {
  const R = (globalThis as { SpeechRecognition?: RecCtor }).SpeechRecognition;
  return R && typeof R.available === "function" ? R : null;
}

/** available: 話せる / downloadable: 日本語データを入れれば話せる / insecure: http なので使えない / unavailable: ボタンを出さない */
export type VoiceStatus = "available" | "downloadable" | "insecure" | "unavailable";

export async function voiceStatus(): Promise<VoiceStatus> {
  const R = recognition();
  if (!globalThis.isSecureContext) {
    // http ではマイクを使えず、API 自体が見えないこともある。PC なら https にすれば使えるので、押したときに理由を出す
    return R || !/Android|iPhone|iPad/.test(globalThis.navigator?.userAgent ?? "") ? "insecure" : "unavailable";
  }
  if (!R || globalThis.navigator?.webdriver) return "unavailable"; // 自動操作のブラウザ（ヘッドレス Chromium）は available() でタブごと落ちる
  // 端末内認識の無い Chromium では available() を呼んだだけでタブが落ちる。
  // 呼ぶ前に印を残し、次に開いたとき印が残っていれば（＝前回落ちた）同じブラウザでは二度と呼ばない。ブラウザを更新したらもう一度試す
  const ua = globalThis.navigator?.userAgent ?? "";
  const store = probeStore();
  if (store && store.getItem(PROBE_KEY) === ua) return "unavailable";
  store?.setItem(PROBE_KEY, ua);
  try {
    const s = await R.available!(OPTS);
    return s === "available" ? "available" : s === "unavailable" ? "unavailable" : "downloadable";
  } catch {
    return "unavailable";
  } finally {
    store?.removeItem(PROBE_KEY);
  }
}

const PROBE_KEY = "light-notes-voice-probe";

function probeStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** 日本語の認識データを端末に入れる（最初の1回だけ。ボタンを押したときに呼ぶ） */
export async function installVoice(): Promise<boolean> {
  try {
    return !!(await recognition()?.install?.(OPTS));
  } catch {
    return false;
  }
}

const JA = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。・「」（）！？`;
const jaGap = new RegExp(`(?<=[${JA}])\\s+|\\s+(?=[${JA}])`, "gu");
const word = /[\p{L}\p{N}]/u;
const jaChar = new RegExp(`[${JA}]`, "u");

/** 認識した文を本文に入れる形に整える。日本語の間の空白は詰め、英数字が続くときだけ前に空白を足す */
export function tidyTranscript(text: string, before: string): string {
  const t = text.trim().replace(jaGap, "");
  if (!t) return "";
  const prev = before.slice(-1);
  return prev && word.test(prev) && !jaChar.test(prev) && word.test(t[0]) && !jaChar.test(t[0]) ? " " + t : t;
}

// 証明書を信頼していない https（警告を「詳細設定 → 進む」で越えた状態）では、Chrome は確認も出さずにマイクを断り、
// サイトの設定にもマイクの項目が出ない。いちばん多い原因なので、許可の失敗には必ずこの案内を添える
const CERT_HINT = "アドレス欄に「保護されていない通信」や斜線つきの「https」が出ている場合は、証明書（ca.crt）が信頼されていないため Chrome がマイクを断っています。README の https の手順で CA を入れ、Chrome を開き直してください";
const MIC_BLOCKED = `マイクを使えません。${CERT_HINT}。そうでなければ、アドレス欄左のアイコン →「サイトの設定」でマイクを「許可」にしてください`;
const MIC_SYSTEM = "OS の設定で Chrome のマイクが止められています（Windows: 設定 → プライバシーとセキュリティ → マイク、Mac: システム設定 → プライバシーとセキュリティ → マイク）";

/**
 * 認識を始める前にマイクを開いてすぐ閉じる。端末内認識（processLocally）の Chrome は自分では許可の確認を出さず
 * not-allowed で終わることがあるため、ふつうの getUserMedia で確認を出させ、断られた理由もここで見分ける。
 * 使えれば undefined、使えなければ利用者向けの説明を返す。
 */
export async function askMic(): Promise<string | undefined> {
  const md = globalThis.navigator?.mediaDevices;
  if (!md?.getUserMedia) return undefined; // 確かめられないときは認識に任せる
  try {
    const s = await md.getUserMedia({ audio: true });
    for (const t of s.getTracks()) t.stop();
    return undefined;
  } catch (e) {
    const { name, message } = (e ?? {}) as { name?: string; message?: string };
    if (name === "NotFoundError" || name === "OverconstrainedError") return ERRORS["audio-capture"];
    if (name === "NotReadableError" || /system/i.test(message ?? "")) return MIC_SYSTEM;
    if (name === "NotAllowedError" || name === "SecurityError") return MIC_BLOCKED;
    return `マイクを開けませんでした（${name ?? e}）`;
  }
}

const ERRORS: Record<string, string> = {
  "not-allowed": MIC_BLOCKED,
  "service-not-allowed": MIC_BLOCKED,
  "audio-capture": "マイクが見つかりません",
  "language-not-supported": "この端末では日本語の音声認識が使えません",
};

// 話している途中の文字（本文には入れない）
const setInterim = StateEffect.define<{ pos: number; text: string } | null>();

class InterimWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: InterimWidget) {
    return o.text === this.text;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-voice-interim";
    s.textContent = this.text;
    return s;
  }
  ignoreEvent() {
    return true;
  }
}

const interimField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setInterim)) continue;
      deco = e.value?.text
        ? Decoration.set([Decoration.widget({ widget: new InterimWidget(e.value.text), side: 1 }).range(e.value.pos)])
        : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// 直前に声で入れた文の位置（「変換」「取り消し」の対象）。他の人の変更や手での入力に合わせてずらす
const setLast = StateEffect.define<{ from: number; to: number } | null>();
const lastField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setLast)) return e.value;
    if (!v || !tr.docChanged) return v;
    let touched = false;
    tr.changes.iterChangedRanges((a, b) => {
      if (a < v.to && b > v.from) touched = true;
    });
    return touched ? null : { from: tr.changes.mapPos(v.from, 1), to: tr.changes.mapPos(v.to, -1) };
  },
});

export const voiceInput = [interimField, lastField];

/**
 * 音声入力を始める。確定した文はカーソル位置に入れる（元に戻すで1文ずつ戻せる）。
 * 戻り値を呼ぶと止まる（話しかけの文を確定してから）。止まったら onEnd（エラーで止まったときはその説明つき）。
 * 戻り値に true を渡すと、確定を待たずにその場で捨てる（ページを離れるとき用。onEnd は呼ばない）。
 */
export function startVoice(
  view: EditorView,
  onEnd: (error?: string) => void,
  notify: (message: string) => void = () => {},
): (discard?: boolean) => void {
  const R = recognition();
  if (!R) {
    onEnd("この端末では音声入力が使えません");
    return () => {};
  }
  const rec = new R();
  rec.lang = LANG;
  rec.continuous = true;
  rec.interimResults = true;
  rec.processLocally = true;
  rec.maxAlternatives = 5; // 「変換」で選べる候補
  let stopped = false;
  let error: string | undefined;
  let ended = false;
  let alts: string[] = []; // 直前の文の候補（[0] が入れたもの）
  let altIndex = 0;

  /** 直前に声で入れた文を置き換える（「変換」「カタカナ」「取り消し」） */
  const runCommand = (command: VoiceCommand) => {
    const last = view.state.field(lastField, false);
    if (!last) return notify("直前に声で入れた文が見つかりません");
    const cur = view.state.sliceDoc(last.from, last.to);
    let next: string;
    if (command === "undo") next = "";
    else if (command === "katakana") next = toKatakana(cur);
    else if (command === "hiragana") next = toHiragana(cur);
    else {
      if (alts.length < 2) return notify("ほかの候補がありません");
      altIndex = (altIndex + 1) % alts.length;
      next = alts[altIndex];
    }
    if (next === cur && command !== "undo") return notify(command === "next" ? "ほかの候補がありません" : "変えられる文字がありません");
    view.dispatch({
      changes: { from: last.from, to: last.to, insert: next },
      selection: { anchor: last.from + next.length },
      effects: setLast.of(command === "undo" ? null : { from: last.from, to: last.from + next.length }),
      userEvent: "input.voice",
      scrollIntoView: true,
    });
  };

  rec.onresult = (e) => {
    if (ended) return;
    const finals: RecResult[] = [];
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finals.push(r);
      else interim += r[0].transcript;
    }
    const { state } = view;
    const interimAt = (pos: number) => setInterim.of(interim ? { pos, text: interim.trim() } : null);
    if (!finals.length) return view.dispatch({ effects: interimAt(state.selection.main.head) });

    const sel = state.selection.main;
    const before = state.sliceDoc(Math.max(0, sel.from - 1), sel.from);
    const toText = (t: string) => {
      const p = parseVoice(tidyTranscript(t, before));
      return p.kind === "text" ? p.text : null;
    };
    const parsed = parseVoice(tidyTranscript(finals.map((r) => r[0].transcript).join(""), before));
    if (parsed.kind === "command") {
      view.dispatch({ effects: interimAt(state.selection.main.head) });
      return runCommand(parsed.command);
    }
    const text = parsed.text;
    if (!text) return view.dispatch({ effects: interimAt(sel.head) });
    // 候補は1文で届いたときだけ（言い直しの「変換」用）
    alts = [text];
    altIndex = 0;
    if (finals.length === 1) {
      for (let i = 1; i < finals[0].length; i++) {
        const t = toText(finals[0][i].transcript);
        if (t && !alts.includes(t)) alts.push(t);
      }
    }
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: text },
      selection: { anchor: sel.from + text.length },
      effects: [setLast.of({ from: sel.from, to: sel.from + text.length }), interimAt(sel.from + text.length)],
      userEvent: "input.voice",
      scrollIntoView: true,
    });
  };
  rec.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return; // しばらく黙っていただけ
    stopped = true;
    error = ERRORS[e.error] ?? `音声入力を続けられませんでした（${e.error}）`;
  };
  rec.onend = () => {
    if (ended) return;
    // Chrome は黙っていると自分で止まるので、ボタンで止めるまでは続ける
    if (!stopped) {
      try {
        rec.start();
        return;
      } catch {
        /* 続けられなければ終わる */
      }
    }
    ended = true;
    if (!view.dom.isConnected) return;
    view.dispatch({ effects: setInterim.of(null) });
    onEnd(error);
  };
  let started = false; // マイクの確認が済んで認識を始めたか
  void askMic().then((micError) => {
    if (ended) return;
    if (stopped || micError) {
      // 確認の間に止められた、またはマイクが使えない
      ended = true;
      onEnd(micError);
      return;
    }
    try {
      rec.start();
      started = true;
    } catch {
      ended = true;
      onEnd("音声入力を始められませんでした");
    }
  });
  return (discard) => {
    if (discard) {
      stopped = ended = true;
      if (started) rec.abort();
      return;
    }
    if (stopped) return;
    stopped = true;
    if (started) rec.stop(); // 話しかけの文を確定してから onend が来る
  };
}
