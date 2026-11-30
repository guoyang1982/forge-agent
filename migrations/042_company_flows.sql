CREATE TABLE company_flows (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  name TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_company_flows_company ON company_flows (company_id);

ALTER TABLE company_projects ADD COLUMN flow_id TEXT;
ALTER TABLE company_work_items ADD COLUMN flow_step_id TEXT;
ALTER TABLE company_work_items ADD COLUMN flow_step_seq INTEGER NOT NULL DEFAULT 0;
ALTER TABLE company_run_links ADD COLUMN flow_step_seq INTEGER;

CREATE TABLE company_flow_events (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company_companies(id),
  work_item_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  from_step_id TEXT,
  to_step_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  cause TEXT NOT NULL,
  reason TEXT,
  assignee_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_company_flow_events_item ON company_flow_events (work_item_id, seq);
