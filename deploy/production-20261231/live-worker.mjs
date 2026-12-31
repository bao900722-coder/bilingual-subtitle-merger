var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// backend/waffo-events.mjs
function paymentEvent(event, storeId, production) {
  if (!storeId || event?.storeId !== storeId || event?.mode !== (production ? "prod" : "test")) return null;
  const type = String(event.eventType ?? "");
  if (!["order.completed", "subscription.activated", "subscription.canceled", "refund.succeeded"].includes(type)) return null;
  const data = event.data ?? {};
  const externalId = String(data.orderMerchantExternalId ?? data.orderMetadata?.siteOrderId ?? "");
  const orderId = String(data.orderId ?? "");
  if (!externalId && !orderId) return null;
  return { type, externalId, orderId };
}
__name(paymentEvent, "paymentEvent");
async function applyPaymentEvent(db, event, storeId, production) {
  const notice = paymentEvent(event, storeId, production);
  if (!notice) return;
  const row = await db.prepare(
    "SELECT id, user_id, tier_id, status FROM pay_orders WHERE provider = 'waffo' AND (id = NULLIF(?1, '') OR provider_order_id = NULLIF(?2, '')) LIMIT 1"
  ).bind(notice.externalId, notice.orderId).first();
  if (!row) return;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (notice.type === "order.completed" || notice.type === "subscription.activated") {
    if (row.status !== "pending") return;
    const grant = row.tier_id === "pack-10" ? db.prepare(`INSERT INTO translation_grants (user_id, total, used)
          SELECT ?1, 10, 0 WHERE EXISTS (SELECT 1 FROM pay_orders WHERE id = ?2 AND status = 'pending')
          ON CONFLICT(user_id) DO UPDATE SET total = total + 10`).bind(row.user_id, row.id) : db.prepare(`UPDATE users SET plan = ?1, subscription_active = 1
          WHERE id = ?2 AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?3 AND status = 'pending')`).bind(row.tier_id, row.user_id, row.id);
    const statements = [];
    if (row.user_id) statements.push(grant);
    if (row.user_id && row.tier_id === "pack-10") statements.push(
      db.prepare("UPDATE users SET plan = 'pack-10' WHERE id = ?1 AND plan = 'free' AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?2 AND status = 'pending')").bind(row.user_id, row.id)
    );
    statements.push(db.prepare(
      "UPDATE pay_orders SET status = 'paid', provider_order_id = COALESCE(NULLIF(?2, ''), provider_order_id), updated_at = ?3 WHERE id = ?1 AND status = 'pending'"
    ).bind(row.id, notice.orderId, now));
    await db.batch(statements);
  } else if (row.status === "paid") {
    const statements = [];
    if (row.user_id && row.tier_id === "pack-10" && notice.type === "refund.succeeded") {
      statements.push(db.prepare(`UPDATE translation_grants SET total = MAX(used, total - 10)
        WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?2 AND status = 'paid')`).bind(row.user_id, row.id));
    } else if (row.user_id && row.tier_id !== "pack-10") {
      statements.push(db.prepare(`UPDATE users SET plan = 'free', subscription_active = 0
        WHERE id = ?1 AND plan = ?2 AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?3 AND status = 'paid')`).bind(row.user_id, row.tier_id, row.id));
    }
    if (notice.type === "refund.succeeded") statements.push(
      db.prepare("UPDATE pay_orders SET status = 'refunded', updated_at = ?2 WHERE id = ?1 AND status = 'paid'").bind(row.id, now)
    );
    if (statements.length) await db.batch(statements);
  }
}
__name(applyPaymentEvent, "applyPaymentEvent");

// node_modules/@waffo/pancake-ts/dist/index.js
import { createHash, createPrivateKey, createPublicKey, createSign } from "crypto";
import { createVerify } from "crypto";
var WaffoPancakeError = class extends Error {
  static {
    __name(this, "WaffoPancakeError");
  }
  status;
  errors;
  constructor(status, errors) {
    const rootCause = errors[0]?.message ?? "Unknown error";
    super(rootCause);
    this.name = "WaffoPancakeError";
    this.status = status;
    this.errors = errors;
  }
};
var DEFAULT_BASE_URL = "https://api.waffo.ai";
var CustomerHttpClient = class {
  static {
    __name(this, "CustomerHttpClient");
  }
  token;
  environment;
  baseUrl;
  _fetch;
  constructor(token, environment, config) {
    this.token = token;
    this.environment = environment;
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this._fetch = config.fetch ?? globalThis.fetch.bind(globalThis);
  }
  /**
   * Send a Bearer-authenticated POST and return the full envelope plus HTTP status.
   *
   * Sends `Authorization: Bearer <token>` and `X-Environment` — the gateway
   * requires both to accept a session token. `X-Idempotency-Key` is attached only
   * when the caller supplied `options.idempotencyKey`; no key is derived here.
   *
   * Does NOT throw on `errors[]` or non-2xx status — caller inspects the result.
   * Throws {@link WaffoPancakeError} only when the response body is not valid JSON.
   */
  async post(path, body, options) {
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.token}`,
      "X-Environment": this.environment
    };
    if (options?.idempotencyKey) {
      headers["X-Idempotency-Key"] = options.idempotencyKey;
    }
    const response = await this._fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });
    let envelope;
    try {
      envelope = await response.json();
    } catch {
      throw new WaffoPancakeError(response.status, [{ message: `Non-JSON response from ${path}`, layer: "sdk" }]);
    }
    return { status: response.status, ...envelope };
  }
};
var PKCS8_HEADER = "-----BEGIN PRIVATE KEY-----";
var PKCS8_FOOTER = "-----END PRIVATE KEY-----";
var PKCS1_HEADER = "-----BEGIN RSA PRIVATE KEY-----";
var PKCS1_FOOTER = "-----END RSA PRIVATE KEY-----";
var SPKI_HEADER = "-----BEGIN PUBLIC KEY-----";
var SPKI_FOOTER = "-----END PUBLIC KEY-----";
var PKCS1_PUB_HEADER = "-----BEGIN RSA PUBLIC KEY-----";
var PKCS1_PUB_FOOTER = "-----END RSA PUBLIC KEY-----";
function normalizePrivateKey(raw) {
  if (!raw || !raw.trim()) {
    throw new Error("Private key is empty. Provide an RSA private key in PEM format.");
  }
  let pem = raw.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  pem = pem.trim();
  const hasPkcs8Header = pem.includes(PKCS8_HEADER);
  const hasPkcs1Header = pem.includes(PKCS1_HEADER);
  const hasHeader = hasPkcs8Header || hasPkcs1Header;
  if (hasHeader) {
    const base64 = pem.replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, "").replace(/-----END (?:RSA )?PRIVATE KEY-----/g, "").replace(/\s+/g, "");
    if (!base64) {
      throw new Error("Private key contains PEM headers but no key data. Check the key content.");
    }
    const header = hasPkcs1Header ? PKCS1_HEADER : PKCS8_HEADER;
    const footer = hasPkcs1Header ? PKCS1_FOOTER : PKCS8_FOOTER;
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${header}
${wrapped}
${footer}`;
  } else {
    const base64 = pem.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) {
      throw new Error("Private key is not valid PEM or base64. Expected an RSA private key in PEM format or raw base64.");
    }
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${PKCS8_HEADER}
${wrapped}
${PKCS8_FOOTER}`;
  }
  try {
    createPrivateKey(pem);
  } catch {
    throw new Error("Private key could not be parsed. Ensure it is a valid RSA private key in PKCS#8 or PKCS#1 (PEM) format.");
  }
  return pem;
}
__name(normalizePrivateKey, "normalizePrivateKey");
function normalizePublicKey(raw) {
  if (!raw || !raw.trim()) {
    throw new Error("Public key is empty. Provide an RSA public key in PEM format.");
  }
  let pem = raw.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  pem = pem.trim();
  const hasSpkiHeader = pem.includes(SPKI_HEADER);
  const hasPkcs1PubHeader = pem.includes(PKCS1_PUB_HEADER);
  const hasHeader = hasSpkiHeader || hasPkcs1PubHeader;
  if (hasHeader) {
    const base64 = pem.replace(/-----BEGIN (?:RSA )?PUBLIC KEY-----/g, "").replace(/-----END (?:RSA )?PUBLIC KEY-----/g, "").replace(/\s+/g, "");
    if (!base64) {
      throw new Error("Public key contains PEM headers but no key data. Check the key content.");
    }
    const header = hasPkcs1PubHeader ? PKCS1_PUB_HEADER : SPKI_HEADER;
    const footer = hasPkcs1PubHeader ? PKCS1_PUB_FOOTER : SPKI_FOOTER;
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${header}
${wrapped}
${footer}`;
  } else {
    const base64 = pem.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) {
      throw new Error("Public key is not valid PEM or base64. Expected an RSA public key in PEM format or raw base64.");
    }
    const wrapped = base64.match(/.{1,64}/g).join("\n");
    pem = `${SPKI_HEADER}
${wrapped}
${SPKI_FOOTER}`;
  }
  try {
    createPublicKey(pem);
  } catch {
    throw new Error("Public key could not be parsed. Ensure it is a valid RSA public key in SPKI or PKCS#1 (PEM) format.");
  }
  return pem;
}
__name(normalizePublicKey, "normalizePublicKey");
function signRequest(method, path, timestamp, body, privateKey) {
  const bodyHash = createHash("sha256").update(body).digest("base64");
  const canonicalRequest = `${method}
${path}
${timestamp}
${bodyHash}`;
  const sign = createSign("sha256");
  sign.update(canonicalRequest);
  return sign.sign(privateKey, "base64");
}
__name(signRequest, "signRequest");
var DEFAULT_BASE_URL2 = "https://api.waffo.ai";
var HttpClient = class {
  static {
    __name(this, "HttpClient");
  }
  merchantId;
  privateKey;
  baseUrl;
  _fetch;
  constructor(config) {
    this.merchantId = config.merchantId;
    this.privateKey = normalizePrivateKey(config.privateKey);
    this.baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL2).replace(/\/+$/, "");
    this._fetch = config.fetch ?? globalThis.fetch.bind(globalThis);
  }
  /**
   * Send a signed POST and return the full envelope plus HTTP status.
   *
   * Behavior:
   * - Builds RSA-SHA256 signature (`X-Merchant-Id` / `X-Timestamp` / `X-Signature`)
   * - Attaches `X-Idempotency-Key` **only** when the caller supplied
   *   `options.idempotencyKey`. No key is derived here and none is sent otherwise,
   *   so a request without one is not covered by the gateway's 24h dedup cache
   * - Does NOT throw on `errors[]` or non-2xx status — caller inspects the result
   * - Throws {@link WaffoPancakeError} only on transport failures (non-JSON body)
   *
   * @param path - API path (e.g. `/v1/actions/store/create-store`, `/v1/graphql`)
   * @param body - Request body object
   * @param options - Optional settings
   * @returns Parsed envelope with HTTP status
   * @throws {WaffoPancakeError} When the response body is not valid JSON
   */
  async post(path, body, options) {
    const bodyStr = JSON.stringify(body);
    const timestamp = Math.floor(Date.now() / 1e3).toString();
    const signature = signRequest("POST", path, timestamp, bodyStr, this.privateKey);
    const headers = {
      "Content-Type": "application/json",
      "X-Merchant-Id": this.merchantId,
      "X-Timestamp": timestamp,
      "X-Signature": signature
    };
    if (options?.idempotencyKey) {
      headers["X-Idempotency-Key"] = options.idempotencyKey;
    }
    const response = await this._fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers,
      body: bodyStr
    });
    let envelope;
    try {
      envelope = await response.json();
    } catch {
      throw new WaffoPancakeError(response.status, [{ message: `Non-JSON response from ${path}`, layer: "sdk" }]);
    }
    return { status: response.status, ...envelope };
  }
};
function unwrapAction(r) {
  if (r.errors?.length) {
    throw new WaffoPancakeError(r.status, r.errors);
  }
  return { ...r.data, ...r.warnings ? { warnings: r.warnings } : {} };
}
__name(unwrapAction, "unwrapAction");
var SHORT_ID_REGEX = /^[A-Z]{2,5}_[0-9A-Za-z]{22}$/;
var CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;
var COUNTRY_CODE_REGEX = /^[A-Z]{2}$/;
var AMOUNT_STRING_REGEX = /^\d+(\.\d+)?$/;
var DISCOUNT_CODE_REGEX = /^[A-Za-z0-9-]{3,32}$/;
var CODE_PREFIX_REGEX = /^[A-Za-z0-9-]{1,12}$/;
var SHORT_ID_LABELS = {
  STO: "Store",
  PROD: "Product",
  ORD: "Order",
  PAY: "Payment",
  REF: "Refund",
  TKT: "Ticket",
  MER: "Merchant",
  CPN: "Coupon",
  PMC: "Promotion Code"
};
function fail(message) {
  throw new WaffoPancakeError(400, [{ message, layer: "sdk" }]);
}
__name(fail, "fail");
function validateRequired(field, value) {
  if (value === void 0 || value === null) {
    fail(`Missing required field: ${field}`);
  }
  if (typeof value === "string" && value.trim() === "") {
    fail(`${field} cannot be empty`);
  }
}
__name(validateRequired, "validateRequired");
function validateShortId(field, value, prefix) {
  validateRequired(field, value);
  const label = SHORT_ID_LABELS[prefix] ?? prefix;
  if (!SHORT_ID_REGEX.test(value)) {
    fail(`Invalid ${field}: expected ${label} Short ID format (${prefix}_xxx), got "${value}"`);
  }
  if (!value.startsWith(`${prefix}_`)) {
    fail(`Invalid ${field}: expected ${prefix}_ prefix (${label}), got "${value.split("_")[0]}_"`);
  }
}
__name(validateShortId, "validateShortId");
function validateCurrencyCode(field, value) {
  validateRequired(field, value);
  if (!CURRENCY_CODE_REGEX.test(value)) {
    fail(`Invalid ${field}: expected 3-letter ISO 4217 currency code (e.g., "USD"), got "${value}"`);
  }
}
__name(validateCurrencyCode, "validateCurrencyCode");
function validateAmountString(field, value) {
  validateRequired(field, value);
  if (!AMOUNT_STRING_REGEX.test(value)) {
    fail(`Invalid ${field}: expected numeric string in display format (e.g., "9.99", "1000"), got "${value}"`);
  }
}
__name(validateAmountString, "validateAmountString");
function validatePositiveAmountString(field, value) {
  validateAmountString(field, value);
  if (Number(value) <= 0) {
    fail(`Invalid ${field}: expected an amount greater than 0, got "${value}"`);
  }
}
__name(validatePositiveAmountString, "validatePositiveAmountString");
function validateEnum(field, value, allowed) {
  validateRequired(field, value);
  if (!allowed.includes(value)) {
    fail(`Invalid ${field}: expected one of [${allowed.join(", ")}], got "${value}"`);
  }
}
__name(validateEnum, "validateEnum");
function validateMaxLength(field, value, max) {
  if (value !== void 0 && value.length > max) {
    fail(`${field} must be at most ${max} characters, got ${value.length}`);
  }
}
__name(validateMaxLength, "validateMaxLength");
function validatePositiveInteger(field, value) {
  if (!Number.isInteger(value) || value <= 0) {
    fail(`Invalid ${field}: expected positive integer, got ${value}`);
  }
}
__name(validatePositiveInteger, "validatePositiveInteger");
function validateCountryCode(field, value) {
  validateRequired(field, value);
  if (!COUNTRY_CODE_REGEX.test(value)) {
    fail(`Invalid ${field}: expected 2-letter ISO 3166-1 country code (e.g., "US"), got "${value}"`);
  }
}
__name(validateCountryCode, "validateCountryCode");
function validatePrices(field, prices) {
  validateRequired(field, prices);
  const entries = Object.entries(prices);
  if (entries.length === 0) {
    fail(`${field} must contain at least one currency`);
  }
  for (const [currency, info] of entries) {
    validateCurrencyCode(`${field}.${currency} (key)`, currency);
    validateAmountString(`${field}.${currency}.amount`, info.amount);
    validateRequired(`${field}.${currency}.taxCategory`, info.taxCategory);
  }
}
__name(validatePrices, "validatePrices");
function validateBillingDetail(detail) {
  validateCountryCode("billingDetail.country", detail.country);
  if (typeof detail.isBusiness !== "boolean") {
    fail(`Invalid billingDetail.isBusiness: expected boolean, got ${typeof detail.isBusiness}`);
  }
}
__name(validateBillingDetail, "validateBillingDetail");
function validateSessionDiscount(params) {
  if (params.promotionCode !== void 0) {
    if (typeof params.promotionCode !== "string") {
      fail(`Invalid promotionCode: expected a string, got ${typeof params.promotionCode}`);
    }
    if (params.promotionCode.trim() === "") {
      fail("promotionCode cannot be empty");
    }
  }
  if (params.couponId !== void 0) {
    validateShortId("couponId", params.couponId, "CPN");
    if (params.promotionCode !== void 0) {
      fail(
        "couponId and promotionCode are mutually exclusive: pass couponId to apply a coupon, or promotionCode to prefill a promotion code"
      );
    }
    if (params.allowPromotionCodes !== void 0) {
      fail(
        "couponId and allowPromotionCodes are mutually exclusive: pass couponId to apply a coupon, or allowPromotionCodes to let the customer enter a code"
      );
    }
  }
}
__name(validateSessionDiscount, "validateSessionDiscount");
function validateCheckoutCommon(params) {
  validateShortId("productId", params.productId, "PROD");
  validateCurrencyCode("currency", params.currency);
  if (params.priceSnapshot) {
    validateAmountString("priceSnapshot.amount", params.priceSnapshot.amount);
    validateRequired("priceSnapshot.taxCategory", params.priceSnapshot.taxCategory);
  }
  if (params.billingDetail) {
    validateBillingDetail(params.billingDetail);
  }
  if (params.expiresInSeconds !== void 0) {
    validatePositiveInteger("expiresInSeconds", params.expiresInSeconds);
  }
  validateMaxLength("orderMerchantExternalId", params.orderMerchantExternalId, 128);
  validateSessionDiscount(params);
}
__name(validateCheckoutCommon, "validateCheckoutCommon");
function validatePlanChangeCommon(params) {
  validateCheckoutCommon(params);
  validateShortId("originOrderId", params.originOrderId, "ORD");
  if (params.changeAmount !== void 0) {
    validateAmountString("changeAmount", params.changeAmount);
  }
  if (params.changeCreditAmount !== void 0) {
    validateAmountString("changeCreditAmount", params.changeCreditAmount);
  }
}
__name(validatePlanChangeCommon, "validatePlanChangeCommon");
function validateDiscountCode(field, value) {
  validateRequired(field, value);
  if (!DISCOUNT_CODE_REGEX.test(typeof value === "string" ? value.trim() : value)) {
    fail(`Invalid ${field}: expected 3-32 letters, digits or '-', got "${value}"`);
  }
}
__name(validateDiscountCode, "validateDiscountCode");
function validateCodePrefix(field, value) {
  if (!CODE_PREFIX_REGEX.test(value)) {
    fail(`Invalid ${field}: expected 1-12 letters, digits or '-', got "${value}"`);
  }
}
__name(validateCodePrefix, "validateCodePrefix");
var AuthResource = class {
  static {
    __name(this, "AuthResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Issue a session token for a customer.
   *
   * @param params - Token issuance parameters
   * @returns Issued session token with expiration
   *
   * @example
   * // By store ID
   * const { token, expiresAt } = await client.auth.issueSessionToken({
   *   storeId: "STO_xxx",
   *   buyerIdentity: "customer@example.com",
   * });
   *
   * @example
   * // By product ID (store derived automatically)
   * const { token, expiresAt } = await client.auth.issueSessionToken({
   *   productId: "PROD_xxx",
   *   buyerIdentity: "customer@example.com",
   * });
   */
  async issueSessionToken(params, options) {
    if (!params.storeId && !params.productId) {
      throw new WaffoPancakeError(400, [{ message: "Missing required field: provide storeId or productId", layer: "sdk" }]);
    }
    if (params.storeId) {
      validateShortId("storeId", params.storeId, "STO");
    }
    if (params.productId) {
      validateShortId("productId", params.productId, "PROD");
    }
    validateRequired("buyerIdentity", params.buyerIdentity);
    return unwrapAction(await this.http.post("/v1/actions/auth/issue-session-token", params, options));
  }
  /**
   * Create a customer portal link that signs the customer straight into your
   * store's Pancake customer portal — no email verification step.
   *
   * Behavior:
   * - Calls `issue-session-token` with `purpose: "portal"`; the platform issues a
   *   portal-scoped session token for (`storeId`, `buyerIdentity`) and returns the
   *   portal page URL
   * - Appends the token to that URL as a fragment (`#token=...`), the same way
   *   `checkout.authenticated.create()` builds `checkoutUrl`. Fragments are not
   *   sent in HTTP requests or `Referer` headers
   * - The portal environment is the environment of the API Key this client signs
   *   with (test key → test portal, prod key → prod portal); there is no
   *   environment parameter
   *
   * Side effects:
   * - One signed API request; issues a new session on every call
   *
   * Boundary conditions:
   * - `storeId` must be a Store Short ID (`STO_xxx`); `buyerIdentity` must be non-empty.
   *   Both are checked before any request is sent (`WaffoPancakeError`, 400, `layer: "sdk"`)
   * - Throws `WaffoPancakeError` (`layer: "sdk"`) when the platform response has no
   *   `portalUrl` (e.g. an API that predates portal links) or no `token`
   *
   * Security: `buyerIdentity` and `storeId` must come from your backend's own
   * authenticated session for the signed-in customer, never from request
   * parameters the browser controls. Call this server-side, redirect right away,
   * and do not log or cache the returned URL — it carries a bearer token.
   *
   * @param params - Store and customer identity from your authenticated session
   * @param options - Per-request options (e.g. `idempotencyKey`)
   * @returns Portal URL with `#token=...` appended, and the token expiry
   * @throws {WaffoPancakeError} On invalid input, API errors, or a response without `portalUrl` or `token`
   *
   * @example
   * // In your authenticated route handler
   * const user = await requireSignedInUser(request); // your own session check
   * const { portalUrl } = await client.auth.createCustomerPortalLink({
   *   storeId: "STO_xxx",
   *   buyerIdentity: user.id,
   * });
   * return new Response(null, {
   *   status: 302,
   *   headers: { Location: portalUrl, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
   * });
   * // portalUrl => "https://pancake.waffo.ai/consumer/portal/store/STO_xxx#token=eyJ..."
   */
  async createCustomerPortalLink(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("buyerIdentity", params.buyerIdentity);
    const result = await this.http.post(
      "/v1/actions/auth/issue-session-token",
      { storeId: params.storeId, buyerIdentity: params.buyerIdentity, purpose: "portal" },
      options
    );
    const data = unwrapAction(result);
    if (typeof data.portalUrl !== "string" || data.portalUrl === "") {
      throw new WaffoPancakeError(result.status, [
        { message: 'Missing portalUrl in issue-session-token response for purpose "portal"', layer: "sdk" }
      ]);
    }
    if (typeof data.token !== "string" || data.token === "") {
      throw new WaffoPancakeError(result.status, [
        { message: 'Missing token in issue-session-token response for purpose "portal"', layer: "sdk" }
      ]);
    }
    return {
      portalUrl: `${data.portalUrl}#token=${data.token}`,
      expiresAt: data.expiresAt,
      ...data.warnings ? { warnings: data.warnings } : {}
    };
  }
};
var CheckoutAnonymousResource = class {
  static {
    __name(this, "CheckoutAnonymousResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create an anonymous checkout session.
   *
   * @param params - Checkout parameters (no customer identity required)
   * @returns Session ID, checkout URL, and expiration
   *
   * @example
   * // Minimal — customer fills everything on the page
   * const result = await client.checkout.anonymous.create({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   * });
   *
   * @example
   * // Pre-fill email + billing + attach business-side order reference
   * const result = await client.checkout.anonymous.create({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   buyerEmail: "customer@example.com",
   *   billingDetail: { country: "US", isBusiness: false, postcode: "10001" },
   *   orderMerchantExternalId: "ORDER-2026-00891",
   * });
   */
  async create(params, options) {
    validateCheckoutCommon(params);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
};
var CheckoutAuthenticatedResource = class {
  static {
    __name(this, "CheckoutAuthenticatedResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create an authenticated checkout session.
   *
   * Behavior:
   * - Issues a session token via `issue-session-token` (receives `buyerIdentity` + `productId` only)
   * - Creates a checkout session via `create-session` (receives every other field unchanged)
   * - Appends the token to the checkout URL as a URL fragment (`#token=...`)
   * - An `idempotencyKey` you pass applies to the `create-session` call only. One key
   *   cannot address two endpoints, and re-issuing a token is harmless, so the token
   *   call is always sent without one
   *
   * `buyerIdentity` and `buyerEmail` are independent inputs: identity is for the JWT,
   * email is for pre-filling the checkout page. The SDK forwards each to its own endpoint.
   *
   * @param params - Checkout parameters including customer identity
   * @returns Session details with token-appended checkout URL
   *
   * @example
   * const result = await client.checkout.authenticated.create({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   buyerIdentity: "user-123",
   *   buyerEmail: "customer@example.com",
   *   orderMerchantExternalId: "ORDER-2026-00891",
   * });
   * // Redirect to result.checkoutUrl (includes #token=...)
   */
  async create(params, options) {
    validateCheckoutCommon(params);
    validateRequired("buyerIdentity", params.buyerIdentity);
    const { buyerIdentity, ...sessionParams } = params;
    const [tokenResult, sessionResult] = await Promise.all([
      this.http.post("/v1/actions/auth/issue-session-token", {
        productId: params.productId,
        buyerIdentity
      }),
      this.http.post("/v1/actions/checkout/create-session", sessionParams, options)
    ]);
    const token = unwrapAction(tokenResult);
    const session = unwrapAction(sessionResult);
    const warnings = [...token.warnings ?? [], ...session.warnings ?? []];
    return {
      sessionId: session.sessionId,
      checkoutUrl: `${session.checkoutUrl}#token=${token.token}`,
      expiresAt: session.expiresAt,
      token: token.token,
      tokenExpiresAt: token.expiresAt,
      ...session.checkoutVersion ? { checkoutVersion: session.checkoutVersion } : {},
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
  /**
   * Create an authenticated plan-change link for an existing subscription.
   *
   * Behavior:
   * - Same two-call split as `create()`: `buyerIdentity` goes to
   *   `issue-session-token`, everything else to `create-session`
   * - `originOrderId` puts the session into plan change mode, so the returned URL
   *   is the change confirmation page (`…/store/{slug}/change/{sessionId}`) with
   *   the token appended as a URL fragment (`#token=...`)
   * - The request is signed with the merchant API Key, so `changeAmount`,
   *   `changeCreditAmount` and `withTrial` are honored here; a customer credential
   *   calling the endpoint directly would have them silently dropped
   * - `changeAmount` and `changeCreditAmount` are mutually exclusive — the platform
   *   rejects both-at-once with a 400
   * - An `idempotencyKey` you pass applies to the `create-session` call only, for the
   *   same reason as in `create()`
   *
   * @param params - Plan change parameters including customer identity
   * @returns Session details with token-appended confirmation URL
   *
   * @example
   * const result = await client.checkout.authenticated.createPlanChange({
   *   originOrderId: "ORD_xxx",
   *   productId: "PROD_target_plan",
   *   currency: "USD",
   *   buyerIdentity: "user-123",
   *   changeTiming: ChangeTiming.NextPeriod,
   * });
   * // Redirect to result.checkoutUrl (includes #token=...)
   */
  async createPlanChange(params, options) {
    validatePlanChangeCommon(params);
    validateRequired("buyerIdentity", params.buyerIdentity);
    const { buyerIdentity, ...sessionParams } = params;
    const [tokenResult, sessionResult] = await Promise.all([
      this.http.post("/v1/actions/auth/issue-session-token", {
        productId: params.productId,
        buyerIdentity
      }),
      this.http.post("/v1/actions/checkout/create-session", sessionParams, options)
    ]);
    const token = unwrapAction(tokenResult);
    const session = unwrapAction(sessionResult);
    const warnings = [...token.warnings ?? [], ...session.warnings ?? []];
    return {
      sessionId: session.sessionId,
      checkoutUrl: `${session.checkoutUrl}#token=${token.token}`,
      expiresAt: session.expiresAt,
      token: token.token,
      tokenExpiresAt: token.expiresAt,
      ...session.checkoutVersion ? { checkoutVersion: session.checkoutVersion } : {},
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
};
var CheckoutResource = class {
  static {
    __name(this, "CheckoutResource");
  }
  constructor(http) {
    this.http = http;
    this.anonymous = new CheckoutAnonymousResource(http);
    this.authenticated = new CheckoutAuthenticatedResource(http);
  }
  /** Anonymous checkout — no customer identity, empty form. */
  anonymous;
  /** Authenticated checkout — merchant provides customer identity. */
  authenticated;
  /**
   * Create a checkout session (low-level). Returns a URL to redirect the customer to.
   *
   * For most use cases, prefer `checkout.anonymous.create()` or
   * `checkout.authenticated.create()` which handle the full flow automatically.
   *
   * Validates the same fields as those two methods, including that `couponId` is a
   * `CPN_` Short ID and is not combined with `promotionCode` or `allowPromotionCodes`,
   * and that `promotionCode` is a non-empty string.
   *
   * @param params - Checkout session parameters
   * @returns Session ID, checkout URL, and expiration
   *
   * @example
   * const session = await client.checkout.createSession({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   buyerEmail: "customer@example.com",
   * });
   * // Redirect to session.checkoutUrl
   *
   * @example
   * // Apply a coupon the customer cannot change
   * await client.checkout.createSession({ productId: "PROD_xxx", currency: "USD", couponId: "CPN_xxx" });
   *
   * // Or let the customer enter a code on the checkout page
   * await client.checkout.createSession({ productId: "PROD_xxx", currency: "USD", allowPromotionCodes: true });
   *
   * // Prefill a promotion code; allowPromotionCodes: true lets the customer change or remove it,
   * // leave it out to lock the code
   * await client.checkout.createSession({
   *   productId: "PROD_xxx",
   *   currency: "USD",
   *   promotionCode: "SPRING-20",
   *   allowPromotionCodes: true,
   * });
   */
  async createSession(params, options) {
    validateCheckoutCommon(params);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
  /**
   * Create a plan-change session for an existing subscription. Returns a URL to
   * send the customer to, where they confirm the change.
   *
   * Behavior:
   * - Hits the same `create-session` endpoint as `createSession()`; `originOrderId`
   *   is what puts the request into plan change mode
   * - Pass `{ idempotencyKey }` to have a retry return the first session instead of
   *   issuing a second one; without a key nothing is deduplicated
   * - The returned `checkoutUrl` points at the change confirmation page
   *   (`…/store/{slug}/change/{sessionId}`), not the new-purchase cashier
   * - `changeAmount`, `changeCreditAmount` and `withTrial` are merchant-credential
   *   only; the platform silently drops them for any other credential
   * - `changeAmount` and `changeCreditAmount` are mutually exclusive, and the
   *   platform rejects both-at-once with a 400 — the SDK forwards what you pass
   * - Discounts: `couponId` (locked), `promotionCode` (prefilled; changeable only with
   *   `allowPromotionCodes: true`) or `allowPromotionCodes` alone (code entry field).
   *   A coupon or code replaces the subscription's current discount; without one the
   *   current discount carries over with the periods already used, unless it has no
   *   periods left, its coupon's `redeemBy` is within 60 seconds, or the coupon is
   *   deactivated. `couponId` with `promotionCode` or `allowPromotionCodes` throws
   *   `WaffoPancakeError` (400, `layer: "sdk"`) before sending
   * - Issued with your API Key, so the platform checks only that the subscription is
   *   yours: any target plan is allowed, in the group or not. For the customer-driven
   *   half (same group + `selfServicePlanChange` on), see
   *   `client.customer(token).createPlanChangeSession()`
   *
   * @param params - Plan change parameters; `originOrderId` identifies the subscription
   * @returns Session ID, confirmation page URL, and expiration
   *
   * @example
   * const session = await client.checkout.createPlanChangeSession({
   *   originOrderId: "ORD_xxx",
   *   productId: "PROD_target_plan",
   *   currency: "USD",
   *   changeTiming: ChangeTiming.Immediate,
   *   changeCreditAmount: "8.00", // or changeAmount — never both
   * });
   * // Send the customer to session.checkoutUrl
   */
  async createPlanChangeSession(params, options) {
    validatePlanChangeCommon(params);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
  /**
   * Close (expire) a one-page checkout session the customer has not paid.
   *
   * Only one-page checkout sessions (`checkoutVersion` `v2`) can be closed; pass the
   * `sessionId` returned when the session was created as `checkoutSessionId`.
   *
   * A successful result only confirms that the session is now `expired`; it does not
   * guarantee that the pending order has been voided or the discount reservation
   * released. The session may not have created an order yet; when it has, a one-time
   * order moves to `canceled` and a subscription order to `closed` — rely on the
   * order's own status. The `checkout.expired` webhook is delivered asynchronously: it
   * may arrive after this call returns and is retried on failure. A customer who
   * already had the payment form open may still be charged; that payment is refunded
   * automatically.
   *
   * Behavior:
   * - A session that has already expired returns the same result and does not send
   *   `checkout.expired` again
   * - The platform rejects with `WaffoPancakeError`; `errors[0].message` is the code to
   *   branch on and `errors[0].aiHint` explains it:
   *   - 404 `SESSION_NOT_FOUND` — not in your stores in this environment, or a legacy session
   *   - 409 `SESSION_COMPLETED` — the customer already paid
   *   - 409 `SESSION_FALLEN_BACK` — the customer moved to the legacy checkout
   *   - 409 `SYNC_IN_PROGRESS` — retry with backoff
   *   - 409 `VERSION_CONFLICT` — retry
   *   - 409 `PAYMENT_IN_FLIGHT` — a submitted payment has not finished; wait for
   *     `checkout.completed` or retry later
   *   - 502 `PSP_INQUIRY_FAILED` — nothing was changed; retry, and do not treat the session as expired
   *
   * @param params - Session to close
   * @returns Session ID and status (`"expired"`)
   *
   * @example
   * const { status } = await client.checkout.expireSession({
   *   checkoutSessionId: "cs_3f2b9c1e-7a4d-4e8b-9c21-5d6f0a1b2c3d",
   * });
   * // status: "expired"
   */
  async expireSession(params, options) {
    validateRequired("checkoutSessionId", params.checkoutSessionId);
    return unwrapAction(await this.http.post("/v1/actions/checkout/session/expire", params, options));
  }
};
var ContentSafetyResource = class {
  static {
    __name(this, "ContentSafetyResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Scan a user's text prompt for content-safety compliance before AIGC
   * generation. Call this before invoking your image/video model and continue
   * only when `action` is `allow`.
   *
   * Stateless — the check never stores prompt text. If the safety service is
   * briefly unavailable, the verdict fails closed to `review` so an
   * unmoderated prompt is never let through.
   *
   * @param params - Scan parameters (prompt required; locale / semantic optional)
   * @returns Redacted scan verdict
   *
   * @example
   * const verdict = await client.contentSafety.scanPrompt({ prompt: "a cat riding a bike" });
   * if (verdict.action !== "allow") {
   *   // do not generate
   * }
   */
  async scanPrompt(params, options) {
    validateRequired("prompt", params.prompt);
    return unwrapAction(await this.http.post("/v1/actions/verification/scan-prompt", params, options));
  }
};
var CouponDiscountType = /* @__PURE__ */ ((CouponDiscountType2) => {
  CouponDiscountType2["Percentage"] = "percentage";
  CouponDiscountType2["FixedAmount"] = "fixed_amount";
  return CouponDiscountType2;
})(CouponDiscountType || {});
var CouponDuration = /* @__PURE__ */ ((CouponDuration2) => {
  CouponDuration2["Once"] = "once";
  CouponDuration2["Repeating"] = "repeating";
  CouponDuration2["Forever"] = "forever";
  return CouponDuration2;
})(CouponDuration || {});
var CouponsResource = class {
  static {
    __name(this, "CouponsResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a coupon with its own code, optionally with up to 20 promotion codes in the same request.
   *
   * Buyers enter the coupon's `code` (random when omitted) or one of its promotion codes; `couponId` applies the
   * coupon without a code. A coupon only limits redemptions by `redeemBy` and `maxRedemptions`; put buyer
   * restrictions (emails, per-buyer limit, minimum amount) on promotion codes. The
   * returned `status` is always `active` and `coupon.promotionCodes` lists the codes created with it. When the
   * payment provider rejects the coupon or does not confirm it, the request fails with 502 and every code is
   * released, so it can be created again with the same codes. A code already used by an active code of the store
   * fails with 409 and the message names it. If the request itself fails on your side (timeout, network), retry with the same
   * idempotency key: a creation that succeeded is returned instead of a 409 for the codes it already took.
   *
   * @param params - Coupon creation parameters
   * @returns Created coupon with its promotion codes
   *
   * @example
   * const { coupon } = await client.coupons.create(
   *   {
   *     storeId: "STO_xxx",
   *     name: "Black Friday 20% off",
   *     discount: { type: CouponDiscountType.Percentage, percentOff: 20 },
   *     duration: CouponDuration.Repeating,
   *     durationInPeriods: 3,
   *     code: "BF2026",
   *     maxRedemptions: 1000,
   *     promotionCodes: [{ code: "BF-VIP" }, { restrictions: { maxRedemptions: 100, perCustomerLimit: 1 } }],
   *   },
   *   { idempotencyKey: "coupon-bf2026" },
   * );
   * // coupon.code => "BF2026"
   * // coupon.promotionCodes.map((p) => p.code) => ["BF-VIP", "X7K2M9PQ4R"]
   *
   * @example
   * // No code given: a random one is generated; the coupon can also be applied with `couponId`
   * const { coupon } = await client.coupons.create({
   *   storeId: "STO_xxx",
   *   name: "Partner discount",
   *   discount: { type: CouponDiscountType.FixedAmount, amountOff: { USD: "5.00" } },
   * });
   * // coupon.code => "K7Q2M9X4PA", coupon.promotionCodes => []
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    validateMaxLength("name", params.name.trim(), 64);
    const seen = /* @__PURE__ */ new Set();
    if (params.code !== void 0) {
      validateDiscountCode("code", params.code);
      seen.add(params.code.trim().toUpperCase());
    }
    if (params.promotionCodes !== void 0) {
      if (!Array.isArray(params.promotionCodes) || params.promotionCodes.length > 20) {
        throw new WaffoPancakeError(400, [{ message: "Invalid promotionCodes: expected an array of at most 20 entries", layer: "sdk" }]);
      }
      params.promotionCodes.forEach((promotionCode, index) => {
        if (promotionCode?.code === void 0) return;
        validateDiscountCode(`promotionCodes[${index}].code`, promotionCode.code);
        const normalized = promotionCode.code.trim().toUpperCase();
        if (seen.has(normalized)) {
          throw new WaffoPancakeError(400, [{ message: `Duplicate promotionCodes code: "${normalized}"`, layer: "sdk" }]);
        }
        seen.add(normalized);
      });
    }
    validateRequired("discount", params.discount);
    validateEnum("discount.type", params.discount.type, Object.values(CouponDiscountType));
    if (params.discount.type === "percentage") {
      validateRequired("discount.percentOff", params.discount.percentOff);
      const percentOff = params.discount.percentOff;
      if (!(percentOff > 0 && percentOff <= 100)) {
        throw new WaffoPancakeError(400, [
          { message: `Invalid discount.percentOff: expected a value above 0 and up to 100, got ${percentOff}`, layer: "sdk" }
        ]);
      }
    } else {
      const entries = Object.entries(params.discount.amountOff ?? {});
      if (entries.length === 0) validateRequired("discount.amountOff", void 0);
      for (const [currency, amount] of entries) {
        validateCurrencyCode(`discount.amountOff.${currency} (key)`, currency);
        validatePositiveAmountString(`discount.amountOff.${currency}`, amount);
      }
    }
    if (params.duration !== void 0) validateEnum("duration", params.duration, Object.values(CouponDuration));
    if (params.duration === "repeating") {
      validateRequired("durationInPeriods", params.durationInPeriods);
      validatePositiveInteger("durationInPeriods", params.durationInPeriods);
    } else if (params.durationInPeriods !== void 0 && params.durationInPeriods !== null) {
      throw new WaffoPancakeError(400, [{ message: "durationInPeriods is only allowed when duration is repeating", layer: "sdk" }]);
    }
    for (const productId of params.productIds ?? []) validateShortId("productIds[]", productId, "PROD");
    return unwrapAction(await this.http.post("/v1/actions/coupon/create-coupon", params, options));
  }
  /**
   * Rename a coupon. The name is the only field that can change; create a new coupon to change the discount.
   *
   * @param params - Coupon ID and new name
   * @returns Updated coupon
   *
   * @example
   * const { coupon } = await client.coupons.update({ id: "CPN_xxx", name: "Black Friday (extended)" });
   */
  async update(params, options) {
    validateShortId("id", params.id, "CPN");
    validateRequired("name", params.name);
    validateMaxLength("name", params.name.trim(), 64);
    return unwrapAction(await this.http.post("/v1/actions/coupon/update-coupon", params, options));
  }
  /**
   * Deactivate a coupon permanently. All its promotion codes are deactivated and their codes released.
   * Discounts already attached to subscriptions continue until the subscription's next plan change.
   * Calling it again returns the coupon unchanged.
   *
   * @param params - Coupon ID
   * @returns Deactivated coupon
   *
   * @example
   * const { coupon } = await client.coupons.deactivate({ id: "CPN_xxx" });
   * // coupon.status === CouponStatus.Inactive
   */
  async deactivate(params, options) {
    validateShortId("id", params.id, "CPN");
    return unwrapAction(await this.http.post("/v1/actions/coupon/deactivate-coupon", params, options));
  }
};
var CustomerSession = class {
  static {
    __name(this, "CustomerSession");
  }
  constructor(http) {
    this.http = http;
    this.graphql = new CustomerGraphQL(http);
  }
  /** GraphQL query access scoped to the customer's data. */
  graphql;
  /**
   * Cancel a subscription order.
   *
   * @param params - Order to cancel
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await customer.cancelSubscription({ orderId: "ORD_xxx" });
   * // status: "canceled" (was pending)
   * //      or "canceling" (was active — stops at the end of the current period)
   * //      or "canceling" (was past_due — stops immediately)
   */
  async cancelSubscription(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(await this.http.post("/v1/actions/subscription-order/cancel-order", params, options));
  }
  /**
   * Cancel a one-time order (only while payment is still pending).
   *
   * @param params - Order to cancel
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await customer.cancelOnetimeOrder({ orderId: "ORD_xxx" });
   */
  async cancelOnetimeOrder(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(await this.http.post("/v1/actions/onetime-order/cancel-order", params, options));
  }
  /**
   * Reactivate a subscription that is in `canceling` status.
   *
   * A subscription that had an unpaid charge at the moment cancellation was
   * requested is refused with 400 (`Subscription with an unpaid balance cannot
   * be reactivated`), which is worded differently from the 400 returned when
   * the order is not in `canceling` status. Cancelling a `past_due`
   * subscription always falls into the former category.
   *
   * @param params - Order to reactivate
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await customer.reactivateSubscription({ orderId: "ORD_xxx" });
   * // status: "active"
   */
  async reactivateSubscription(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-order/reactivate-order", params, options)
    );
  }
  /**
   * Submit a refund request for a payment.
   *
   * @param params - Refund ticket details
   * @returns Created refund ticket
   *
   * @example
   * const { ticket } = await customer.createRefundTicket({
   *   paymentId: "PAY_xxx",
   *   reason: "Product not as described",
   *   requestedAmount: { amount: "29.00", currency: "USD" },
   *   refundTicketMerchantExternalId: "REF-2026-00891",
   * });
   */
  async createRefundTicket(params, options) {
    validateShortId("paymentId", params.paymentId, "PAY");
    validateRequired("reason", params.reason);
    validateAmountString("requestedAmount.amount", params.requestedAmount.amount);
    validateCurrencyCode("requestedAmount.currency", params.requestedAmount.currency);
    validateMaxLength("refundTicketMerchantExternalId", params.refundTicketMerchantExternalId, 128);
    return unwrapAction(await this.http.post("/v1/actions/refund-ticket/create-ticket", params, options));
  }
  /**
   * Resubmit a previously rejected refund ticket with updated details.
   *
   * @param params - Updated ticket details
   * @returns Updated refund ticket
   *
   * @example
   * const { ticket } = await customer.resubmitRefundTicket({
   *   ticketId: "TKT_xxx",
   *   paymentId: "PAY_xxx",
   *   reason: "Updated reason with more detail",
   *   requestedAmount: { amount: "29.00", currency: "USD" },
   * });
   */
  async resubmitRefundTicket(params, options) {
    validateShortId("ticketId", params.ticketId, "TKT");
    validateShortId("paymentId", params.paymentId, "PAY");
    validateRequired("reason", params.reason);
    validateAmountString("requestedAmount.amount", params.requestedAmount.amount);
    validateCurrencyCode("requestedAmount.currency", params.requestedAmount.currency);
    return unwrapAction(await this.http.post("/v1/actions/refund-ticket/resubmit-ticket", params, options));
  }
  /**
   * Create a plan-change session for one of the customer's own subscriptions —
   * the self-service half of a plan change. Returns a URL to send them to, where
   * they confirm the change.
   *
   * The platform applies three checks to a customer-issued link that it does not
   * apply to a merchant-issued one, each with its own 403:
   * - **Ownership** — the subscription must belong to this session's customer
   *   (its `buyerIdentity` and store must match the token), else
   *   `Subscription order does not belong to this credential`
   * - **Same group** — the target plan must sit in the same product group as the
   *   current plan, else `Target plan is not in the same product group as the current plan`
   * - **Switch on** — that group's `selfServicePlanChange` rule must be on, else
   *   `Self-service plan change is not enabled for this product group`.
   *   Open it with `client.subscriptionProductGroups.update()`
   *
   * A merchant issuing the link with the API Key
   * (`client.checkout.createPlanChangeSession()`) is subject to none of the three
   * and may switch a subscription to any plan, group or not.
   *
   * The API-Key-only fields are absent from the params by construction — the
   * platform would drop them here without saying so. As everywhere else, this call
   * is deduplicated only if you pass an `idempotencyKey`; without one a retry after
   * a timeout issues a second session.
   *
   * @param params - Plan change parameters; `originOrderId` identifies the subscription
   * @returns Session ID, confirmation page URL, and expiration
   *
   * @example
   * const session = await customer.createPlanChangeSession({
   *   originOrderId: "ORD_xxx",
   *   productId: "PROD_target_plan",
   *   currency: "USD",
   * });
   * // Send the customer to session.checkoutUrl
   */
  async createPlanChangeSession(params, options) {
    validateShortId("originOrderId", params.originOrderId, "ORD");
    validateShortId("productId", params.productId, "PROD");
    validateCurrencyCode("currency", params.currency);
    return unwrapAction(await this.http.post("/v1/actions/checkout/create-session", params, options));
  }
};
var CustomerGraphQL = class {
  static {
    __name(this, "CustomerGraphQL");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Execute a GraphQL query scoped to the customer's data.
   *
   * @param params - GraphQL query and variables
   * @returns GraphQL response
   *
   * @example
   * const result = await customer.graphql.query({
   *   query: `query { orders { id status } }`,
   * });
   */
  async query(params) {
    validateRequired("query", params.query);
    const result = await this.http.post("/v1/graphql", params);
    return { data: result.data, errors: result.errors, warnings: result.warnings };
  }
};
var GraphQLResource = class {
  static {
    __name(this, "GraphQLResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Execute a GraphQL query (Query only, no Mutations).
   *
   * @param params - GraphQL query and optional variables
   * @returns GraphQL response with data and optional errors
   *
   * @example
   * const result = await client.graphql.query<{ stores: Array<{ id: string; name: string }> }>({
   *   query: `query { stores { id name status } }`,
   * });
   * console.log(result.data?.stores);
   *
   * @example
   * const result = await client.graphql.query({
   *   query: `query ($id: String!) { onetimeProduct(id: $id) { id name prices { currency priceInfo { amount } } } }`,
   *   variables: { id: "PROD_xxx" },
   * });
   */
  async query(params) {
    validateRequired("query", params.query);
    const result = await this.http.post("/v1/graphql", params);
    return { data: result.data, errors: result.errors, warnings: result.warnings };
  }
};
var OnetimeProductsResource = class {
  static {
    __name(this, "OnetimeProductsResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a one-time product with multi-currency pricing.
   *
   * @param params - Product creation parameters
   * @returns Created product detail
   *
   * @example
   * const { product } = await client.onetimeProducts.create({
   *   storeId: "STO_xxx",
   *   name: "E-Book",
   *   prices: { USD: { amount: "29.00", taxCategory: "digital_goods" } },
   * });
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/create-product", params, options)
    );
  }
  /**
   * Update a one-time product. Creates a new version; skips if unchanged.
   *
   * @param params - Product update parameters (only `id` is required)
   * @returns Updated product detail
   *
   * @example
   * // Update only the name
   * const { product } = await client.onetimeProducts.update({
   *   id: "PROD_xxx",
   *   name: "E-Book v2",
   * });
   *
   * @example
   * // Update prices while preserving other fields
   * const { product } = await client.onetimeProducts.update({
   *   id: "PROD_xxx",
   *   prices: { USD: { amount: "39.00", taxCategory: "digital_goods" } },
   * });
   */
  async update(params, options) {
    validateShortId("id", params.id, "PROD");
    if (params.name !== void 0) validateRequired("name", params.name);
    if (params.prices) validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/update-product", params, options)
    );
  }
  /**
   * Publish a one-time product's test version to production.
   *
   * @param params - Product to publish
   * @returns Published product detail
   *
   * @example
   * const { product } = await client.onetimeProducts.publish({ id: "PROD_xxx" });
   */
  async publish(params, options) {
    validateShortId("id", params.id, "PROD");
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/publish-product", params, options)
    );
  }
  /**
   * Update a one-time product's status (active/inactive).
   *
   * @param params - Status update parameters
   * @returns Updated product detail
   *
   * @example
   * const { product } = await client.onetimeProducts.updateStatus({
   *   id: "PROD_xxx",
   *   status: ProductVersionStatus.Inactive,
   * });
   */
  async updateStatus(params, options) {
    validateShortId("id", params.id, "PROD");
    validateEnum("status", params.status, ["active", "inactive"]);
    return unwrapAction(
      await this.http.post("/v1/actions/onetime-product/update-status", params, options)
    );
  }
};
var OrdersResource = class {
  static {
    __name(this, "OrdersResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Cancel a subscription order.
   *
   * - pending -> canceled (immediate, no PSP call)
   * - active/trialing -> canceling (PSP cancel scheduled for the end of the
   *   current billing period; the subscription stays usable until then)
   * - past_due -> canceling (PSP cancel dispatched immediately; the billing
   *   period has already lapsed, so nothing is left to use)
   *
   * In both canceling cases the terminal `canceled` status is written when the
   * PSP cancellation webhook arrives, not by this call.
   *
   * @param params - Order to cancel
   * @returns Order ID and resulting status
   *
   * @example
   * const { orderId, status } = await client.orders.cancelSubscription({
   *   orderId: "ORD_xxx",
   * });
   * // status: "canceled" or "canceling"
   */
  async cancelSubscription(params, options) {
    validateShortId("orderId", params.orderId, "ORD");
    return unwrapAction(await this.http.post("/v1/actions/subscription-order/cancel-order", params, options));
  }
};
var PromotionCodesResource = class {
  static {
    __name(this, "PromotionCodesResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a promotion code for a coupon. A random code is generated when `code` is omitted.
   *
   * @param params - Coupon ID, optional code and restrictions
   * @returns Created promotion code
   *
   * @example
   * const { promotionCode } = await client.promotionCodes.create({
   *   couponId: "CPN_xxx",
   *   code: "KOL-ALICE",
   *   restrictions: { maxRedemptions: 100, minimumAmount: { USD: "50.00" } },
   * });
   */
  async create(params, options) {
    validateShortId("couponId", params.couponId, "CPN");
    if (params.code !== void 0) validateDiscountCode("code", params.code);
    return unwrapAction(
      await this.http.post("/v1/actions/promotion-code/create-promotion-code", params, options)
    );
  }
  /**
   * Generate 1–500 random promotion codes for a coupon in one call.
   *
   * Always retry with the same idempotency key: codes are random, so a retry without it generates another batch.
   *
   * @param params - Coupon ID, count, optional prefix / length / restrictions
   * @returns Batch ID and the generated promotion codes
   *
   * @example
   * const { batchId, promotionCodes } = await client.promotionCodes.generate(
   *   { couponId: "CPN_xxx", count: 100, prefix: "KOL-", restrictions: { maxRedemptions: 1 } },
   *   { idempotencyKey: "kol-batch-2026-11" },
   * );
   */
  async generate(params, options) {
    validateShortId("couponId", params.couponId, "CPN");
    validateRequired("count", params.count);
    if (!Number.isInteger(params.count) || params.count < 1 || params.count > 500) {
      throw new WaffoPancakeError(400, [
        { message: `Invalid count: expected integer between 1 and 500, got ${params.count}`, layer: "sdk" }
      ]);
    }
    if (params.prefix !== void 0) validateCodePrefix("prefix", params.prefix);
    if (params.length !== void 0 && (!Number.isInteger(params.length) || params.length < 8 || params.length > 16)) {
      throw new WaffoPancakeError(400, [
        { message: `Invalid length: expected integer between 8 and 16, got ${params.length}`, layer: "sdk" }
      ]);
    }
    return unwrapAction(
      await this.http.post(
        "/v1/actions/promotion-code/generate-promotion-codes",
        params,
        options
      )
    );
  }
  /**
   * Deactivate a promotion code permanently. Its code is released and can be used by a new promotion code.
   * The coupon itself stays active; deactivate the coupon to stop all of its codes.
   *
   * @param params - Promotion code ID
   * @returns Deactivated promotion code
   *
   * @example
   * const { promotionCode } = await client.promotionCodes.deactivate({ id: "PMC_xxx" });
   * // promotionCode.status === PromotionCodeStatus.Inactive
   */
  async deactivate(params, options) {
    validateShortId("id", params.id, "PMC");
    return unwrapAction(
      await this.http.post("/v1/actions/promotion-code/deactivate-promotion-code", params, options)
    );
  }
};
var StoreMerchantsResource = class {
  static {
    __name(this, "StoreMerchantsResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Add a merchant to a store.
   *
   * @param params - Merchant addition parameters
   * @returns Added merchant details
   *
   * @example
   * const result = await client.storeMerchants.add({
   *   storeId: "STO_xxx",
   *   email: "member@example.com",
   *   role: "admin",
   * });
   */
  async add(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("email", params.email);
    validateEnum("role", params.role, ["admin", "member"]);
    return unwrapAction(await this.http.post("/v1/actions/store-merchant/add-merchant", params, options));
  }
  /**
   * Remove a merchant from a store.
   *
   * @param params - Merchant removal parameters
   * @returns Removal confirmation
   *
   * @example
   * const result = await client.storeMerchants.remove({
   *   storeId: "STO_xxx",
   *   merchantId: "MER_xxx",
   * });
   */
  async remove(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateShortId("merchantId", params.merchantId, "MER");
    return unwrapAction(await this.http.post("/v1/actions/store-merchant/remove-merchant", params, options));
  }
  /**
   * Update a merchant's role in a store.
   *
   * @param params - Role update parameters
   * @returns Updated role details
   *
   * @example
   * const result = await client.storeMerchants.updateRole({
   *   storeId: "STO_xxx",
   *   merchantId: "MER_xxx",
   *   role: "member",
   * });
   */
  async updateRole(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateShortId("merchantId", params.merchantId, "MER");
    validateEnum("role", params.role, ["admin", "member"]);
    return unwrapAction(await this.http.post("/v1/actions/store-merchant/update-role", params, options));
  }
};
var StoresResource = class {
  static {
    __name(this, "StoresResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a new store. Slug is auto-generated from the name.
   *
   * @param params - Store creation parameters
   * @returns Created store entity
   *
   * @example
   * const { store } = await client.stores.create({ name: "My Store" });
   */
  async create(params, options) {
    validateRequired("name", params.name);
    return unwrapAction(await this.http.post("/v1/actions/store/create-store", params, options));
  }
  /**
   * Update an existing store's settings.
   *
   * Settings objects (`notificationSettings`, `checkoutSettings`) support
   * partial updates: omitted sub-fields keep existing values, `null` clears a
   * field. Pass the entire settings object as `null` to clear all fields.
   *
   * `notificationSettings` accepts the merchant-writable keys only — every
   * `notify*` toggle plus the two customer reminders `emailUpcomingCharge` and
   * `emailTrialEnding`. Other `email*` keys are dropped and named in `warnings`.
   * Passing `notificationSettings: null` clears the writable keys back to their
   * default of on, so send a partial update to keep a reminder switched off.
   *
   * **BREAKING (2026-05)**: the legacy `webhookSettings` parameter is removed.
   * Use `client.webhooks.add / update / remove` to manage webhook endpoints,
   * and query the configured webhook list via GraphQL `Store.storeWebhooks`.
   *
   * @param params - Fields to update (only provided fields are changed)
   * @returns Updated store entity
   *
   * @example
   * // Update name
   * const { store } = await client.stores.update({
   *   id: "STO_xxx",
   *   name: "Updated Name",
   * });
   *
   * @example
   * // Toggle a notification preference
   * const { store } = await client.stores.update({
   *   id: "STO_xxx",
   *   notificationSettings: { notifyNewOrders: false },
   * });
   *
   * @example
   * // Stop reminding this store's buyers that their trial is about to end
   * const { store } = await client.stores.update({
   *   id: "STO_xxx",
   *   notificationSettings: { emailTrialEnding: false },
   * });
   */
  async update(params, options) {
    validateShortId("id", params.id, "STO");
    return unwrapAction(await this.http.post("/v1/actions/store/update-store", params, options));
  }
  /**
   * Soft-delete a store. Only the owner can delete.
   *
   * @param params - Store to delete
   * @returns Deleted store entity (with `deletedAt` set)
   *
   * @example
   * const { store } = await client.stores.delete({ id: "STO_xxx" });
   */
  async delete(params, options) {
    validateShortId("id", params.id, "STO");
    return unwrapAction(await this.http.post("/v1/actions/store/delete-store", params, options));
  }
};
var SubscriptionProductGroupsResource = class {
  static {
    __name(this, "SubscriptionProductGroupsResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a subscription product group for shared-trial or plan switching.
   *
   * Both `rules` switches are optional; one left out is created off.
   * `selfServicePlanChange` is what lets customers switch plans within the group
   * from the customer portal — without it their plan-change links are rejected.
   *
   * @param params - Group creation parameters
   * @returns Created group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.create({
   *   storeId: "STO_xxx",
   *   name: "Pro Plans",
   *   rules: { sharedTrial: true, selfServicePlanChange: true },
   *   productIds: ["PROD_aaa", "PROD_bbb"],
   * });
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/create-group", params, options)
    );
  }
  /**
   * Update a subscription product group. `productIds` is a full replacement;
   * `rules` is merged switch by switch, so sending one switch leaves the other
   * at its stored value. The returned entity always carries both switches.
   *
   * @param params - Group update parameters
   * @returns Updated group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.update({
   *   id: "GRP_xxx",
   *   productIds: ["PROD_aaa", "PROD_bbb", "PROD_ccc"],
   * });
   *
   * @example
   * // Open self-service plan change; sharedTrial keeps whatever it was
   * const { group } = await client.subscriptionProductGroups.update({
   *   id: "GRP_xxx",
   *   rules: { selfServicePlanChange: true },
   * });
   */
  async update(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/update-group", params, options)
    );
  }
  /**
   * Hard-delete a subscription product group.
   *
   * @param params - Group to delete
   * @returns Deleted group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.delete({ id: "GRP_xxx" });
   */
  async delete(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/delete-group", params, options)
    );
  }
  /**
   * Publish a test-environment group to production (upsert).
   *
   * @param params - Group to publish
   * @returns Published group entity
   *
   * @example
   * const { group } = await client.subscriptionProductGroups.publish({ id: "GRP_xxx" });
   */
  async publish(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product-group/publish-group", params, options)
    );
  }
};
var SubscriptionProductsResource = class {
  static {
    __name(this, "SubscriptionProductsResource");
  }
  constructor(http) {
    this.http = http;
  }
  /**
   * Create a subscription product with billing period and multi-currency pricing.
   *
   * @param params - Product creation parameters
   * @returns Created product detail
   *
   * @example
   * const { product } = await client.subscriptionProducts.create({
   *   storeId: "STO_xxx",
   *   name: "Pro Plan",
   *   billingPeriod: "monthly",
   *   prices: { USD: { amount: "9.99", taxCategory: "saas" } },
   * });
   */
  async create(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("name", params.name);
    validateEnum("billingPeriod", params.billingPeriod, ["weekly", "monthly", "quarterly", "yearly"]);
    validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/create-product", params, options)
    );
  }
  /**
   * Update a subscription product. Creates a new version; skips if unchanged.
   *
   * @param params - Product update parameters (only `id` is required)
   * @returns Updated product detail
   *
   * @example
   * // Update only the name
   * const { product } = await client.subscriptionProducts.update({
   *   id: "PROD_xxx",
   *   name: "Pro Plan v2",
   * });
   *
   * @example
   * // Update prices and billing period
   * const { product } = await client.subscriptionProducts.update({
   *   id: "PROD_xxx",
   *   billingPeriod: "yearly",
   *   prices: { USD: { amount: "99.00", taxCategory: "saas" } },
   * });
   */
  async update(params, options) {
    validateShortId("id", params.id, "PROD");
    if (params.name !== void 0) validateRequired("name", params.name);
    if (params.billingPeriod !== void 0)
      validateEnum("billingPeriod", params.billingPeriod, ["weekly", "monthly", "quarterly", "yearly"]);
    if (params.prices) validatePrices("prices", params.prices);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/update-product", params, options)
    );
  }
  /**
   * Publish a subscription product's test version to production.
   *
   * @param params - Product to publish
   * @returns Published product detail
   *
   * @example
   * const { product } = await client.subscriptionProducts.publish({ id: "PROD_xxx" });
   */
  async publish(params, options) {
    validateShortId("id", params.id, "PROD");
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/publish-product", params, options)
    );
  }
  /**
   * Update a subscription product's status (active/inactive).
   *
   * @param params - Status update parameters
   * @returns Updated product detail
   *
   * @example
   * const { product } = await client.subscriptionProducts.updateStatus({
   *   id: "PROD_xxx",
   *   status: ProductVersionStatus.Active,
   * });
   */
  async updateStatus(params, options) {
    validateShortId("id", params.id, "PROD");
    validateEnum("status", params.status, ["active", "inactive"]);
    return unwrapAction(
      await this.http.post("/v1/actions/subscription-product/update-status", params, options)
    );
  }
};
var DEFAULT_TOLERANCE_MS = 45 * 60 * 1e3;
var DEFAULT_FUTURE_TOLERANCE_MS = 60 * 1e3;
var TEST_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZG
b1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/
SCnSfvKkLIjy4Hk7BuCgB174C0ydan7J+KgXLkOwgCAxxB68t2tezldwo74ZpXgn
F49opzMvQ9prEwIAWOE+kV9iK6gx/AckSMtHIHpUesoPDkldpmFHlB2qpf1vsFTZ
5kD6DmGl+2GIVK01aChy2lk8pLv0yUMu18v44sLkO5M44TkGPJD9qG09wrvVG2wp
OTVCn1n5pP8P+HRLcgzbUB3OlZVfdFurn6EZwtyL4ZD9kdkQ4EZE/9inKcp3c1h4
xwIDAQAB
-----END PUBLIC KEY-----`;
var PROD_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz+xApdTIb4ua+DgZKQ54
iBsD82ybyhGCLRETONW4Jgbb3A8DUM1LqBk6r/CmTOCHqLalTQHNigvP3R5zkDNX
iRJz6gA4MJ/+8K0+mnEE2RISQzN+Qu65TNd6svb+INm/kMaftY4uIXr6y6kchtTJ
dwnQhcKdAL2v7h7IFnkVelQsKxDdb2PqX8xX/qwd01iXvMcpCCaXovUwZsxH2QN5
ZKBTseJivbhUeyJCco4fdUyxOMHe2ybCVhyvim2uxAl1nkvL5L8RCWMCAV55LLo0
9OhmLahz/DYNu13YLVP6dvIT09ZFBYU6Owj1NxdinTynlJCFS9VYwBgmftosSE1U
dwIDAQAB
-----END PUBLIC KEY-----`;
function parseSignatureHeader(header) {
  let t = "";
  let v1 = "";
  for (const pair of header.split(",")) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1).trim();
    if (key === "t") t = value;
    else if (key === "v1") v1 = value;
  }
  return { t, v1 };
}
__name(parseSignatureHeader, "parseSignatureHeader");
function rsaVerify(signatureInput, v1, publicKey) {
  const verifier = createVerify("RSA-SHA256");
  verifier.update(signatureInput);
  return verifier.verify(publicKey, v1, "base64");
}
__name(rsaVerify, "rsaVerify");
function resolveKeyForEnv(env, configKeys) {
  if (typeof configKeys === "string") {
    return normalizePublicKey(configKeys);
  }
  if (configKeys?.[env]) {
    return normalizePublicKey(configKeys[env]);
  }
  const envSpecific = env === "test" ? process.env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY : process.env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY;
  if (envSpecific) {
    return normalizePublicKey(envSpecific);
  }
  const generic = process.env.WAFFO_WEBHOOK_PUBLIC_KEY;
  if (generic) {
    return normalizePublicKey(generic);
  }
  return env === "test" ? TEST_PUBLIC_KEY : PROD_PUBLIC_KEY;
}
__name(resolveKeyForEnv, "resolveKeyForEnv");
function verifyWebhook(payload, signatureHeader, options) {
  if (!signatureHeader) {
    throw new Error("Missing X-Waffo-Signature header");
  }
  const { t, v1 } = parseSignatureHeader(signatureHeader);
  if (!t || !v1) {
    throw new Error("Malformed X-Waffo-Signature header: missing t or v1");
  }
  const toleranceMs = options?.toleranceMs ?? DEFAULT_TOLERANCE_MS;
  if (toleranceMs > 0) {
    const timestampMs = Number(t);
    if (Number.isNaN(timestampMs)) {
      throw new Error("Invalid timestamp in X-Waffo-Signature header");
    }
    const futureToleranceMs = options?.futureToleranceMs ?? DEFAULT_FUTURE_TOLERANCE_MS;
    const ageMs = Date.now() - timestampMs;
    if (ageMs > toleranceMs || ageMs < -futureToleranceMs) {
      throw new Error("Webhook timestamp outside tolerance window (possible replay attack)");
    }
  }
  const signatureInput = `${t}.${payload}`;
  const directKey = options?.publicKey;
  if (directKey) {
    const normalizedKey = normalizePublicKey(directKey);
    if (!rsaVerify(signatureInput, v1, normalizedKey)) {
      throw new Error("Invalid webhook signature (custom key)");
    }
  } else {
    const configKeys = options?.publicKeys;
    const env = options?.environment;
    if (env === "test" || env === "prod") {
      const key = resolveKeyForEnv(env, configKeys);
      if (!rsaVerify(signatureInput, v1, key)) {
        throw new Error(`Invalid webhook signature (${env} key)`);
      }
    } else {
      const prodKey = resolveKeyForEnv("prod", configKeys);
      if (!rsaVerify(signatureInput, v1, prodKey)) {
        const testKey = resolveKeyForEnv("test", configKeys);
        if (!rsaVerify(signatureInput, v1, testKey)) {
          throw new Error("Invalid webhook signature (tried both prod and test keys)");
        }
      }
    }
  }
  return JSON.parse(payload);
}
__name(verifyWebhook, "verifyWebhook");
var WebhooksResource = class {
  static {
    __name(this, "WebhooksResource");
  }
  /**
   * @param http - HTTP client (used for add/update/remove)
   * @param publicKeys - Optional config-level public key(s) from WaffoPancakeConfig
   */
  constructor(http, publicKeys) {
    this.http = http;
    this.publicKeys = publicKeys;
  }
  /**
   * Add a webhook endpoint to a store.
   *
   * @param params - Webhook configuration
   * @returns Created webhook entity
   *
   * @example
   * // HTTP webhook (RSA-signed envelope, default)
   * const { webhook } = await client.webhooks.add({
   *   storeId: "STO_xxx",
   *   channel: "http",
   *   url: "https://example.com/webhook",
   *   events: ["order.completed", "refund.succeeded"],
   *   testMode: false,
   * });
   *
   * @example
   * // Discord webhook (uses Discord embed format)
   * await client.webhooks.add({
   *   storeId: "STO_xxx",
   *   channel: "discord",
   *   url: "https://discord.com/api/webhooks/...",
   *   events: ["order.completed"],
   *   testMode: false,
   * });
   *
   * @example
   * // Telegram bot — chat_id goes in `secret`; URL is the bot's sendMessage endpoint
   * await client.webhooks.add({
   *   storeId: "STO_xxx",
   *   channel: "telegram",
   *   url: "https://api.telegram.org/bot123:ABC/sendMessage",
   *   events: ["order.completed"],
   *   testMode: false,
   *   secret: "8737101383",
   * });
   */
  async add(params, options) {
    validateShortId("storeId", params.storeId, "STO");
    validateRequired("channel", params.channel);
    validateRequired("url", params.url);
    return unwrapAction(await this.http.post("/v1/actions/store/add-webhook", params, options));
  }
  /**
   * Update an existing webhook (only `url`, `events`, and `secret` are mutable).
   *
   * `channel` and `testMode` cannot be changed — remove the webhook and
   * re-add it instead. URL changes must remain on the same channel host
   * whitelist.
   *
   * @param params - Fields to update
   * @returns Updated webhook entity
   *
   * @example
   * await client.webhooks.update({
   *   id: "11111111-2222-3333-4444-555555555555",
   *   events: ["order.completed", "refund.succeeded", "subscription.canceled"],
   * });
   */
  async update(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(await this.http.post("/v1/actions/store/update-webhook", params, options));
  }
  /**
   * Hard-delete a webhook. Historical `webhook_deliveries` rows are retained
   * (with `storeWebhookId` set to null) for audit purposes.
   *
   * @param params - Webhook to remove
   * @returns The removed webhook entity (snapshot before deletion)
   *
   * @example
   * await client.webhooks.remove({ id: "11111111-..." });
   */
  async remove(params, options) {
    validateRequired("id", params.id);
    return unwrapAction(await this.http.post("/v1/actions/store/remove-webhook", params, options));
  }
  /**
   * Verify and parse an incoming webhook event.
   *
   * Key resolution order:
   * 1. `options.publicKey` — per-call override (highest priority)
   * 2. `config.webhookPublicKey[env]` or `config.webhookPublicKey` (string)
   * 3. `WAFFO_WEBHOOK_{TEST|PROD}_PUBLIC_KEY` environment variable
   * 4. `WAFFO_WEBHOOK_PUBLIC_KEY` environment variable
   * 5. Built-in hardcoded key
   *
   * @param payload - Raw request body string (must be unparsed)
   * @param signatureHeader - Value of the `X-Waffo-Signature` header
   * @param options - Verification options (optional)
   * @returns Parsed webhook event
   * @throws Error if signature is invalid, header is malformed, or timestamp is stale
   *
   * @example
   * const event = client.webhooks.verify(rawBody, signatureHeader);
   *
   * @example
   * // Specify environment
   * const event = client.webhooks.verify(rawBody, sig, { environment: "test" });
   *
   * @example
   * // Per-call key override
   * const event = client.webhooks.verify(rawBody, sig, { publicKey: oneOffKey });
   */
  verify(payload, signatureHeader, options) {
    const mergedOptions = {
      ...options,
      publicKeys: options?.publicKeys ?? this.publicKeys
    };
    return verifyWebhook(payload, signatureHeader, mergedOptions);
  }
};
var WaffoPancake = class {
  static {
    __name(this, "WaffoPancake");
  }
  http;
  config;
  auth;
  stores;
  storeMerchants;
  onetimeProducts;
  subscriptionProducts;
  subscriptionProductGroups;
  coupons;
  promotionCodes;
  orders;
  checkout;
  graphql;
  webhooks;
  contentSafety;
  constructor(config) {
    validateShortId("merchantId", config.merchantId, "MER");
    this.config = config;
    this.http = new HttpClient(config);
    this.auth = new AuthResource(this.http);
    this.stores = new StoresResource(this.http);
    this.storeMerchants = new StoreMerchantsResource(this.http);
    this.onetimeProducts = new OnetimeProductsResource(this.http);
    this.subscriptionProducts = new SubscriptionProductsResource(this.http);
    this.subscriptionProductGroups = new SubscriptionProductGroupsResource(this.http);
    this.coupons = new CouponsResource(this.http);
    this.promotionCodes = new PromotionCodesResource(this.http);
    this.orders = new OrdersResource(this.http);
    this.checkout = new CheckoutResource(this.http);
    this.graphql = new GraphQLResource(this.http);
    this.webhooks = new WebhooksResource(this.http, config.webhookPublicKey);
    this.contentSafety = new ContentSafetyResource(this.http);
  }
  /**
   * Create a customer session for self-service operations.
   *
   * The returned session uses Bearer token authentication and provides
   * methods for order cancellation, subscription management, refund tickets,
   * and scoped GraphQL queries.
   *
   * Session tokens expire 5 minutes after issuance, so issue one right before
   * use rather than caching it.
   *
   * @param token - Session token from `client.auth.issueSessionToken()`
   * @param options - Per-session overrides
   * @returns A customer session with self-service methods
   * @throws {WaffoPancakeError} When no environment is available from either
   *   `options.environment` or `WaffoPancakeConfig.environment`
   *
   * @example
   * const { token } = await client.auth.issueSessionToken({
   *   storeId: "STO_xxx",
   *   buyerIdentity: "customer@example.com",
   * });
   * const customer = client.customer(token, { environment: "test" });
   * await customer.cancelSubscription({ orderId: "ORD_xxx" });
   *
   * @example
   * // Set the environment once on the client instead
   * const client = new WaffoPancake({ merchantId, privateKey, environment: "test" });
   * const customer = client.customer(token);
   */
  customer(token, options) {
    const environment = options?.environment ?? this.config.environment;
    if (environment === void 0) {
      throw new WaffoPancakeError(400, [
        {
          message: "Missing required field: environment \u2014 set it on the client config or pass client.customer(token, { environment: 'test' | 'prod' })",
          layer: "sdk"
        }
      ]);
    }
    validateEnum("environment", environment, ["test", "prod"]);
    const customerHttp = new CustomerHttpClient(token, environment, {
      baseUrl: this.config.baseUrl,
      fetch: this.config.fetch
    });
    return new CustomerSession(customerHttp);
  }
  /**
   * Create a customer session for self-service operations.
   *
   * @param token - Session token from `client.auth.issueSessionToken()`
   * @param options - Per-session overrides
   * @returns A customer session with self-service methods
   *
   * @example
   * ```typescript
   * const session = client.buyer(token); // prefer client.customer(token)
   * ```
   *
   * @deprecated Use {@link WaffoPancake.customer} instead.
   */
  buyer(token, options) {
    return this.customer(token, options);
  }
};

// backend/api.mjs
import { randomUUID } from "node:crypto";

// backend/limits.mjs
var MIB = 1024 * 1024;
var LIMITS = {
  free: { translations_per_month: 0, max_file_bytes: 50 * MIB },
  translator: { translations_per_month: 30, max_file_bytes: 50 * MIB },
  "translator-annual": { translations_per_month: 30, max_file_bytes: 50 * MIB },
  studio: { translations_per_month: 120, max_file_bytes: 100 * MIB, batch_size: 20 },
  "studio-annual": { translations_per_month: 120, max_file_bytes: 100 * MIB, batch_size: 20 },
  "pack-10": { translations_total: 10, max_file_bytes: 50 * MIB }
};
var currentPeriod = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toISOString().slice(0, 7), "currentPeriod");
var isPackTier = /* @__PURE__ */ __name((plan) => plan === "pack-10", "isPackTier");
var MAX_TRANSLATION_CHARS = 12e3;
var PREVIEW_CUES = 50;
var PREVIEW_CHARS = 2e3;

// backend/translation-access.mjs
function isTranslationTester(user, env) {
  const allowed = String(env.TRANSLATION_TEST_EMAIL ?? "").trim().toLowerCase();
  return Boolean(allowed && user?.email && String(user.email).trim().toLowerCase() === allowed);
}
__name(isTranslationTester, "isTranslationTester");
var TEST_TRANSLATION_LIMITS = {
  translations_per_month: 10,
  max_file_bytes: 1024 * 1024
};

// backend/translate.mjs
var SubtitleParseError = class extends Error {
  static {
    __name(this, "SubtitleParseError");
  }
  constructor(message) {
    super(message);
    this.name = "SubtitleParseError";
  }
};
var TranslationError = class extends Error {
  static {
    __name(this, "TranslationError");
  }
  constructor(message) {
    super(message);
    this.name = "TranslationError";
  }
};
function detectFormat(raw) {
  return /^WEBVTT/.test(raw.replace(/^\uFEFF/, "")) ? "vtt" : "srt";
}
__name(detectFormat, "detectFormat");
function parseCueFile(raw) {
  const text = raw.replace(/^\uFEFF/, "");
  const format = detectFormat(text);
  const body = text.replace(/^WEBVTT[^\n]*\n/, "");
  const header = format === "vtt" ? (text.match(/^WEBVTT[^\n]*/) ?? ["WEBVTT"])[0] : null;
  const blocks = [];
  for (const chunk of body.split(/\r?\n\r?\n/)) {
    const lines = chunk.split(/\r?\n/);
    while (lines.length && lines[0].trim() === "") lines.shift();
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    if (!lines.length) continue;
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex === -1) {
      blocks.push({ raw: lines, timingIndex: -1, text: [] });
      continue;
    }
    const cueLines = lines.slice(timingIndex + 1);
    if (!cueLines.length) throw new SubtitleParseError("cue has a timing line but no text");
    blocks.push({ raw: lines, timingIndex, text: cueLines });
  }
  if (!blocks.some((block) => block.timingIndex !== -1)) throw new SubtitleParseError("no cues found");
  return { format, header, blocks };
}
__name(parseCueFile, "parseCueFile");
function collectLines(blocks) {
  return blocks.flatMap((block) => block.timingIndex !== -1 ? block.text : []);
}
__name(collectLines, "collectLines");
function buildBilingual(blocks, translatedLines) {
  const total = collectLines(blocks).length;
  if (!Array.isArray(translatedLines) || translatedLines.length !== total) {
    throw new TranslationError(`expected ${total} translated lines, got ${translatedLines?.length ?? 0}`);
  }
  let at = 0;
  const out = blocks.map((block) => {
    if (block.timingIndex === -1) return [...block.raw];
    const take = translatedLines.slice(at, at + block.text.length);
    at += block.text.length;
    return [
      ...block.raw.slice(0, block.timingIndex + 1),
      // cue index + timing line, verbatim
      // each original line with its translation directly under it
      ...block.text.flatMap((line, i) => [line, take[i]])
    ];
  });
  if (at !== total) throw new TranslationError("translated lines did not line up with the cues");
  return { blocks: out };
}
__name(buildBilingual, "buildBilingual");
function renderCueFile({ format, header, blocks }) {
  const body = blocks.map((lines) => lines.join("\n")).join("\n\n");
  if (format === "vtt") return `${header ?? "WEBVTT"}

${body}
`;
  return `${body}
`;
}
__name(renderCueFile, "renderCueFile");
function makeTranslator({ base = "https://api.openai.com/v1", key, model = "gpt-4o-mini", fetchImpl = fetch }) {
  const url = `${String(base).replace(/\/+$/, "")}/chat/completions`;
  const batchSize = 60;
  const ask = /* @__PURE__ */ __name(async (lines, targetLang, correction) => {
    const messages = [
      {
        role: "system",
        content: `You translate subtitle text lines into ${targetLang}. Keep proper nouns, numbers and inline markup intact. Reply with ONLY a JSON object {"lines":[\u2026]} holding exactly ${lines.length} strings, the translation of each input line, in the same order. Empty input lines stay empty.`
      }
    ];
    if (correction) messages.push({ role: "user", content: correction });
    messages.push({ role: "user", content: JSON.stringify(lines) });
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages
      })
    });
    if (!response.ok) throw new TranslationError(`provider_status_${response.status}`);
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new TranslationError("provider_reply_not_json");
    }
    const lines_ = parsed?.lines;
    if (!Array.isArray(lines_) || lines_.length !== lines.length || lines_.some((line) => typeof line !== "string")) {
      throw new TranslationError("provider_reply_wrong_shape");
    }
    return lines_;
  }, "ask");
  return /* @__PURE__ */ __name(async function translateLines(lines, targetLang) {
    if (!lines.length) return [];
    const out = [];
    for (let at = 0; at < lines.length; at += batchSize) {
      const batch = lines.slice(at, at + batchSize);
      let batchOut;
      try {
        batchOut = await ask(batch, targetLang);
      } catch (first) {
        if (!(first instanceof TranslationError)) throw first;
        batchOut = await ask(
          batch,
          targetLang,
          `Your previous reply did not line up (${first.message}). Return exactly ${batch.length} strings in the same order as the input array.`
        );
      }
      out.push(...batchOut);
    }
    return out;
  }, "translateLines");
}
__name(makeTranslator, "makeTranslator");

// backend/translate-route.mjs
var SESSION_COOKIE = "shipsite_session";
var json = /* @__PURE__ */ __name((data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
}), "json");
var cookieValue = /* @__PURE__ */ __name((request, name) => {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}, "cookieValue");
async function userFor(request, env) {
  const sid = cookieValue(request, SESSION_COOKIE);
  if (!sid || !env.DB) return null;
  try {
    return await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.picture, u.plan, u.subscription_active
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = ?1 AND s.expires_at > ?2`
    ).bind(sid, (/* @__PURE__ */ new Date()).toISOString()).first() ?? null;
  } catch {
    return null;
  }
}
__name(userFor, "userFor");
function planOf(user, env) {
  const plan = LIMITS[user?.plan] ? user.plan : "free";
  const active = plan !== "free" && !isPackTier(plan) && !user.subscription_active ? "free" : plan;
  return active === "free" && isTranslationTester(user, env) ? "translation-test" : active;
}
__name(planOf, "planOf");
var limitsFor = /* @__PURE__ */ __name((plan) => plan === "translation-test" ? TEST_TRANSLATION_LIMITS : LIMITS[plan], "limitsFor");
async function quotaFor(env, userId, plan) {
  const limits = limitsFor(plan);
  try {
    if (isPackTier(plan)) {
      const row2 = await env.DB.prepare("SELECT total, used FROM translation_grants WHERE user_id = ?1").bind(userId).first();
      const total = Number(row2?.total ?? 0);
      const used2 = Number(row2?.used ?? 0);
      return { ok: used2 < total, used: used2, limit: total };
    }
    const period = currentPeriod();
    const row = await env.DB.prepare("SELECT used FROM translation_usage WHERE user_id = ?1 AND period = ?2").bind(userId, period).first();
    const limit = limits.translations_per_month;
    const used = Number(row?.used ?? 0);
    return { ok: used < limit, used, limit, period };
  } catch {
    return { ok: false, used: 0, limit: 0 };
  }
}
__name(quotaFor, "quotaFor");
async function chargeQuota(env, userId, plan) {
  if (isPackTier(plan)) {
    await env.DB.prepare(
      `INSERT INTO translation_grants (user_id, total, used) VALUES (?1, ?2, 1)
         ON CONFLICT(user_id) DO UPDATE SET used = used + 1`
    ).bind(userId, LIMITS[plan].translations_total).run();
    return;
  }
  const period = currentPeriod();
  await env.DB.prepare(
    `INSERT INTO translation_usage (user_id, period, used) VALUES (?1, ?2, 1)
       ON CONFLICT(user_id, period) DO UPDATE SET used = used + 1`
  ).bind(userId, period).run();
}
__name(chargeQuota, "chargeQuota");
async function handleTranslate(request, env, { fetchImpl } = {}) {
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
  let plan = planOf(user, env);
  const limits = limitsFor(plan);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > limits.max_file_bytes) {
    return json({ error: "file_too_large", max_file_bytes: limits.max_file_bytes }, 413);
  }
  let quota = plan === "free" ? { ok: true, limit: 1, used: 0 } : await quotaFor(env, user.id, plan);
  if (plan === "free" || !quota.ok && !isPackTier(plan)) {
    const packQuota = await quotaFor(env, user.id, "pack-10");
    if (packQuota.ok) {
      plan = "pack-10";
      quota = packQuota;
    }
  }
  const preview = plan === "free";
  if (!quota.ok) {
    return json({ error: "quota_exceeded", used: quota.used, limit: quota.limit }, 402);
  }
  let parsed;
  try {
    parsed = parseCueFile(text);
  } catch {
    return json({ error: "parse_failed" }, 400);
  }
  const lines = collectLines(parsed.blocks);
  const chars = lines.reduce((n, line) => n + Array.from(line).length, 0);
  if (!preview && chars > MAX_TRANSLATION_CHARS)
    return json({ error: "character_limit", max_chars: MAX_TRANSLATION_CHARS, chars }, 413);
  if (preview) {
    try {
      const claim = await env.DB.prepare(
        "INSERT INTO translation_previews (user_id, used) VALUES (?1, 1) ON CONFLICT(user_id) DO NOTHING"
      ).bind(user.id).run();
      if (!claim.meta?.changes) return json({ error: "quota_exceeded", used: 1, limit: 1 }, 402);
    } catch {
      return json({ error: "preview_unavailable" }, 503);
    }
    let cues = 0, size = 0;
    parsed.blocks = parsed.blocks.filter((block) => {
      if (block.timingIndex === -1) return false;
      const count = Array.from(block.text.join("")).length;
      if (cues >= PREVIEW_CUES || size + count > PREVIEW_CHARS) return false;
      cues++;
      size += count;
      return true;
    });
    if (!cues) {
      await env.DB.prepare("DELETE FROM translation_previews WHERE user_id = ?1").bind(user.id).run();
      return json({ error: "character_limit", max_chars: PREVIEW_CHARS }, 413);
    }
  }
  try {
    let usage = { input: 0, output: 0, calls: 0 };
    const measuredFetch = /* @__PURE__ */ __name(async (...args) => {
      const response = await (fetchImpl ?? fetch)(...args);
      usage.calls++;
      if (response.ok) {
        const data = await response.clone().json().catch(() => null);
        usage.input += Number(data?.usage?.prompt_tokens ?? 0);
        usage.output += Number(data?.usage?.completion_tokens ?? 0);
      }
      return response;
    }, "measuredFetch");
    const translated = await makeTranslator({
      base: env.LLM_BASE_URL || env.TRANSLATION_API_BASE || void 0,
      key: env.LLM_API_KEY || env.TRANSLATION_API_KEY,
      model: env.LLM_MODEL || env.TRANSLATION_API_MODEL || void 0,
      fetchImpl: measuredFetch
    })(collectLines(parsed.blocks), targetLang);
    const merged = buildBilingual(parsed.blocks, translated);
    const content = renderCueFile({ format: parsed.format, header: parsed.header, blocks: merged.blocks });
    if (!preview) await chargeQuota(env, user.id, plan);
    const inputRate = Number(env.LLM_INPUT_USD_PER_MILLION);
    const outputRate = Number(env.LLM_OUTPUT_USD_PER_MILLION);
    const estimatedUsd = env.LLM_INPUT_USD_PER_MILLION != null && env.LLM_OUTPUT_USD_PER_MILLION != null && Number.isFinite(inputRate) && Number.isFinite(outputRate) && inputRate >= 0 && outputRate >= 0 ? (usage.input * inputRate + usage.output * outputRate) / 1e6 : null;
    console.log(JSON.stringify({ event: "translation_usage", plan, preview, chars, ...usage, estimatedUsd }));
    const remaining = Math.max(0, quota.limit - quota.used - 1);
    return json({
      ok: true,
      preview,
      format: parsed.format,
      targetLang,
      cues: parsed.blocks.filter((block) => block.timingIndex !== -1).length,
      remaining,
      pack: isPackTier(plan),
      content
    });
  } catch (error) {
    if (preview) {
      try {
        await env.DB.prepare("DELETE FROM translation_previews WHERE user_id = ?1").bind(user.id).run();
      } catch {
      }
    }
    if (error instanceof SubtitleParseError) return json({ error: "parse_failed" }, 400);
    if (error instanceof TranslationError) return json({ error: "translation_failed" }, 502);
    return json({ error: "translation_failed" }, 502);
  }
}
__name(handleTranslate, "handleTranslate");

// backend/api.mjs
var SESSION_COOKIE2 = "shipsite_session";
var HINT_COOKIE = "shipsite_session_hint";
var STATE_COOKIE = "shipsite_oauth_state";
var SESSION_MAX_AGE = 60 * 60 * 24 * 30;
var TIER_PRICES = { translator: 6.99, "translator-annual": 69, studio: 19.99, "studio-annual": 149, "pack-10": 7 };
var json2 = /* @__PURE__ */ __name((data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
}), "json");
var cookieValue2 = /* @__PURE__ */ __name((request, name) => {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}, "cookieValue");
var appendCookies = /* @__PURE__ */ __name((headers, cookies) => {
  const out = new Headers(headers);
  for (const cookie of cookies) out.append("Set-Cookie", cookie);
  return out;
}, "appendCookies");
var ipOf = /* @__PURE__ */ __name((request) => request.headers.get("CF-Connecting-IP") ?? "0.0.0.0", "ipOf");
var rateKeyOf = /* @__PURE__ */ __name((request) => request.headers.get("x-shipsite-qa-visit") ?? ipOf(request), "rateKeyOf");
var newMessageId = /* @__PURE__ */ __name(() => "msg_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join(""), "newMessageId");
var safeReturnTo = /* @__PURE__ */ __name((value) => typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") ? value : "/", "safeReturnTo");
var sellingEnabled = /* @__PURE__ */ __name((env) => String(env.SHIPSITE_PUBLIC_SALES ?? "").toLowerCase() === "true", "sellingEnabled");
function payKeys(env) {
  const production = env.SHIPSITE_ENVIRONMENT === "production";
  const merchantId = production ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID;
  const privateKey = production ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY;
  return merchantId && privateKey ? { merchantId, privateKey, production } : null;
}
__name(payKeys, "payKeys");
function payClient(env) {
  const keys = payKeys(env);
  if (!keys) return null;
  return new WaffoPancake({
    merchantId: keys.merchantId,
    // Secrets arrive with literal \n escapes where the PEM had line breaks;
    // the SDK needs the real PEM.
    privateKey: keys.privateKey.replace(/\\n/g, "\n").trim(),
    environment: keys.production ? "prod" : "test"
  });
}
__name(payClient, "payClient");
async function rateLimit(env, name, key, max, windowMs) {
  if (!env.DB) return { ok: true };
  try {
    const now = String(Date.now());
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN CAST(?2 AS INTEGER) - CAST(rate_limits.window_start AS INTEGER) > ?3
             THEN 1 ELSE rate_limits.count + 1 END,
           window_start = CASE WHEN CAST(?2 AS INTEGER) - CAST(rate_limits.window_start AS INTEGER) > ?3
             THEN ?2 ELSE rate_limits.window_start END
         RETURNING count`
    ).bind(`${name}:${key}`, now, windowMs).first();
    return { ok: Number(row?.count ?? 1) <= max };
  } catch {
    return { ok: true };
  }
}
__name(rateLimit, "rateLimit");
async function userFor2(request, env) {
  const sid = cookieValue2(request, SESSION_COOKIE2);
  if (!sid || !env.DB) return null;
  try {
    return await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.picture, u.plan, u.subscription_active
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = ?1 AND s.expires_at > ?2`
    ).bind(sid, (/* @__PURE__ */ new Date()).toISOString()).first() ?? null;
  } catch {
    return null;
  }
}
__name(userFor2, "userFor");
var notConfigured = /* @__PURE__ */ __name((request, origin) => {
  const accept = request.headers.get("Accept") ?? "";
  if (accept.includes("text/html")) {
    return new Response(null, { status: 302, headers: { Location: `${origin}/?sign_in=google_auth_not_configured` } });
  }
  return json2({ error: "google_auth_not_configured" }, 409);
}, "notConfigured");
async function authConfig(env) {
  return json2({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
}
__name(authConfig, "authConfig");
async function googleStart(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return notConfigured(request, origin);
  const limit = await rateLimit(env, "google-start", rateKeyOf(request), 10, 6e4);
  if (!limit.ok) return json2({ error: "rate_limited" }, 429);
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
      "Set-Cookie": `${STATE_COOKIE}=${encodeURIComponent(payload)}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`
    }
  });
}
__name(googleStart, "googleStart");
async function googleCallback(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  const clearState = `${STATE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  const bounce = /* @__PURE__ */ __name((reason) => new Response(null, {
    status: 303,
    headers: appendCookies({ Location: `${origin}/?sign_in=${reason}` }, [clearState])
  }), "bounce");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = cookieValue2(request, STATE_COOKIE);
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
        grant_type: "authorization_code"
      })
    });
    if (!token.ok) return bounce("google_sign_in_failed");
    const { access_token } = await token.json();
    const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${access_token}` }
    });
    if (!profileRes.ok) return bounce("google_sign_in_failed");
    const profile = await profileRes.json();
    if (!profile.email || profile.email_verified !== true) return bounce("google_email_unverified");
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const found = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?1 OR email = ?2").bind(String(profile.sub), String(profile.email)).first();
    let userId;
    if (found) {
      userId = found.id;
      await env.DB.prepare("UPDATE users SET google_sub = ?2, email = ?3, name = ?4, picture = ?5 WHERE id = ?1").bind(userId, String(profile.sub), String(profile.email), profile.name ?? null, profile.picture ?? null).run();
    } else {
      userId = randomUUID();
      await env.DB.prepare(
        "INSERT INTO users (id, email, name, picture, google_sub, plan, subscription_active, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'free', 0, ?6)"
      ).bind(userId, String(profile.email), profile.name ?? null, profile.picture ?? null, String(profile.sub), now).run();
    }
    const sid = randomUUID();
    const expires = new Date(Date.now() + SESSION_MAX_AGE * 1e3).toISOString();
    await env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)").bind(sid, userId, now, expires).run();
    let returnTo = "/";
    try {
      returnTo = safeReturnTo(JSON.parse(Buffer.from(state, "base64url").toString("utf8")).returnTo);
    } catch {
    }
    return new Response(null, {
      status: 303,
      headers: appendCookies(
        {
          Location: `${origin}${returnTo}`,
          "Cache-Control": "no-store"
        },
        [
          clearState,
          `${SESSION_COOKIE2}=${sid}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
          `${HINT_COOKIE}=1; Path=/; Max-Age=${SESSION_MAX_AGE}; Secure; SameSite=Lax`
        ]
      )
    });
  } catch {
    return bounce("google_sign_in_failed");
  }
}
__name(googleCallback, "googleCallback");
async function authMe(request, env) {
  const user = await userFor2(request, env);
  if (!user) return json2({ signedIn: false }, 401);
  const plan = LIMITS[user.plan] ? user.plan : "free";
  return json2({
    signedIn: true,
    user: { email: user.email, name: user.name, picture: user.picture },
    plan,
    subscription: plan !== "free" && plan !== "pack-10" && Boolean(user.subscription_active),
    translationTest: isTranslationTester(user, env)
  });
}
__name(authMe, "authMe");
async function authLogout(request, env) {
  const sid = cookieValue2(request, SESSION_COOKIE2);
  if (sid && env.DB) {
    try {
      await env.DB.prepare("DELETE FROM sessions WHERE id = ?1").bind(sid).run();
    } catch {
    }
  }
  const cookies = [
    `${SESSION_COOKIE2}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${HINT_COOKIE}=; Path=/; Max-Age=0; Secure; SameSite=Lax`
  ];
  const isFetch = (request.headers.get("x-requested-with") ?? "").toLowerCase() === "fetch";
  const accept = request.headers.get("Accept") ?? "";
  if (!isFetch && accept.includes("text/html")) {
    return new Response(null, {
      status: 303,
      headers: appendCookies({ Location: `${new URL(request.url).origin}/`, "Cache-Control": "no-store" }, cookies)
    });
  }
  return jsonWithCookies({ ok: true }, cookies);
}
__name(authLogout, "authLogout");
async function payPlan(request, env) {
  const user = await userFor2(request, env);
  const tier = user && LIMITS[user.plan] ? user.plan : "free";
  return json2({ tier, ...LIMITS[tier] });
}
__name(payPlan, "payPlan");
async function payCheckout(request, env) {
  const tier = new URL(request.url).searchParams.get("plan") ?? "";
  if (!sellingEnabled(env) || !payKeys(env)) return json2({ error: "payment_not_connected" }, 503);
  const user = await userFor2(request, env);
  if (!user) {
    const login = new URL("/api/auth/google/start", request.url);
    login.searchParams.set("returnTo", `/api/pay/checkout?plan=${encodeURIComponent(tier)}`);
    return Response.redirect(login, 303);
  }
  if (!LIMITS[tier] || tier === "free" || !TIER_PRICES[tier]) return json2({ error: "unknown_plan" }, 400);
  const client = payClient(env);
  const catalog = env.DB ? await env.DB.prepare("SELECT provider_product_id FROM pay_plans WHERE tier_id = ?1").bind(tier).first().catch(() => null) : null;
  const productId = String(catalog?.provider_product_id ?? "");
  if (!productId) return json2({ error: "payment_not_connected" }, 503);
  const orderId = randomUUID();
  const session = await client.checkout.createSession({
    productId,
    currency: "USD",
    buyerEmail: user.email,
    orderMerchantExternalId: orderId,
    metadata: { siteOrderId: orderId },
    successUrl: `https://subtitlemerger.online/api/pay/return?order=${orderId}`
  });
  const now = (/* @__PURE__ */ new Date()).toISOString();
  await env.DB.prepare(
    `INSERT INTO pay_orders (id, user_id, session_hint, tier_id, period, provider, provider_order_id,
         amount_usd, currency, status, payload, created_at)
       VALUES (?1, ?2, NULL, ?3, ?4, 'waffo', ?5, ?6, 'USD', 'pending', ?7, ?8)`
  ).bind(
    orderId,
    user.id,
    tier,
    tier === "translator-annual" || tier === "studio-annual" ? "yearly" : tier === "pack-10" ? "onetime" : "monthly",
    String(session.sessionId ?? ""),
    TIER_PRICES[tier],
    JSON.stringify({ checkoutUrl: String(session.checkoutUrl ?? "") }),
    now
  ).run();
  return new Response(null, { status: 303, headers: { Location: String(session.checkoutUrl), "Cache-Control": "no-store" } });
}
__name(payCheckout, "payCheckout");
async function payReturn(request, env) {
  const url = new URL(request.url);
  const id = url.searchParams.get("order") ?? "";
  let status = "unknown";
  if (env.DB && /^[\w-]{1,64}$/.test(id)) {
    try {
      const row = await env.DB.prepare("SELECT status FROM pay_orders WHERE id = ?1").bind(id).first();
      if (row) status = String(row.status);
    } catch {
    }
  }
  const messages = {
    paid: "Payment received. Your plan is active on this account.",
    pending: "Payment is still being confirmed. Reopen this page in a moment and it will show the result.",
    refunded: "This order was refunded.",
    failed: "The payment did not go through. Nothing was charged.",
    unknown: "No order was found for this link. If you just paid, give the confirmation a minute and check your account."
  };
  if ((request.headers.get("Accept") ?? "").includes("text/html")) {
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment status \u2014 Bilingual Subtitle Merger</title><body><main style="max-width:34rem;margin:4rem auto;font-family:system-ui,sans-serif;line-height:1.6"><h1 style="font-size:1.4rem">Payment status</h1><p>${messages[status] ?? messages.unknown}</p><p><a href="/" style="color:#0f6e5f">Back to the merger</a></p></main></body></html>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return json2({ status, ...id ? { order: id } : {} });
}
__name(payReturn, "payReturn");
async function payWebhook(request, env) {
  const client = payClient(env);
  if (!client || !env.DB) return json2({ error: "payment_not_connected" }, 503);
  const raw = await request.text();
  let event;
  try {
    event = client.webhooks.verify(raw, request.headers.get("x-waffo-signature") ?? request.headers.get("x-signature"));
  } catch {
    return json2({ error: "invalid_signature" }, 400);
  }
  await applyPaymentEvent(env.DB, event, env.WAFFO_STORE_ID, env.SHIPSITE_ENVIRONMENT === "production");
  return json2({ ok: true });
}
__name(payWebhook, "payWebhook");
async function payPortal(request, env) {
  const user = await userFor2(request, env);
  if (!user) return json2({ error: "unauthenticated" }, 401);
  if (!sellingEnabled(env) || !payKeys(env)) return json2({ error: "payment_not_connected" }, 503);
  return json2({ error: "portal_unavailable" }, 503);
}
__name(payPortal, "payPortal");
function payStatus(env) {
  const keys = payKeys(env);
  const production = env.SHIPSITE_ENVIRONMENT === "production";
  const products = env.DB ? env.DB.prepare("SELECT tier_id FROM pay_plans WHERE provider_product_id IS NOT NULL AND provider_product_id != '' AND tier_id != 'free' ORDER BY tier_id").all().then((result) => result.results.map((row) => String(row.tier_id))).catch(() => []) : Promise.resolve([]);
  return products.then(
    (tiers) => json2({
      ready: Boolean(sellingEnabled(env) && keys && tiers.length > 0),
      keysBound: Boolean(keys),
      mode: keys ? production ? "live" : "test" : "setup",
      project: env.SHIPSITE_PROJECT_ID ?? null,
      products: tiers,
      selling: sellingEnabled(env)
    })
  );
}
__name(payStatus, "payStatus");
async function siteContact(request, env) {
  if (request.method !== "POST") return json2({ error: "method_not_allowed" }, 405);
  if (!env.DB) return json2({ error: "storage_unavailable" }, 503);
  const limit = await rateLimit(env, "contact", rateKeyOf(request), 5, 6e4);
  if (!limit.ok) return json2({ error: "rate_limited" }, 429);
  let body;
  try {
    body = await request.json();
  } catch {
    return json2({ error: "invalid_input" }, 400);
  }
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";
  const email = typeof body?.email === "string" ? body.email.trim().slice(0, 320) : "";
  const message = typeof body?.message === "string" ? body.message.trim().slice(0, 5e3) : "";
  const path = typeof body?.path === "string" ? body.path.slice(0, 200) : "";
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!emailOk || message.length < 1) return json2({ error: "invalid_input" }, 400);
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?1, ?2, ?3, ?4)").bind(newMessageId(), path, JSON.stringify({ name, email, message }), (/* @__PURE__ */ new Date()).toISOString()).run();
  return json2({ ok: true });
}
__name(siteContact, "siteContact");
async function siteEvents(request, env) {
  if (request.method !== "POST") return json2({ error: "method_not_allowed" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    return json2({ ok: false }, 400);
  }
  const name = typeof body?.name === "string" ? body.name.slice(0, 64) : "";
  if (!name) return json2({ ok: false }, 400);
  const path = typeof body?.path === "string" ? body.path.slice(0, 256) : "/";
  const props = body?.props && typeof body.props === "object" ? { ...body.props } : {};
  delete props.sid;
  delete props.attempt_id;
  if (!env.DB) return json2({ ok: true });
  try {
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, '')").bind(randomUUID(), name, path, JSON.stringify(props), (/* @__PURE__ */ new Date()).toISOString()).run();
  } catch {
  }
  return json2({ ok: true });
}
__name(siteEvents, "siteEvents");
var ROUTES = {
  "GET /api/auth/config": /* @__PURE__ */ __name((request, env) => authConfig(env), "GET /api/auth/config"),
  "GET /api/auth/google/start": /* @__PURE__ */ __name((request, env) => googleStart(request, env), "GET /api/auth/google/start"),
  "GET /api/auth/google/callback": /* @__PURE__ */ __name((request, env) => googleCallback(request, env), "GET /api/auth/google/callback"),
  "GET /api/auth/me": /* @__PURE__ */ __name((request, env) => authMe(request, env), "GET /api/auth/me"),
  "POST /api/auth/logout": /* @__PURE__ */ __name((request, env) => authLogout(request, env), "POST /api/auth/logout"),
  "GET /api/pay/plan": /* @__PURE__ */ __name((request, env) => payPlan(request, env), "GET /api/pay/plan"),
  "GET /api/pay/checkout": /* @__PURE__ */ __name((request, env) => payCheckout(request, env), "GET /api/pay/checkout"),
  "GET /api/pay/return": /* @__PURE__ */ __name((request, env) => payReturn(request, env), "GET /api/pay/return"),
  "POST /api/pay/webhook": /* @__PURE__ */ __name((request, env) => payWebhook(request, env), "POST /api/pay/webhook"),
  "GET /api/pay/portal": /* @__PURE__ */ __name((request, env) => payPortal(request, env), "GET /api/pay/portal"),
  "GET /api/pay/status": /* @__PURE__ */ __name((request, env) => payStatus(env), "GET /api/pay/status"),
  "POST /api/translate": /* @__PURE__ */ __name((request, env) => handleTranslate(request, env), "POST /api/translate"),
  "POST /api/_site/contact": /* @__PURE__ */ __name((request, env) => siteContact(request, env), "POST /api/_site/contact"),
  "POST /api/_site/events": /* @__PURE__ */ __name((request, env) => siteEvents(request, env), "POST /api/_site/events")
};
async function handleApi(request, env) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  const route = ROUTES[`${request.method} ${path}`];
  if (!route) return json2({ error: "not_found" }, 404);
  try {
    return await route(request, env);
  } catch (error) {
    console.error(`api_error:${path}:${String(error)}`);
    return json2({ error: "internal_error" }, 500);
  }
}
__name(handleApi, "handleApi");
function jsonWithCookies(data, cookies) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: appendCookies(
      { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      cookies
    )
  });
}
__name(jsonWithCookies, "jsonWithCookies");

// worker.mjs
var cspManifestCache = /* @__PURE__ */ new WeakMap();
var MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com",
  "https://*.googletagmanager.com",
  "https://www.google-analytics.com",
  "https://*.google-analytics.com",
  "https://www.clarity.ms",
  "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io"
];
var MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com",
  "https://www.google.com",
  "https://cloudflareinsights.com"
];
function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = /* @__PURE__ */ __name((name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name), "named");
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...kept.length || added.length ? [...kept, ...added] : ["'none'"]].join(" ");
  }
  return parts.join("; ");
}
__name(withMeasurementHosts, "withMeasurementHosts");
function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl)).then(async (response) => {
      if (!response.ok) throw new Error(`status_${response.status}`);
      const manifest = await response.json();
      if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
        throw new Error("malformed_manifest");
      }
      return manifest;
    }).catch((error) => {
      console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
      return null;
    });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}
__name(loadCspManifest, "loadCspManifest");
function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}
__name(cspRouteKey, "cspRouteKey");
function referrerPolicyFor(requestUrl) {
  let host = "";
  try {
    host = new URL(requestUrl).hostname.toLowerCase();
  } catch {
    return "same-origin";
  }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}
__name(referrerPolicyFor, "referrerPolicyFor");
function httpsRedirectFor(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}
__name(httpsRedirectFor, "httpsRedirectFor");
function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}
__name(httpsRedirectStatus, "httpsRedirectStatus");
function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}
__name(permanentRedirectStatus, "permanentRedirectStatus");
function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}
__name(cacheControlFor, "cacheControlFor");
function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try {
    site = new URL(env.NEXT_PUBLIC_SITE_URL);
  } catch {
    return null;
  }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" || !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) || /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) || /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}
__name(publicHostRedirect, "publicHostRedirect");
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search || request.headers.has("Authorization") || request.headers.has("Range") || !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) && !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "public, max-age=2592000, immutable",
        "X-Shipsite-Style": "1"
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {
      }));
    }
  } catch {
  }
  return response;
}
__name(retainedStyle, "retainedStyle");
var worker_default = {
  async fetch(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600", ...env.SHIPSITE_ENVIRONMENT === "preview" ? { "X-Robots-Tag": "noindex, nofollow" } : {} } });
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    const response = new URL(request.url).pathname.startsWith("/api/") ? await handleApi(request, env, ctx) : await retainedStyle(request, await env.ASSETS.fetch(request), env, ctx);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    if (preview) headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} \u2014 withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if (/(^|;)\s*(connect-src|script-src|default-src)\s/i.test(policy) && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      headers.set("Content-Security-Policy", withMeasurementHosts(policy, Array.isArray(manifest?.hosts) ? manifest.hosts : []));
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  }
};
export {
  cacheControlFor,
  cspRouteKey,
  worker_default as default,
  httpsRedirectFor,
  httpsRedirectStatus,
  permanentRedirectStatus,
  publicHostRedirect,
  referrerPolicyFor,
  withMeasurementHosts
};
//# sourceMappingURL=worker.js.map
