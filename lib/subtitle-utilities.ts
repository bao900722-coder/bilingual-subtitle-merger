import { formatSrtTime, formatVttTime } from "./subtitles";

export type Utility = "shift-subtitles" | "srt-to-vtt" | "vtt-to-srt" | "subtitle-to-text";

function milliseconds(stamp: string) {
  const [s, m, h = 0] = stamp.replace(",", ".").split(":").reverse().map(Number);
  return Math.round((h * 3600 + m * 60 + s) * 1000);
}

const timestamp = /^(\d{2,}:[0-5]\d:[0-5]\d,\d{3})\s+-->\s+(\d{2,}:[0-5]\d:[0-5]\d,\d{3})(.*)$/;
const webTime = /^((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})\s+-->\s+((?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3})(.*)$/;

export function transformSubtitle(raw: string, mode: Utility, offset: number, join: boolean) {
  const blocks = raw.trim().replace(/\r\n?/g, "\n").split(/\n(?:[ \t]*\n)+/);
  const vtt = /^WEBVTT(?:\s|$)/.test(blocks[0]);
  if (mode === "vtt-to-srt" && !vtt) throw Error("Choose a VTT file starting with WEBVTT.");
  if (mode === "srt-to-vtt" && vtt) throw Error("Choose an SRT file. This track is already WebVTT.");
  const shift = mode === "shift-subtitles";
  if (shift && (!Number.isSafeInteger(offset) || Math.abs(offset) > 86400000))
    throw Error("Enter a whole number of milliseconds within 24 hours.");
  const ext = shift ? (vtt ? "vtt" : "srt") : mode === "subtitle-to-text" ? "txt" : vtt ? "srt" : "vtt";
  const time = ext === "vtt" ? formatVttTime : formatSrtTime;
  const out: string[] = [];
  let count = 0;
  if (vtt) {
    const header = blocks.shift()!;
    if (header.includes("-->")) throw Error("Add a blank line after the WEBVTT header.");
    if (shift) out.push(header);
  } else if (ext === "vtt") out.push("WEBVTT");
  for (const block of blocks) {
    if (vtt && /^(?:NOTE(?:\s|$)|(?:STYLE|REGION)(?:\n|$))/.test(block)) {
      if (shift) out.push(block);
      continue;
    }
    const lines = block.split("\n");
    const i = lines[0].includes("-->") ? 0 : 1;
    const match = lines[i]?.trim().match(vtt ? webTime : timestamp);
    const body = lines.slice(i + 1).join("\n");
    count++;
    if (!match || !body.trim() || body.includes("-->")) throw Error(`Check the timing, text and blank lines at cue ${count}.`);
    const start = milliseconds(match[1]), end = milliseconds(match[2]);
    if (!Number.isSafeInteger(end) || end <= start) throw Error(`Check the time range at cue ${count}.`);
    if (shift) {
      if (start + offset < 0) throw Error(`Cue ${count} would start before zero. Move it earlier by at most ${start} ms.`);
      if (vtt && /<(?:\d+:)?\d\d:\d\d\.\d{3}>/.test(body)) throw Error("Inline karaoke timestamps are not supported for shifting.");
      lines[i] = `${time(start + offset)} --> ${time(end + offset)}${match[3]}`;
      out.push(lines.join("\n"));
    } else {
      let plain = body.replace(/<\/?(?:[a-z]|\d)[^>]*>/gi, "");
      if (vtt) plain = plain.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
      if (ext === "txt") out.push(plain);
      else {
        if (ext === "vtt") plain = plain.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        out.push(`${count}\n${time(start)} --> ${time(end)}\n${plain}`);
      }
    }
  }
  if (!count) throw Error("No timed captions found.");
  const text = ext === "txt" ? (join ? out.join(" ").replace(/\s+/g, " ") : out.join("\n")) : out.join("\n\n");
  return { text: text + "\n", count, ext };
}
