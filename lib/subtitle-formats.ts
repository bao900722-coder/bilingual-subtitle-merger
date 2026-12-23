// Subtitle formats beyond SRT and VTT: ASS/SSA, LRC, SBV, TTML, SAMI, CEA-608
// SCC, EBU STL, timed TXT and cue JSON. The plan's F1 freezes these as the
// merger's input formats; each parser is hand-written because the npm
// `subtitle` package reads SRT/VTT only. Every parser here returns plain cues
// (possibly empty — the caller turns an empty result into its not-a-subtitle
// error) and never throws, so lib/subtitles.ts stays the single error path.

import type { SubCue } from "./subtitles";

const clockMs = (hours: number, minutes: number, seconds: number, fracMs: number) =>
  (hours * 3600 + minutes * 60 + seconds) * 1000 + fracMs;

/** "<br>" tags become line breaks, every other tag disappears. */
const stripTags = (value: string) =>
  value.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "");

const decodeEntities = (value: string) =>
  value
    .replace(/&nbsp;?/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));

const toLines = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** A plain clock as SRT writes it — used to show STL cues as editable text. */
const srtTime = (ms: number): string => {
  const clamped = Math.max(0, Math.round(ms));
  const pad = (value: number, width: number) => String(value).padStart(width, "0");
  return `${pad(Math.floor(clamped / 3600000), 2)}:${pad(Math.floor(clamped / 60000) % 60, 2)}:${pad(
    Math.floor(clamped / 1000) % 60,
    2,
  )},${pad(clamped % 1000, 3)}`;
};

// ---------------------------------------------------------------- ASS / SSA

const assTime = (value: string): number => {
  const match = value.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})\.(\d{1,2})$/);
  return match
    ? clockMs(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4].padEnd(2, "0")) * 10)
    : NaN;
};

const assLines = (body: string) =>
  toLines(
    decodeEntities(body.replace(/\{[^}]*\}/g, "").replace(/\\h/g, " ")).replace(/\\[Nn]/g, "\n"),
  );

export function parseAss(text: string): SubCue[] {
  const lines = text.split(/\r?\n/);
  const eventsAt = lines.findIndex((line) => /^\s*\[Events\]/i.test(line));
  if (eventsAt < 0) return [];
  let fields = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  const cues: SubCue[] = [];
  for (let i = eventsAt + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*\[/.test(line)) break;
    const format = line.match(/^\s*Format\s*:\s*(.+)$/i);
    if (format) {
      fields = format[1].split(",").map((field) => field.trim().toLowerCase());
      continue;
    }
    const dialogue = line.match(/^\s*Dialogue\s*:\s*(.+)$/i);
    if (!dialogue) continue;
    const parts = dialogue[1].split(",");
    const startAt = fields.indexOf("start");
    const endAt = fields.indexOf("end");
    const textAt = fields.indexOf("text");
    if (startAt < 0 || endAt < 0 || textAt < 0 || parts.length <= Math.max(startAt, endAt)) continue;
    const body = parts.slice(textAt).join(","); // the text field is last and may hold commas
    const start = assTime(parts[startAt]);
    const end = assTime(parts[endAt]);
    const cueLines = assLines(body);
    if (Number.isFinite(start) && end > start && cueLines.length) cues.push({ start, end, lines: cueLines });
  }
  return cues;
}

// ---------------------------------------------------------------------- LRC

const LRC_STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrc(text: string): SubCue[] {
  const offsetMatch = text.match(/^\s*\[offset\s*:\s*(-?\d+)\s*\]/im);
  const offset = offsetMatch ? Number(offsetMatch[1]) : 0;
  const found: { start: number; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const stamps = [...line.matchAll(LRC_STAMP)];
    if (!stamps.length) continue;
    const body = line.replace(LRC_STAMP, "").replace(/<[^>]*>/g, "").trim();
    if (!body) continue;
    for (const stamp of stamps) {
      const fracMs = stamp[3] === undefined ? 0 : Number(stamp[3].padEnd(3, "0"));
      found.push({
        start: clockMs(0, Number(stamp[1]), Number(stamp[2]), fracMs) - offset,
        lines: [body],
      });
    }
  }
  found.sort((x, y) => x.start - y.start);
  return found.map((cue, index) => ({
    start: Math.max(0, cue.start),
    end:
      index + 1 < found.length ? Math.max(cue.start + 700, found[index + 1].start) : cue.start + 5000,
    lines: cue.lines,
  }));
}

// ---------------------------------------------------------------------- SBV

const SBV_TIME =
  /^(\d{1,2}):(\d{2}):(\d{2})\.(\d{3})\s*,\s*(\d{1,2}):(\d{2}):(\d{2})\.(\d{3})\s*$/;

export function parseSbv(text: string): SubCue[] {
  const cues: SubCue[] = [];
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n").filter((line) => line.trim());
    if (lines.length < 2) continue;
    const match = lines[0].match(SBV_TIME);
    if (!match) continue;
    const start = clockMs(Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4]));
    const end = clockMs(Number(match[5]), Number(match[6]), Number(match[7]), Number(match[8]));
    const body = toLines(decodeEntities(stripTags(lines.slice(1).join("\n"))));
    if (end > start && body.length) cues.push({ start, end, lines: body });
  }
  return cues;
}

// --------------------------------------------------------------------- TTML

const TTML_P = /<p\b([^>]*)>([\s\S]*?)<\/p\s*>/gi;

const attrValue = (attrs: string, name: string): string | null => {
  const match = attrs.match(
    new RegExp(`(?:^|\\s)(?:tt:)?${name}\\s*=\\s*"([^"]*)"|(?:^|\\s)(?:tt:)?${name}\\s*=\\s*'([^']*)'`, "i"),
  );
  return match ? match[1] ?? match[2] : null;
};

const ttmlTime = (value: string): number => {
  const clock = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)$/);
  if (clock) return (Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000;
  const count = value.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h|f)?$/);
  if (!count) return NaN;
  const n = Number(count[1]);
  if (count[2] === "ms") return n;
  if (count[2] === "m") return n * 60000;
  if (count[2] === "h") return n * 3600000;
  if (count[2] === "f") return Math.round((n / 25) * 1000);
  return n * 1000;
};

export function parseTtml(text: string): SubCue[] {
  const cues: SubCue[] = [];
  for (const match of text.matchAll(TTML_P)) {
    const begin = attrValue(match[1], "begin");
    if (!begin) continue;
    const start = ttmlTime(begin);
    if (!Number.isFinite(start)) continue;
    const endAttr = attrValue(match[1], "end");
    const durAttr = attrValue(match[1], "dur");
    let end = endAttr ? ttmlTime(endAttr) : NaN;
    if (!Number.isFinite(end) && durAttr) {
      const duration = ttmlTime(durAttr);
      if (Number.isFinite(duration)) end = start + duration;
    }
    if (!Number.isFinite(end)) end = start + 3000;
    const body = toLines(decodeEntities(stripTags(match[2])));
    if (!body.length) continue;
    cues.push({ start, end: Math.max(end, start + 200), lines: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

// --------------------------------------------------------------------- SAMI

export function parseSmi(text: string): SubCue[] {
  const syncRe = /<sync\s+start\s*=\s*"?(-?\d+)"?[^>]*>/gi;
  const marks: { start: number; body: string }[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(syncRe)) {
    const body = decodeEntities(stripTags(text.slice(lastIndex, match.index ?? 0)));
    marks.push({ start: Number(match[1]), body });
    lastIndex = (match.index ?? 0) + match[0].length;
  }
  const cues: SubCue[] = [];
  let open: { start: number; lines: string[] } | null = null;
  const close = (at: number) => {
    if (open && Number.isFinite(at)) {
      cues.push({ start: open.start, end: Math.max(open.start + 200, at), lines: open.lines });
      open = null;
    }
  };
  for (const mark of marks) {
    const lines = toLines(mark.body);
    close(mark.start);
    if (lines.length) open = { start: mark.start, lines };
  }
  const tail = decodeEntities(stripTags(text.slice(lastIndex)));
  const tailLines = toLines(tail);
  if (tailLines.length && open) {
    cues.push({ start: open.start, end: Math.max(open.start + 200, open.start + 5000), lines: tailLines });
    open = null;
  }
  if (open) cues.push({ start: open.start, end: open.start + 5000, lines: open.lines });
  return cues.sort((x, y) => x.start - y.start);
}

// ---------------------------------------------------------------------- SCC

const SCC_ROW = [11, 1, 3, 12, 14, 5, 7, 9]; // PAC first byte 0x10..0x17 → caption row
const SCC_CHARS: Record<number, string> = {
  0x26: "♪",
  0x27: "’",
  0x2a: "è",
  0x2b: "â",
  0x2c: "ê",
  0x2e: "î",
  0x2f: "é",
};
const ccChar = (byte: number): string =>
  byte >= 0x20 && byte <= 0x7f ? SCC_CHARS[byte] ?? String.fromCharCode(byte) : "";

export function parseScc(text: string): SubCue[] {
  const cues: SubCue[] = [];
  const rows = new Map<number, string>();
  let row = 15;
  let open: { start: number; lines: string[] } | null = null;
  let roll = false;
  const rowsText = () =>
    [...rows.entries()]
      .filter(([r, line]) => r > 0 && line.trim())
      .sort((x, y) => x[0] - y[0])
      .map(([, line]) => line.trim());
  const emit = (endMs: number) => {
    if (open && open.lines.length) {
      cues.push({ start: open.start, end: Math.max(open.start + 200, endMs), lines: open.lines });
    }
    open = null;
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const time = rawLine.match(/^\s*(\d{1,2}):(\d{2}):(\d{2}):(\d{2})/);
    if (!time) continue;
    const ms = clockMs(
      Number(time[1]),
      Number(time[2]),
      Number(time[3]),
      Math.round(Number(time[4]) * (1000 / 30)),
    );
    for (const token of rawLine.slice(time[0].length).split(/\s+/)) {
      if (!/^[0-9a-f]{4}$/i.test(token)) continue;
      const b1 = parseInt(token.slice(0, 2), 16) & 0x7f;
      const b2 = parseInt(token.slice(2), 16) & 0x7f;
      if (b1 >= 0x10 && b1 <= 0x1f && b2 >= 0x20 && b2 <= 0x3f) {
        if (b2 === 0x20) roll = false; // RCL — resume caption loading (pop-on)
        else if (b2 === 0x25 || b2 === 0x26 || b2 === 0x27) {
          roll = true; // roll-up captions
          rows.clear();
          open = { start: ms, lines: [] };
        } else if (b2 === 0x2c) {
          if (roll) {
            const lines = rowsText();
            rows.clear();
            if (open && lines.length) {
              cues.push({ start: open.start, end: Math.max(open.start + 200, ms), lines });
              open = { start: ms, lines: [] };
            }
          } else {
            // EOC — end of caption: what was loaded now displays
            const lines = rowsText();
            rows.clear();
            if (lines.length) {
              emit(ms);
              open = { start: ms, lines };
            }
          }
        } else if (b2 === 0x2e) emit(ms); // EDM — erase displayed memory
        else if (b2 === 0x2f) rows.clear(); // ENM — erase non-displayed memory
        else if (b2 === 0x21 && rows.has(row)) rows.set(row, (rows.get(row) ?? "").slice(0, -1));
        else if (b2 === 0x24 && rows.has(row)) rows.set(row, "");
        continue;
      }
      if (b1 >= 0x10 && b1 <= 0x17 && b2 >= 0x40) {
        row = SCC_ROW[b1 - 0x10] + (b2 & 1 ? 1 : 0);
        if (!rows.has(row)) rows.set(row, "");
        continue;
      }
      if (b1 >= 0x20 && b1 <= 0x7f) {
        const at = rows.has(row) ? row : 15;
        rows.set(at, (rows.get(at) ?? "") + ccChar(b1) + (b2 >= 0x20 && b2 <= 0x7f ? ccChar(b2) : ""));
      }
    }
  }
  if (open && open.lines.length) {
    cues.push({ start: open.start, end: open.start + 3000, lines: open.lines });
  }
  return cues.sort((x, y) => x.start - y.start);
}

// ----------------------------------------------------------- EBU STL (binary)

export function looksLikeStl(bytes: Uint8Array): boolean {
  return bytes.length > 1024 + 128 && bytes[0] === 0x53 && bytes[1] === 0x54 && bytes[2] === 0x4c;
}

export function parseStlBytes(bytes: Uint8Array): SubCue[] {
  const bcd = (byte: number) => (byte >> 4) * 10 + (byte & 0x0f);
  const timeAt = (off: number) =>
    (bcd(bytes[off]) * 3600 + bcd(bytes[off + 1]) * 60 + bcd(bytes[off + 2])) * 1000 +
    Math.round(bcd(bytes[off + 3]) * 40);
  const textAt = (off: number) => {
    let out = "";
    for (let i = off; i < off + 112 && i < bytes.length; i += 1) {
      const byte = bytes[i];
      if (byte === 0x8a) out += "\n";
      else if (byte >= 0x80 && byte <= 0x8f) continue; // alignment and box codes
      else if (byte >= 0xa0 || (byte >= 0x20 && byte <= 0x7e)) out += String.fromCharCode(byte);
    }
    return out;
  };
  const cues: SubCue[] = [];
  const blocks = Math.floor((bytes.length - 1024) / 128);
  for (let index = 0; index < blocks; index += 1) {
    const off = 1024 + index * 128;
    const serial = bytes[off] | (bytes[off + 1] << 8);
    const text = textAt(off + 12);
    if (serial === 0xffff) {
      // continuation block: its text belongs to the previous subtitle
      const extra = toLines(text).join(" ");
      const last = cues[cues.length - 1];
      if (extra && last && last.lines.length) last.lines[last.lines.length - 1] += ` ${extra}`;
      continue;
    }
    const start = timeAt(off + 4);
    let end = timeAt(off + 8);
    const lines = toLines(text);
    if (!lines.length || !Number.isFinite(start)) continue;
    if (!(end > start)) end = start + 2000;
    cues.push({ start, end, lines });
  }
  return cues.sort((x, y) => x.start - y.start);
}

// ---------------------------------------------------------------------- TXT

const TXT_STAMP = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,](\d{1,3}))?\]?\s+/;

/** How many lines open with a time stamp — detectKind's test for a timed transcript. */
export function txtStamps(text: string): number {
  let count = 0;
  for (const line of text.split(/\r?\n/)) if (TXT_STAMP.test(line.trim())) count += 1;
  return count;
}

/** A timed transcript. Unstamped text parses only for a real .txt file, with
 * timing estimated from line length (the tool's chip says so). */
export function parseTxt(text: string, extKnown: boolean): { cues: SubCue[]; estimated: boolean } | null {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const stamped: { start: number; lines: string[] }[] = [];
  for (const line of lines) {
    const match = line.match(TXT_STAMP);
    if (!match) continue;
    const hours = match[3] ? Number(match[1]) : 0;
    const minutes = match[3] ? Number(match[2]) : Number(match[1]);
    const seconds = match[3] ? Number(match[3]) : Number(match[2]);
    const fracMs = match[4] ? Number(match[4].padEnd(3, "0")) : 0;
    const body = decodeEntities(stripTags(line.slice(match[0].length))).trim();
    if (!body) continue;
    stamped.push({ start: clockMs(hours, minutes, seconds, fracMs), lines: [body] });
  }
  if (stamped.length >= 2) {
    stamped.sort((x, y) => x.start - y.start);
    return {
      estimated: false,
      cues: stamped.map((cue, index) => ({
        start: cue.start,
        end:
          index + 1 < stamped.length
            ? Math.max(cue.start + 700, stamped[index + 1].start)
            : cue.start + 5000,
        lines: cue.lines,
      })),
    };
  }
  if (!extKnown || !lines.length) return null;
  let cursor = 0;
  const cues = lines.map((line) => {
    const body = decodeEntities(stripTags(line));
    const duration = Math.min(8000, Math.max(1200, Math.round((body.length / 14.7) * 1000)));
    const cue = { start: cursor, end: cursor + duration, lines: [body] };
    cursor += duration + 150;
    return cue;
  });
  return { cues, estimated: true };
}

// --------------------------------------------------------------------- JSON

const objectList = (data: unknown): unknown[] => {
  if (!data || typeof data !== "object") return [];
  const obj = data as Record<string, unknown>;
  for (const key of ["cues", "captions", "events", "subtitles", "body"]) {
    if (Array.isArray(obj[key])) return obj[key] as unknown[];
  }
  return [];
};

const jsonCue = (item: unknown): { start: number; end: number; lines: string[] } | null => {
  if (!item || typeof item !== "object") return null;
  const obj = item as Record<string, unknown>;
  if (obj.tStartMs !== undefined) {
    // YouTube json3
    const text = Array.isArray(obj.segs)
      ? (obj.segs as unknown[]).map((seg) => String((seg as Record<string, unknown>)?.utf8 ?? "")).join("")
      : "";
    const lines = toLines(decodeEntities(text));
    if (!lines.length) return null;
    const start = Number(obj.tStartMs);
    return { start, end: start + Math.max(200, Number(obj.dDurationMs ?? 3000)), lines };
  }
  const readNum = (keys: string[]): number | null => {
    for (const key of keys) {
      const value = obj[key];
      const n = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  const start = readNum(["start", "startTime", "start_time", "from", "startMs"]);
  if (start === null) return null;
  const rawText = obj.text ?? obj.content ?? obj.caption ?? obj.body;
  const lines = Array.isArray(rawText)
    ? (rawText as unknown[]).map(String)
    : typeof rawText === "string"
      ? toLines(decodeEntities(stripTags(rawText)))
      : [];
  if (!lines.length) return null;
  const duration = readNum(["duration"]);
  let end = readNum(["end", "endTime", "end_time", "to", "endMs"]);
  if (end === null && duration !== null) end = start + duration;
  if (end === null) end = start + 3000;
  const scale = end <= 21600 ? 1000 : 1; // seconds vs milliseconds: a six-hour ceiling splits them
  return { start: start * scale, end: end * scale, lines };
};

export function parseJson(raw: string): SubCue[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const items = Array.isArray(data) ? data : objectList(data);
  const cues: SubCue[] = [];
  for (const item of items) {
    const cue = jsonCue(item);
    if (cue) cues.push(cue);
  }
  return cues;
}

// ------------------------------------------------------------ small helpers

/** A parsed binary STL becomes an editable SRT transcript in the track box. */
export function cuesToSrtText(cues: SubCue[]): string {
  const blocks = cues.map(
    (cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.lines.join("\n")}`,
  );
  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

/** First cue's start and last cue's end — the track chip's timeline. */
export function timelineSpan(cues: SubCue[]): { first: number; last: number } | null {
  if (!cues.length) return null;
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const cue of cues) {
    first = Math.min(first, cue.start);
    last = Math.max(last, cue.end);
  }
  return Number.isFinite(first) ? { first, last } : null;
}
