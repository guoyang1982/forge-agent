import {
  CommentService,
  FLOW_TEMPLATES,
  FlowError,
  FlowService,
  HUMAN_STEP_ROLES,
  LifecycleStore,
  acceptBrief,
  bodyHasFigmaDeliveryLink,
  expandStyleContinueReason,
  extractBuildSyncedDocs,
  formatFigmaRestoreGateErrors,
  getProjectWorkspaceGroupId,
  hasUiRestoreFigmaSkill,
  practiceNote,
  recallEmployeePractice,
  rememberEmployeePractice,
  resolveEmployeeCapability,
  toDraftTalentPack,
  validateStrictFigmaRestoreDelivery,
  type CompanyFlow,
  type DraftTalentPack,
  type FlowMoveResult,
  type FlowStep,
  type StepOutput,
  type WorkMaterial,
} from "@forge/company-domain";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { isTerminalRunState } from "@forge/execution";
import type { ForgeDaemonContext } from "./context.js";
import { publishReview, publishReviewedPost, syncNoteReceipt } from "./company-publish.js";
import {
  formatEmployeeReport,
  formatFailureReport,
  formatSplitProgressSummary,
  handoffNextActionForBody,
} from "./company-chat-intent.js";

/**
 * The idea-to-done lifecycle on top of configurable flows: each step role is
 * carried by an existing capability (research workflow, drafts, runs, gates),
 * step outputs are versioned, and the board/detail views are projections.
 */

export const LIFECYCLE_FLOW_NAME = "产品全流程";

export type LifecycleStatus = "wait_you" | "running" | "queued" | "paused" | "returned" | "done" | "dropped"
  | "submitted" | "reviewing" | "published" | "rejected";

export type LifecycleAction =
  | "pass"
  | "reject"
  | "continue"
  | "drop"
  | "pause"
  | "resume"
  | "reassign"
  | "reopen"
  | "rewind"
  | "revise"
  | "retryChild";

type ResearchStatus = { formalReport: string | null; waitingAtGate: boolean; runState: string | null; failureReason: string | null };

export type LifecycleDeps = {
  context: ForgeDaemonContext;
  generate(prompt: string, model?: string): Promise<string>;
  requestRun(workItemId: string, options?: { ownerDirective?: string }): Promise<unknown>;
  applyFlowMove(moved: FlowMoveResult): Promise<unknown>;
  runOutputs(workItemId: string): string[];
  startResearch(input: { companyId: string; projectId: string; briefId: string; workItemId: string }): Promise<unknown>;
  researchStatus(input: { companyId: string; projectId: string; briefId: string }): ResearchStatus;
  decideResearchGate(input: { companyId: string; projectId: string; outcome: "approved" | "changes_requested" | "stopped"; rationale: string }): void;
  accessDenied(companyId: string, employeeId: string, actorEmployeeId: string | null): string | null;
};

type ItemRow = {
  id: string;
  companyId: string;
  projectId: string | null;
  parentId: string | null;
  type: string;
  title: string;
  problem: string;
  expectedOutcome: string;
  state: string;
  assigneeId: string | null;
  ownerId: string;
  flowStepId: string | null;
  flowStepSeq: number;
  flowSplitSeq: number | null;
  pausedAt: string | null;
  skippedJson: string;
  updatedAt: string;
};

const itemColumns = (t = "") => `${t}id AS id, ${t}company_id AS companyId, ${t}project_id AS projectId, ${t}parent_id AS parentId,
  ${t}type AS type, ${t}title AS title, ${t}problem AS problem, ${t}expected_outcome AS expectedOutcome, ${t}state AS state,
  ${t}assignee_id AS assigneeId, ${t}owner_id AS ownerId, ${t}flow_step_id AS flowStepId, ${t}flow_step_seq AS flowStepSeq,
  ${t}flow_split_seq AS flowSplitSeq, ${t}paused_at AS pausedAt, ${t}flow_skipped_json AS skippedJson, ${t}updated_at AS updatedAt`;
const ITEM_COLUMNS = itemColumns();

const clock = { now: () => new Date().toISOString() };

function rememberStepPractice(
  context: ForgeDaemonContext,
  item: { companyId: string; id: string; assigneeId?: string | null; title: string },
  kind: "lesson" | "gate",
  reason: string | undefined,
  stepName?: string,
  employeeId?: string | null,
) {
  const who = employeeId === undefined ? item.assigneeId : employeeId;
  if (!who) return;
  const note = practiceNote(stepName || item.title, reason || "");
  if (!note) return;
  rememberEmployeePractice(context.store.db, clock, {
    companyId: item.companyId,
    employeeId: who,
    kind,
    content: note,
    sourceWorkItemId: item.id,
  });
}
const MAX_PROMPT_INPUT = 6_000;

/** Drafts in flight, and the last draft failure per item (cleared on success). */
const drafting = new Set<string>();
const draftErrors = new Map<string, string>();
/** Steps we already tried to start in this process, so a board refresh does not start them again. */
const kickoff = new Set<string>();

export class LifecycleRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LifecycleRequestError";
  }
}

function flows(context: Pick<ForgeDaemonContext, "store">): FlowService {
  return new FlowService(context.store.db, clock);
}

function store(context: Pick<ForgeDaemonContext, "store">): LifecycleStore {
  return new LifecycleStore(context.store.db, clock);
}

function readItem(context: Pick<ForgeDaemonContext, "store">, workItemId: string): ItemRow {
  const row = context.store.db.prepare(`SELECT ${ITEM_COLUMNS} FROM company_work_items WHERE id = ?`).get(workItemId) as
    | ItemRow
    | undefined;
  if (!row) throw new LifecycleRequestError("work item not found");
  return row;
}

function roleOf(step: FlowStep | undefined): NonNullable<FlowStep["role"]> {
  return step?.role ?? "custom";
}

function isHumanStep(step: FlowStep | undefined): boolean {
  return Boolean(step && !step.terminal && HUMAN_STEP_ROLES.includes(roleOf(step)));
}

function stepOutputName(step: FlowStep): string {
  return step.output?.name ?? step.name;
}

function assigneeSkills(
  deps: LifecycleDeps,
  item: ItemRow,
): string[] {
  if (!item.assigneeId) return [];
  const employee = deps.context.company.org.tree(item.companyId).employees
    .find((entry) => entry.id === item.assigneeId);
  return employee?.profile?.skills || [];
}

function isUiDesignFlowStep(step: FlowStep): boolean {
  const role = roleOf(step);
  if (role === "custom" && /设计|原型|UI|界面/i.test(step.name || "")) return true;
  return /UI设计稿|界面设计/i.test(step.name || "");
}

// ─── setup ──────────────────────────────────────────────────────────────

/**
 * Make sure the company has the lifecycle flow, bind projects that have no flow
 * to it, and place existing top-level work items on the step matching what they
 * already have. Idempotent.
 */
export function ensureLifecycleFlow(deps: LifecycleDeps, companyId: string): CompanyFlow {
  const { context } = deps;
  const service = flows(context);
  let flow = service.listFlows(companyId).find((entry) => entry.name === LIFECYCLE_FLOW_NAME);
  if (!flow) {
    const template = FLOW_TEMPLATES.find((entry) => entry.id === "lifecycle")!;
    flow = service.createFlow({ companyId, name: LIFECYCLE_FLOW_NAME, steps: staffTemplate(context, companyId, template.steps) });
  }
  const unbound = context.store.db
    .prepare(`SELECT id FROM company_projects WHERE company_id = ? AND flow_id IS NULL AND state <> 'completed'`)
    .all(companyId) as Array<{ id: string }>;
  for (const project of unbound) {
    service.setProjectFlow({ companyId, projectId: project.id, flowId: flow.id });
  }
  adoptExistingItems(deps, companyId, flow);
  return flow;
}

function companyFlow(context: ForgeDaemonContext, companyId: string, flowId: string): CompanyFlow {
  const found = flows(context).listFlows(companyId).find((entry) => entry.id === flowId);
  if (!found) throw new LifecycleRequestError("flow not found");
  return found;
}

/** Reuse the company's flow made from this template (matched by name), or make it now. */
function ensureTemplateFlow(deps: LifecycleDeps, companyId: string, templateId: string): CompanyFlow {
  const template = FLOW_TEMPLATES.find((entry) => entry.id === templateId);
  if (!template) throw new LifecycleRequestError("unknown flow template");
  if (template.id === "lifecycle") return ensureLifecycleFlow(deps, companyId);
  const service = flows(deps.context);
  return service.listFlows(companyId).find((entry) => entry.name === template.name)
    ?? service.createFlow({ companyId, name: template.name, steps: staffTemplate(deps.context, companyId, template.steps) });
}

/** Fill the template's handoffs with this company's people, matched by department and title. */
function staffTemplate(context: ForgeDaemonContext, companyId: string, steps: FlowStep[]): FlowStep[] {
  const tree = context.company.org.tree(companyId);
  const department = (pattern: RegExp) => tree.departments.find((entry) => pattern.test(entry.name));
  const byTitle = (pattern: RegExp) => {
    const position = tree.positions.find((entry) => pattern.test(entry.title));
    return position ? tree.employees.find((entry) => entry.positionId === position.id && entry.status === "active") : undefined;
  };
  const product = department(/产品/);
  const engineering = department(/工程|研发|技术/);
  const specWriter = byTitle(/产品助理|产品经理|产品/);
  const planner = byTitle(/研发负责人|架构|技术负责人/);
  const reviewer = byTitle(/质量|审查|测试/);
  return steps.map((step) => {
    switch (step.role) {
      case "research":
        return product ? { ...step, handoff: { kind: "department", departmentId: product.id, split: true } } : step;
      case "spec":
        return specWriter ? { ...step, handoff: { kind: "employee", employeeId: specWriter.id } } : step;
      case "plan":
        return planner ? { ...step, handoff: { kind: "employee", employeeId: planner.id } } : step;
      case "build":
        return engineering ? { ...step, handoff: { kind: "department", departmentId: engineering.id, split: true } } : step;
      case "review":
        return reviewer ? { ...step, handoff: { kind: "employee", employeeId: reviewer.id } } : step;
      default:
        return step;
    }
  });
}

function adoptExistingItems(deps: LifecycleDeps, companyId: string, flow: CompanyFlow): void {
  const { context } = deps;
  const db = context.store.db;
  const rows = db
    .prepare(
      `SELECT ${itemColumns("w.")} FROM company_work_items w
       JOIN company_projects p ON p.id = w.project_id
       WHERE w.company_id = ? AND p.flow_id = ? AND w.flow_step_id IS NULL
         AND w.parent_id IS NULL AND w.flow_split_seq IS NULL AND w.state <> 'cancelled'`,
    )
    .all(companyId, flow.id) as ItemRow[];
  const stepByRole = (role: string) => flow.steps.find((step) => step.role === role);
  const terminal = flow.steps.find((step) => step.terminal);
  const lifecycle = store(context);
  for (const item of rows) {
    const spec = acceptedArtifact(context, item.id, "spec");
    const plan = acceptedArtifact(context, item.id, "plan");
    let target: FlowStep | undefined;
    if (item.state === "completed") target = terminal;
    else if (plan) target = stepByRole("build");
    else if (spec) target = stepByRole("plan");
    else if (item.type === "research") target = stepByRole("research");
    else target = stepByRole("spec");
    if (!target) continue;
    const now = clock.now();
    db.transaction(() => {
      db.prepare(`UPDATE company_work_items SET flow_step_id = ?, flow_step_seq = flow_step_seq + 1, updated_at = ? WHERE id = ?`)
        .run(target!.id, now, item.id);
      db.prepare(
        `INSERT INTO company_flow_events
          (id, company_id, work_item_id, flow_id, from_step_id, to_step_id, seq, actor_id, cause, reason, assignee_id, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, 'system', 'move', ?, ?, ?)`,
      ).run(`flow_event_${item.id}_adopt`, companyId, item.id, flow.id, target!.id, item.flowStepSeq + 1, "迁移到产品全流程", item.assigneeId, now);
      const seq = item.flowStepSeq + 1;
      for (const [role, artifact] of [["spec", spec], ["plan", plan]] as const) {
        const step = stepByRole(role);
        if (artifact && step && !lifecycle.latest(item.id, step.id)) {
          lifecycle.addOutput({ companyId, workItemId: item.id, stepId: step.id, stepSeq: seq, status: "accepted", title: stepOutputName(step), bodyMd: artifact.content, sourceKind: "artifact", sourceRef: artifact.id, createdBy: "system" });
        }
      }
    })();
  }
}

function acceptedArtifact(context: ForgeDaemonContext, workItemId: string, kind: "spec" | "plan") {
  return context.store.db
    .prepare(
      `SELECT id, content FROM company_work_artifacts
       WHERE work_item_id = ? AND kind = ? AND status = 'accepted' ORDER BY version DESC LIMIT 1`,
    )
    .get(workItemId, kind) as { id: string; content: string } | undefined;
}

// ─── entering a step ────────────────────────────────────────────────────

/**
 * Called after the flow moved an item. Returns true when the step's role took
 * over (research, drafts, your own steps); false leaves the default run start.
 */
export async function lifecycleOnEnter(deps: LifecycleDeps, moved: FlowMoveResult): Promise<boolean> {
  const role = moved.step.terminal ? null : roleOf(moved.step);
  if (!role || !moved.step.role) return false;
  const { context } = deps;
  const item = readItem(context, moved.workItemId);
  draftErrors.delete(item.id);
  if (role === "decision" || role === "acceptance") return true;
  if (role === "research") {
    await enterResearch(deps, item);
    return true;
  }
  if (role === "spec" || role === "plan") {
    if (!moved.needsRouting) void draftStep(deps, item.id, moved.step, moved.seq);
    return true;
  }
  return false;
}

function kickoffKey(item: Pick<ItemRow, "id" | "flowStepSeq">): string {
  return `${item.id}:${item.flowStepSeq}`;
}

/** Who should hold the item on this step: the named employee, or the department lead. */
function handoffAssignee(context: ForgeDaemonContext, item: ItemRow, step: FlowStep): string | null {
  const handoff = step.handoff;
  if (handoff.kind === "employee") return handoff.employeeId;
  if (handoff.kind === "department") {
    if (item.assigneeId) return item.assigneeId;
    const members = flows(context).departmentMembers(item.companyId, handoff.departmentId);
    const ids = new Set(members);
    const lead = context.company.org.tree(item.companyId).employees.find((entry) =>
      ids.has(entry.id) && entry.status === "active" && (!entry.managerEmployeeId || !ids.has(entry.managerEmployeeId)),
    );
    return lead?.id ?? members[0] ?? null;
  }
  return item.assigneeId;
}

/** Items adopted onto a step never passed through enter(), so they have no assignee and state draft. */
function claimStepOwner(context: ForgeDaemonContext, item: ItemRow, step: FlowStep): ItemRow {
  const assigneeId = handoffAssignee(context, item, step);
  if (assigneeId === item.assigneeId && item.state !== "draft") return item;
  context.store.db
    .prepare(
      `UPDATE company_work_items
       SET assignee_id = ?, state = CASE WHEN state = 'draft' THEN 'ready' ELSE state END, updated_at = ?
       WHERE id = ?`,
    )
    .run(assigneeId, clock.now(), item.id);
  return readItem(context, item.id);
}

/**
 * A step that should be producing work, but has no output and no run.
 * Happens when an item was placed on the board without going through the
 * transition that starts the expert. Starts that work once per step visit.
 */
function resumeIdleStep(deps: LifecycleDeps, item: ItemRow, step: FlowStep | undefined): ItemRow {
  if (!step?.role || step.terminal || isHumanStep(step)) return item;
  if (item.pausedAt || item.state === "cancelled" || item.state === "completed" || item.state === "blocked" || item.state === "waiting_approval") return item;
  const key = kickoffKey(item);
  const latest = store(deps.context).latest(item.id, step.id);
  if (latest?.status === "returned") kickoff.delete(key);
  if (latest && latest.status !== "returned") return item;
  let current = item;
  try {
    current = claimStepOwner(deps.context, item, step);
  } catch (error) {
    draftErrors.set(item.id, error instanceof Error ? error.message : String(error));
    return item;
  }
  if (kickoff.has(key) || drafting.has(item.id) || draftErrors.has(item.id) || activeRunId(deps.context, item.id)) return current;
  kickoff.add(kickoffKey(current));
  void runIdleStep(deps, current, step).catch((error) => {
    draftErrors.set(current.id, error instanceof Error ? error.message : String(error));
  });
  return current;
}

async function runIdleStep(deps: LifecycleDeps, item: ItemRow, step: FlowStep): Promise<void> {
  const role = roleOf(step);
  if (role === "research") {
    await enterResearch(deps, item);
    return;
  }
  if (role === "spec" || role === "plan") {
    await draftStep(deps, item.id, step, item.flowStepSeq);
    return;
  }
  if ((role === "build" || role === "review" || role === "custom") && item.assigneeId) {
    try {
      await deps.requestRun(item.id);
    } catch (error) {
      draftErrors.set(item.id, error instanceof Error ? error.message : String(error));
    }
  }
}

async function enterResearch(deps: LifecycleDeps, item: ItemRow, force = false): Promise<void> {
  const briefId = researchBriefId(deps.context, item.id);
  if (!briefId || !item.projectId) {
    draftErrors.set(item.id, "这项工作没有调研简报，无法启动调研");
    return;
  }
  if (!force) {
    try {
      const status = deps.researchStatus({ companyId: item.companyId, projectId: item.projectId, briefId });
      if (status.formalReport) return;
      if (status.runState === "failed" || status.runState === "cancelled") {
        draftErrors.set(item.id, status.failureReason || "调研没有完成");
        return;
      }
      if (status.runState) return;
    } catch {
      // No research run yet.
    }
  }
  try {
    draftErrors.delete(item.id);
    await deps.startResearch({ companyId: item.companyId, projectId: item.projectId, briefId, workItemId: item.id });
  } catch (error) {
    draftErrors.set(item.id, error instanceof Error ? error.message : String(error));
  }
}

/**
 * 「继续调研」: a new brief version carrying the CEO's note. The research run for the old brief
 * still holds its finished report, so re-entering research needs a new brief to start a new run.
 */
function reviseResearchBrief(context: ForgeDaemonContext, item: ItemRow, reason: string): void {
  const row = context.store.db
    .prepare(
      `SELECT normalized_problem AS problem, target_user AS targetUser, expected_outcome AS expectedOutcome, constraints_json AS constraints
       FROM company_research_briefs WHERE work_item_id = ? ORDER BY version DESC LIMIT 1`,
    )
    .get(item.id) as { problem: string; targetUser: string; expectedOutcome: string; constraints: string } | undefined;
  if (!row) return;
  let constraints: string[] = [];
  try {
    constraints = (JSON.parse(row.constraints) as unknown[]).map(String);
  } catch {
    constraints = [];
  }
  acceptBrief(context.store.db, clock, {
    companyId: item.companyId,
    workItemId: item.id,
    problem: row.problem,
    targetUser: row.targetUser,
    expectedOutcome: row.expectedOutcome,
    constraints: [...constraints, `上一版调研被退回，补查意见：${reason.slice(0, 500)}`].slice(-12),
  });
}

function researchBriefId(context: ForgeDaemonContext, workItemId: string): string | null {
  const row = context.store.db
    .prepare(`SELECT id FROM company_research_briefs WHERE work_item_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`)
    .get(workItemId) as { id: string } | undefined;
  return row?.id ?? null;
}

/** An employee drafts the step's output from everything handed in so far. */
async function draftStep(deps: LifecycleDeps, workItemId: string, step: FlowStep, seq: number): Promise<void> {
  if (drafting.has(workItemId)) return;
  drafting.add(workItemId);
  const { context } = deps;
  try {
    const item = readItem(context, workItemId);
    const tree = context.company.org.tree(item.companyId);
    const employee = tree.employees.find((entry) => entry.id === item.assigneeId);
    const position = tree.positions.find((entry) => entry.id === employee?.positionId);
    const talent = employee?.profile
      ? toDraftTalentPack(resolveEmployeeCapability(employee.profile))
      : undefined;
    const lifecycle = store(context);
    const flow = flows(context).itemFlow(item.id);
    const returned = lifecycle.latest(workItemId, step.id);
    // A returned version from an earlier visit (e.g. returned, then the item went
    // back upstream and came forward again) must not leak into this draft.
    const entered = enteredCurrentStepByReject(flows(context), item);
    const sameVisitReturn = returned?.status === "returned" && returned.stepSeq === seq ? returned.returnReason : null;
    const returnReason = sameVisitReturn ?? (entered.byReject ? entered.reason : null);
    const continueReason =
      !returnReason && returned?.status === "accepted" && returned.stepSeq === seq && returned.returnReason
        ? returned.returnReason
        : null;
    const checkpoint =
      continueReason && returned?.status === "accepted"
        ? [{ name: `${stepOutputName(step)}（已确认阶段）`, status: returned.status, body: returned.bodyMd }]
        : [];
    const practice = employee
      ? recallEmployeePractice(context.store.db, item.companyId, employee.id)
      : [];
    const prompt = buildDraftPrompt({
      employee: employee ? `${employee.displayName}（${position?.title ?? "员工"}）` : "负责员工",
      item,
      step,
      priorOutputs: [
        ...checkpoint,
        ...priorOutputs(lifecycle.listOutputs(workItemId), step.id).map((output) => ({
          name: flow?.steps.find((entry) => entry.id === output.stepId)?.output?.name ?? output.title,
          status: output.status,
          body: output.bodyMd,
        })),
      ],
      materials: lifecycle.listMaterials(workItemId),
      returnReason,
      continueReason,
      ...(practice.length ? { practice } : {}),
      ...(talent ? { talent } : {}),
    });
    const body = (await deps.generate(prompt, employee?.profile?.modelProfileId)).trim();
    if (!body) throw new Error("员工没有交出内容");
    // The item may have moved while the draft was written; drop a stale draft.
    const fresh = readItem(context, workItemId);
    if (fresh.flowStepSeq !== seq || fresh.flowStepId !== step.id) return;
    const handed = lifecycle.addOutput({
      companyId: item.companyId,
      workItemId,
      stepId: step.id,
      stepSeq: seq,
      status: step.confirm ? "waiting" : "delivered",
      title: stepOutputName(step),
      bodyMd: body,
      sourceKind: "artifact",
      createdBy: item.assigneeId ?? "system",
    });
    draftErrors.delete(workItemId);
    if (step.confirm) {
      context.store.db.prepare(`UPDATE company_work_items SET state = 'waiting_approval', updated_at = ? WHERE id = ?`).run(clock.now(), workItemId);
      postStepHandoffComment(context, item, step, handed.bodyMd, handed.version);
    } else {
      await advance(deps, workItemId, "pass", "system", undefined);
    }
  } catch (error) {
    draftErrors.set(workItemId, error instanceof Error ? error.message : String(error));
  } finally {
    drafting.delete(workItemId);
  }
}

/** Latest accepted or delivered version of each earlier step. */
function priorOutputs(outputs: StepOutput[], currentStepId: string): StepOutput[] {
  const latest = new Map<string, StepOutput>();
  for (const output of outputs) {
    if (output.stepId === currentStepId) continue;
    if (output.status === "accepted" || output.status === "delivered") latest.set(output.stepId, output);
  }
  return [...latest.values()];
}

/** Version, author and time are shown by the app; model-written ones drift from the real record. */
export const DOC_META_RULES = [
  "- 正文从一级标题开始，紧接着写第一个二级小节；不要写版本号、状态、作者、日期、读者、修订记录等文档信息块，这些由系统记录和显示。",
];

export const SPEC_DRAFT_RULES = [
  "- 本文给 UI 设计与开发读：写清主路径、界面/状态、功能规则、对象与权限、非功能约束、可测验收；不要写成调研报告续篇。",
  "- 「背景与目标」控制在短文；成功指标必须有统计口径，并能在「功能需求与业务规则」或「非功能需求」里找到对应的数据记录。",
  "- 「功能需求与业务规则」每条标 P0/P1；凡是界面上出现的枚举、状态、来源（AI 起草/用户填写），都要在这里定义。",
  "- 「非功能需求」缺依据时写本期假设值，并在「待确认事项」列出。",
  "- 「用户故事」与「验收标准」只覆盖本期 In Scope；门禁与合规开工条件不要混进功能验收列表。",
  "- 「验收标准」写成编号列表，每条都能逐条检查，条目之间不重复。",
  "- 「待确认事项」只放未拍板的产品问题，不放文档流程事项（如回填负责人）。",
  "- 不要写具体仓库文件、框架选型；那些属于技术方案。",
];

export function buildDraftPrompt(input: {
  employee: string;
  item: Pick<ItemRow, "title" | "problem" | "expectedOutcome">;
  step: FlowStep;
  priorOutputs: Array<{ name: string; status: string; body: string }>;
  materials: Array<Pick<WorkMaterial, "kind" | "name">>;
  returnReason: string | null;
  continueReason?: string | null;
  practice?: string[];
  talent?: DraftTalentPack | null;
}): string {
  const clip = (text: string) => (text.length > MAX_PROMPT_INPUT ? `${text.slice(0, MAX_PROMPT_INPUT)}…` : text);
  const name = stepOutputName(input.step);
  const kind = { file: "文件", link: "链接", note: "备注" } as const;
  const talent = input.talent || {};
  const skills = (talent.skills || []).filter(Boolean);
  const gates = (talent.qualityGates || []).filter(Boolean);
  const methods = (talent.methodology || []).filter(Boolean);
  const persona = String(talent.systemPrompt || "").trim().slice(0, 2000);
  return [
    `你是${input.employee}。请为下面的工作写「${name}」，只输出 Markdown 正文，不要寒暄。`,
    ...(talent.role ? [`人才包角色：${talent.role}`] : []),
    ...(skills.length ? [`技能包：${skills.join("、")}`] : []),
    ...(gates.length ? [`质量门：${gates.join("；")}`] : []),
    ...(methods.length ? [`方法论：${methods.join("；")}`] : []),
    ...(persona ? ["", "## 人才包要求", persona] : []),
    "",
    "## 工作",
    `标题：${clip(input.item.title)}`,
    `问题：${clip(input.item.problem)}`,
    `预期结果：${clip(input.item.expectedOutcome)}`,
    ...(input.step.instructions ? ["", "## 本步骤要求", input.step.instructions] : []),
    ...(input.step.output?.sections?.length
      ? ["", "## 必须包含的小节（每节用二级标题，按这个顺序）", ...input.step.output.sections.map((section) => `- ${section}`)]
      : []),
    ...(input.continueReason
      ? ["", "## 负责人选择并继续（同一步下一阶段，不是退回）", clip(input.continueReason), "在上一版已确认内容基础上继续，不要推倒重来，除非选择本身要求改方向。"]
      : []),
    ...(input.returnReason ? ["", "## 上一版被退回的原因（这一版必须解决）", clip(input.returnReason)] : []),
    ...((input.practice || []).length
      ? ["", "## 这个人已经学会的（先遵守，再写正文）", ...(input.practice || []).map((line) => `- ${line}`)]
      : []),
    ...input.priorOutputs.flatMap((output) => ["", `## 已有产出物：${output.name}`, clip(output.body)]),
    ...(input.materials.length
      ? ["", "## 资料（只有名称，内容以已有产出物为准）", ...input.materials.map((m) => `- [${kind[m.kind]}] ${clip(m.name)}`)]
      : []),
    "",
    "## 规则",
    "- 只根据上面的内容写，不要编造资料里没有的事实；不确定的写「待确认」。",
    "- 按人才包角色与技能的标准来写；流程规定的小节结构优先于人才包习惯。",
    ...DOC_META_RULES,
    ...(input.step.role === "spec" ? SPEC_DRAFT_RULES : []),
    ...(input.step.role === "plan" ? ["- 「任务拆分」写清每个任务、建议负责人、预计时长、能否并行。"] : []),
  ].join("\n");
}

// ─── runs and research finishing ────────────────────────────────────────

/** Short discussion note after a hand-in so the owner can reply in-thread. */
export function buildStepHandoffComment(input: {
  stepName: string;
  stepRole?: string | null;
  outputName: string;
  bodyMd: string;
  version?: number;
  nextStepName?: string;
  nextStepRole?: string | null;
  hasSplitPending?: boolean;
  verifyHint?: string;
}): string {
  const body = String(input.bodyMd || "");
  const version = input.version ? `第 ${input.version} 版` : "本版";
  const summary = extractHandoffSummary(body);
  const next = handoffNextActionForBody(body, {
    currentStepName: input.stepName,
    currentStepRole: input.stepRole,
    nextStepName: input.nextStepName,
    nextStepRole: input.nextStepRole,
    hasSplitPending: input.hasSplitPending,
  });
  const shortSummary = summary
    ? (summary.length > 90 ? `${summary.slice(0, 90)}…` : summary)
    : "正文在左侧，可点「放大阅读」。";
  const verify = String(input.verifyHint || "").trim()
    || (input.stepRole === "build"
      ? "按交稿卡片启动前后端 → 打开预览走主路径 → 对照左侧正文核对改动。"
      : "打开左侧交稿全文核对要点，再用下方点选回复拍板。");
  return formatEmployeeReport({
    headline: `已交出「${input.outputName}」${version}（${input.stepName}）`,
    summary: shortSummary,
    verify,
    next,
  });
}

/** Prefer real summary sections; never dump raw markdown titles as「要点」. */
export function extractHandoffSummary(bodyMd: string): string {
  const body = String(bodyMd || "");
  const sectionMatchers = [
    /##\s*当前阶段与结论\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*方案概述\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*目标与边界\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*(?:执行)?摘要\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*概述\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*结论\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
  ];
  let chunk = "";
  for (const re of sectionMatchers) {
    const hit = body.match(re)?.[1]?.trim();
    if (hit) {
      chunk = hit;
      break;
    }
  }
  if (!chunk) {
    chunk = body.replace(/^#[^\n]*\n+/, "").trim();
  }
  // Prefer the first ### subsection body when the chunk starts with another heading.
  const sub = chunk.match(/###\s*[^\n]+\n+([\s\S]*?)(?=\n###\s|$)/);
  if (sub?.[1]?.trim() && /^#{1,6}\s/.test(chunk)) {
    chunk = sub[1];
  }
  const cleaned = chunk
    .replace(/^#{1,6}\s+[^\n]*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/`{1,3}[^`]*`{1,3}/g, " ")
    .replace(/[*_~>|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 90 ? `${cleaned.slice(0, 90)}…` : cleaned;
}

function postStepHandoffComment(
  context: ForgeDaemonContext,
  item: ItemRow,
  step: FlowStep,
  bodyMd: string,
  version?: number,
): void {
  if (!item.assigneeId) return;
  try {
    const flow = flows(context).itemFlow(item.id);
    const index = flow?.steps.findIndex((entry) => entry.id === step.id) ?? -1;
    const nextStep = index >= 0
      ? flow?.steps.find((entry) => entry.id === (step.onPass ?? flow.steps[index + 1]?.id))
      : undefined;
    new CommentService(context.store.db, clock).add({
      workItemId: item.id,
      authorKind: "employee",
      authorId: item.assigneeId,
      body: buildStepHandoffComment({
        stepName: step.name,
        stepRole: step.role,
        outputName: stepOutputName(step),
        bodyMd,
        version,
        nextStepName: nextStep?.name,
        nextStepRole: nextStep?.role,
      }),
    });
  } catch {
    // Hand-in already succeeded; discussion note must not roll it back.
  }
}

/** Drop ACP turn narration before the first markdown heading so handoffs read the real draft. */
export function normalizeHandedBodyMd(bodyMd: string): string {
  const raw = String(bodyMd || "").trim();
  if (!raw) return "";
  const spaced = raw.replace(/([^\n])(#{1,3}\s+)/g, "$1\n$2");
  const preferred = spaced.search(/^#{1,3}\s*当前阶段/m);
  const fromHeading = preferred >= 0 ? preferred : spaced.search(/^#{1,3}\s+/m);
  return (fromHeading > 0 ? spaced.slice(fromHeading) : spaced).trim();
}

/** A run for a flow step finished: record its output and move on when the step needs no confirmation. */
export async function lifecycleOnRunTerminal(deps: LifecycleDeps, runId: string, outcome: "succeeded" | "failed"): Promise<void> {
  const { context } = deps;
  const link = context.store.db
    .prepare(`SELECT work_item_id AS workItemId, flow_step_seq AS seq FROM company_run_links WHERE run_id = ?`)
    .get(runId) as { workItemId: string; seq: number | null } | undefined;
  if (!link || link.seq === null) return;
  const item = readItem(context, link.workItemId);
  if (item.flowStepSeq !== link.seq || item.flowSplitSeq !== null) return;
  const flow = flows(context).itemFlow(item.id);
  const step = flow?.steps.find((entry) => entry.id === item.flowStepId);
  if (!step?.role || isHumanStep(step) || step.role === "research" || step.role === "spec" || step.role === "plan") return;

  if (outcome !== "succeeded") {
    if (item.assigneeId) {
      const marker = `run-failed:${runId}`;
      const already = context.store.db
        .prepare(
          `SELECT 1 AS ok FROM company_work_comments
           WHERE work_item_id = ? AND body LIKE ? LIMIT 1`,
        )
        .get(item.id, `%${marker}%`) as { ok: number } | undefined;
      if (!already) {
        try {
          const reason = extractRunFailureReason(context, runId);
          new CommentService(context.store.db, clock).add({
            workItemId: item.id,
            authorKind: "employee",
            authorId: item.assigneeId,
            body: formatFailureReport({
              headline: `「${stepOutputName(step)}」这一轮我没能做完（${step.name}）`,
              reason,
              extra: "这次没有交出可验收的产出。",
              actions: ["回「改下吧」让我重跑", "点「重试／退回重写」", "写清要改的口径后再开跑"],
              marker,
            }),
          });
        } catch {
          /* ignore */
        }
      }
    }
    return;
  }

  const split = flows(context).splitStatus(item.id);
  if (split && !split.settled) {
    // Parent integrate/run can finish while children are still open — tell the owner
    // instead of silently skipping hand-in (looks like「做完了但没人说话」).
    if (item.assigneeId) {
      try {
        const pending = split.children.filter((child) =>
          child.state === "waiting_approval" || child.state === "submitted" || child.state === "verifying"
          || child.state === "in_progress" || child.state === "ready" || child.state === "blocked");
        const tree = context.company.org.tree(item.companyId);
        const nameOf = (id: string | null | undefined) =>
          (id ? tree.employees.find((entry) => entry.id === id)?.displayName : "") || "";
        const dashboard = formatSplitProgressSummary(
          split.children.map((child) => ({
            title: child.title,
            state: child.state,
            assigneeName: nameOf(child.assigneeId),
          })),
        );
        new CommentService(context.store.db, clock).add({
          workItemId: item.id,
          authorKind: "employee",
          authorId: item.assigneeId,
          body: formatEmployeeReport({
            headline: `本步汇总跑已结束，但还有 ${pending.length} 个子任务未全部收口`,
            summary: [
              `还不能正式交「${stepOutputName(step)}」。`,
              dashboard,
            ].filter(Boolean).join(" "),
            next: pending.some((child) => child.state === "blocked")
              ? "有子任务失败待修：回「改下吧」重跑，或说明怎么处理。"
              : pending.some((child) => child.state === "waiting_approval" || child.state === "submitted" || child.state === "verifying")
                ? "有子任务待你验收：核对后点「验收子任务并汇总」，或回「确认」。"
                : "还有子任务在执行/排队，完成后会再通知你。",
          }),
        });
      } catch {
        /* ignore */
      }
    }
    return;
  }
  const lifecycle = store(context);
  // Terminal notifications can fire twice for one run; do not hand in / comment again.
  if (lifecycle.listOutputs(item.id).some((output) => output.sourceKind === "run" && output.sourceRef === runId)) {
    return;
  }
  let body = normalizeHandedBodyMd(deps.runOutputs(item.id).at(-1) ?? "");
  const skills = assigneeSkills(deps, item);
  if (isUiDesignFlowStep(step) && hasUiRestoreFigmaSkill(skills)) {
    const gate = validateStrictFigmaRestoreDelivery({
      bodyMd: body,
      skills,
      workspaceRoot: resolveWorkItemWorkspaceRoot(context, item.projectId, item.assigneeId),
    });
    // Phase A HTML-only checkpoint (awaiting owner interaction confirm) may wait.
    // Claiming Figma done without link/prototype, or missing HTML, auto-returns.
    const mustReturn =
      !gate.phaseACheckpoint
      && !gate.ok
      && gate.issues.some((issue) =>
        issue.code === "missing_html_prototype"
        || issue.code === "missing_figma_link"
        || issue.code === "missing_prototype_handoff"
      );
    if (mustReturn) {
      const reason = `严格档视觉门禁未通过，已自动退回重做。\n${formatFigmaRestoreGateErrors(gate)}\n顺序：可点 HTML → 人工确认交互 → Figma 定稿 + Prototype 面板可见蓝线。前端：Dev Mode 看样式 + Prototype 看交互。不要求高保真 PNG 1:1。`;
      const handed = lifecycle.addOutput({
        companyId: item.companyId,
        workItemId: item.id,
        stepId: step.id,
        stepSeq: link.seq,
        status: "waiting",
        title: stepOutputName(step),
        bodyMd: body || "（执行完成，没有文字结果）",
        sourceKind: "run",
        sourceRef: runId,
        createdBy: item.assigneeId ?? "system",
      });
      lifecycle.returnOutput(item.id, step.id, reason);
      postStepHandoffComment(context, item, step, handed.bodyMd, handed.version);
      try {
        new CommentService(context.store.db, clock).add({
          workItemId: item.id,
          authorKind: "employee",
          authorId: item.assigneeId ?? item.ownerId,
          body: reason,
        });
      } catch {
        /* ignore */
      }
      void deps.requestRun(item.id);
      return;
    }
  }
  const handed = lifecycle.addOutput({
    companyId: item.companyId,
    workItemId: item.id,
    stepId: step.id,
    stepSeq: link.seq,
    status: isEmployeeLoop(item) || !step.confirm ? "delivered" : "waiting",
    title: stepOutputName(step),
    bodyMd: body || "（执行完成，没有文字结果）",
    sourceKind: "run",
    sourceRef: runId,
    createdBy: item.assigneeId ?? "system",
  });
  if (isEmployeeLoop(item)) {
    keepEmployeeLoopOpen(context, readItem(context, item.id));
    return;
  }
  if (step.confirm) {
    postStepHandoffComment(context, item, step, handed.bodyMd, handed.version);
    return;
  }
  if (step.role === "review") {
    const verdict = reviewVerdict(body);
    await advance(deps, item.id, verdict === "reject" ? "reject" : "pass", item.assigneeId ?? "system", verdict === "reject" ? firstLines(body) : undefined);
    return;
  }
  await advance(deps, item.id, "pass", item.assigneeId ?? "system", undefined);
}

/** The reviewer opens with 「结论：通过」 or 「结论：打回」. Anything unclear passes to your acceptance. */
export function reviewVerdict(text: string): "pass" | "reject" {
  const head = text.slice(0, 400);
  return /结论[:：]\s*(打回|不通过|驳回)/.test(head) ? "reject" : "pass";
}

function firstLines(text: string): string {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 4).join(" ").slice(0, 600);
}

/** Research steps finish when the workflow's formal report is ready and it waits at the research gate. */
export async function syncResearchSteps(deps: LifecycleDeps, companyId: string): Promise<void> {
  const { context } = deps;
  const rows = context.store.db
    .prepare(
      `SELECT ${itemColumns("w.")} FROM company_work_items w
       WHERE w.company_id = ? AND w.flow_step_id IS NOT NULL AND w.state NOT IN ('completed', 'cancelled')`,
    )
    .all(companyId) as ItemRow[];
  for (const item of rows) {
    const flow = flows(context).itemFlow(item.id);
    const step = flow?.steps.find((entry) => entry.id === item.flowStepId);
    if (!step || (step.role !== "research" && step.role !== "decision")) continue;
    const researchStep = flow!.steps.find((entry) => entry.role === "research");
    if (!researchStep) continue;
    const lifecycle = store(context);
    const existing = lifecycle.latest(item.id, researchStep.id);
    const briefId = researchBriefId(context, item.id);
    if (!briefId) continue;
    let status: ResearchStatus;
    try {
      status = deps.researchStatus({ companyId, projectId: item.projectId!, briefId });
    } catch {
      continue;
    }
    if (status.failureReason && step.role === "research") draftErrors.set(item.id, status.failureReason);
    if (!status.formalReport) continue;
    if (!existing || (existing.status === "returned" && existing.bodyMd !== status.formalReport)) {
      lifecycle.addOutput({
        companyId,
        workItemId: item.id,
        stepId: researchStep.id,
        stepSeq: item.flowStepSeq,
        status: "delivered",
        title: stepOutputName(researchStep),
        bodyMd: status.formalReport,
        sourceKind: "research_report",
        sourceRef: briefId,
        createdBy: item.assigneeId ?? "system",
      });
    }
    // A report you sent back is not a new result; wait for the re-research to deliver one.
    const handed = lifecycle.latest(item.id, researchStep.id);
    if (step.role === "research" && status.waitingAtGate && handed?.status !== "returned") {
      await advance(deps, item.id, "pass", "system", undefined);
    }
  }
}

// ─── actions ────────────────────────────────────────────────────────────

async function advance(
  deps: LifecycleDeps,
  workItemId: string,
  outcome: "pass" | "reject",
  actorId: string,
  reason: string | undefined,
): Promise<unknown> {
  const item = readItem(deps.context, workItemId);
  const moved = flows(deps.context).advance({ workItemId, outcome, actorId, expectedSeq: item.flowStepSeq, reason });
  if (!moved) return null;
  return deps.applyFlowMove(moved);
}

export async function lifecycleAct(
  deps: LifecycleDeps,
  input: {
    companyId: string;
    workItemId: string;
    action: LifecycleAction;
    actorId: string;
    expectedSeq: number;
    reason?: string;
    employeeId?: string;
    stepId?: string;
    childId?: string;
    bodyMd?: string;
    checked?: number[];
  },
): Promise<unknown> {
  const { context } = deps;
  const item = readItem(context, input.workItemId);
  if (item.companyId !== input.companyId) throw new LifecycleRequestError("work item not found");
  if (item.flowStepSeq !== input.expectedSeq) throw new LifecycleRequestError("这项工作已经被推进，请刷新后再操作");
  const flow = flows(context).itemFlow(item.id);
  if (!flow) throw new LifecycleRequestError("项目没有绑定流程");
  const step = flow.steps.find((entry) => entry.id === item.flowStepId);
  if (!step) throw new LifecycleRequestError("这项工作还没有进入流程");
  const role = roleOf(step);
  const reason = String(input.reason ?? "").trim().slice(0, 2_000);
  const lifecycle = store(context);
  const db = context.store.db;

  switch (input.action) {
    case "revise": {
      if (!step.confirm) throw new LifecycleRequestError("这一步不需要确认，不能直接改产出物");
      if (role === "decision" || role === "acceptance") {
        throw new LifecycleRequestError("立项和验收请用按钮操作，不要改产出物正文");
      }
      const waiting = lifecycle.latest(item.id, step.id);
      if (waiting?.status !== "waiting") throw new LifecycleRequestError("没有待确认的产出物可编辑");
      const bodyMd = String(input.bodyMd ?? "");
      if (!bodyMd.trim()) throw new LifecycleRequestError("正文不能为空");
      const revised = lifecycle.reviseWaitingOutput(item.id, step.id, bodyMd);
      return { revised: true, outputId: revised.id, version: revised.version };
    }
    case "pass": {
      if (role === "decision") {
        const report = lifecycle.latest(item.id, flow.steps.find((entry) => entry.role === "research")?.id ?? "");
        if (item.projectId && report) {
          deps.decideResearchGate({ companyId: item.companyId, projectId: item.projectId, outcome: "approved", rationale: reason || "立项" });
        }
        lifecycle.addOutput({ companyId: item.companyId, workItemId: item.id, stepId: step.id, stepSeq: item.flowStepSeq, status: "accepted", title: stepOutputName(step), bodyMd: `## 决定\n做。\n\n## 给需求的说明\n${reason || "无补充。"}`, sourceKind: "decision", createdBy: input.actorId });
        rememberStepPractice(context, item, "lesson", reason, step.name);
        return advance(deps, item.id, "pass", input.actorId, reason || undefined);
      }
      if (role === "acceptance") {
        const criteria = acceptanceCriteria(lifecycle.listOutputs(item.id), flow);
        const checked = new Set(input.checked ?? []);
        const missing = criteria.filter((_, index) => !checked.has(index)).length;
        if (missing) throw new LifecycleRequestError(`还有 ${missing} 条验收标准没勾选`);
        lifecycle.addOutput({ companyId: item.companyId, workItemId: item.id, stepId: step.id, stepSeq: item.flowStepSeq, status: "accepted", title: stepOutputName(step), bodyMd: `## 验收结果\n${criteria.map((c) => `- ✓ ${c}`).join("\n") || "通过。"}${reason ? `\n\n## 意见\n${reason}` : ""}`, sourceKind: "decision", createdBy: input.actorId });
        rememberStepPractice(context, item, "lesson", reason, step.name);
        return advance(deps, item.id, "pass", input.actorId, reason || undefined);
      }
      // Split build: children may be waiting_approval before the lead has an
      // integrated「waiting」output. Accept those children first, then kick
      // the lead integrate run — do not jump to review yet.
      const split = flows(context).splitStatus(item.id);
      if (split?.children.length && !split.settled) {
        const live = split.children.filter((child) => child.state === "in_progress");
        if (live.length) {
          throw new LifecycleRequestError(`还有 ${live.length} 个子任务在执行，等交稿后再确认`);
        }
        const blocked = split.children.filter((child) => child.state === "blocked");
        if (blocked.length) {
          throw new LifecycleRequestError(`还有 ${blocked.length} 个子任务待修复，修好并交稿后再确认`);
        }
        const pending = split.children.filter((child) =>
          child.state === "waiting_approval" || child.state === "submitted" || child.state === "verifying");
        if (pending.length) {
          for (const child of pending) {
            context.company.work.completeDelivery(child.id);
          }
          const after = flows(context).splitStatus(item.id);
          if (after?.settled) {
            try {
              await deps.requestRun(item.id);
            } catch (error) {
              throw new LifecycleRequestError(
                `子任务已验收，但汇总跑没启动：${error instanceof Error ? error.message : String(error)}`,
              );
            }
            return { acceptedChildren: true, integrating: true, childIds: pending.map((child) => child.id) };
          }
          return { acceptedChildren: true, integrating: false, childIds: pending.map((child) => child.id) };
        }
      }
      const waiting = handoffForCurrentStep(lifecycle.latest(item.id, step.id), item.flowStepSeq);
      if (waiting?.status !== "waiting") {
        // Children of this round are done, but the lead has not handed in a new
        // doc. The previous accepted version belongs to an earlier visit (often
        // already reviewed and sent back) and must not be confirmed again.
        if (split?.settled) {
          if (activeRunId(context, item.id)) {
            throw new LifecycleRequestError("汇总还在跑，交来新稿后再确认进审查");
          }
          try {
            await deps.requestRun(item.id);
          } catch (error) {
            throw new LifecycleRequestError(
              `这一轮还没有新的汇总稿，重新开跑失败：${error instanceof Error ? error.message : String(error)}`,
            );
          }
          return { integrating: true, awaitingHandoff: true };
        }
        throw new LifecycleRequestError(
          lifecycle.latest(item.id, step.id)
            ? "这一轮还没有新的待确认稿。上一版已经处理过，不能直接进下一步。"
            : "这一步还没有交来要确认的产出物",
        );
      }
      if (isUiDesignFlowStep(step) && hasUiRestoreFigmaSkill(assigneeSkills(deps, item))) {
        if (!bodyHasFigmaDeliveryLink(waiting.bodyMd || "")) {
          throw new LifecycleRequestError("严格档需先交出 Figma 链接再确认进方案");
        }
        const gate = validateStrictFigmaRestoreDelivery({
          bodyMd: waiting.bodyMd || "",
          skills: assigneeSkills(deps, item),
          workspaceRoot: resolveWorkItemWorkspaceRoot(deps.context, item.projectId, item.assigneeId),
          requireFinalDualDelivery: true,
        });
        if (!gate.ok || gate.phaseACheckpoint) {
          throw new LifecycleRequestError(
            gate.phaseACheckpoint
              ? "当前还是 Phase A（可点 HTML 待确认交互），不能进方案。请先确认交互，再等 Figma 定稿 + Prototype 蓝线交齐后确认。"
              : `严格档视觉门禁未通过，不能确认进方案：\n${formatFigmaRestoreGateErrors(gate)}`,
          );
        }
      }
      const accepted = lifecycle.acceptOutput(item.id, step.id);
      if (role === "spec" || role === "plan") {
        const draft = context.company.gates.upsertDraft({ workItemId: item.id, kind: role, content: accepted.bodyMd, actorId: item.assigneeId ?? input.actorId });
        context.company.gates.acceptArtifact({ artifactId: draft.id, actorId: input.actorId });
      }
      if (role === "build") {
        acceptSyncedDocsFromBuildHandoff(context, {
          workItemId: item.id,
          bodyMd: accepted.bodyMd,
          actorId: input.actorId,
          assigneeId: item.assigneeId,
        });
      }
      rememberStepPractice(context, item, "lesson", reason, step.name);
      return advance(deps, item.id, "pass", input.actorId, reason || undefined);
    }
    case "reject": {
      if (!reason) throw new LifecycleRequestError("退回或打回要写原因");
      rememberStepPractice(context, item, "gate", reason, step.name);
      if (role === "decision") {
        if (item.projectId) deps.decideResearchGate({ companyId: item.companyId, projectId: item.projectId, outcome: "changes_requested", rationale: reason });
        const research = flow.steps.find((entry) => entry.role === "research");
        if (research) {
          lifecycle.returnOutput(item.id, research.id, reason);
          reviseResearchBrief(context, item, reason);
        }
        return advance(deps, item.id, "reject", input.actorId, reason);
      }
      if (role === "acceptance") return advance(deps, item.id, "reject", input.actorId, reason);
      // An employee's output goes back for a new version within the same step.
      lifecycle.returnOutput(item.id, step.id, reason);
      db.prepare(
        `UPDATE company_work_items SET state = 'in_progress', paused_at = NULL, updated_at = ? WHERE id = ?`,
      ).run(clock.now(), item.id);
      kickoff.delete(kickoffKey(item));
      draftErrors.delete(item.id);
      if (role === "spec" || role === "plan") void draftStep(deps, item.id, step, item.flowStepSeq);
      else await deps.requestRun(item.id);
      return { returned: true };
    }
    case "continue": {
      // Same-step next phase (e.g. style picked → build prototype). Not a reject.
      if (!reason) throw new LifecycleRequestError("继续要写明你的选择，例如：选A");
      if (role === "decision" || role === "acceptance") {
        throw new LifecycleRequestError("立项和验收请用确认或打回，不能用继续");
      }
      if (!step.confirm) throw new LifecycleRequestError("这一步不需要确认，不能分段继续");
      const waiting = lifecycle.latest(item.id, step.id);
      if (waiting?.status !== "waiting") throw new LifecycleRequestError("没有待确认的产出物可继续");
      //「选A」等短句按负责人技能展开：普通→HTML；ui-restore-figma→严格 Figma。
      const continueNote = expandStyleContinueReason(reason, {
        skills: assigneeSkills(deps, item),
      });
      lifecycle.continueWaitingOutput(item.id, step.id, continueNote);
      db.prepare(
        `UPDATE company_work_items SET state = 'in_progress', paused_at = NULL, updated_at = ? WHERE id = ?`,
      ).run(clock.now(), item.id);
      kickoff.delete(kickoffKey(item));
      draftErrors.delete(item.id);
      if (role === "spec" || role === "plan") void draftStep(deps, item.id, step, item.flowStepSeq);
      else await deps.requestRun(item.id);
      return { continued: true };
    }
    case "drop": {
      if (role !== "decision") throw new LifecycleRequestError("只有立项这一步可以决定不做");
      if (item.projectId) deps.decideResearchGate({ companyId: item.companyId, projectId: item.projectId, outcome: "stopped", rationale: reason || "不做" });
      lifecycle.addOutput({ companyId: item.companyId, workItemId: item.id, stepId: step.id, stepSeq: item.flowStepSeq, status: "accepted", title: stepOutputName(step), bodyMd: `## 决定\n不做。${reason ? `\n\n${reason}` : ""}`, sourceKind: "decision", createdBy: input.actorId });
      db.prepare(`UPDATE company_work_items SET state = 'cancelled', updated_at = ? WHERE id = ?`).run(clock.now(), item.id);
      return { dropped: true };
    }
    case "pause": {
      const active = activeRunId(context, item.id);
      if (active) context.executor?.cancelRun(active, "paused by owner");
      db.prepare(`UPDATE company_work_items SET paused_at = ?, updated_at = ? WHERE id = ?`).run(clock.now(), clock.now(), item.id);
      return { paused: true };
    }
    case "retryChild": {
      const childId = String(input.childId || "").trim();
      if (!childId) throw new LifecycleRequestError("要指定要修复的子任务");
      const split = flows(context).splitStatus(item.id);
      const child = split?.children.find((entry) => entry.id === childId);
      if (!child) throw new LifecycleRequestError("子任务不属于当前开发步骤");
      if (child.state !== "blocked") {
        throw new LifecycleRequestError("只有「待修复」的子任务能点修复（待验收的请用确认或对话点名改）");
      }
      const rejected = enteredCurrentStepByReject(flows(context), item);
      const directive = clipChildRetryDirective(reason || rejected.reason || "");
      rememberStepPractice(context, item, "gate", directive, step.name, child.assigneeId);
      const activeChildRun = activeRunId(context, childId);
      if (activeChildRun) context.executor?.cancelRun(activeChildRun, "owner retry child");
      db.prepare(
        `UPDATE company_work_items SET state = 'in_progress', paused_at = NULL, updated_at = ? WHERE id = ?`,
      ).run(clock.now(), childId);
      draftErrors.delete(childId);
      kickoff.delete(kickoffKey({ id: childId, flowStepSeq: item.flowStepSeq }));
      try {
        const who = child.assigneeId
          ? (context.company.org.tree(item.companyId).employees.find((entry) => entry.id === child.assigneeId)?.displayName || child.assigneeId)
          : "子任务";
        new CommentService(context.store.db, clock).add({
          workItemId: item.id,
          authorKind: "human",
          authorId: input.actorId,
          body: `点了「修复」：只重跑「${who}」待修复子任务。`,
        });
      } catch {
        /* ignore */
      }
      const run = await deps.requestRun(childId, { ownerDirective: directive });
      return { retriedChild: true, childId, run };
    }
    case "resume": {
      const active = activeRunId(context, item.id);
      if (active) context.executor?.cancelRun(active, "restarted by owner");
      db.prepare(`UPDATE company_work_items SET paused_at = NULL, updated_at = ? WHERE id = ?`).run(clock.now(), item.id);
      draftErrors.delete(item.id);
      kickoff.delete(kickoffKey(item));
      return restartStep(deps, item.id, step);
    }
    case "reassign": {
      const employeeId = String(input.employeeId ?? "");
      const tree = context.company.org.tree(item.companyId);
      if (!tree.employees.some((entry) => entry.id === employeeId && entry.status === "active")) {
        throw new LifecycleRequestError("employee not found");
      }
      const denied = deps.accessDenied(item.companyId, employeeId, null);
      if (denied) throw new LifecycleRequestError(denied);
      const active = activeRunId(context, item.id);
      if (active) context.executor?.cancelRun(active, "reassigned");
      db.prepare(`UPDATE company_work_items SET assignee_id = ?, updated_at = ? WHERE id = ?`).run(employeeId, clock.now(), item.id);
      return restartStep(deps, item.id, step);
    }
    case "reopen": {
      if (item.state !== "completed" && item.state !== "cancelled") throw new LifecycleRequestError("只有已完成或不做的工作可以重新打开");
      const target = item.state === "cancelled"
        ? flow.steps.find((entry) => entry.role === "decision")
        : flow.steps.find((entry) => entry.role === "acceptance");
      if (!target) throw new LifecycleRequestError("流程里没有可以回到的步骤");
      db.prepare(`UPDATE company_work_items SET state = 'ready', updated_at = ? WHERE id = ?`).run(clock.now(), item.id);
      const moved = flows(context).moveTo({ workItemId: item.id, stepId: target.id, actorId: input.actorId, expectedSeq: item.flowStepSeq, reason: "重新打开" });
      return deps.applyFlowMove(moved);
    }
    case "rewind": {
      if (!reason) throw new LifecycleRequestError("退回要写原因");
      if (item.state === "completed" || item.state === "cancelled") {
        throw new LifecycleRequestError("已完成或不做的工作请用「重新打开」");
      }
      const targetId = String(input.stepId ?? "").trim();
      if (!targetId) throw new LifecycleRequestError("请选择要退回的步骤");
      const fromIndex = flow.steps.findIndex((entry) => entry.id === item.flowStepId);
      const toIndex = flow.steps.findIndex((entry) => entry.id === targetId);
      const target = toIndex >= 0 ? flow.steps[toIndex] : undefined;
      if (!target || fromIndex < 0 || toIndex >= fromIndex) {
        throw new LifecycleRequestError("只能退回到流程里更早的一步");
      }
      if (target.terminal) throw new LifecycleRequestError("不能退回到已完成列");
      let skipped: string[] = [];
      try {
        skipped = JSON.parse(item.skippedJson) as string[];
      } catch {
        skipped = [];
      }
      if (skipped.includes(target.id)) throw new LifecycleRequestError(`「${target.name}」已被跳过，不能退回去`);
      const active = activeRunId(context, item.id);
      if (active) context.executor?.cancelRun(active, `rewound to ${target.name}`);
      rememberStepPractice(context, item, "gate", reason, target.name);
      kickoff.delete(kickoffKey(item));
      draftErrors.delete(item.id);
      const currentLatest = lifecycle.latest(item.id, step.id);
      if (currentLatest && currentLatest.status !== "returned" && currentLatest.status !== "accepted") {
        lifecycle.returnOutput(item.id, step.id, reason);
      }
      if (roleOf(target) === "research") {
        if (item.projectId) {
          deps.decideResearchGate({
            companyId: item.companyId,
            projectId: item.projectId,
            outcome: "changes_requested",
            rationale: reason,
          });
        }
        lifecycle.returnOutput(item.id, target.id, reason);
        reviseResearchBrief(context, item, reason);
      }
      db.prepare(`UPDATE company_work_items SET paused_at = NULL, state = 'ready', updated_at = ? WHERE id = ?`).run(clock.now(), item.id);
      const moved = flows(context).moveTo({
        workItemId: item.id,
        stepId: target.id,
        actorId: input.actorId,
        expectedSeq: item.flowStepSeq,
        reason,
      });
      const result = await deps.applyFlowMove(moved);
      // Board rewind to research must start a new run even if an older brief already
      // has a delivered report; reviseResearchBrief made a new brief, force-enter it.
      if (roleOf(target) === "research") {
        await enterResearch(deps, readItem(context, item.id), true);
      }
      return result;
    }
    default:
      throw new LifecycleRequestError("unknown action");
  }
}

/** Re-run whatever the current step does, after a pause or a change of hands. */
async function restartStep(deps: LifecycleDeps, workItemId: string, step: FlowStep): Promise<unknown> {
  const item = readItem(deps.context, workItemId);
  const role = roleOf(step);
  if (role === "spec" || role === "plan") {
    void draftStep(deps, workItemId, step, item.flowStepSeq);
    return { restarted: true };
  }
  if (role === "research") {
    await enterResearch(deps, item, true);
    return { restarted: true };
  }
  if (isHumanStep(step)) return { restarted: false };
  return deps.requestRun(workItemId);
}

function activeRunId(context: ForgeDaemonContext, workItemId: string): string | null {
  const links = context.store.db
    .prepare(`SELECT run_id AS runId FROM company_run_links WHERE work_item_id = ? AND TRIM(run_id) <> '' ORDER BY created_at DESC, rowid DESC`)
    .all(workItemId) as Array<{ runId: string }>;
  for (const { runId } of links) {
    const run = context.executionStore.getRun(runId);
    if (run && !isTerminalRunState(run.state)) return runId;
  }
  // Split parents only route; the live coding run sits on a child.
  const split = flows(context).splitStatus(workItemId);
  if (!split?.children.length) return null;
  for (const child of split.children) {
    const childRunId = activeRunIdOnItem(context, child.id);
    if (childRunId) return childRunId;
  }
  return null;
}

function activeRunIdOnItem(context: ForgeDaemonContext, workItemId: string): string | null {
  const links = context.store.db
    .prepare(`SELECT run_id AS runId FROM company_run_links WHERE work_item_id = ? AND TRIM(run_id) <> '' ORDER BY created_at DESC, rowid DESC`)
    .all(workItemId) as Array<{ runId: string }>;
  for (const { runId } of links) {
    const run = context.executionStore.getRun(runId);
    if (run && !isTerminalRunState(run.state)) return runId;
  }
  return null;
}

export type ActiveRunProgress = {
  runId: string;
  sessionId: string | null;
  state: string;
  step: number | null;
  headline: string;
  detail: string;
  currentFile: string | null;
  filesTouched: number;
  elapsedSec: number;
  updatedAt: string | null;
};

function sessionIdForRun(context: ForgeDaemonContext, runId: string): string | null {
  const row = context.store.db
    .prepare(
      `SELECT json_extract(envelope_json, '$.data.sessionId') AS sessionId
       FROM core_events
       WHERE run_id = ? AND json_extract(envelope_json, '$.data.sessionId') IS NOT NULL
       ORDER BY sequence ASC LIMIT 1`,
    )
    .get(runId) as { sessionId?: string } | undefined;
  const id = String(row?.sessionId || "").trim();
  return id || null;
}

function shortPath(path: string): string {
  const parts = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/") || path;
  return parts.slice(-2).join("/");
}

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s ? `${m}分${s}秒` : `${m}分钟`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}小时${rm}分` : `${h}小时`;
}

/** Best-effort failure blurb for owner-facing reports (never dump stacks). */
export function extractRunFailureReason(context: ForgeDaemonContext, runId: string): string {
  try {
    const attempt = context.store.db
      .prepare(
        `SELECT error_json AS errorJson FROM core_attempts
         WHERE run_id = ? AND state IN ('failed', 'cancelled', 'abandoned')
         ORDER BY updated_at DESC, id DESC LIMIT 1`,
      )
      .get(runId) as { errorJson?: string } | undefined;
    if (attempt?.errorJson) {
      try {
        const parsed = JSON.parse(attempt.errorJson) as { message?: string; error?: string };
        const msg = String(parsed.message || parsed.error || "").replace(/\s+/g, " ").trim();
        if (msg) return msg.slice(0, 160);
      } catch {
        const raw = String(attempt.errorJson).replace(/\s+/g, " ").trim();
        if (raw && raw !== "{}" && raw !== "null") return raw.slice(0, 160);
      }
    }
  } catch {
    /* ignore schema drift */
  }
  try {
    const sessionId = sessionIdForRun(context, runId);
    if (sessionId) {
      const row = context.store.db
        .prepare(
          `SELECT payload FROM session_events
           WHERE session_id = ? AND event_type IN ('error', 'status', 'run_failed')
           ORDER BY id DESC LIMIT 8`,
        )
        .all(sessionId) as Array<{ payload: string }>;
      for (const entry of row) {
        try {
          const payload = JSON.parse(entry.payload) as { message?: string; error?: string };
          const msg = String(payload.message || payload.error || "").replace(/\s+/g, " ").trim();
          if (msg && !/started|running|ok/i.test(msg)) return msg.slice(0, 160);
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  const run = context.executionStore.getRun(runId);
  if (run?.state === "cancelled") return "执行被取消。";
  if (run?.state === "failed") return "执行失败（未带回更细原因）。";
  return "";
}

/**
 * Mid-run progress ping so owners are not left staring at「执行中」with no chat.
 * Posts at most once per run after ~90s.
 */
export function maybePostRunProgressPing(
  context: ForgeDaemonContext,
  workItemId: string,
  nowMs = Date.now(),
): boolean {
  const progress = activeRunProgress(context, workItemId, nowMs);
  if (!progress?.runId || progress.elapsedSec < 90) return false;
  const item = readItem(context, workItemId);
  const who = item.assigneeId;
  if (!who) return false;
  const marker = `progress-ping:${progress.runId}`;
  const already = context.store.db
    .prepare(
      `SELECT 1 AS ok FROM company_work_comments
       WHERE work_item_id = ? AND body LIKE ? LIMIT 1`,
    )
    .get(workItemId, `%${marker}%`) as { ok: number } | undefined;
  if (already) return false;
  try {
    new CommentService(context.store.db, clock).add({
      workItemId,
      authorKind: "employee",
      authorId: who,
      body: formatEmployeeReport({
        headline: `进度同步（已跑 ${formatElapsed(progress.elapsedSec)}）`,
        summary: progress.headline || "还在执行中。",
        next: "完成后会正式交稿汇报；若要改口径可先在此说明。",
        marker,
      }),
    });
    return true;
  } catch {
    return false;
  }
}

/** Live snippet for board/workbench so owners can feel build progress without opening the run UI. */
export function activeRunProgress(
  context: ForgeDaemonContext,
  workItemId: string,
  nowMs = Date.now(),
): ActiveRunProgress | null {
  const runId = activeRunId(context, workItemId);
  if (!runId) return null;
  const run = context.executionStore.getRun(runId);
  if (!run || isTerminalRunState(run.state)) return null;

  const createdMs = Date.parse(String(run.createdAt || "")) || nowMs;
  const elapsedSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
  const sessionId = sessionIdForRun(context, runId);

  let step: number | null = null;
  let statusMessage = "";
  let currentFile: string | null = null;
  let currentTool = "";
  let updatedAt: string | null = null;
  const touched = new Set<string>();

  if (sessionId) {
    // Ignore thinking_delta floods — only activity that owners can feel.
    const rows = context.store.db
      .prepare(
        `SELECT event_type AS eventType, payload, emitted_at_ms AS emittedAtMs
         FROM session_events
         WHERE session_id = ?
           AND event_type IN (
             'status', 'step_start', 'tool_start', 'tool_end',
             'runtime_activity', 'patch_proposed'
           )
         ORDER BY id DESC
         LIMIT 80`,
      )
      .all(sessionId) as Array<{ eventType: string; payload: string; emittedAtMs: number }>;

    for (const row of rows) {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(row.payload) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (!updatedAt && row.emittedAtMs) {
        updatedAt = new Date(row.emittedAtMs).toISOString();
      }
      if (step == null && row.eventType === "step_start" && typeof payload.step === "number") {
        step = payload.step;
      }
      if (!statusMessage && row.eventType === "status" && typeof payload.message === "string") {
        statusMessage = payload.message.trim();
      }
      const path =
        (typeof payload.path === "string" && payload.path)
        || (payload.args && typeof (payload.args as { path?: string }).path === "string"
          ? (payload.args as { path: string }).path
          : "");
      if (path && (row.eventType === "tool_start" || row.eventType === "tool_end" || row.eventType === "runtime_activity" || row.eventType === "patch_proposed")) {
        const base = shortPath(path);
        touched.add(base);
        if (!currentFile) currentFile = base;
      }
      if (!currentTool && row.eventType === "tool_start" && typeof payload.name === "string") {
        currentTool = payload.name;
      }
      if (row.eventType === "tool_end" && typeof payload.name === "string" && /write|patch/i.test(payload.name)) {
        const result = String(payload.result || "");
        const m = result.match(/(?:Created|Applied|Updated|Edited)[^:]*:\s*([^\s"']+)/i)
          || result.match(/"path"\s*:\s*"([^"]+)"/);
        if (m?.[1]) touched.add(shortPath(m[1]));
      }
    }
  }

  const bits: string[] = [];
  if (step != null) bits.push(`第 ${step} 步`);
  if (currentFile) bits.push(`正在改 ${currentFile}`);
  else if (statusMessage) bits.push(statusMessage.replace(/…+$/, "…"));
  else if (currentTool) bits.push(`调用 ${currentTool}`);
  else bits.push(run.state === "waiting" ? "等待确认" : "刚启动");
  if (touched.size) bits.push(`已动 ${touched.size} 个文件`);
  bits.push(`已跑 ${formatElapsed(elapsedSec)}`);

  const ownerLabel = runOwnerLabel(context, workItemId, runId);
  if (ownerLabel) bits.unshift(ownerLabel);
  const headline = bits.slice(0, 2).join(" · ");
  const detail = bits.join(" · ");

  return {
    runId,
    sessionId,
    state: run.state,
    step,
    headline,
    detail,
    currentFile,
    filesTouched: touched.size,
    elapsedSec,
    updatedAt,
  };
}

/** When progress is a split child's run, name who is coding. */
function runOwnerLabel(context: ForgeDaemonContext, parentOrItemId: string, runId: string): string | null {
  const link = context.store.db
    .prepare(
      `SELECT work_item_id AS workItemId FROM company_run_links
       WHERE run_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(runId) as { workItemId?: string } | undefined;
  const workItemId = String(link?.workItemId || "").trim();
  if (!workItemId || workItemId === parentOrItemId) return null;
  const row = context.store.db
    .prepare(
      `SELECT e.display_name AS name
       FROM company_work_items w
       LEFT JOIN company_employees e ON e.id = w.assignee_id
       WHERE w.id = ?`,
    )
    .get(workItemId) as { name?: string } | undefined;
  const name = String(row?.name || "").trim();
  return name || null;
}

/** Latest output counts only when it was produced on this visit to the step. */
export function handoffForCurrentStep<T extends { stepSeq: number }>(
  latest: T | null | undefined,
  stepSeq: number,
): T | null {
  if (!latest || latest.stepSeq !== stepSeq) return null;
  return latest;
}

/** Keep retryChild directives short — full review dumps make requestRun feel hung. */
export function clipChildRetryDirective(reason: string): string {
  const text = String(reason || "").trim();
  if (!text) {
    return "按失败/打回原因修复本子任务并交稿；不要改其他子任务范围。";
  }
  const section = text.match(/(?:阻塞项|问题清单)[^\n]*(?:\n(?!##\s)[^\n]*)*/)?.[0] || text;
  const core = section.replace(/\s+/g, " ").trim().slice(0, 500);
  return `${core}\n\n只修本子任务范围内的问题并交稿；不要改其他子任务范围。`;
}

/**
 * When the owner confirms a build handoff, fold「需求文档（同步稿）」/
 * 「技术方案（同步稿）」into newly accepted gate artifacts so review sees
 * discussion-driven scope. Missing sections do not block advance.
 */
export function acceptSyncedDocsFromBuildHandoff(
  context: ForgeDaemonContext,
  input: {
    workItemId: string;
    bodyMd: string;
    actorId: string;
    assigneeId: string | null;
  },
): { spec: boolean; plan: boolean; missing: string[] } {
  const synced = extractBuildSyncedDocs(input.bodyMd);
  const missing: string[] = [];
  if (!synced.spec) missing.push("需求文档（同步稿）");
  if (!synced.plan) missing.push("技术方案（同步稿）");
  const actorId = input.actorId || input.assigneeId || "system";
  let spec = false;
  let plan = false;
  if (synced.spec) {
    const draft = context.company.gates.upsertDraft({
      workItemId: input.workItemId,
      kind: "spec",
      content: synced.spec,
      actorId,
    });
    context.company.gates.acceptArtifact({ artifactId: draft.id, actorId });
    spec = true;
  }
  if (synced.plan) {
    const draft = context.company.gates.upsertDraft({
      workItemId: input.workItemId,
      kind: "plan",
      content: synced.plan,
      actorId,
    });
    context.company.gates.acceptArtifact({ artifactId: draft.id, actorId });
    plan = true;
  }
  if (missing.length) {
    try {
      new CommentService(context.store.db, clock).add({
        workItemId: input.workItemId,
        authorKind: "employee",
        authorId: input.assigneeId || actorId,
        body: `/note 开发交稿已确认进审查，但缺：${missing.join("、")}。审查仍对照上一版已接受需求/方案；若有讨论追加范围，下一轮交稿请补「需求文档（同步稿）」「技术方案（同步稿）」。`,
      });
    } catch {
      /* ignore */
    }
  }
  return { spec, plan, missing };
}

/** Numbered or bulleted lines under the accepted spec's 「验收标准」 section. */
export function acceptanceCriteria(outputs: StepOutput[], flow: CompanyFlow): string[] {
  const specStep = flow.steps.find((step) => step.role === "spec");
  if (!specStep) return [];
  const spec = [...outputs].reverse().find((output) => output.stepId === specStep.id && output.status === "accepted");
  if (!spec) return [];
  const match = spec.bodyMd.match(/^#{1,4}\s*验收标准[^\n]*\n([\s\S]*?)(?=^#{1,4}\s|$(?![\s\S]))/m);
  if (!match) return [];
  return match[1]!
    .split("\n")
    .map((line) => line.trim().replace(/^(\d+[.、)]|[-*•])\s*/, "").trim())
    .filter((line, index, all) => line && all.indexOf(line) === index)
    .slice(0, 20);
}

// ─── projections ────────────────────────────────────────────────────────

function isEmployeeLoop(item: { expectedOutcome?: string | null }): boolean {
  return String(item.expectedOutcome || "").startsWith("循环");
}

/** A finished loop round is filed, not sent to review. The next cron starts another run. */
function keepEmployeeLoopOpen(context: ForgeDaemonContext, item: ItemRow): ItemRow {
  if (!isEmployeeLoop(item) || activeRunId(context, item.id)) return item;
  const now = clock.now();
  if (item.flowStepId) {
    context.store.db
      .prepare(
        `UPDATE company_step_outputs
         SET status = 'delivered', updated_at = ?
         WHERE work_item_id = ? AND step_id = ? AND status = 'waiting'`,
      )
      .run(now, item.id, item.flowStepId);
  }
  if (item.state === "waiting_approval" || item.state === "submitted" || item.state === "verifying") {
    context.store.db
      .prepare(`UPDATE company_work_items SET state = 'in_progress', updated_at = ? WHERE id = ?`)
      .run(now, item.id);
  }
  const marker = "loop-kept";
  const already = context.store.db
    .prepare(
      `SELECT 1 AS ok FROM company_work_comments WHERE work_item_id = ? AND body LIKE ? LIMIT 1`,
    )
    .get(item.id, `%${marker}%`) as { ok: number } | undefined;
  if (!already && item.assigneeId) {
    try {
      new CommentService(context.store.db, clock).add({
        workItemId: item.id,
        authorKind: "employee",
        authorId: item.assigneeId,
        body: formatEmployeeReport({
          headline: `这一轮先收下（${item.expectedOutcome}）`,
          summary: "这是周期性任务，做完一轮不会停在审核里。",
          next: "到点会再跑一轮，不用点确认。",
          marker,
        }),
      });
    } catch {
      /* ignore */
    }
  }
  return readItem(context, item.id);
}

function displayStatus(context: ForgeDaemonContext, item: ItemRow, step: FlowStep | undefined, latest: StepOutput | null, enteredByReject: boolean): LifecycleStatus {
  if (item.state === "cancelled") return "dropped";
  if (item.state === "completed" || step?.terminal) return "done";
  if (item.pausedAt) return "paused";
  if (isHumanStep(step)) return "wait_you";
  if (latest && latest.stepId === step?.id && latest.status === "waiting") {
    if (step?.role === "custom" && latest.stepSeq === item.flowStepSeq && latest.bodyMd.includes("-browser-account")) {
      const submission = publishReview(context, latest, `${item.title}\n${item.problem}`)?.submission;
      if (submission) return submission.status;
    }
    return "wait_you";
  }
  // Owner-facing gate states beat a stale / interrupted run link — otherwise the
  // workbench stays on「执行中」after the agent already finished (or was recovered).
  if (item.state === "waiting_approval" || item.state === "submitted" || item.state === "verifying") {
    return "wait_you";
  }
  if (drafting.has(item.id)) return "running";
  if (activeRunId(context, item.id)) return "running";
  // Split rework after a reject: child terminal/gate states beat the stale
  // 「被打回」badge so the board reflects what actually needs the owner now.
  const split = flows(context).splitStatus(item.id);
  if (split?.children.length) {
    const live = split.children.some((child) => child.state === "in_progress");
    if (live) return "running";
    const waiting = split.children.some((child) =>
      child.state === "waiting_approval" || child.state === "submitted" || child.state === "verifying");
    if (waiting) return "wait_you";
    if (split.children.some((child) => child.state === "ready")) return "queued";
    // Children finished running (blocked / cancelled / completed) but parent has
    // not integrated yet — never keep the parent badge on「执行中」or「被打回」.
    if (split.children.some((child) => child.state === "blocked")) return "wait_you";
    if (split.settled) return "wait_you";
  }
  if (enteredByReject) return "returned";
  if (item.state === "ready" && step && (step.role === "build" || step.role === "review" || step.role === "custom")) return "queued";
  if (item.state === "blocked") return "returned";
  if (isEmployeeLoop(item) && !activeRunId(context, item.id)) return "queued";
  return "running";
}

function enteredCurrentStepByReject(service: FlowService, item: ItemRow): { byReject: boolean; reason: string | null; from: string | null } {
  const entered = service.history(item.id).filter((event) => event.seq === item.flowStepSeq && event.cause !== "route" && event.cause !== "split").at(-1);
  return { byReject: entered?.cause === "reject", reason: entered?.reason ?? null, from: entered?.fromStepId ?? null };
}

function projectWorkspaces(context: ForgeDaemonContext, projectId: string): Array<{ id: string; rootPath: string }> {
  const groupId = getProjectWorkspaceGroupId(context.store.db, projectId);
  if (!groupId || !context.workspaceGroups) return [];
  return context.workspaceGroups.listBindings(groupId).map((binding) => ({ id: binding.workspaceId, rootPath: binding.rootPath }));
}

/** Prefer project-bound root; fall back to the assignee's primary write workspace. */
function resolveWorkItemWorkspaceRoot(
  context: ForgeDaemonContext,
  projectId: string | null,
  assigneeId: string | null,
): string | null {
  if (projectId) {
    const bound = projectWorkspaces(context, projectId)[0]?.rootPath?.trim();
    if (bound) return bound;
  }
  if (!assigneeId) return null;
  const row = context.store.db
    .prepare(
      `SELECT w.root_path AS rootPath
       FROM company_employee_workspaces ew
       JOIN core_workspaces w ON w.id = ew.workspace_id
       WHERE ew.employee_id = ?
       ORDER BY ew.is_default DESC, ew.created_at ASC
       LIMIT 1`,
    )
    .get(assigneeId) as { rootPath?: string } | undefined;
  const root = row?.rootPath?.trim();
  return root || null;
}

export type WorkPanelStage = "plan" | "todo" | "doing" | "review" | "done" | "blocked" | "cancelled";

/**
 * Roll every flow's tasks into one status board. This is not the flow template:
 * columns are where the work sits now, not which step the template defines.
 */
export function employeeLoopSchedule(every: string): { cron: string; label: string } | null {
  if (every === "hourly") return { cron: "0 * * * *", label: "循环 · 每小时" };
  if (every === "daily") return { cron: "0 9 * * *", label: "循环 · 每天 09:00" };
  if (every === "weekly") return { cron: "0 9 * * 1", label: "循环 · 每周一 09:00" };
  return null;
}

export function workPanelStage(input: {
  status: string;
  stepRole?: string | null;
  draftError?: string | null;
  loop?: boolean;
}): WorkPanelStage {
  const status = String(input.status || "");
  const role = String(input.stepRole || "");
  if (status === "dropped" || status === "cancelled") return "cancelled";
  if (status === "done" || status === "completed") return "done";
  if (status === "returned" || status === "blocked" || status === "rejected" || input.draftError) return "blocked";
  if (status === "submitted" || status === "reviewing" || status === "published") return "review";
  if (input.loop && (status === "queued" || status === "running")) return "doing";
  if (role === "review" || role === "acceptance") return "review";
  if (status === "wait_you" && role !== "research" && role !== "decision") return "review";
  if (status === "running") return "doing";
  if (status === "draft" || role === "research" || role === "decision" || !role) return "plan";
  if (status === "queued" || status === "paused") return "todo";
  return "doing";
}

function boardItemSummary(item: { problem?: string; expectedOutcome?: string }): string {
  const problem = String(item.problem || "").replace(/\s+/g, " ").trim();
  const loop = String(item.expectedOutcome || "").startsWith("循环")
    ? String(item.expectedOutcome).replace(/\s+/g, " ").trim()
    : "";
  return [loop, problem].filter(Boolean).join(" · ").slice(0, 120);
}

export function lifecycleBoard(deps: LifecycleDeps, companyId: string): Record<string, unknown> {
  const { context } = deps;
  const flow = ensureLifecycleFlow(deps, companyId);
  const service = flows(context);
  const lifecycle = store(context);
  const tree = context.company.org.tree(companyId);
  const name = (id: string | null) => (id ? tree.employees.find((entry) => entry.id === id)?.displayName ?? id : null);
  const projects = context.store.db
    .prepare(`SELECT id, title, flow_id AS flowId, state FROM company_projects WHERE company_id = ? ORDER BY created_at`)
    .all(companyId) as Array<{ id: string; title: string; flowId: string | null; state: string }>;
  const rows = context.store.db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM company_work_items
       WHERE company_id = ? AND flow_step_id IS NOT NULL AND parent_id IS NULL AND flow_split_seq IS NULL
       ORDER BY updated_at DESC`,
    )
    .all(companyId) as ItemRow[];
  const items = rows.map((row) => {
    const itemFlow = service.itemFlow(row.id);
    const step = itemFlow?.steps.find((entry) => entry.id === row.flowStepId);
    const item = keepEmployeeLoopOpen(context, resumeIdleStep(deps, row, step));
    const latest = step ? lifecycle.latest(item.id, step.id) : null;
    const rejected = enteredCurrentStepByReject(service, item);
    const status = displayStatus(context, item, step, latest, rejected.byReject);
    const split = service.splitStatus(item.id);
    const runProgress = status === "running" || status === "queued"
      ? activeRunProgress(context, item.id)
      : null;
    const draftError = draftErrors.get(item.id) ?? null;
    return {
      id: item.id,
      title: item.title,
      summary: boardItemSummary(item),
      projectId: item.projectId,
      flowId: itemFlow?.id ?? null,
      stepId: item.flowStepId,
      seq: item.flowStepSeq,
      status,
      stage: workPanelStage({ status, stepRole: step?.role, draftError, loop: isEmployeeLoop(item) }),
      owner: status === "wait_you" && isHumanStep(step) ? "你" : name(item.assigneeId),
      assigneeId: item.assigneeId,
      waitingOutput: status === "wait_you" && latest?.status === "waiting" ? { name: latest.title, version: latest.version } : null,
      runProgress,
      subtasks: split ? { done: split.children.filter((c) => c.state === "completed").length, total: split.children.length } : null,
      materials: lifecycle.listMaterials(item.id).length,
      draftError,
      updatedAt: item.updatedAt,
    };
  });
  const drafts = context.store.db
    .prepare(
      `SELECT ${ITEM_COLUMNS} FROM company_work_items
       WHERE company_id = ? AND parent_id IS NULL AND flow_split_seq IS NULL AND flow_step_id IS NULL
         AND state <> 'cancelled'
       ORDER BY updated_at DESC`,
    )
    .all(companyId) as ItemRow[];
  for (const item of drafts) {
    const status = item.state === "cancelled" ? "dropped" : item.state === "completed" ? "done" : "queued";
    items.push({
      id: item.id,
      title: item.title,
      summary: boardItemSummary(item),
      projectId: item.projectId,
      flowId: null,
      stepId: null,
      seq: item.flowStepSeq,
      status,
      stage: workPanelStage({ status: item.state === "cancelled" || item.state === "completed" ? status : "draft" }),
      owner: name(item.assigneeId) || name(item.ownerId),
      assigneeId: item.assigneeId,
      waitingOutput: null,
      runProgress: null,
      subtasks: null,
      materials: lifecycle.listMaterials(item.id).length,
      draftError: null,
      updatedAt: item.updatedAt,
    });
  }
  const usedFlows = new Map<string, CompanyFlow>([[flow.id, flow]]);
  for (const project of projects) if (project.flowId && !usedFlows.has(project.flowId)) usedFlows.set(project.flowId, service.getFlow(project.flowId));
  for (const item of items) if (item.flowId && !usedFlows.has(item.flowId)) usedFlows.set(item.flowId, service.getFlow(item.flowId));
  return {
    flowId: flow.id,
    flows: [...usedFlows.values()],
    projects: projects.map((project) => ({
      id: project.id,
      title: project.title,
      flowId: project.flowId,
      completed: project.state === "completed",
      workspaces: projectWorkspaces(context, project.id),
    })),
    items,
  };
}

/**
 * Who answers an un-addressed comment: the current assignee, else the last employee the flow
 * handed this item to (a step waiting on you, such as 立项, has no assignee of its own).
 */
export function discussionRespondent(context: ForgeDaemonContext, companyId: string, workItemId: string): string | null {
  const item = readItem(context, workItemId);
  const active = new Set(context.company.org.tree(companyId).employees.filter((entry) => entry.status === "active").map((entry) => entry.id));
  if (item.assigneeId && active.has(item.assigneeId)) return item.assigneeId;
  const handed = flows(context).history(item.id).map((event) => event.assigneeId).filter((id): id is string => Boolean(id && active.has(id)));
  return handed.at(-1) ?? null;
}

/** Scan the bound workspace for product entrypoints the owner can open after build. */
export function buildRunPreview(
  workspaceRoot: string | null | undefined,
  bodyMd = "",
): {
  workspaceRoot: string;
  entries: Array<{ label: string; path: string; kind: "dir" | "file"; command?: string }>;
  startCommands: Array<{
    label: string;
    cwd: string;
    command: string;
    /** Local ports this command owns — used for restart/stop when already up. */
    ports: number[];
    kind: "stack" | "backend" | "frontend";
  }>;
  previewUrl: string | null;
  tip: string;
} | null {
  const root = String(workspaceRoot || "").trim();
  if (!root || !existsSync(root)) return null;
  const entries: Array<{ label: string; path: string; kind: "dir" | "file"; command?: string }> = [];
  const push = (label: string, rel: string, kind: "dir" | "file", command?: string) => {
    const abs = join(root, rel);
    if (!existsSync(abs)) return;
    if (entries.some((entry) => entry.path === rel)) return;
    // Only surface project roots / READMEs — never every source file quoted in the body.
    if (kind === "file" && !/\.md$/i.test(rel)) return;
    if (kind === "dir" && rel.includes("/") && !/^(frontend|backend|apps\/[\w.-]+|essay_grader)$/.test(rel)) return;
    entries.push({ label, path: rel, kind, ...(command ? { command } : {}) });
  };

  const body = String(bodyMd || "");
  for (const match of body.matchAll(/`((?:frontend|backend|apps\/[\w.-]+|essay_grader)(?:\/[\w.-]+)?)`/g)) {
    const rel = match[1]!.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!rel || rel.includes("..") || rel.split("/").length > 2) continue;
    try {
      const st = statSync(join(root, rel));
      if (st.isDirectory()) push(rel.endsWith("/") ? rel : `${rel}/`, rel, "dir");
      else if (/\.md$/i.test(rel)) push(rel.split("/").pop() || rel, rel, "file");
    } catch {
      // ignore missing paths quoted in older deliveries
    }
  }

  const candidates: Array<{ rel: string; label: string; command?: string }> = [
    { rel: "frontend", label: "前端工程 frontend/", command: "cd frontend && npm install && npm run dev" },
    { rel: "apps/web", label: "前端工程 apps/web/", command: "cd apps/web && npm install && npm run dev" },
    { rel: "backend", label: "后端工程 backend/" },
    { rel: "apps/api", label: "后端工程 apps/api/" },
    { rel: "essay_grader", label: "后端服务 essay_grader/" },
    { rel: "frontend/README.md", label: "前端 README" },
    { rel: "README.md", label: "仓库 README" },
  ];
  for (const candidate of candidates) {
    push(candidate.label, candidate.rel, candidate.rel.endsWith(".md") ? "file" : "dir", candidate.command);
  }

  const startCommands: Array<{
    label: string;
    cwd: string;
    command: string;
    ports: number[];
    kind: "stack" | "backend" | "frontend";
  }> = [];
  const backendModule = join(root, "essay_grader", "delivery", "http_api.py");
  const frontendPkg = ["frontend/package.json", "apps/web/package.json"]
    .map((rel) => ({ rel, abs: join(root, rel) }))
    .find((row) => existsSync(row.abs));
  // Prefer one-shot stack when both sides exist — login 500 is usually「只起了前端」。
  if (
    existsSync(backendModule)
    && frontendPkg
  ) {
    try {
      const pkg = JSON.parse(readFileSync(frontendPkg.abs, "utf8")) as { scripts?: Record<string, string> };
      if (pkg.scripts?.["dev:stack"]) {
        startCommands.push({
          label: "一键启动前后端",
          cwd: join(root, frontendPkg.rel.replace(/\/package\.json$/, "")),
          command: "npm run dev:stack",
          ports: [8100, 5173],
          kind: "stack",
        });
      }
    } catch {
      // fall through to separate buttons
    }
  }
  if (existsSync(backendModule)) {
    startCommands.push({
      label: "启动后端 :8100",
      cwd: root,
      command: "python3 -m essay_grader.delivery.http_api --port 8100",
      ports: [8100],
      kind: "backend",
    });
  }
  for (const pkgRel of ["frontend/package.json", "apps/web/package.json"]) {
    const abs = join(root, pkgRel);
    if (!existsSync(abs)) continue;
    try {
      const pkg = JSON.parse(readFileSync(abs, "utf8")) as { scripts?: Record<string, string> };
      const scripts = pkg.scripts || {};
      const script = scripts.dev ? "dev" : scripts.start ? "start" : scripts.preview ? "preview" : "";
      if (!script) continue;
      const dir = pkgRel.replace(/\/package\.json$/, "");
      const entry = entries.find((entry) => entry.path === dir);
      const command = `npm run ${script}`;
      if (entry) entry.command = `cd ${dir} && ${command}`;
      startCommands.push({
        label: `启动前端 :5173`,
        cwd: join(root, dir),
        command,
        ports: [5173],
        kind: "frontend",
      });
    } catch {
      // ignore invalid package.json
    }
  }

  // Top-level product dirs as a last resort.
  try {
    for (const name of readdirSync(root)) {
      if (name.startsWith(".") || ["node_modules", "design-prototype", "screens", "styles", "docs", "runs"].includes(name)) continue;
      const abs = join(root, name);
      if (!statSync(abs).isDirectory()) continue;
      if (existsSync(join(abs, "package.json")) || existsSync(join(abs, "pyproject.toml")) || existsSync(join(abs, "__init__.py"))) {
        push(`${name}/`, name, "dir");
      }
    }
  } catch {
    // ignore
  }

  const previewUrl = startCommands.some((row) => /前端/.test(row.label))
    ? "http://127.0.0.1:5173/"
    : null;
  const tip = startCommands.map((row) => `${row.label}：${row.command}`).join("；")
    || entries.find((entry) => entry.command)?.command
    || "打开工作区后按 frontend/README.md 或仓库 README 启动；确认无误后再进入审查。";
  return {
    workspaceRoot: root,
    entries: entries.slice(0, 6),
    startCommands: startCommands.slice(0, 5),
    previewUrl,
    tip: existsSync(backendModule)
      ? `${tip}。注意：只开前端、不开后端时，登录会报 HTTP 500。`
      : tip,
  };
}

/** Children left in_progress with no live run confuse the board into「执行中」forever. */
function healStaleSplitChildrenForDetail(context: ForgeDaemonContext, parentId: string): void {
  const status = flows(context).splitStatus(parentId);
  if (!status?.children.length) return;
  for (const child of status.children) {
    if (child.state !== "in_progress") continue;
    const links = context.store.db
      .prepare(
        `SELECT run_id AS runId FROM company_run_links
         WHERE work_item_id = ? AND TRIM(run_id) <> ''
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .all(child.id) as Array<{ runId: string }>;
    let live = false;
    let lastTerminal: string | null = null;
    for (const { runId } of links) {
      const run = context.executionStore.getRun(runId);
      if (!run) continue;
      if (!isTerminalRunState(run.state)) {
        live = true;
        break;
      }
      if (!lastTerminal) lastTerminal = String(run.state);
    }
    if (live) continue;
    const next = lastTerminal === "succeeded" ? "waiting_approval" : "blocked";
    context.store.db
      .prepare(`UPDATE company_work_items SET state = ?, updated_at = ? WHERE id = ? AND state = 'in_progress'`)
      .run(next, clock.now(), child.id);
  }
}

function currentPublishReview(deps: LifecycleDeps, item: ItemRow) {
  if (item.state !== "waiting_approval" || item.pausedAt || !item.assigneeId || !item.flowStepId) return null;
  const { context } = deps;
  const output = store(context).latest(item.id, item.flowStepId);
  if (output?.status !== "waiting" || output.stepSeq !== item.flowStepSeq
    || output.createdBy !== item.assigneeId || !output.bodyMd.includes("-browser-account")) return null;
  const flow = flows(context).itemFlow(item.id);
  const step = flow?.steps.find((entry) => entry.id === item.flowStepId);
  if (!step?.confirm || step.role !== "custom" || !flow?.steps.some((s) => s.id === step.onPass && s.terminal)) {
    return null;
  }
  const employee = context.company.org.tree(item.companyId).employees.find((e) => e.id === item.assigneeId);
  if (employee?.status !== "active" || !employee.profile?.tools?.includes("connector_publish")
    || deps.accessDenied(item.companyId, employee.id, null) || activeRunId(context, item.id)) return null;
  return publishReview(context, output, `${item.title}\n${item.problem}`);
}

/** Resume accepted submissions after restart, without replaying an approval or posting again. */
export async function syncSubmittedNotes(deps: LifecycleDeps) {
  const { context } = deps;
  if (!context.localPublish?.lookupNote) return;
  const candidates = context.store.db.prepare(`
    SELECT DISTINCT w.id FROM company_work_items w
    JOIN company_step_outputs o ON o.work_item_id = w.id AND o.company_id = w.company_id
      AND o.step_id = w.flow_step_id AND o.step_seq = w.flow_step_seq
    WHERE w.state = 'waiting_approval' AND w.paused_at IS NULL AND o.status = 'waiting'
      AND o.body_md LIKE '%xiaohongshu-browser-account%'
  `).all() as { id: string }[];
  for (const { id } of candidates) {
    const item = readItem(context, id);
    const review = currentPublishReview(deps, item);
    if (!review?.submission?.canSync || !item.assigneeId) continue;
    const current = () => {
      const latest = currentPublishReview(deps, readItem(context, id));
      return latest?.fingerprint === review.fingerprint && latest.submission?.id === review.submission?.id
        && latest.submission?.status === review.submission?.status && !!latest.submission?.canSync;
    };
    await syncNoteReceipt(context, id, item.assigneeId, review, current, async () => {
      await lifecycleAct(deps, {
        companyId: item.companyId, workItemId: id, action: "pass", actorId: "ceo", expectedSeq: item.flowStepSeq,
      });
    });
  }
}

export async function confirmPublishDraft(
  deps: LifecycleDeps, companyId: string, workItemId: string, fingerprint: string,
  verifiedUnpublishedId?: string,
) {
  const item = readItem(deps.context, workItemId);
  if (item.companyId !== companyId || !item.assigneeId) throw new LifecycleRequestError("work item not found");
  const review = currentPublishReview(deps, item);
  if (!review || review.fingerprint !== fingerprint) {
    throw new LifecycleRequestError("待审稿、负责人或账号已变更，请刷新并重新核对后再发布");
  }
  if (!review.connected) throw new LifecycleRequestError(`请先连接${review.platform}账号`);
  return publishReviewedPost(deps.context, workItemId, item.assigneeId, review, async () => {
    const latest = currentPublishReview(deps, readItem(deps.context, workItemId));
    if (latest?.fingerprint !== fingerprint) return false;
    await lifecycleAct(deps, {
      companyId, workItemId, action: "pass", actorId: "ceo", expectedSeq: item.flowStepSeq,
    });
    return true;
  }, verifiedUnpublishedId);
}

export function lifecycleDetail(deps: LifecycleDeps, companyId: string, workItemId: string): Record<string, unknown> {
  const { context } = deps;
  let item = readItem(context, workItemId);
  if (item.companyId !== companyId) throw new LifecycleRequestError("work item not found");
  const service = flows(context);
  // Heal stale split children before projecting status — avoids「假执行中」.
  try {
    healStaleSplitChildrenForDetail(context, item.id);
  } catch {
    /* ignore */
  }
  maybePostRunProgressPing(context, item.id);
  const splitEarly = service.splitStatus(item.id);
  if (splitEarly?.children.length) {
    for (const child of splitEarly.children) {
      if (child.state === "in_progress") maybePostRunProgressPing(context, child.id);
    }
  }
  item = keepEmployeeLoopOpen(context, item);
  const flow = service.itemFlow(item.id);
  if (!flow) throw new LifecycleRequestError("项目没有绑定流程");
  const lifecycle = store(context);
  const tree = context.company.org.tree(companyId);
  const name = (id: string | null) => (id ? tree.employees.find((entry) => entry.id === id)?.displayName ?? (id === "system" ? "系统" : "你") : null);
  const step = flow.steps.find((entry) => entry.id === item.flowStepId);
  const outputs = lifecycle.listOutputs(item.id);
  const latest = step ? lifecycle.latest(item.id, step.id) : null;
  const rejected = enteredCurrentStepByReject(service, item);
  const status = displayStatus(context, item, step, latest, rejected.byReject);
  const index = flow.steps.findIndex((entry) => entry.id === item.flowStepId);
  const publication = latest && ["submitted", "reviewing", "published", "rejected"].includes(status)
    ? publishReview(context, latest, `${item.title}\n${item.problem}`) : null;
  const next = index >= 0 && step && !step.terminal ? flow.steps.find((entry) => entry.id === (step.onPass ?? flow.steps[index + 1]?.id)) : undefined;
  const split = service.splitStatus(item.id);
  const workspaceRoot = resolveWorkItemWorkspaceRoot(context, item.projectId, item.assigneeId);
  const runPreview = step?.role === "build" || step?.role === "review" || step?.role === "acceptance"
    ? buildRunPreview(workspaceRoot, latest?.bodyMd || "")
    : null;
  let skipped: string[] = [];
  try {
    skipped = JSON.parse(item.skippedJson) as string[];
  } catch {
    skipped = [];
  }
  return {
    id: item.id,
    title: item.title,
    problem: item.problem,
    expectedOutcome: item.expectedOutcome,
    projectId: item.projectId,
    workspaceRoot,
    ...(runPreview ? { runPreview } : {}),
    flow,
    stepId: item.flowStepId,
    seq: item.flowStepSeq,
    status,
    skipped,
    owner: { id: item.assigneeId, name: name(item.assigneeId) },
    respondent: (() => {
      const id = discussionRespondent(context, companyId, item.id);
      return id ? { id, name: name(id) } : null;
    })(),
    next: next ? { stepId: next.id, name: next.name } : null,
    publishReview: status === "wait_you" && step?.role === "custom" && latest?.status === "waiting"
      ? currentPublishReview(deps, item) : null,
    publication: publication?.submission ? {
      platform: publication.platform, status, canSync: publication.submission.canSync, url: publication.submission.url,
    } : null,
    returned: rejected.byReject ? { reason: rejected.reason, fromStepId: rejected.from } : null,
    draftError: draftErrors.get(item.id) ?? null,
    runProgress: status === "running" || status === "queued"
      ? activeRunProgress(context, item.id)
      : null,
    outputs: outputs.map((output) => ({
      id: output.id,
      stepId: output.stepId,
      stepSeq: output.stepSeq,
      version: output.version,
      status: output.status,
      title: output.title,
      bodyMd: output.bodyMd,
      sourceKind: output.sourceKind,
      returnReason: output.returnReason,
      by: name(output.createdBy),
      createdAt: output.createdAt,
      updatedAt: output.updatedAt,
    })),
    materials: lifecycle.listMaterials(item.id).map((material) => ({ ...material, addedByName: material.addedByKind === "human" ? "你" : name(material.addedBy) })),
    subtasks: split
      ? split.children.map((child) => {
          const progress = activeRunProgress(context, child.id);
          const lastRunId = (
            context.store.db
              .prepare(
                `SELECT run_id AS runId FROM company_run_links
                 WHERE work_item_id = ? AND TRIM(run_id) <> ''
                 ORDER BY created_at DESC, rowid DESC LIMIT 1`,
              )
              .get(child.id) as { runId?: string } | undefined
          )?.runId ?? null;
          return {
            id: child.id,
            title: child.title,
            assignee: name(child.assigneeId),
            state: child.state,
            runId: progress?.runId ?? null,
            sessionId: progress?.sessionId ?? null,
            runHeadline: progress?.headline ?? null,
            lastRunId,
          };
        })
      : [],
    acceptance: step?.role === "acceptance" ? acceptanceCriteria(outputs, flow) : [],
    events: service.history(item.id).map((event) => ({
      seq: event.seq,
      from: event.fromStepId,
      to: event.toStepId,
      cause: event.cause,
      reason: event.reason,
      actor: name(event.actorId),
      assignee: name(event.assigneeId),
      createdAt: event.createdAt,
    })),
  };
}

/** Register an idea or request: choose the first step, attach materials, enter the flow. */
export async function lifecycleCreate(
  deps: LifecycleDeps,
  input: {
    companyId: string;
    projectId: string;
    title: string;
    problem?: string;
    expectedOutcome?: string;
    targetUser?: string;
    startStepId?: string;
    /** A company flow for just this item; or a template, instantiated once per company. */
    flowId?: string;
    templateId?: string;
    materials?: Array<{ kind: "file" | "link" | "note"; name: string }>;
    actorId: string;
    ownerId: string;
    createItem(input: { type: "research" | "intent"; title: string; problem: string; expectedOutcome: string; targetUser: string }): { id: string };
  },
): Promise<unknown> {
  const { context } = deps;
  const flow = ensureLifecycleFlow(deps, input.companyId);
  const chosen = input.flowId
    ? companyFlow(context, input.companyId, input.flowId)
    : input.templateId
      ? ensureTemplateFlow(deps, input.companyId, input.templateId)
      : null;
  const projectFlow = chosen ?? flows(context).projectFlow(input.projectId) ?? flow;
  const startIndex = input.startStepId ? projectFlow.steps.findIndex((entry) => entry.id === input.startStepId) : 0;
  if (startIndex < 0) throw new LifecycleRequestError("unknown start step");
  const skippedSteps = projectFlow.steps.slice(0, startIndex);
  if (skippedSteps.some((entry) => !entry.optional)) throw new LifecycleRequestError("只能跳过流程开头可跳过的步骤");
  const start = projectFlow.steps[startIndex]!;
  if (start.terminal) throw new LifecycleRequestError("不能从「完成」开始");
  const title = input.title.trim();
  if (!title) throw new LifecycleRequestError("title is required");
  const created = input.createItem({
    type: start.role === "research" ? "research" : "intent",
    title,
    problem: input.problem?.trim() || title,
    expectedOutcome: input.expectedOutcome?.trim() || (start.role === "research" ? "判断是否值得做" : "按需求交付"),
    targetUser: input.targetUser?.trim() || "待调研确认",
  });
  const lifecycle = store(context);
  for (const material of (input.materials ?? []).slice(0, 20)) {
    lifecycle.addMaterial({ companyId: input.companyId, workItemId: created.id, kind: material.kind, name: material.name, addedByKind: "human", addedBy: input.actorId, stepId: null });
  }
  context.store.db
    .prepare(`UPDATE company_work_items SET flow_skipped_json = ? WHERE id = ?`)
    .run(JSON.stringify(skippedSteps.map((entry) => entry.id)), created.id);
  const service = flows(context);
  if (chosen) service.setItemFlow({ companyId: input.companyId, workItemId: created.id, flowId: chosen.id });
  const entered = service.start({ workItemId: created.id, actorId: input.actorId });
  const moved = startIndex === 0
    ? entered
    : service.moveTo({ workItemId: created.id, stepId: start.id, actorId: input.actorId, expectedSeq: entered.seq, reason: `跳过${skippedSteps.map((entry) => entry.name).join("、")}` });
  const result = await deps.applyFlowMove(moved);
  return { workItemId: created.id, move: result };
}

export function lifecycleAddMaterial(
  context: ForgeDaemonContext,
  input: { companyId: string; workItemId: string; kind: "file" | "link" | "note"; name: string; actorId: string },
): WorkMaterial {
  const item = readItem(context, input.workItemId);
  if (item.companyId !== input.companyId) throw new LifecycleRequestError("work item not found");
  return store(context).addMaterial({ companyId: input.companyId, workItemId: input.workItemId, kind: input.kind, name: input.name, addedByKind: "human", addedBy: input.actorId, stepId: item.flowStepId });
}

export function lifecycleRemoveMaterial(context: ForgeDaemonContext, input: { companyId: string; materialId: string }): void {
  store(context).removeMaterial(input.companyId, input.materialId);
}

const MAX_TITLE = 200;
const MAX_ITEM_TEXT = 4_000;

function requiredText(value: string, label: string, max: number): string {
  const text = value.trim();
  if (!text) throw new LifecycleRequestError(`${label}不能为空`);
  if (text.length > max) throw new LifecycleRequestError(`${label}不能超过 ${max} 字`);
  return text;
}

/** Change the card's title, problem and expected outcome. Flow, owner and records stay put. */
export function lifecycleUpdate(
  deps: LifecycleDeps,
  input: { companyId: string; workItemId: string; title: string; problem: string; expectedOutcome: string },
): { updated: true } {
  const item = readItem(deps.context, input.workItemId);
  if (item.companyId !== input.companyId) throw new LifecycleRequestError("work item not found");
  const title = requiredText(input.title, "标题", MAX_TITLE);
  const problem = requiredText(input.problem, "要解决的问题", MAX_ITEM_TEXT);
  const expectedOutcome = requiredText(input.expectedOutcome, "预期结果", MAX_ITEM_TEXT);
  const changed = deps.context.store.db
    .prepare(
      `UPDATE company_work_items
       SET title = ?, problem = ?, expected_outcome = ?, updated_at = ?
       WHERE id = ? AND company_id = ?`,
    )
    .run(title, problem, expectedOutcome, clock.now(), item.id, input.companyId);
  if (changed.changes !== 1) throw new LifecycleRequestError("work item not found");
  return { updated: true };
}

/** Take the card off the board. Briefs, reports, comments and history stay. */
export function lifecycleRemove(deps: LifecycleDeps, input: { companyId: string; workItemId: string }): { removed: true } {
  const { context } = deps;
  const item = readItem(context, input.workItemId);
  if (item.companyId !== input.companyId) throw new LifecycleRequestError("work item not found");
  const ids = relatedItemIds(context, input.companyId, item.id);
  for (const id of ids) cancelItemRuns(context, id);
  const now = clock.now();
  const placeholders = ids.map(() => "?").join(", ");
  context.store.db
    .prepare(
      `UPDATE company_work_items
       SET state = 'cancelled', flow_step_id = NULL, paused_at = NULL, updated_at = ?
       WHERE company_id = ? AND id IN (${placeholders})`,
    )
    .run(now, input.companyId, ...ids);
  for (const id of ids) {
    draftErrors.delete(id);
    for (const key of [...kickoff]) {
      if (key.startsWith(`${id}:`)) kickoff.delete(key);
    }
  }
  return { removed: true };
}

/** The card, its split subtasks, and a fix task hanging off either. */
function relatedItemIds(context: ForgeDaemonContext, companyId: string, workItemId: string): string[] {
  const childrenOf = (parentId: string) =>
    context.store.db
      .prepare(`SELECT id FROM company_work_items WHERE company_id = ? AND parent_id = ?`)
      .all(companyId, parentId) as Array<{ id: string }>;
  const ids = [workItemId];
  for (const child of childrenOf(workItemId)) {
    ids.push(child.id);
    for (const fix of childrenOf(child.id)) ids.push(fix.id);
  }
  return ids;
}

function cancelItemRuns(context: ForgeDaemonContext, workItemId: string): void {
  const runIds = new Set<string>();
  const links = context.store.db
    .prepare(`SELECT run_id AS runId FROM company_run_links WHERE work_item_id = ? AND TRIM(run_id) <> ''`)
    .all(workItemId) as Array<{ runId: string }>;
  for (const link of links) runIds.add(link.runId);
  const briefs = context.store.db
    .prepare(`SELECT id FROM company_research_briefs WHERE work_item_id = ?`)
    .all(workItemId) as Array<{ id: string }>;
  if (briefs.length) {
    const marks = briefs.map(() => "?").join(", ");
    const runs = context.store.db
      .prepare(
        `SELECT run_id AS runId FROM core_workflow_instances
         WHERE run_id IS NOT NULL AND concurrency_key IN (${marks})`,
      )
      .all(...briefs.map((brief) => brief.id)) as Array<{ runId: string }>;
    for (const run of runs) runIds.add(run.runId);
  }
  for (const runId of runIds) {
    const run = context.executionStore.getRun(runId);
    if (run && !isTerminalRunState(run.state)) context.executor?.cancelRun(runId, "removed from the board");
  }
}

export function isLifecycleError(error: unknown): boolean {
  return error instanceof LifecycleRequestError || error instanceof FlowError;
}
