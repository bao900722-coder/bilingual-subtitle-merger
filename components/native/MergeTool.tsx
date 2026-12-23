"use client";

// The bilingual merge tool: two single-language subtitle files in, one
// two-language file out. Parsing, pairing and writing all run in the visitor's
// browser (lib/subtitles.ts); no network request carries subtitle text. Every
// word on the tool comes from lib/ui-strings.ts.
import { useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { ToolFrame, Fields, Field, Dropzone, PrimaryAction } from "../Layout";
import { formatMessage, type UiStrings } from "../../lib/ui-strings";
import {
  parseSubtitle,
  pairTracks,
  mergeStats,
  renderSrt,
  renderAss,
  srtTime,
  SubtitleError,
  TOLERANCE_AUTO,
  TOLERANCE_STRICT,
  FREE_LIMITS,
  type Cue,
  type Pair,
  type MergeStats,
  type ParsedSub,
} from "../../lib/subtitles";

type TrackKey = "a" | "b";
type TrackErrorCode = "not_subtitle" | "too_large" | "too_many_cues" | "read_failed";
type Track = {
  name: string;
  size: string;
  cues: Cue[] | null;
  cueCount: number;
  parsed: ParsedSub | null;
  error: TrackErrorCode | null;
};
type ToolState = "idle" | "working" | "success" | "error";
type MergeResult = {
  pairs: Pair[];
  stats: MergeStats;
  urls: { srt: string; ass: string };
};

const PREVIEW_CUES = 6;
const EMPTY_TRACK: Track = { name: "", size: "", cues: null, cueCount: 0, parsed: null, error: null };

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function MergeTool({ t }: { t: UiStrings }) {
  const [tracks, setTracks] = useState<{ a: Track | null; b: Track | null }>({ a: null, b: null });
  const [over, setOver] = useState<TrackKey | null>(null);
  const [format, setFormat] = useState<"srt" | "ass">("srt");
  const [strict, setStrict] = useState(false);
  const [state, setState] = useState<ToolState>("idle");
  const [stage, setStage] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<MergeResult | null>(null);
  const resultRef = useRef<MergeResult | null>(null);
  const inputA = useRef<HTMLInputElement>(null);
  const inputB = useRef<HTMLInputElement>(null);

  const ready = Boolean(tracks.a?.cues && tracks.b?.cues);
  const sizeLimit = `${FREE_LIMITS.maxFileBytes / (1024 * 1024)} MiB`;
  const cueLimit = FREE_LIMITS.maxCues.toLocaleString("en-US");

  function dropResult() {
    if (resultRef.current) {
      URL.revokeObjectURL(resultRef.current.urls.srt);
      URL.revokeObjectURL(resultRef.current.urls.ass);
      resultRef.current = null;
      setResult(null);
    }
  }

  function setTrack(track: TrackKey, value: Track | null) {
    setTracks((prev) => {
      const next = { ...prev };
      next[track] = value;
      return next;
    });
  }

  async function pick(track: TrackKey, file: File | undefined) {
    if (!file) return;
    dropResult();
    setNotice("");
    setState("idle");
    const rejected: Track = { ...EMPTY_TRACK, name: file.name, size: sizeLabel(file.size) };
    if (file.size > FREE_LIMITS.maxFileBytes) {
      setTrack(track, { ...rejected, error: "too_large" });
      setState("error");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setTrack(track, { ...rejected, error: "read_failed" });
      setState("error");
      return;
    }
    let parsed: ParsedSub;
    try {
      parsed = parseSubtitle(text);
    } catch (error) {
      if (error instanceof SubtitleError) {
        setTrack(track, { ...rejected, error: "not_subtitle" });
        setState("error");
        return;
      }
      throw error;
    }
    if (parsed.cues.length > FREE_LIMITS.maxCues) {
      setTrack(track, { ...rejected, cueCount: parsed.cues.length, error: "too_many_cues" });
      setState("error");
      return;
    }
    setTrack(track, {
      name: file.name,
      size: sizeLabel(file.size),
      cues: parsed.cues,
      cueCount: parsed.cues.length,
      parsed,
      error: null,
    });
  }

  function removeTrack(track: TrackKey) {
    dropResult();
    setNotice("");
    setTrack(track, null);
    setState("idle");
  }

  function clearAll() {
    dropResult();
    setNotice("");
    setStage("");
    setTrack("a", null);
    setTrack("b", null);
    setState("idle");
  }

  function trackErrorText(track: Track | null): string {
    if (!track?.error) return "";
    switch (track.error) {
      case "too_large":
        return formatMessage(t.errTooLarge, { name: track.name, limit: sizeLimit });
      case "too_many_cues":
        return formatMessage(t.errTooManyCues, { name: track.name, count: String(track.cueCount), limit: cueLimit });
      case "not_subtitle":
        return formatMessage(t.errNotSubtitle, { name: track.name });
      case "read_failed":
        return formatMessage(t.errReadFailed, { name: track.name });
    }
  }

  async function merge() {
    const a = tracks.a;
    const b = tracks.b;
    if (!a?.cues || !b?.cues || state === "working") return;
    setState("working");
    setNotice("");
    try {
      setStage(t.stageReadA);
      await sleep(90);
      setStage(t.stageReadB);
      await sleep(90);
      setStage(t.stagePair);
      await sleep(50);
      const pairs = pairTracks(a.cues, b.cues, strict ? TOLERANCE_STRICT : TOLERANCE_AUTO);
      const stats = mergeStats(a.cues, b.cues, pairs);
      setStage(t.stageWrite);
      const srt = renderSrt(pairs);
      const ass = renderAss(pairs, a.parsed?.style, { x: a.parsed?.playResX, y: a.parsed?.playResY });
      await sleep(50);
      dropResult();
      const next: MergeResult = {
        pairs,
        stats,
        urls: {
          srt: URL.createObjectURL(new Blob([srt], { type: "application/x-subrip" })),
          ass: URL.createObjectURL(new Blob([ass], { type: "text/x-ssa" })),
        },
      };
      resultRef.current = next;
      setResult(next);
      setStage("");
      setState("success");
    } catch {
      setStage("");
      setNotice(t.errGeneric);
      setState("error");
    }
  }

  // A press on the not-ready button still answers: it points at the first empty input.
  function pointAtMissing() {
    const input = !tracks.a?.cues ? inputA.current : inputB.current;
    input?.focus();
    input?.click();
  }

  function renderTrack(key: TrackKey) {
    const track = tracks[key];
    const inputRef = key === "a" ? inputA : inputB;
    return (
      <div
        className="ss-drop-wrap"
        onDragOver={(event: DragEvent<HTMLDivElement>) => {
          event.preventDefault();
          setOver(key);
        }}
        onDragLeave={() => setOver((prev) => (prev === key ? null : prev))}
        onDrop={(event: DragEvent<HTMLDivElement>) => {
          event.preventDefault();
          setOver(null);
          void pick(key, event.dataTransfer.files?.[0]);
        }}
      >
        <Dropzone
          className={`track-${key}`}
          over={over === key}
          choose={t.chooseFile}
          file={
            <input
              ref={inputRef}
              type="file"
              accept=".srt,.ass,.ssa,.vtt"
              className="ss-file-input"
              aria-label={key === "a" ? t.fileAriaA : t.fileAriaB}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                void pick(key, file);
              }}
            />
          }
        >
          <span className="ss-drop-track">{key === "a" ? t.trackALabel : t.trackBLabel}</span>
          {track && !track.error ? (
            <p className="ss-drop-name">
              {formatMessage(t.fileName, { name: track.name, size: track.size, cues: String(track.cues?.length ?? 0) })}
            </p>
          ) : null}
          {track && track.error ? (
            <p className="ss-drop-name">{formatMessage(t.fileNameNoCues, { name: track.name, size: track.size })}</p>
          ) : null}
          {!track ? <p className="ss-drop-hint">{key === "a" ? t.trackADrop : t.trackBDrop}</p> : null}
          {track?.error ? (
            <p className="ss-drop-error" role="alert">
              {trackErrorText(track)}
            </p>
          ) : null}
          {track && !track.error ? (
            <button type="button" className="ss-drop-remove" onClick={() => removeTrack(key)}>
              {t.removeFile}
            </button>
          ) : null}
        </Dropzone>
      </div>
    );
  }

  const pairs = result?.pairs ?? [];
  const primaryChip =
    format === "srt"
      ? { name: "bilingual.srt", url: result?.urls.srt ?? "", label: formatMessage(t.download, { name: "bilingual.srt" }) }
      : { name: "bilingual.ass", url: result?.urls.ass ?? "", label: formatMessage(t.download, { name: "bilingual.ass" }) };
  const altChip =
    format === "srt"
      ? { name: "bilingual.ass", url: result?.urls.ass ?? "", label: formatMessage(t.downloadAlt, { name: "bilingual.ass" }) }
      : { name: "bilingual.srt", url: result?.urls.srt ?? "", label: formatMessage(t.downloadAlt, { name: "bilingual.srt" }) };

  return (
    <ToolFrame
      id="merge"
      label={t.mergeToolLabel}
      state={state}
      error={state === "error" ? (tracks.a?.error ?? tracks.b?.error ?? (notice ? "merge_failed" : "missing_input")) : undefined}
      options={
        <Fields columns={2}>
          <Field label={t.outputFormatLabel} htmlFor="merge-format">
            <select
              id="merge-format"
              value={format}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => setFormat(event.target.value === "ass" ? "ass" : "srt")}
            >
              <option value="srt">{t.formatSrt}</option>
              <option value="ass">{t.formatAss}</option>
            </select>
          </Field>
          <Field label={t.pairingToleranceLabel} htmlFor="merge-tolerance">
            <select
              id="merge-tolerance"
              value={strict ? "strict" : "auto"}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => setStrict(event.target.value === "strict")}
            >
              <option value="auto">{t.toleranceAuto}</option>
              <option value="strict">{t.toleranceStrict}</option>
            </select>
          </Field>
        </Fields>
      }
      optionsLabel={t.moreOptions}
    >
      <div className="ss-pair">
        {renderTrack("a")}
        {renderTrack("b")}
      </div>
      <PrimaryAction
        onClick={() => (ready ? void merge() : pointAtMissing())}
        aria-disabled={ready && state !== "working" ? undefined : "true"}
        aria-busy={state === "working" ? true : undefined}
      >
        {state === "working" ? t.primaryWorking : ready ? t.primaryReady : t.primaryIdle}
      </PrimaryAction>
      <div
        className="ss-progress"
        role="progressbar"
        aria-label={t.progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={state === "success" ? 100 : 65}
      >
        <span />
      </div>
      <p className="ss-stage" aria-live="polite">
        {stage}
      </p>
      {notice ? (
        <p className="ss-tool-error" role="alert">
          {notice}
        </p>
      ) : null}
      {result ? (
        <div className="ss-result" data-tool-output>
          <p className="ss-result-title">{t.resultTitle}</p>
          <div className="cue-preview" data-cue-preview>
            {pairs.slice(0, PREVIEW_CUES).map((pair, index) => (
              <div className="ss-cue" key={index}>
                <time className="ss-cue-time">
                  {srtTime(pair.start)}
                  {"\n"}
                  {srtTime(pair.end)}
                </time>
                <div className="ss-cue-lines">
                  {pair.main ? <div className="cue-line-main">{pair.main.join("\n")}</div> : null}
                  {pair.second ? <div className="cue-line-second">{pair.second.join("\n")}</div> : null}
                </div>
              </div>
            ))}
          </div>
          {pairs.length > PREVIEW_CUES ? (
            <p className="ss-preview-more">{formatMessage(t.previewMore, { count: String(pairs.length - PREVIEW_CUES) })}</p>
          ) : null}
          <p className="ss-stats">
            {result
              ? formatMessage(t.statsLine, {
                  total: String(result.stats.totalCues),
                  pairs: String(result.stats.pairs),
                  pairWord: result.stats.pairs === 1 ? t.pairSingular : t.pairPlural,
                  unpaired: String(result.stats.unpaired),
                })
              : ""}
            {result?.stats.maxDriftMs ? ` · ${formatMessage(t.driftSnapped, { ms: String(result.stats.maxDriftMs) })}` : ""}
          </p>
          {result.stats.unpaired > 0 ? (
            <p className="ss-stats-note">
              {formatMessage(result.stats.unpaired === 1 ? t.unpairedNote : t.unpairedNotePlural, {
                count: String(result.stats.unpaired),
              })}
            </p>
          ) : null}
          <div className="ss-down">
            <a className="ss-down-chip" href={primaryChip.url} download={primaryChip.name}>
              {primaryChip.label}
            </a>
            <a className="ss-down-chip ss-down-alt" href={altChip.url} download={altChip.name}>
              {altChip.label}
            </a>
          </div>
          <button type="button" className="ss-quiet" onClick={clearAll}>
            {t.mergeAgain}
          </button>
        </div>
      ) : null}
    </ToolFrame>
  );
}
