// Tests for the metered translation lane: the engine's timing/index
// preservation and the route's auth, quota and size gates. The route module
// is deliberately free of api.mjs imports (that file pulls in the payment
// SDK), so node's test runner can load it on its own with a mocked env and
// fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleTranslate } from "../backend/translate-route.mjs";
import { parseCueFile, collectLines, buildBilingual, renderCueFile, makeTranslator, TranslationError } from "../backend/translate.mjs";

const SRT = "1\n00:00:01,000 --> 00:00:03,000\nHello world\n\n2\n00:00:04,000 --> 00:00:06,500\nGood night\ntake care\n";
const VTT = "WEBVTT\n\nintro\n00:00:01.000 --> 00:00:03.000\nHello world\n\n00:00:04.000 --> 00:00:06.500\nGood night\n";

const paidUser = (plan) => ({
  id: "u1",
  email: "u@example.com",
  name: "U",
  picture: null,
  plan,
  subscription_active: 1,
});

function fakeDb({ session = paidUser("translator"), usage = null, grant = null } = {}) {
  const state = { usageCharged: 0, grantCharged: 0, reads: [] };
  return {
    state,
    prepare(sql) {
      const api = {
        args: [],
        bind(...args) {
          api.args = args;
          return api;
        },
        async first() {
          state.reads.push(sql);
          if (sql.includes("FROM sessions")) return session;
          if (sql.includes("FROM translation_grants")) return grant;
          if (sql.includes("FROM translation_usage")) return usage;
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO translation_grants")) state.grantCharged += 1;
          if (sql.includes("INSERT INTO translation_usage")) state.usageCharged += 1;
          return { success: true };
        },
      };
      return api;
    },
  };
}

// A provider stand-in that prefixes every input line, and records the calls.
function provider(calls, opts = {}) {
  return async (url, init) => {
    calls.push({ url, init });
    if (opts.status) return new Response("nope", { status: opts.status });
    const body = JSON.parse(init.body);
    const input = JSON.parse(body.messages[body.messages.length - 1].content);
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ lines: input.map((l) => `T:${l}`) }) } }],
      }),
      { status: 200 },
    );
  };
}

const env = (db, extra = {}) => ({ DB: db, TRANSLATION_API_KEY: "test-key", ...extra });

const req = (text, targetLang = "Spanish", cookie = "shipsite_session=sid") =>
  new Request("https://site.example/api/translate", {
    method: "POST",
    headers: cookie ? { "Content-Type": "application/json", Cookie: cookie } : { "Content-Type": "application/json" },
    body: JSON.stringify({ text, targetLang }),
  });

// --- engine: indices and timing preserved verbatim -------------------------

test("engine keeps SRT indices and timing verbatim and appends translations in order", () => {
  const parsed = parseCueFile(SRT);
  assert.equal(parsed.format, "srt");
  const lines = collectLines(parsed.blocks);
  assert.deepEqual(lines, ["Hello world", "Good night", "take care"]);
  const merged = buildBilingual(parsed.blocks, ["T:hola", "T:noches", "T:cuidate"]);
  const out = renderCueFile({ format: parsed.format, header: parsed.header, blocks: merged.blocks });
  assert.ok(out.includes("1\n00:00:01,000 --> 00:00:03,000\nHello world\nT:hola"));
  assert.ok(out.includes("2\n00:00:04,000 --> 00:00:06,500\nGood night\nT:noches\ntake care\nT:cuidate"));
  // nothing moved: every original timing string still appears exactly once
  for (const stamp of ["00:00:01,000 --> 00:00:03,000", "00:00:04,000 --> 00:00:06,500"]) {
    assert.equal(out.split(stamp).length - 1, 1);
  }
});

test("engine keeps the VTT header and cue ids, timing exact", () => {
  const parsed = parseCueFile(VTT);
  assert.equal(parsed.format, "vtt");
  const merged = buildBilingual(parsed.blocks, ["T:hola", "T:noches"]);
  const out = renderCueFile({ format: parsed.format, header: parsed.header, blocks: merged.blocks });
  assert.ok(out.startsWith("WEBVTT"));
  assert.ok(out.includes("intro\n00:00:01.000 --> 00:00:03.000\nHello world\nT:hola"));
  assert.ok(out.includes("00:00:04.000 --> 00:00:06.500\nGood night\nT:noches"));
});

test("engine rejects a provider reply whose line count does not match", async () => {
  const bad = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: '{"lines":["only","two"]}' } }] }), { status: 200 });
  const translate = makeTranslator({ key: "k", fetchImpl: bad });
  await assert.rejects(() => translate(["one", "two", "three"], "Spanish"), TranslationError);
});

// --- route gates ------------------------------------------------------------

test("unauthenticated call answers 401 auth_required and never calls the provider", async () => {
  const db = fakeDb({ session: null });
  const calls = [];
  const res = await handleTranslate(req(SRT, "Spanish", ""), env(db), { fetchImpl: provider(calls) });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "auth_required" });
  assert.equal(calls.length, 0);
  assert.equal(db.state.usageCharged, 0);
});

test("missing key answers 503 translation_not_configured", async () => {
  const db = fakeDb();
  const calls = [];
  const res = await handleTranslate(req(SRT), { DB: db }, { fetchImpl: provider(calls) });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "translation_not_configured" });
  assert.equal(calls.length, 0);
});

test("free plan answers 402 quota_exceeded", async () => {
  const db = fakeDb({ session: paidUser("free") });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db), { fetchImpl: provider(calls) });
  assert.equal(res.status, 402);
  assert.deepEqual(await res.json(), { error: "quota_exceeded", used: 0, limit: 0 });
  assert.equal(calls.length, 0);
});

test("configured tester can translate without a subscription, with a separate cap", async () => {
  const db = fakeDb({ session: paidUser("free") });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db, { TRANSLATION_TEST_EMAIL: "U@example.com" }), { fetchImpl: provider(calls) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).remaining, 9);
  assert.equal(db.state.usageCharged, 1);
  assert.equal(calls.length, 1);

  const exhausted = fakeDb({ session: paidUser("free"), usage: { used: 10 } });
  const denied = await handleTranslate(req(SRT), env(exhausted, { TRANSLATION_TEST_EMAIL: "u@example.com" }), { fetchImpl: provider(calls) });
  assert.equal(denied.status, 402);
  assert.equal(calls.length, 1);
});

test("test access does not apply to a different account", async () => {
  const db = fakeDb({ session: paidUser("free") });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db, { TRANSLATION_TEST_EMAIL: "other@example.com" }), { fetchImpl: provider(calls) });
  assert.equal(res.status, 402);
  assert.equal(calls.length, 0);
});

test("a lapsed subscription (subscription_active 0) counts as free", async () => {
  const user = paidUser("translator");
  user.subscription_active = 0;
  const db = fakeDb({ session: user });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db), { fetchImpl: provider(calls) });
  assert.equal(res.status, 402);
  assert.equal(calls.length, 0);
});

test("monthly quota exhausted answers 402 and never charges or calls the provider", async () => {
  const db = fakeDb({ usage: { used: 30 } });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db), { fetchImpl: provider(calls) });
  assert.equal(res.status, 402);
  assert.deepEqual(await res.json(), { error: "quota_exceeded", used: 30, limit: 30 });
  assert.equal(calls.length, 0);
  assert.equal(db.state.usageCharged, 0);
});

test("monthly quota under limit translates, charges exactly one, returns the bilingual merge", async () => {
  const db = fakeDb({ usage: { used: 29 } });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db), { fetchImpl: provider(calls) });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.cues, 2);
  assert.equal(data.remaining, 0);
  assert.equal(data.pack, false);
  assert.ok(data.content.includes("00:00:01,000 --> 00:00:03,000\nHello world\nT:Hello world"));
  assert.ok(data.content.includes("take care\nT:take care"));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith("/chat/completions"));
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-key");
  assert.equal(db.state.usageCharged, 1);
});

test("pack-10: exhausted grant answers 402; a free slot charges the grant, not the month", async () => {
  const full = fakeDb({ session: paidUser("pack-10"), grant: { total: 10, used: 10 } });
  const calls = [];
  const resFull = await handleTranslate(req(SRT), env(full), { fetchImpl: provider(calls) });
  assert.equal(resFull.status, 402);
  assert.deepEqual(await resFull.json(), { error: "quota_exceeded", used: 10, limit: 10 });

  const open = fakeDb({ session: paidUser("pack-10"), grant: { total: 10, used: 9 } });
  const resOk = await handleTranslate(req(SRT), env(open), { fetchImpl: provider(calls) });
  assert.equal(resOk.status, 200);
  const data = await resOk.json();
  assert.equal(data.pack, true);
  assert.equal(data.remaining, 0);
  assert.equal(open.state.grantCharged, 1);
  assert.equal(open.state.usageCharged, 0);
});

test("file over the plan's max_file_bytes answers 413 before any provider call", async () => {
  const db = fakeDb({ session: paidUser("translator") });
  const calls = [];
  const big = `1\n00:00:01,000 --> 00:00:03,000\n${"a".repeat(51 * 1024 * 1024)}\n`;
  const res = await handleTranslate(req(big), env(db), { fetchImpl: provider(calls) });
  assert.equal(res.status, 413);
  const data = await res.json();
  assert.equal(data.error, "file_too_large");
  assert.equal(data.max_file_bytes, 50 * 1024 * 1024);
  assert.equal(calls.length, 0);
});

test("invalid body and unparseable text answer clear JSON errors", async () => {
  const db = fakeDb();
  const noLang = await handleTranslate(
    new Request("https://site.example/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: "shipsite_session=sid" },
      body: JSON.stringify({ text: SRT }),
    }),
    env(db),
    { fetchImpl: provider([]) },
  );
  assert.equal(noLang.status, 400);
  assert.deepEqual(await noLang.json(), { error: "invalid_request" });

  const garbage = await handleTranslate(req("just words\nno timing here"), env(db), { fetchImpl: provider([]) });
  assert.equal(garbage.status, 400);
  assert.deepEqual(await garbage.json(), { error: "parse_failed" });
});

test("a provider failure answers 502 translation_failed and charges nothing", async () => {
  const db = fakeDb({ usage: { used: 0 } });
  const calls = [];
  const res = await handleTranslate(req(SRT), env(db), { fetchImpl: provider(calls, { status: 500 }) });
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: "translation_failed" });
  assert.equal(db.state.usageCharged, 0);
});
