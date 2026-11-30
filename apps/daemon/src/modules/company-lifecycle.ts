import {
  FLOW_TEMPLATES,
  FlowError,
  FlowService,
  HUMAN_STEP_ROLES,
  LifecycleStore,
  getProjectWorkspaceGroupId,
  type CompanyFlow,
  type FlowMoveResult,
  type FlowStep,
  type StepOutput,
  type WorkMaterial,
} from "@forge/company-domain";
import { isTerminalRunState } from "@forge/execution";
import type { ForgeDaemonContext } from "./context.js";

/**
 * The idea-to-done lifecycle on top of configurable flows: each step role is
 * carried by an existing capability (research workflow, drafts, runs, gates),
 * step outputs are versioned, and the board/detail views are projections.
 */

export const LIFECYCLE_FLOW_NAME = "产品全流程";

export type LifecycleStatus = "wait_you" | "running" | "queued" | "paused" | "returned" | "done" | "dropped";

export type LifecycleAction = "pass" | "reject" | "drop" | "pause" | "resume" | "reassign" | "reopen";

type ResearchStatus = { formalReport: string | null; waitingAtGate: boolean; runState: string | null; failureReason: string | null };

export type LifecycleDeps = {
  context: ForgeDaemonContext;
  generate(prompt: string, model?: string): Promise<string>;
  requestRun(workItemId: string): Promise<unknown>;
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
  if ((role === "build" || role === "review") && item.assigneeId) {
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
    const lifecycle = store(context);
    const flow = flows(context).projectFlow(item.projectId ?? "");
    const returned = lifecycle.latest(workItemId, step.id);
    const prompt = buildDraftPrompt({
      employee: employee ? `${employee.displayName}（${position?.title ?? "员工"}）` : "负责员工",
      item,
      step,
      priorOutputs: priorOutputs(lifecycle.listOutputs(workItemId), step.id).map((output) => ({
        name: flow?.steps.find((entry) => entry.id === output.stepId)?.output?.name ?? output.title,
        status: output.status,
        body: output.bodyMd,
      })),
      materials: lifecycle.listMaterials(workItemId),
      returnReason: returned?.status === "returned" ? returned.returnReason : null,
    });
    const body = (await deps.generate(prompt, employee?.profile?.modelProfileId)).trim();
    if (!body) throw new Error("员工没有交出内容");
    // The item may have moved while the draft was written; drop a stale draft.
    const fresh = readItem(context, workItemId);
    if (fresh.flowStepSeq !== seq || fresh.flowStepId !== step.id) return;
    lifecycle.addOutput({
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

export function buildDraftPrompt(input: {
  employee: string;
  item: Pick<ItemRow, "title" | "problem" | "expectedOutcome">;
  step: FlowStep;
  priorOutputs: Array<{ name: string; status: string; body: string }>;
  materials: Array<Pick<WorkMaterial, "kind" | "name">>;
  returnReason: string | null;
}): string {
  const clip = (text: string) => (text.length > MAX_PROMPT_INPUT ? `${text.slice(0, MAX_PROMPT_INPUT)}…` : text);
  const name = stepOutputName(input.step);
  const kind = { file: "文件", link: "链接", note: "备注" } as const;
  return [
    `你是${input.employee}。请为下面的工作写「${name}」，只输出 Markdown 正文，不要寒暄。`,
    "",
    "## 工作",
    `标题：${clip(input.item.title)}`,
    `问题：${clip(input.item.problem)}`,
    `预期结果：${clip(input.item.expectedOutcome)}`,
    ...(input.step.instructions ? ["", "## 本步骤要求", input.step.instructions] : []),
    ...(input.step.output?.sections?.length
      ? ["", "## 必须包含的小节（每节用二级标题，按这个顺序）", ...input.step.output.sections.map((section) => `- ${section}`)]
      : []),
    ...(input.returnReason ? ["", "## 上一版被退回的原因（这一版必须解决）", clip(input.returnReason)] : []),
    ...input.priorOutputs.flatMap((output) => ["", `## 已有产出物：${output.name}`, clip(output.body)]),
    ...(input.materials.length
      ? ["", "## 资料（只有名称，内容以已有产出物为准）", ...input.materials.map((m) => `- [${kind[m.kind]}] ${clip(m.name)}`)]
      : []),
    "",
    "## 规则",
    "- 只根据上面的内容写，不要编造资料里没有的事实；不确定的写「待确认」。",
    ...(input.step.role === "spec" ? ["- 「验收标准」写成编号列表，每条都能逐条检查。"] : []),
    ...(input.step.role === "plan" ? ["- 「任务拆分」写清每个任务、建议负责人、预计时长、能否并行。"] : []),
  ].join("\n");
}

// ─── runs and research finishing ────────────────────────────────────────

/** A run for a flow step finished: record its output and move on when the step needs no confirmation. */
export async function lifecycleOnRunTerminal(deps: LifecycleDeps, runId: string, outcome: "succeeded" | "failed"): Promise<void> {
  if (outcome !== "succeeded") return;
  const { context } = deps;
  const link = context.store.db
    .prepare(`SELECT work_item_id AS workItemId, flow_step_seq AS seq FROM company_run_links WHERE run_id = ?`)
    .get(runId) as { workItemId: string; seq: number | null } | undefined;
  if (!link || link.seq === null) return;
  const item = readItem(context, link.workItemId);
  if (item.flowStepSeq !== link.seq || item.flowSplitSeq !== null) return;
  const flow = item.projectId ? flows(context).projectFlow(item.projectId) : null;
  const step = flow?.steps.find((entry) => entry.id === item.flowStepId);
  if (!step?.role || isHumanStep(step) || step.role === "research" || step.role === "spec" || step.role === "plan") return;
  const split = flows(context).splitStatus(item.id);
  if (split && !split.settled) return;
  const body = deps.runOutputs(item.id).at(-1) ?? "";
  const lifecycle = store(context);
  lifecycle.addOutput({
    companyId: item.companyId,
    workItemId: item.id,
    stepId: step.id,
    stepSeq: link.seq,
    status: step.confirm ? "waiting" : "delivered",
    title: stepOutputName(step),
    bodyMd: body || "（执行完成，没有文字结果）",
    sourceKind: "run",
    sourceRef: runId,
    createdBy: item.assigneeId ?? "system",
  });
  if (step.confirm) return;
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
       JOIN company_projects p ON p.id = w.project_id
       JOIN company_flows f ON f.id = p.flow_id
       WHERE w.company_id = ? AND w.flow_step_id IS NOT NULL AND w.state NOT IN ('completed', 'cancelled')`,
    )
    .all(companyId) as ItemRow[];
  for (const item of rows) {
    const flow = flows(context).projectFlow(item.projectId!);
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
    if (step.role === "research" && status.waitingAtGate) {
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
    checked?: number[];
  },
): Promise<unknown> {
  const { context } = deps;
  const item = readItem(context, input.workItemId);
  if (item.companyId !== input.companyId) throw new LifecycleRequestError("work item not found");
  if (item.flowStepSeq !== input.expectedSeq) throw new LifecycleRequestError("这项工作已经被推进，请刷新后再操作");
  const flow = item.projectId ? flows(context).projectFlow(item.projectId) : null;
  if (!flow) throw new LifecycleRequestError("项目没有绑定流程");
  const step = flow.steps.find((entry) => entry.id === item.flowStepId);
  if (!step) throw new LifecycleRequestError("这项工作还没有进入流程");
  const role = roleOf(step);
  const reason = String(input.reason ?? "").trim().slice(0, 2_000);
  const lifecycle = store(context);
  const db = context.store.db;

  switch (input.action) {
    case "pass": {
      if (role === "decision") {
        const report = lifecycle.latest(item.id, flow.steps.find((entry) => entry.role === "research")?.id ?? "");
        if (item.projectId && report) {
          deps.decideResearchGate({ companyId: item.companyId, projectId: item.projectId, outcome: "approved", rationale: reason || "立项" });
        }
        lifecycle.addOutput({ companyId: item.companyId, workItemId: item.id, stepId: step.id, stepSeq: item.flowStepSeq, status: "accepted", title: stepOutputName(step), bodyMd: `## 决定\n做。\n\n## 给需求的说明\n${reason || "无补充。"}`, sourceKind: "decision", createdBy: input.actorId });
        return advance(deps, item.id, "pass", input.actorId, reason || undefined);
      }
      if (role === "acceptance") {
        const criteria = acceptanceCriteria(lifecycle.listOutputs(item.id), flow);
        const checked = new Set(input.checked ?? []);
        const missing = criteria.filter((_, index) => !checked.has(index)).length;
        if (missing) throw new LifecycleRequestError(`还有 ${missing} 条验收标准没勾选`);
        lifecycle.addOutput({ companyId: item.companyId, workItemId: item.id, stepId: step.id, stepSeq: item.flowStepSeq, status: "accepted", title: stepOutputName(step), bodyMd: `## 验收结果\n${criteria.map((c) => `- ✓ ${c}`).join("\n") || "通过。"}${reason ? `\n\n## 意见\n${reason}` : ""}`, sourceKind: "decision", createdBy: input.actorId });
        return advance(deps, item.id, "pass", input.actorId, reason || undefined);
      }
      const waiting = lifecycle.latest(item.id, step.id);
      if (waiting?.status !== "waiting") throw new LifecycleRequestError("这一步还没有交来要确认的产出物");
      const accepted = lifecycle.acceptOutput(item.id, step.id);
      if (role === "spec" || role === "plan") {
        const draft = context.company.gates.upsertDraft({ workItemId: item.id, kind: role, content: accepted.bodyMd, actorId: item.assigneeId ?? input.actorId });
        context.company.gates.acceptArtifact({ artifactId: draft.id, actorId: input.actorId });
      }
      return advance(deps, item.id, "pass", input.actorId, reason || undefined);
    }
    case "reject": {
      if (!reason) throw new LifecycleRequestError("退回或打回要写原因");
      if (role === "decision") {
        if (item.projectId) deps.decideResearchGate({ companyId: item.companyId, projectId: item.projectId, outcome: "changes_requested", rationale: reason });
        const research = flow.steps.find((entry) => entry.role === "research");
        if (research) lifecycle.returnOutput(item.id, research.id, reason);
        return advance(deps, item.id, "reject", input.actorId, reason);
      }
      if (role === "acceptance") return advance(deps, item.id, "reject", input.actorId, reason);
      // An employee's output goes back for a new version within the same step.
      lifecycle.returnOutput(item.id, step.id, reason);
      db.prepare(`UPDATE company_work_items SET state = 'in_progress', updated_at = ? WHERE id = ?`).run(clock.now(), item.id);
      if (role === "spec" || role === "plan") void draftStep(deps, item.id, step, item.flowStepSeq);
      else await deps.requestRun(item.id);
      return { returned: true };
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
    case "resume": {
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
  return null;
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

function displayStatus(context: ForgeDaemonContext, item: ItemRow, step: FlowStep | undefined, latest: StepOutput | null, enteredByReject: boolean): LifecycleStatus {
  if (item.state === "cancelled") return "dropped";
  if (item.state === "completed" || step?.terminal) return "done";
  if (item.pausedAt) return "paused";
  if (isHumanStep(step)) return "wait_you";
  if (latest && latest.stepId === step?.id && latest.status === "waiting") return "wait_you";
  if (drafting.has(item.id)) return "running";
  if (activeRunId(context, item.id)) return "running";
  if (enteredByReject) return "returned";
  if (item.state === "ready" && step && (step.role === "build" || step.role === "review" || step.role === "custom")) return "queued";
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
    const itemFlow = row.projectId ? service.projectFlow(row.projectId) : null;
    const step = itemFlow?.steps.find((entry) => entry.id === row.flowStepId);
    const item = resumeIdleStep(deps, row, step);
    const latest = step ? lifecycle.latest(item.id, step.id) : null;
    const rejected = enteredCurrentStepByReject(service, item);
    const status = displayStatus(context, item, step, latest, rejected.byReject);
    const split = service.splitStatus(item.id);
    return {
      id: item.id,
      title: item.title,
      projectId: item.projectId,
      flowId: itemFlow?.id ?? null,
      stepId: item.flowStepId,
      seq: item.flowStepSeq,
      status,
      owner: status === "wait_you" && isHumanStep(step) ? "你" : name(item.assigneeId),
      waitingOutput: status === "wait_you" && latest?.status === "waiting" ? { name: latest.title, version: latest.version } : null,
      subtasks: split ? { done: split.children.filter((c) => c.state === "completed").length, total: split.children.length } : null,
      materials: lifecycle.listMaterials(item.id).length,
      draftError: draftErrors.get(item.id) ?? null,
      updatedAt: item.updatedAt,
    };
  });
  const usedFlows = new Map<string, CompanyFlow>([[flow.id, flow]]);
  for (const project of projects) if (project.flowId && !usedFlows.has(project.flowId)) usedFlows.set(project.flowId, service.getFlow(project.flowId));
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

export function lifecycleDetail(deps: LifecycleDeps, companyId: string, workItemId: string): Record<string, unknown> {
  const { context } = deps;
  const item = readItem(context, workItemId);
  if (item.companyId !== companyId) throw new LifecycleRequestError("work item not found");
  const service = flows(context);
  const flow = item.projectId ? service.projectFlow(item.projectId) : null;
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
  const next = index >= 0 && step && !step.terminal ? flow.steps.find((entry) => entry.id === (step.onPass ?? flow.steps[index + 1]?.id)) : undefined;
  const split = service.splitStatus(item.id);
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
    flow,
    stepId: item.flowStepId,
    seq: item.flowStepSeq,
    status,
    skipped,
    owner: { id: item.assigneeId, name: name(item.assigneeId) },
    next: next ? { stepId: next.id, name: next.name } : null,
    returned: rejected.byReject ? { reason: rejected.reason, fromStepId: rejected.from } : null,
    draftError: draftErrors.get(item.id) ?? null,
    outputs: outputs.map((output) => ({
      id: output.id,
      stepId: output.stepId,
      version: output.version,
      status: output.status,
      title: output.title,
      bodyMd: output.bodyMd,
      sourceKind: output.sourceKind,
      returnReason: output.returnReason,
      by: name(output.createdBy),
      createdAt: output.createdAt,
    })),
    materials: lifecycle.listMaterials(item.id).map((material) => ({ ...material, addedByName: material.addedByKind === "human" ? "你" : name(material.addedBy) })),
    subtasks: split
      ? split.children.map((child) => ({ id: child.id, title: child.title, assignee: name(child.assigneeId), state: child.state }))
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
    materials?: Array<{ kind: "file" | "link" | "note"; name: string }>;
    actorId: string;
    ownerId: string;
    createItem(input: { type: "research" | "intent"; title: string; problem: string; expectedOutcome: string; targetUser: string }): { id: string };
  },
): Promise<unknown> {
  const { context } = deps;
  const flow = ensureLifecycleFlow(deps, input.companyId);
  const projectFlow = flows(context).projectFlow(input.projectId) ?? flow;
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

export function isLifecycleError(error: unknown): boolean {
  return error instanceof LifecycleRequestError || error instanceof FlowError;
}
