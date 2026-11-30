-- Set on subtasks split out of a department step: the parent's step seq they belong to.
ALTER TABLE company_work_items ADD COLUMN flow_split_seq INTEGER;
-- The run an approval decision was made on, for per-employee quality stats.
ALTER TABLE company_decisions ADD COLUMN run_id TEXT;

CREATE TABLE company_work_comments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  work_item_id TEXT NOT NULL,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('human', 'employee')),
  author_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'note', 'reply')),
  body TEXT NOT NULL,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  reply_to TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_company_work_comments_item ON company_work_comments (work_item_id, created_at);

-- Which other employees may hand work to, @mention or route to an employee. Absent row = anyone.
CREATE TABLE company_employee_access (
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  employee_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('anyone', 'department', 'managers')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (company_id, employee_id)
);
