import { navigate } from "../../kit/router";

/** 「ノートに質問する」を開く。検索欄に打った文を、そのまま質問にする */
let pending = "";
const EVENT = "ask-notes";
export function askNotes(question = "") {
  pending = question;
  navigate("/ask");
  dispatchEvent(new Event(EVENT));
}
export function takeQuestion() {
  const q = pending;
  pending = "";
  return q;
}
export function onAsk(fn: () => void) {
  addEventListener(EVENT, fn);
  return () => removeEventListener(EVENT, fn);
}
