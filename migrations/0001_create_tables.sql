-- Bilingual Subtitle Merger — D1 schema (applies to preview and production DB).
-- Sessions/users back Google sign-in; pay tables hold orders and the plan catalog;
-- shipsite_contact_messages stores contact-form messages (owner-accounts.md shape);
-- rate_limits throttles the contact endpoint. No analytics table: events are aggregate.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  picture TEXT,
  google_sub TEXT UNIQUE,
  plan TEXT NOT NULL DEFAULT 'free',
  subscription_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pay_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  session_hint TEXT,
  tier_id TEXT NOT NULL,
  period TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_order_id TEXT,
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'pending',
  payload TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_pay_orders_provider ON pay_orders(provider, provider_order_id);

CREATE TABLE IF NOT EXISTS pay_plans (
  tier_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_usd REAL,
  period TEXT,
  intro_price_usd REAL,
  intro_periods INTEGER,
  pair_limit INTEGER NOT NULL,
  file_mb_limit INTEGER NOT NULL,
  cue_limit INTEGER NOT NULL,
  highlights TEXT,
  provider_product_id TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- Plan catalog rows (prices stay dormant: publicSalesAllowed is false in site-config).
INSERT INTO pay_plans (tier_id, name, price_usd, period, intro_price_usd, intro_periods, pair_limit, file_mb_limit, cue_limit, highlights, sort)
VALUES
  ('free', 'Free', 0, NULL, NULL, NULL, 1, 4, 12000, '["One pair per merge","Up to 4 MB per file","Up to 12,000 cues per track","SRT and ASS output"]', 0),
  ('pro', 'Pro', 5, 'monthly', 1, 1, 100, 25, 80000, '["100 pairs per merge","Up to 25 MB per file","Up to 80,000 cues per track"]', 1),
  ('pro-annual', 'Pro (yearly)', 59, 'yearly', NULL, NULL, 100, 25, 80000, '["100 pairs per merge","Up to 25 MB per file","Up to 80,000 cues per track","One payment covers twelve months"]', 2),
  ('lifetime', 'Lifetime', 99, NULL, NULL, NULL, 100, 25, 80000, '["Pro limits forever","100 pairs per merge","Up to 25 MB per file","Up to 80,000 cues per track","One payment, no renewal"]', 3)
ON CONFLICT(tier_id) DO NOTHING;
