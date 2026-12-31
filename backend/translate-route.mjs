// POST /api/translate — the metered AI translation lane. Authenticated user
// with an active paid plan only; quota read from translation_usage (monthly
// tiers) or translation_grants (pack-10); the plan's max_file_bytes enforced;
// the provider called through env.TRANSLATION_API_KEY; quota charged only
// after a successful translation. This module stays free of api.mjs imports
// (that file pulls in the payment SDK) so the test runner can load it alone.
//
// Error contract (always JSON, the key never appears in any response or log):
//   401 auth_required            413 file_too_large
//   402 quota_exceeded           503 translation_not_configured
import { LIMITS, currentPeriod, isPackTier } from "./limits.mjs";
import { isTranslationTester, TEST_TRANSLATION_LIMITS } from "./translation-access.mjs";
import { parseCueFile, collectLines, buildBilingual, renderCueFile, makeTranslator, SubtitleParseError, TranslationError } from "./translate.mjs";

const SESSION_COOKIE = "shipsite_session";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const cookieValue = (request, name) => {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
};

async function userFor(request, env) {
  const sid = cookieValue(request, SESSION_COOKIE);
  if (!sid || !env.DB) return null;
  try {
    return (
      (await env.DB
        .prepare(
          `SELECT u.id, u.email, u.name, u.picture, u.plan, u.subscription_active
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = ?1 AND s.expires_at > ?2`
        )
        .bind(sid, new Date().toISOString())
        .first()) ?? null
    );
  } catch {
    return null;
  }
}

// The active paid plan behind this user, or "free". A recurring tier also
// needs subscription_active — the webhook resets both together on a lapse.
function planOf(user, env) {
  const plan = LIMITS[user?.plan] ? user.plan : "free";
  const active = plan !== "free" && !isPackTier(plan) && !user.subscription_active ? "free" : plan;
  return active === "free" && isTranslationTester(user, env) ? "translation-test" : active;
}

const limitsFor = (plan) => plan === "translation-test" ? TEST_TRANSLATION_LIMITS : LIMITS[plan];

// { ok, used, limit, period? } — fail closed: when the quota store cannot be
// read, nothing is translated, never billed blind.
async function quotaFor(env, userId, plan) {
  const limits = limitsFor(plan);
  try {
    if (isPackTier(plan)) {
      const row = await env.DB.prepare("SELECT total, used FROM translation_grants WHERE user_id = ?1").bind(userId).first();
      const total = Number(row?.total ?? 0);
      const used = Number(row?.used ?? 0);
      return { ok: used < total, used, limit: total };
    }
    const period = currentPeriod();
    const row = await env.DB
      .prepare("SELECT used FROM translation_usage WHERE user_id = ?1 AND period = ?2")
      .bind(userId, period)
      .first();
    const limit = limits.translations_per_month;
    const used = Number(row?.used ?? 0);
    return { ok: used < limit, used, limit, period };
  } catch {
    return { ok: false, used: 0, limit: 0 };
  }
}

// Called only after the merged bilingual file exists.
async function chargeQuota(env, userId, plan) {
  if (isPackTier(plan)) {
    await env.DB
      .prepare(
        `INSERT INTO translation_grants (user_id, total, used) VALUES (?1, ?2, 1)
         ON CONFLICT(user_id) DO UPDATE SET used = used + 1`
      )
      .bind(userId, LIMITS[plan].translations_total)
      .run();
    return;
  }
  const period = currentPeriod();
  await env.DB
    .prepare(
      `INSERT INTO translation_usage (user_id, period, used) VALUES (?1, ?2, 1)
       ON CONFLICT(user_id, period) DO UPDATE SET used = used + 1`
    )
    .bind(userId, period)
    .run();
}

export async function handleTranslate(request, env, { fetchImpl } = {}) {
  const user = await userFor(request, env);
  if (!user) return json({ error: "auth_required" }, 401);

  if (!env.LLM_API_KEY && !env.TRANSLATION_API_KEY)
    return json({ error: "translation_not_configured" }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  const text = typeof body?.text === "string" ? body.text : "";
  const targetLang = typeof body?.targetLang === "string" ? body.targetLang.trim().slice(0, 60) : "";
  if (!text.trim() || !targetLang) return json({ error: "invalid_request" }, 400);

  const plan = planOf(user, env);
  const limits = limitsFor(plan);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > limits.max_file_bytes) {
    return json({ error: "file_too_large", max_file_bytes: limits.max_file_bytes }, 413);
  }

  const quota = await quotaFor(env, user.id, plan);
  if (!quota.ok) {
    return json({ error: "quota_exceeded", used: quota.used, limit: quota.limit }, 402);
  }

  let parsed;
  try {
    parsed = parseCueFile(text);
  } catch {
    return json({ error: "parse_failed" }, 400);
  }

  try {
    // The owner's provider lives in the LLM_* secrets (DeepSeek per P25); the
    // legacy TRANSLATION_API_* bindings are only fallbacks.
    const translate = makeTranslator({
      base: env.LLM_BASE_URL || env.TRANSLATION_API_BASE || undefined,
      key: env.LLM_API_KEY || env.TRANSLATION_API_KEY,
      model: env.LLM_MODEL || env.TRANSLATION_API_MODEL || undefined,
      fetchImpl: fetchImpl ?? fetch,
    });
    const translated = await translate(collectLines(parsed.blocks), targetLang);
    const merged = buildBilingual(parsed.blocks, translated);
    const content = renderCueFile({ format: parsed.format, header: parsed.header, blocks: merged.blocks });
    await chargeQuota(env, user.id, plan);
    const remaining = Math.max(0, quota.limit - quota.used - 1);
    return json({
      ok: true,
      format: parsed.format,
      targetLang,
      cues: parsed.blocks.filter((block) => block.timingIndex !== -1).length,
      remaining,
      pack: isPackTier(plan),
      content,
    });
  } catch (error) {
    if (error instanceof SubtitleParseError) return json({ error: "parse_failed" }, 400);
    if (error instanceof TranslationError) return json({ error: "translation_failed" }, 502);
    // Unknown provider or store failure: reported, never with the key inside.
    return json({ error: "translation_failed" }, 502);
  }
}
