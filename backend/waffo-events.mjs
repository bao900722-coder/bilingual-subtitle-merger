// The signed Waffo envelope carries the store and environment at the top level.
export function paymentEvent(event, storeId, production) {
  if (!storeId || event?.storeId !== storeId || event?.mode !== (production ? "prod" : "test")) return null;
  const type = String(event.eventType ?? "");
  if (!["order.completed", "subscription.activated", "subscription.canceled", "refund.succeeded"].includes(type)) return null;
  const data = event.data ?? {};
  const externalId = String(data.orderMerchantExternalId ?? data.orderMetadata?.siteOrderId ?? "");
  const orderId = String(data.orderId ?? "");
  if (!externalId && !orderId) return null;
  return { type, externalId, orderId };
}

export async function applyPaymentEvent(db, event, storeId, production) {
  const notice = paymentEvent(event, storeId, production);
  if (!notice) return;
  const row = await db.prepare(
    "SELECT id, user_id, tier_id, status FROM pay_orders WHERE provider = 'waffo' AND (id = NULLIF(?1, '') OR provider_order_id = NULLIF(?2, '')) LIMIT 1"
  ).bind(notice.externalId, notice.orderId).first();
  if (!row) return;
  const now = new Date().toISOString();
  if (notice.type === "order.completed" || notice.type === "subscription.activated") {
    if (row.status !== "pending") return;
    const grant = row.tier_id === "pack-10"
      ? db.prepare(`INSERT INTO translation_grants (user_id, total, used)
          SELECT ?1, 10, 0 WHERE EXISTS (SELECT 1 FROM pay_orders WHERE id = ?2 AND status = 'pending')
          ON CONFLICT(user_id) DO UPDATE SET total = total + 10`).bind(row.user_id, row.id)
      : db.prepare(`UPDATE users SET plan = ?1, subscription_active = 1
          WHERE id = ?2 AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?3 AND status = 'pending')`)
          .bind(row.tier_id, row.user_id, row.id);
    const statements = [];
    if (row.user_id) statements.push(grant);
    if (row.user_id && row.tier_id === "pack-10") statements.push(
      db.prepare("UPDATE users SET plan = 'pack-10' WHERE id = ?1 AND plan = 'free' AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?2 AND status = 'pending')")
        .bind(row.user_id, row.id)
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
        WHERE id = ?1 AND plan = ?2 AND EXISTS (SELECT 1 FROM pay_orders WHERE id = ?3 AND status = 'paid')`)
        .bind(row.user_id, row.tier_id, row.id));
    }
    if (notice.type === "refund.succeeded") statements.push(
      db.prepare("UPDATE pay_orders SET status = 'refunded', updated_at = ?2 WHERE id = ?1 AND status = 'paid'").bind(row.id, now)
    );
    if (statements.length) await db.batch(statements);
  }
}
