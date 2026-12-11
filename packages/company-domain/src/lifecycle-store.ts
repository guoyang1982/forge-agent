import type Database from "better-sqlite3";
import type { Clock } from "./clock.js";
import { newCompanyId } from "./ids.js";

/**
 * waiting: handed in, needs your confirmation. accepted: confirmed.
 * returned: sent back with a reason; the redo is a new version.
 * delivered: handed in by a step that needs no confirmation.
 */
export type StepOutputStatus = "waiting" | "accepted" | "returned" | "delivered";
export type StepOutputSource = "research_report" | "artifact" | "run" | "decision" | "manual";

export type StepOutput = {
  id: string;
  workItemId: string;
  stepId: string;
  stepSeq: number;
  version: number;
  status: StepOutputStatus;
  title: string;
  bodyMd: string;
  sourceKind: StepOutputSource;
  sourceRef: string | null;
  returnReason: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type MaterialKind = "file" | "link" | "note";

export type WorkMaterial = {
  id: string;
  workItemId: string;
  kind: MaterialKind;
  name: string;
  addedByKind: "human" | "employee";
  addedBy: string;
  stepId: string | null;
  createdAt: string;
};

export class LifecycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LifecycleError";
  }
}

const MAX_TITLE = 200;
const MAX_BODY = 200_000;
const MAX_REASON = 2_000;
const MAX_MATERIAL = 500;
const MAX_MATERIALS_PER_ITEM = 50;
const MATERIAL_KINDS: readonly MaterialKind[] = ["file", "link", "note"];

const OUTPUT_COLUMNS = `id, work_item_id AS workItemId, step_id AS stepId, step_seq AS stepSeq, version, status,
  title, body_md AS bodyMd, source_kind AS sourceKind, source_ref AS sourceRef,
  return_reason AS returnReason, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt`;

const MATERIAL_COLUMNS = `id, work_item_id AS workItemId, kind, name, added_by_kind AS addedByKind,
  added_by AS addedBy, step_id AS stepId, created_at AS createdAt`;

/** Step outputs and materials of work items, always scoped to the item's company. */
export class LifecycleStore {
  constructor(
    private readonly db: Database.Database,
    private readonly clock: Clock,
  ) {}

  /** Hand in a step's output. A previous version that is still waiting is superseded as returned. */
  addOutput(input: {
    companyId: string;
    workItemId: string;
    stepId: string;
    stepSeq: number;
    status: Extract<StepOutputStatus, "waiting" | "accepted" | "delivered">;
    title: string;
    bodyMd: string;
    sourceKind: StepOutputSource;
    sourceRef?: string | null;
    createdBy: string;
  }): StepOutput {
    this.requireItem(input.companyId, input.workItemId);
    const title = String(input.title ?? "").trim();
    if (!title || title.length > MAX_TITLE) throw new LifecycleError(`title must be 1-${MAX_TITLE} characters`);
    const body = String(input.bodyMd ?? "");
    if (body.length > MAX_BODY) throw new LifecycleError(`output exceeds ${MAX_BODY} characters`);
    return this.db.transaction(() => {
      const now = this.clock.now();
      const last = this.latest(input.workItemId, input.stepId);
      if (last?.status === "waiting") {
        this.db
          .prepare(`UPDATE company_step_outputs SET status = 'returned', updated_at = ? WHERE id = ?`)
          .run(now, last.id);
      }
      const id = newCompanyId("output");
      this.db
        .prepare(
          `INSERT INTO company_step_outputs
            (id, company_id, work_item_id, step_id, step_seq, version, status, title, body_md,
             source_kind, source_ref, return_reason, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        )
        .run(
          id,
          input.companyId,
          input.workItemId,
          input.stepId,
          input.stepSeq,
          (last?.version ?? 0) + 1,
          input.status,
          title,
          body,
          input.sourceKind,
          input.sourceRef ?? null,
          input.createdBy,
          now,
          now,
        );
      return this.getOutput(id);
    })();
  }

  /**
   * Small in-place edit of the waiting version (owner polish before confirm).
   * Does not bump version or mark the prior text as returned — use returnOutput
   * when the employee should rewrite from a new brief.
   */
  reviseWaitingOutput(workItemId: string, stepId: string, bodyMd: string): StepOutput {
    const last = this.latest(workItemId, stepId);
    if (!last || last.status !== "waiting") {
      throw new LifecycleError("没有待确认的产出物可编辑");
    }
    const body = String(bodyMd ?? "");
    if (!body.trim()) throw new LifecycleError("正文不能为空");
    if (body.length > MAX_BODY) throw new LifecycleError(`output exceeds ${MAX_BODY} characters`);
    const now = this.clock.now();
    this.db
      .prepare(
        `UPDATE company_step_outputs
         SET body_md = ?, source_kind = 'manual', updated_at = ?
         WHERE id = ?`,
      )
      .run(body, now, last.id);
    return this.getOutput(last.id);
  }

  /** Confirm the waiting version of a step. */
  acceptOutput(workItemId: string, stepId: string): StepOutput {
    const last = this.latest(workItemId, stepId);
    if (!last || last.status !== "waiting") throw new LifecycleError("nothing is waiting for confirmation in this step");
    this.db
      .prepare(`UPDATE company_step_outputs SET status = 'accepted', updated_at = ? WHERE id = ?`)
      .run(this.clock.now(), last.id);
    return this.getOutput(last.id);
  }

  /**
   * Accept the waiting version as a checkpoint and keep working in the same step
   * (e.g. style chosen → build interactive prototype). Stores the continue note in
   * return_reason so the next run can read it; this is not a reject.
   */
  continueWaitingOutput(workItemId: string, stepId: string, reason: string): StepOutput {
    const last = this.latest(workItemId, stepId);
    if (!last || last.status !== "waiting") {
      throw new LifecycleError("没有待确认的产出物可继续");
    }
    const clean = String(reason ?? "").trim().slice(0, MAX_REASON);
    if (!clean) throw new LifecycleError("继续要写明你的选择");
    this.db
      .prepare(
        `UPDATE company_step_outputs
         SET status = 'accepted', return_reason = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(clean, this.clock.now(), last.id);
    return this.getOutput(last.id);
  }

  /** Send the latest version back with a reason; the next handed-in version gets version + 1. */
  returnOutput(workItemId: string, stepId: string, reason: string): StepOutput | null {
    const last = this.latest(workItemId, stepId);
    if (!last) return null;
    const clean = String(reason ?? "").trim().slice(0, MAX_REASON) || null;
    this.db
      .prepare(`UPDATE company_step_outputs SET status = 'returned', return_reason = ?, updated_at = ? WHERE id = ?`)
      .run(clean, this.clock.now(), last.id);
    return this.getOutput(last.id);
  }

  latest(workItemId: string, stepId: string): StepOutput | null {
    return (
      (this.db
        .prepare(
          `SELECT ${OUTPUT_COLUMNS} FROM company_step_outputs
           WHERE work_item_id = ? AND step_id = ? ORDER BY version DESC LIMIT 1`,
        )
        .get(workItemId, stepId) as StepOutput | undefined) ?? null
    );
  }

  /** Every version of every step, oldest first. */
  listOutputs(workItemId: string): StepOutput[] {
    return this.db
      .prepare(`SELECT ${OUTPUT_COLUMNS} FROM company_step_outputs WHERE work_item_id = ? ORDER BY created_at, rowid`)
      .all(workItemId) as StepOutput[];
  }

  addMaterial(input: {
    companyId: string;
    workItemId: string;
    kind: MaterialKind;
    name: string;
    addedByKind: "human" | "employee";
    addedBy: string;
    stepId?: string | null;
  }): WorkMaterial {
    this.requireItem(input.companyId, input.workItemId);
    if (!MATERIAL_KINDS.includes(input.kind)) throw new LifecycleError("material kind must be file, link or note");
    const name = String(input.name ?? "").trim();
    if (!name || name.length > MAX_MATERIAL) throw new LifecycleError(`material must be 1-${MAX_MATERIAL} characters`);
    const count = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM company_work_materials WHERE work_item_id = ?`).get(input.workItemId) as {
        n: number;
      }
    ).n;
    if (count >= MAX_MATERIALS_PER_ITEM) throw new LifecycleError(`a work item holds at most ${MAX_MATERIALS_PER_ITEM} materials`);
    const id = newCompanyId("material");
    this.db
      .prepare(
        `INSERT INTO company_work_materials (id, company_id, work_item_id, kind, name, added_by_kind, added_by, step_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.companyId, input.workItemId, input.kind, name, input.addedByKind, input.addedBy, input.stepId ?? null, this.clock.now());
    return this.db.prepare(`SELECT ${MATERIAL_COLUMNS} FROM company_work_materials WHERE id = ?`).get(id) as WorkMaterial;
  }

  /** Remove a material; the companyId must own it. */
  removeMaterial(companyId: string, materialId: string): void {
    const result = this.db
      .prepare(`DELETE FROM company_work_materials WHERE id = ? AND company_id = ?`)
      .run(materialId, companyId);
    if (!result.changes) throw new LifecycleError("material not found");
  }

  listMaterials(workItemId: string): WorkMaterial[] {
    return this.db
      .prepare(`SELECT ${MATERIAL_COLUMNS} FROM company_work_materials WHERE work_item_id = ? ORDER BY created_at, rowid`)
      .all(workItemId) as WorkMaterial[];
  }

  private getOutput(id: string): StepOutput {
    return this.db.prepare(`SELECT ${OUTPUT_COLUMNS} FROM company_step_outputs WHERE id = ?`).get(id) as StepOutput;
  }

  private requireItem(companyId: string, workItemId: string): void {
    const row = this.db
      .prepare(`SELECT 1 FROM company_work_items WHERE id = ? AND company_id = ?`)
      .get(workItemId, companyId);
    if (!row) throw new LifecycleError("work item not found");
  }
}
