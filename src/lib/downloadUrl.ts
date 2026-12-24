/**
 * 添付を保存する時の URL。サーバーでの名前は中身から作った英数字なので、リンクの表示名をファイル名として渡す。
 * 表示名を変えていても開けるよう、拡張子は添付のものにそろえる（サーバーでも確かめる）
 */
export function downloadUrl(href: string, label: string) {
  const name = label.trim();
  return name && /^\/f\/[^?#]+$/.test(href) ? `${href}?name=${encodeURIComponent(name)}` : href;
}
