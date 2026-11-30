-- What each flow step handed in, versioned: a returned draft keeps its row and the redo gets version + 1.
CREATE TABLE company_step_outputs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  work_item_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  step_seq INTEGER NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'accepted', 'returned', 'delivered')),
  title TEXT NOT NULL,
  body_md TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('research_report', 'artifact', 'run', 'decision', 'manual')),
  source_ref TEXT,
  return_reason TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (work_item_id, step_id, version)
);

CREATE INDEX idx_company_step_outputs_item ON company_step_outputs (work_item_id, step_id, version);

-- Files, links and notes handed to every later step of a work item.
CREATE TABLE company_work_materials (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  work_item_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('file', 'link', 'note')),
  name TEXT NOT NULL,
  added_by_kind TEXT NOT NULL CHECK (added_by_kind IN ('human', 'employee')),
  added_by TEXT NOT NULL,
  step_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_company_work_materials_item ON company_work_materials (work_item_id, created_at);

-- Steps the item skipped when it was registered (JSON array of step ids).
ALTER TABLE company_work_items ADD COLUMN flow_skipped_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE company_work_items ADD COLUMN paused_at TEXT;
