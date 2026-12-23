// The merge engine: parse SRT/VTT text, pair the two tracks by timing, render
// the bilingual file. Free tool — everything here runs in the browser; nothing
// uploads. The plan's supported-formats table lists SRT and VTT only: no ASS.

export const TOLERANCE_AUTO = 500; // ms of drift the auto pairing still snaps
export const TOLERANCE_STRICT = 0; // exact starts only

export const FREE_LIMITS = {
  maxFileBytes: 4 * 1024 * 1024, // per track, the free tier's file limit
  maxCues: 12000, // per track
  maxFiles: 2,
} as const;

export type SubtitleErrorCode = "not_subtitle" | "too_large" | "too_many_cues";

/** Thrown by parseSubtitle; the tool maps the code to its strings. */
export class SubtitleError extends Error {
  code: SubtitleErrorCode;
  constructor(code: SubtitleErrorCode) {
    super(code);
    this.code = code;
  }
}

export type SubCue = {
  start: number; // ms from the film's start
  end: number; // ms
  lines: string[];
};

export type SubKind = "srt" | "vtt";

export type ParsedSub = {
  kind: SubKind;
  cues: SubCue[];
};

/**
 * One merged row. When both tracks have a cue, the pair keeps Track A's
 * timing (Track A is the original line; the second line rides its window).
 * mainTime/secondTime keep each side's own cue window so a hand fix can
 * split a pair again.
 */
export type Pair = {
  start: number;
  end: number;
  main: string[] | null; // Track A lines (original language)
  second: string[] | null; // Track B lines (second language)
  /** ms the second track's timing was snapped by; null when strict, unpaired or paired by hand */
  driftMs: number | null;
  mainTime?: { start: number; end: number };
  secondTime?: { start: number; end: number };
};

const CUE_TIME =
  /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

/** SRT and VTT are told apart by the WEBVTT header; anything else is SRT. */
export function detectKind(text: string): SubKind {
  return /^\uFEFF?\s*WEBVTT\b/m.test(text) ? "vtt" : "srt";
}

const toMs = (h: string, m: string, s: string, frac: string) => {
  const ms = Number(frac.padEnd(3, "0").slice(0, 3));
  return (Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000 + ms;
};

/** Parse pasted SRT/VTT text. Throws SubtitleError("not_subtitle") when no cue survives. */
export function parseSubtitle(raw: string): ParsedSub {
  const text = raw.replace(/^\uFEFF/, "");
  if (!text.trim()) throw new SubtitleError("not_subtitle");
  const kind = detectKind(text);
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const cues: SubCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => line.trim().length > 0);
    if (!lines.length) continue;
    const timeIndex = lines.findIndex((line) => CUE_TIME.test(line));
    if (timeIndex < 0) continue; // WEBVTT header, NOTE, STYLE, REGION blocks
    const match = lines[timeIndex].match(CUE_TIME);
    if (!match) continue;
    const start = toMs(match[1], match[2], match[3], match[4]);
    const end = toMs(match[5], match[6], match[7], match[8]);
    if (!(end > start)) continue;
    const body = lines
      .slice(timeIndex + 1)
      .map((line) => line.replace(/<\/?[^>]+>/g, "").trim())
      .filter((line) => line.length > 0);
    if (!body.length) continue;
    cues.push({ start, end, lines: body });
  }
  if (!cues.length) throw new SubtitleError("not_subtitle");
  return { kind, cues };
}

/**
 * Pair Track A (main) against Track B by timing. Both lists are sorted by
 * start; a two-pointer pass keeps it linear even at the 12,000-cue limit.
 * Auto snaps drift up to `tolerance` ms (the pair keeps Track A's timing);
 * Strict pairs exact starts only.
 */
export function pairTracks(main: SubCue[], second: SubCue[], tolerance: number): Pair[] {
  const a = [...main].sort((x, y) => x.start - y.start);
  const b = [...second].sort((x, y) => x.start - y.start);
  const pairs: Pair[] = [];
  let p = 0;
  for (const cue of a) {
    while (p < b.length && b[p].start + tolerance < cue.start) {
      // this Track B cue is too early for any remaining Track A cue
      pairs.push(unpairedSecond(b[p]));
      p += 1;
    }
    if (p < b.length && Math.abs(b[p].start - cue.start) <= tolerance) {
      const other = b[p];
      p += 1;
      pairs.push({
        start: cue.start,
        end: Math.max(cue.end, other.end),
        main: cue.lines,
        second: other.lines,
        driftMs: other.start - cue.start,
        mainTime: { start: cue.start, end: cue.end },
        secondTime: { start: other.start, end: other.end },
      });
    } else {
      pairs.push({
        start: cue.start,
        end: cue.end,
        main: cue.lines,
        second: null,
        driftMs: null,
        mainTime: { start: cue.start, end: cue.end },
      });
    }
  }
  while (p < b.length) {
    pairs.push(unpairedSecond(b[p]));
    p += 1;
  }
  pairs.sort((x, y) => x.start - y.start || (x.main ? -1 : 1));
  return pairs;
}

const unpairedSecond = (cue: SubCue): Pair => ({
  start: cue.start,
  end: cue.end,
  main: null,
  second: cue.lines,
  driftMs: null,
  secondTime: { start: cue.start, end: cue.end },
});

export type MergeStats = {
  total: number;
  pairs: number;
  unpaired: number;
  maxDriftMs: number;
};

export function mergeStats(pairs: Pair[]): MergeStats {
  let paired = 0;
  let unpaired = 0;
  let drift = 0;
  for (const pair of pairs) {
    if (pair.main && pair.second) {
      paired += 1;
      drift = Math.max(drift, Math.abs(pair.driftMs ?? 0));
    } else {
      unpaired += 1;
    }
  }
  return { total: pairs.length, pairs: paired, unpaired, maxDriftMs: drift };
}

/** Hand fix: split a merged pair back into its two unpaired lines. */
export function splitPair(pairs: Pair[], index: number): Pair[] {
  const pair = pairs[index];
  if (!pair) return pairs;
  const halves: Pair[] = [];
  if (pair.main) {
    halves.push({
      start: pair.mainTime?.start ?? pair.start,
      end: pair.mainTime?.end ?? pair.end,
      main: pair.main,
      second: null,
      driftMs: null,
      mainTime: pair.mainTime,
    });
  }
  if (pair.second) {
    halves.push({
      start: pair.secondTime?.start ?? pair.start,
      end: pair.secondTime?.end ?? pair.end,
      main: null,
      second: pair.second,
      driftMs: null,
      secondTime: pair.secondTime,
    });
  }
  const rest = pairs.slice(0, index).concat(halves.length ? halves : [pair], pairs.slice(index + 1));
  return rest.sort((x, y) => x.start - y.start);
}

/** Hand fix: pair an unpaired line with its nearest unpaired line on the other track. */
export function pairWithNearest(pairs: Pair[], index: number): Pair[] {
  const pair = pairs[index];
  if (!pair || (pair.main && pair.second)) return pairs;
  const fromMain = Boolean(pair.main);
  let best = -1;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let i = 0; i < pairs.length; i += 1) {
    if (i === index) continue;
    const other = pairs[i];
    if (other.main && other.second) continue;
    if (Boolean(other.main) === fromMain) continue; // same track
    const diff = Math.abs(other.start - pair.start);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  if (best < 0) return pairs;
  const mainSide = fromMain ? pair : pairs[best];
  const secondSide = fromMain ? pairs[best] : pair;
  const merged: Pair = {
    start: mainSide.start,
    end: Math.max(mainSide.end, secondSide.end),
    main: mainSide.main,
    second: secondSide.second,
    driftMs: null, // paired by hand, not snapped
    mainTime: mainSide.mainTime,
    secondTime: secondSide.secondTime,
  };
  const rest = pairs.filter((_, i) => i !== index && i !== best).concat([merged]);
  return rest.sort((x, y) => x.start - y.start);
}

const pad = (value: number, width: number) => String(value).padStart(width, "0");

export function formatSrtTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(clamped / 3600000), 2)}:${pad(Math.floor(clamped / 60000) % 60, 2)}:${pad(Math.floor(clamped / 1000) % 60, 2)},${pad(clamped % 1000, 3)}`;
}

export function formatVttTime(ms: number): string {
  return formatSrtTime(ms).replace(",", ".");
}

function renderCues(pairs: Pair[], time: (ms: number) => string): string {
  const blocks: string[] = [];
  let index = 0;
  for (const pair of pairs) {
    const lines = [...(pair.main ?? []), ...(pair.second ?? [])];
    if (!lines.length) continue;
    index += 1;
    blocks.push(`${index}\n${time(pair.start)} --> ${time(pair.end)}\n${lines.join("\n")}`);
  }
  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

/** The bilingual SRT: one numbered cue per pair, original line then translation. */
export function renderSrt(pairs: Pair[]): string {
  return renderCues(pairs, formatSrtTime);
}

/** The bilingual WebVTT, same cues with VTT's dot-millisecond timestamps. */
export function renderVtt(pairs: Pair[]): string {
  return "WEBVTT\n\n" + renderCues(pairs, formatVttTime);
}

/** A pasted track's size, for the free-limit check (4 MiB per track). */
export function textBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}
