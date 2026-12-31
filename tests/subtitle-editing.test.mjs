import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "subtitle-editing-test-"));

// Compile the TypeScript sources to CommonJS in a temporary directory, then
// load them through createRequire so the tests run without a build step.
for (const name of ["subtitle-formats", "subtitles", "subtitle-editing"]) {
  const sourceFile = path.join(repoRoot, "lib", `${name}.ts`);
  const { outputText } = ts.transpileModule(fs.readFileSync(sourceFile, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  fs.writeFileSync(path.join(tmpDir, `${name}.js`), outputText);
}

const requireCompiled = createRequire(path.join(tmpDir, "manifest.js"));
const { cleanSubtitles, duplicateSubtitles, splitSubtitles } = Object.assign(
  {},
  requireCompiled("./subtitle-formats.js"),
  requireCompiled("./subtitles.js"),
  requireCompiled("./subtitle-editing.js"),
);

process.on("exit", () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function msToTimestamp(ms) {
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return (
    [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":") +
    "," +
    String(millis).padStart(3, "0")
  );
}

function timestampToMs(stamp) {
  const match = /^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(stamp);
  assert.ok(match, `unparsable timestamp: ${stamp}`);
  return (
    Number(match[1]) * 3600000 +
    Number(match[2]) * 60000 +
    Number(match[3]) * 1000 +
    Number(match[4].padEnd(3, "0"))
  );
}

function buildSrt(cues) {
  return cues
    .map(
      (cue, i) =>
        `${i + 1}\n${msToTimestamp(cue.start)} --> ${msToTimestamp(cue.end)}\n${cue.text}\n`,
    )
    .join("\n");
}

function parseSrt(srt) {
  return srt
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const timingIndex = lines.findIndex((line) => line.includes("-->"));
      assert.ok(timingIndex >= 0, `cue block without timing line:\n${block}`);
      const match = /^(\S+)\s+-->\s+(\S+)/.exec(lines[timingIndex]);
      assert.ok(match, `unparsable timing line: ${lines[timingIndex]}`);
      return {
        start: timestampToMs(match[1]),
        end: timestampToMs(match[2]),
        text: lines.slice(timingIndex + 1).join("\n").trim(),
      };
    });
}

const splitRaw = buildSrt([
  { start: 0, end: 900, text: "A" },
  { start: 1000, end: 1900, text: "B" },
  { start: 2000, end: 2900, text: "C" },
  { start: 3000, end: 3900, text: "D" },
]);

const duplicateRaw = buildSrt([
  { start: 0, end: 1000, text: "Hello there" },
  { start: 1100, end: 2000, text: "Hello there" },
  { start: 2100, end: 3000, text: "Goodbye" },
]);

test("modules expose the documented editing API", () => {
  assert.equal(typeof cleanSubtitles, "function");
  assert.equal(typeof duplicateSubtitles, "function");
  assert.equal(typeof splitSubtitles, "function");
});

test("cleanSubtitles keeps sound cues and speaker labels by default", () => {
  const raw = buildSrt([
    { start: 1000, end: 3000, text: "[music] NARRATOR: Welcome to the show." },
    { start: 3200, end: 5000, text: "We are glad you came." },
  ]);
  const result = cleanSubtitles(raw);
  assert.ok(Array.isArray(result.changes));
  const cues = parseSrt(result.srt);
  assert.equal(cues.length, 2);
  assert.ok(cues[0].text.includes("[music]"));
  assert.ok(cues[0].text.includes("NARRATOR:"));
  assert.ok(cues[1].text.includes("glad"));
});

test("cleanSubtitles applies every active cleanup option", () => {
  const raw = buildSrt([
    { start: 0, end: 2000, text: "<i>Hello</i>  [music]\nNARRATOR: world" },
    { start: 2000, end: 4000, text: "{\\i1}Bold{\\i0} text" },
  ]);
  const result = cleanSubtitles(raw, {
    htmlTags: true,
    assTags: true,
    extraSpaces: true,
    soundCues: true,
    speakerLabels: true,
  });
  const cues = parseSrt(result.srt);
  assert.equal(cues.length, 2);
  const first = cues[0].text;
  assert.ok(!first.includes("<i>"), "html tags should be stripped");
  assert.ok(!first.includes("[music]"), "sound cues should be stripped");
  assert.ok(!first.includes("NARRATOR:"), "speaker labels should be stripped");
  assert.ok(!first.includes("  "), "extra spaces should be collapsed");
  assert.ok(first.includes("Hello"));
  assert.ok(first.includes("world"));
  assert.ok(!cues[1].text.includes("{\\i1}"), "ass override tags should be stripped");
  assert.ok(cues[1].text.includes("Bold"));
  const edited = result.changes.filter((change) => change.changes.length > 0);
  assert.ok(edited.length >= 1);
  for (const change of edited) {
    assert.equal(typeof change.index, "number");
    assert.ok(Array.isArray(change.changes));
    assert.ok("outIndex" in change);
    assert.ok("before" in change && "after" in change);
  }
});

test("cleanSubtitles records removed cues with a null outIndex", () => {
  const raw = buildSrt([
    { start: 0, end: 1000, text: "[music]" },
    { start: 1000, end: 2000, text: "Real line" },
  ]);
  const result = cleanSubtitles(raw, { soundCues: true });
  const cues = parseSrt(result.srt);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, "Real line");
  assert.deepEqual([cues[0].start, cues[0].end], [1000, 2000]);
  const removed = result.changes.find((change) => change.outIndex == null);
  assert.ok(removed, "expected a change entry for the removed cue");
  assert.equal(removed.index, 1);
});

test("cleanSubtitles preserves cue timings", () => {
  const raw = buildSrt([
    { start: 1234, end: 5678, text: "<b>Keep</b> the timing." },
    { start: 6000, end: 9250, text: "[applause] Still timed." },
  ]);
  const result = cleanSubtitles(raw, { htmlTags: true, soundCues: true });
  const cues = parseSrt(result.srt);
  assert.equal(cues.length, 2);
  assert.deepEqual(
    cues.map((cue) => [cue.start, cue.end]),
    [
      [1234, 5678],
      [6000, 9250],
    ],
  );
});

test("duplicateSubtitles reports and drops near-identical repeats", () => {
  const { srt, matches } = duplicateSubtitles(duplicateRaw, 500, []);
  const group = matches.find((match) => match.text === "Hello there");
  assert.ok(group, "expected a match group for the repeated text");
  assert.deepEqual(group.indices, [1, 2]);
  assert.ok("start" in group && "end" in group);
  const kept = parseSrt(srt);
  assert.equal(kept.length, 2);
  assert.equal(kept.filter((cue) => cue.text === "Hello there").length, 1);
  assert.ok(kept.some((cue) => cue.text === "Goodbye"));
});

test("duplicateSubtitles keeps excluded cues but still reports their groups", () => {
  const { srt, matches } = duplicateSubtitles(duplicateRaw, 500, [2]);
  const group = matches.find((match) => match.text === "Hello there");
  assert.ok(group, "excluded duplicate groups must still be reported");
  assert.deepEqual(group.indices, [1, 2]);
  const kept = parseSrt(srt);
  assert.equal(kept.filter((cue) => cue.text === "Hello there").length, 2);
});

test("splitSubtitles trims cues that cross cut points", () => {
  const parts = splitSubtitles(splitRaw, { mode: "cut", cuts: [1500, 2500] });
  assert.ok(parts.every((part) => typeof part === "string"));
  assert.equal(parts.length, 3);

  const first = parseSrt(parts[0]);
  assert.deepEqual(first.map((cue) => cue.text), ["A", "B"]);
  assert.deepEqual(
    first.map((cue) => [cue.start, cue.end]),
    [
      [0, 900],
      [1000, 1500],
    ],
  );

  const middle = parseSrt(parts[1]);
  assert.deepEqual(middle.map((cue) => cue.text), ["B", "C"]);
  assert.deepEqual(
    middle.map((cue) => [cue.start, cue.end]),
    [
      [1500, 1900],
      [2000, 2500],
    ],
  );

  const last = parseSrt(parts[2]);
  assert.deepEqual(last.map((cue) => cue.text), ["C", "D"]);
  assert.deepEqual(
    last.map((cue) => [cue.start, cue.end]),
    [
      [2500, 2900],
      [3000, 3900],
    ],
  );
});

test("splitSubtitles rebases part timestamps when zero is set", () => {
  const parts = splitSubtitles(splitRaw, { mode: "cut", cuts: [1500, 2500], zero: true });
  assert.equal(parts.length, 3);
  const middle = parseSrt(parts[1]);
  assert.deepEqual(
    middle.map((cue) => [cue.start, cue.end]),
    [
      [0, 400],
      [500, 1000],
    ],
  );
  const last = parseSrt(parts[2]);
  assert.deepEqual(
    last.map((cue) => [cue.start, cue.end]),
    [
      [0, 400],
      [500, 1400],
    ],
  );
});

test("splitSubtitles divides evenly with mode equal", () => {
  const parts = splitSubtitles(splitRaw, { mode: "equal", parts: 2 });
  assert.equal(parts.length, 2);
  assert.deepEqual(parseSrt(parts[0]).map((cue) => cue.text), ["A", "B"]);
  assert.deepEqual(parseSrt(parts[1]).map((cue) => cue.text), ["C", "D"]);
});

test("splitSubtitles packs a fixed number of cues per part", () => {
  const parts = splitSubtitles(splitRaw, { mode: "count", perPart: 3 });
  assert.equal(parts.length, 2);
  assert.deepEqual(parseSrt(parts[0]).map((cue) => cue.text), ["A", "B", "C"]);
  assert.deepEqual(parseSrt(parts[1]).map((cue) => cue.text), ["D"]);
});

test("splitSubtitles allows at most 100 parts", () => {
  const makeCues = (count) =>
    Array.from({ length: count }, (_, i) => ({
      start: i * 1000,
      end: i * 1000 + 900,
      text: `Line ${i + 1}`,
    }));
  const exactlyHundred = splitSubtitles(buildSrt(makeCues(100)), { mode: "count", perPart: 1 });
  assert.equal(exactlyHundred.length, 100);
  assert.throws(() => splitSubtitles(buildSrt(makeCues(101)), { mode: "count", perPart: 1 }));
  assert.throws(() => splitSubtitles(splitRaw, { mode: "equal", parts: 101 }));
});

test("splitSubtitles rejects invalid input", () => {
  assert.throws(() => splitSubtitles(splitRaw, { mode: "shuffle" }));
  assert.throws(() => splitSubtitles(splitRaw, { mode: "equal", parts: 0 }));
  assert.throws(() => splitSubtitles(splitRaw, { mode: "count", perPart: 0 }));
});
