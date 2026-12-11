import type Database from "better-sqlite3";

export type EmployeeScorecard = {
  employeeId: string;
  runs: number;
  succeeded: number;
  /** Failed or cancelled runs. */
  failed: number;
  active: number;
  /** succeeded / (succeeded + failed); null until a run finished. */
  successRate: number | null;
  approved: number;
  rejected: number;
  /** rejected / (approved + rejected) over decisions on this employee's work; null without decisions. */
  reworkRate: number | null;
  /** Recorded model usage, in minor units of `currency`. */
  costMinor: number;
  currency: string | null;
  /** costMinor / finished runs; null when nothing finished. */
  avgCostMinor: number | null;
};

const FINISHED_OK = new Set(["succeeded"]);
const FINISHED_BAD = new Set(["failed", "cancelled", "uncertain", "dead_letter"]);

/**
 * Per-employee delivery quality. A run belongs to the employee who requested
 * it; an approval decision counts for whoever ran the item's latest run before
 * it. In a flow, pass/reject credit the last assignee of the step that was
 * accepted or returned to — not the reviewer who clicked.
 */
export function buildEmployeeScorecards(db: Database.Database, companyId: string): EmployeeScorecard[] {
  const runs = db
    .prepare(
      `SELECT l.run_id AS runId, l.work_item_id AS workItemId, l.created_at AS linkedAt, l.rowid AS seq,
              r.state AS state, json_extract(r.requested_by_json, '$.id') AS employeeId
       FROM company_run_links l JOIN core_runs r ON r.id = l.run_id
       WHERE l.company_id = ? AND TRIM(l.run_id) <> ''`,
    )
    .all(companyId) as Array<{ runId: string; workItemId: string; linkedAt: string; seq: number; state: string; employeeId: string | null }>;
  const costs = new Map<string, { amount: number; currency: string }>();
  const costRows = db
    .prepare(
      `SELECT u.run_id AS runId, SUM(u.amount_minor) AS amount, MIN(u.currency) AS currency
       FROM core_usage_entries u JOIN company_run_links l ON l.run_id = u.run_id
       WHERE l.company_id = ? GROUP BY u.run_id`,
    )
    .all(companyId) as Array<{ runId: string; amount: number; currency: string }>;
  for (const row of costRows) costs.set(row.runId, { amount: row.amount, currency: row.currency });
  const decisions = db
    .prepare(
      `SELECT work_item_id AS workItemId, decision, created_at AS decidedAt, run_id AS runId
       FROM company_decisions WHERE company_id = ?`,
    )
    .all(companyId) as Array<{ workItemId: string; decision: string; decidedAt: string; runId: string | null }>;
  const runById = new Map(runs.map((run) => [run.runId, run]));

  const cards = new Map<string, EmployeeScorecard>();
  const card = (employeeId: string) => {
    let entry = cards.get(employeeId);
    if (!entry) {
      entry = {
        employeeId,
        runs: 0,
        succeeded: 0,
        failed: 0,
        active: 0,
        successRate: null,
        approved: 0,
        rejected: 0,
        reworkRate: null,
        costMinor: 0,
        currency: null,
        avgCostMinor: null,
      };
      cards.set(employeeId, entry);
    }
    return entry;
  };
  for (const run of runs) {
    if (!run.employeeId) continue;
    const entry = card(run.employeeId);
    entry.runs += 1;
    if (FINISHED_OK.has(run.state)) entry.succeeded += 1;
    else if (FINISHED_BAD.has(run.state)) entry.failed += 1;
    else entry.active += 1;
    const cost = costs.get(run.runId);
    if (cost) {
      entry.costMinor += cost.amount;
      entry.currency ??= cost.currency;
    }
  }
  const byItem = new Map<string, typeof runs>();
  for (const run of runs) {
    const list = byItem.get(run.workItemId) ?? [];
    list.push(run);
    byItem.set(run.workItemId, list);
  }
  const flowEvents = db
    .prepare(
      `SELECT work_item_id AS workItemId, from_step_id AS fromStepId, to_step_id AS toStepId,
              cause, assignee_id AS assigneeId, seq
       FROM company_flow_events WHERE company_id = ? ORDER BY work_item_id, seq, created_at, rowid`,
    )
    .all(companyId) as Array<{
      workItemId: string;
      fromStepId: string | null;
      toStepId: string;
      cause: string;
      assigneeId: string | null;
      seq: number;
    }>;
  const flowItems = new Set(flowEvents.map((event) => event.workItemId));
  const lastInStep = new Map<string, string>();
  for (const event of flowEvents) {
    const toKey = `${event.workItemId}:${event.toStepId}`;
    // Reject returns to a step → blame that step's last assignee.
    if (event.cause === "reject") {
      const blamed = lastInStep.get(toKey);
      if (blamed) card(blamed).rejected += 1;
    }
    // Pass leaves a step → credit that step's last assignee (not the next owner).
    if (event.cause === "pass" && event.fromStepId) {
      const credited = lastInStep.get(`${event.workItemId}:${event.fromStepId}`);
      if (credited) card(credited).approved += 1;
    }
    if (event.assigneeId) lastInStep.set(toKey, event.assigneeId);
  }
  for (const decision of decisions) {
    // Flow items already scored via pass/reject events; avoid double-counting
    // when APPROVALS_DECIDE also writes a decision row.
    if (flowItems.has(decision.workItemId)) continue;
    if (decision.decision !== "approved" && decision.decision !== "rejected") continue;
    // Older decisions have no run id; fall back to the latest run before them.
    const owner = (decision.runId ? runById.get(decision.runId) : undefined) ?? (byItem.get(decision.workItemId) ?? [])
      .filter((run) => run.linkedAt <= decision.decidedAt && run.employeeId)
      .sort((a, b) => (a.linkedAt === b.linkedAt ? a.seq - b.seq : a.linkedAt < b.linkedAt ? -1 : 1))
      .at(-1);
    if (!owner?.employeeId) continue;
    const entry = card(owner.employeeId);
    if (decision.decision === "approved") entry.approved += 1;
    else entry.rejected += 1;
  }
  for (const entry of cards.values()) {
    const finished = entry.succeeded + entry.failed;
    entry.successRate = finished ? entry.succeeded / finished : null;
    const decided = entry.approved + entry.rejected;
    entry.reworkRate = decided ? entry.rejected / decided : null;
    entry.avgCostMinor = finished && entry.costMinor ? Math.round(entry.costMinor / finished) : null;
  }
  return [...cards.values()].sort((a, b) => b.runs - a.runs);
}
