import { useRef, useState } from "preact/hooks";
import type { Member } from "../../../shared/types";
import { errorText } from "../../kit/errorText";
import { toast } from "../../kit/toast";
import { saveAvatar } from "../../store";
import { Avatar } from "./Avatar";
import { squareImage } from "./avatarImage";

/** プロファイル画像の付け替え。選ぶとすぐ保存する */
export function AvatarPicker({ me }: { me: Member }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (file: File | null) => {
    setBusy(true);
    setError("");
    try {
      await saveAvatar(file && (await squareImage(file)));
      toast(file ? "画像を変えました" : "画像を外しました");
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <div class="avatar-picker">
      <Avatar of={me} size={72} />
      <div>
        <div class="field-actions">
          <button class="plain-button" type="button" disabled={busy} onClick={() => input.current?.click()}>
            {me.avatar ? "画像を変える" : "画像を選ぶ"}
          </button>
          {me.avatar && (
            <button class="plain-button" type="button" disabled={busy} onClick={() => void save(null)}>
              画像を外す
            </button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="プロファイル画像"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = ""; // 同じ画像を選び直しても動くように
            if (file) void save(file);
          }}
        />
        {error ? (
          <p class="field-error" role="alert">
            {error}
          </p>
        ) : (
          <p class="muted">写真の中央を丸く切り抜いて使います。</p>
        )}
      </div>
    </div>
  );
}
