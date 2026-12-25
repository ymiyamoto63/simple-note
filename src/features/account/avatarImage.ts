/** 送る画像の大きさ（四方）。一番大きく出す所の倍で、細かい画面でもぼやけない */
const SIZE = 256;

/** 選んだ写真の中央を正方形に切り抜いて縮める。大きな写真のまま送らないので、一覧に並べても軽い */
export async function squareImage(file: Blob): Promise<Blob> {
  const photo = await createImageBitmap(file).catch(() => null);
  if (!photo) throw new Error("この画像は読めませんでした。PNG か JPEG の画像を選んでください");
  const side = Math.min(photo.width, photo.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext("2d");
  if (g) {
    g.imageSmoothingQuality = "high";
    g.drawImage(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  }
  photo.close();
  // WebP で書き出せないブラウザは、自動で PNG になる
  const image = g && (await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/webp", 0.9)));
  if (!image) throw new Error("画像を縮められませんでした。別の画像でお試しください");
  return image;
}
