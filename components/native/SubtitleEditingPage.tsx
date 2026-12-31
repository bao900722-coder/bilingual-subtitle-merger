"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import { strToU8, zipSync } from "fflate";

import { HeroTool } from "../Layout";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { RelatedSubtitleTools } from "./RelatedSubtitleTools";
import type { NativeRouteProps } from "./registry";
import { cleanSubtitles, duplicateSubtitles, splitSubtitles } from "../../lib/subtitle-editing";

type CleanResult = ReturnType<typeof cleanSubtitles>;
type DuplicateResult = ReturnType<typeof duplicateSubtitles>;
type DuplicateMatch = DuplicateResult["matches"][number];

type CleanOptions = {
  htmlTags: boolean;
  assTags: boolean;
  extraSpaces: boolean;
  soundCues: boolean;
  speakerLabels: boolean;
};

type SplitOptions =
  | { mode: "cut"; cuts: number[]; zero?: boolean }
  | { mode: "equal"; parts: number; zero?: boolean }
  | { mode: "count"; perPart: number; zero?: boolean };

type ToolMode = "cleaner" | "duplicates" | "splitter";

const DEFAULT_CLEAN_OPTIONS: CleanOptions = {
  htmlTags: true,
  assTags: true,
  extraSpaces: true,
  soundCues: false,
  speakerLabels: false,
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_SHOWN_CHANGES = 200;
const SRT_MIME = "application/x-subrip;charset=utf-8";
const ZIP_MIME = "application/zip";

const countCues = (srt: string) => (srt.match(/-->/g) ?? []).length;

const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const toMessage = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : "Something went wrong while processing the subtitles.";

const parseCutPoints = (input: string): number[] => {
  const tokens = input.split(/[\s,;]+/).filter(Boolean);
  const cuts: number[] = [];
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) {
      throw new Error(
        `"${token}" is not a valid cut point. Enter whole milliseconds, for example 30000 for 30 seconds.`
      );
    }
    cuts.push(Number(token));
  }
  return Array.from(new Set(cuts)).sort((a, b) => a - b);
};

const TOOL_META: Record<
  ToolMode,
  {
    id: string;
    name: string;
    title: ReactNode;
    intro: string;
    inputLabel: string;
    runLabel: string;
    example: string;
    steps: string[];
    faqs: { q: string; a: string }[];
  }
> = {
  cleaner: {
    id: "subtitle-cleaner",
    name: "Subtitle Cleaner",
    title: (
      <>
        Subtitle Cleaner <span>— clean SRT subtitles online</span>
      </>
    ),
    intro:
      "Remove HTML tags, ASS override tags, extra spaces, sound-cue notes and speaker labels from SRT subtitles. Everything runs locally in your browser.",
    inputLabel: "Paste SRT subtitles to clean",
    runLabel: "Clean subtitles",
    example: `1
00:00:01,000 --> 00:00:03,500
<i>Hello,   and welcome.</i>

2
00:00:04,000 --> 00:00:06,000
{\an8}[DRAMATIC MUSIC]

3
00:00:06,500 --> 00:00:09,200
MAN:   This  tool cleans your subtitles.

4
00:00:09,500 --> 00:00:12,000
Enjoy the show!`,
    steps: [
      "Paste your SRT subtitles into the text box, or upload a UTF-8 encoded .srt file (up to 5 MB).",
      "Pick the cleanup rules to apply: HTML tags, ASS tags, extra spaces, sound cues and speaker labels.",
      "Press “Clean subtitles” and check the per-cue change list to see exactly what was edited.",
      "Download the cleaned .srt file, or copy the preview output.",
    ],
    faqs: [
      {
        q: "Will cleaning change my timecodes?",
        a: "No. Only cue text is edited, so every timecode stays exactly as it is.",
      },
      {
        q: "What counts as a sound cue?",
        a: "Annotations that describe sound instead of dialogue, such as [MUSIC], [APPLAUSE] or (door slams).",
      },
      {
        q: "What counts as a speaker label?",
        a: "Name prefixes at the start of a cue, such as MAN: or SARAH:, that identify who is speaking.",
      },
      {
        q: "Which formats are supported?",
        a: "The cleaner works on SRT text. HTML markup such as <i> and ASS override tags such as {\\an8} that appear inside cues can be stripped with the matching options.",
      },
    ],
  },
  duplicates: {
    id: "subtitle-duplicate-remover",
    name: "Duplicate Subtitle Remover",
    title: (
      <>
        Duplicate Subtitle Remover <span>— find and merge repeated SRT cues</span>
      </>
    ),
    intro:
      "Detect repeated SRT cues that appear back to back, merge each duplicate group into a single subtitle, and keep any group you want unchanged.",
    inputLabel: "Paste SRT subtitles to check for duplicates",
    runLabel: "Find duplicates",
    example: `1
00:00:01,000 --> 00:00:03,000
Stay on target.

2
00:00:03,400 --> 00:00:05,200
Stay on target.

3
00:00:06,000 --> 00:00:08,000
Almost there.

4
00:00:08,100 --> 00:00:10,000
Almost there.

5
00:00:14,000 --> 00:00:16,000
Almost there.`,
    steps: [
      "Paste your SRT subtitles or upload a UTF-8 encoded .srt file (up to 5 MB).",
      "Set the maximum gap in milliseconds between repeated cues, then press “Find duplicates”.",
      "Review each duplicate group and tick “Keep this group” for any repetition that is intentional.",
      "Download the deduplicated .srt file.",
    ],
    faqs: [
      {
        q: "How are duplicates detected?",
        a: "Cues whose text matches and that sit within the maximum gap of each other are grouped as duplicates.",
      },
      {
        q: "What happens to a group when it is merged?",
        a: "Each duplicate group collapses into one cue in the output. If a repetition is intentional, tick “Keep this group” and every cue in it is preserved.",
      },
      {
        q: "Why are identical lines like song lyrics flagged?",
        a: "Repeated choruses look exactly like accidental duplicates. Use the keep toggle on those groups before downloading.",
      },
      {
        q: "Is my subtitle file uploaded anywhere?",
        a: "No. Parsing, matching and exporting all happen locally in your browser.",
      },
    ],
  },
  splitter: {
    id: "subtitle-splitter",
    name: "Subtitle Splitter",
    title: (
      <>
        Subtitle Splitter <span>— split SRT files into parts</span>
      </>
    ),
    intro:
      "Split a long SRT file into several parts at exact cut times, into equal parts, or by a fixed number of cues per part — with optional re-zeroed timecodes.",
    inputLabel: "Paste SRT subtitles to split",
    runLabel: "Split subtitles",
    example: `1
00:00:01,000 --> 00:00:04,000
First line of dialogue.

2
00:00:06,000 --> 00:00:09,000
Second line of dialogue.

3
00:00:15,000 --> 00:00:18,000
Third line of dialogue.

4
00:00:31,000 --> 00:00:34,000
Fourth line of dialogue.

5
00:00:41,000 --> 00:00:44,000
Fifth line of dialogue.

6
00:00:52,000 --> 00:00:55,000
Sixth line of dialogue.`,
    steps: [
      "Paste your SRT subtitles or upload a UTF-8 encoded .srt file (up to 5 MB).",
      "Choose a mode: cut at time points in milliseconds, split into equal parts, or use a fixed number of cues per part.",
      "Optionally re-zero each part so its timecodes start at 00:00:00,000.",
      "Download a single part, or grab every part at once as a ZIP file.",
    ],
    faqs: [
      {
        q: "What units are the cut points in?",
        a: "Milliseconds from the start of the video. Enter 30000 to cut at 30 seconds, and separate several cut points with commas.",
      },
      {
        q: "What does re-zeroing do?",
        a: "It shifts the timecodes of every part so each one starts at 00:00:00,000 — handy when each part becomes its own video.",
      },
      {
        q: "Which part should I use with which video?",
        a: "Without re-zeroing every part keeps the original timeline. With re-zeroing, part 1 matches the first video, part 2 the second, and so on.",
      },
      {
        q: "Is there a file size limit?",
        a: "Uploads are limited to 5 MB, but you can paste larger SRT text directly into the box.",
      },
    ],
  },
};

export default function SubtitleEditingPage({ route, config }: NativeRouteProps) {
  const path = route.path;
  const mode: ToolMode = path.includes("/subtitle-duplicate-remover")
    ? "duplicates"
    : path.includes("/subtitle-splitter")
      ? "splitter"
      : "cleaner";
  const meta = TOOL_META[mode];

  const [raw, setRaw] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  const [cleanOptions, setCleanOptions] = useState<CleanOptions>(DEFAULT_CLEAN_OPTIONS);
  const [cleanResult, setCleanResult] = useState<CleanResult | null>(null);

  const [maxGap, setMaxGap] = useState("1000");
  const [excluded, setExcluded] = useState<number[]>([]);
  const [dupResult, setDupResult] = useState<DuplicateResult | null>(null);

  const [splitMode, setSplitMode] = useState<"cut" | "equal" | "count">("cut");
  const [cutInput, setCutInput] = useState("");
  const [equalParts, setEqualParts] = useState("3");
  const [perPart, setPerPart] = useState("10");
  const [rezero, setRezero] = useState(false);
  const [splitResult, setSplitResult] = useState<string[] | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUrls = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      pendingUrls.current.forEach((url) => URL.revokeObjectURL(url));
      pendingUrls.current = [];
    };
  }, []);

  const baseName = useMemo(() => {
    const stem = fileName ? fileName.replace(/\.[^.]+$/, "") : "subtitles";
    const safe = stem.replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
    return safe || "subtitles";
  }, [fileName]);

  const partName = (index: number) =>
    `${baseName}-part-${String(index + 1).padStart(2, "0")}.srt`;

  const triggerDownload = (filename: string, content: string | Uint8Array, mime: string) => {
    const part =
      typeof content === "string" ? content : (new Uint8Array(content).buffer as ArrayBuffer);
    const url = URL.createObjectURL(new Blob([part], { type: mime }));
    pendingUrls.current.push(url);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      pendingUrls.current = pendingUrls.current.filter((item) => item !== url);
    }, 2000);
    setStatus(`Downloading ${filename}…`);
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Output copied to the clipboard.");
    } catch {
      setStatus("Could not copy automatically — select the preview text and copy it manually.");
    }
  };

  const clearOutputs = () => {
    setCleanResult(null);
    setDupResult(null);
    setSplitResult(null);
  };

  const validateInput = (text: string) => {
    if (!text.trim()) {
      setError("Paste SRT subtitles into the box or upload a .srt file first.");
      return false;
    }
    if (!text.includes("-->")) {
      setError("No SRT cues were found. Expected timecodes such as 00:00:01,000 --> 00:00:04,000.");
      return false;
    }
    return true;
  };

  const runClean = (text: string = raw, options: CleanOptions = cleanOptions) => {
    if (!validateInput(text)) return;
    try {
      const result = cleanSubtitles(text, options);
      setCleanResult(result);
      setError(null);
      setStatus(
        result.changes.length > 0
          ? `Cleaned ${countCues(text)} cues; ${result.changes.length} cue(s) were edited.`
          : `Cleaned ${countCues(text)} cues; nothing had to be changed.`
      );
    } catch (err) {
      setCleanResult(null);
      setError(toMessage(err));
      setStatus("");
    }
  };

  const updateCleanOption = (key: keyof CleanOptions, value: boolean) => {
    const next = { ...cleanOptions, [key]: value };
    setCleanOptions(next);
    if (cleanResult) runClean(raw, next);
  };

  const runDuplicates = (
    text: string = raw,
    gap: string = maxGap,
    excludedIndices: number[] = excluded
  ) => {
    if (!validateInput(text)) return;
    const gapMs = Number(gap);
    if (!Number.isFinite(gapMs) || gapMs < 0) {
      setError("Maximum gap must be a number of milliseconds greater than or equal to 0.");
      return;
    }
    try {
      const result = duplicateSubtitles(text, Math.round(gapMs), excludedIndices);
      setDupResult(result);
      setError(null);
      setStatus(
        result.matches.length > 0
          ? `Found ${result.matches.length} duplicate group(s); the output keeps ${countCues(result.srt)} cue(s).`
          : "No duplicate cues were found within the selected maximum gap."
      );
    } catch (err) {
      setDupResult(null);
      setError(toMessage(err));
      setStatus("");
    }
  };

  const toggleMatch = (match: DuplicateMatch) => {
    const firstIndex = match.indices[0];
    const next = excluded.includes(firstIndex)
      ? excluded.filter((index) => index !== firstIndex)
      : [...excluded, firstIndex];
    setExcluded(next);
    runDuplicates(raw, maxGap, next);
  };

  const changeMaxGap = (value: string) => {
    setMaxGap(value);
    setExcluded([]);
    setDupResult(null);
  };

  const runSplit = (text: string = raw, cutsText: string = cutInput) => {
    if (!validateInput(text)) return;
    try {
      let options: SplitOptions;
      if (splitMode === "cut") {
        const cuts = parseCutPoints(cutsText);
        if (cuts.length === 0) {
          throw new Error(
            "Enter at least one cut point in milliseconds, for example 30000 to cut at 30 seconds."
          );
        }
        options = { mode: "cut", cuts, zero: rezero };
      } else if (splitMode === "equal") {
        const total = Number(equalParts);
        if (!Number.isInteger(total) || total < 2) {
          throw new Error("Number of parts must be a whole number of 2 or more.");
        }
        options = { mode: "equal", parts: total, zero: rezero };
      } else {
        const perPartCount = Number(perPart);
        if (!Number.isInteger(perPartCount) || perPartCount < 1) {
          throw new Error("Cues per part must be a whole number of 1 or more.");
        }
        options = { mode: "count", perPart: perPartCount, zero: rezero };
      }
      const parts = splitSubtitles(text, options);
      setSplitResult(parts);
      setError(null);
      setStatus(`Split into ${parts.length} file(s).`);
    } catch (err) {
      setSplitResult(null);
      setError(toMessage(err));
      setStatus("");
    }
  };

  const changeSplitMode = (next: "cut" | "equal" | "count") => {
    setSplitMode(next);
    setSplitResult(null);
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      clearOutputs();
      setError(
        `"${file.name}" is ${formatBytes(file.size)} — uploads are limited to 5 MB. Paste the contents instead.`
      );
      setStatus("");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).replace(/^﻿/, "");
      clearOutputs();
      if (!text.trim()) {
        setError(`"${file.name}" is empty.`);
        setStatus("");
        return;
      }
      setError(null);
      setFileName(file.name);
      setRaw(text);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (mode === "cleaner") {
        runClean(text);
      } else if (mode === "duplicates") {
        setExcluded([]);
        runDuplicates(text, maxGap, []);
      } else if (splitMode !== "cut" || cutInput.trim()) {
        runSplit(text);
      } else {
        setStatus(`Loaded "${file.name}" — now enter cut points and press "${meta.runLabel}".`);
      }
    } catch {
      clearOutputs();
      setError(`Could not read "${file.name}" as UTF-8 text.`);
      setStatus("");
    }
  };

  const loadExample = () => {
    const text = `${meta.example.trim()}\n`;
    clearOutputs();
    setError(null);
    setFileName(null);
    setRaw(text);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (mode === "cleaner") {
      runClean(text, cleanOptions);
    } else if (mode === "duplicates") {
      setExcluded([]);
      runDuplicates(text, maxGap, []);
    } else {
      const cuts = cutInput.trim() ? cutInput : "30000, 45000";
      if (!cutInput.trim()) setCutInput(cuts);
      runSplit(text, cuts);
    }
  };

  const resetAll = () => {
    clearOutputs();
    setRaw("");
    setFileName(null);
    setError(null);
    setStatus("Reset — the tool is ready for a new file.");
    setCleanOptions(DEFAULT_CLEAN_OPTIONS);
    setMaxGap("1000");
    setExcluded([]);
    setSplitMode("cut");
    setCutInput("");
    setEqualParts("3");
    setPerPart("10");
    setRezero(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const downloadZip = () => {
    if (!splitResult) return;
    const files: Record<string, Uint8Array> = {};
    splitResult.forEach((part, index) => {
      files[partName(index)] = strToU8(part);
    });
    triggerDownload(`${baseName}-parts.zip`, zipSync(files), ZIP_MIME);
  };

  const summary = raw.trim()
    ? `${countCues(raw)} cue(s) · ${raw.length.toLocaleString("en-US")} characters${
        fileName ? ` · from ${fileName}` : ""
      }`
    : "Nothing loaded yet — paste subtitles, upload a file, or start from the example.";

  return (
    <>
      <SiteHeader config={config} currentPath={path} />
      <main id="main">
        <HeroTool id={meta.id} title={meta.title}>
          <div className="ss-tool-scope">
            <p>{meta.intro}</p>

            <section className="ss-tool" aria-label={meta.name}>
              <div className="utility-row">
                <label htmlFor="subtitle-input">{meta.inputLabel}</label>
                <textarea
                  id="subtitle-input"
                  value={raw}
                  onChange={(event) => setRaw(event.target.value)}
                  rows={10}
                  spellCheck={false}
                  aria-describedby="subtitle-input-summary"
                  placeholder={"1\n00:00:01,000 --> 00:00:04,000\nHello there!"}
                />
                <p id="subtitle-input-summary">{summary}</p>
              </div>

              <div className="utility-row">
                <label htmlFor="subtitle-file">
                  Or upload a UTF-8 encoded .srt or .vtt file (max 5 MB)
                </label>
                <input
                  ref={fileInputRef}
                  id="subtitle-file"
                  type="file"
                  accept=".srt,.vtt"
                  onChange={handleFile}
                />
              </div>

              <div className="utility-row">
                <button type="button" onClick={loadExample}>
                  Load example
                </button>
                <button type="button" onClick={resetAll}>
                  Reset
                </button>
              </div>

              {error && <p role="alert">{error}</p>}
              <p role="status">{status}</p>

              {mode === "cleaner" && (
                <fieldset>
                  <legend>Cleaning options</legend>
                  <div className="utility-grid">
                    <label>
                      <input
                        type="checkbox"
                        checked={cleanOptions.htmlTags}
                        onChange={(event) => updateCleanOption("htmlTags", event.target.checked)}
                      />{" "}
                      Remove HTML tags (&lt;i&gt;, &lt;b&gt; &#8230;)
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={cleanOptions.assTags}
                        onChange={(event) => updateCleanOption("assTags", event.target.checked)}
                      />
                      {" Remove ASS override tags ({\\an8})"}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={cleanOptions.extraSpaces}
                        onChange={(event) => updateCleanOption("extraSpaces", event.target.checked)}
                      />{" "}
                      Normalize extra spaces
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={cleanOptions.soundCues}
                        onChange={(event) => updateCleanOption("soundCues", event.target.checked)}
                      />{" "}
                      Remove sound cues ([music], [applause] &#8230;)
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={cleanOptions.speakerLabels}
                        onChange={(event) =>
                          updateCleanOption("speakerLabels", event.target.checked)
                        }
                      />{" "}
                      Remove speaker labels (MAN:, SARAH: &#8230;)
                    </label>
                  </div>
                  <div className="utility-row">
                    <button type="button" className="ss-primary" onClick={() => runClean()}>
                      {meta.runLabel}
                    </button>
                  </div>
                </fieldset>
              )}

              {mode === "duplicates" && (
                <fieldset>
                  <legend>Duplicate detection</legend>
                  <div className="utility-row">
                    <label htmlFor="duplicate-gap">Maximum gap between repeats (milliseconds)</label>
                    <input
                      id="duplicate-gap"
                      type="number"
                      min={0}
                      step={100}
                      value={maxGap}
                      onChange={(event) => changeMaxGap(event.target.value)}
                    />
                    <small>Cues with matching text within this gap are treated as duplicates.</small>
                  </div>
                  <div className="utility-row">
                    <button type="button" className="ss-primary" onClick={() => runDuplicates()}>
                      {meta.runLabel}
                    </button>
                  </div>
                </fieldset>
              )}

              {mode === "splitter" && (
                <fieldset>
                  <legend>Split mode</legend>
                  <div className="utility-grid">
                    <label>
                      <input
                        type="radio"
                        name="split-mode"
                        checked={splitMode === "cut"}
                        onChange={() => changeSplitMode("cut")}
                      />{" "}
                      Cut at time points
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="split-mode"
                        checked={splitMode === "equal"}
                        onChange={() => changeSplitMode("equal")}
                      />{" "}
                      Equal parts
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="split-mode"
                        checked={splitMode === "count"}
                        onChange={() => changeSplitMode("count")}
                      />{" "}
                      Cues per part
                    </label>
                  </div>
                  {splitMode === "cut" && (
                    <div className="utility-row">
                      <label htmlFor="split-cuts">Cut points (milliseconds, comma separated)</label>
                      <input
                        id="split-cuts"
                        type="text"
                        inputMode="numeric"
                        value={cutInput}
                        placeholder="30000, 45000"
                        onChange={(event) => {
                          setCutInput(event.target.value);
                          setSplitResult(null);
                        }}
                      />
                      <small>
                        Milliseconds from the start of the video — 30000 cuts at 30 seconds.
                      </small>
                    </div>
                  )}
                  {splitMode === "equal" && (
                    <div className="utility-row">
                      <label htmlFor="split-parts">Number of parts</label>
                      <input
                        id="split-parts"
                        type="number"
                        min={2}
                        step={1}
                        value={equalParts}
                        onChange={(event) => {
                          setEqualParts(event.target.value);
                          setSplitResult(null);
                        }}
                      />
                    </div>
                  )}
                  {splitMode === "count" && (
                    <div className="utility-row">
                      <label htmlFor="split-per-part">Cues per part</label>
                      <input
                        id="split-per-part"
                        type="number"
                        min={1}
                        step={1}
                        value={perPart}
                        onChange={(event) => {
                          setPerPart(event.target.value);
                          setSplitResult(null);
                        }}
                      />
                    </div>
                  )}
                  <div className="utility-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={rezero}
                        onChange={(event) => {
                          setRezero(event.target.checked);
                          setSplitResult(null);
                        }}
                      />{" "}
                      Re-zero each part (start at 00:00:00,000)
                    </label>
                  </div>
                  <div className="utility-row">
                    <button type="button" className="ss-primary" onClick={() => runSplit()}>
                      {meta.runLabel}
                    </button>
                  </div>
                </fieldset>
              )}
            </section>

            {mode === "cleaner" && cleanResult && (
              <section className="ss-utility" aria-label="Cleaning result">
                <h2>Cleaning result</h2>
                <div className="utility-row">
                  <button
                    type="button"
                    className="ss-primary"
                    onClick={() => triggerDownload(`${baseName}-clean.srt`, cleanResult.srt, SRT_MIME)}
                  >
                    Download cleaned .srt
                  </button>
                  <button type="button" onClick={() => copyText(cleanResult.srt)}>
                    Copy output
                  </button>
                </div>
                <textarea
                  readOnly
                  value={cleanResult.srt}
                  rows={10}
                  spellCheck={false}
                  aria-label="Cleaned subtitles preview"
                />
                <h3>Changes ({cleanResult.changes.filter((change) => change.changes.length > 0).length})</h3>
                {cleanResult.changes.filter((change) => change.changes.length > 0).length === 0 ? (
                  <p>Nothing had to be changed — the subtitles are already clean.</p>
                ) : (
                  <>
                    <ol>
                      {cleanResult.changes.filter((change) => change.changes.length > 0).slice(0, MAX_SHOWN_CHANGES).map((change) => (
                        <li key={change.index}>
                          <p>
                            Cue #{change.index} {change.outIndex == null ? "removed" : "\u2192 output cue #" + change.outIndex}
                          </p>
                          {change.changes.length > 0 && (
                            <ul>
                              {change.changes.map((entry, entryIndex) => (
                                <li key={entryIndex}>{entry}</li>
                              ))}
                            </ul>
                          )}
                          <div className="utility-row">
                            <pre aria-label={`Cue ${change.index} before cleaning`}>
                              {`Before:\n${change.before.join("\n")}`}
                            </pre>
                            <pre aria-label={`Cue ${change.index} after cleaning`}>
                              {`After:\n${change.after.join("\n")}`}
                            </pre>
                          </div>
                        </li>
                      ))}
                    </ol>
                    {cleanResult.changes.length > MAX_SHOWN_CHANGES && (
                      <p>
                        Showing the first {MAX_SHOWN_CHANGES} of {cleanResult.changes.length} edited
                        cues — download the file to see them all.
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {mode === "duplicates" && dupResult && (
              <section className="ss-utility" aria-label="Duplicate check result">
                <h2>Duplicate check result</h2>
                {dupResult.matches.length === 0 ? (
                  <p>No duplicate cues within the current maximum gap.</p>
                ) : (
                  <p>
                    {dupResult.matches.length} duplicate group(s) found
                    {excluded.length > 0 ? `, ${excluded.length} kept unchanged` : ""}. Output:{" "}
                    {countCues(dupResult.srt)} cue(s).
                  </p>
                )}
                {dupResult.matches.length > 0 && (
                  <ol>
                    {dupResult.matches.map((match) => {
                      const kept = excluded.includes(match.indices[0]);
                      const cueList =
                        match.indices.length > 8
                          ? `${match.indices.slice(0, 8).join(", ")} … (${match.indices.length} cues)`
                          : match.indices.join(", ");
                      return (
                        <li key={match.indices[0]}>
                          <div className="utility-row">
                            <label>
                              <input
                                type="checkbox"
                                checked={kept}
                                onChange={() => toggleMatch(match)}
                              />{" "}
                              Keep this group
                            </label>
                            <p>
                              Cues {cueList} &middot; {match.start} &#8594; {match.end}
                            </p>
                          </div>
                          <pre>{match.text}</pre>
                        </li>
                      );
                    })}
                  </ol>
                )}
                <div className="utility-row">
                  <button
                    type="button"
                    className="ss-primary"
                    onClick={() =>
                      triggerDownload(`${baseName}-deduplicated.srt`, dupResult.srt, SRT_MIME)
                    }
                  >
                    Download deduplicated .srt
                  </button>
                  <button type="button" onClick={() => copyText(dupResult.srt)}>
                    Copy output
                  </button>
                </div>
                <textarea
                  readOnly
                  value={dupResult.srt}
                  rows={10}
                  spellCheck={false}
                  aria-label="Deduplicated subtitles preview"
                />
              </section>
            )}

            {mode === "splitter" && splitResult && (
              <section className="ss-utility" aria-label="Split result">
                <h2>Split result — {splitResult.length} file(s)</h2>
                {splitResult.length > 1 && (
                  <div className="utility-row">
                    <button type="button" className="ss-primary" onClick={downloadZip}>
                      Download all (.zip)
                    </button>
                  </div>
                )}
                <ol>
                  {splitResult.map((part, index) => (
                    <li key={partName(index)}>
                      <div className="utility-row">
                        <strong>{partName(index)}</strong>
                        <span>{countCues(part)} cue(s)</span>
                        <button
                          type="button"
                          onClick={() => triggerDownload(partName(index), part, SRT_MIME)}
                        >
                          Download
                        </button>
                      </div>
                      <details>
                        <summary>Preview {partName(index)}</summary>
                        <textarea
                          readOnly
                          value={part}
                          rows={8}
                          spellCheck={false}
                          aria-label={`Preview of ${partName(index)}`}
                        />
                      </details>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <section className="ss-home-guide" aria-label={`${meta.name} guide`}>
              <div className="ss-guide-section">
                <h2>How to use the {meta.name}</h2>
                <ol>
                  {meta.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
              <div className="ss-guide-section">
                <h2>Frequently asked questions</h2>
                {meta.faqs.map((faq) => (
                  <details key={faq.q}>
                    <summary>{faq.q}</summary>
                    <p>{faq.a}</p>
                  </details>
                ))}
              </div>
            </section>

            <RelatedSubtitleTools currentPath={path} />
          </div>
        </HeroTool>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
