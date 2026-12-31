import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { applyPaymentEvent, paymentEvent } from "../backend/waffo-events.mjs";

function database() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, plan TEXT, subscription_active INTEGER);
    CREATE TABLE pay_orders(id TEXT PRIMARY KEY,user_id TEXT,tier_id TEXT,status TEXT,provider TEXT,provider_order_id TEXT,updated_at TEXT);
    CREATE TABLE translation_grants(user_id TEXT PRIMARY KEY,total INTEGER,used INTEGER);
    INSERT INTO users VALUES ('u','free',0);
    INSERT INTO pay_orders VALUES ('p','u','pack-10','pending','waffo','cs_1',NULL);
    INSERT INTO pay_orders VALUES ('s','u','studio','pending','waffo','cs_2',NULL);`);
  const prepare = (statement) => ({
    bind(...args) {
      const normalized = statement.replace(new RegExp("[?]([0-9]+)", "g"), (_, n) => "$" + n);
      const params = Object.fromEntries(args.map((v, i) => ["$" + (i + 1), v]));
      const query = sql.prepare(normalized);
      return { first: async () => query.get(params), run: () => query.run(params) };
    },
  });
  return { sql, prepare, async batch(stmts) {
    sql.exec("BEGIN");
    try { for (const s of stmts) s.run(); sql.exec("COMMIT"); }
    catch (e) { sql.exec("ROLLBACK"); throw e; }
  } };
}
const event = (type, externalId, orderId) => ({
  eventType: type, storeId: "STO_test", mode: "prod",
  data: { orderMerchantExternalId: externalId, orderId },
});

test("rejects other stores and environments", () => {
  assert.equal(paymentEvent(event("order.completed", "p", "ORD_1"), "STO_other", true), null);
  assert.equal(paymentEvent(event("order.completed", "p", "ORD_1"), "STO_test", false), null);
});
test("grants a pack once and reverses it once", async () => {
  const db = database();
  const paid = event("order.completed", "p", "ORD_1");
  await applyPaymentEvent(db, paid, "STO_test", true);
  await applyPaymentEvent(db, paid, "STO_test", true);
  assert.equal(db.sql.prepare("SELECT total FROM translation_grants").get().total, 10);
  assert.equal(db.sql.prepare("SELECT plan FROM users").get().plan, "pack-10");
  const refund = event("refund.succeeded", "p", "ORD_1");
  await applyPaymentEvent(db, refund, "STO_test", true);
  await applyPaymentEvent(db, refund, "STO_test", true);
  assert.equal(db.sql.prepare("SELECT total FROM translation_grants").get().total, 0);
  db.sql.close();
});
test("activates and cancels a subscription by merchant order reference", async () => {
  const db = database();
  await applyPaymentEvent(db, event("subscription.activated", "s", "ORD_2"), "STO_test", true);
  assert.equal(db.sql.prepare("SELECT plan FROM users").get().plan, "studio");
  await applyPaymentEvent(db, event("subscription.canceled", "", "ORD_2"), "STO_test", true);
  assert.equal(db.sql.prepare("SELECT plan FROM users").get().plan, "free");
  db.sql.close();
});
