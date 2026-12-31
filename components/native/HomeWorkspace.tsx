"use client";

import { useEffect, useState } from "react";
import { MergeTool } from "./MergeTool";
import { HomeTranslateTool } from "./HomeTranslateTool";
import type { UiStrings } from "../../lib/ui-strings";
import type { PaywallOffer } from "../Paywall";
import { track } from "../../lib/shipsite-events";

type Mode = "merge" | "translate";

export function HomeWorkspace({ t, offer }: { t: UiStrings; offer: PaywallOffer }) {
  const [mode, setMode] = useState<Mode>("merge");
  useEffect(() => {
    const sync = () => setMode(new URLSearchParams(window.location.search).get("mode") === "translate" ? "translate" : "merge");
    const openTranslate = () => {
      setMode("translate");
      const url = new URL(window.location.href);
      url.searchParams.set("mode", "translate");
      url.hash = "merge";
      window.history.replaceState(null, "", url);
      track("subtitle_mode_selected", { mode: "translate" });
    };
    sync();
    window.addEventListener("popstate", sync);
    window.addEventListener("subtitle:translate", openTranslate);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("subtitle:translate", openTranslate);
    };
  }, []);
  const choose = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    const url = new URL(window.location.href);
    if (next === "translate") url.searchParams.set("mode", "translate");
    else url.searchParams.delete("mode");
    window.history.replaceState(null, "", url);
    track("subtitle_mode_selected", { mode: next });
  };
  return (
    <div className="ss-home-workspace">
      <div className="ss-mode-switch" role="group" aria-label="Subtitle tools">
        <button type="button" aria-pressed={mode === "merge"} onClick={() => choose("merge")}>Merge subtitles</button>
        <button type="button" aria-pressed={mode === "translate"} onClick={() => choose("translate")}>AI Translate</button>
      </div>
      <div hidden={mode !== "merge"}><MergeTool t={t} offer={offer} demoSlot=".ss-tool-demo-slot" /></div>
      <div hidden={mode !== "translate"}><HomeTranslateTool active={mode === "translate"} /></div>
    </div>
  );
}
