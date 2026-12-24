const collator = new Intl.Collator("ja", { numeric: true });
/** 名前を並べる順。数字は数として比べる（「第2回」は「第10回」より前） */
export const byText = (a: string, b: string) => collator.compare(a, b);
