import { render } from "preact";
import { App } from "./ui/App";
import { boot } from "./lib/store";
import "./styles.css";


render(<App />, document.getElementById("app")!);
void boot();

if ("serviceWorker" in navigator && import.meta.env.PROD && import.meta.env.VITE_DEMO !== "1") {
  addEventListener("load", () => void navigator.serviceWorker.register("/sw.js"));
}
