import { useEffect, useState } from "preact/hooks";
import { getTick, subscribe } from "./index";

/** ストアが変わったら再描画する */
export function useStore(getSnapshot = getTick) {
  const [, set] = useState(getSnapshot);
  useEffect(() => {
    const update = () => set(getSnapshot());
    const unsubscribe = subscribe(update);
    update();
    return unsubscribe;
  }, [getSnapshot]);
}
