// Run after npm run build. Check the exported HTML without hydration or network access.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const { domain, routes } = JSON.parse(await readFile("lib/site-config.json", "utf8"));
const sitemap = await readFile("dist/sitemap.xml", "utf8");
const origin = "https://" + domain;
const tools = ["/", "/merge-srt-files/", "/merge-vtt-files/", "/ai-subtitle-translator/", "/subtitle-cleaner/", "/subtitle-duplicate-remover/", "/subtitle-splitter/"];
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE });
try {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.route("**/*", route => route.abort());
  const ids = new Map();
  const links = [];
  for (const { path, index } of routes) {
    await page.setContent(await readFile("dist" + path + "index.html", "utf8"));
    if (index !== false) assert.ok(sitemap.includes(`<loc>${origin}${path}</loc>`), path);
    ids.set(path, await page.locator("[id]").evaluateAll(nodes => nodes.map(n => n.id)));
    const hrefs = selector => page.locator(selector).evaluateAll(nodes => nodes.map(n => n.getAttribute("href")));
    for (const href of await hrefs("a[href]")) {
      const url = new URL(href, origin + path);
      if (url.origin === origin && !url.pathname.startsWith("/api/")) links.push({ path, url });
    }
    if (tools.includes(path)) {
      assert.deepEqual((await hrefs("main .ss-related-tools a")).sort(), tools.filter(t => t !== path).sort(), path);
    }
    const contextual = {
      "/": ["/merge-srt-files/", "/merge-vtt-files/", "/ai-subtitle-translator/"],
      "/merge-srt-files/": ["/ai-subtitle-translator/"],
      "/merge-vtt-files/": ["/ai-subtitle-translator/"],
      "/ai-subtitle-translator/": ["/merge-srt-files/", "/merge-vtt-files/", "/pricing/"],
      "/pricing/": ["/ai-subtitle-translator/"],
    };
    const body = await hrefs("main a:not(.ss-related-tools a)");
    for (const target of contextual[path] ?? []) assert.ok(body.includes(target), path + " → " + target);
  }
  for (const { path, url } of links) {
    const message = path + " → " + url.href;
    assert.ok(ids.has(url.pathname), message);
    if (url.hash) assert.ok(ids.get(url.pathname).includes(decodeURIComponent(url.hash.slice(1))), message);
  }
  console.log(`Verified ${links.length} internal links across ${ids.size} pages.`);
} finally {
  await browser.close();
}
