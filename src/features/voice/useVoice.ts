import { useEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { EditorView } from "@codemirror/view";
import { toast } from "../../kit/toast";
import type { VoiceStatus } from "./editor/voice";

/** 音声入力の部品。エディタと一緒に後から読み込まれる */
type VoiceMod = Pick<typeof import("../../editor"), "voiceStatus" | "installVoice" | "startVoice" | "getPolisher" | "polishStatus">;

const AI_KEY = "light-notes-voice-ai"; // "1": AI の清書を有効にした / "0": 案内を見て断った（または閉じた）

/**
 * 音声入力の AI 清書（Chrome の端末内 AI）。モデルが入っていればそのまま使い、未導入なら1度だけ案内して、
 * 押されたらダウンロードする（ダウンロードはボタンを押した直後でないと始められない）。
 */
function voicePolisher(mod: VoiceMod) {
  const choice = localStorage.getItem(AI_KEY);
  const p = mod.getPolisher(choice === "1");
  if (choice === null) {
    void mod.polishStatus().then((s) => {
      if (s !== "downloadable") return;
      localStorage.setItem(AI_KEY, "0");
      toast(
        "端末内の AI で、誤変換や句読点・改行を自動で整えられます（初回だけ数GBを PC に入れます。文字も音声も外に出ません）",
        {
          label: "有効にする",
          run: () => {
            localStorage.setItem(AI_KEY, "1");
            toast("AI を PC に入れています。終わると次の音声入力から自動で整えます");
            void mod.getPolisher(true).then((ok) => !ok && toast("この PC では AI を用意できませんでした"));
          },
        },
        12000,
      );
    });
  }
  return p;
}

/** 音声入力の開始・停止。stop はページを離れる時に呼ぶ */
export function useVoice(mod: VoiceMod | null, view: RefObject<EditorView | null>) {
  // 音声入力（端末内で認識できるときだけボタンを出す）
  const [voice, setVoice] = useState<VoiceStatus>("unavailable");
  const [listening, setListening] = useState(false);
  const stopVoice = useRef<((discard?: boolean) => void) | null>(null);
  useEffect(() => {
    if (mod) void mod.voiceStatus().then(setVoice);
  }, [mod]);
  const toggleVoice = () => {
    const v = view.current;
    if (!mod || !v) return;
    if (stopVoice.current) return stopVoice.current();
    if (voice === "insecure") return toast("音声入力は https で開いたときだけ使えます（管理者向けの説明は README にあります）");
    if (voice === "downloadable") {
      toast("日本語の音声認識データを端末に入れています（初回だけ）…");
      void mod.installVoice().then(async (ok) => {
        const next = ok ? await mod.voiceStatus() : "downloadable";
        setVoice(next);
        toast(next === "available" ? "準備ができました。もう一度 🎤 を押すと話せます" : "認識データを入れられませんでした。しばらくしてからもう一度お試しください");
      });
      return;
    }
    v.focus();
    setListening(true);
    stopVoice.current = mod.startVoice(
      v,
      (err) => {
        stopVoice.current = null;
        setListening(false);
        if (err) toast(err);
      },
      voicePolisher(mod),
    );
  };
  // Ctrl/Cmd+Shift+Space で開始・停止、話している間は Esc でも止まる
  useEffect(() => {
    if (voice === "unavailable") return;
    const onKey = (e: KeyboardEvent) => {
      const start = (e.metaKey || e.ctrlKey) && e.shiftKey && e.code === "Space";
      if (!start && !(e.key === "Escape" && stopVoice.current)) return;
      e.preventDefault();
      if (!e.repeat) toggleVoice();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const stop = () => {
    stopVoice.current?.(true);
    stopVoice.current = null;
    setListening(false);
  };
  return { status: voice, listening, toggle: toggleVoice, stop };
}
