#!/usr/bin/env node
// build-full.mjs — offline verifier + builder for the 2026-12-31 restore.
//
// Reads restore/MANIFEST.json (repo-relative paths like "restore/archive/…"),
// validates every file against its recorded bytes/SHA-256, checks the 31-route
// coverage and the ffmpeg GPL source manifest, and only then copies the
// validated tree into dist-restore/. No network access is used or permitted.
//
// Validation is two-phase by design: nothing is copied until every check has
// passed. Symlinks, truncated files, duplicate entries, and any path that
// escapes restore/archive/ (or would escape dist-restore/) are rejected.
//
// Node 24, offline. Run from repo root:
//   node restore/scripts/build-full.mjs

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [nodeMajor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 24) {
  console.error(`build-full: Node 24 required (running ${process.versions.node})`);
  process.exit(1);
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const ARCHIVE_DIR = path.join(ROOT, 'restore', 'archive');
const DIST_DIR = path.join(ROOT, 'dist-restore');
const MANIFEST_PATH = path.join(ROOT, 'restore', 'MANIFEST.json');

const ARCHIVE_REPO_PREFIX = 'restore/archive/';
const ROUTE_COUNT = 31;
const GPL_MANIFEST_REL = 'licenses/ffmpeg/manifest.json'; // relative to archive/
const GPL_COMPONENT_COUNT = 19;

const shaHex = (buffer) => createHash('sha256').update(buffer).digest('hex');
const isConfined = (absPath, root) =>
  absPath === root || (absPath.startsWith(root + path.sep) && !path.dirname(absPath).includes('..'));

// -------------------------------------------------------------- manifest in ---

let manifest;
try {
  manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
} catch (err) {
  console.error(`build-full: cannot read ${MANIFEST_PATH}: ${err.message}`);
  process.exit(1);
}
if (!manifest || !Array.isArray(manifest.files)) {
  console.error('build-full: MANIFEST.json is missing its files array');
  process.exit(1);
}

const errors = [];
const warnings = [];
const validated = []; // {entry, absPath, destPath}
const filesByPath = new Map();
const diskHashes = new Map(); // repo path -> {sha256, bytes} computed from disk

// ------------------------------------------------------------- validation ---

// Reject symlinks anywhere from restore/archive/ down to the file itself, so a
// planted link can't redirect a "confined" path outside the archive.
async function assertNoSymlinks(relFromArchive, absPath) {
  const segments = relFromArchive.split('/').filter(Boolean);
  let current = ARCHIVE_DIR;
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]);
    let info;
    try {
      info = await lstat(current);
    } catch (err) {
      errors.push(`missing file: restore/archive/${segments.slice(0, i + 1).join('/')}: ${err.code}`);
      return false;
    }
    if (info.isSymbolicLink()) {
      errors.push(`symlink rejected: restore/archive/${segments.slice(0, i + 1).join('/')}`);
      return false;
    }
    const isLast = i === segments.length - 1;
    if (isLast && !info.isFile()) {
      errors.push(`not a regular file: restore/archive/${segments.slice(0, i + 1).join('/')}`);
      return false;
    }
    if (!isLast && !info.isDirectory()) {
      errors.push(`not a directory: restore/archive/${segments.slice(0, i + 1).join('/')}`);
      return false;
    }
  }
  return true;
}

for (const entry of manifest.files) {
  const label = JSON.stringify(entry?.path);
  if (typeof entry?.path !== 'string' || !entry.path.startsWith(ARCHIVE_REPO_PREFIX)) {
    errors.push(`bad manifest path ${label}: must start with "${ARCHIVE_REPO_PREFIX}"`);
    continue;
  }
  if (filesByPath.has(entry.path)) {
    errors.push(`duplicate manifest entry for ${entry.path}`);
    continue;
  }
  const relFromArchive = entry.path.slice(ARCHIVE_REPO_PREFIX.length);
  if (
    relFromArchive.includes('\\') ||
    relFromArchive.includes('\0') ||
    /[\x00-\x1f\x7f]/.test(relFromArchive) ||
    relFromArchive.split('/').some((s) => s === '..' || s === '.' || s.length === 0)
  ) {
    errors.push(`unsafe path in manifest: ${entry.path}`);
    continue;
  }

  const absPath = path.join(ROOT, entry.path);
  if (!isConfined(absPath, ARCHIVE_DIR)) {
    errors.push(`path escapes restore/archive/: ${entry.path}`);
    continue;
  }
  const destPath = path.join(DIST_DIR, relFromArchive);
  if (!isConfined(destPath, DIST_DIR)) {
    errors.push(`path would escape dist-restore/: ${entry.path}`);
    continue;
  }

  if (!(await assertNoSymlinks(relFromArchive, absPath))) continue;

  const buffer = await readFile(absPath).catch((err) => {
    errors.push(`cannot read ${entry.path}: ${err.code}`);
    return null;
  });
  if (!buffer) continue;

  if (typeof entry.bytes !== 'number' || buffer.length !== entry.bytes) {
    errors.push(
      `size mismatch (truncated?) for ${entry.path}: manifest ${entry.bytes}, disk ${buffer.length}`,
    );
    continue;
  }
  const computed = shaHex(buffer);
  if (typeof entry.sha256 !== 'string' || computed !== entry.sha256) {
    errors.push(`SHA-256 mismatch for ${entry.path}: manifest ${entry.sha256}, disk ${computed}`);
    continue;
  }

  filesByPath.set(entry.path, entry);
  diskHashes.set(entry.path, { sha256: computed, bytes: buffer.length });
  validated.push({ entry, absPath, destPath });
}

// Duplicate content across different paths is not fatal, but it bloats the
// archive — report it so it can be pruned upstream.
{
  const seenSha = new Map();
  for (const [, info] of diskHashes) {
    if (seenSha.has(info.sha256)) warnings.push(`duplicate content (sha256 ${info.sha256.slice(0, 12)}…)`);
    else seenSha.set(info.sha256, true);
  }
}

// --------------------------------------------------------------- 31 routes ---

if (!Array.isArray(manifest.sitemapRoutes)) {
  errors.push('MANIFEST.json is missing its sitemapRoutes array');
} else {
  if (manifest.sitemapRoutes.length !== ROUTE_COUNT) {
    errors.push(`sitemapRoutes has ${manifest.sitemapRoutes.length} entries, expected ${ROUTE_COUNT}`);
  }
  for (const entry of manifest.sitemapRoutes) {
    const route = typeof entry === 'string' ? entry : entry?.route;
    if (typeof route !== 'string' || !route.startsWith('/')) {
      errors.push(`bad route ${JSON.stringify(entry)}`);
      continue;
    }
    const trimmed = route.slice(1);
    const pathname = trimmed === '' ? '' : trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
    const html = `${ARCHIVE_REPO_PREFIX}${pathname}index.html`;
    if (!filesByPath.has(html)) errors.push(`required file missing for route ${route}: ${html}`);
  }
}

// ------------------------------------------------------------ ffmpeg (GPL) ---

let gplSummary = null;
{
  const gplRepoPath = ARCHIVE_REPO_PREFIX + GPL_MANIFEST_REL;
  const gplEntry = filesByPath.get(gplRepoPath);
  if (!gplEntry) {
    errors.push(`required file missing: ${gplRepoPath}`);
  } else {
    let gpl;
    try {
      gpl = JSON.parse(await readFile(gplEntry.absPath ?? path.join(ROOT, gplRepoPath), 'utf8'));
    } catch (err) {
      errors.push(`cannot parse ${GPL_MANIFEST_REL}: ${err.message}`);
    }
    if (gpl) {
      const componentCount = Array.isArray(gpl.components)
        ? gpl.components.length
        : Number(gpl.components);
      if (componentCount !== GPL_COMPONENT_COUNT) {
        errors.push(`GPL manifest reports ${componentCount} components, expected ${GPL_COMPONENT_COUNT}`);
      }
      if (Array.isArray(gpl.components)) {
        const filesPrefix = ARCHIVE_REPO_PREFIX + 'licenses/ffmpeg/files/';
        const chunks = [];
        let totalBytes = 0;
        let filesAndParts = 0;
        for (const comp of gpl.components) {
          if (!comp || typeof comp !== 'object' || typeof comp.file !== 'string') {
            errors.push(`GPL component entry is invalid: ${JSON.stringify(comp)}`);
            continue;
          }
          const parts = Array.isArray(comp.parts) ? comp.parts : [];
          const names = parts.length > 0 ? parts : [comp.file];
          const compChunks = [];
          let skipped = false;
          for (const name of names) {
            const unsafe =
              typeof name !== 'string' ||
              name === '' ||
              name.startsWith('/') ||
              name.includes('\\') ||
              name.includes('\0') ||
              name.split('/').includes('..');
            if (unsafe) {
              errors.push(`GPL unsafe file reference: ${JSON.stringify(name)}`);
              skipped = true;
              continue;
            }
            const refRepoPath = filesPrefix + name;
            const info = diskHashes.get(refRepoPath);
            if (!info) {
              errors.push(`required file missing: ${refRepoPath}`);
              skipped = true;
              continue;
            }
            compChunks.push(await readFile(info.absPath ?? path.join(ROOT, refRepoPath)));
            filesAndParts += 1;
          }
          if (skipped || compChunks.length === 0) continue;
          const concatenated = Buffer.concat(compChunks);
          if (typeof comp.bytes === 'number' && comp.bytes !== concatenated.length) {
            errors.push(`GPL bytes mismatch for ${comp.file}: declared ${comp.bytes}, got ${concatenated.length}`);
          }
          if (typeof comp.sha256 === 'string' && comp.sha256 !== shaHex(concatenated)) {
            errors.push(`GPL sha256 mismatch for ${comp.file}`);
          }
          chunks.push(concatenated);
          totalBytes += concatenated.length;
        }
        gplSummary = {
          components: componentCount,
          filesAndParts,
          concatenatedSha256: shaHex(Buffer.concat(chunks)),
          totalBytes,
          declared: true,
        };
      } else if (Array.isArray(gpl.files)) {
        // Each entry is a file string, a {path} object, or a {path, parts:[…]}
        // object whose parts live alongside it under licenses/ffmpeg/files/.
        const references = [];
        for (const fileEntry of gpl.files) {
          if (typeof fileEntry === 'string') {
            references.push({ ref: fileEntry, meta: null });
          } else if (fileEntry && typeof fileEntry === 'object') {
            if (Array.isArray(fileEntry.parts)) {
              for (const part of fileEntry.parts) {
                references.push({ ref: typeof part === 'string' ? part : part?.path, meta: part });
              }
            }
            if (typeof fileEntry.path === 'string') {
              references.push({ ref: fileEntry.path, meta: fileEntry });
            }
          }
        }

        const hashConcat = [];
        let totalBytes = 0;
        for (const { ref, meta } of references) {
          if (typeof ref !== 'string' || ref.length === 0) {
            errors.push('GPL manifest contains a non-string file/part reference');
            continue;
          }
          const refRepoPath =
            ARCHIVE_REPO_PREFIX + GPL_MANIFEST_REL.split('/').slice(0, -1).join('/') + '/' + ref.replace(/^\//, '');
          if (refRepoPath.split('/').some((s) => s === '..')) {
            errors.push(`GPL reference escapes licenses/ffmpeg/: ${ref}`);
            continue;
          }
          const info = diskHashes.get(refRepoPath);
          if (!info) {
            errors.push(`required GPL file missing or unvalidated: ${refRepoPath}`);
            continue;
          }
          if (meta && typeof meta === 'object') {
            if (typeof meta.bytes === 'number' && meta.bytes !== info.bytes) {
              errors.push(`GPL bytes mismatch for ${refRepoPath}: ${meta.bytes} vs ${info.bytes}`);
            }
            if (typeof meta.sha256 === 'string' && meta.sha256 !== info.sha256) {
              errors.push(`GPL sha256 mismatch for ${refRepoPath}`);
            }
          }
          hashConcat.push(info.sha256);
          totalBytes += info.bytes;
        }

        // Root digest: SHA-256 over the per-file sha256 hex strings in listed
        // order, plus the summed byte count. Compared against the GPL manifest
        // when it declares them; always included in the build summary.
        const concatenatedSha256 = shaHex(Buffer.from(hashConcat.join(''), 'utf8'));
        const declaredConcat =
          gpl.concatenatedSha256 ?? gpl.concatenated_sha256 ?? gpl.hashConcatenated ?? null;
        const declaredBytes = gpl.totalBytes ?? gpl.bytesTotal ?? gpl.bytes ?? null;
        if (declaredConcat !== null && declaredConcat !== concatenatedSha256) {
          errors.push(`GPL hash concatenation mismatch: ${declaredConcat} vs ${concatenatedSha256}`);
        }
        if (declaredBytes !== null && declaredBytes !== totalBytes) {
          errors.push(`GPL total bytes mismatch: ${declaredBytes} vs ${totalBytes}`);
        }
        gplSummary = {
          components: componentCount,
          filesAndParts: references.length,
          concatenatedSha256,
          totalBytes,
          declared: declaredConcat !== null || declaredBytes !== null,
        };
      }
    }
  }
}

// ------------------------------------------------------- all checks → copy ---

if (errors.length > 0) {
  console.error(`build-full: ${errors.length} validation error(s) — nothing was copied:`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}

try {
  const existing = await stat(DIST_DIR);
  if (existing.isDirectory()) {
    warnings.push('dist-restore/ already exists; stale files from earlier builds are not removed');
  }
} catch {
  // No output dir yet — normal path.
}

for (const warning of warnings) console.warn(`build-full: warning: ${warning}`);

let copiedBytes = 0;
for (const { entry, absPath, destPath } of validated) {
  // Re-read and re-verify at copy time so a file swapped after validation
  // cannot leak into the output unverified.
  const buffer = await readFile(absPath);
  if (buffer.length !== entry.bytes || shaHex(buffer) !== entry.sha256) {
    console.error(`build-full: ${entry.path} changed during the build — aborting`);
    process.exit(1);
  }
  await mkdir(path.dirname(destPath), { recursive: true });
  await writeFile(destPath, buffer);
  copiedBytes += buffer.length;
}

console.log(
  `build-full: OK — ${validated.length} file(s), ${copiedBytes} bytes copied to dist-restore/`,
);
console.log(`build-full: ${ROUTE_COUNT} sitemap routes verified`);
if (gplSummary) {
  console.log(
    `build-full: GPL ffmpeg manifest — ${gplSummary.components} components, ` +
      `${gplSummary.filesAndParts} file(s)/part(s), concatenated sha256 ${gplSummary.concatenatedSha256}, ` +
      `${gplSummary.totalBytes} bytes${gplSummary.declared ? '' : ' (root digest computed; not declared in manifest)'}`,
  );
}
