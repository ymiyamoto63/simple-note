/**
 * 音声入力の言葉のコマンド。
 * - 文の中で言える記号: 「句点」→。「読点」→、「改行」（言い終わりの「開業」も）→改行「新しい段落」→空行「疑問符」→？「感嘆符」→！
 *   「かぎかっこ」→「 「かぎかっこ閉じ」→」 「かっこ」→（ 「かっこ閉じ」→）
 * - それだけを言ったとき: 「まる」→。「てん」→、「はてな」→？「びっくり」→！
 *   「変換」→直前に入れた文を別の候補に、「カタカナ」「ひらがな」→直前の文をカタカナ／ひらがなに、「取り消し」→直前の文を消す
 * ふだんの言葉とぶつかりにくい言い方だけを文の中で拾い、短くぶつかりやすいもの（まる・てん）は単独のときだけ。
 */

export type VoiceCommand = "next" | "katakana" | "hiragana" | "undo";
export type Parsed = { kind: "text"; text: string } | { kind: "command"; command: VoiceCommand };

// 「かっこいい」「かっこよく」は記号にしない
const KAKKO = "(?:かっこ|カッコ|括弧)(?!いい|イイ|よ|わる|悪|良)";
const KAGI = `(?:かぎ|カギ|鍵)${KAKKO}`;
const CLOSE = "(?:閉じ|とじ|トジ|閉じる)";

// 長い言い方から順に当てる（「かぎかっこ閉じ」を「かぎかっこ」より先に）
const INLINE: [RegExp, string][] = [
  [new RegExp(`${KAGI}${CLOSE}`, "g"), "」"],
  [new RegExp(KAGI, "g"), "「"],
  [new RegExp(`${KAKKO}${CLOSE}`, "g"), "）"],
  [new RegExp(KAKKO, "g"), "（"],
  [/新しい段落|改段落/g, "\n\n"],
  [/改行|かいぎょう|カイギョウ|新しい行/g, "\n"],
  // 「改行」は同じ読みの「開業」と認識されやすい。ふだんの「開業」とぶつけないよう、言い終わり（単独を含む）のときだけ改行にする
  [/開業(?=[。、．.\s]*$)/g, "\n"],
  [/句点/g, "。"],
  [/読点/g, "、"],
  [/疑問符/g, "？"],
  [/感嘆符/g, "！"],
];

const BEFORE_CMD = new RegExp(`[。、](?=${INLINE.map(([re]) => `(?:${re.source})`).join("|")})`, "g");

const ALONE: Record<string, string> = {
  まる: "。",
  丸: "。",
  マル: "。",
  てん: "、",
  点: "、",
  テン: "、",
  はてな: "？",
  ハテナ: "？",
  びっくり: "！",
  ビックリ: "！",
};

const COMMANDS: [RegExp, VoiceCommand][] = [
  [/^(?:変換|へんかん|次の候補|別の候補)$/, "next"],
  [/^(?:カタカナ|かたかな|片仮名)(?:に(?:変換)?(?:して)?)?$/, "katakana"],
  [/^(?:ひらがな|平仮名|ヒラガナ)(?:に(?:変換)?(?:して)?)?$/, "hiragana"],
  [/^(?:取り消し|取り消す|とりけし|元に戻す|もとに戻す)$/, "undo"],
];

/** 認識した文（整形済み）をコマンドか入れる文に分ける */
export function parseVoice(text: string): Parsed {
  // 認識が勝手に付けた句点や空白は外して、コマンドだけを言ったかを見る
  const bare = text.replace(/[\s。、．.,！？!?]+/g, "");
  for (const [re, command] of COMMANDS) if (re.test(bare)) return { kind: "command", command };
  if (bare in ALONE) return { kind: "text", text: ALONE[bare] };
  // 記号のコマンドの直前に認識が付けた句読点は重ねない（「今日は。改行」→「今日は\n」）
  let out = text.replace(BEFORE_CMD, "");
  for (const [re, s] of INLINE) out = out.replace(re, s);
  out = out.replace(/\n[。、．.\s]+$/, "\n"); // 「改行。」と句点まで付いてきたら外す
  return { kind: "text", text: out };
}

/** ひらがな→カタカナ（それ以外はそのまま） */
export const toKatakana = (s: string) => s.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
/** カタカナ→ひらがな（漢字は読みが分からないのでそのまま） */
export const toHiragana = (s: string) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
