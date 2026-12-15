import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import {
  persistWorkArtifactFile,
  type CompanyArtifactOptions,
} from "./artifact-files.js";
import type { Clock } from "./clock.js";
import {
  buildDemandDraftArtifacts,
  insertWorkArtifactRow,
} from "./demand-drafts.js";
import { newCompanyId } from "./ids.js";
import type {
  WorkArtifact,
  WorkItem,
  WorkItemType,
} from "./work-service.js";

type DraftKind = "spec" | "plan";

export class WorkGates {
  constructor(
    private readonly db: Database.Database,
    private readonly clock: Clock,
    private readonly artifactOptions?: CompanyArtifactOptions,
  ) {}

  upsertDraft(input: {
    workItemId: string;
    kind: DraftKind;
    content: string;
    actorId: string;
  }): WorkArtifact {
    const artifact = this.db.transaction(() => {
      const item = this.getWorkItem(input.workItemId);
      const now = this.clock.now();
      const contentHash = createHash("sha256")
        .update(input.content, "utf8")
        .digest("hex");
      const liveDraft = this.db
        .prepare(
          `SELECT id
          FROM company_work_artifacts
          WHERE work_item_id = ? AND kind = ? AND status = 'draft'
          ORDER BY version DESC
          LIMIT 1`,
        )
        .get(input.workItemId, input.kind) as { id: string } | undefined;

      if (liveDraft) {
        this.db
          .prepare(
            `UPDATE company_work_artifacts
            SET content = ?, content_hash = ?, updated_at = ?
            WHERE id = ?`,
          )
          .run(input.content, contentHash, now, liveDraft.id);
        return this.getArtifact(liveDraft.id);
      }

      const next = this.db
        .prepare(
          `SELECT COALESCE(MAX(version), 0) + 1 AS version
          FROM company_work_artifacts
          WHERE work_item_id = ? AND kind = ?`,
        )
        .get(input.workItemId, input.kind) as { version: number };
      const artifact: WorkArtifact = {
        id: newCompanyId("artifact"),
        companyId: item.companyId,
        workItemId: item.id,
        kind: input.kind,
        version: next.version,
        status: "draft",
        content: input.content,
        contentHash,
        workspacePath: null,
        acceptedAt: null,
        acceptedBy: null,
      };

      this.db
        .prepare(
          `INSERT INTO company_work_artifacts
            (id, company_id, work_item_id, kind, version, status, content,
              content_hash, workspace_path, accepted_at, accepted_by,
              created_at, updated_at)
          VALUES
            (@id, @companyId, @workItemId, @kind, @version, @status, @content,
              @contentHash, @workspacePath, @acceptedAt, @acceptedBy,
              @createdAt, @updatedAt)`,
        )
        .run({ ...artifact, createdAt: now, updatedAt: now });
      return artifact;
    })();
    const workspacePath = persistWorkArtifactFile(
      this.artifactOptions,
      artifact,
      this.db,
    );
    return workspacePath ? { ...artifact, workspacePath } : artifact;
  }

  acceptArtifact(input: {
    artifactId: string;
    actorId: string;
  }): WorkArtifact {
    const artifact = this.db.transaction(() => {
      const artifact = this.getArtifact(input.artifactId);
      if (artifact.status !== "draft") {
        throw new Error("artifact not draft");
      }
      const current = this.db
        .prepare(
          `SELECT id
          FROM company_work_artifacts
          WHERE work_item_id = ? AND kind = ?
          ORDER BY version DESC
          LIMIT 1`,
        )
        .get(artifact.workItemId, artifact.kind) as { id: string };
      if (current.id !== artifact.id) {
        throw new Error("artifact not current draft");
      }
      const now = this.clock.now();

      this.db
        .prepare(
          `UPDATE company_work_artifacts
          SET status = 'superseded', updated_at = ?
          WHERE work_item_id = ? AND kind = ? AND status = 'accepted'`,
        )
        .run(now, artifact.workItemId, artifact.kind);
      this.db
        .prepare(
          `UPDATE company_work_artifacts
          SET status = 'accepted', accepted_at = ?, accepted_by = ?,
            updated_at = ?
          WHERE id = ?`,
        )
        .run(now, input.actorId, now, artifact.id);

      return this.getArtifact(artifact.id);
    })();
    const workspacePath = persistWorkArtifactFile(
      this.artifactOptions,
      artifact,
      this.db,
    );
    return workspacePath ? { ...artifact, workspacePath } : artifact;
  }

  dispatch(input: {
    workItemId: string;
    assigneeId: string;
    actorId: string;
  }): WorkItem {
    return this.db.transaction(() => {
      this.requireAccepted(input.workItemId, "spec", "spec not accepted");
      this.db
        .prepare(
          `UPDATE company_work_items
          SET assignee_id = ?, state = 'ready', updated_at = ?
          WHERE id = ?`,
        )
        .run(input.assigneeId, this.clock.now(), input.workItemId);
      return this.getWorkItem(input.workItemId);
    })();
  }

  assertImplementationRunAllowed(workItemId: string): WorkArtifact {
    return this.requireAccepted(workItemId, "plan", "plan not accepted");
  }

  /**
   * Anchor for linking a company run. Implementation (build/review) needs an
   * accepted plan; custom pre-plan steps (e.g. UI design) may link against an
   * accepted spec when no plan exists yet. A solo assignment has neither, and
   * runs from the brief (`allowBriefAnchor` returns null).
   */
  assertLinkedRunAllowed(
    workItemId: string,
    options?: { allowSpecAnchor?: boolean; allowBriefAnchor?: boolean },
  ): WorkArtifact | null {
    const plan = this.db
      .prepare(
        `SELECT id, company_id AS companyId, work_item_id AS workItemId,
          kind, version, status, content, content_hash AS contentHash,
          workspace_path AS workspacePath, accepted_at AS acceptedAt,
          accepted_by AS acceptedBy
        FROM company_work_artifacts
        WHERE work_item_id = ? AND kind = 'plan' AND status = 'accepted'
        ORDER BY version DESC
        LIMIT 1`,
      )
      .get(workItemId) as WorkArtifact | undefined;
    if (plan) return plan;
    if (options?.allowSpecAnchor) {
      const spec = this.db
        .prepare(
          `SELECT id, company_id AS companyId, work_item_id AS workItemId,
            kind, version, status, content, content_hash AS contentHash,
            workspace_path AS workspacePath, accepted_at AS acceptedAt,
            accepted_by AS acceptedBy
          FROM company_work_artifacts
          WHERE work_item_id = ? AND kind = 'spec' AND status = 'accepted'
          ORDER BY version DESC
          LIMIT 1`,
        )
        .get(workItemId) as WorkArtifact | undefined;
      if (spec) return spec;
      if (!options.allowBriefAnchor) throw new Error("spec not accepted");
    }
    if (options?.allowBriefAnchor) return null;
    throw new Error("plan not accepted");
  }

  linkRun(input: {
    workItemId: string;
    runId: string;
    planArtifactId: string | null;
  }): void {
    this.db.transaction(() => {
      const item = this.getWorkItem(input.workItemId);
      const placeholder = this.db
        .prepare(
          `SELECT id
          FROM company_run_links
          WHERE work_item_id = ? AND plan_artifact_id = ? AND run_id = ''
          ORDER BY created_at, id
          LIMIT 1`,
        )
        .get(input.workItemId, input.planArtifactId) as
        | { id: string }
        | undefined;

      // Remember which flow step instance the run belongs to, so a late result
      // cannot act on the item after it moved to another step.
      const stepSeq = this.flowStepSeq(input.workItemId);
      if (placeholder) {
        this.db
          .prepare(
            "UPDATE company_run_links SET run_id = ?, created_at = ?, flow_step_seq = ? WHERE id = ?",
          )
          .run(input.runId, this.clock.now(), stepSeq, placeholder.id);
      } else {
        this.db
          .prepare(
            `INSERT INTO company_run_links
              (id, company_id, work_item_id, run_id, plan_artifact_id, created_at, flow_step_seq)
            VALUES
              (@id, @companyId, @workItemId, @runId, @planArtifactId, @createdAt, @stepSeq)`,
          )
          .run({
            id: newCompanyId("run_link"),
            companyId: item.companyId,
            workItemId: input.workItemId,
            runId: input.runId,
            planArtifactId: input.planArtifactId,
            createdAt: this.clock.now(),
            stepSeq,
          });
      }

      if (input.runId.trim() !== "") {
        this.db
          .prepare(
            `UPDATE company_work_items
            SET state = 'in_progress', updated_at = ?
            WHERE id = ?`,
          )
          .run(this.clock.now(), input.workItemId);
      }
    })();
  }

  onRunTerminal(input: {
    runId: string;
    outcome: "succeeded" | "failed";
  }): void {
    const link = this.db
      .prepare(
        `SELECT work_item_id AS workItemId, flow_step_seq AS stepSeq
        FROM company_run_links
        WHERE run_id = ?
        ORDER BY created_at, rowid
        LIMIT 1`,
      )
      .get(input.runId) as { workItemId: string; stepSeq: number | null } | undefined;
    if (!link) return;
    if (this.isStaleForFlow(link.workItemId, link.stepSeq)) return;
    const latest = this.db
      .prepare(
        `SELECT run_id AS runId
        FROM company_run_links
        WHERE work_item_id = ? AND TRIM(run_id) <> ''
        ORDER BY created_at DESC, rowid DESC
        LIMIT 1`,
      )
      .get(link.workItemId) as { runId: string } | undefined;
    if (!latest || latest.runId !== input.runId) return;
    if (input.outcome === "succeeded" && this.hasBlockingFailedValidation(input.runId)) {
      this.failRun(link.workItemId, input.runId);
      return;
    }
    const nextState =
      input.outcome === "succeeded"
        ? (this.isEmployeeLoop(link.workItemId) ? "in_progress" : "waiting_approval")
        : "blocked";
    this.db
      .prepare(
        `UPDATE company_work_items
        SET state = ?, updated_at = ?
        WHERE id = ? AND state = 'in_progress'`,
      )
      .run(nextState, this.clock.now(), link.workItemId);
    this.recordSelfCheck(input.runId, input.outcome === "succeeded" ? "passed" : "failed");
    if (input.outcome === "succeeded") {
      this.recordProcessCheck(input.runId);
    }
    if (input.outcome === "failed") {
      this.openFixForRun(link.workItemId, input.runId);
    }
  }

  /** A recurring employee task stays open after each round instead of entering review. */
  private isEmployeeLoop(workItemId: string): boolean {
    const row = this.db
      .prepare(`SELECT expected_outcome AS expectedOutcome FROM company_work_items WHERE id = ?`)
      .get(workItemId) as { expectedOutcome?: string } | undefined;
    return String(row?.expectedOutcome || "").startsWith("循环");
  }

  /** Flow step seq recorded for a run (null for runs started outside a flow). */
  runStepSeq(runId: string): number | null {
    const row = this.db
      .prepare(`SELECT flow_step_seq AS stepSeq FROM company_run_links WHERE run_id = ? LIMIT 1`)
      .get(runId) as { stepSeq: number | null } | undefined;
    return row?.stepSeq ?? null;
  }

  private flowStepSeq(workItemId: string): number | null {
    const row = this.db
      .prepare(`SELECT flow_step_id AS stepId, flow_step_seq AS seq FROM company_work_items WHERE id = ?`)
      .get(workItemId) as { stepId: string | null; seq: number } | undefined;
    return row?.stepId ? row.seq : null;
  }

  /** A run from an earlier step instance must not change the item's state. */
  private isStaleForFlow(workItemId: string, runSeq: number | null): boolean {
    if (runSeq === null) return false;
    return this.flowStepSeq(workItemId) !== runSeq;
  }

  private failRun(workItemId: string, runId: string): void {
    this.db
      .prepare(
        `UPDATE company_work_items
        SET state = 'blocked', updated_at = ?
        WHERE id = ?`,
      )
      .run(this.clock.now(), workItemId);
    this.recordSelfCheck(runId, "failed");
    this.openFixForRun(workItemId, runId);
  }

  private openFixForRun(workItemId: string, runId: string): void {
    const item = this.getWorkItem(workItemId);
    this.pauseForFix({
      workItemId: item.id,
      reason: `Run ${runId} 失败`,
      ownerId: item.assigneeId || item.ownerId,
    });
  }

  private hasBlockingFailedValidation(runId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS ok FROM core_validations
        WHERE run_id = ? AND status = 'failed' AND severity = 'blocking'
        LIMIT 1`,
      )
      .get(runId) as { ok: number } | undefined;
    return Boolean(row);
  }

  private recordSelfCheck(runId: string, status: "passed" | "failed"): void {
    const existing = this.db
      .prepare(
        `SELECT id FROM core_validations
        WHERE run_id = ? AND validator_id = 'company.self_check'
        LIMIT 1`,
      )
      .get(runId) as { id: string } | undefined;
    if (existing) return;
    this.db
      .prepare(
        `INSERT INTO core_validations (
          id, run_id, validator_id, layer, status, severity,
          evidence_ids_json, summary, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newCompanyId("validation"),
        runId,
        "company.self_check",
        "result",
        status,
        status === "failed" ? "blocking" : "info",
        "[]",
        status === "passed" ? "执行自检通过" : "执行自检未通过",
        "{}",
        this.clock.now(),
      );
  }

  recordAcceptance(runId: string, summary = "独立验收通过"): void {
    const existing = this.db
      .prepare(
        `SELECT id FROM core_validations
        WHERE run_id = ? AND validator_id = 'company.acceptance'
        LIMIT 1`,
      )
      .get(runId) as { id: string } | undefined;
    if (existing) return;
    this.db
      .prepare(
        `INSERT INTO core_validations (
          id, run_id, validator_id, layer, status, severity,
          evidence_ids_json, summary, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newCompanyId("validation"),
        runId,
        "company.acceptance",
        "answer",
        "passed",
        "info",
        "[]",
        summary,
        "{}",
        this.clock.now(),
      );
  }

  private recordProcessCheck(runId: string): void {
    const existing = this.db
      .prepare(
        `SELECT id FROM core_validations
        WHERE run_id = ? AND validator_id = 'company.plan_alignment'
        LIMIT 1`,
      )
      .get(runId) as { id: string } | undefined;
    if (existing) return;
    this.db
      .prepare(
        `INSERT INTO core_validations (
          id, run_id, validator_id, layer, status, severity,
          evidence_ids_json, summary, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newCompanyId("validation"),
        runId,
        "company.plan_alignment",
        "process",
        "passed",
        "info",
        "[]",
        "引用已接受计划",
        "{}",
        this.clock.now(),
      );
  }

  pauseForFix(input: {
    workItemId: string;
    reason: string;
    ownerId: string;
  }): WorkItem {
    const result = this.db.transaction(() => {
      const parent = this.getWorkItem(input.workItemId);
      const now = this.clock.now();
      this.db
        .prepare(
          `UPDATE company_work_items
          SET state = 'blocked', updated_at = ?
          WHERE id = ?`,
        )
        .run(now, parent.id);

      const openFix = this.findOpenFixChild(parent.id);
      if (openFix) return { item: openFix, artifacts: [] };

      return this.insertWorkItemWithIntent({
        companyId: parent.companyId,
        projectId: parent.projectId,
        parentId: parent.id,
        type: "fix",
        title: `Fix: ${parent.title}`,
        problem: input.reason,
        expectedOutcome: input.reason,
        ownerId: input.ownerId,
        now,
      });
    })();
    for (const artifact of result.artifacts) {
      persistWorkArtifactFile(this.artifactOptions, artifact, this.db);
    }
    if (result.artifacts.length > 0 && result.item.parentId) {
      this.inheritAcceptedDrafts(
        result.item.parentId,
        result.item.id,
        input.reason,
        input.ownerId,
      );
    }
    return result.item;
  }

  completeDelivery(workItemId: string): WorkItem {
    return this.db.transaction(() => {
      const item = this.getWorkItem(workItemId);
      const now = this.clock.now();
      this.db
        .prepare(
          `UPDATE company_work_items
          SET state = 'completed', updated_at = ?
          WHERE id = ?`,
        )
        .run(now, item.id);
      if (item.parentId) {
        const parent = this.getWorkItem(item.parentId);
        if (parent.state === "blocked" || parent.state === "rejected") {
          this.db
            .prepare(
              `UPDATE company_work_items
              SET state = 'completed', updated_at = ?
              WHERE id = ?`,
            )
            .run(now, parent.id);
        }
      }
      return this.getWorkItem(workItemId);
    })();
  }

  getArtifact(id: string): WorkArtifact {
    const artifact = this.db
      .prepare(
        `SELECT id, company_id AS companyId, work_item_id AS workItemId,
          kind, version, status, content, content_hash AS contentHash,
          workspace_path AS workspacePath, accepted_at AS acceptedAt,
          accepted_by AS acceptedBy
        FROM company_work_artifacts
        WHERE id = ?`,
      )
      .get(id) as WorkArtifact | undefined;
    if (!artifact) {
      throw new Error("artifact not found");
    }
    return artifact;
  }

  /**
   * Create a subtask of `parentId` that inherits the parent's accepted spec and
   * plan (already accepted, scoped by `task`) and is ready for `assigneeId`.
   */
  createSplitChild(input: {
    parentId: string;
    task: string;
    assigneeId: string;
    actorId: string;
    splitSeq: number;
  }): WorkItem {
    const parent = this.getWorkItem(input.parentId);
    const now = this.clock.now();
    const created = this.db.transaction(() => {
      const result = this.insertWorkItemWithIntent({
        companyId: parent.companyId,
        projectId: parent.projectId,
        parentId: parent.id,
        type: "implementation",
        title: `${parent.title} · ${input.task.replace(/\s+/g, " ").slice(0, 40)}`,
        problem: input.task,
        expectedOutcome: parent.expectedOutcome,
        ownerId: parent.ownerId,
        now,
      });
      this.db
        .prepare(
          `UPDATE company_work_items SET assignee_id = ?, flow_split_seq = ?, state = 'ready', updated_at = ? WHERE id = ?`,
        )
        .run(input.assigneeId, input.splitSeq, now, result.item.id);
      return result;
    })();
    for (const artifact of created.artifacts) {
      persistWorkArtifactFile(this.artifactOptions, artifact, this.db);
    }
    for (const kind of ["spec", "plan"] as const) {
      const accepted = this.db
        .prepare(
          `SELECT content FROM company_work_artifacts
           WHERE work_item_id = ? AND kind = ? AND status = 'accepted'
           ORDER BY version DESC LIMIT 1`,
        )
        .get(parent.id, kind) as { content: string } | undefined;
      if (!accepted?.content) continue;
      const label = kind === "spec" ? "规格" : "计划";
      const draft = this.upsertDraft({
        workItemId: created.item.id,
        kind,
        content: [`# 本子任务`, input.task, ``, `只负责上面这部分；其余部分由同事并行完成。`, ``, `# 原${label}`, accepted.content].join("\n"),
        actorId: input.actorId,
      });
      this.acceptArtifact({ artifactId: draft.id, actorId: input.actorId });
    }
    return this.getWorkItem(created.item.id);
  }

  private inheritAcceptedDrafts(
    parentId: string,
    childId: string,
    reason: string,
    actorId: string,
  ): void {
    for (const kind of ["spec", "plan"] as const) {
      const accepted = this.db
        .prepare(
          `SELECT content
          FROM company_work_artifacts
          WHERE work_item_id = ? AND kind = ? AND status = 'accepted'
          ORDER BY version DESC
          LIMIT 1`,
        )
        .get(parentId, kind) as { content: string } | undefined;
      if (!accepted?.content) continue;
      const label = kind === "spec" ? "规格" : "计划";
      this.upsertDraft({
        workItemId: childId,
        kind,
        content: [`# 修复说明`, reason, ``, `# 原${label}`, accepted.content].join("\n"),
        actorId,
      });
    }
  }

  private findOpenFixChild(parentId: string): WorkItem | undefined {
    return this.db
      .prepare(
        `SELECT id, company_id AS companyId, goal_id AS goalId,
          project_id AS projectId, parent_id AS parentId, type, title, problem,
          expected_outcome AS expectedOutcome, owner_id AS ownerId,
          assignee_id AS assigneeId, state, risk,
          autonomy_level AS autonomyLevel, version
        FROM company_work_items
        WHERE parent_id = ? AND type = 'fix'
          AND state NOT IN ('completed', 'cancelled', 'accepted')
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      )
      .get(parentId) as WorkItem | undefined;
  }

  private requireAccepted(
    workItemId: string,
    kind: DraftKind,
    message: string,
  ): WorkArtifact {
    const artifact = this.db
      .prepare(
        `SELECT id, company_id AS companyId, work_item_id AS workItemId,
          kind, version, status, content, content_hash AS contentHash,
          workspace_path AS workspacePath, accepted_at AS acceptedAt,
          accepted_by AS acceptedBy
        FROM company_work_artifacts
        WHERE work_item_id = ? AND kind = ? AND status = 'accepted'
        ORDER BY version DESC
        LIMIT 1`,
      )
      .get(workItemId, kind) as WorkArtifact | undefined;
    if (!artifact) {
      throw new Error(message);
    }
    return artifact;
  }

  private getWorkItem(id: string): WorkItem {
    const item = this.db
      .prepare(
        `SELECT id, company_id AS companyId, goal_id AS goalId,
          project_id AS projectId, parent_id AS parentId, type, title, problem,
          expected_outcome AS expectedOutcome, owner_id AS ownerId,
          assignee_id AS assigneeId, state, risk,
          autonomy_level AS autonomyLevel, version
        FROM company_work_items
        WHERE id = ?`,
      )
      .get(id) as WorkItem | undefined;
    if (!item) {
      throw new Error("work item not found");
    }
    return item;
  }

  private insertWorkItemWithIntent(input: {
    companyId: string;
    projectId: string | null;
    parentId: string;
    type: WorkItemType;
    title: string;
    problem: string;
    expectedOutcome: string;
    ownerId: string;
    now: string;
  }): { item: WorkItem; artifacts: WorkArtifact[] } {
    const item: WorkItem = {
      id: newCompanyId("work"),
      companyId: input.companyId,
      goalId: null,
      projectId: input.projectId,
      parentId: input.parentId,
      type: input.type,
      title: input.title,
      problem: input.problem,
      expectedOutcome: input.expectedOutcome,
      ownerId: input.ownerId,
      assigneeId: null,
      state: "draft",
      risk: "low",
      autonomyLevel: 2,
      version: 1,
    };
    const artifacts = buildDemandDraftArtifacts(item);

    this.db
      .prepare(
        `INSERT INTO company_work_items
          (id, company_id, goal_id, project_id, parent_id, type, title,
            problem, expected_outcome, owner_id, assignee_id, state, risk,
            autonomy_level, version, created_at, updated_at)
        VALUES
          (@id, @companyId, @goalId, @projectId, @parentId, @type, @title,
            @problem, @expectedOutcome, @ownerId, @assigneeId, @state, @risk,
            @autonomyLevel, @version, @createdAt, @updatedAt)`,
      )
      .run({ ...item, createdAt: input.now, updatedAt: input.now });
    for (const artifact of artifacts) {
      insertWorkArtifactRow(this.db, artifact, input.now);
    }
    return { item, artifacts };
  }
}
