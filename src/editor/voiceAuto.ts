/**
 * 音声入力の自動整形。声で「句点」「改行」と言わなくても、自然なところで句読点・改行を入れ、誤変換を直す。
 *
 * 1. すぐに（どの PC でも）: 区切りごとに文末らしければ「。」（問いかけなら「？」）、そうでなければ「、」。
 *    しばらく黙ってから話し始めたら改行。
 * 2. あとから（Chrome の端末内 AI＝Gemini Nano が使える PC だけ）: 1文言い終えるごとに、その段落を AI で清書する
 *    （句読点・同音異義語の誤変換・認識ミス・改行）。AI も端末内で動くので、文字も音声も外に出ない。
 *    清書は1回の「元に戻す」で取り消せる。言葉が大きく変わる清書は採らない。
 */

/** 黙っていたらこの時間（ms）で段落を変える */
export const PARAGRAPH_PAUSE = 5000;

const END_MARK = /[。、．，.,！？!?」』）)\n]$/;
const QUESTION = /(ですか|ますか|でしょうか|ませんか|だろうか|でしたか|ましたか|かな|のか|んですか|ないか)$/;
const SENTENCE_END = /(です|ます|でした|ました|ません|ましょう|でしょう|ください|下さい|だ|た|だった|ない|ね|よ|わ|ぞ|さい|る|う)$/;

/** 区切り（Chrome が確定した1かたまり）の終わりに句読点を補う。もう付いていればそのまま */
export function autoPunctuate(text: string): string {
  if (!text || END_MARK.test(text)) return text;
  if (QUESTION.test(text)) return text + "？";
  if (SENTENCE_END.test(text)) return text + "。";
  return text + "、";
}

/** しばらく黙ってから話し始め、前が文の終わりなら改行する */
export function paragraphBreak(prev: string, pauseMs: number): boolean {
  return pauseMs >= PARAGRAPH_PAUSE && /[。？！!?]$/.test(prev);
}

// ---- AI での清書（Chrome の Prompt API。端末内の Gemini Nano） ----

export type Polisher = { polish(text: string): Promise<string | null> };

type LMSession = { prompt(text: string): Promise<string>; clone(): Promise<LMSession>; destroy(): void };
type LM = {
  availability(o: object): Promise<string>;
  create(o: object): Promise<LMSession>;
};
const LM_OPTS = {
  expectedInputs: [{ type: "text", languages: ["ja"] }],
  expectedOutputs: [{ type: "text", languages: ["ja"] }],
};
const SYSTEM = [
  "あなたは日本語の音声入力の清書係です。ユーザーが送る文は音声認識の結果です。",
  "話した言葉と意味は変えず、次だけを直してください：句読点の位置、同音異義語などの誤変換、明らかな聞き間違い、話題が変わるところの改行。",
  "言葉を足したり、要約したり、敬語を変えたりしないでください。答えは清書した本文だけを返し、説明や引用符は付けないでください。",
].join("\n");

function lm(): LM | null {
  const g = globalThis as { LanguageModel?: LM; navigator?: Navigator };
  if (g.navigator?.webdriver) return null; // 自動操作のブラウザでは試さない
  return g.LanguageModel && typeof g.LanguageModel.availability === "function" ? g.LanguageModel : null;
}

/** available: すぐ使える / downloadable: モデルを入れれば使える（数GB） / unavailable: この PC では使えない */
export async function polishStatus(): Promise<"available" | "downloadable" | "unavailable"> {
  const L = lm();
  if (!L) return "unavailable";
  try {
    const s = await L.availability(LM_OPTS);
    return s === "available" ? "available" : s === "unavailable" ? "unavailable" : "downloadable";
  } catch {
    return "unavailable";
  }
}

let polisherP: Promise<Polisher | null> | null = null;

/**
 * 清書係を用意する（1度だけ作って使い回す）。モデルが未導入なら download=true のときだけ入れる
 * （ダウンロードはボタンを押した直後に呼ぶ必要がある）。
 */
export function getPolisher(download = false): Promise<Polisher | null> {
  if (polisherP) return polisherP;
  const p = (async () => {
    const L = lm();
    if (!L) return null;
    const status = await polishStatus();
    if (status === "unavailable" || (status === "downloadable" && !download)) return null;
    const base = await L.create({ ...LM_OPTS, initialPrompts: [{ role: "system", content: SYSTEM }] });
    return {
      async polish(text: string) {
        const s = await base.clone(); // 毎回まっさらな会話で（前の文に引きずられない）
        try {
          return cleanOutput(await s.prompt(text));
        } catch {
          return null;
        } finally {
          s.destroy();
        }
      },
    } satisfies Polisher;
  })().catch(() => null);
  polisherP = p;
  // 作れなかったら次の機会にもう一度試せるようにする
  void p.then((v) => {
    if (!v && polisherP === p) polisherP = null;
  });
  return p;
}

/** テスト用 */
export function resetPolisher() {
  polisherP = null;
}

function cleanOutput(s: string): string {
  return s
    .trim()
    .replace(/^```\w*\n?|\n?```$/g, "")
    .replace(/^[「"']([\s\S]*)[」"']$/, "$1")
    .trim();
}

const bare = (s: string) => s.replace(/[\s。、．，.,！？!?「」『』（）()・]/g, "");
function bigrams(s: string) {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
  return m;
}

/** 清書が「直し」の範囲に収まっているか（言葉が大きく変わった・増えた・減った清書は採らない） */
export function acceptPolish(orig: string, polished: string | null): polished is string {
  if (!polished || polished === orig) return false;
  const a = bare(orig);
  const b = bare(polished);
  if (!a || !b) return false;
  const ratio = b.length / a.length;
  if (ratio < 0.8 || ratio > 1.25) return false;
  if (a.length < 3) return a === b;
  const A = bigrams(a);
  const B = bigrams(b);
  let common = 0;
  for (const [k, n] of A) common += Math.min(n, B.get(k) ?? 0);
  const dice = (2 * common) / (a.length - 1 + b.length - 1);
  return dice >= 0.5;
}
