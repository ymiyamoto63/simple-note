import { render } from "preact";
import { App } from "./app/App";
import { boot, state } from "./store";
import { moveToHttps } from "./kit/https";
import { loadFont } from "./kit/font";
import { followOtherTabs } from "./kit/theme";
import { watchMissingParts } from "./kit/version";
import { CrashGuard } from "./app/Crash";
import "./app/styles.css";

followOtherTabs();
watchMissingParts();
loadFont();
render(
  <CrashGuard>
    <App />
  </CrashGuard>,
  document.getElementById("app")!,
);
void boot().then(() => {
  if (import.meta.env.PROD && import.meta.env.VITE_DEMO !== "1") void moveToHttps(state.me, () => state.outbox.size > 0 || state.saveState === "pending");
});

if ("serviceWorker" in navigator && import.meta.env.PROD && import.meta.env.VITE_DEMO !== "1") {
  addEventListener("load", () => void navigator.serviceWorker.register("/sw.js"));
}
