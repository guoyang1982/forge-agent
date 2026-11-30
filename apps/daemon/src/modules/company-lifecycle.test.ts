import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentProfileStore } from "@forge/agent-profile";
import { CompanyService, FlowService, LifecycleStore, OrganizationService, WorkGates, WorkService } from "@forge/company-domain";
import { ArtifactService } from "@forge/evidence";
import { ExecutionStore } from "@forge/execution";
import { DAEMON_COMPANY_METHODS } from "@forge/protocol";
import { ForgeStore } from "@forge/store";
import { BudgetLedgerService } from "@forge/usage-ledger";
import { WorkspaceGroupService, WorkspaceLeaseService } from "@forge/workspace";
import { afterEach, describe, expect, it } from "vitest";
import { TypedRouter } from "../host/router.js";
import { acceptanceCriteria, buildDraftPrompt, reviewVerdict } from "./company-lifecycle.js";
import { createCompanyModule } from "./company-module.js";
import type { ForgeDaemonContext } from "./context.js";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "migrations");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SPEC = "## 背景\n首页三类预设只有一类能点。\n\n## 范围\n做：三类都能点。\n\n## 验收标准\n1. 三类预设都能点选\n2. 选中后进入规划页\n3. 没设置的显示「去添加」\n";
const PLAN = "## 方案概述\n统一预设配置。\n\n## 任务拆分\n苏衡：点击逻辑\n";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-company-lifecycle-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  const clock = { now: () => new Date().toISOString() };
  const executionClock = { now: () => new Date().toISOString(), nowMs: () => Date.now() };
  const executionStore = new ExecutionStore(store.db);
  const company = {
    companies: new CompanyService(store.db, clock),
    org: new OrganizationService(store.db, clock),
    work: new WorkService(store.db, clock),
    gates: new WorkGates(store.db, clock),
  };
  const prompts: string[] = [];
  const context = {
    artifacts: new ArtifactService(store.db, join(root, "company")),
    socketPath: join(root, "daemon.sock"),
    store,
    serverVersion: "test",
    build: "lifecycle-test",
    company,
    executionStore,
    executionClock,
    agentProfiles: new AgentProfileStore(store.db),
    budgetLedger: new BudgetLedgerService(store.db),
    workspaceGroups: new WorkspaceGroupService(store.db),
    workspaceLeases: new WorkspaceLeaseService(store.db),
    wakeExecutor: () => {},
    executor: {
      resumeWait: (waitId: string, payload: unknown) => executionStore.resumeWait(waitId, payload, executionClock.now()),
      cancelRun: (runId: string, reason: string) => executionStore.cancelRun(runId, reason, executionClock.now()),
    },
  };
  const router = new TypedRouter();
  createCompanyModule({
    generateDraft: async (prompt) => {
      prompts.push(prompt);
      if (prompt.includes("「需求文档」")) return SPEC;
      if (prompt.includes("「技术方案」")) return PLAN;
      return '{"employeeId":"nobody","reason":"?"}';
    },
    listSharedProjects: () => [],
    listModelProfiles: () => [],
  }).register(router, context as unknown as ForgeDaemonContext);

  const created = company.companies.create({ name: "曜石智能科技" });
  const seat = (departmentId: string, title: string) => {
    const template = company.org.createPositionTemplate({ companyId: created.id, name: title, charter: title });
    return company.org.createPosition({ companyId: created.id, departmentId, templateId: template.id, title });
  };
  const product = company.org.createDepartment({ companyId: created.id, name: "产品部" });
  const eng = company.org.createDepartment({ companyId: created.id, name: "工程部" });
  const qa = company.org.createDepartment({ companyId: created.id, name: "质量部" });
  const hire = (name: string, departmentId: string, title: string, managerEmployeeId?: string) =>
    company.org.hire({ companyId: created.id, displayName: name, positionId: seat(departmentId, title).id, autonomyLevel: 2, managerEmployeeId });
  const qiaomai = hire("乔麦", product.id, "产品助理");
  const linchuan = hire("林川", eng.id, "研发负责人");
  hire("苏衡", eng.id, "执行工程师", linchuan.id);
  const shenqing = hire("沈清", qa.id, "质量负责人");
  const goal = company.work.createGoal({ companyId: created.id, title: "增长", ownerId: linchuan.id });
  const project = company.work.createProject({ companyId: created.id, goalId: goal.id, title: "WarmGo 常用地点可被选中" });
  const call = (method: string, params: Record<string, unknown>) =>
    router.handleUntyped(method, { companyId: created.id, ...params }, { requestId: "r", correlationId: "c", emitAgentEvent: () => {} });
  const detail = (workItemId: string) => call(DAEMON_COMPANY_METHODS.WORK_ITEMS_LIFECYCLE, { workItemId }) as Promise<any>;
  /** Drafts are written in the background; wait until the step's output shows up. */
  const settle = async (workItemId: string, predicate: (d: any) => boolean) => {
    for (let i = 0; i < 50; i += 1) {
      const d = await detail(workItemId);
      if (predicate(d)) return d;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("lifecycle did not settle");
  };
  return { store, company, created, project, qiaomai, linchuan, shenqing, call, detail, settle, prompts };
}

describe("company lifecycle", () => {
  it("creates the staffed lifecycle flow and binds projects on first board read", async () => {
    const f = fixture();
    const board = (await f.call(DAEMON_COMPANY_METHODS.BOARD_GET, {})) as any;
    const flow = board.flows[0];
    expect(flow.name).toBe("产品全流程");
    expect(flow.steps.map((s: any) => s.name)).toEqual(["调研", "立项", "需求", "方案", "开发", "审查", "验收", "完成"]);
    expect(flow.steps.find((s: any) => s.id === "spec").handoff).toEqual({ kind: "employee", employeeId: f.qiaomai.id });
    expect(flow.steps.find((s: any) => s.id === "plan").handoff).toEqual({ kind: "employee", employeeId: f.linchuan.id });
    expect(flow.steps.find((s: any) => s.id === "review").handoff).toEqual({ kind: "employee", employeeId: f.shenqing.id });
    expect(board.projects[0]).toMatchObject({ id: f.project.id, flowId: flow.id });
    const again = (await f.call(DAEMON_COMPANY_METHODS.BOARD_GET, {})) as any;
    expect(again.flows).toHaveLength(1);
    const listed = (await f.call(DAEMON_COMPANY_METHODS.LIST, {})) as Array<{ id: string; name: string }>;
    expect(listed).toEqual([expect.objectContaining({ id: f.created.id, name: "曜石智能科技" })]);
  });

  it("walks a small change: draft → return → redraft → confirm → plan → confirm, with materials and versions", async () => {
    const f = fixture();
    const registered = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id,
      title: "常去的地方：三类预设都要能选到",
      startStepId: "spec",
      materials: [{ kind: "file", name: "首页现状截图.png" }],
      actorId: "ceo",
      ownerId: f.linchuan.id,
    })) as { workItemId: string };
    const id = registered.workItemId;
    let d = await f.settle(id, (x) => x.outputs.length === 1);
    expect(d).toMatchObject({ stepId: "spec", status: "wait_you", skipped: ["research", "decision"], owner: { name: "乔麦" } });
    expect(d.outputs[0]).toMatchObject({ version: 1, status: "waiting", title: "需求文档" });
    expect(d.materials[0]).toMatchObject({ kind: "file", name: "首页现状截图.png", addedByName: "你" });
    expect(f.prompts.at(-1)).toContain("首页现状截图.png");

    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "reject", actorId: "ceo", expectedSeq: d.seq })).rejects.toThrow("写原因");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "reject", actorId: "ceo", expectedSeq: d.seq, reason: "验收标准要写成可检查的" });
    d = await f.settle(id, (x) => x.outputs.length === 2);
    expect(d.outputs.map((o: any) => [o.version, o.status, o.returnReason])).toEqual([[1, "returned", "验收标准要写成可检查的"], [2, "waiting", null]]);
    expect(f.prompts.at(-1)).toContain("验收标准要写成可检查的");

    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq });
    expect(f.store.db.prepare("SELECT status FROM company_work_artifacts WHERE work_item_id = ? AND kind = 'spec' ORDER BY version DESC").get(id)).toEqual({ status: "accepted" });
    d = await f.settle(id, (x) => x.stepId === "plan" && x.outputs.some((o: any) => o.title === "技术方案"));
    expect(d).toMatchObject({ status: "wait_you", owner: { name: "林川" }, next: { stepId: "build" } });
    expect(f.prompts.at(-1)).toContain("已有产出物：需求文档");

    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq - 1 })).rejects.toThrow("刷新");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq });
    d = await f.detail(id);
    expect(d.stepId).toBe("build");
    expect(f.store.db.prepare("SELECT status FROM company_work_artifacts WHERE work_item_id = ? AND kind = 'plan' ORDER BY version DESC").get(id)).toEqual({ status: "accepted" });
  });

  it("accepts only when every criterion from the accepted spec is checked", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "优化页面", startStepId: "spec", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    let d = await f.settle(id, (x) => x.outputs.length === 1);
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq });
    d = await f.settle(id, (x) => x.stepId === "plan");
    const flows = new FlowService(f.store.db, { now: () => new Date().toISOString() });
    flows.moveTo({ workItemId: id, stepId: "acceptance", actorId: "ceo", expectedSeq: d.seq });
    d = await f.detail(id);
    expect(d).toMatchObject({ stepId: "acceptance", status: "wait_you", acceptance: ["三类预设都能点选", "选中后进入规划页", "没设置的显示「去添加」"] });
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq, checked: [0, 1] })).rejects.toThrow("还有 1 条");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq, checked: [0, 1, 2] });
    d = await f.detail(id);
    expect(d).toMatchObject({ stepId: "done", status: "done" });
    expect(d.outputs.at(-1)).toMatchObject({ title: "验收记录", status: "accepted" });
  });

  it("立项进入需求时让产品助理写需求文档", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "补上点不到的两个目的地", startStepId: "decision", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    let d = await f.detail(id);
    expect(d).toMatchObject({ stepId: "decision", status: "wait_you" });
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq, reason: "按报告做" });
    d = await f.settle(id, (x) => x.stepId === "spec" && x.outputs.some((o: { title: string }) => o.title === "需求文档"));
    expect(d).toMatchObject({ status: "wait_you", owner: { name: "乔麦" } });
    expect(d.outputs.some((o: { title: string; status: string }) => o.title === "立项决定" && o.status === "accepted")).toBe(true);
    expect(f.prompts.at(-1)).toContain("「需求文档」");
    expect(f.prompts.at(-1)).toContain("乔麦");
  });

  it("补上停在需求上、还没有文档的工作，打开看板就会让产品助理写", async () => {
    const f = fixture();
    const created = f.company.work.createWorkItem({
      companyId: f.created.id,
      projectId: f.project.id,
      type: "intent",
      title: "优化页面",
      problem: "页面太挤",
      expectedOutcome: "能看清",
      ownerId: f.linchuan.id,
    });
    await f.call(DAEMON_COMPANY_METHODS.BOARD_GET, {});
    const d = await f.settle(created.id, (x) => x.outputs.some((o: { title: string }) => o.title === "需求文档"));
    expect(d).toMatchObject({ stepId: "spec", status: "wait_you", owner: { name: "乔麦" } });
    expect(f.prompts.some((prompt) => prompt.includes("「需求文档」") && prompt.includes("乔麦"))).toBe(true);
  });

  it("decides at 立项: drop ends the item, reopen brings it back to the decision", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "老年人打车出行是否值得做", targetUser: "老年人", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    let d = await f.detail(id);
    // No research workflow is wired in this fixture: the step reports why it could not start.
    expect(d).toMatchObject({ stepId: "research", status: "running" });
    expect(d.draftError).toBeTruthy();
    new LifecycleStore(f.store.db, { now: () => new Date().toISOString() }).addOutput({
      companyId: f.created.id, workItemId: id, stepId: "research", stepSeq: d.seq, status: "delivered",
      title: "调研报告", bodyMd: "## 结论\n不做。", sourceKind: "research_report", createdBy: "system",
    });
    new FlowService(f.store.db, { now: () => new Date().toISOString() }).advance({ workItemId: id, outcome: "pass", actorId: "system", expectedSeq: d.seq });
    d = await f.detail(id);
    expect(d).toMatchObject({ stepId: "decision", status: "wait_you" });
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "drop", actorId: "ceo", expectedSeq: d.seq + 1 })).rejects.toThrow("刷新");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "drop", actorId: "ceo", expectedSeq: d.seq, reason: "市场被大厂占满" });
    d = await f.detail(id);
    expect(d.status).toBe("dropped");
    expect(d.outputs.at(-1).bodyMd).toContain("市场被大厂占满");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "reopen", actorId: "ceo", expectedSeq: d.seq });
    d = await f.detail(id);
    expect(d).toMatchObject({ stepId: "decision", status: "wait_you" });
  });

  it("keeps materials and actions inside the company", async () => {
    const f = fixture();
    const other = f.company.companies.create({ name: "别家" });
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "窗格最大化", startStepId: "spec", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    const material = (await f.call(DAEMON_COMPANY_METHODS.MATERIALS_ADD, { workItemId: id, kind: "link", name: "https://example.com", actorId: "ceo" })) as { id: string };
    await expect(f.call(DAEMON_COMPANY_METHODS.MATERIALS_REMOVE, { companyId: other.id, materialId: material.id })).rejects.toThrow("not found");
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_LIFECYCLE, { companyId: other.id, workItemId: id })).rejects.toThrow();
    await f.call(DAEMON_COMPANY_METHODS.MATERIALS_REMOVE, { materialId: material.id });
    expect((await f.detail(id)).materials).toEqual([]);
  });
});

describe("lifecycle helpers", () => {
  it("reads the reviewer's verdict from the first lines", () => {
    expect(reviewVerdict("结论：打回\n缺平板截图")).toBe("reject");
    expect(reviewVerdict("结论: 不通过")).toBe("reject");
    expect(reviewVerdict("结论：通过\n空状态文案后续统一")).toBe("pass");
    expect(reviewVerdict("看起来没问题")).toBe("pass");
  });

  it("parses acceptance criteria from the latest accepted spec only", () => {
    const flow = { id: "f", companyId: "c", name: "x", version: 1, steps: [{ id: "spec", name: "需求", role: "spec" as const, handoff: { kind: "none" as const } }] };
    const out = (version: number, status: "accepted" | "returned", body: string) => ({
      id: String(version), workItemId: "w", stepId: "spec", stepSeq: 1, version, status, title: "需求文档", bodyMd: body,
      sourceKind: "artifact" as const, sourceRef: null, returnReason: null, createdBy: "x", createdAt: "", updatedAt: "",
    });
    expect(acceptanceCriteria([out(1, "returned", "## 验收标准\n1. 旧"), out(2, "accepted", "## 背景\nx\n## 验收标准\n1. 甲\n- 乙\n\n## 其他\n3. 不算")], flow)).toEqual(["甲", "乙"]);
    expect(acceptanceCriteria([out(1, "returned", "## 验收标准\n1. 旧")], flow)).toEqual([]);
  });

  it("puts the step's sections, earlier outputs, materials and the return reason into the draft prompt", () => {
    const prompt = buildDraftPrompt({
      employee: "乔麦（产品助理）",
      item: { title: "AI 错题本", problem: "没时间抄题", expectedOutcome: "错因诊断" },
      step: { id: "spec", name: "需求", role: "spec", handoff: { kind: "none" }, output: { name: "需求文档", sections: ["背景", "验收标准"] } },
      priorOutputs: [{ name: "调研报告", status: "delivered", body: "## 结论\n收窄方向" }],
      materials: [{ kind: "file", name: "家长访谈记录.docx" }],
      returnReason: "范围太大",
    });
    expect(prompt).toContain("「需求文档」");
    expect(prompt).toContain("- 验收标准");
    expect(prompt).toContain("已有产出物：调研报告");
    expect(prompt).toContain("[文件] 家长访谈记录.docx");
    expect(prompt).toContain("范围太大");
    expect(prompt).toContain("编号列表");
  });
});
