// The translation engine, pure and dependency-free so the route and the tests
// share one implementation. It parses a single-language SRT/VTT file into cue
// blocks, translates the text lines with an OpenAI-compatible chat model, and
// merges the translations back under the original cues. Timing lines and cue
// indices are never re-generated: every block keeps its original lines
// verbatim and the merge can only append translated lines, never move one.
//
// Block shape (one cue, or one non-cue chunk kept verbatim):
//   { raw: string[]        — the block's own lines, exactly as they came in
//     timingIndex: number  — where the "00:00:01,000 --> …" line sits, -1 for
//                            a chunk without a timing line (VTT NOTE, STYLE,
//                            header metadata — never translated)
//     text: string[]       — the translatable text lines ([] when no timing) }

export class SubtitleParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "SubtitleParseError";
  }
}

export class TranslationError extends Error {
  constructor(message) {
    super(message);
    this.name = "TranslationError";
  }
}

export function detectFormat(raw) {
  return /^WEBVTT/.test(raw.replace(/^\uFEFF/, "")) ? "vtt" : "srt";
}

/** Parse a whole SRT or VTT document into verbatim blocks. Throws
 * SubtitleParseError on a file with no cues at all or a cue whose timing line
 * is missing its text. */
export function parseCueFile(raw) {
  const text = raw.replace(/^\uFEFF/, "");
  const format = detectFormat(text);
  const body = text.replace(/^WEBVTT[^\n]*\n/, "");
  const header = format === "vtt" ? (text.match(/^WEBVTT[^\n]*/) ?? ["WEBVTT"])[0] : null;
  const blocks = [];
  for (const chunk of body.split(/\r?\n\r?\n/)) {
    const lines = chunk.split(/\r?\n/);
    while (lines.length && lines[0].trim() === "") lines.shift();
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    if (!lines.length) continue;
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex === -1) {
      // A NOTE, STYLE or metadata chunk: kept verbatim, never translated.
      blocks.push({ raw: lines, timingIndex: -1, text: [] });
      continue;
    }
    const cueLines = lines.slice(timingIndex + 1);
    if (!cueLines.length) throw new SubtitleParseError("cue has a timing line but no text");
    blocks.push({ raw: lines, timingIndex, text: cueLines });
  }
  if (!blocks.some((block) => block.timingIndex !== -1)) throw new SubtitleParseError("no cues found");
  return { format, header, blocks };
}

/** Every translatable text line, in cue order. */
export function collectLines(blocks) {
  return blocks.flatMap((block) => (block.timingIndex !== -1 ? block.text : []));
}

/** Append the translated lines under the original ones, line by line. The count must
 * match collectLines exactly; anything else refuses to merge. */
export function buildBilingual(blocks, translatedLines) {
  const total = collectLines(blocks).length;
  if (!Array.isArray(translatedLines) || translatedLines.length !== total) {
    throw new TranslationError(`expected ${total} translated lines, got ${translatedLines?.length ?? 0}`);
  }
  let at = 0;
  const out = blocks.map((block) => {
    if (block.timingIndex === -1) return [...block.raw];
    const take = translatedLines.slice(at, at + block.text.length);
    at += block.text.length;
    return [
      ...block.raw.slice(0, block.timingIndex + 1), // cue index + timing line, verbatim
      // each original line with its translation directly under it
      ...block.text.flatMap((line, i) => [line, take[i]]),
    ];
  });
  if (at !== total) throw new TranslationError("translated lines did not line up with the cues");
  return { blocks: out };
}

/** Render parsed or merged blocks back to a file. SRT keeps blank-line
 * separators; VTT keeps its WEBVTT header line. */
export function renderCueFile({ format, header, blocks }) {
  const body = blocks.map((lines) => lines.join("\n")).join("\n\n");
  if (format === "vtt") return `${header ?? "WEBVTT"}\n\n${body}\n`;
  return `${body}\n`;
}

/** A translator bound to one OpenAI-compatible endpoint. Lines go over in
 * batches, numbered implicitly by array order, and must come back as a JSON
 * object {"lines":[…]} with exactly the same count in the same order; a
 * mismatched batch is retried once with the correction stated, then refused —
 * a translation that no longer lines up with the cues is worse than an error. */
export function makeTranslator({ base = "https://api.openai.com/v1", key, model = "gpt-4o-mini", fetchImpl = fetch }) {
  const url = `${String(base).replace(/\/+$/, "")}/chat/completions`;
  const batchSize = 60;

  const ask = async (lines, targetLang, correction) => {
    const messages = [
      {
        role: "system",
        content:
          `You translate subtitle text lines into ${targetLang}. ` +
          "Keep proper nouns, numbers and inline markup intact. " +
          `Reply with ONLY a JSON object {"lines":[…]} holding exactly ${lines.length} strings, ` +
          "the translation of each input line, in the same order. Empty input lines stay empty.",
      },
    ];
    if (correction) messages.push({ role: "user", content: correction });
    messages.push({ role: "user", content: JSON.stringify(lines) });
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages,
      }),
    });
    if (!response.ok) throw new TranslationError(`provider_status_${response.status}`);
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new TranslationError("provider_reply_not_json");
    }
    const lines_ = parsed?.lines;
    if (!Array.isArray(lines_) || lines_.length !== lines.length || lines_.some((line) => typeof line !== "string")) {
      throw new TranslationError("provider_reply_wrong_shape");
    }
    return lines_;
  };

  return async function translateLines(lines, targetLang) {
    if (!lines.length) return [];
    const out = [];
    for (let at = 0; at < lines.length; at += batchSize) {
      const batch = lines.slice(at, at + batchSize);
      let batchOut;
      try {
        batchOut = await ask(batch, targetLang);
      } catch (first) {
        if (!(first instanceof TranslationError)) throw first;
        batchOut = await ask(
          batch,
          targetLang,
          `Your previous reply did not line up (${first.message}). ` +
            `Return exactly ${batch.length} strings in the same order as the input array.`
        );
      }
      out.push(...batchOut);
    }
    return out;
  };
}
