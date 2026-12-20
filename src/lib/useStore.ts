import { useEffect, useState } from "preact/hooks";
import { getTick, subscribe } from "./store";

/** ストアが変わったら再描画する */
export function useStore() {
  const [, set] = useState(getTick());
  useEffect(() => subscribe(() => set(getTick())), []);
}
