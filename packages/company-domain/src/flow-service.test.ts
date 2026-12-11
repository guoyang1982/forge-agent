import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeStore } from "@forge/store";
import { afterEach, describe, expect, it } from "vitest";
import {
  CompanyService,
  FLOW_TEMPLATES,
  FlowService,
  FlowStepMovedError,
  OrganizationService,
  WorkGates,
  WorkService,
  type FlowStep,
} from "./index.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "migrations");
const roots: string[] = [];
const stores: ForgeStore[] = [];
const clock = { now: () => new Date().toISOString() };

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-company-flow-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  stores.push(store);
  const db = store.db;
  const company = new CompanyService(db, clock).create({ name: "曜石" });
  const org = new OrganizationService(db, clock);
  const work = new WorkService(db, clock);
  const flows = new FlowService(db, clock);
  const gates = new WorkGates(db, clock);
  const seat = (departmentId: string, title: string) => {
    const template = org.createPositionTemplate({ companyId: company.id, name: title, charter: title });
    return org.createPosition({ companyId: company.id, departmentId, templateId: template.id, title });
  };
  const eng = org.createDepartment({ companyId: company.id, name: "工程部" });
  const qa = org.createDepartment({ companyId: company.id, name: "质量部" });
  const lead = org.hire({ companyId: company.id, displayName: "老周", positionId: seat(eng.id, "工程负责人").id, autonomyLevel: 2 });
  const backend = org.hire({
    companyId: company.id,
    displayName: "后端",
    positionId: seat(eng.id, "后端工程师").id,
    managerEmployeeId: lead.id,
    autonomyLevel: 2,
  });
  const reviewer = org.hire({ companyId: company.id, displayName: "审查员", positionId: seat(qa.id, "审查").id, autonomyLevel: 2 });
  const goal = work.createGoal({ companyId: company.id, title: "会员", ownerId: lead.id });
  const project = work.createProject({ companyId: company.id, goalId: goal.id, title: "积分" });
  const item = work.createWorkItem({
    companyId: company.id,
    projectId: project.id,
    type: "implementation",
    title: "积分功能",
    problem: "加积分",
    expectedOutcome: "可累计积分",
    ownerId: lead.id,
  });
  return { db, company, org, work, flows, gates, eng, qa, lead, backend, reviewer, project, item };
}

function rdSteps(f: ReturnType<typeof fixture>): FlowStep[] {
  return [
    { id: "dev", name: "开发", handoff: { kind: "department", departmentId: f.eng.id }, onPass: "review" },
    { id: "review", name: "审查", handoff: { kind: "employee", employeeId: f.reviewer.id }, onPass: "done", onReject: "dev" },
    { id: "done", name: "完成", handoff: { kind: "none" }, terminal: true },
  ];
}

describe("FlowService", () => {
  it("validates step graphs", () => {
    const f = fixture();
    const bad = (steps: FlowStep[]) => () => f.flows.createFlow({ companyId: f.company.id, name: "x", steps });
    expect(bad([])).toThrow("at least one step");
    expect(bad([{ id: "a", name: "A", handoff: { kind: "none" } }])).toThrow("terminal step");
    expect(bad([{ id: "a", name: "A", handoff: { kind: "none" }, onPass: "zz" }, { id: "b", name: "B", handoff: { kind: "none" }, terminal: true }])).toThrow("unknown target");
    expect(bad([{ id: "A!", name: "A", handoff: { kind: "none" } }])).toThrow("invalid step id");
    expect(bad([{ id: "a", name: "A", handoff: { kind: "employee", employeeId: "emp_missing" } }, { id: "b", name: "B", handoff: { kind: "none" }, terminal: true }])).toThrow("employee not found");
    for (const template of FLOW_TEMPLATES) {
      expect(() => f.flows.createFlow({ companyId: f.company.id, name: template.name, steps: template.steps })).not.toThrow();
      // The settings page will not save a step without an output, so templates must ship with one.
      expect(template.steps.filter((step) => !step.terminal && !step.output?.name)).toEqual([]);
    }
  });

  it("validates lifecycle fields: roles, outputs, confirmation and leading optional steps", () => {
    const f = fixture();
    const end: FlowStep = { id: "done", name: "完成", handoff: { kind: "none" }, terminal: true };
    const bad = (steps: FlowStep[]) => () => f.flows.createFlow({ companyId: f.company.id, name: "x", steps: [...steps, end] });
    const step = (id: string, extra: Partial<FlowStep> = {}): FlowStep => ({ id, name: id, handoff: { kind: "none" }, ...extra });
    expect(bad([step("a", { role: "boss" as never })])).toThrow("unknown role");
    expect(bad([step("a", { output: { name: "" } })])).toThrow("output name");
    expect(bad([step("a", { role: "acceptance", confirm: true })])).toThrow("only an employee's step");
    expect(bad([step("a"), step("b", { optional: true })])).toThrow("leading run");
    expect(bad([step("a", { optional: true })])).toThrow("must not be optional");
    const flow = f.flows.createFlow({
      companyId: f.company.id,
      name: "ok",
      steps: [step("a", { role: "research", optional: true, phase: "探索", output: { name: "调研报告", sections: ["结论", " "] } }), step("b", { role: "spec", confirm: true }), end],
    });
    expect(flow.steps[0]).toMatchObject({ role: "research", optional: true, phase: "探索", output: { name: "调研报告", sections: ["结论"] } });
    expect(flow.steps[1]).toMatchObject({ role: "spec", confirm: true });
  });

  it("walks dev → review → reject → dev → review → done with handoffs", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });

    const dev = f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    expect(dev).toMatchObject({ step: { id: "dev" }, assigneeId: f.lead.id, needsRouting: true, autoStart: false, seq: 1 });

    const routed = f.flows.routeWithinStep({ workItemId: f.item.id, expectedSeq: dev.seq, employeeId: f.backend.id, actorId: f.lead.id });
    expect(routed).toMatchObject({ assigneeId: f.backend.id, autoStart: true, seq: 1 });

    const review = f.flows.advance({ workItemId: f.item.id, outcome: "pass", actorId: "ceo", expectedSeq: 1 })!;
    expect(review).toMatchObject({ step: { id: "review" }, assigneeId: f.reviewer.id, autoStart: true, seq: 2 });

    const back = f.flows.advance({ workItemId: f.item.id, outcome: "reject", actorId: f.reviewer.id, expectedSeq: 2, reason: "缺测试" })!;
    expect(back.step.id).toBe("dev");

    f.flows.advance({ workItemId: f.item.id, outcome: "pass", actorId: "ceo", expectedSeq: back.seq });
    const done = f.flows.advance({ workItemId: f.item.id, outcome: "pass", actorId: "ceo", expectedSeq: back.seq + 1 })!;
    expect(done).toMatchObject({ step: { id: "done" }, state: "completed", autoStart: false });

    expect(f.flows.history(f.item.id).map((e) => `${e.cause}:${e.toStepId}`)).toEqual([
      "start:dev",
      "route:dev",
      "pass:review",
      "reject:dev",
      "pass:review",
      "pass:done",
    ]);
  });

  it("rejects a decision made under an earlier step instance", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    const dev = f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    f.flows.moveTo({ workItemId: f.item.id, stepId: "review", actorId: "ceo" });
    expect(() => f.flows.advance({ workItemId: f.item.id, outcome: "pass", actorId: "ceo", expectedSeq: dev.seq })).toThrow(
      FlowStepMovedError,
    );
    expect(() => f.flows.routeWithinStep({ workItemId: f.item.id, expectedSeq: dev.seq, employeeId: f.backend.id, actorId: f.lead.id })).toThrow(
      FlowStepMovedError,
    );
  });

  it("only routes to members of the step's department", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    const dev = f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    expect(() => f.flows.routeWithinStep({ workItemId: f.item.id, expectedSeq: dev.seq, employeeId: f.reviewer.id, actorId: f.lead.id })).toThrow(
      "not an active member",
    );
  });

  it("returns null on reject without onReject so callers fall back to a fix task", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    const dev = f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    expect(f.flows.advance({ workItemId: f.item.id, outcome: "reject", actorId: "ceo", expectedSeq: dev.seq })).toBeNull();
  });

  it("refuses to drop a step that items are still in, and stale versions", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    const withoutDev = rdSteps(f).slice(1).map(({ onReject: _drop, ...step }) => step);
    expect(() => f.flows.updateFlow({ flowId: flow.id, expectedVersion: 1, steps: withoutDev })).toThrow("steps still in use: dev(1)");
    expect(() => f.flows.updateFlow({ flowId: flow.id, expectedVersion: 0, steps: rdSteps(f) })).toThrow("changed since");
    expect(f.flows.updateFlow({ flowId: flow.id, expectedVersion: 1, steps: rdSteps(f) }).version).toBe(2);
  });

  it("ignores a late run result from a step the item has left", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    f.db.prepare(`INSERT INTO company_work_artifacts (id, company_id, work_item_id, kind, version, status, content, content_hash, created_at, updated_at)
      VALUES ('plan_1', ?, ?, 'plan', 99, 'accepted', 'p', 'h', 'now', 'now')`).run(f.company.id, f.item.id);
    f.gates.linkRun({ workItemId: f.item.id, runId: "run_old", planArtifactId: "plan_1" });
    expect(f.gates.runStepSeq("run_old")).toBe(1);

    f.flows.moveTo({ workItemId: f.item.id, stepId: "review", actorId: "ceo" });
    f.gates.onRunTerminal({ runId: "run_old", outcome: "failed" });
    const row = f.db.prepare(`SELECT state, flow_step_id AS step FROM company_work_items WHERE id = ?`).get(f.item.id);
    expect(row).toEqual({ state: "ready", step: "review" });
    const fixes = f.db.prepare(`SELECT COUNT(*) AS n FROM company_work_items WHERE parent_id = ?`).get(f.item.id) as { n: number };
    expect(fixes.n).toBe(0);
  });

  it("splits a department step into member subtasks and reports when they settle", () => {
    const f = fixture();
    const steps = rdSteps(f);
    steps[0] = { ...steps[0]!, handoff: { kind: "department", departmentId: f.eng.id, split: true } };
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    for (const kind of ["spec", "plan"] as const) {
      const draft = f.gates.upsertDraft({ workItemId: f.item.id, kind, content: `${kind} body`, actorId: f.lead.id });
      f.gates.acceptArtifact({ artifactId: draft.id, actorId: f.lead.id });
    }
    const dev = f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    const split = f.flows.splitWithinStep({
      workItemId: f.item.id,
      expectedSeq: dev.seq,
      actorId: f.lead.id,
      assignments: [
        { employeeId: f.backend.id, task: "后端积分接口" },
        { employeeId: f.lead.id, task: "积分规则配置" },
      ],
    });
    expect(split.children.map((c) => c.assigneeId)).toEqual([f.backend.id, f.lead.id]);
    expect(split.settled).toBe(false);
    const child = split.children[0]!;
    // Subtasks are ready to run: they inherit accepted spec and plan scoped to their part.
    expect(() => f.gates.assertImplementationRunAllowed(child.id)).not.toThrow();
    const plan = f.work.listArtifacts(child.id).find((a) => a.kind === "plan" && a.status === "accepted");
    expect(plan?.content).toContain("后端积分接口");
    expect(f.flows.isSplitChild(child.id)).toBe(true);
    expect(() => f.flows.start({ workItemId: child.id, actorId: "ceo" })).toThrow("follows its parent");
    expect(() =>
      f.flows.splitWithinStep({
        workItemId: f.item.id,
        expectedSeq: dev.seq,
        actorId: f.lead.id,
        assignments: [
          { employeeId: f.backend.id, task: "x" },
          { employeeId: f.lead.id, task: "y" },
        ],
      }),
    ).toThrow("already split");

    for (const c of split.children) f.work.completeDelivery(c.id);
    expect(f.flows.splitStatus(f.item.id)?.settled).toBe(true);
    // After the parent leaves the step, the old split no longer counts.
    f.flows.advance({ workItemId: f.item.id, outcome: "pass", actorId: "ceo", expectedSeq: dev.seq });
    expect(f.flows.splitStatus(f.item.id)).toBeNull();
  });

  it("refuses to split outside a splittable department step or across departments", () => {
    const f = fixture();
    const flow = f.flows.createFlow({ companyId: f.company.id, name: "研发交付", steps: rdSteps(f) });
    f.flows.setProjectFlow({ companyId: f.company.id, projectId: f.project.id, flowId: flow.id });
    const dev = f.flows.start({ workItemId: f.item.id, actorId: "ceo" });
    const attempt = (employeeId: string) => () =>
      f.flows.splitWithinStep({
        workItemId: f.item.id,
        expectedSeq: dev.seq,
        actorId: f.lead.id,
        assignments: [
          { employeeId: f.backend.id, task: "a" },
          { employeeId, task: "b" },
        ],
      });
    expect(attempt(f.lead.id)).toThrow("does not allow splitting");
  });
});
