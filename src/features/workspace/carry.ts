/** ドラッグで運ぶ中身と、カーソルに付いてくる札を決める。dragstart の中で呼ぶ */
export function carry(e: DragEvent, type: string, data: string, label: string) {
  if (!e.dataTransfer) return;
  e.dataTransfer.setData(type, data);
  e.dataTransfer.effectAllowed = "move";
  // ブラウザは今の見た目を1枚写すだけなので、写し終えたらすぐ片付ける
  const card = document.createElement("div");
  card.className = "drag-card";
  card.setAttribute("aria-hidden", "true");
  card.append(Object.assign(document.createElement("span"), { textContent: label }));
  document.body.append(card);
  e.dataTransfer.setDragImage(card, 0, 0);
  setTimeout(() => card.remove());
}
