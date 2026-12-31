CREATE TABLE IF NOT EXISTS ops_backlinks (
  url TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending',
  checked_at TEXT,
  http_status INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops_snapshots (
  source TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
