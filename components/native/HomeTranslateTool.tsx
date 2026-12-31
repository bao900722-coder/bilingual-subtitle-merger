"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount } from "../AccountArea";
import { track } from "../../lib/shipsite-events";
import { saveTranslationDraft, takeTranslationDraft } from "../../lib/translation-draft";
import { SubtitleFilePicker } from "./SubtitleFilePicker";

const LANGUAGES = [
  "English", "Spanish", "French", "German", "Portuguese (Brazil)", "Italian",
  "Dutch", "Japanese", "Korean", "Chinese (Simplified)", "Arabic", "Hindi",
  "Indonesian", "Vietnamese", "Thai", "Turkish", "Polish", "Russian",
];
const SAMPLE = "1\n00:00:01,000 --> 00:00:03,000\nWelcome to the studio.\n\n2\n00:00:04,000 --> 00:00:06,000\nWe start recording now.\n";
const RETURN_TO = "/?mode=translate#merge";

export function HomeTranslateTool({ active, returnTo = RETURN_TO }: { active: boolean; returnTo?: string }) {
  const account = useAccount();
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState("English");
  const [state, setState] = useState<"idle" | "working" | "done">("idle");
  const [gate, setGate] = useState<"login" | "plans" | null>(null);
  const [error, setError] = useState("");
  const [draftFailed, setDraftFailed] = useState(false);
  const [result, setResult] = useState<{ url: string; name: string; cues: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const resultUrl = useRef("");
  const restored = useRef(false);

  useEffect(() => {
    if (!active || restored.current) return;
    restored.current = true;
    void takeTranslationDraft().then(draft => {
      if (draft) { setFile(draft.file); setLanguage(draft.language); }
    });
  }, [active]);
  useEffect(() => () => { if (resultUrl.current) URL.revokeObjectURL(resultUrl.current); }, []);

  const chooseFile = (next: File | null) => {
    setError("");
    setGate(null);
    setDraftFailed(false);
    setState("idle");
    setResult(null);
    if (resultUrl.current) { URL.revokeObjectURL(resultUrl.current); resultUrl.current = ""; }
    if (next && (!/\.(srt|vtt)$/i.test(next.name) || next.size > 100 * 1024 * 1024)) {
      setFile(null);
      setError("Choose an SRT or VTT file under 100 MB.");
      if (input.current) input.current.value = "";
      return;
    }
    setFile(next);
    if (next) track("translate_file_selected", { source: "home" });
  };
  const sample = () => {
    if (input.current) input.current.value = "";
    chooseFile(new File([SAMPLE], "sample.srt", { type: "text/plain" }));
  };
  const navigateWithDraft = async (destination: string) => {
    if (!file) return;
    if (!await saveTranslationDraft(file, language)) {
      setDraftFailed(true);
      return;
    }
    window.location.assign(destination);
  };
  const run = async () => {
    if (!file || state === "working") return;
    setError("");
    setGate(null);
    if (account.status === "loading") return;
    if (account.status === "signed-out") {
      setGate("login");
      track("cta_click", { action: "translation_sign_in" });
      return;
    }
    setState("working");
    try {
      // Check eligibility before sending subtitle contents to the server.
      const profile = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (!profile.ok) { setGate("login"); setState("idle"); return; }
      const me = await profile.json() as { subscription?: boolean; translationTest?: boolean };
      if (!me.subscription && !me.translationTest) {
        setGate("plans");
        setState("idle");
        track("paywall_shown", { source: "home_translation" });
        return;
      }
      setResult(null);
      track("task_start", { tool: "ai_translation" });
      const text = await file.text();
      const response = await fetch("/api/translate", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, targetLang: language }),
      });
      const data = await response.json() as { content?: string; format?: string; cues?: number; error?: string };
      if (!response.ok || typeof data.content !== "string") {
        if (response.status === 401) setGate("login");
        else if (response.status === 402) setGate("plans");
        else setError(data.error === "file_too_large" ? "This file exceeds your plan's size limit." :
          data.error === "parse_failed" ? "We could not read this subtitle file. Check its format and try again." :
          "Translation could not finish. Please try again.");
        track("task_error", { tool: "ai_translation" });
        setState("idle");
        return;
      }
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
      const url = URL.createObjectURL(new Blob([data.content], { type: "text/plain;charset=utf-8" }));
      resultUrl.current = url;
      setResult({ url, name: file.name.replace(/\.(srt|vtt)$/i, "") + ".bilingual." + (data.format || "srt"), cues: data.cues ?? 0 });
      setState("done");
      track("task_complete", { tool: "ai_translation" });
    } catch {
      setState("idle");
      setError("Connection failed. Please try again.");
      track("task_error", { tool: "ai_translation" });
    }
  };
  const destination = gate === "login" ? "/api/auth/google/start?returnTo=" + encodeURIComponent(returnTo) : "/pricing/#translate";
  return (
    <section className="ss-home-translate" aria-labelledby="home-translate-title">
      <h2 id="home-translate-title">Translate one subtitle file</h2>
      <p className="ss-translate-intro">AI writes the second language and keeps the original timing. Download both languages in one file.</p>
      <div className="ss-translate-fields">
        <div className="ss-field">
          <label htmlFor="home-translate-file">1. Subtitle file</label>
          <SubtitleFilePicker inputRef={input} id="home-translate-file" fileName={file?.name}
            disabled={state === "working"} onChange={chooseFile} />
          <button type="button" className="ss-translate-sample" onClick={sample} disabled={state === "working"}>Use sample subtitles</button>
        </div>
        <div className="ss-field">
          <label htmlFor="home-translate-language">2. Target language</label>
          <select id="home-translate-language" className="ss-tool-select" value={language} disabled={state === "working"}
            onChange={event => { setLanguage(event.target.value); setGate(null); setError(""); }}>
            {LANGUAGES.map(lang => <option key={lang}>{lang}</option>)}
          </select>
        </div>
      </div>
      <button type="button" className="ss-primary ss-translate-action" disabled={!file || state === "working" || account.status === "loading"} onClick={() => void run()}>
        {state === "working" ? "Translating…" : "Translate with AI"}
      </button>
      <p className="ss-translate-note">Translation uses your account's allowance. Subtitle text is sent to the AI provider when you translate.</p>
      {gate && <div className="ss-translate-gate" role="status">
        <p>{gate === "login" ? "Sign in to check your translation access. Your file will stay on this device." : "AI translation requires an eligible plan. Your file will stay on this device."}</p>
        <button type="button" className="ss-translate-sample" onClick={() => void navigateWithDraft(destination)}>
          {gate === "login" ? "Sign in with Google" : "View plans"}
        </button>
        {draftFailed && <p>Could not save the file on this device. <a href={destination}>Continue and select it again</a>.</p>}
      </div>}
      {error && <p className="ss-tool-error" role="alert">{error}</p>}
      {result && <div className="ss-result" role="status">
        <p>{result.cues} subtitle cues translated.</p>
        <a className="ss-primary" href={result.url} download={result.name}>Download bilingual file</a>
      </div>}
    </section>
  );
}
