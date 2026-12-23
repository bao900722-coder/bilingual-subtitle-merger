// The bilingual merge engine: parse two single-language subtitle files
// (SRT or ASS), pair their cues by timestamp with a tolerance snap for small
// drift, and write one merged bilingual file in SRT or ASS.
//
// Pure TypeScript, no DOM and no React: the tool imports it in the browser
// and the checks import the same functions against the same fixtures.

export type Cue = { start: number; end: number; lines: string[] };
export type SubKind = "srt" | "ass";

export type ParsedSub = {
  kind: SubKind;
  cues: Cue[];
  /** ASS script info worth carrying into the merged file (track A's). */
  playResX?: number;
  playResY?: number;
  style?: { name: string; fontname: string; fontsize: number };
};

export type Pair = {
  start: number;
  end: number;
  main: string[] | null;
  second: string[] | null;
  /** Track B's start minus Track A's start, when the pair was snapped. */
  driftMs: number | null;
};

export class SubtitleError extends Error {}

// ---- time helpers ----------------------------------------------------------

function ms(n: number): string {
  return String(Math.max(0, Math.round(n))).padStart(3, "0");
}

/** 3661.5 s → "01:01:01,500" (SRT) */
export function srtTime(t: number): string {
  const total = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${ms(total % 1000)}`;
}

/** 3661.5 s → "1:01:01.50" (ASS) */
export function assTime(t: number): string {
  const total = Math.max(0, Math.round(t * 100));
  const h = Math.floor(total / 360000);
  const m = Math.floor((total % 360000) / 6000);
  const s = Math.floor((total % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(total % 100).padStart(2, "0")}`;
}

function srtSeconds(h: string, m: string, s: string, frac: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(frac.padEnd(3, "0")) / 1000;
}

function assSeconds(h: string, m: string, s: string, cs: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(cs.padEnd(2, "0").slice(0, 2)) / 100;
}

// ---- parsing ---------------------------------------------------------------

const SRT_TIME =
  /(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})/;

const ASS_TIME = /^(\d+):(\d{1,2}):(\d{1,2})[.,](\d{1,2})$/;

/** Strip ASS override tags ({\b1}) and turn \N hard breaks into lines. */
function assTextToLines(raw: string): string[] {
  const clean = raw.replace(/\{[^}]*\}/g, "");
  return clean
    .split(/\\N|\\n|\\h/g)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function parseAssEvents(block: string, parsed: ParsedSub): void {
  // Default Dialogue field order when no Format line is present.
  let format = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  const formatLine = block.split("\n").find((l) => /^Format\s*:/i.test(l));
  if (formatLine) {
    format = formatLine.replace(/^Format\s*:/i, "").split(",").map((f) => f.trim().toLowerCase());
  }
  const startIdx = format.indexOf("start");
  const endIdx = format.indexOf("end");
  const textIdx = format.indexOf("text");
  if (startIdx < 0 || endIdx < 0 || textIdx < 0) return;

  for (const line of block.split("\n")) {
    if (!/^Dialogue\s*:/i.test(line)) continue;
    const parts = line.replace(/^Dialogue\s*:/i, "").split(",");
    if (parts.length <= textIdx) continue;
    const text = parts.slice(textIdx).join(","); // commas belong to the text
    const startMatch = ASS_TIME.exec(parts[startIdx].trim());
    const endMatch = ASS_TIME.exec(parts[endIdx].trim());
    if (!startMatch || !endMatch) continue;
    const lines = assTextToLines(text);
    if (lines.length === 0) continue;
    const start = assSeconds(startMatch[1], startMatch[2], startMatch[3], startMatch[4]);
    const end = assSeconds(endMatch[1], endMatch[2], endMatch[3], endMatch[4]);
    if (end > start) parsed.cues.push({ start, end, lines });
  }
}

function parseAssScriptInfo(block: string, parsed: ParsedSub): void {
  for (const line of block.split("\n")) {
    const res = /^PlayRes[Xy]\s*:\s*(\d+)/i.exec(line);
    if (res) {
      if (/x/i.test(res[0])) parsed.playResX = Number(res[1]);
      else parsed.playResY = Number(res[1]);
    }
    const style = /^Style\s*:\s*([^,]+),([^,]+),([\d.]+)/i.exec(line);
    if (style && !parsed.style) {
      parsed.style = { name: style[1].trim(), fontname: style[2].trim(), fontsize: Number(style[3]) };
    }
  }
}

/**
 * Parse an SRT or ASS subtitle's text into cues. Throws SubtitleError when
 * nothing in the text reads as timed cues — a plain text file, a Word dump.
 */
export function parseSubtitle(text: string): ParsedSub {
  const clean = text.replace(/^\uFEFF/, "");
  const isAss = /^\s*\[Script Info\]/im.test(clean) || /^\s*\[V4\+? Styles\]/im.test(clean);

  if (isAss) {
    const parsed: ParsedSub = { kind: "ass", cues: [] };
    const blocks = clean.split(/\r?\n\s*\[?/);
    void blocks;
    const sections = clean.split(/(?=\[[^\]]+\])/);
    for (const section of sections) {
      if (/\[Events\]/i.test(section.split("\n")[0] ?? "")) parseAssEvents(section, parsed);
      else if (/\[Script Info\]/i.test(section.split("\n")[0] ?? "")) parseAssScriptInfo(section, parsed);
    }
    if (parsed.cues.length === 0) {
      // Fault-tolerant: an .ass-looking file whose events never parse is
      // still not something we can pair.
      throw new SubtitleError("no-cues");
    }
    parsed.cues.sort((a, b) => a.start - b.start);
    return parsed;
  }

  // SRT (tolerant: also accepts WebVTT-style timing, missing index lines,
  // \r\n or \n line endings, dots for the millisecond comma).
  const body = clean.replace(/^WEBVTT.*$/im, "");
  const chunks = body.split(/\r?\n\s*\r?\n/);
  const cues: Cue[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/).map((l) => l.trimEnd());
    const timeIdx = lines.findIndex((l) => SRT_TIME.test(l));
    if (timeIdx < 0) continue;
    const m = SRT_TIME.exec(lines[timeIdx]);
    if (!m) continue;
    const textLines = lines
      .slice(timeIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, "").trim())
      .filter((l) => l.length > 0);
    if (textLines.length === 0) continue;
    const start = srtSeconds(m[1], m[2], m[3], m[4]);
    const end = srtSeconds(m[5], m[6], m[7], m[8]);
    if (end <= start) continue;
    cues.push({ start, end, lines: textLines });
  }
  if (cues.length === 0) throw new SubtitleError("no-cues");
  cues.sort((a, b) => a.start - b.start);
  return { kind: "srt", cues };
}

// ---- pairing ---------------------------------------------------------------

/** Snap tolerance in seconds. Auto = 0.5 s (small drift from different
 * releases); Strict = 0 (pair only exact starts). */
/** The free tier's limits, as the pricing contract and every page state them. */
export const FREE_LIMITS = { maxFileBytes: 4 * 1024 * 1024, maxCues: 12000, maxFiles: 2 } as const;

export const TOLERANCE_AUTO = 0.5;
export const TOLERANCE_STRICT = 0;

export function pairTracks(a: Cue[], b: Cue[], toleranceSeconds: number): Pair[] {
  const pairs: Pair[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length) {
      const diff = b[j].start - a[i].start;
      if (Math.abs(diff) <= toleranceSeconds + 1e-9) {
        pairs.push({
          start: a[i].start,
          end: Math.max(a[i].end, b[j].end),
          main: a[i].lines,
          second: b[j].lines,
          driftMs: Math.abs(diff) > 0.001 ? Math.round(diff * 1000) : null,
        });
        i += 1;
        j += 1;
        continue;
      }
      if (a[i].start < b[j].start) {
        pairs.push({ start: a[i].start, end: a[i].end, main: a[i].lines, second: null, driftMs: null });
        i += 1;
      } else {
        pairs.push({ start: b[j].start, end: b[j].end, main: null, second: b[j].lines, driftMs: null });
        j += 1;
      }
      continue;
    }
    if (i < a.length) {
      pairs.push({ start: a[i].start, end: a[i].end, main: a[i].lines, second: null, driftMs: null });
      i += 1;
    } else {
      pairs.push({ start: b[j].start, end: b[j].end, main: null, second: b[j].lines, driftMs: null });
      j += 1;
    }
  }
  pairs.sort((x, y) => x.start - y.start);
  return pairs;
}

export type MergeStats = {
  totalCues: number;
  pairs: number;
  unpaired: number;
  maxDriftMs: number | null;
};

export function mergeStats(a: Cue[], b: Cue[], pairs: Pair[]): MergeStats {
  const totalCues = a.length + b.length;
  const unpaired = pairs.filter((p) => p.main === null || p.second === null).length;
  const drifts = pairs.map((p) => p.driftMs).filter((d): d is number => d !== null);
  return {
    totalCues,
    pairs: pairs.length - unpaired,
    unpaired,
    maxDriftMs: drifts.length > 0 ? Math.max(...drifts.map(Math.abs)) : null,
  };
}

// ---- rendering ---------------------------------------------------------------

export function renderSrt(pairs: Pair[]): string {
  const out: string[] = [];
  let index = 1;
  for (const pair of pairs) {
    out.push(String(index));
    out.push(`${srtTime(pair.start)} --> ${srtTime(pair.end)}`);
    if (pair.main) out.push(...pair.main);
    if (pair.second) out.push(...pair.second);
    out.push("");
    index += 1;
  }
  return out.join("\n");
}

const ASS_HEADER = (style: { name: string; fontname: string; fontsize: number }, playResX: number, playResY: number) =>
  [
    "[Script Info]",
    "Title: Bilingual merge",
    "ScriptType: v4.00+",
    "WrapStyle: 0",
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: ${style.name},${style.fontname},${style.fontsize},&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,1,2,2,15,15,14,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ].join("\n");

export function renderAss(pairs: Pair[], style?: { name: string; fontname: string; fontsize: number }, playRes?: { x?: number; y?: number }): string {
  const st = style ?? { name: "Default", fontname: "Arial", fontsize: 20 };
  const lines = [ASS_HEADER(st, playRes?.x ?? 384, playRes?.y ?? 288)];
  for (const pair of pairs) {
    const text: string[] = [];
    if (pair.main) text.push(...pair.main);
    if (pair.second) text.push(...pair.second);
    lines.push(
      `Dialogue: 0,${assTime(pair.start)},${assTime(pair.end)},${st.name},,0,0,0,,${text.join("\\N")}`,
    );
  }
  return lines.join("\n") + "\n";
}
