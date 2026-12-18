-- Multi-employee gatherings: shared transcript, round-robin talk, no work runs.

CREATE TABLE company_gatherings (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  place TEXT NOT NULL CHECK (place IN ('meeting_room', 'tea_room')),
  topic_mode TEXT NOT NULL CHECK (topic_mode IN ('fixed', 'open')),
  topic TEXT NOT NULL,
  host_kind TEXT NOT NULL CHECK (host_kind IN ('human', 'employee')),
  host_id TEXT NOT NULL,
  participant_ids_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('live', 'paused', 'done')),
  max_rounds INTEGER NOT NULL,
  round_count INTEGER NOT NULL DEFAULT 0,
  outcome_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_company_gatherings_company ON company_gatherings (company_id, updated_at);

CREATE TABLE company_gathering_turns (
  id TEXT PRIMARY KEY,
  gathering_id TEXT NOT NULL REFERENCES company_gatherings(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  round INTEGER NOT NULL,
  speaker_kind TEXT NOT NULL CHECK (speaker_kind IN ('human', 'employee', 'system')),
  speaker_id TEXT NOT NULL,
  speaker_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_company_gathering_turns_gathering ON company_gathering_turns (gathering_id, round, created_at);
