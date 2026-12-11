import type Database from "better-sqlite3";
import type { Clock } from "./clock.js";
import { newCompanyId } from "./ids.js";

export type EmployeeMemoryKind = "lesson" | "gate" | "standing";

export type EmployeeMemory = {
  id: string;
  companyId: string;
  employeeId: string;
  kind: EmployeeMemoryKind;
  content: string;
  evidenceRefs: string[];
  sourceWorkItemId?: string;
  createdAt: string;
};

export function rememberEmployeeMemory(
  db: Database.Database,
  clock: Clock,
  input: {
    companyId: string;
    employeeId: string;
    kind: EmployeeMemoryKind;
    content: string;
    evidenceRefs?: string[];
    sourceWorkItemId?: string;
  },
): EmployeeMemory {
  const content = input.content.trim();
  if (!content) {
    throw new Error("memory content is required");
  }
  const memory: EmployeeMemory = {
    id: newCompanyId("emp_mem"),
    companyId: input.companyId,
    employeeId: input.employeeId,
    kind: input.kind,
    content,
    evidenceRefs: [...(input.evidenceRefs || [])],
    ...(input.sourceWorkItemId ? { sourceWorkItemId: input.sourceWorkItemId } : {}),
    createdAt: clock.now(),
  };
  db.prepare(
    `INSERT INTO company_employee_memories
      (id, company_id, employee_id, kind, content, evidence_json,
        source_work_item_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    memory.id,
    memory.companyId,
    memory.employeeId,
    memory.kind,
    memory.content,
    JSON.stringify(memory.evidenceRefs),
    memory.sourceWorkItemId ?? null,
    memory.createdAt,
  );
  return memory;
}

const PRACTICE_MAX = 240;
const NOISE_PRACTICE = /^(通过|确认|同意|可以|好的|好|无|无补充|验收通过|ok|okay|lgtm|done|pass)$/i;

/** One reusable note: optional short context, then the actual correction or practice. */
export function practiceNote(contextLabel: string | undefined, reason: string): string {
  const reasonText = String(reason || "").trim().replace(/\s+/g, " ");
  if (!reasonText) return "";
  if (reasonText.startsWith("「")) return clipPractice(reasonText);
  const label = String(contextLabel || "").trim().replace(/\s+/g, " ").slice(0, 40);
  return clipPractice(label ? `「${label}」${reasonText}` : reasonText);
}

/**
 * Remember something this employee can apply next time.
 * A repeated correction becomes a standing rule so it is not pushed out by newer notes.
 * Empty acknowledgements ("通过", "确认") are not stored.
 */
export function rememberEmployeePractice(
  db: Database.Database,
  clock: Clock,
  input: {
    companyId: string;
    employeeId: string;
    kind: "lesson" | "gate";
    content: string;
    evidenceRefs?: string[];
    sourceWorkItemId?: string;
  },
): EmployeeMemory | null {
  const content = clipPractice(input.content);
  if (!isUsablePractice(content)) return null;
  const key = practiceKey(content);
  const existing = recallEmployeeMemories(db, input.companyId, input.employeeId, 40)
    .find((row) => practiceKey(row.content) === key);
  if (existing) {
    // The same note showed up again: keep it as a standing rule instead of another log line.
    const kind: EmployeeMemoryKind = "standing";
    const createdAt = clock.now();
    db.prepare(
      `UPDATE company_employee_memories
       SET kind = ?, content = ?, created_at = ?
       WHERE id = ? AND company_id = ? AND employee_id = ?`,
    ).run(kind, content, createdAt, existing.id, input.companyId, input.employeeId);
    return { ...existing, kind, content, createdAt };
  }
  return rememberEmployeeMemory(db, clock, { ...input, content });
}

/** Standing rules first, then recent corrections, then practices that passed review. */
export function recallEmployeePractice(
  db: Database.Database,
  companyId: string,
  employeeId: string,
): string[] {
  const seen = new Set<string>();
  const unique = recallEmployeeMemories(db, companyId, employeeId, 40).filter((row) => {
    const key = practiceKey(row.content);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const take = (kind: EmployeeMemoryKind, limit: number) =>
    unique.filter((row) => row.kind === kind).slice(0, limit);
  return [
    ...take("standing", 4),
    ...take("gate", 4),
    ...take("lesson", 3),
  ].map(formatPracticeLine);
}

function formatPracticeLine(row: EmployeeMemory): string {
  const text = row.content.trim();
  if (row.kind === "standing") return `一直要遵守：${text}`;
  if (row.kind === "gate") return `不要再犯：${text}`;
  return `上次这样做通过了：${text}`;
}

function clipPractice(text: string): string {
  const one = text.trim().replace(/\s+/g, " ");
  if (one.length <= PRACTICE_MAX) return one;
  return `${one.slice(0, PRACTICE_MAX - 1)}…`;
}

function isUsablePractice(content: string): boolean {
  const body = content.replace(/^「[^」]{0,80}」/, "").trim();
  return body.length >= 2 && !NOISE_PRACTICE.test(body);
}

function practiceKey(content: string): string {
  return content
    .replace(/^「[^」]{0,80}」/, "")
    .replace(/\s+/g, "")
    .toLowerCase()
    .slice(0, 180);
}

export function recallEmployeeMemories(
  db: Database.Database,
  companyId: string,
  employeeId: string,
  limit = 5,
): EmployeeMemory[] {
  const rows = db
    .prepare(
      `SELECT id, company_id AS companyId, employee_id AS employeeId, kind,
        content, evidence_json AS evidenceJson,
        source_work_item_id AS sourceWorkItemId, created_at AS createdAt
      FROM company_employee_memories
      WHERE company_id = ? AND employee_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?`,
    )
    .all(companyId, employeeId, limit) as Array<{
    id: string;
    companyId: string;
    employeeId: string;
    kind: EmployeeMemoryKind;
    content: string;
    evidenceJson: string;
    sourceWorkItemId: string | null;
    createdAt: string;
  }>;
  return rows.map(mapMemoryRow);
}

export function listRecentEmployeeMemories(
  db: Database.Database,
  companyId: string,
  perEmployee = 5,
): Map<string, EmployeeMemory[]> {
  const rows = db
    .prepare(
      `SELECT id, company_id AS companyId, employee_id AS employeeId, kind,
        content, evidence_json AS evidenceJson,
        source_work_item_id AS sourceWorkItemId, created_at AS createdAt
      FROM company_employee_memories
      WHERE company_id = ?
      ORDER BY created_at DESC, id DESC`,
    )
    .all(companyId) as Array<{
    id: string;
    companyId: string;
    employeeId: string;
    kind: EmployeeMemoryKind;
    content: string;
    evidenceJson: string;
    sourceWorkItemId: string | null;
    createdAt: string;
  }>;
  const byEmployee = new Map<string, EmployeeMemory[]>();
  for (const row of rows) {
    const list = byEmployee.get(row.employeeId) || [];
    if (list.length >= perEmployee) continue;
    list.push(mapMemoryRow(row));
    byEmployee.set(row.employeeId, list);
  }
  return byEmployee;
}

function mapMemoryRow(row: {
  id: string;
  companyId: string;
  employeeId: string;
  kind: EmployeeMemoryKind;
  content: string;
  evidenceJson: string;
  sourceWorkItemId: string | null;
  createdAt: string;
}): EmployeeMemory {
  return {
    id: row.id,
    companyId: row.companyId,
    employeeId: row.employeeId,
    kind: row.kind,
    content: row.content,
    evidenceRefs: parseStringArray(row.evidenceJson),
    ...(row.sourceWorkItemId ? { sourceWorkItemId: row.sourceWorkItemId } : {}),
    createdAt: row.createdAt,
  };
}

function parseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}
