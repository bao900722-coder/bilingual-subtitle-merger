#!/usr/bin/env node
// complete-assets.mjs — finish the production asset capture for the 2026-12-31 restore.
//
// Reads restore/MANIFEST.json, fetches missing same-origin static dependencies
// from https://subtitlemerger.online/__shipsite/ (plus /llms.txt as an explicit
// exception), discovers further dependencies recursively, and appends every
// successful capture to the manifest. Failures are recorded separately in
// restore/capture-failures.json.
//
// Hard rules baked in:
//   * same-origin https://subtitlemerger.online only — external redirects refused
//   * static files under /__shipsite/ (plus /llms.txt) only — never an API route
//   * never overwrite or delete an existing file
//
// Node 24, network required. Run from repo root:
//   node restore/scripts/complete-assets.mjs

import { createHash } from 'node:crypto';
import { link, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [nodeMajor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 24) {
  console.error(`complete-assets: Node 24 required (running ${process.versions.node})`);
  process.exit(1);
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const MANIFEST_PATH = path.join(ROOT, 'restore', 'MANIFEST.json');
const FAILURES_PATH = path.join(ROOT, 'restore', 'capture-failures.json');
const ARCHIVE_DIR = path.join(ROOT, 'restore', 'archive');

const ORIGIN = 'https://subtitlemerger.online';
const ARCHIVE_REPO_PREFIX = 'restore/archive';
// Only these path prefixes may ever be fetched. Everything else — API routes,
// other origins — is out of scope by construction.
const isAllowedPath = (p) => p.startsWith('/__shipsite/') || p === '/llms.txt';

const SEEDS = [
  '/__shipsite/media/worker.mjs',
  '/__shipsite/av/worker.mjs',
  '/__shipsite/av/ocr/worker.min.js',
  '/__shipsite/media/ort-wasm-simd-threaded.asyncify.mjs',
  // dynamic browser-constructed URLs that import scanning cannot detect
  '/__shipsite/av/parts.json',
  '/__shipsite/av/core-0.gzpart',
  '/__shipsite/av/core-1.gzpart',
  '/__shipsite/av/ffmpeg-core.js',
  '/__shipsite/av/ffmpeg/worker.js',
  '/__shipsite/av/ocr/tesseract-core-simd-lstm.wasm.js',
  '/__shipsite/av/ocr/tesseract-core-lstm.wasm.js',
  '/__shipsite/av/ocr/eng.traineddata.gz',
  '/__shipsite/av/ocr/chi_sim.traineddata.gz',
  '/llms.txt', // explicit exception: the only non-/__shipsite/ capture
];

const CONCURRENCY = 4;
const PER_FILE_LIMIT = 40 * 1024 * 1024; // 40 MiB
const TOTAL_LIMIT = 400 * 1024 * 1024; // 400 MiB across the whole archive
const FETCH_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const MAX_REDIRECTS = 5;
const TEXT_PARSE_LIMIT = 8 * 1024 * 1024; // don't regex-scan huge payloads

// Extensions that count as "actual files" when guessing from quoted strings.
const FILE_EXTS = ['.js', '.mjs', '.json', '.gz', '.gzpart', '.wasm', '.onnx'];
const PART_RE = /\.part-[A-Za-z0-9_-]+$/;
const looksLikeAssetPath = (p) => {
  const clean = String(p).split(/[?#]/)[0];
  if (clean.endsWith('/')) return false;
  return FILE_EXTS.some((ext) => clean.endsWith(ext)) || PART_RE.test(clean);
};

// import ... from 'x' / export ... from 'x' / import 'x' / import('x')
const FROM_RE = /\bfrom\s*['"]([^'"]+)['"]/g;
const BARE_IMPORT_RE = /\bimport\s*['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g;
// Any quoted string mentioning a /__shipsite/ path (heuristic — may 404).
const ABS_QUOTED_RE = /['"]([^'"]*\/__shipsite\/[^'"]*)['"]/g;

// ---------------------------------------------------------------- manifest ---

let manifest;
try {
  manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
} catch (err) {
  console.error(`complete-assets: cannot read ${MANIFEST_PATH}: ${err.message}`);
  process.exit(1);
}
if (!manifest || !Array.isArray(manifest.files)) {
  console.error('complete-assets: MANIFEST.json is missing its files array');
  process.exit(1);
}

const knownPaths = new Set(); // repo-relative paths already captured
for (const entry of manifest.files) {
  if (typeof entry?.path !== 'string' || !entry.path.startsWith('restore/archive/')) {
    console.error(`complete-assets: bad manifest entry path ${JSON.stringify(entry?.path)}`);
    process.exit(1);
  }
  knownPaths.add(entry.path);
}

// ------------------------------------------------------------------ state ---

const queue = [];
const enqueued = new Set();
const donePaths = new Set(); // captured during this run
const skipCompressed = new Set(); // uncompressed paths superseded by a .gz
const skipBase = new Set(); // model base paths superseded by their parts
const newEntries = [];
const failures = [];
const report = { guessed404: [], skipped: [], preexisting: [] };
let bytesCapturedThisRun = 0;
let tmpCounter = 0;

// ----------------------------------------------------------- path security ---

function toArchivePath(rawPathname) {
  if (typeof rawPathname !== 'string' || !rawPathname.startsWith('/')) {
    throw new Error(`not an absolute pathname: ${JSON.stringify(rawPathname)}`);
  }
  const clean = rawPathname.split(/[?#]/)[0];
  if (clean.includes('\0') || /[\x00-\x1f\x7f]/.test(clean) || clean.includes('\\')) {
    throw new Error(`unsafe characters in pathname: ${JSON.stringify(rawPathname)}`);
  }
  const segments = clean.split('/').filter((s) => s.length > 0);
  if (segments.some((s) => s === '..' || s === '.')) {
    throw new Error(`traversal segment in pathname: ${rawPathname}`);
  }
  const normalized = `/${segments.join('/')}`;
  if (!isAllowedPath(normalized)) {
    throw new Error(`outside allowed prefixes: ${rawPathname}`);
  }
  return { normalized, repoPath: ARCHIVE_REPO_PREFIX + normalized };
}

function resolveRelative(baseDir, spec) {
  const stack = baseDir.split('/').filter(Boolean);
  for (const part of spec.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return `/${stack.join('/')}`;
}

const normAbs = (p) => (typeof p === 'string' ? (p.startsWith('/') ? p : `/${p}`) : '');

function recordFailure(item, detail) {
  failures.push({ url: ORIGIN + item.normalized, reason: item.reason, detail });
}

// ---------------------------------------------------------------- enqueue ---

function enqueue(rawPathname, reason, via) {
  let info;
  try {
    info = toArchivePath(rawPathname);
  } catch (err) {
    failures.push({ url: ORIGIN + String(rawPathname), reason, detail: err.message });
    return;
  }
  if (knownPaths.has(info.repoPath) || donePaths.has(info.repoPath)) return;
  if (enqueued.has(info.normalized)) return;
  // Guessed references are filtered to file-like paths; structural references
  // (seeds, imports, explicit part lists) are trusted as-is.
  if (reason === 'guessed' && !looksLikeAssetPath(info.normalized)) return;
  if (skipCompressed.has(info.normalized)) {
    report.skipped.push({ path: info.repoPath, via, why: 'compressed-alternative-exists' });
    return;
  }
  if (skipBase.has(info.normalized)) {
    report.skipped.push({ path: info.repoPath, via, why: 'model-parts-base' });
    return;
  }
  enqueued.add(info.normalized);
  queue.push({ ...info, reason, via });
}

// ----------------------------------------------------------------- fetching ---

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(url) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'manual', // external redirects must be refused explicitly
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < MAX_ATTEMPTS) {
        await res.body?.cancel().catch(() => {});
        await sleep(500 * attempt);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) await sleep(500 * attempt);
    }
  }
  throw lastError;
}

async function fetchFollowingSameOrigin(pathname) {
  let current = ORIGIN + pathname;
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    const res = await fetchWithRetry(current);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) throw new Error('redirect without a Location header');
      const next = new URL(location, current);
      if (next.origin !== ORIGIN) {
        throw new Error(`external redirect refused: ${next.origin}`);
      }
      current = next.href;
      continue;
    }
    return res;
  }
  throw new Error('too many redirects');
}

async function readCapped(res) {
  if (!res.body) throw new Error('empty response body');
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > PER_FILE_LIMIT) {
      await reader.cancel().catch(() => {});
      throw new Error(`response exceeds the ${PER_FILE_LIMIT}-byte per-file limit`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

// --------------------------------------------------------------- discovery ---

function extractDefaultJson(text, open) {
  const marker = /export\s+default\s+/;
  const found = marker.exec(text);
  if (!found) throw new Error('no `export default` found');
  const start = found.index + found[0].length;
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inString = null;
  let i = start;
  for (; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === inString) inString = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inString = c;
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) break;
    }
  }
  return JSON.parse(text.slice(start, i + 1));
}

function discover(item, pathname, buffer) {
  if (buffer.length > TEXT_PARSE_LIMIT) return;
  const ext = ['.js', '.mjs', '.json', '.txt'].find((e) => pathname.endsWith(e));
  if (!ext) return; // wasm/onnx/gz payloads hold no references we can read
  const text = buffer.toString('utf8');
  const dir = pathname.slice(0, pathname.lastIndexOf('/')) || '/';
  const base = pathname.slice(pathname.lastIndexOf('/') + 1);

  // Relative and absolute ES module specifiers (static + dynamic). Bare package
  // names and URLs with a protocol are intentionally not fetched.
  if (base.endsWith('.js') || base.endsWith('.mjs')) {
    for (const re of [FROM_RE, BARE_IMPORT_RE, DYNAMIC_IMPORT_RE]) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(text))) {
        const spec = match[2] ?? match[1];
        if (typeof spec !== 'string' || !spec) continue;
        if (spec.startsWith('./') || spec.startsWith('../')) {
          enqueue(resolveRelative(dir, spec), 'import', pathname);
        } else if (spec.startsWith('/') && !spec.startsWith('//')) {
          enqueue(spec, 'import', pathname);
        }
      }
    }
  }

  // Any quoted /__shipsite/ path — heuristic, allowed to 404.
  ABS_QUOTED_RE.lastIndex = 0;
  let match;
  while ((match = ABS_QUOTED_RE.exec(text))) {
    enqueue(match[1], 'guessed', pathname);
  }

  // av/parts.json — explicit relative part list.
  if (pathname.startsWith('/__shipsite/av/') && base === 'parts.json') {
    try {
      const list = JSON.parse(text);
      for (const entry of Array.isArray(list) ? list : []) {
        const p = typeof entry === 'string' ? entry : entry?.path;
        if (typeof p !== 'string' || !p) continue;
        enqueue(p.startsWith('/') ? p : resolveRelative(dir, p), 'parts-json', pathname);
      }
    } catch (err) {
      recordFailure(item, `parts.json parse failed: ${err.message}`);
    }
  }

  // compressed-assets.mjs — export default [{path, compressed:{path,…}}]:
  // fetch only the compressed variant, never the uncompressed base.
  if (base === 'compressed-assets.mjs') {
    try {
      const list = extractDefaultJson(text, '[');
      for (const entry of Array.isArray(list) ? list : []) {
        if (!entry?.path || !entry.compressed?.path) continue;
        skipCompressed.add(normAbs(entry.path));
        enqueue(entry.compressed.path, 'compressed-map', pathname);
      }
    } catch (err) {
      recordFailure(item, `compressed-assets.mjs parse failed: ${err.message}`);
    }
  }

  // model-parts.mjs — export default {path, parts:[…]} (or a map of such):
  // fetch only the parts, never the assembled base path.
  if (base === 'model-parts.mjs') {
    try {
      const parsed = extractDefaultJson(text, '{');
      const records =
        parsed && parsed.path && Array.isArray(parsed.parts)
          ? [parsed]
          : Object.values(parsed || {}).filter((v) => v && v.path && Array.isArray(v.parts));
      for (const record of records) {
        skipBase.add(normAbs(record.path));
        for (const part of record.parts) {
          const p = typeof part === 'string' ? part : part?.path;
          if (typeof p === 'string' && p) enqueue(p, 'model-parts', pathname);
        }
      }
    } catch (err) {
      recordFailure(item, `model-parts.mjs parse failed: ${err.message}`);
    }
  }
}

// ------------------------------------------------------------------ worker ---

async function processItem(item) {
  if (skipCompressed.has(item.normalized) || skipBase.has(item.normalized)) {
    return; // a compressed alternative exists; skip the base before fetching
  }
  let res;
  try {
    res = await fetchFollowingSameOrigin(item.normalized);
  } catch (err) {
    recordFailure(item, err.message);
    return;
  }

  const finalUrl = new URL(res.url);
  if (finalUrl.origin !== ORIGIN) {
    recordFailure(item, `resolved to foreign origin ${finalUrl.origin}`);
    return;
  }
  const finalPath = finalUrl.pathname;
  if (!isAllowedPath(finalPath)) {
    recordFailure(item, `redirected outside allowed prefixes to ${finalPath}`);
    return;
  }

  if (res.status === 404) {
    // Guessed references are allowed to be absent; anything structural is not.
    if (item.reason === 'guessed') report.guessed404.push({ url: ORIGIN + item.normalized, via: item.via });
    else recordFailure(item, 'HTTP 404');
    return;
  }
  if (!res.ok) {
    recordFailure(item, `HTTP ${res.status}`);
    return;
  }

  const declaredLength = Number(res.headers.get('content-length') || 0);
  if (declaredLength > PER_FILE_LIMIT) {
    recordFailure(item, `content-length ${declaredLength} exceeds the per-file limit`);
    return;
  }
  if (bytesCapturedThisRun + declaredLength > TOTAL_LIMIT) {
    recordFailure(item, 'archive size budget would be exceeded');
    return;
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (finalPath !== '/llms.txt' && contentType.startsWith('text/html')) {
    recordFailure(item, `unexpected text/html response for a static asset (${contentType})`);
    return;
  }

  let buffer;
  try {
    buffer = await readCapped(res);
  } catch (err) {
    recordFailure(item, err.message);
    return;
  }
  if (bytesCapturedThisRun + buffer.length > TOTAL_LIMIT) {
    recordFailure(item, 'archive size budget would be exceeded');
    return;
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const repoPath = ARCHIVE_REPO_PREFIX + finalPath;
  const destAbs = path.join(ROOT, repoPath);
  if (destAbs !== ARCHIVE_DIR + path.sep + finalPath.slice(1) && !destAbs.startsWith(ARCHIVE_DIR + path.sep)) {
    recordFailure(item, `resolved path escapes the archive directory: ${repoPath}`);
    return;
  }

  let exists = false;
  try {
    await stat(destAbs);
    exists = true;
  } catch {
    // ENOENT — new file, proceed.
  }

  if (exists) {
    // Never overwrite: only accept if the on-disk copy is byte-identical.
    const onDisk = await readFile(destAbs);
    const onDiskSha = createHash('sha256').update(onDisk).digest('hex');
    if (onDisk.length !== buffer.length || onDiskSha !== sha256) {
      recordFailure(item, 'existing file differs from the server copy; refusing to overwrite');
      return;
    }
    report.preexisting.push({ path: repoPath });
  } else {
    await mkdir(path.dirname(destAbs), { recursive: true });
    const tmp = `${destAbs}.incomplete-${process.pid}-${++tmpCounter}`;
    await writeFile(tmp, buffer);
    try {
      await link(tmp, destAbs); // atomic no-clobber create
    } catch (err) {
      await unlink(tmp).catch(() => {});
      if (err.code !== 'EEXIST') {
        recordFailure(item, `could not write ${repoPath}: ${err.message}`);
        return;
      }
      report.preexisting.push({ path: repoPath });
    }
    await unlink(tmp).catch(() => {});
  }

  newEntries.push({ url: ORIGIN + finalPath, path: repoPath, bytes: buffer.length, sha256 });
  bytesCapturedThisRun += buffer.length;
  donePaths.add(repoPath);
  discover(item, finalPath, buffer);
}

// -------------------------------------------------------------------- main ---

for (const entry of manifest.files) {
  if (!entry || typeof entry.path !== 'string') continue;
  if (!entry.path.startsWith('restore/archive/__shipsite/')) continue;
  if (!/\.(?:js|mjs|json)$/.test(entry.path)) continue;
  const pathname = entry.path.slice('restore/archive'.length);
  const buffer = await readFile(path.join(ROOT, entry.path));
  discover({ normalized: pathname }, pathname, buffer);
}
for (const seed of SEEDS) enqueue(seed, 'seed', 'seed-list');

const workers = Array.from({ length: CONCURRENCY }, async () => {
  while (queue.length > 0) {
    const item = queue.shift();
    try {
      await processItem(item);
    } catch (err) {
      recordFailure(item, err.message);
    }
  }
});
await Promise.all(workers);

// Every appended entry must satisfy url == ORIGIN + (path minus the archive
// prefix); anything else means the pathname→file mapping drifted.
for (const entry of newEntries) {
  if (entry.url !== ORIGIN + entry.path.slice(ARCHIVE_REPO_PREFIX.length)) {
    console.error(`complete-assets: url/path mismatch for ${entry.path}`);
    process.exitCode = 1;
  }
}

if (newEntries.length > 0) {
  manifest.files = [...manifest.files, ...newEntries];
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
}

await writeFile(
  FAILURES_PATH,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      origin: ORIGIN,
      capturedThisRun: newEntries.length,
      bytesCapturedThisRun,
      failures,
      guessed404: report.guessed404,
      skipped: report.skipped,
      preexisting: report.preexisting,
    },
    null,
    2,
  )}\n`,
);

console.log(`complete-assets: captured ${newEntries.length} file(s), ${bytesCapturedThisRun} bytes this run`);
console.log(`complete-assets: ${failures.length} failure(s), ${report.guessed404.length} guessed 404(s), ${report.skipped.length} skipped`);
if (failures.length > 0) {
  console.log(`complete-assets: details in restore/capture-failures.json`);
  process.exitCode = 1;
}
