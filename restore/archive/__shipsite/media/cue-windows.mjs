// Pure helpers for sliding-window transcription and cue ownership.
// Shared by media-runtime/worker.mjs and tests/cue-windows.test.mjs.

export const SAMPLE_RATE = 16000;
export const WINDOW_SECONDS = 30;
export const STRIDE_SECONDS = 25;
// The head/tail overlap bands: non-first windows ignore cues whose midpoint
// falls inside the first 2.5s, non-last windows ignore cues whose midpoint
// falls inside the last 2.5s, so overlapping bands never duplicate or drop.
export const OVERLAP_SECONDS = 2.5;

export function planCueWindows(audioSamples, {
  sampleRate = SAMPLE_RATE,
  windowSeconds = WINDOW_SECONDS,
  strideSeconds = STRIDE_SECONDS,
} = {}) {
  const windowSamples = Math.round(sampleRate * windowSeconds);
  const strideSamples = Math.round(sampleRate * strideSeconds);
  const count = 1 + Math.ceil(Math.max(0, audioSamples - windowSamples) / strideSamples);
  const windows = [];
  for (let index = 0; index < count; index++) {
    const startSamples = index * strideSamples;
    const endSamples = Math.min(startSamples + windowSamples, audioSamples);
    windows.push({
      index, count, startSamples, endSamples,
      base: startSamples / sampleRate,
      sliceSeconds: (endSamples - startSamples) / sampleRate,
      notFirst: index > 0,
      notLast: index < count - 1,
    });
  }
  return windows;
}

// Decides whether a cue with global [from,to] timestamps belongs to this
// window, using its midpoint so each cue is owned by exactly one window.
export function ownsCue(window, from, to) {
  const midpoint = (from + to) / 2;
  if (window.notFirst && midpoint < window.base + OVERLAP_SECONDS) return false;
  if (window.notLast && midpoint >= window.base + window.sliceSeconds - OVERLAP_SECONDS) return false;
  return true;
}

// windows: result of planCueWindows; chunks: array of per-window chunk lists
// with local timestamps. Returns merged cues with global timestamps, sorted.
export function collectCueChunks(windows, chunks) {
  const merged = [];
  windows.forEach((window, index) => {
    const list = chunks[index] || [];
    list.forEach((chunk, i) => {
      const [from, to] = chunk.timestamp || [];
      // A missing or non-finite start has no meaningful position: skip the
      // chunk instead of defaulting it to 0.
      if (!Number.isFinite(from)) return;
      // Whisper sometimes emits [0, null] in the final window: a missing end
      // time falls back to the next chunk's start, else the slice length.
      let nextStart = null;
      for (let j = i + 1; j < list.length; j++) {
        const cand = (chunks[index][j].timestamp || [])[0];
        if (Number.isFinite(cand)) { nextStart = cand; break; }
      }
      const start = Math.max(0, Math.min(from, window.sliceSeconds));
      let end = Number.isFinite(to)
        ? Math.max(start, Math.min(to, window.sliceSeconds))
        : Math.min(nextStart ?? window.sliceSeconds, window.sliceSeconds);
      if (end <= start) return; // invalid/empty span
      const text = (chunk.text || '').trim();
      if (!text) return; // skip empty text
      const gFrom = start + window.base, gTo = end + window.base;
      if (!ownsCue(window, gFrom, gTo)) return;
      merged.push({ timestamp: [gFrom, gTo], text });
    });
  });
  return merged.sort((a, b) => a.timestamp[0] - b.timestamp[0]);
}
