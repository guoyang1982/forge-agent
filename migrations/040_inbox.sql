CREATE TABLE inbox_items (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  read_at TEXT
);

CREATE INDEX idx_inbox_items_unread ON inbox_items (read_at, updated_at);
CREATE INDEX idx_inbox_items_session_kind ON inbox_items (session_id, kind, read_at);
