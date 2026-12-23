-- 0003: the monetization/1.3 catalog replaces the pre-order catalog. The merge
-- itself is free and unlimited in count (50 MB per track, on the device); the
-- paid tiers sell AI translation (Gemini Flash on the owner's key). No cue
-- limit: the contract fixes none, so cue_limit is 0 = "not limited".
DELETE FROM pay_plans WHERE tier_id NOT IN ('free','translator','translator-annual','studio','studio-annual','pack-10');
INSERT INTO pay_plans (tier_id, name, price_usd, period, intro_price_usd, intro_periods, pair_limit, file_mb_limit, cue_limit, highlights, sort) VALUES
  ('free', 'Free', 0, NULL, NULL, NULL, 0, 50, 0, '["Merge two subtitle files into one bilingual file, entirely in your browser","Overlap-based cue alignment with a line-by-line pairing preview","No watermark, no sign-in, files never leave your device"]', 0),
  ('translator', 'Translator', 6.99, 'month', 3.99, 1, 0, 50, 0, '["30 AI translations a month: hand it one file, get the second language generated, then merged","Line-by-line editing of the AI translation before the merge","Bilingual SRT/VTT export, watermark-free"]', 1),
  ('translator-annual', 'Translator yearly', 69, 'year', NULL, NULL, 0, 50, 0, '["The same 30 AI translations a month, two months cheaper than paying monthly","Line-by-line editing before the merge","Bilingual SRT/VTT export, watermark-free"]', 2),
  ('studio', 'Studio', 14.99, 'month', NULL, NULL, 0, 100, 0, '["120 AI translations a month with 100 MB files","Batch translate and merge up to 20 files in one run","Everything in Translator"]', 3),
  ('studio-annual', 'Studio yearly', 149, 'year', NULL, NULL, 0, 100, 0, '["110 AI translations a month with 100 MB files","Batch translate and merge up to 20 files in one run","Everything in Translator"]', 4),
  ('pack-10', '10-File Pack', 7, NULL, NULL, NULL, 0, 50, 0, '["10 AI translations that never expire","Nothing renews — one payment","Everything in Free, plus the generated second language"]', 5)
ON CONFLICT(tier_id) DO UPDATE SET
  name = excluded.name,
  price_usd = excluded.price_usd,
  period = excluded.period,
  intro_price_usd = excluded.intro_price_usd,
  intro_periods = excluded.intro_periods,
  pair_limit = excluded.pair_limit,
  file_mb_limit = excluded.file_mb_limit,
  cue_limit = excluded.cue_limit,
  highlights = excluded.highlights,
  sort = excluded.sort;

-- Quota storage for the metered translation lane (the contract's
-- implementation requirement: the server checks the plan and decrements
-- before any provider call).
CREATE TABLE IF NOT EXISTS translation_usage (
  user_id TEXT NOT NULL,
  period TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period)
);
CREATE TABLE IF NOT EXISTS pack_credits (
  user_id TEXT PRIMARY KEY,
  remaining INTEGER NOT NULL DEFAULT 0
);
