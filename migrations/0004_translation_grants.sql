-- 0004: one-time translation packs (pack-10) keep their own grant totals,
-- separate from the monthly translation_usage rows: total never changes
-- (10), used only ever counts successful translations.
CREATE TABLE IF NOT EXISTS translation_grants (
  user_id TEXT PRIMARY KEY,
  total INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
