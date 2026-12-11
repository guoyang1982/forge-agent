import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { buildEmployeeScorecards } from "./employee-scorecard.js";

function emptyDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE company_run_links (
      run_id TEXT, work_item_id TEXT, company_id TEXT, created_at TEXT, rowid INTEGER PRIMARY KEY
    );
    CREATE TABLE core_runs (
      id TEXT PRIMARY KEY, state TEXT, requested_by_json TEXT
    );
    CREATE TABLE core_usage_entries (
      run_id TEXT, amount_minor INTEGER, currency TEXT
    );
    CREATE TABLE company_decisions (
      work_item_id TEXT, company_id TEXT, decision TEXT, created_at TEXT, run_id TEXT
    );
    CREATE TABLE company_flow_events (
      work_item_id TEXT, company_id TEXT, from_step_id TEXT, to_step_id TEXT,
      cause TEXT, assignee_id TEXT, seq INTEGER, created_at TEXT, rowid INTEGER PRIMARY KEY
    );
  `);
  return db;
}

describe("buildEmployeeScorecards", () => {
  it("credits flow pass to the leaving step's assignee and reject to the returned step", () => {
    const db = emptyDb();
    const companyId = "co1";
    const insert = db.prepare(
      `INSERT INTO company_flow_events
        (work_item_id, company_id, from_step_id, to_step_id, cause, assignee_id, seq, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    // enter UI → designer
    insert.run("w1", companyId, null, "ui", "start", "designer", 1, "2026-01-01T00:00:00Z");
    // confirm UI → plan (designer gets approved)
    insert.run("w1", companyId, "ui", "plan", "pass", "pm", 2, "2026-01-01T01:00:00Z");
    // reject plan → ui (designer gets rejected)
    insert.run("w1", companyId, "plan", "ui", "reject", "designer", 3, "2026-01-01T02:00:00Z");
    // confirm UI again → plan
    insert.run("w1", companyId, "ui", "plan", "pass", "pm", 4, "2026-01-01T03:00:00Z");

    // Flow decision rows must not double-count.
    db.prepare(
      `INSERT INTO company_decisions (work_item_id, company_id, decision, created_at, run_id)
       VALUES ('w1', ?, 'approved', '2026-01-01T01:00:00Z', NULL)`,
    ).run(companyId);

    const cards = buildEmployeeScorecards(db, companyId);
    const designer = cards.find((c) => c.employeeId === "designer")!;
    const pm = cards.find((c) => c.employeeId === "pm");
    expect(designer).toMatchObject({ approved: 2, rejected: 1 });
    expect(designer.reworkRate).toBeCloseTo(1 / 3);
    expect(pm?.approved ?? 0).toBe(0);
  });
});
