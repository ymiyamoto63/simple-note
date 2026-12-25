import { useState } from "preact/hooks";
import { errorText } from "../../kit/errorText";

/** サーバーに頼む操作の、待っている間（busy）と、断られた理由（error）を持つ */
export function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await what();
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return { busy, error, run };
}
