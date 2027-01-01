import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { a7sLoader, withA7sPage } from "../lib/a7s-edge.mjs";

const env = { SHIPSITE_ENVIRONMENT: "production" };
const request = path => new Request("https://subtitlemerger.online" + path);

test("loader is production-only and browser honors privacy and public paths", async () => {
  assert.equal(a7sLoader(request("/_a7s/loader-v1.js"), { SHIPSITE_ENVIRONMENT: "preview" }).status, 404);
  const source = await a7sLoader(request("/_a7s/loader-v1.js"), env).text();
  function run(navigator = {}, path = "/ass-to-srt/") {
    const tags = [];
    const location = new URL("https://subtitlemerger.online" + path);
    const window = { location };
    const document = {
      querySelector: () => null,
      createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
      head: { appendChild: tag => tags.push(tag) },
    };
    vm.runInNewContext(source, { window, document, navigator, location, URL, Set });
    return { tags, window };
  }
  const { tags, window } = run();
  assert.equal(tags.length, 1);
  assert.equal(tags[0].attrs["data-cookieless"], "");
  assert.equal(window.filterSiteA7s({ url: "https://subtitlemerger.online/private/" }), null);
  assert.equal(window.filterSiteA7s({ url: "https://subtitlemerger.online/ass-to-srt/?x=secret#fragment" }).url, "https://subtitlemerger.online/ass-to-srt/");
  assert.equal(run({ doNotTrack: "1" }).tags.length, 0);
  assert.equal(run({ globalPrivacyControl: true }).tags.length, 0);
  assert.equal(run({ webdriver: true }).tags.length, 0);
  assert.equal(run({}, "/private/").tags.length, 0);
});

test("private and non-HTML responses are not transformed", () => {
  const html = new Response("<html></html>", { headers: { "content-type": "text/html" } });
  assert.equal(withA7sPage(request("/private/"), env, html), html);
  const json = new Response("{}", { headers: { "content-type": "application/json" } });
  assert.equal(withA7sPage(request("/"), env, json), json);
});
