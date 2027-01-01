import config from "./a7s-analytics.config.json" with { type: "json" };
import paths from "./a7s-public-paths.json" with { type: "json" };
import site from "./site-config.json" with { type: "json" };

const publicPaths = new Set(paths);
const loaderPath = "/_a7s/loader-v1.js";
const enabled = env => env?.SHIPSITE_ENVIRONMENT === "production" &&
  site.firstPartyOnly !== true && site.runtimePrivacy?.analytics === "aggregate" &&
  config.cookieless === true && /^s_[a-zA-Z0-9_-]+$/.test(config.siteKey);

// Keep browser code as a string so bundlers cannot introduce server-only helpers.
const browserSource = String.raw`(function browserBootstrap(options) {
  try {
    if (navigator.webdriver || navigator.doNotTrack === "1" || navigator.doNotTrack === "yes" ||
        navigator.msDoNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl === true) return;
    const paths = new Set(options.paths);
    const allowed = value => {
      try {
        const url = new URL(value);
        return url.origin === location.origin && paths.has(url.pathname.replace(/\/$/, "") || "/");
      } catch { return false; }
    };
    if (!allowed(location.href) || window.a7s || document.querySelector('script[src*="a7s.ai/js/a7s"]')) return;
    window.filterSiteA7s = event => {
      if (!allowed(event.url)) return null;
      const url = new URL(event.url);
      url.search = "";
      url.hash = "";
      return { ...event, url: url.toString(), props: {} };
    };
    const queue = (...args) => { (queue.q ||= []).push(args); };
    window.a7s = queue;
    const tag = document.createElement("script");
    tag.src = "https://a7s.ai/js/a7s-privacy.js";
    tag.defer = true;
    tag.referrerPolicy = "no-referrer";
    for (const [key, value] of Object.entries({
      "data-site": options.siteKey, "data-cookieless": "", "data-url-privacy": "standard",
      "data-before-send": "filterSiteA7s", "data-scroll-depth": "", "data-outbound-links": ""
    })) tag.setAttribute(key, value);
    document.head.appendChild(tag);
  } catch { /* Measurement must never interrupt the page. */ }
})`;

export function a7sLoader(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== loaderPath) return null;
  if (!enabled(env) || url.origin !== "https://subtitlemerger.online" || !["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 404 });
  const source = browserSource + "(" + JSON.stringify({ siteKey: config.siteKey, paths }) + ");";
  return new Response(request.method === "HEAD" ? null : source, {
    headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" }
  });
}

export function withA7sPage(request, env, response) {
  const url = new URL(request.url);
  if (!enabled(env) || url.origin !== "https://subtitlemerger.online" || request.method !== "GET" ||
      response.status !== 200 || !/^text\/html\b/i.test(response.headers.get("content-type") || "") ||
      !publicPaths.has(url.pathname.replace(/\/$/, "") || "/")) return response;
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  headers.delete("ETag");
  return new HTMLRewriter().on("head", {
    element(head) { head.append('<script defer src="/_a7s/loader-v1.js"></script>', { html: true }); }
  }).transform(new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
}
