-- shipsite_events: the site's aggregate page and funnel events (owner-accounts.md,
-- Analytics). Aggregate mode carries no identifiers: sid stays empty unless the
-- visitor consents to session measurement. No automatic deletion here — the
-- 90-day cleanup is a separate, owner-consented job, never part of setup.

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred ON shipsite_events(occurred_at);
