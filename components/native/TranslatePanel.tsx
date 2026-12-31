"use client";
// The AI-translation lane of the merge tool, wired to POST /api/translate.
// A signed-in visitor on an active paid plan gets the file input, the target
// language and the merged bilingual download; everyone else — every visitor
// while the site launches free-first — sees the free-merger-only note and the
// way to the pricing page. No sign-in or checkout control is ever rendered
// here: the panel reads the session state, it never offers to create one.
import { useEffect, useRef, useState } from "react";
import { Section } from "../Layout";
import { formatMessage, type UiStrings } from "../../lib/ui-strings";
import { SubtitleFilePicker } from "./SubtitleFilePicker";

const TARGET_LANGS = [
  "English", "Spanish", "French", "German", "Portuguese (Brazil)", "Italian",
  "Dutch", "Japanese", "Korean", "Chinese (Simplified)", "Arabic", "Hindi",
  "Indonesian", "Vietnamese", "Thai", "Turkish", "Polish", "Russian",
];

type Me = { signedIn?: boolean; plan?: string; subscription?: boolean; translationTest?: boolean };
type RunState = "idle" | "working" | "done" | "error";

export function TranslatePanel({ t }: { t: UiStrings }) {
  const [me, setMe] = useState<Me | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [lang, setLang] = useState(TARGET_LANGS[0]);
  const [state, setState] = useState<RunState>("idle");
  const [cues, setCues] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [isPack, setIsPack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);
  const urlRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectFile = (next: File | null) => {
    setFile(next);
    setError(null);
    setState("idle");
    setDownload(null);
  };

  const useSample = () => {
    if (inputRef.current) inputRef.current.value = "";
    selectFile(new File([
      "1\n00:00:01,000 --> 00:00:03,000\nWelcome to the studio.\n\n2\n00:00:04,000 --> 00:00:06,000\nWe start recording now.\n"
    ], "sample.srt", { type: "text/plain" }));
  };

  // The account state alone decides which face this panel shows; an anonymous
  // visitor (or a failed probe) is simply a free visitor.
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : { signedIn: false }))
      .then((data) => {
        if (alive) setMe(data);
      })
      .catch(() => {
        if (alive) setMe({ signedIn: false });
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const paid = Boolean(me?.signedIn && (me.translationTest || (me.subscription && me.plan && me.plan !== "free")));

  const run = async () => {
    if (!file) {
      setState("error");
      setError(t.translateErrInvalid);
      return;
    }
    setState("working");
    setError(null);
    setDownload(null);
    const text = await file.text();
    try {
      const res = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ text, fileName: file.name, targetLang: lang }),
      });
      const data = await res.json().catch(() => ({}) as Record<string, never>);
      if (!res.ok || typeof (data as { content?: unknown }).content !== "string") {
        const code = (data as { error?: string }).error ?? "translation_failed";
        const messages: Record<string, string> = {
          auth_required: t.translateErrAuthRequired,
          quota_exceeded: t.translateErrQuotaExceeded,
          file_too_large: formatMessage(t.translateErrFileTooLarge, {
            limit: `${Math.round(Number((data as { max_file_bytes?: number }).max_file_bytes ?? 52428800) / 1048576)} MB`,
          }),
          translation_not_configured: t.translateErrNotConfigured,
          parse_failed: t.translateErrInvalid,
          translation_failed: t.translateErrFailed,
        };
        setState("error");
        setError(messages[code] ?? t.translateErrFailed);
        return;
      }
      const ok = data as { content: string; format: string; cues: number; remaining: number; pack?: boolean };
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob([ok.content], { type: "text/plain;charset=utf-8" }));
      urlRef.current = url;
      const base = file.name.replace(/\.(srt|vtt)$/i, "");
      setDownload({ url, name: `${base}.bilingual.${ok.format}` });
      setCues(ok.cues);
      setRemaining(ok.remaining);
      setIsPack(Boolean(ok.pack));
      setState("done");
    } catch {
      setState("error");
      setError(t.translateErrFailed);
    }
  };

  return (
    <Section id="translate" title={t.translateTitle} lead={t.translateLead}>
      {me === null ? null : !paid ? (
        <>
          <p>{t.translateFreeNote}</p>
          <p>
            <a href="/pricing/">{t.translateSeePlans}</a>
          </p>
        </>
      ) : (
        <div className="ss-run">
          {me.translationTest && !me.subscription ? (
            <p className="ss-translate-note">{t.translateTestAccess}</p>
          ) : null}
          <p className="ss-translate-steps">{t.translateSteps}</p>
          <div className="ss-field">
            <label htmlFor="translate-file">{t.translateFileLabel}</label>
            <SubtitleFilePicker inputRef={inputRef} id="translate-file" fileName={file?.name}
              disabled={state === "working"} onChange={selectFile} />
            <button type="button" className="ss-translate-sample" onClick={useSample} disabled={state === "working"}>{t.translateSample}</button>
          </div>
          <div className="ss-field">
            <label htmlFor="translate-lang">{t.translateLangLabel}</label>
            <select
              id="translate-lang"
              className="ss-tool-select"
              value={lang}
              disabled={state === "working"}
              onChange={(event) => setLang(event.target.value)}
            >
              {TARGET_LANGS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="ss-primary" onClick={run} disabled={!file || state === "working"}>
            {t.translateRun}
          </button>
          <p className="ss-translate-note">{t.translatePrivacy}</p>
          {state === "working" ? (
            <div className="ss-run-progress" role="status">
              <span className="ss-stage">{t.translateWorking.replace("{count}", "…")}</span>
              <div className="ss-progress" aria-hidden="true" />
            </div>
          ) : null}
          {error ? (
            <p className="ss-tool-error" role="alert">
              {error}
            </p>
          ) : null}
          {state === "done" && download ? (
            <div className="ss-result">
              <p className="ss-result-title">
                {formatMessage(isPack ? t.translateDonePack : t.translateDone, {
                  count: cues,
                  remaining,
                })}
              </p>
              <a className="ss-primary" href={download.url} download={download.name}>
                {t.translateDownload}
              </a>
            </div>
          ) : null}
        </div>
      )}
    </Section>
  );
}
