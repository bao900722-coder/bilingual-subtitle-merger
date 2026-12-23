// The merge tool: two track boxes you paste SRT/VTT into (or load a file
// into), timing-based pairing in the browser, a line-by-line preview where a
// wrong pair can be fixed by hand, and the bilingual SRT/VTT downloads.
// Nothing uploads; the plan's spec calls for paste text inputs (track-a-text,
// track-b-text) and the sample text below is the spec's own example, so the
// tool opens ready to merge on the first press.
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ToolFrame, PrimaryAction, Fields, Field } from "../Layout";
import { formatMessage, type UiStrings } from "../../lib/ui-strings";
import {
  FREE_LIMITS,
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
  textBytes,
  formatSrtTime,
  type MergeStats,
  type Pair,
  type ParsedSub,
  type SubKind,
} from "../../lib/subtitles";

/** The tool spec's own example, the inputs' opening values. */
const SAMPLE_A = "1\n00:00:01,000 --> 00:00:03,000\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nGood night\n";
const SAMPLE_B = "1\n00:00:01,000 --> 00:00:03,000\nHola mundo\n\n2\n00:00:04,000 --> 00:00:06,500\nBuenas noches\n";

const PREVIEW_ROWS = 8;

type TrackParse =
  | { ok: true; parsed: ParsedSub }
  | { ok: false; code: string; message: string };

type ToolState = "idle" | "working" | "success" | "error";

export function MergeTool({ t }: { t: UiStrings }) {
  const [texts, setTexts] = useState({ a: SAMPLE_A, b: SAMPLE_B });
  const [fileNames, setFileNames] = useState<{ a?: string; b?: string }>({});
  const [state, setState] = useState<ToolState>("idle");
  const [toolError, setToolError] = useState<{ code: string; message: string } | null>(null);
  const [result, setResult] = useState<{ pairs: Pair[]; stats: MergeStats; auto: boolean } | null>(null);
  const [format, setFormat] = useState<SubKind>("srt");
  const [tolerance, setTolerance] = useState<"auto" | "strict">("auto");
  const [urls, setUrls] = useState<{ srt: string; vtt: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const parseTrack = (text: string, name: string): TrackParse | null => {
    if (!text.trim()) return null;
    try {
      if (textBytes(text) > FREE_LIMITS.maxFileBytes) {
        return { ok: false, code: "too_large", message: formatMessage(t.errTooLarge, { name, limit: "4 MB" }) };
      }
      const parsed = parseSubtitle(text);
      if (parsed.cues.length > FREE_LIMITS.maxCues) {
        return {
          ok: false,
          code: "too_many_cues",
          message: formatMessage(t.errTooManyCues, {
            name,
            count: parsed.cues.length,
            limit: String(FREE_LIMITS.maxCues),
          }),
        };
      }
      return { ok: true, parsed };
    } catch (error) {
      const code = error instanceof SubtitleError ? error.code : "not_subtitle";
      return {
        ok: false,
        code,
        message:
          code === "too_large"
            ? formatMessage(t.errTooLarge, { name, limit: "4 MB" })
            : formatMessage(t.errNotSubtitle, { name }),
      };
    }
  };

  const parseA = useMemo(() => parseTrack(texts.a, t.trackAName), [texts.a, t]);
  const parseB = useMemo(() => parseTrack(texts.b, t.trackBName), [texts.b, t]);

  const ready = Boolean(parseA?.ok && parseB?.ok);

  /** What the primary waits for, in the page's language: the missing or unreadable track. */
  const waitHint = useMemo(() => {
    if (parseA && !parseA.ok) return parseA.message;
    if (parseB && !parseB.ok) return parseB.message;
    if (!parseA && !parseB) return t.hintBothMissing;
    if (!parseA) return formatMessage(t.hintMissing, { name: t.trackAName });
    if (!parseB) return formatMessage(t.hintMissing, { name: t.trackBName });
    return null;
  }, [parseA, parseB, t]);

  const runMerge = () => {
    if (!parseA?.ok || !parseB?.ok) {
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
    const cues = parseA.parsed.cues.length + parseB.parsed.cues.length;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const snap = tolerance === "auto" ? TOLERANCE_AUTO : TOLERANCE_STRICT;
      const pairs = pairTracks(parseA.parsed.cues, parseB.parsed.cues, snap);
      setResult({ pairs, stats: mergeStats(pairs), auto: tolerance === "auto" });
      setState("success");
    }, Math.min(900, 160 + Math.round(cues / 30)));
  };

  const mergeAgain = () => {
    if (timer.current) clearTimeout(timer.current);
    setTexts({ a: "", b: "" });
    setFileNames({});
    setResult(null);
    setUrls(null);
    setToolError(null);
    setState("idle");
  };

  const applyFix = (pairs: Pair[]) => {
    if (!result) return;
    setResult({ pairs, stats: mergeStats(pairs), auto: result.auto });
  };

  /** Fresh downloads whenever the pairs change (a hand fix re-encodes both files). */
  useEffect(() => {
    if (!result) {
      setUrls(null);
      return;
    }
    const srt = URL.createObjectURL(new Blob([renderSrt(result.pairs)], { type: "text/plain;charset=utf-8" }));
    const vtt = URL.createObjectURL(new Blob([renderVtt(result.pairs)], { type: "text/plain;charset=utf-8" }));
    setUrls({ srt, vtt });
    return () => {
      URL.revokeObjectURL(srt);
      URL.revokeObjectURL(vtt);
    };
  }, [result]);

  const loadFile = (side: "a" | "b", files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const name = side === "a" ? t.trackAName : t.trackBName;
    if (file.size > FREE_LIMITS.maxFileBytes) {
      setToolError({ code: "too_large", message: formatMessage(t.errTooLarge, { name, limit: "4 MB" }) });
      setState("error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setTexts((current) => ({ ...current, [side]: text }));
      setFileNames((current) => ({ ...current, [side]: `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB` }));
    };
    reader.onerror = () => {
      setToolError({ code: "read_failed", message: formatMessage(t.errReadFailed, { name }) });
      setState("error");
    };
    reader.readAsText(file);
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

  return (
    <ToolFrame
      id="merge"
      label={t.toolLabel}
      state={frameState}
      error={frameError}
      optionsLabel={t.moreOptionsLabel}
      options={
        <Fields columns={2}>
          <Field label={t.outputFormatLabel} htmlFor="merge-format">
            <select
              id="merge-format"
              className="ss-tool-select"
              value={format}
              onChange={(event) => setFormat(event.target.value === "vtt" ? "vtt" : "srt")}
            >
              <option value="srt">{t.formatSrt}</option>
              <option value="vtt">{t.formatVtt}</option>
            </select>
          </Field>
          <Field label={t.toleranceLabel} htmlFor="merge-tolerance">
            <select
              id="merge-tolerance"
              className="ss-tool-select"
              value={tolerance}
              onChange={(event) => setTolerance(event.target.value === "strict" ? "strict" : "auto")}
            >
              <option value="auto">{t.toleranceAuto}</option>
              <option value="strict">{t.toleranceStrict}</option>
            </select>
          </Field>
        </Fields>
      }
    >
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
          onClick={runMerge}
          aria-disabled={!ready || undefined}
          aria-busy={state === "working" || undefined}
          hint={!ready && state !== "working" ? waitHint : undefined}
        >
          {state === "working" ? t.primaryWorking : ready ? t.primaryReady : t.primaryIdle}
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
          <p className="ss-tool-error" role="alert">
            {toolError.message}
          </p>
        ) : null}
      </div>
      {result ? (
        <ResultView
          t={t}
          result={result}
          format={format}
          urls={urls}
          onFix={applyFix}
          onDownloadAgain={mergeAgain}
        />
      ) : null}
    </ToolFrame>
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
      ) : (
        <p className="ss-drop-name" id={`track-${side}-name`}>
          {fileName
            ?? (parse?.ok
              ? formatMessage(t.parsedLine, { cues: parse.parsed.cues.length, kind: parse.parsed.kind.toUpperCase() })
              : hint)}
        </p>
      )}
      <label className="ss-file ss-secondary">
        {t.chooseFile}
        <input
          type="file"
          className="ss-file-input"
          accept=".srt,.vtt,text/plain"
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
  result: { pairs: Pair[]; stats: MergeStats; auto: boolean };
  format: SubKind;
  urls: { srt: string; vtt: string } | null;
  onFix: (pairs: Pair[]) => void;
  onDownloadAgain: () => void;
};

function ResultView({ t, result, format, urls, onFix, onDownloadAgain }: ResultViewProps) {
  const { pairs, stats } = result;
  const alt: SubKind = format === "srt" ? "vtt" : "srt";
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
            <div className="ss-cue" key={`${pair.start}-${index}`}>
              <span className="ss-cue-time">
                {formatSrtTime(pair.start)}
                {"\n"}
                {formatSrtTime(pair.end)}
              </span>
              <span className="ss-cue-lines">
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
      {stats.maxDriftMs > 0 && result.auto ? (
        <p className="ss-stats-note">{formatMessage(t.driftSnapped, { ms: stats.maxDriftMs })}</p>
      ) : null}
      {stats.unpaired > 0 ? (
        <p className="ss-stats-note ss-fix-hint">
          {formatMessage(stats.unpaired === 1 ? t.unpairedNote : t.unpairedNotePlural, { count: stats.unpaired })}{" "}
          {t.fixHint}
        </p>
      ) : null}
      {urls ? (
        <div className="ss-down">
          <a className="ss-down-chip" href={urls[format]} download={`bilingual.${format}`}>
            {formatMessage(t.download, { name: `bilingual.${format}` })}
          </a>
          <a className="ss-down-chip ss-down-alt" href={urls[alt]} download={`bilingual.${alt}`}>
            {formatMessage(t.downloadAlt, { name: `bilingual.${alt}` })}
          </a>
        </div>
      ) : null}
      <button type="button" className="ss-quiet" onClick={onDownloadAgain}>
        {t.mergeAgain}
      </button>
    </div>
  );
}
