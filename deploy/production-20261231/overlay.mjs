// overlay.mjs — wraps the live worker: serves rebuilt static pages/assets,
// rewrites homepage SEO, delegates everything else (API/payments/auth) untouched.
import live from "./live-worker.mjs";
import { assets } from "./embedded-assets.mjs";

// Re-export every named export of the live worker.
export * from "./live-worker.mjs";

const PAGES = {
  "/subtitle-cleaner/": "text/html; charset=utf-8",
  "/subtitle-duplicate-remover/": "text/html; charset=utf-8",
  "/subtitle-splitter/": "text/html; charset=utf-8",
};

const STATIC_PREFIXES = ["/_next/static/", "/__shipsite/static/"];
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

const MIME = {
  js: "text/javascript", mjs: "text/javascript", css: "text/css",
  html: "text/html; charset=utf-8", json: "application/json", txt: "text/plain",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  webp: "image/webp", gif: "image/gif", ico: "image/x-icon", wasm: "application/wasm",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp4: "video/mp4", webm: "video/webm", xml: "application/xml",
};

function mimeFor(path) {
  const dot = path.lastIndexOf(".");
  const ext = dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
  return MIME[ext] || "application/octet-stream";
}

// Serve an embedded static asset: base64-decoded body with correct MIME/cache.
function assetResponse(path, method) {
  const asset = assets[path];
  if (!asset) return null;
  const bytes = Uint8Array.from(atob(asset.base64), (c) => c.charCodeAt(0));
  const headers = {
    "content-type": asset.type || mimeFor(path),
    "cache-control": IMMUTABLE_CACHE,
  };
  return new Response(method === "HEAD" ? null : bytes, { status: 200, headers });
}

// Replace a page's body with rebuilt HTML, keeping the original response's
// security headers and dropping body-describing headers that no longer apply.
async function pageResponse(request, env, ctx) {
  const path = new URL(request.url).pathname;
  const method = request.method;
  const asset = assets[path];
  if (!asset) return null;

  const original = await live.fetch(request, env, ctx);
  const headers = new Headers();
  for (const [key, value] of original.headers) {
    const k = key.toLowerCase();
    if (k === "content-length" || k === "content-encoding" || k === "etag") continue;
    headers.set(key, value);
  }
  headers.set("content-type", asset.type || "text/html; charset=utf-8");

  const bytes = Uint8Array.from(atob(asset.base64), (c) => c.charCodeAt(0));
  return new Response(method === "HEAD" ? null : bytes, {
    status: 200,
    headers,
  });
}

// Homepage SEO rewrite; only touches HTML 200 responses.
function rewriteHome(response) {
  const type = response.headers.get("content-type") || "";
  if (response.status !== 200 || !type.includes("text/html")) return response;

  return new HTMLRewriter()
    .on("title", {
      element(el) { el.setInnerContent("Bilingual Subtitle Merger – Merge SRT & VTT Files Online Free"); },
    })
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute(
          "content",
          "Merge two subtitle files into one bilingual SRT or VTT file, free in your browser. Check each paired line before you export the merged subtitles."
        );
      },
    })
    .transform(response);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      if ((method === "GET" || method === "HEAD") && path in PAGES) {
        const res = await pageResponse(request, env, ctx);
        if (res) return res;
      }

      if ((method === "GET" || method === "HEAD") &&
          STATIC_PREFIXES.some((p) => path.startsWith(p))) {
        const res = assetResponse(path, method);
        if (res) return res;
      }

      const response = await live.fetch(request, env, ctx);

      if (method === "GET" && path === "/") return rewriteHome(response);

      return response;
    } catch {
      return new Response("Internal Server Error", { status: 500 });
    }
  },
};
