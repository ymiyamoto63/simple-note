import type { Remote } from "./types";

// デモ版はブラウザ内のモック、本番は社内サーバー
export const remoteP: Promise<Remote> =
  import.meta.env.VITE_DEMO === "1" ? import("../../demo/mockRemote").then((m) => m.mockRemote) : import("./server").then((m) => m.serverRemote);
