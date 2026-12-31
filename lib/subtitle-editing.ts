import { formatSrtTime } from "./subtitles";

/**
 * SRT/VTT editing passes shared by the editing tools: parse + validate once,
 * then clean, dedupe or split. Parsers here keep cue text verbatim (markup
 * survives until cleanSubtitles strips it) and multi-line bodies stay intact.
 */

export type SubtitleEditErrorCode =
  | "not_subtitle"
  | "bad_block"
  | "bad_time"
  | "bad_range"
  | "bad_option";

export class SubtitleEditError extends Error {
  code: SubtitleEditErrorCode;
  /** 1-based cue index when the problem sits in one cue, else undefined */
  cue?: number;
  constructor(code: SubtitleEditErrorCode, message: string, cue?: number) {
    super(message);
    this.code = code;
    this.cue = cue;
  }
}

export type ParsedCue = {
  /** 1-based position in the source */
  index: number;
  start: number; // ms
  end: number; // ms
  /** body lines verbatim — HTML/ASS markup is only stripped by cleanSubtitles */
  lines: string[];
};

const TIME = "(?:\\d{1,3}:)?\\d{1,2}:\\d{2}[.,]\\d{1,3}";
const TIME_LINE = new RegExp(`^(${TIME})[ \\t]+-->[ \\t]+(${TIME})(?:[ \\t].*)?$`);

function toMs(stamp: string, cue: number) {
  const match = stamp.match(/^(\d{1,3}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
  if (!match) throw new SubtitleEditError("bad_time", `Check the timestamp at cue ${cue}.`, cue);
  const hours = match[1] ? Number(match[1].slice(0, -1)) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59) {
    throw new SubtitleEditError("bad_time", `Minutes and seconds must stay under 60 at cue ${cue}.`, cue);
  }
  const total = ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(match[4].padEnd(3, "0"));
  if (!Number.isSafeInteger(total)) {
    throw new SubtitleEditError("bad_time", `Timestamp out of range at cue ${cue}.`, cue);
  }
  return total;
}

/**
 * Parse SRT or WebVTT blocks. Cue text is preserved exactly, including HTML
 * tags, ASS tags and interior blank-free newlines. VTT headers, NOTE, STYLE
 * and REGION blocks are dropped; cue settings after the end time are ignored.
 */
export function parseSrtVtt(raw: string): ParsedCue[] {
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!text.includes("-->")) throw new SubtitleEditError("not_subtitle", "No SRT or WebVTT timing lines found.");
  const blocks = text.trim().split(/\n(?:[ \t]*\n)+/);
  const vtt = /^WEBVTT(?:\s|$)/.test(blocks[0]);
  const cues: ParsedCue[] = [];
  let index = 0;
  for (const block of vtt ? blocks.slice(1) : blocks) {
    if (vtt && /^(NOTE|STYLE|REGION)(?:[ \t]|\n|$)/.test(block)) continue;
    index++;
    const lines = block.split("\n");
    const at = lines[0].includes("-->") ? 0 : lines[1]?.includes("-->") ? 1 : -1;
    if (at < 0) {
      throw new SubtitleEditError("bad_block", `Cue ${index} needs its timing on the first or second line.`, index);
    }
    const match = lines[at].match(TIME_LINE);
    if (!match) throw new SubtitleEditError("bad_block", `Check the timing line of cue ${index}.`, index);
    const start = toMs(match[1], index);
    const end = toMs(match[2], index);
    if (end <= start) throw new SubtitleEditError("bad_range", `Cue ${index} must end after it starts.`, index);
    const body = lines.slice(at + 1);
    if (body.some((line) => line.includes("-->"))) {
      throw new SubtitleEditError("bad_block", `Add a blank line after cue ${index}.`, index);
    }
    cues.push({ index, start, end, lines: body });
  }
  if (!cues.length) throw new SubtitleEditError("not_subtitle", "No timed cues found.");
  return cues;
}

function renderSrt(cues: { start: number; end: number; lines: string[] }[]): string {
  if (!cues.length) return "";
  return (
    cues
      .map((cue, i) => `${i + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${cue.lines.join("\n")}`)
      .join("\n\n") + "\n"
  );
}

/** ---------------------------------------------------------------- clean */

export type CleanChangeKind = "html" | "ass" | "sound" | "speaker" | "spaces" | "empty";

export type CleanOptions = {
  /** strip HTML tags such as <i>…</i> and <font …> (default true) */
  htmlTags?: boolean;
  /** strip ASS override tags such as {\i1} and {\an8} (default true) */
  assTags?: boolean;
  /** collapse runs of spaces/tabs (incl. NBSP, full-width) to one space and trim line edges (default true) */
  extraSpaces?: boolean;
  /** remove [bracketed] sound cues such as [Music] or [掌声] (default false — sound cues are kept) */
  soundCues?: boolean;
  /** uppercase Latin speaker labels at line start, e.g. "sarah:" → "SARAH:" (default false) */
  speakerLabels?: boolean;
};

export type CleanChange = {
  /** 1-based cue index in the source */
  index: number;
  /** 1-based index in the returned SRT, or null when the cue was removed */
  outIndex: number | null;
  before: string[];
  after: string[];
  /** what changed, in pass order; empty when the cue is untouched */
  changes: CleanChangeKind[];
};

export type CleanResult = { srt: string; changes: CleanChange[] };

const HTML_TAG = /<\/?(?:[a-z]|\d)[^>]*>/gi;
const ASS_TAG = /\{[^}]*\}/g;
const SOUND_CUE = /\[[^\]\n]*\]/g;
const SPACE_RUN = /[ \t 　]+/g;
const SPACE_EDGE = /^[ \t 　]+|[ \t 　]+$/g;
const SPEAKER_LABEL = /^([-–—]?\s*)([A-Z][A-Z0-9 .’'-]*)(\s*:)/;

const CLEAN_DEFAULTS: Required<CleanOptions> = {
  htmlTags: true,
  assTags: true,
  extraSpaces: true,
  soundCues: false,
  speakerLabels: false,
};

const CLEAN_ORDER: CleanChangeKind[] = ["html", "ass", "sound", "speaker", "spaces", "empty"];

/**
 * Clean every cue and drop the empty ones. Surviving cues keep their timing
 * and are renumbered; every source cue gets a CleanChange, untouched ones
 * included, so the UI can diff cue by cue.
 */
export function cleanSubtitles(raw: string, options: CleanOptions = {}): CleanResult {
  if (options === null || typeof options !== "object") {
    throw new SubtitleEditError("bad_option", "cleanSubtitles options must be an object.");
  }
  for (const key of Object.keys(CLEAN_DEFAULTS) as (keyof CleanOptions)[]) {
    const value = options[key];
    if (value !== undefined && typeof value !== "boolean") {
      throw new SubtitleEditError("bad_option", `cleanSubtitles option "${key}" must be a boolean.`);
    }
  }
  const o = { ...CLEAN_DEFAULTS, ...options };
  const changes: CleanChange[] = [];
  const kept: ParsedCue[] = [];
  for (const cue of parseSrtVtt(raw)) {
    const kinds = new Set<CleanChangeKind>();
    const after: string[] = [];
    for (const line of cue.lines) {
      let text = line;
      if (o.assTags) {
        const next = text.replace(ASS_TAG, "");
        if (next !== text) {
          kinds.add("ass");
          text = next;
        }
      }
      if (o.htmlTags) {
        const next = text.replace(HTML_TAG, "");
        if (next !== text) {
          kinds.add("html");
          text = next;
        }
      }
      if (o.soundCues) {
        const next = text.replace(SOUND_CUE, "");
        if (next !== text) {
          kinds.add("sound");
          text = next;
        }
      }
      if (o.speakerLabels) {
        const next = text.replace(SPEAKER_LABEL, (_, lead: string) => lead);
        if (next !== text) {
          kinds.add("speaker");
          text = next;
        }
      }
      if (o.extraSpaces) {
        const next = text.replace(SPACE_RUN, " ").replace(SPACE_EDGE, "");
        if (next !== text) {
          kinds.add("spaces");
          text = next;
        }
      }
      if (text.trim()) after.push(text);
    }
    const removed = after.length === 0;
    if (removed) kinds.add("empty");
    else kept.push({ ...cue, lines: after });
    changes.push({
      index: cue.index,
      outIndex: removed ? null : kept.length,
      before: cue.lines,
      after,
      changes: CLEAN_ORDER.filter((kind) => kinds.has(kind)),
    });
  }
  return { srt: renderSrt(kept), changes };
}

/** ------------------------------------------------------------ duplicate */

export type DuplicateMatch = {
  /** 1-based source cue indices of the merged run, in order */
  indices: number[];
  /** the shared text after trimming (case, punctuation and inner newlines preserved) */
  text: string;
  /** merged window: earliest start, latest end (ms) */
  start: number;
  end: number;
};

export type DuplicateResult = { srt: string; matches: DuplicateMatch[] };

/**
 * Merge runs of adjacent duplicate cues. Adjacent means consecutive in the
 * source order; a run continues while the text matches after trimming (case,
 * punctuation and interior newlines are significant) and the gap to the
 * previous cue is at most maxGapMs — overlapping or touching cues have a
 * negative or zero gap and always chain. A merged cue takes the earliest
 * start and the latest end of its run. Listing a cue's source index in
 * excludedIndices drops the whole match it took part in, leaving those cues
 * untouched in the SRT.
 */
export function duplicateSubtitles(raw: string, maxGapMs: number, excludedIndices: number[] = []): DuplicateResult {
  if (!Number.isSafeInteger(maxGapMs) || maxGapMs < 0) {
    throw new SubtitleEditError("bad_option", "maxGapMs must be a whole number of milliseconds of 0 or more.");
  }
  const cues = parseSrtVtt(raw);
  const excluded = new Set<number>();
  for (const index of excludedIndices) {
    if (!Number.isSafeInteger(index) || index < 1 || index > cues.length) {
      throw new SubtitleEditError("bad_option", `excludedIndices entry ${index} is not a cue between 1 and ${cues.length}.`);
    }
    excluded.add(index);
  }
  const keys = cues.map((cue) => cue.lines.join("\n").trim());
  const merged: { start: number; end: number; lines: string[] }[] = [];
  const matches: DuplicateMatch[] = [];
  let at = 0;
  while (at < cues.length) {
    let last = at;
    while (
      last + 1 < cues.length &&
      keys[last + 1] === keys[at] &&
      cues[last + 1].start - cues[last].end <= maxGapMs
    ) {
      last++;
    }
    if (last > at) {
      const run = cues.slice(at, last + 1);
      const indices = run.map((cue) => cue.index);
      const start = run.reduce((earliest, cue) => Math.min(earliest, cue.start), run[0].start);
      const end = run.reduce((latest, cue) => Math.max(latest, cue.end), run[0].end);
      matches.push({ indices, text: keys[at], start, end });
      if (indices.some((index) => excluded.has(index))) {
        merged.push(...run);
      } else {
        merged.push({ start, end, lines: keys[at].split("\n") });
      }
      at = last + 1;
    } else {
      merged.push(cues[at]);
      at++;
    }
  }
  return { srt: renderSrt(merged), matches };
}

/** ---------------------------------------------------------------- split */

export type SplitOptions =
  | { mode: "cut"; cuts: number[]; zero?: boolean }
  | { mode: "equal"; parts: number; zero?: boolean }
  | { mode: "count"; perPart: number; zero?: boolean };

/** splitSubtitles never returns more than this many non-empty parts */
export const SPLIT_PART_LIMIT = 100;

/**
 * Split a track into SRT strings, at most SPLIT_PART_LIMIT non-empty parts,
 * each renumbered from 1.
 *
 * - "cut": slice at the given times in ms. Cues crossing a cut are clipped
 *   into the two windows. With zero, each window's times are reset by its
 *   cut point (the first window starts at 0 and keeps its times).
 * - "equal": split the cue list into parts near-equal by cue count.
 * - "count": chunks of perPart cues each; the last chunk may be smaller.
 *
 * With zero on "equal"/"count", each group is reset by its first cue's
 * start. Without zero, every part keeps the original times.
 */
export function splitSubtitles(raw: string, options: SplitOptions): string[] {
  if (options === null || typeof options !== "object") {
    throw new SubtitleEditError("bad_option", "splitSubtitles needs options with a mode.");
  }
  const zero = options.zero === true;
  const cues = parseSrtVtt(raw);
  const parts: { cues: ParsedCue[]; shift: number }[] = [];
  if (options.mode === "cut") {
    const cuts = options.cuts;
    if (!Array.isArray(cuts)) throw new SubtitleEditError("bad_option", "cuts must be an array of times in ms.");
    let edge = 0;
    for (const cut of cuts) {
      if (!Number.isSafeInteger(cut) || cut <= edge) {
        throw new SubtitleEditError("bad_option", "Cuts must be whole milliseconds, positive and strictly increasing.");
      }
      edge = cut;
    }
    const lastEnd = cues.reduce((latest, cue) => Math.max(latest, cue.end), cues[0].end);
    const bounds = [0, ...cuts];
    for (let k = 0; k < bounds.length; k++) {
      const from = bounds[k];
      if (from > lastEnd) break; // every remaining window sits past the last cue
      const to = k + 1 < bounds.length ? bounds[k + 1] : Number.POSITIVE_INFINITY;
      const group: ParsedCue[] = [];
      for (const cue of cues) {
        const start = Math.max(cue.start, from);
        const end = Math.min(cue.end, to);
        if (start < end) group.push({ ...cue, start, end });
      }
      if (group.length) parts.push({ cues: group, shift: zero ? from : 0 });
    }
  } else if (options.mode === "equal") {
    const count = options.parts;
    if (!Number.isSafeInteger(count) || count < 1 || count > cues.length) {
      throw new SubtitleEditError("bad_option", `parts must be a whole number between 1 and ${cues.length}.`);
    }
    const size = Math.floor(cues.length / count);
    const extra = cues.length % count;
    let at = 0;
    for (let k = 0; k < count; k++) {
      const take = size + (k < extra ? 1 : 0);
      const group = cues.slice(at, at + take);
      at += take;
      parts.push({ cues: group, shift: zero ? group[0].start : 0 });
    }
  } else if (options.mode === "count") {
    const perPart = options.perPart;
    if (!Number.isSafeInteger(perPart) || perPart < 1) {
      throw new SubtitleEditError("bad_option", "perPart must be a whole number of 1 or more.");
    }
    for (let at = 0; at < cues.length; at += perPart) {
      const group = cues.slice(at, at + perPart);
      parts.push({ cues: group, shift: zero ? group[0].start : 0 });
    }
  } else {
    throw new SubtitleEditError("bad_option", 'splitSubtitles mode must be "cut", "equal" or "count".');
  }
  if (parts.length > SPLIT_PART_LIMIT) {
    throw new SubtitleEditError("bad_option", `splitSubtitles would produce ${parts.length} parts, over the limit of ${SPLIT_PART_LIMIT}.`);
  }
  return parts.map((part) =>
    renderSrt(part.cues.map((cue) => ({ ...cue, start: cue.start - part.shift, end: cue.end - part.shift }))),
  );
}
