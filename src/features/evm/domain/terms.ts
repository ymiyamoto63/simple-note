import type { Metrics } from "./evm";

/** EVM の用語の説明。表の上の説明集・マウスを載せた時の文・使い方の画面のどれも、ここから出す */
export type TermKey = Exclude<keyof Metrics, "done">;
export type Term = {
  key: TermKey;
  /** 帯で略語の下に出す、短い呼び名 */
  name: string;
  full: string;
  mean: string;
  calc: string;
  /** TERM_EXAMPLE の数字を当てはめた式 */
  example: string;
  /** 数字の見方。無ければ空 */
  hint: string;
};

export const TERM_INTRO = "EVM（Earned Value Management）は、計画・進み・かかった工数を同じ単位でくらべて、遅れと超過に早く気付くための方法です。「金額」で見ている時は、工数を金額に読み替えます。";
/** 例の数字。すべての用語で同じ作業を使う */
export const TERM_EXAMPLE = { bac: 10, pv: 8, ev: 5, ac: 6 };
export const TERM_EXAMPLE_TEXT = "例は、計画 10 人時の作業です。基準日までに 8 人時分が終わる計画でしたが、進捗は 50% で、6 人時かかっています。";

export const TERM_GROUPS: { name: string; terms: Term[] }[] = [
  {
    name: "もとになる数字",
    terms: [
      { key: "bac", name: "計画の合計", full: "完成時総予算（Budget at Completion）", mean: "全部の作業を終えるまでの計画工数", calc: "計画工数の合計", example: "10", hint: "" },
      { key: "pv", name: "計画では", full: "計画価値（Planned Value）", mean: "基準日までに終わっているはずの分", calc: "計画工数 × 基準日までの営業日 ÷ 期間の営業日", example: "8", hint: "" },
      { key: "ev", name: "終わった分", full: "出来高（Earned Value）", mean: "実際に終わった分を、計画工数で表した値", calc: "計画工数 × 進捗", example: "10 × 50% = 5", hint: "" },
      { key: "ac", name: "かかった分", full: "実コスト（Actual Cost）", mean: "実際にかかった工数", calc: "実績工数の合計", example: "6", hint: "" },
    ],
  },
  {
    name: "今の状態",
    terms: [
      { key: "sv", name: "進み・遅れ", full: "スケジュール差異（Schedule Variance）", mean: "計画より、どれだけ多く、または少なく終わったか", calc: "EV − PV", example: "5 − 8 = −3", hint: "マイナスは遅れ" },
      { key: "cv", name: "余り・超過", full: "コスト差異（Cost Variance）", mean: "終わった分に対して、工数がどれだけ余ったか、超えたか", calc: "EV − AC", example: "5 − 6 = −1", hint: "マイナスは超過" },
      { key: "spi", name: "進み具合", full: "スケジュール効率指数（Schedule Performance Index）", mean: "計画に対する進みの割合", calc: "EV ÷ PV", example: "5 ÷ 8 = 0.63", hint: "1 より小さいと遅れ。1.00 未満に △、0.90 未満に ▼ が付く" },
      { key: "cpi", name: "工数の効率", full: "コスト効率指数（Cost Performance Index）", mean: "かけた工数に対する、終わった分の割合", calc: "EV ÷ AC", example: "5 ÷ 6 = 0.83", hint: "1 より小さいと、進んだ分より多くかかっている。印は SPI と同じ" },
    ],
  },
  {
    name: "この先の見込み",
    terms: [
      { key: "eac", name: "完成時の見込み", full: "完成時総コスト見積り（Estimate at Completion）", mean: "今の効率のまま続けた時の、完成までの総量", calc: "BAC ÷ CPI", example: "10 ÷ 0.83 = 12", hint: "BAC より大きいと、計画を超える見込み" },
      { key: "etc", name: "残りの見込み", full: "残作業コスト見積り（Estimate to Complete）", mean: "完成までに、あとどれだけかかるか", calc: "EAC − AC", example: "12 − 6 = 6", hint: "" },
      { key: "vac", name: "完成時の差", full: "完成時差異（Variance at Completion）", mean: "計画の合計と、完成時の見込みの差", calc: "BAC − EAC", example: "10 − 12 = −2", hint: "マイナスは、計画を超える見込み" },
      { key: "tcpi", name: "必要な効率", full: "残作業効率指数（To-Complete Performance Index）", mean: "計画の合計に収めるために、この先必要な効率", calc: "(BAC − EV) ÷ (BAC − AC)", example: "(10 − 5) ÷ (10 − 6) = 1.25", hint: "1 より大きいほど、計画に収めるのが難しい" },
    ],
  },
];

const byKey = new Map(TERM_GROUPS.flatMap((g) => g.terms).map((t) => [t.key, t]));
export const termName = (k: TermKey) => byKey.get(k)?.name ?? "";
/** マウスを載せた時の1文 */
export function termTitle(k: TermKey) {
  const t = byKey.get(k);
  return t ? [t.calc, t.mean, t.hint].filter(Boolean).join("。") : "";
}
