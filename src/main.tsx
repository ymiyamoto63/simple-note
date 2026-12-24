import { render } from "preact";
import { App } from "./ui/App";
import { boot, state } from "./lib/store";
import { moveToHttps } from "./lib/https";
import { loadFont } from "./lib/font";
import { followOtherTabs } from "./lib/theme";
import { watchMissingParts } from "./lib/version";
import { CrashGuard } from "./ui/Crash";
import "./styles.css";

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
