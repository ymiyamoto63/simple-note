import { render } from "preact";
import { App } from "./app/App";
import { boot, hasUnsent, state } from "./store";
import { moveToHttps } from "./kit/https";
import { loadFont } from "./kit/font";
import { followOtherTabs } from "./kit/theme";
import { watchMissingParts } from "./kit/version";
import { CrashGuard } from "./app/Crash";
import { watchErrors } from "./app/watchErrors";
import "./app/styles.css";

followOtherTabs();
watchMissingParts();
watchErrors();
loadFont();
const root = document.getElementById("app");
if (!root) throw new Error("index.html に #app がありません");
render(
  <CrashGuard>
    <App />
  </CrashGuard>,
  root,
);
void boot().then(() => {
  if (import.meta.env.PROD && import.meta.env.VITE_DEMO !== "1") void moveToHttps(state.me, () => hasUnsent() || state.saveState === "pending");
});

if ("serviceWorker" in navigator && import.meta.env.PROD && import.meta.env.VITE_DEMO !== "1") {
  addEventListener("load", () => void navigator.serviceWorker.register("/sw.js"));
}
