"use client";

import { useMemo, useState } from "react";
import { transformSubtitle, type Utility } from "../../lib/subtitle-utilities";

const sample = "1\n00:00:02,500 --> 00:00:04,000\nLast train?\n末班车吗？\n\n2\n00:00:05,100 --> 00:00:07,300\nPlatform four.\n四号站台。";

export function SubtitleUtility({ mode }: { mode: Utility }) {
  const [raw, setRaw] = useState("");
  const [name, setName] = useState("");
  const [offset, setOffset] = useState("500");
  const [join, setJoin] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const shift = mode === "shift-subtitles";
  const accept = mode === "vtt-to-srt" ? ".vtt" : mode === "srt-to-vtt" ? ".srt" : ".srt,.vtt";
  const result = useMemo(() => {
    if (!raw.trim()) return null;
    try { return transformSubtitle(raw, mode, offset ? Number(offset) : NaN, join); }
    catch (e) { return { error: (e as Error).message }; }
  }, [raw, mode, offset, join]);
  const output = result && "text" in result ? result : null;
  function update(text: string, filename = "") {
    setRaw(text);
    setName(filename);
    setError("");
  }
  async function load(file: File) {
    setBusy(true);
    update("", file.name);
    try {
      if (file.size > 5 * 1024 * 1024) throw Error("Choose a file up to 5 MB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!text.trim()) throw Error("The file is empty.");
      update(text, file.name);
    } catch (e) { setError(e instanceof TypeError ? "Save the subtitles as UTF-8 and try again." : (e as Error).message); }
    finally { setBusy(false); }
  }
  function download() {
    if (!output) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([output.text], { type: "text/plain;charset=utf-8" }));
    a.download = (name.replace(/\.[^.]+$/, "") || "subtitles") + (shift ? "-shifted" : "") + "." + output.ext;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return <div className="ss-tool-scope">
    <div className="ss-tool ss-utility">
      <div className="utility-row">
        <label className="ss-translate-picker-button">Choose file
          <input className="ss-file-input" type="file" accept={accept} disabled={busy} onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }} />
        </label>
        <button disabled={busy} onClick={() => update(mode === "vtt-to-srt" ? "WEBVTT\n\n" + sample.replaceAll(",", ".") : sample)}>Try sample</button>
        <span>{name || accept.toUpperCase().replace(",", " / ") + " · UTF-8 · 5 MB max"}</span>
      </div>
      {shift && <label className="utility-row">Offset (ms)
        <input type="number" step="1" value={offset} onChange={e => setOffset(e.target.value)} />
        <span>− earlier · + later</span>
      </label>}
      {mode === "subtitle-to-text" && <label><input type="checkbox" checked={join} onChange={e => setJoin(e.target.checked)} /> Combine lines into one paragraph</label>}
      <div className="utility-grid">
        <label>Original subtitles<textarea disabled={busy} spellCheck={false} value={raw} placeholder="Paste subtitles here or choose a file above" onChange={e => update(e.target.value)} /></label>
        <label>Output preview<textarea readOnly spellCheck={false} value={output?.text ?? ""} placeholder="Your result will appear here" /></label>
      </div>
      <div className="utility-row">
        <button className="ss-primary" disabled={!output} onClick={download}>Download {output?.ext.toUpperCase() ?? (shift ? "subtitles" : mode === "subtitle-to-text" ? "TXT" : mode === "srt-to-vtt" ? "VTT" : "SRT")}</button>
        <button disabled={busy} onClick={() => { update(""); setOffset("500"); setJoin(false); }}>Reset</button>
        <span role="status">{error || (result && "error" in result ? result.error : output ? output.count + " cues · Ready" : "Processed in your browser")}</span>
      </div>
    </div>
  </div>;
}
