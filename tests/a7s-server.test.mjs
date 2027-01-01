import test from "node:test";
import assert from "node:assert/strict";
import { scheduleA7sReport } from "../lib/a7s-server.mjs";

const env = { SHIPSITE_ENVIRONMENT: "production", NEXT_PUBLIC_SITE_URL: "https://subtitlemerger.online", A7S_SECRET_KEY: "test-only" };
const req = (path = "/", headers = {}) => new Request("https://subtitlemerger.online" + path, {
  headers: { "user-agent": "GPTBot/1.0", "cf-connecting-ip": "192.0.2.1", ...headers },
});

test("reports public crawler pages asynchronously with minimized URLs", async () => {
  let pending, report;
  const ctx = { waitUntil(p) { pending = p; } };
  const send = async (url, options) => { report = { url, options }; return new Response(null, { status: 202 }); };
  assert.equal(scheduleA7sReport(req("/?token=private", { referer: "https://example.org/private?x=1" }), env, ctx, 200, send), true);
  await pending;
  const event = JSON.parse(report.options.body).events[0];
  assert.equal(event.u, "https://subtitlemerger.online/");
  assert.equal(event.r, "https://example.org");
  assert.equal(event.ip, "192.0.2.1");
  assert.equal(report.options.headers.Authorization, "Bearer test-only");
});

test("skips nonproduction, missing secrets, people, private paths, prefetch and ambiguous IPs", () => {
  const ctx = { waitUntil() { throw Error("unexpected report"); } };
  for (const request of [req("/api/private"), req("/", { "user-agent": "Mozilla/5.0" }),
    req("/", { "cf-connecting-ip": "192.0.2.1, 192.0.2.2" }), req("/", { purpose: "prefetch" })]) {
    assert.equal(scheduleA7sReport(request, env, ctx, 200), false);
  }
  assert.equal(scheduleA7sReport(req(), { ...env, SHIPSITE_ENVIRONMENT: "preview" }, ctx, 200), false);
  assert.equal(scheduleA7sReport(req(), { ...env, A7S_SECRET_KEY: "" }, ctx, 200), false);
});
