#!/usr/bin/env node
// capture-v2.mjs — public static capture of https://subtitlemerger.online
//
// Node 24, stdlib only (fetch / fs / crypto). Requests ONLY same-origin public
// URLs: no API calls, external redirects are refused. Streams responses to
// restore/archive/ (fixed, relative to the repo root) with per-file (40 MiB)
// and total (200 MiB) caps, never deletes or overwrites anything, and writes
// restore/MANIFEST.json (URL, local path, bytes, SHA256, routes, omissions).
// Safe to re-run: files already on disk are hashed and reused, not re-fetched.
//
// Usage: node restore/scripts/capture-v2.mjs

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://subtitlemerger.online';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARCHIVE = path.join(REPO_ROOT, 'restore', 'archive');
const MANIFEST = path.join(REPO_ROOT, 'restore', 'MANIFEST.json');

const CONCURRENCY = 4;
const TIMEOUT_MS = 15_000;
const FILE_LIMIT = 40 * 1024 * 1024;    // 40 MiB per file
const TOTAL_LIMIT = 200 * 1024 * 1024;  // 200 MiB total download budget
const SCAN_LIMIT = 16 * 1024 * 1024;    // max bytes regex-scanned per file
const MAX_REDIRECTS = 5;
const EXPECTED_ROUTES = 31;

// Static reference roots eligible for discovery (plus /licenses/, which is
// also seeded directly). Source maps and arbitrary pages are never followed.
const STATIC_PREFIXES = [
  '/_next/', '/__shipsite/', '/images/', '/brand/',
  '/examples/', '/media/', '/icons/', '/licenses/',
];
const WELL_KNOWN = [
  '/robots.txt', '/llms.txt', '/llms-full.txt', '/site.webmanifest',
  '/favicon.svg', '/icon.svg', '/apple-touch-icon.png',
];

// Absolute-path references in HTML/CSS/JS text (also matches CSS url(...)).
const REF_PATH = /\/(?:_next|__shipsite|images|brand|examples|media|icons|licenses)\/[A-Za-z0-9._~%!$&'()*,;=:@/[\]-]+/g;
// href/src attributes — used to resolve *relative* license links, then filtered
// to the prefixes above so arbitrary page links are ignored.
const REF_ATTR = /(?:href|src)\s*=\s*["']([^"']+)["']/gi;
const SCAN_EXT = /\.(html?|css|js|mjs|json|webmanifest)$/i;

const files = [];
const omissions = [];
const routes = [];
const queue = [];
const seen = new Set();   // by origin+pathname
const claimed = new Set(); // by absolute local path
let downloaded = 0;
let stopped = false;
let active = 0;

function omit(url, reason) {
  omissions.push({ url, reason });
  console.error(`[omit]   ${url} — ${reason}`);
}

function allowedPath(p) {
  return STATIC_PREFIXES.some((pre) => p.startsWith(pre));
}

function enqueue(task) {
  let u;
  try { u = new URL(task.url, ORIGIN); } catch { return; }
  if (u.origin !== ORIGIN) return;                 // never leave the origin
  if (u.pathname.startsWith('/api/')) return;      // never touch the API
  if (task.discovered && !allowedPath(u.pathname)) return;
  if (u.pathname.endsWith('.map')) return;         // ignore source maps
  const key = u.origin + u.pathname;
  if (seen.has(key)) return;
  seen.add(key);
  task.url = key;
  queue.push(task);
}

// Map a URL pathname to a path under ARCHIVE with traversal protection.
// Returns null for anything that could escape the archive root.
function localPathFor(pathname, { isPage = false } = {}) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (!p.startsWith('/') || p.includes('\0') || p.includes('\\')) return null;
  const segs = p.split('/').slice(1).filter((s) => s !== '.' && s !== '');
  if (segs.some((s) => s === '..')) return null;
  if (segs.length === 0 || isPage || p.endsWith('/')) segs.push('index.html');
  const abs = path.join(ARCHIVE, ...segs);
  if (!abs.startsWith(ARCHIVE + path.sep)) return null;
  return abs;
}

async function fetchInternal(urlStr) {
  let url = new URL(urlStr, ORIGIN);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (url.origin !== ORIGIN) throw new Error(`refusing external redirect to ${url.origin}`);
    if (url.pathname.startsWith('/api/')) throw new Error('refusing API path');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout after 15s')), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'user-agent': 'SubtitleRestoreCapture/2.0 (public static mirror)' },
      });
    } finally { clearTimeout(timer); }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`redirect ${res.status} without location`);
      url = new URL(loc, url);
      continue;
    }
    return { res, finalUrl: url };
  }
  throw new Error('too many redirects');
}

async function shaFile(abs) {
  const h = createHash('sha256');
  for await (const chunk of fs.createReadStream(abs)) h.update(chunk);
  return h.digest('hex');
}

// Stream the response body to disk, hashing as we go; bounded by FILE_LIMIT
// and the remaining TOTAL_LIMIT budget. Never overwrites (see `claimed`).
async function download(res, abs, entry) {
  const hash = createHash('sha256');
  const ws = fs.createWriteStream(abs);
  let wsErr = null;
  ws.on('error', (e) => { wsErr = e; });
  let fileBytes = 0;
  let limitHit = null;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      fileBytes += value.length;
      hash.update(value);
      if (!ws.write(value)) await new Promise((r) => ws.once('drain', r));
      if (fileBytes > FILE_LIMIT) { limitHit = 'file-limit'; break; }
      if (downloaded + fileBytes > TOTAL_LIMIT) { limitHit = 'total-limit'; break; }
    }
  } catch (e) {
    try { await new Promise((r) => ws.end(r)); } catch { /* keep original error */ }
    try { await reader.cancel(); } catch { /* body already gone */ }
    throw wsErr || e;
  }
  try { await reader.cancel(); } catch { /* body already consumed */ }
  await new Promise((r) => ws.end(r));
  if (wsErr) throw wsErr;
  downloaded += fileBytes;
  entry.bytes = fileBytes;
  entry.sha256 = hash.digest('hex');
  return limitHit;
}

function maybeEnqueuePath(raw, parent) {
  const p = raw.split('?')[0].split('#')[0].replace(/[.,;:)\]"'<>]+$/, '');
  if (!p || p.endsWith('.map') || !allowedPath(p)) return;
  enqueue({ url: ORIGIN + p, kind: 'asset', source: parent, discovered: true });
}

function maybeEnqueueAttr(value, parent) {
  const v = value.trim();
  if (!v || v.startsWith('#')) return;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^https?:/i.test(v)) return; // data:, mailto:, javascript: …
  let u;
  try { u = new URL(v, parent); } catch { return; }
  if (u.origin !== ORIGIN) return;
  enqueue({ url: u.origin + u.pathname, kind: 'asset', source: parent, discovered: true });
}

// Regex discovery of same-origin static references in captured HTML/CSS/JS.
// Chunked with overlap so paths split across reads are still seen; bounded by
// SCAN_LIMIT bytes per file.
async function scanForRefs(abs, task) {
  if (!SCAN_EXT.test(path.basename(abs))) return;
  let carry = '';
  let scanned = 0;
  try {
    for await (const chunk of fs.createReadStream(abs, { encoding: 'utf8' })) {
      const text = carry + chunk;
      scanned += chunk.length;
      for (const m of text.matchAll(REF_PATH)) maybeEnqueuePath(m[0], task.url);
      for (const m of text.matchAll(REF_ATTR)) maybeEnqueueAttr(m[1], task.url);
      carry = text.slice(-4096);
      if (scanned >= SCAN_LIMIT) break;
    }
  } catch { /* unreadable capture: skip discovery */ }
}

// Sitemap → route inventory (expected: 31 routes). For each route capture the
// HTML plus the RSC payload files when the server has them; the root route's
// __PAGE__ payload is named __next.__PAGE__.txt.
async function afterSitemap(abs, entry) {
  const xml = await fsp.readFile(abs, 'utf8');
  const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => m[1]);
  for (const loc of locs) {
    let u;
    try { u = new URL(loc, ORIGIN); } catch { continue; }
    if (u.origin !== ORIGIN) continue;
    const route = u.pathname.replace(/\/+$/, '') || '/';
    routes.push({ route, loc: u.origin + u.pathname });
    enqueue({ url: u.origin + u.pathname, kind: 'page', route, source: 'sitemap' });
    const base = route === '/' ? '' : route;
    const variants = route === '/'
      ? ['index.txt', '__next._full.txt', '__next._tree.txt', '__next.__PAGE__.txt']
      : ['index.txt', '__next._full.txt', '__next._tree.txt', '__next.$c$path.__PAGE__.txt'];
    for (const v of variants) {
      enqueue({ url: `${ORIGIN}${base}/${v}`, kind: 'variant', route, source: 'sitemap' });
    }
  }
  if (!routes.length) omit(entry.url, 'sitemap parsed but no same-origin <loc> entries found');
}

// /licenses/ffmpeg/manifest.json → enqueue every referenced file/part.
// Candidates: string values under file/part/path/notice/source/url/href-ish
// keys (resolved relative to /licenses/ffmpeg/) and any /licenses/… string.
async function afterLicenseManifest(abs, entry) {
  let data;
  try { data = JSON.parse(await fsp.readFile(abs, 'utf8')); }
  catch (e) { omit(entry.url, `manifest.json unparseable: ${e.message}`); return; }
  const refs = [];
  (function walk(node, key) {
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, k);
      return;
    }
    if (typeof node !== 'string') return;
    if ((key && /file|part|path|notice|source|url|href/i.test(key)) || node.startsWith('/licenses/')) refs.push(node);
  })(data, null);
  const base = `${ORIGIN}/licenses/ffmpeg/`;
  for (const ref of refs) {
    let u;
    try { u = new URL(ref, base); } catch { continue; }
    if (u.origin !== ORIGIN || !u.pathname.startsWith('/licenses/')) continue;
    enqueue({ url: u.origin + u.pathname, kind: 'asset', source: entry.url });
  }
}

async function processTask(task) {
  if (stopped) { omit(task.url, 'skipped: total download budget already exhausted'); return; }
  let res;
  try { ({ res } = await fetchInternal(task.url)); }
  catch (e) { omit(task.url, `fetch-failed: ${e?.message || e}`); return; }
  if (!res.ok) {
    omit(task.url, `http-${res.status}${task.kind === 'variant' ? ' (variant not available)' : ''}`);
    return;
  }
  if (!res.body) { omit(task.url, 'no response body'); return; }

  const abs = localPathFor(new URL(task.url).pathname, { isPage: task.kind === 'page' });
  if (!abs) { omit(task.url, 'unsafe or traversing path rejected'); return; }
  await fsp.mkdir(path.dirname(abs), { recursive: true });

  const entry = { url: task.url, path: path.relative(REPO_ROOT, abs), bytes: 0, sha256: null };
  if (task.route) entry.route = task.route;
  if (task.source) entry.source = task.source;

  try {
    const st = await fsp.stat(abs); // resume: keep what exists, never delete/overwrite
    entry.bytes = st.size;
    entry.sha256 = await shaFile(abs);
    entry.alreadyPresent = true;
  } catch {
    if (claimed.has(abs)) { omit(task.url, 'duplicate local path'); return; }
    claimed.add(abs);
    try {
      const outcome = await download(res, abs, entry);
      if (outcome) {
        entry.truncated = true;
        omit(task.url, `truncated: ${outcome === 'file-limit'
          ? `exceeded per-file limit of ${FILE_LIMIT} bytes`
          : `exceeded total budget of ${TOTAL_LIMIT} bytes`}`);
        if (outcome === 'total-limit') stopped = true;
      }
    } catch (e) {
      omit(task.url, `download-failed: ${e?.message || e}`);
      return; // partial file (if any) is left on disk untouched
    }
  }

  files.push(entry);
  console.error(`[saved]  ${String(entry.bytes).padStart(9)}  ${task.url}`);

  if (task.after) {
    try { await task.after(abs, entry); }
    catch (e) { omit(task.url, `post-process-failed: ${e?.message || e}`); }
  }
  await scanForRefs(abs, task);
}

async function runPool() {
  const workers = Array.from({ length: CONCURRENCY }, () => (async () => {
    for (;;) {
      if (!queue.length) {
        if (!active) return;
        await new Promise((r) => setTimeout(r, 20));
        continue;
      }
      const task = queue.shift();
      active++;
      try { await processTask(task); }
      catch (e) { omit(task.url, `worker-error: ${e?.message || e}`); }
      finally { active--; }
    }
  })());
  await Promise.all(workers);
}

async function main() {
  await fsp.mkdir(ARCHIVE, { recursive: true });
  for (const p of WELL_KNOWN) enqueue({ url: ORIGIN + p, kind: 'seed', source: 'seed' });
  enqueue({ url: `${ORIGIN}/licenses/ffmpeg/`, kind: 'page', source: 'seed' });
  enqueue({ url: `${ORIGIN}/licenses/ffmpeg/manifest.json`, kind: 'seed', source: 'seed', after: afterLicenseManifest });
  // Sitemap first, synchronously, so all 31 routes are queued before the pool runs.
  await processTask({ url: `${ORIGIN}/sitemap.xml`, kind: 'seed', source: 'seed', after: afterSitemap });
  await runPool();
}

function writeManifest() {
  const notes = [
    `Only ${ORIGIN} was requested; no API endpoints; external redirects refused.`,
    `Expected ${EXPECTED_ROUTES} sitemap routes, found ${routes.length}.`,
  ];
  if (stopped) notes.push('Capture stopped early: total download budget reached (files already on disk were kept).');
  const manifest = {
    generatedAt: new Date().toISOString(),
    origin: ORIGIN,
    config: {
      concurrency: CONCURRENCY, timeoutMs: TIMEOUT_MS,
      fileLimitBytes: FILE_LIMIT, totalLimitBytes: TOTAL_LIMIT,
      scanLimitBytesPerFile: SCAN_LIMIT, maxRedirects: MAX_REDIRECTS,
    },
    sitemapRoutes: routes,
    routeCount: routes.length,
    expectedRouteCount: EXPECTED_ROUTES,
    files,
    omissions,
    totals: {
      files: files.length,
      bytesOnDisk: files.reduce((a, f) => a + f.bytes, 0),
      downloadedBytes: downloaded,
      truncated: files.filter((f) => f.truncated).length,
      omissions: omissions.length,
    },
    notes,
  };
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}

main()
  .then(() => {
    writeManifest();
    const t = manifest0();
    console.error(`\n[done] ${t.files} files, ${t.bytes} bytes on disk, ${t.omissions} omissions → ${path.relative(REPO_ROOT, MANIFEST)}`);
  })
  .catch((e) => {
    writeManifest();
    console.error(`[fatal] ${e?.stack || e}`);
    process.exitCode = 1;
  });

function manifest0() {
  return {
    files: files.length,
    bytes: files.reduce((a, f) => a + f.bytes, 0),
    omissions: omissions.length,
  };
}
