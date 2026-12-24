// 新規ノートの初期本文: 1行目に作成日時を入れる（例: 2026-12-20 11:17）
const pad = (n: number) => String(n).padStart(2, "0");

export const stampOf = (now = new Date()) =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

/** 新規ノートの本文。日時の下に空行を1つ置き、そこから書き始める */
export const newNoteBody = (now = new Date()) => `${stampOf(now)}\n\n`;

/** 空か、作成日時だけの本文（まだ何も書いていない）。テンプレートの候補やタイトルへのフォーカスに使う */
export const isBlankNote = (body: string) => /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})?\s*$/.test(body);
