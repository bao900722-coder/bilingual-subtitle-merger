import site from "./site-config.json" with { type: "json" };

const publicPaths = new Set([
  ...site.routes.map(route => route.path.replace(/\/$/, "") || "/"),
  "/robots.txt", "/sitemap.xml", "/llms.txt", "/llms-full.txt",
]);
const automated = /bot|crawl|spider|slurp|scrap|fetch|preview|headless|python|curl|wget|http-?client|okhttp|axios|undici|go-http|java\/|ChatGPT|OpenAI|Claude|Anthropic|Perplexity|GoogleOther|Bytespider|meta-external|Mistral|cohere|DeepSeek/i;
const signatureAgent = /"https?:\/\/[^"]+"/i;

function referrerOrigin(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.origin : "";
  } catch { return ""; }
}

function signatureOrigin(value) {
  const match = value.match(/"(https?:\/\/[^"]+)"/i);
  if (!match) return "";
  try { return JSON.stringify(new URL(match[1]).origin); } catch { return ""; }
}

/** Report only automated requests for public pages, after the response is ready. */
export function scheduleA7sReport(request, env, ctx, status, send = fetch) {
  if (env?.SHIPSITE_ENVIRONMENT !== "production" || !env.A7S_SECRET_KEY ||
      !ctx?.waitUntil || !["GET", "HEAD"].includes(request.method)) return false;
  const url = new URL(request.url);
  let canonical;
  try { canonical = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return false; }
  if (url.origin !== canonical.origin || !publicPaths.has(url.pathname.replace(/\/$/, "") || "/")) return false;
  if (["next-router-prefetch", "next-router-segment-prefetch"].some(h => request.headers.has(h)) ||
      /prefetch/i.test((request.headers.get("purpose") || "") + " " + (request.headers.get("sec-purpose") || ""))) return false;
  const ua = request.headers.get("user-agent") || "";
  const sa = (request.headers.get("signature-agent") || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 256);
  if (!automated.test(ua) && !signatureAgent.test(sa)) return false;
  const ip = request.headers.get("cf-connecting-ip")?.trim();
  if (!ip || /[,\s]/.test(ip)) return false;
  const event = {
    t: Math.floor(Date.now() / 1000), u: url.origin + url.pathname, ua, ip,
    r: referrerOrigin(request.headers.get("referer")), st: status,
    ...(signatureOrigin(sa) ? { sa: signatureOrigin(sa) } : {}),
  };
  const report = Promise.resolve().then(() => send("https://a7s.ai/api/collect", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.A7S_SECRET_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ events: [event] }),
    signal: AbortSignal.timeout(5000),
  })).then(response => {
    if (!response.ok) console.warn("A7s report rejected", response.status);
  }).catch(() => { /* Analytics never interrupts delivery. */ });
  ctx.waitUntil(report);
  return true;
}
