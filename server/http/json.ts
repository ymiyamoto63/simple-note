/** 届いた JSON を項目の集まりとして読む。壊れていたり null や配列だったりしたら空にし、受け取る側は項目の型だけを確かめればよい */
export function jsonFields(text: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? { ...v } : {};
  } catch {
    return {};
  }
}
