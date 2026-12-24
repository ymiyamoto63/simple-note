/**
 * 日本語の変換に使われたキーか。変換を決める Enter や取り消す Esc で、画面の操作まで動かさないために見る。
 * Safari は変換を決める Enter を isComposing: false で送るので、keyCode の 229 も見る
 */
export const isImeKey = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229;
