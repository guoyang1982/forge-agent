-- A work item may follow its own flow (e.g. a small change in a full-lifecycle project).
-- NULL keeps the project's flow.
ALTER TABLE company_work_items ADD COLUMN flow_id TEXT;
