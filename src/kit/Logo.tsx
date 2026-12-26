import logo from "./logo.svg";
import mark from "./logo-mark.svg";

/** 名前入りのロゴ（角を折った一枚の紙）。compact の時、狭い画面では「サ」だけの四角い形に替わる。タブのアイコンは index.html に同じ形で書いてある */
export function Logo({ height, compact }: { height: number; compact?: boolean }) {
  return (
    <picture class="logo">
      {compact && <source media="(max-width: 640px)" srcset={mark} />}
      <img src={logo} alt="サクノ" height={height} draggable={false} />
    </picture>
  );
}
