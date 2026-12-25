import { useState } from "preact/hooks";
import type { Member } from "../../../shared/types";

/** 丸いプロファイル画像。無い時や読めない時（オフラインなど）は、名前の1文字目を出す。名前は必ず隣に書くので、読み上げには出さない */
export function Avatar({ of: m, size }: { of: Pick<Member, "name" | "avatar">; size: number }) {
  const [broken, setBroken] = useState("");
  return (
    <span class="avatar" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.45)}px` }} aria-hidden="true">
      {/* 画像が無かった頃に控えたプロファイルには、avatar の項目が無い */}
      {m.avatar && m.avatar !== broken ? <img src={m.avatar} alt="" onError={() => setBroken(m.avatar)} /> : [...m.name.trim()][0]}
    </span>
  );
}
