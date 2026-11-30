import type Database from "better-sqlite3";
import type { Clock } from "./clock.js";

/**
 * Who among the digital employees may hand work to, @mention or route to an
 * employee. The human owner is not an employee and is never restricted here.
 * - anyone: every active employee (default)
 * - department: employees in the same department
 * - managers: employees above them in the reporting chain
 */
export type EmployeeAccessMode = "anyone" | "department" | "managers";

const MODES: ReadonlySet<string> = new Set(["anyone", "department", "managers"]);
const MAX_CHAIN = 20;

export function getEmployeeAccess(db: Database.Database, companyId: string, employeeId: string): EmployeeAccessMode {
  const row = db
    .prepare(`SELECT mode FROM company_employee_access WHERE company_id = ? AND employee_id = ?`)
    .get(companyId, employeeId) as { mode: EmployeeAccessMode } | undefined;
  return row?.mode ?? "anyone";
}

export function setEmployeeAccess(
  db: Database.Database,
  clock: Clock,
  input: { companyId: string; employeeId: string; mode: string },
): EmployeeAccessMode {
  if (!MODES.has(input.mode)) throw new Error("access mode must be anyone, department or managers");
  const exists = db
    .prepare(`SELECT 1 FROM company_employments WHERE company_id = ? AND employee_id = ?`)
    .get(input.companyId, input.employeeId);
  if (!exists) throw new Error("employee not found");
  db.prepare(
    `INSERT INTO company_employee_access (company_id, employee_id, mode, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (company_id, employee_id) DO UPDATE SET mode = excluded.mode, updated_at = excluded.updated_at`,
  ).run(input.companyId, input.employeeId, input.mode, clock.now());
  return input.mode as EmployeeAccessMode;
}

function departmentOf(db: Database.Database, companyId: string, employeeId: string): string | null {
  const row = db
    .prepare(
      `SELECT p.department_id AS departmentId FROM company_employments e
       JOIN company_positions p ON p.id = e.position_id AND p.company_id = e.company_id
       WHERE e.company_id = ? AND e.employee_id = ? AND e.status = 'active'
       ORDER BY e.created_at DESC LIMIT 1`,
    )
    .get(companyId, employeeId) as { departmentId: string } | undefined;
  return row?.departmentId ?? null;
}

function managersOf(db: Database.Database, companyId: string, employeeId: string): Set<string> {
  const chain = new Set<string>();
  let current = employeeId;
  for (let depth = 0; depth < MAX_CHAIN; depth += 1) {
    const row = db
      .prepare(
        `SELECT manager_employee_id AS managerId FROM company_reporting_lines
         WHERE company_id = ? AND employee_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(companyId, current) as { managerId: string } | undefined;
    if (!row || chain.has(row.managerId)) break;
    chain.add(row.managerId);
    current = row.managerId;
  }
  return chain;
}

/** Null when allowed; otherwise a reason to show. `actorEmployeeId` null means the human owner. */
export function employeeAccessDenial(
  db: Database.Database,
  companyId: string,
  targetId: string,
  actorEmployeeId: string | null,
): string | null {
  if (!actorEmployeeId || actorEmployeeId === targetId) return null;
  const mode = getEmployeeAccess(db, companyId, targetId);
  if (mode === "anyone") return null;
  if (mode === "department") {
    const target = departmentOf(db, companyId, targetId);
    return target && target === departmentOf(db, companyId, actorEmployeeId)
      ? null
      : "employee only accepts work from their own department";
  }
  return managersOf(db, companyId, targetId).has(actorEmployeeId)
    ? null
    : "employee only accepts work from their managers";
}
