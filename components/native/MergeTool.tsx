// The merge tool: two track boxes you paste subtitles into (or load a file
// into), timing-based pairing in the browser, a line-by-line preview where a
// wrong pair can be fixed by hand, and the bilingual SRT/VTT/ASS downloads.
// Nothing uploads; the plan's spec calls for paste text inputs (track-a-text,
// track-b-text) and the sample text below is the spec's own example, so the
// tool opens ready to merge on the first press.
"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ToolFrame, PrimaryAction, Fields, Field } from "../Layout";
import { type PaywallOffer } from "../Paywall";
import { formatMessage, type UiStrings } from "../../lib/ui-strings";
import {
  FREE_LIMITS,
  FILE_LIMIT_LABEL,
  TOLERANCE_AUTO,
  TOLERANCE_STRICT,
  SubtitleError,
  parseSubtitle,
  pairTracks,
  mergeStats,
  splitPair,
  pairWithNearest,
  renderSrt,
  renderVtt,
  renderAss,
  textBytes,
  formatSrtTime,
  formatShortTime,
  type MergeStats,
  type Pair,
  type ParsedSub,
  type SubKind,
} from "../../lib/subtitles";
import { cuesToSrtText, looksLikeStl, parseStlBytes, timelineSpan } from "../../lib/subtitle-formats";

/** The tool spec's own example, the inputs' opening values. */
const SAMPLE_A = "1\n00:00:01,000 --> 00:00:03,000\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nGood night\n";
const SAMPLE_B = "1\n00:00:01,000 --> 00:00:03,000\nHola mundo\n\n2\n00:00:04,000 --> 00:00:06,500\nBuenas noches\n";

const PREVIEW_ROWS = 2;

/** The example control's visible answer: the real pipeline on the spec's
 * sample pair, truncated to its first merged cues, so the sample shows what
 * a merge returns before it is pressed. */
const SAMPLE_RESULT = (() => {
  const a = parseSubtitle(SAMPLE_A);
  const b = parseSubtitle(SAMPLE_B);
  return renderSrt(pairTracks(a.cues, b.cues, TOLERANCE_AUTO)).trim().split("\n\n").slice(0, 2).join("\n\n");
})();

/** Pairs matched with more drift than this carry the low-confidence flag (PRD s2). */
const LOW_CONFIDENCE_MS = 350;

/** The plan's F5 example: a real, freely licensed subtitle pair shipped with
 * the site (Wikimedia Commons TimedText, Elephants Dream), credited below. */
const EXAMPLE_URLS = ["/examples/elephants-dream.en.srt", "/examples/elephants-dream.zh.srt"] as const;
const EXAMPLE_FILES = ["example-english.srt", "example-second-language.srt"] as const;

type TrackParse =
  | { ok: true; parsed: ParsedSub }
  | { ok: false; code: string; message: string };

type ToolState = "idle" | "working" | "success" | "error";

export function MergeTool({ t, demoSlot, preferredFormat }: { t: UiStrings; offer?: PaywallOffer; demoSlot?: string; preferredFormat?: "srt" | "vtt" }) {
  const [texts, setTexts] = useState({ a: "", b: "" });
  const [fileNames, setFileNames] = useState<{ a?: string; b?: string }>({});
  const [fileExts, setFileExts] = useState<{ a?: string; b?: string }>({});
  const [state, setState] = useState<ToolState>("idle");
  const [toolError, setToolError] = useState<{ code: string; message: string } | null>(null);
  const [result, setResult] = useState<{
    pairs: Pair[];
    stats: MergeStats;
    auto: boolean;
    note: string | null;
    tracks: string;
  } | null>(null);
  const [format, setFormat] = useState<SubKind>(preferredFormat ?? "srt");
  const [tolerance, setTolerance] = useState<"auto" | "strict">("auto");
  const [urls, setUrls] = useState<{ srt: string; vtt: string; ass: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parsedRef = useRef<{ a: ParsedSub | null; b: ParsedSub | null } | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const parseTrack = (text: string, name: string, ext?: string): TrackParse | null => {
    if (!text.trim()) return null;
    try {
      if (textBytes(text) > FREE_LIMITS.maxFileBytes) {
        return { ok: false, code: "too_large", message: formatMessage(t.errTooLarge, { name, limit: FILE_LIMIT_LABEL }) };
      }
      const parsed = parseSubtitle(text, ext);
      return { ok: true, parsed };
    } catch (error) {
      const code = error instanceof SubtitleError ? error.code : "not_subtitle";
      return {
        ok: false,
        code,
        message:
          code === "too_large"
            ? formatMessage(t.errTooLarge, { name, limit: FILE_LIMIT_LABEL })
            : formatMessage(t.errNotSubtitle, { name }),
      };
    }
  };

  const parseA = useMemo(() => parseTrack(texts.a, t.trackAName, fileExts.a), [texts.a, t, fileExts.a]);
  const parseB = useMemo(() => parseTrack(texts.b, t.trackBName, fileExts.b), [texts.b, t, fileExts.b]);

  const bothReady = Boolean(parseA?.ok && parseB?.ok);
  /** P17: one readable track is enough to run — the merge uses it alone and the result says which track is missing. */
  const ready = Boolean(parseA?.ok || parseB?.ok);

  /** What the primary waits for, in the page's language: the missing or unreadable track. */
  const waitHint = useMemo(() => {
    if (parseA && !parseA.ok) return parseA.message;
    if (parseB && !parseB.ok) return parseB.message;
    if (!parseA && !parseB) return t.hintBothMissing;
    if (!parseA) return formatMessage(t.hintMissing, { name: t.trackAName });
    if (!parseB) return formatMessage(t.hintMissing, { name: t.trackBName });
    return null;
  }, [parseA, parseB, t]);

  /** What a one-track merge says, wherever it is shown (button hint and result note). */
  const singleNote = (a: ParsedSub | null, b: ParsedSub | null) =>
    a && b
      ? null
      : formatMessage(t.singleTrackNote, {
          present: a ? t.trackAName : t.trackBName,
          missing: a ? t.trackBName : t.trackAName,
        });

  /** The primary's hint when only one track can merge. */
  const singleHint = useMemo(
    () =>
      formatMessage(t.hintOneTrack, {
        present: parseA?.ok ? t.trackAName : t.trackBName,
        missing: parseA?.ok ? t.trackBName : t.trackAName,
      }),
    [parseA, parseB, t],
  );

  const tracksLine = (a: ParsedSub | null, b: ParsedSub | null) =>
    formatMessage(t.tracksLine, { a: a?.cues.length ?? 0, b: b?.cues.length ?? 0 });

  const runMerge = () => {
    if (!ready) {
      const problem = !parseA && !parseB
        ? { code: "missing_inputs", message: t.hintBothMissing }
        : parseA && !parseA.ok
          ? { code: parseA.code, message: parseA.message }
          : parseB && !parseB.ok
            ? { code: parseB.code, message: parseB.message }
            : { code: "missing_inputs", message: waitHint ?? t.hintBothMissing };
      setToolError(problem);
      setState("error");
      return;
    }
    setToolError(null);
    setState("working");
    const a = parseA?.ok ? parseA.parsed : null;
    const b = parseB?.ok ? parseB.parsed : null;
    const cues = (a?.cues.length ?? 0) + (b?.cues.length ?? 0);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const snap = tolerance === "auto" ? TOLERANCE_AUTO : TOLERANCE_STRICT;
      parsedRef.current = { a, b };
      const pairs = pairTracks(a?.cues ?? [], b?.cues ?? [], snap);
      setResult({ pairs, stats: mergeStats(pairs), auto: tolerance === "auto", note: singleNote(a, b), tracks: tracksLine(a, b) });
      setState("success");
    }, Math.min(900, 160 + Math.round(cues / 30)));
  };

  /** Pair two parsed tracks and set the result; shared by merge and the example. */
  const mergeParsed = (a: ParsedSub, b: ParsedSub) => {
    if (timer.current) clearTimeout(timer.current);
    const snap = tolerance === "auto" ? TOLERANCE_AUTO : TOLERANCE_STRICT;
    parsedRef.current = { a, b };
    const pairs = pairTracks(a.cues, b.cues, snap);
    setResult({ pairs, stats: mergeStats(pairs), auto: tolerance === "auto", note: null, tracks: tracksLine(a, b) });
    setState("success");
  };

  /** The plan's F5 example: load the real licensed pair and merge it in place. */
  const loadExample = async () => {
    setToolError(null);
    try {
      const [a, b] = await Promise.all(
        EXAMPLE_URLS.map((url) =>
          fetch(url).then((response) => (response.ok ? response.text() : Promise.reject(new Error(url)))),
        ),
      );
      const parsedA = parseSubtitle(a);
      const parsedB = parseSubtitle(b);
      setFileExts({ a: "srt", b: "srt" });
      setFileNames({
        a: `${EXAMPLE_FILES[0]} · ${t.exampleSource}`,
        b: `${EXAMPLE_FILES[1]} · ${t.exampleSource}`,
      });
      setTexts({ a, b });
      mergeParsed(parsedA, parsedB);
    } catch {
      setToolError({ code: "example_failed", message: t.exampleFailed });
      setState("error");
    }
  };

  const mergeAgain = () => {
    if (timer.current) clearTimeout(timer.current);
    setTexts({ a: "", b: "" });
    setFileNames({});
    setFileExts({});
    setResult(null);
    setUrls(null);
    setToolError(null);
    setState("idle");
    parsedRef.current = null;
  };

  const loadFormatSample = () => {
    if (!preferredFormat) return;
    const convert = (sample: string) => preferredFormat === "vtt"
      ? "WEBVTT\n\n" + sample.replace(/,/g, ".")
      : sample;
    mergeAgain();
    setTexts({ a: convert(SAMPLE_A), b: convert(SAMPLE_B) });
    setFileExts({ a: preferredFormat, b: preferredFormat });
    setFileNames({ a: `original.${preferredFormat}`, b: `translation.${preferredFormat}` });
  };

  const altFormats = (["srt", "vtt", "ass"] as SubKind[]).filter((kind) => kind !== format);

  /** A tolerance change re-pairs the loaded tracks at once, so the result follows the setting. */
  const changeTolerance = (value: "auto" | "strict") => {
    setTolerance(value);
    const saved = parsedRef.current;
    if (!saved) return;
    const snap = value === "auto" ? TOLERANCE_AUTO : TOLERANCE_STRICT;
    const pairs = pairTracks(saved.a?.cues ?? [], saved.b?.cues ?? [], snap);
    setResult({ pairs, stats: mergeStats(pairs), auto: value === "auto", note: singleNote(saved.a, saved.b), tracks: tracksLine(saved.a, saved.b) });
  };

  const applyFix = (pairs: Pair[]) => {
    if (!result) return;
    setResult({ pairs, stats: mergeStats(pairs), auto: result.auto, note: result.note, tracks: result.tracks });
  };

  /** Fresh downloads whenever the pairs change (a hand fix re-encodes both files). */
  useEffect(() => {
    if (!result) {
      setUrls(null);
      return;
    }
    const made = (content: string) => URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const srt = made(renderSrt(result.pairs));
    const vtt = made(renderVtt(result.pairs));
    const ass = made(renderAss(result.pairs));
    setUrls({ srt, vtt, ass });
    return () => {
      URL.revokeObjectURL(srt);
      URL.revokeObjectURL(vtt);
      URL.revokeObjectURL(ass);
    };
  }, [result]);

  const loadFile = (side: "a" | "b", files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const name = side === "a" ? t.trackAName : t.trackBName;
    if (file.size > FREE_LIMITS.maxFileBytes) {
      setToolError({ code: "too_large", message: formatMessage(t.errTooLarge, { name, limit: FILE_LIMIT_LABEL }) });
      setState("error");
      return;
    }
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const reader = new FileReader();
    reader.onload = () => {
      const buffer = reader.result as ArrayBuffer | null;
      if (!buffer) return;
      let text: string;
      let note = "";
      if (looksLikeStl(new Uint8Array(buffer))) {
        // EBU STL is binary: read its cues, then show them as an editable SRT
        // transcript; the chip says what happened.
        text = cuesToSrtText(parseStlBytes(new Uint8Array(buffer)));
        note = ` · ${t.stlConverted}`;
      } else {
        text = new TextDecoder("utf-8").decode(buffer).replace(/^\uFEFF/, "");
      }
      setTexts((current) => ({ ...current, [side]: text }));
      setFileExts((current) => ({ ...current, [side]: ext }));
      setFileNames((current) => ({
        ...current,
        [side]: `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB${note}`,
      }));
    };
    reader.onerror = () => {
      setToolError({ code: "read_failed", message: formatMessage(t.errReadFailed, { name }) });
      setState("error");
    };
    reader.readAsArrayBuffer(file);
  };

  const frameState = state === "success" ? "success" : state;
  const frameError = toolError
    ? toolError.code === "too_large"
      ? "too_large"
      : toolError.code === "too_many_cues"
        ? "too_many_cues"
        : toolError.code === "read_failed"
          ? "read_failed"
          : "unsupported_format"
    : undefined;

  // The example pair reads below the page's hero intro, not inside the tool's
  // first screen: the home page gives the slot (HomePage's ss-tool-demo-slot,
  // after ss-hero-intro), and the demo portals into it once mounted. Before
  // hydration and without JavaScript it stays here, below the tool frame.
  const [demoTarget, setDemoTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setDemoTarget(demoSlot ? (document.querySelector(demoSlot) as HTMLElement | null) : null);
  }, [demoSlot]);
  const demoNode = (
    <div className="ss-tool-demo">
      <button
        type="button"
        className="ss-quiet ss-example"
        data-shipsite-example="elephants-dream"
        onClick={() => void loadExample()}
      >
        {t.exampleButton}
      </button>
      <p className="ss-example-credit">{t.exampleCredit}</p>
    </div>
  );

  // The tool's DOM-contract root: QA drives the tool through this
  // data-capability + data-operation frame; the kit's ToolFrame inside
  // carries the working state and mounts the site's event kit.
  return (
    <section
      className="ss-tool-scope"
      data-capability="bilingual-merge-spec"
      data-operation="tool-spec"
      data-state={frameState}
      data-error={state === "error" ? frameError : undefined}
    >
    <ToolFrame
      id="merge"
      label={t.toolLabel}
      state={frameState}
      error={frameError}
      optionsLabel={t.moreOptionsLabel}
      showOptions
      options={
        <>
          <Fields columns={2}>
            <Field label={t.outputFormatLabel} htmlFor="merge-format">
              <select
                id="merge-format"
                className="ss-tool-select"
                value={format}
                onChange={(event) => setFormat(event.target.value as SubKind)}
              >
                <option value="srt">{t.formatSrt}</option>
                <option value="vtt">{t.formatVtt}</option>
                <option value="ass">{t.formatAss}</option>
              </select>
            </Field>
            <Field label={t.toleranceLabel} htmlFor="merge-tolerance">
              <select
                id="merge-tolerance"
                className="ss-tool-select"
                value={tolerance}
                onChange={(event) => changeTolerance(event.target.value === "strict" ? "strict" : "auto")}
              >
                <option value="auto">{t.toleranceAuto}</option>
                <option value="strict">{t.toleranceStrict}</option>
              </select>
            </Field>
          </Fields>
          {result && urls ? (
            <div className="ss-down">
              {altFormats.map((kind) => (
                <a className="ss-down-chip ss-down-alt" key={kind} href={urls[kind]} download={`bilingual.${kind}`}>
                  {formatMessage(t.downloadAlt, { name: `bilingual.${kind}` })}
                </a>
              ))}
              <button type="button" className="ss-quiet ss-again" onClick={mergeAgain}>
                {t.mergeAgain}
              </button>
            </div>
          ) : null}
        </>
      }
    >
      {preferredFormat && <button type="button" className="ss-translate-sample" onClick={loadFormatSample}>
        Try a {preferredFormat.toUpperCase()} example
      </button>}
      <div className="ss-pair">
        <TrackCard
          side="a"
          t={t}
          label={t.trackALabel}
          hint={t.trackAHint}
          pasteLabel={t.trackAPaste}
          fileAria={t.fileAriaA}
          text={texts.a}
          fileName={fileNames.a}
          parse={parseA}
          onText={(text) => setTexts((current) => ({ ...current, a: text }))}
          onFile={(files) => loadFile("a", files)}
        />
        <TrackCard
          side="b"
          t={t}
          label={t.trackBLabel}
          hint={t.trackBHint}
          pasteLabel={t.trackBPaste}
          fileAria={t.fileAriaB}
          text={texts.b}
          fileName={fileNames.b}
          parse={parseB}
          onText={(text) => setTexts((current) => ({ ...current, b: text }))}
          onFile={(files) => loadFile("b", files)}
        />
      </div>
      <div className="ss-run">
        <PrimaryAction
          data-jtbd-action="merge"
          onClick={runMerge}
          aria-disabled={!ready || undefined}
          aria-busy={state === "working" || undefined}
          hint={state !== "working" ? (!ready ? waitHint : !bothReady ? singleHint : undefined) : undefined}
        >
          {state === "working" ? t.primaryWorking : ready && !bothReady ? t.primaryOne : ready ? t.primaryReady : t.primaryIdle}
        </PrimaryAction>
        {state === "working" || state === "success" ? (
          <div className="ss-run-progress">
            <div
              className="ss-progress"
              role="progressbar"
              aria-label={t.progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={state === "working" ? 65 : 100}
            >
              <span />
            </div>
            <p className="ss-stage">{state === "working" ? t.stagePair : t.stageDone}</p>
          </div>
        ) : null}
        {toolError && state === "error" ? (
          <p className="ss-tool-error" role="alert" data-tool-output="" data-state="error">
            {toolError.message}
          </p>
        ) : null}
      </div>
      <p className="ss-workspace-privacy">Your subtitle files stay on your device.</p>
      {result ? (
        <ResultView
          t={t}
          result={result}
          format={format}
          urls={urls}
          onFix={applyFix}
          /* Free-first launch: nothing is for sale yet, so the paywall's
             checkout card never shows on the tool (owner-accounts.md
             free-first rule). Turn this back on when payments go live. */
          payOffer={null}
        />
      ) : null}
    </ToolFrame>
    {demoTarget ? createPortal(demoNode, demoTarget) : demoNode}
    </section>
  );
}

type TrackCardProps = {
  side: "a" | "b";
  t: UiStrings;
  label: string;
  hint: string;
  pasteLabel: string;
  fileAria: string;
  text: string;
  fileName?: string;
  parse: TrackParse | null;
  onText: (text: string) => void;
  onFile: (files: FileList | null) => void;
};

/** The chip under a loaded track: cue count, format and the timeline it covers. */
function parsedChip(t: UiStrings, parsed: ParsedSub): string {
  const span = timelineSpan(parsed.cues);
  const spanText = span ? `${formatShortTime(span.first)}–${formatShortTime(span.last)}` : "";
  const base = formatMessage(t.parsedLine, {
    cues: parsed.cues.length,
    kind: parsed.kind.toUpperCase(),
    span: spanText,
  });
  return parsed.timingEstimated ? base + t.timingEstimated : base;
}

function TrackCard({ side, t, label, hint, pasteLabel, fileAria, text, fileName, parse, onText, onFile }: TrackCardProps) {
  const [over, setOver] = useState(false);
  const error = parse && !parse.ok ? parse.message : null;
  return (
    <div
      className={`ss-drop track-${side}${over ? " dragover" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFile(event.dataTransfer.files);
      }}
    >
      <span className="ss-drop-track">{label}</span>
      <label className="ss-visually-hidden" htmlFor={`track-${side}-text`}>
        {pasteLabel}
      </label>
      <textarea
        id={`track-${side}-text`}
        data-tool-input={`track-${side}-text`}
        className="ss-sub-input"
        rows={7}
        spellCheck={false}
        value={text}
        placeholder={hint}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `track-${side}-error` : undefined}
        onChange={(event) => onText(event.target.value)}
      />
      {error ? (
        <p className="ss-drop-error" id={`track-${side}-error`} role="alert">
          {error}
        </p>
      ) : fileName || parse?.ok ? (
        <p className="ss-drop-name" id={`track-${side}-name`}>
          {fileName ?? (parse?.ok ? parsedChip(t, parse.parsed) : hint)}
        </p>
      ) : null}
      <label className="ss-file ss-secondary">
        {t.chooseFile}
        <input
          type="file"
          className="ss-file-input"
          accept=".srt,.vtt,.ass,.ssa,.lrc,.sbv,.ttml,.dfxp,.xml,.scc,.stl,.smi,.sami,.txt,.json,text/plain"
          data-tool-input={`track-${side}`}
          aria-label={fileAria}
          onChange={(event) => {
            onFile(event.target.files);
            event.target.value = "";
          }}
        />
      </label>
    </div>
  );
}

type ResultViewProps = {
  t: UiStrings;
  result: { pairs: Pair[]; stats: MergeStats; auto: boolean; note: string | null; tracks: string };
  format: SubKind;
  urls: { srt: string; vtt: string; ass: string } | null;
  onFix: (pairs: Pair[]) => void;
  payOffer: PaywallOffer | null;
};

function ResultView({ t, result, format, urls, onFix, payOffer }: ResultViewProps) {
  const { pairs, stats } = result;
  const lowConfCount = pairs.filter(
    (pair) => pair.main && pair.second && Math.abs(pair.driftMs ?? 0) > LOW_CONFIDENCE_MS,
  ).length;
  const shown = pairs.slice(0, PREVIEW_ROWS);
  return (
    <div className="ss-result" data-tool-output="" data-state="result">
      <h3 className="ss-result-title">{t.resultTitle}</h3>
      <div className="cue-preview">
        {shown.map((pair, index) => {
          const merged = Boolean(pair.main && pair.second);
          let canPair = false;
          if (!merged) {
            canPair = pairs.some(
              (other, otherIndex) =>
                otherIndex !== index && !(other.main && other.second) && Boolean(other.main) !== Boolean(pair.main),
            );
          }
          return (
            <div
              className={`ss-cue${merged && Math.abs(pair.driftMs ?? 0) > LOW_CONFIDENCE_MS ? " ss-cue-lowconf" : ""}`}
              key={`${pair.start}-${index}`}
              style={{ "--i": index } as CSSProperties}
            >
              <span className="ss-cue-time">
                {formatSrtTime(pair.start)}
                {"\n"}
                {formatSrtTime(pair.end)}
              </span>
              <span className="ss-cue-lines">
                {merged && Math.abs(pair.driftMs ?? 0) > LOW_CONFIDENCE_MS ? (
                  <span className="ss-cue-flag" title={formatMessage(t.lowconfMark, { ms: pair.driftMs ?? 0 })}>
                    !
                  </span>
                ) : null}
                {pair.main ? (
                  <span className="cue-line-main track-a">{pair.main.join("\n")}</span>
                ) : null}
                {pair.second ? (
                  <span className="cue-line-second track-b">{pair.second.join("\n")}</span>
                ) : null}
              </span>
              <span className="ss-cue-fix">
                {merged ? (
                  <button type="button" className="ss-fix-btn" onClick={() => onFix(splitPair(pairs, index))}>
                    {t.unpairLabel}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ss-fix-btn"
                    disabled={!canPair}
                    title={canPair ? undefined : t.pairNothingLabel}
                    onClick={() => onFix(pairWithNearest(pairs, index))}
                  >
                    {t.pairNearestLabel}
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {pairs.length > PREVIEW_ROWS ? (
        <p className="ss-preview-more">{formatMessage(t.previewMore, { count: pairs.length - PREVIEW_ROWS })}</p>
      ) : null}
      <p className="ss-stats">
        {formatMessage(t.statsLine, {
          total: stats.total,
          pairs: stats.pairs,
          pairWord: stats.pairs === 1 ? t.pairSingular : t.pairPlural,
          unpaired: stats.unpaired,
        })}
      </p>
      <p className="ss-stats-note ss-tracks-line" role="status">{result.tracks}</p>
      {result.note ? (
        <p className="ss-stats-note" role="status">{result.note}</p>
      ) : null}
      {stats.maxDriftMs > 0 && result.auto ? (
        <p className="ss-stats-note">{formatMessage(t.driftSnapped, { ms: stats.maxDriftMs })}</p>
      ) : null}
      {lowConfCount > 0 ? (
        <p className="ss-stats-note ss-lowconf-note">{formatMessage(t.lowconfNote, { count: lowConfCount })}</p>
      ) : null}
      {stats.unpaired > 0 ? (
        <p className="ss-stats-note ss-fix-hint">
          {formatMessage(stats.unpaired === 1 ? t.unpairedNote : t.unpairedNotePlural, { count: stats.unpaired })}{" "}
          {t.fixHint}
        </p>
      ) : null}
      {/* The primary download keeps the whole loop on one desktop screen
          (P4); the alternate formats and "start over" live in the collapsed
          "More options" block above. */}
      <div className="ss-down">
        {urls ? (
          <a className="ss-down-chip" href={urls[format]} download={`bilingual.${format}`}>
            {formatMessage(t.download, { name: `bilingual.${format}` })}
          </a>
        ) : null}
      </div>
    </div>
  );
}
