# Production restore — 2026-12-31

## Provenance

On 2026-12-31 the live site `https://subtitlemerger.online` served **31 routes**
through an inherited Cloudflare asset binding, while the source in this repo
builds only **13 routes**. The rendered HTML and static assets of the live site
were captured into `restore/archive/` and are tracked by
`restore/MANIFEST.json` (each entry: `{url, path, bytes, sha256}`).

## Contents

- `restore/scripts/complete-assets.mjs` — online completion of the capture (Node 24)
- `restore/scripts/build-full.mjs` — offline validation + build of `dist-restore/` (Node 24)
- `restore/wrangler.toml` — standalone deploy config for the restored output
- `restore/MANIFEST.json`, `restore/archive/` — captured data

## Commands

Run from the repo root:

1. `node restore/scripts/complete-assets.mjs`
   Online. Fetches missing same-origin dependencies and appends them to
   `MANIFEST.json`; failures are written to `restore/capture-failures.json`.
2. `node restore/scripts/build-full.mjs`
   Offline. Validates every manifest entry and writes `dist-restore/`.
3. `npx wrangler deploy -c restore/wrangler.toml`
   **Not performed.** Note: invoking `wrangler deploy -c restore/wrangler.toml`
   directly bypasses the npm-script guard — nothing here enforces approval.
   Do not deploy without explicit human approval.

## What the capture step fetches

- Same-origin `https://subtitlemerger.online/__shipsite/` static files only,
  plus `/llms.txt` as an explicit exception. Never API routes, never external
  origins or redirects.
- Seeds: `media/worker.mjs`, `av/worker.mjs`, `av/ocr/worker.min.js`,
  `media/ort-wasm-simd-threaded.asyncify.mjs`, `/llms.txt`, plus the dynamic
  browser-constructed URLs that import scanning cannot detect (included as
  explicit seeds): `av/parts.json`, `av/core-0.gzpart`, `av/core-1.gzpart`,
  `av/ffmpeg-core.js`, `av/ffmpeg/worker.js`,
  `av/ocr/tesseract-core-simd-lstm.wasm.js`, `av/ocr/tesseract-core-lstm.wasm.js`,
  `av/ocr/eng.traineddata.gz`, `av/ocr/chi_sim.traineddata.gz`.
- Recursive discovery: relative/absolute ES module imports in `.js`/`.mjs`,
  quoted `/__shipsite/` file paths (`.js .mjs .json .gz .gzpart .part-*
  .wasm .onnx` — guesses that 404 are reported, not fatal), the relative parts
  listed in `av/parts.json`, the compressed variants from
  `compressed-assets.mjs` (the uncompressed `.wasm`/`.json` bases are skipped),
  and the parts from `model-parts.mjs` (the assembled base path is skipped).
- Limits: 4 concurrent fetches, 40 MiB per file, 400 MiB total archive,
  per-request timeout with retry. Existing files are never overwritten or
  deleted; if the server copy differs from an existing file it is recorded as
  a failure instead.
- URL → file mapping is enforced: each manifest entry satisfies
  `url == https://subtitlemerger.online + path.replace(/^restore\/archive/, "")`.

## What the build step validates

- Every file is re-read, byte-counted, and SHA-256-hashed against the
  manifest; truncated or altered files are rejected.
- Paths are confined to `restore/archive/` (input) and `dist-restore/`
  (output); symlinks anywhere along the path are rejected, as are duplicate
  manifest entries.
- All 31 `sitemapRoutes` routes must have an `index.html` in the archive;
  the build fails if any required file is missing.
- `licenses/ffmpeg/manifest.json` must list **19 components**, and every file
  or part referenced under `licenses/ffmpeg/files` must be present and
  hash-verified. A root digest — SHA-256 over the concatenated bytes of the
  component files (in manifest order), plus the summed byte count — is
  computed and reported. Each component is checked against its declared SHA-256 and byte count.
- Copying happens only after **all** checks pass; files are re-verified at
  copy time.

## Secrets

`restore/wrangler.toml` contains only vars, the D1 binding, the assets
binding, and version metadata — **no secret values**. Binding names in use:
`ASSETS`, `CF_VERSION_METADATA`, `DB` (D1), plus the `[vars]` names. The
secret bindings the overlay worker reads are listed by name only — no values
are stored in this repo: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `PAYMENT_MERCHANT_ID`,
`PAYMENT_PRIVATE_KEY`, `TRANSLATION_TEST_EMAIL`. Each must be
re-provisioned with `wrangler secret put` before deploying.

## Limitations

- The original TSX source for the live 31-route frontend is **missing**. This
  restore serves archived rendered HTML/JS, not rebuilt source.
- The current original frontend in this repo builds **13 routes** only.
- **No production deployment was performed.** This repo state is a source
  snapshot only, not a deployment. Deploying this config requires explicit
  human approval (see the note under Commands).
- Existing capture failures for the uncompressed alternatives (the bare
  `.wasm` and `.json` bases) are expected whenever the corresponding
  compressed files are present; those bases are skipped on purpose.
- The `restore/` tree is additive. The existing production site was left unchanged.

## Local SEO edits after capture

The homepage and /ass-to-srt/ use updated titles, descriptions and social metadata.
The homepage heading now includes “Free”. Its formats guide retains the SRT and
WebVTT links and adds ASS conversion. The converter guide links back to the
bilingual merger. The production overlay passes through the archived metadata.

For both routes, the rendered HTML and embedded Flight records were edited
together. The decoded stream matches index.txt and __next._full.txt. The same
page edits apply to the respective __PAGE__ segments. Route trees and compiled
assets are unchanged. MANIFEST.json records the eight revised sizes and SHA-256
hashes and updated bytesOnDisk. downloadedBytes remains the original capture
statistic. Run node --test tests/restore-seo.test.mjs before building.
