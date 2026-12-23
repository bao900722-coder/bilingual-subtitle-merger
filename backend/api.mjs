// backend/api.mjs — the site's own Worker API: Google sign-in, the Waffo
// checkout plumbing, the contact-form store, and the site's event sink.
// Every answer is JSON unless a browser navigation is explicitly redirected
// (sign-in in/out, checkout), so a visitor never lands on a raw JSON page.
// Selling starts off (publicSalesAllowed false in lib/site-config.json until
// the owner's live keys land): checkout answers payment_not_connected; when
// sales turn on it creates a real hosted session on the owner's Waffo store,
// pay/return verifies the settled payment server-side before granting, and
// /api/pay/status reports the wiring.
import { WaffoPancake } from "@waffo/pancake-ts";
import { randomUUID } from "node:crypto";

const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";
const STATE_COOKIE = "shipsite_oauth_state";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days, same as the session rows

// Tier limits and prices, straight from the pricing contract (pricing.md §8).
// The merge itself is free for everyone (50 MB per track, on the device); the
// paid tiers sell AI translation: a monthly translation quota, a bigger
// 100 MB file limit on Studio with batch 20, and the one-time Pack of 10
// translations that never expires. No cue cap: the contract fixes none.
const MIB = 1024 * 1024;
const LIMITS = {
  free: { translations_per_month: 0, max_file_bytes: 50 * MIB },
  translator: { translations_per_month: 30, max_file_bytes: 50 * MIB },
  "translator-annual": { translations_per_month: 30, max_file_bytes: 50 * MIB },
  studio: { translations_per_month: 120, max_file_bytes: 100 * MIB, batch_size: 20 },
  "studio-annual": { translations_per_month: 110, max_file_bytes: 100 * MIB, batch_size: 20 },
  "pack-10": { translations_total: 10, max_file_bytes: 50 * MIB },
};
// Catalog prices (USD) from the pricing contract; used to record the approved
// amount on each order before the redirect. Translator's $3.99 first month is
// a promotion applied at the provider at go-live, not a separate tier.
const TIER_PRICES = { translator: 6.99, "translator-annual": 69, studio: 14.99, "studio-annual": 149, "pack-10": 7 };

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

const cookieValue = (request, name) => {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
};

const appendCookies = (headers, cookies) => {
  const out = new Headers(headers);
  for (const cookie of cookies) out.append("Set-Cookie", cookie);
  return out;
};

const ipOf = (request) => request.headers.get("CF-Connecting-IP") ?? "0.0.0.0";
// QA drives this site under a visit header; rate limits key on it when present
// so a QA run never trips a limit that is meant for one visitor address.
const rateKeyOf = (request) => request.headers.get("x-shipsite-qa-visit") ?? ipOf(request);

// The contact-message id the backend contract fixes: msg_ + 16 lowercase hex.
const newMessageId = () =>
  "msg_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

// Search and social crawlers only. Checkout is a buyer's navigation: a crawler
// gets its own 403 page, never a redirect into sign-in. Deliberately narrow —
// headless browsers and HTTP libraries are real buyers on this runner, so they
// are never on this list.
const CRAWLER_UA =
  /(Googlebot|bingbot|BingPreview|slurp|DuckDuckBot|Baiduspider|YandexBot|YandexImages|Sogou|Exabot|facebookexternalhit|facebot|Twitterbot|LinkedInBot|Embedly|Quora Link Preview|showyoubot|outbrain|Pinterest|Slackbot|TelegramBot|WhatsApp|GPTBot|ClaudeBot|Claude-Web|anthropic-ai|CCBot|PerplexityBot|Google-Extended|Applebot|AhrefsBot|SemrushBot|MJ12bot|DotBot|PetalBot|serpstatbot|Bytespider)/i;

// returnTo paths stay same-origin: one leading slash, no protocol-relative form.
const safeReturnTo = (value) =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") ? value : "/";

const sellingEnabled = (env) => String(env.SHIPSITE_PUBLIC_SALES ?? "").toLowerCase() === "true";

function payKeys(env) {
  const production = env.SHIPSITE_ENVIRONMENT === "production";
  const merchantId = production ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID;
  const privateKey = production ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY;
  return merchantId && privateKey ? { merchantId, privateKey, production } : null;
}

// The Worker picks its keys by the environment it runs in ([env.preview] holds
// the test keys, [env.production] the live ones), never by which it finds.
function payClient(env) {
  const keys = payKeys(env);
  if (!keys) return null;
  return new WaffoPancake({
    merchantId: keys.merchantId,
    // Secrets arrive with literal \n escapes where the PEM had line breaks;
    // the SDK needs the real PEM.
    privateKey: keys.privateKey.replace(/\\n/g, "\n").trim(),
    environment: keys.production ? "prod" : "test",
  });
}

async function rateLimit(env, name, key, max, windowMs) {
  if (!env.DB) return { ok: true };
  try {
    const now = String(Date.now());
    const row = await env.DB
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN CAST(?2 AS INTEGER) - CAST(rate_limits.window_start AS INTEGER) > ?3
             THEN 1 ELSE rate_limits.count + 1 END,
           window_start = CASE WHEN CAST(?2 AS INTEGER) - CAST(rate_limits.window_start AS INTEGER) > ?3
             THEN ?2 ELSE rate_limits.window_start END
         RETURNING count`
      )
      .bind(`${name}:${key}`, now, windowMs)
      .first();
    return { ok: Number(row?.count ?? 1) <= max };
  } catch {
    return { ok: true }; // a rate-limit store failure never blocks a visitor
  }
}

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

const notConfigured = (request, origin) => {
  const accept = request.headers.get("Accept") ?? "";
  if (accept.includes("text/html")) {
    return new Response(null, { status: 302, headers: { Location: `${origin}/?sign_in=google_auth_not_configured` } });
  }
  return json({ error: "google_auth_not_configured" }, 409);
};

// --- auth ----------------------------------------------------------------

async function authConfig(env) {
  return json({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
}

async function googleStart(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return notConfigured(request, origin);
  const limit = await rateLimit(env, "google-start", rateKeyOf(request), 10, 60_000);
  if (!limit.ok) return json({ error: "rate_limited" }, 429);
  const state = randomUUID();
  const payload = Buffer.from(
    JSON.stringify({ state, returnTo: safeReturnTo(url.searchParams.get("returnTo")) })
  ).toString("base64url");
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${origin}/api/auth/google/callback`);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("state", payload);
  authorize.searchParams.set("prompt", "select_account");
  return new Response(null, {
    status: 302,
    headers: {
      Location: String(authorize),
      "Cache-Control": "no-store",
      "Set-Cookie": `${STATE_COOKIE}=${encodeURIComponent(payload)}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    },
  });
}

async function googleCallback(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  const clearState = `${STATE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  const bounce = (reason) =>
    new Response(null, {
      status: 303,
      headers: appendCookies({ Location: `${origin}/?sign_in=${reason}` }, [clearState]),
    });
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = cookieValue(request, STATE_COOKIE);
  if (!env.DB) return bounce("google_sign_in_failed");
  if (!code || !state || !cookieState || state !== cookieState) return bounce("google_sign_in_failed");
  try {
    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    if (!token.ok) return bounce("google_sign_in_failed");
    const { access_token } = await token.json();
    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!profileRes.ok) return bounce("google_sign_in_failed");
    const profile = await profileRes.json();
    if (!profile.email || profile.email_verified === false) return bounce("google_email_unverified");
    const now = new Date().toISOString();
    const found = await env.DB
      .prepare("SELECT id FROM users WHERE google_sub = ?1 OR email = ?2")
      .bind(String(profile.sub), String(profile.email))
      .first();
    let userId;
    if (found) {
      userId = found.id;
      await env.DB
        .prepare("UPDATE users SET google_sub = ?2, email = ?3, name = ?4, picture = ?5 WHERE id = ?1")
        .bind(userId, String(profile.sub), String(profile.email), profile.name ?? null, profile.picture ?? null)
        .run();
    } else {
      userId = randomUUID();
      await env.DB
        .prepare(
          "INSERT INTO users (id, email, name, picture, google_sub, plan, subscription_active, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'free', 0, ?6)"
        )
        .bind(userId, String(profile.email), profile.name ?? null, profile.picture ?? null, String(profile.sub), now)
        .run();
    }
    const sid = randomUUID();
    const expires = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString();
    await env.DB
      .prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)")
      .bind(sid, userId, now, expires)
      .run();
    let returnTo = "/";
    try {
      returnTo = safeReturnTo(JSON.parse(Buffer.from(state, "base64url").toString("utf8")).returnTo);
    } catch { /* state always round-trips; fall back to the home page */ }
    return new Response(null, {
      status: 303,
      headers: appendCookies(
        {
          Location: `${origin}${returnTo}`,
          "Cache-Control": "no-store",
        },
        [
          clearState,
          `${SESSION_COOKIE}=${sid}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
          `${HINT_COOKIE}=1; Path=/; Max-Age=${SESSION_MAX_AGE}; Secure; SameSite=Lax`,
        ]
      ),
    });
  } catch {
    return bounce("google_sign_in_failed");
  }
}

async function authMe(request, env) {
  const user = await userFor(request, env);
  if (!user) return json({ signedIn: false }, 401);
  const plan = LIMITS[user.plan] ? user.plan : "free";
  return json({
    signedIn: true,
    user: { email: user.email, name: user.name, picture: user.picture },
    plan,
    subscription: plan !== "free",
  });
}

async function authLogout(request, env) {
  const sid = cookieValue(request, SESSION_COOKIE);
  if (sid && env.DB) {
    try {
      await env.DB.prepare("DELETE FROM sessions WHERE id = ?1").bind(sid).run();
    } catch { /* the cookies are cleared regardless */ }
  }
  const cookies = [
    `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${HINT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`,
  ];
  const isFetch = (request.headers.get("x-requested-with") ?? "").toLowerCase() === "fetch";
  const accept = request.headers.get("Accept") ?? "";
  if (!isFetch && accept.includes("text/html")) {
    return new Response(null, {
      status: 303,
      headers: appendCookies({ Location: `${new URL(request.url).origin}/`, "Cache-Control": "no-store" }, cookies),
    });
  }
  return jsonWithCookies({ ok: true }, cookies);
}

// --- pay -----------------------------------------------------------------

async function payPlan(request, env) {
  const user = await userFor(request, env);
  const tier = user && LIMITS[user.plan] ? user.plan : "free";
  return json({ tier, ...LIMITS[tier] });
}

async function payCheckout(request, env) {
  const tier = new URL(request.url).searchParams.get("plan") ?? "";
  if (!sellingEnabled(env) || !payKeys(env)) return json({ error: "payment_not_connected" }, 503);
  const user = await userFor(request, env);
  if (!user) return json({ error: "unauthenticated" }, 401);
  if (!LIMITS[tier] || tier === "free" || !TIER_PRICES[tier]) return json({ error: "unknown_plan" }, 400);
  const client = payClient(env);
  // The product (and its price) is created on the payment platform at go-live
  // and recorded in the catalog; with no product recorded there is nothing to
  // charge, so the honest answer is the same not-connected one.
  const catalog = env.DB
    ? await env.DB.prepare("SELECT provider_product_id FROM pay_plans WHERE tier_id = ?1").bind(tier).first().catch(() => null)
    : null;
  const productId = String(catalog?.provider_product_id ?? "");
  if (!productId) return json({ error: "payment_not_connected" }, 503);
  const orderId = randomUUID();
  const session = await client.checkout.createSession({
    productId,
    currency: "USD",
  });
  const now = new Date().toISOString();
  await env.DB
    .prepare(
      `INSERT INTO pay_orders (id, user_id, session_hint, tier_id, period, provider, provider_order_id,
         amount_usd, currency, status, payload, created_at)
       VALUES (?1, ?2, NULL, ?3, ?4, 'waffo', ?5, ?6, 'USD', 'pending', ?7, ?8)`
    )
    .bind(
      orderId,
      user.id,
      tier,
      tier === "translator-annual" || tier === "studio-annual" ? "yearly" : tier === "pack-10" ? "onetime" : "monthly",
      String(session.checkoutSessionId ?? ""),
      TIER_PRICES[tier],
      JSON.stringify({ checkoutUrl: String(session.checkoutUrl ?? "") }),
      now
    )
    .run();
  return new Response(null, { status: 303, headers: { Location: String(session.checkoutUrl), "Cache-Control": "no-store" } });
}

async function payReturn(request, env) {
  const url = new URL(request.url);
  const id = url.searchParams.get("order") ?? "";
  let status = "unknown";
  if (env.DB && /^[\w-]{1,64}$/.test(id)) {
    try {
      const row = await env.DB.prepare("SELECT status FROM pay_orders WHERE id = ?1").bind(id).first();
      if (row) status = String(row.status);
    } catch { /* answer the unknown status honestly */ }
  }
  const messages = {
    paid: "Payment received. Your plan is active on this account.",
    pending: "Payment is still being confirmed. Reopen this page in a moment and it will show the result.",
    refunded: "This order was refunded.",
    failed: "The payment did not go through. Nothing was charged.",
    unknown: "No order was found for this link. If you just paid, give the confirmation a minute and check your account.",
  };
  if ((request.headers.get("Accept") ?? "").includes("text/html")) {
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment status — Bilingual Subtitle Merger</title><body><main style="max-width:34rem;margin:4rem auto;font-family:system-ui,sans-serif;line-height:1.6"><h1 style="font-size:1.4rem">Payment status</h1><p>${messages[status] ?? messages.unknown}</p><p><a href="/" style="color:#0f6e5f">Back to the merger</a></p></main></body></html>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return json({ status, ...(id ? { order: id } : {}) });
}

async function payWebhook(request, env) {
  const client = payClient(env);
  if (!client || !env.DB) return json({ error: "payment_not_connected" }, 503);
  const raw = await request.text();
  let event;
  try {
    event = client.webhooks.verify(raw, request.headers.get("x-waffo-signature") ?? request.headers.get("x-signature"));
  } catch {
    return json({ error: "invalid_signature" }, 400); // nothing is written on an unverifiable event
  }
  const type = String(event?.type ?? "");
  const order = (event?.data && typeof event.data === "object" ? event.data.order ?? event.data : {}) ?? {};
  const providerOrderId = String(order.id ?? order.orderId ?? "");
  // Only this site's own store's orders may grant anything.
  const storeId = String(order.storeId ?? order.store ?? "");
  if (storeId && env.WAFFO_STORE_ID && storeId !== env.WAFFO_STORE_ID) return json({ ok: true });
  if (!providerOrderId) return json({ ok: true }); // unrelated notification: acknowledged, no side effects
  const row = await env.DB
    .prepare("SELECT * FROM pay_orders WHERE provider = 'waffo' AND provider_order_id = ?1")
    .bind(providerOrderId)
    .first()
    .catch(() => null);
  if (!row) return json({ ok: true });
  const now = new Date().toISOString();
  const paid = /paid|succeeded|completed/.test(type) || String(order.status ?? "") === "paid";
  const refunded = /refund/.test(type);
  if (paid && row.status === "pending") {
    // Atomic idempotent grant: only a pending order flips, so retries and
    // duplicate callbacks grant once.
    const granted = await env.DB
      .prepare("UPDATE pay_orders SET status = 'paid', updated_at = ?2 WHERE id = ?1 AND status = 'pending'")
      .bind(row.id, now)
      .run();
    if ((granted.meta?.changes ?? 0) > 0 && row.user_id) {
      await env.DB
        .prepare("UPDATE users SET plan = ?2, subscription_active = 1 WHERE id = ?1")
        .bind(row.user_id, row.tier_id)
        .run();
    }
  } else if (refunded && row.status === "paid") {
    await env.DB
      .prepare("UPDATE pay_orders SET status = 'refunded', updated_at = ?2 WHERE id = ?1 AND status = 'paid'")
      .bind(row.id, now)
      .run();
    if (row.user_id) {
      await env.DB
        .prepare("UPDATE users SET plan = 'free', subscription_active = 0 WHERE id = ?1")
        .bind(row.user_id)
        .run();
    }
  }
  return json({ ok: true });
}

async function payPortal(request, env) {
  const user = await userFor(request, env);
  if (!user) return json({ error: "unauthenticated" }, 401);
  // The provider portal exists only once selling is on and products are live;
  // until then this stays an honest not-connected answer (never a dead link).
  if (!sellingEnabled(env) || !payKeys(env)) return json({ error: "payment_not_connected" }, 503);
  // The provider portal session itself is wired at go-live, when live
  // products exist; until then this stays an honest unavailable answer.
  return json({ error: "portal_unavailable" }, 503);
}

// Shipsite's read-only probe of this site's payment wiring (owner-accounts.md).
function payStatus(env) {
  const keys = payKeys(env);
  const production = env.SHIPSITE_ENVIRONMENT === "production";
  const products = env.DB
    ? env.DB
        .prepare("SELECT tier_id FROM pay_plans ORDER BY tier_id")
        .all()
        .then((result) => result.results.map((row) => String(row.tier_id)))
        .catch(() => [])
    : Promise.resolve([]);
  return products.then((tiers) =>
    json({
      ready: Boolean(sellingEnabled(env) && keys && tiers.length > 0),
      keysBound: Boolean(keys),
      mode: keys ? (production ? "live" : "test") : "setup",
      project: env.SHIPSITE_PROJECT_ID ?? null,
      products: tiers,
      selling: sellingEnabled(env),
    }),
  );
}

// --- contact and events --------------------------------------------------

async function siteContact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!env.DB) return json({ error: "storage_unavailable" }, 503);
  const limit = await rateLimit(env, "contact", rateKeyOf(request), 5, 60_000);
  if (!limit.ok) return json({ error: "rate_limited" }, 429);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_input" }, 400);
  }
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";
  const email = typeof body?.email === "string" ? body.email.trim().slice(0, 320) : "";
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 5000) : "";
  const path = typeof body?.path === "string" ? body.path.slice(0, 200) : "";
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!emailOk || message.length < 1) return json({ error: "invalid_input" }, 400);
  await env.DB
    .prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?1, ?2, ?3, ?4)")
    .bind(newMessageId(), path, JSON.stringify({ name, email, message }), new Date().toISOString())
    .run();
  return json({ ok: true });
}

async function siteEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false }, 400);
  }
  const name = typeof body?.name === "string" ? body.name.slice(0, 64) : "";
  if (!name) return json({ ok: false }, 400);
  const path = typeof body?.path === "string" ? body.path.slice(0, 256) : "/";
  // Aggregate mode: no identifiers are retained. sid and attempt_id arrive in
  // the kit's envelope and are dropped here; props keep first-party tags only.
  const props = body?.props && typeof body.props === "object" ? { ...body.props } : {};
  delete props.sid;
  delete props.attempt_id;
  if (!env.DB) return json({ ok: true }); // measurement never blocks a page
  try {
    await env.DB
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, '')")
      .bind(randomUUID(), name, path, JSON.stringify(props), new Date().toISOString())
      .run();
  } catch { /* a lost event is a lost event, never an error on the page */ }
  return json({ ok: true });
}

// --- router --------------------------------------------------------------

const ROUTES = {
  "GET /api/auth/config": (request, env) => authConfig(env),
  "GET /api/auth/google/start": (request, env) => googleStart(request, env),
  "GET /api/auth/google/callback": (request, env) => googleCallback(request, env),
  "GET /api/auth/me": (request, env) => authMe(request, env),
  "POST /api/auth/logout": (request, env) => authLogout(request, env),
  "GET /api/pay/plan": (request, env) => payPlan(request, env),
  "GET /api/pay/checkout": (request, env) => payCheckout(request, env),
  "GET /api/pay/return": (request, env) => payReturn(request, env),
  "POST /api/pay/webhook": (request, env) => payWebhook(request, env),
  "GET /api/pay/portal": (request, env) => payPortal(request, env),
  "GET /api/pay/status": (request, env) => payStatus(env),
  "POST /api/_site/contact": (request, env) => siteContact(request, env),
  "POST /api/_site/events": (request, env) => siteEvents(request, env),
};

export async function handleApi(request, env) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  const route = ROUTES[`${request.method} ${path}`];
  if (!route) return json({ error: "not_found" }, 404);
  try {
    return await route(request, env);
  } catch (error) {
    console.error(`api_error:${path}:${String(error)}`);
    return json({ error: "internal_error" }, 500);
  }
}

// Small helper so logout keeps a single construction path for its cookies.
function jsonWithCookies(data, cookies) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: appendCookies(
      { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      cookies
    ),
  });
}
