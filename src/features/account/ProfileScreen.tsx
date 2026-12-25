import { state } from "../../store";
import { AvatarPicker } from "./AvatarPicker";
import { ProfileForm } from "./ProfileForm";
import { SignedIn } from "./SignedIn";

/** 自分のプロファイルとログイン。右上のアイコンから開く */
export function ProfileScreen() {
  const me = state.account;
  if (!me) return null;
  return (
    <div class="home settings">
      <h1>プロファイル</h1>
      <section>
        <AvatarPicker me={me} />
        <ProfileForm key={me.id} me={me} />
      </section>
      {import.meta.env.VITE_DEMO !== "1" && (
        <section>
          <h2>ログイン</h2>
          <SignedIn me={me} />
        </section>
      )}
    </div>
  );
}
