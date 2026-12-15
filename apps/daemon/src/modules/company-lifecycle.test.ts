import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AgentProfileStore } from "@forge/agent-profile";
import { CompanyService, FlowService, LifecycleStore, OrganizationService, WorkGates, WorkService, acceptBrief } from "@forge/company-domain";
import {
  ConnectorGateway, InMemoryCredentialProvider, MockConnectorAdapter, SocialPublishService,
  XIAOHONGSHU_BROWSER_ACCOUNT, TOUTIAO_BROWSER_ACCOUNT, connectPublishAccount, listPublishAccounts, markAccountNeedsAuth,
} from "@forge/connectors";
import { ApprovalService, PolicyEngine } from "@forge/policy";
import { ArtifactService } from "@forge/evidence";
import { ExecutionStore } from "@forge/execution";
import { DAEMON_COMPANY_METHODS } from "@forge/protocol";
import { ForgeStore } from "@forge/store";
import { BudgetLedgerService } from "@forge/usage-ledger";
import { WorkspaceGroupService, WorkspaceLeaseService } from "@forge/workspace";
import { afterEach, describe, expect, it } from "vitest";
import { TypedRouter } from "../host/router.js";
import {
  acceptanceCriteria,
  acceptSyncedDocsFromBuildHandoff,
  buildDraftPrompt,
  buildStepHandoffComment,
  clipChildRetryDirective,
  handoffForCurrentStep,
  reviewVerdict,
  employeeLoopSchedule,
  syncSubmittedNotes,
  type LifecycleDeps,
  workPanelStage,
} from "./company-lifecycle.js";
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
  return { store, company, created, project, qiaomai, linchuan, shenqing, call, detail, settle, prompts, context };
}

describe("company publish confirmation", () => {
  const text = "一人公司，AI 协作\n\n#Forge #数字员工";
  const report = `账号：xiaohongshu-browser-account\n#\n# 待审正文\n\n${text}\n\n#\n# 可发布 payload\n\n\`\`\`json\n${JSON.stringify({ note: text })}\n\`\`\`\n请回复确认发布`;
  const url = "https://www.xiaohongshu.com/explore/abc123";
  async function setup(account: typeof XIAOHONGSHU_BROWSER_ACCOUNT | typeof TOUTIAO_BROWSER_ACCOUNT = XIAOHONGSHU_BROWSER_ACCOUNT) {
    const f = fixture();
    const companyId = f.created.id;
    const employeeId = f.qiaomai.id;
    f.company.org.bindCapability({
      companyId, employeeId, talentTemplateId: "marketing-growth-hacker", talentRole: "增长运营",
      skills: ["publishing-social-post"], tools: ["connector_publish", "connector_list_publish_accounts"],
    });
    const { workItemId } = await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ASSIGN, {
      projectId: f.project.id, employeeId, title: `写${account.connectorName}稿件，审核后发布`, actorId: "ceo",
    }) as { workItemId: string };
    const { db } = f.store;
    db.prepare("UPDATE company_work_items SET state='waiting_approval' WHERE id=?").run(workItemId);
    const outputs = new LifecycleStore(db, f.context.executionClock);
    outputs.addOutput({
      companyId, workItemId, stepId: "do", stepSeq: 1, status: "waiting",
      title: "处理结果", sourceKind: "run", createdBy: employeeId,
      bodyMd: account === XIAOHONGSHU_BROWSER_ACCOUNT ? report
        : `${account.accountId}\n\`\`\`json\n${JSON.stringify({ title: "今日协作", body: text })}\n\`\`\``,
    });
    const subject = { kind: "human", id: "local" };
    db.prepare(`INSERT INTO core_policy_versions (id,name,version,rules_json,is_active,created_at)
      VALUES ('review-policy','default',1,'{"rules":[]}',1,?)`).run(new Date().toISOString());
    connectPublishAccount(db, { ...account, subject });
    const adapter = new MockConnectorAdapter();
    const sent: unknown[] = [];
    adapter.executeImpl = async (input) => {
      sent.push(input.payload);
      return { ok: true, url, externalId: url };
    };
    const credentials = new InMemoryCredentialProvider();
    credentials.put(account.credentialRef, "fixture-credential");
    const approvals = new ApprovalService(db);
    const service = new SocialPublishService(db, new ConnectorGateway({
      db, credentials, approvals, adapters: new Map([[account.adapterKind, adapter]]),
      policy: { authorize: (input) => PolicyEngine.fromDatabase(db).authorize(input) },
    }), approvals);
    Object.assign(f.context, {
      localPublish: { listAccounts: () => listPublishAccounts(db, subject) },
      extensionTools: { publish: { db, service, subject } },
    });
    const review = (await f.detail(workItemId)).publishReview;
    expect(review).toMatchObject({ connected: true, platform: account.connectorName, text, version: 1 });
    const confirm = (fingerprint = review.fingerprint, verifiedUnpublishedId?: string) => f.call(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_DRAFT, {
      workItemId, fingerprint, verifiedUnpublishedId, payload: { note: "不应发送客户端正文" },
    });
    const reconnect = async () => {
      // Production requires a strictly later binding than the failed action.
      // In-memory adapter execution and reconnection can share one clock tick.
      await new Promise((resolve) => setTimeout(resolve, 5));
      connectPublishAccount(db, { ...account, subject });
      return (await f.detail(workItemId)).publishReview?.fingerprint;
    };
    const sync = (lookupNote: NonNullable<ForgeDaemonContext["localPublish"]>["lookupNote"]) => {
      Object.assign((f.context as unknown as ForgeDaemonContext).localPublish!, { lookupNote });
      return syncSubmittedNotes({
        context: f.context, accessDenied: () => null, applyFlowMove: async () => {},
      } as unknown as LifecycleDeps);
    };
    return { ...f, db, workItemId, adapter, sent, confirm, outputs, review, reconnect, sync };
  }

  it("only sends the reviewed post, stores the link and completes once on receipt", async () => {
    const f = await setup();
    await expect(f.call(DAEMON_COMPANY_METHODS.COMMENTS_ADD, {
      workItemId: f.workItemId, authorId: "ceo", body: "确认发布",
    })).rejects.toThrow("仅留言不会发布");
    expect(f.adapter.executeCalls).toBe(0);
    const first = f.confirm();
    await expect(f.confirm()).rejects.toThrow("正在发布");
    await expect(first).resolves.toMatchObject({ published: true, passed: true, url });
    expect(f.sent).toEqual([{ note: text }]);
    expect(await f.detail(f.workItemId)).toMatchObject({ status: "done", publishReview: null });
    const comments = await f.call(DAEMON_COMPANY_METHODS.COMMENTS_LIST, { workItemId: f.workItemId });
    expect(JSON.stringify(comments)).toContain(url);
    await expect(f.confirm()).rejects.toThrow();
    expect(f.adapter.executeCalls).toBe(1);
  });

  it("rejects a different company, a stale preview after inline editing, and a disconnected account", async () => {
    const f = await setup();
    await expect(f.call(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_DRAFT, {
      companyId: "other", workItemId: f.workItemId, fingerprint: f.review.fingerprint,
    })).rejects.toThrow("work item not found");
    f.outputs.reviseWaitingOutput(f.workItemId, "do", report.replaceAll("Forge", "Forge2"));
    await expect(f.confirm()).rejects.toThrow("已变更");
    markAccountNeedsAuth(f.db, XIAOHONGSHU_BROWSER_ACCOUNT.accountId);
    const review = (await f.detail(f.workItemId)).publishReview;
    await expect(f.call(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_DRAFT, {
      workItemId: f.workItemId, fingerprint: review.fingerprint,
    })).rejects.toThrow("请先连接");
    expect(f.adapter.executeCalls).toBe(0);
  });

  it("keeps the draft waiting on an unknown outcome, even after a repeated confirmation", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => { throw new Error("lost response"); };
    await expect(f.confirm()).resolves.toMatchObject({ published: false, passed: false });
    await expect(f.confirm()).resolves.toMatchObject({ published: false, passed: false });
    await expect(f.confirm(await f.reconnect())).resolves.toMatchObject({ published: false, passed: false });
    expect(f.adapter.executeCalls).toBe(1);
    expect((await f.detail(f.workItemId)).status).toBe("wait_you");
  });

  it("allows a fresh confirmation after a pre-submit login failure, never replaying an uncertain retry", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => {
      markAccountNeedsAuth(f.db, XIAOHONGSHU_BROWSER_ACCOUNT.accountId);
      return { ok: false, error: "创作者登录已失效" };
    };
    await expect(f.confirm()).resolves.toMatchObject({ published: false, passed: false });
    expect((await f.detail(f.workItemId)).publishReview.connected).toBe(false);
    const refreshed = await f.reconnect();
    await expect(f.confirm()).rejects.toThrow("已变更");
    expect(f.adapter.executeCalls).toBe(1);
    f.adapter.executeImpl = async () => { throw new Error("no response after submit"); };
    await expect(f.confirm(refreshed)).resolves.toMatchObject({ published: false, passed: false });
    expect(f.adapter.executeCalls).toBe(2);
    await f.confirm(await f.reconnect());
    expect(f.adapter.executeCalls).toBe(2);
  });

  it("binds a manual not-published check to exactly the last failed editor attempt", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => ({
      ok: false, error: "正文已经写进编辑框，发布没有离开这一页，笔记还停在草稿里。",
    });
    await f.confirm();
    const { verifyPreviousId } = (await f.detail(f.workItemId)).publishReview;
    expect(verifyPreviousId).toBeTruthy();
    await expect(f.confirm()).rejects.toThrow("核实");
    await expect(f.confirm(undefined, "other")).rejects.toThrow("核实");
    expect(f.adapter.executeCalls).toBe(1);
    f.adapter.executeImpl = async () => ({ ok: false, error: "已点击发布，但页面仍停在编辑器，未收到发布回执" });
    await f.confirm(undefined, verifyPreviousId);
    await expect(f.confirm(undefined, verifyPreviousId)).rejects.toThrow("核实");
    const latest = (await f.detail(f.workItemId)).publishReview;
    expect(latest.verifyPreviousId).not.toEqual(verifyPreviousId);
    f.adapter.executeImpl = async () => ({ ok: true, url });
    await expect(f.confirm(undefined, latest.verifyPreviousId)).resolves.toMatchObject({ published: true, passed: true });
    expect(f.adapter.executeCalls).toBe(3);
  });

  it("requires verification before retrying a Toutiao submission without a receipt", async () => {
    const f = await setup(TOUTIAO_BROWSER_ACCOUNT);
    f.adapter.executeImpl = async () => ({ ok: false, error: "发布后没有确认成功" });
    await f.confirm();
    const { verifyPreviousId } = (await f.detail(f.workItemId)).publishReview;
    expect(verifyPreviousId).toBeTruthy();
    await expect(f.confirm()).rejects.toThrow("今日头条");
    await expect(f.confirm(undefined, "other")).rejects.toThrow("核实");
    expect(f.adapter.executeCalls).toBe(1);
    const article = "https://www.toutiao.com/article/1234";
    f.adapter.executeImpl = async (input) => {
      f.sent.push(input.payload);
      return { ok: true, url: article };
    };
    await expect(f.confirm(undefined, verifyPreviousId)).resolves.toMatchObject({ published: true, passed: true, url: article });
    expect(f.sent).toEqual([{ title: "今日协作", body: text }]);
  });

  it("allows a new confirmation when the button was definitively not clicked", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => ({ ok: false, error: "没有找到唯一可用的发布按钮，本次未提交" });
    await f.confirm();
    expect((await f.detail(f.workItemId)).publishReview.verifyPreviousId).toBeUndefined();
    f.adapter.executeImpl = async () => ({ ok: true, url });
    await expect(f.confirm()).resolves.toMatchObject({ published: true, passed: true });
    expect(f.adapter.executeCalls).toBe(2);
  });

  it("can finish the unchanged original draft once after login is restored", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => {
      markAccountNeedsAuth(f.db, XIAOHONGSHU_BROWSER_ACCOUNT.accountId);
      return { ok: false, error: "创作者登录已失效" };
    };
    await f.confirm();
    f.adapter.executeImpl = async () => ({ ok: true, url, externalId: url });
    await expect(f.confirm(await f.reconnect())).resolves.toMatchObject({ published: true, passed: true, url });
    expect(f.adapter.executeCalls).toBe(2);
  });

  it.each([false, true])("tracks submitted → reviewing → public without ever resending (legacy=%s)", async (legacy) => {
    const f = await setup();
    f.adapter.executeImpl = async () => legacy
      ? { ok: false, error: "笔记已经发布，但页面上没有笔记链接。" }
      : { ok: true, summary: "submitted" };
    const response = await f.confirm();
    if (!legacy) expect(response).toMatchObject({ submitted: true, published: false, passed: false });
    expect(await f.detail(f.workItemId)).toMatchObject({ status: "submitted", publishReview: null });
    await expect(f.confirm()).rejects.toThrow("请勿重复发布");
    await f.sync(async () => null);
    await f.sync(async (query) => {
      expect(query.title).toBe(text);
      return { status: "reviewing" };
    });
    expect(await f.detail(f.workItemId)).toMatchObject({ status: "reviewing", publishReview: null });
    await f.sync(async () => ({ status: "published", url: "https://creator.xiaohongshu.com/new/note-manager" }));
    expect((await f.detail(f.workItemId)).status).toBe("published");
    await f.sync(async () => ({ status: "published", url }));
    expect((await f.detail(f.workItemId)).status).toBe("done");
    await f.sync(async () => { throw new Error("must stop after completion"); });
    expect(f.adapter.executeCalls).toBe(1);
    const comments = await f.call(DAEMON_COMPANY_METHODS.COMMENTS_LIST, { workItemId: f.workItemId });
    expect(JSON.stringify(comments)).toContain(url);
  });

  it("does not auto-complete a changed draft or a reconnected account from an old submission", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => ({ ok: true, summary: "submitted" });
    await f.confirm();
    await f.sync(async () => {
      f.outputs.reviseWaitingOutput(f.workItemId, "do", report.replaceAll("Forge", "Forge2"));
      return { status: "published", url };
    });
    expect((await f.detail(f.workItemId)).status).toBe("wait_you");
    const other = await setup();
    other.adapter.executeImpl = async () => ({ ok: true, summary: "submitted" });
    await other.confirm();
    await other.reconnect();
    await other.sync(async () => { throw new Error("changed account must not be queried"); });
    expect((await other.detail(other.workItemId)).status).toBe("submitted");
  });

  it("does not complete from a creator console URL or accept a different draft during publish", async () => {
    const f = await setup();
    f.adapter.executeImpl = async () => ({
      ok: true, url: "https://creator.xiaohongshu.com/publish/publish?published=true",
    });
    await expect(f.confirm()).resolves.toMatchObject({ published: false, passed: false });
    expect((await f.detail(f.workItemId)).status).toBe("submitted");

    const changed = await setup();
    changed.adapter.executeImpl = async () => {
      changed.outputs.reviseWaitingOutput(changed.workItemId, "do", report.replaceAll("Forge", "Forge2"));
      return { ok: true, url };
    };
    await expect(changed.confirm()).resolves.toMatchObject({ published: true, passed: false, url });
    expect((await changed.detail(changed.workItemId)).status).toBe("wait_you");
  });
});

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
    expect(
      f.store.db.prepare(
        `SELECT kind, content FROM company_employee_memories WHERE employee_id = ?`,
      ).all(f.qiaomai.id),
    ).toEqual([{ kind: "gate", content: "「需求」验收标准要写成可检查的" }]);
    d = await f.settle(id, (x) => x.outputs.length === 2);
    expect(d.outputs.map((o: any) => [o.version, o.status, o.returnReason])).toEqual([[1, "returned", "验收标准要写成可检查的"], [2, "waiting", null]]);
    expect(f.prompts.at(-1)).toContain("验收标准要写成可检查的");
    expect(f.prompts.at(-1)).toContain("不要再犯：「需求」验收标准要写成可检查的");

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

  it("lets one request in a full-lifecycle project follow the small-change flow", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "首页按钮改个文案", templateId: "small-change", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    const board = (await f.call(DAEMON_COMPANY_METHODS.BOARD_GET, {})) as any;
    const small = board.flows.find((flow: any) => flow.name === "小改动");
    const full = board.flows.find((flow: any) => flow.name === "产品全流程");
    expect(small.steps.map((s: any) => s.name)).toEqual(["需求", "开发", "审查", "完成"]);
    expect(board.projects[0].flowId).toBe(full.id);
    expect(board.items.find((item: any) => item.id === id)).toMatchObject({ flowId: small.id, stepId: "spec" });
    const d = await f.settle(id, (x) => x.outputs.length === 1);
    expect(d.flow.id).toBe(small.id);
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "再改一个", templateId: "small-change", actorId: "ceo", ownerId: f.linchuan.id,
    });
    const listed = (await f.call(DAEMON_COMPANY_METHODS.FLOWS_LIST, {})) as any;
    expect(listed.flows.filter((flow: any) => flow.name === "小改动")).toHaveLength(1);
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "x", flowId: "flow_elsewhere", actorId: "ceo", ownerId: f.linchuan.id,
    })).rejects.toThrow("flow not found");
  });

  it("continues in the same step with a choice instead of rejecting", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "作文助手 UI", startStepId: "spec", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    let d = await f.settle(id, (x) => x.outputs.length === 1);
    const handoff = ((await f.call(DAEMON_COMPANY_METHODS.COMMENTS_LIST, { workItemId: id })) as { comments: Array<{ body: string; authorKind: string }> })
      .comments.filter((c) => c.authorKind === "employee");
    expect(handoff.some((c) => c.body.includes("已交出「需求文档」"))).toBe(true);
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, {
      workItemId: id, action: "continue", actorId: "ceo", expectedSeq: d.seq,
    })).rejects.toThrow("写明你的选择");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, {
      workItemId: id, action: "continue", actorId: "ceo", expectedSeq: d.seq, reason: "选A",
    });
    d = await f.settle(id, (x) => x.outputs.length === 2);
    expect(d.stepId).toBe("spec");
    expect(d.outputs[0]).toMatchObject({ version: 1, status: "accepted" });
    expect(d.outputs[0].returnReason).toContain("选定风格 A");
    expect(d.outputs[0].returnReason).toContain("design-prototype/styles/theme-a/");
    expect(d.outputs[1]).toMatchObject({ version: 2, status: "waiting", returnReason: null });
    expect(f.prompts.at(-1)).toContain("负责人选择并继续");
    expect(f.prompts.at(-1)).toContain("选定风格 A");
    expect(f.prompts.at(-1)).not.toContain("上一版被退回的原因");
  });

  it("answers an un-addressed question on a step waiting for you with the last employee on it", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "优化页面", startStepId: "spec", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    const d = await f.settle(id, (x) => x.outputs.length === 1);
    const flows = new FlowService(f.store.db, { now: () => new Date().toISOString() });
    flows.moveTo({ workItemId: id, stepId: "acceptance", actorId: "ceo", expectedSeq: d.seq });
    f.store.db.prepare("UPDATE company_work_items SET assignee_id = NULL WHERE id = ?").run(id);
    const lastHanded = flows.history(id).map((event) => event.assigneeId).filter(Boolean).at(-1);
    expect(lastHanded).toBeTruthy();
    expect((await f.detail(id)).respondent).toMatchObject({ id: lastHanded });
    const sent = (await f.call(DAEMON_COMPANY_METHODS.COMMENTS_ADD, { workItemId: id, authorId: "ceo", body: "你觉得这个需求准确吗" })) as any;
    expect(sent.replies).toHaveLength(1);
    expect(sent.replies[0]).toMatchObject({ authorId: lastHanded, kind: "reply", replyTo: sent.comment.id });
  });

  it("edits the card text and removes it from the board without deleting the research brief", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "优化页面", startStepId: "spec", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_UPDATE, {
      companyId: "company_other", workItemId: id, title: "别人的", problem: "别人的", expectedOutcome: "别人的",
    })).rejects.toThrow(/not found/);
    expect((await f.detail(id)).title).toBe("优化页面");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_UPDATE, {
      workItemId: id, title: "优化首页", problem: "页面太挤", expectedOutcome: "一眼能看清",
    });
    expect(await f.detail(id)).toMatchObject({ title: "优化首页", problem: "页面太挤", expectedOutcome: "一眼能看清", stepId: "spec" });
    const now = { now: () => new Date().toISOString() };
    acceptBrief(f.store.db, now, { companyId: f.created.id, workItemId: id, problem: "页面太挤", targetUser: "老人", expectedOutcome: "一眼能看清", constraints: [] });
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REMOVE, { workItemId: id });
    const board = (await f.call(DAEMON_COMPANY_METHODS.BOARD_GET, {})) as { items: Array<{ id: string }> };
    expect(board.items.some((item) => item.id === id)).toBe(false);
    const kept = f.store.db.prepare("SELECT state, flow_step_id AS stepId FROM company_work_items WHERE id = ?").get(id) as { state: string; stepId: string | null };
    expect(kept).toEqual({ state: "cancelled", stepId: null });
    expect(f.store.db.prepare("SELECT COUNT(*) AS n FROM company_research_briefs WHERE work_item_id = ?").get(id)).toEqual({ n: 1 });
  });

  it("继续调研 starts a new brief with your note instead of bouncing back to 立项", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "补上点不到的两个目的地", startStepId: "decision", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    const now = { now: () => new Date().toISOString() };
    acceptBrief(f.store.db, now, { companyId: f.created.id, workItemId: id, problem: "两个目的地点不到", targetUser: "老人", expectedOutcome: "都能点", constraints: [] });
    new LifecycleStore(f.store.db, now).addOutput({
      companyId: f.created.id, workItemId: id, stepId: "research", stepSeq: 1, status: "delivered", title: "调研报告",
      bodyMd: "## 结论\n旧报告", sourceKind: "research_report", createdBy: "system",
    });
    const d = await f.detail(id);
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "reject", actorId: "ceo", expectedSeq: d.seq, reason: "竞品数据太旧，补查 2026 年的" });
    const briefs = f.store.db
      .prepare("SELECT version, constraints_json AS constraints FROM company_research_briefs WHERE work_item_id = ? ORDER BY version")
      .all(id) as Array<{ version: number; constraints: string }>;
    expect(briefs.map((b) => b.version)).toEqual([1, 2]);
    expect(JSON.parse(briefs[1]!.constraints)).toEqual(["上一版调研被退回，补查意见：竞品数据太旧，补查 2026 年的"]);
    await f.call(DAEMON_COMPANY_METHODS.BOARD_GET, {});
    expect(await f.detail(id)).toMatchObject({ stepId: "research" });
  });

  it("rewinds a later step back to research with a reason and keeps older outputs", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id, title: "小学作文批改助手", startStepId: "research", actorId: "ceo", ownerId: f.linchuan.id,
    })) as { workItemId: string };
    const now = { now: () => new Date().toISOString() };
    acceptBrief(f.store.db, now, { companyId: f.created.id, workItemId: id, problem: "作文批改", targetUser: "小学生", expectedOutcome: "能改作文", constraints: [] });
    const lifecycle = new LifecycleStore(f.store.db, now);
    lifecycle.addOutput({
      companyId: f.created.id, workItemId: id, stepId: "research", stepSeq: 1, status: "accepted", title: "调研报告",
      bodyMd: "## 结论\n旧报告", sourceKind: "research_report", createdBy: "system",
    });
    lifecycle.addOutput({
      companyId: f.created.id, workItemId: id, stepId: "spec", stepSeq: 2, status: "accepted", title: "需求文档",
      bodyMd: SPEC, sourceKind: "artifact", createdBy: f.qiaomai.id,
    });
    let d = await f.detail(id);
    new FlowService(f.store.db, now).moveTo({ workItemId: id, stepId: "build", actorId: "ceo", expectedSeq: d.seq, reason: "测试放到开发" });
    d = await f.detail(id);
    expect(d.stepId).toBe("build");
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, {
      workItemId: id, action: "rewind", actorId: "ceo", expectedSeq: d.seq, stepId: "research",
    })).rejects.toThrow("退回要写原因");
    await expect(f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, {
      workItemId: id, action: "rewind", actorId: "ceo", expectedSeq: d.seq, stepId: "review", reason: "不能往后拖",
    })).rejects.toThrow("更早");
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, {
      workItemId: id, action: "rewind", actorId: "ceo", expectedSeq: d.seq, stepId: "research", reason: "方向不对，重新调研竞品",
    });
    d = await f.detail(id);
    expect(d.stepId).toBe("research");
    expect(d.outputs.some((o: { title: string; status: string }) => o.title === "需求文档" && o.status === "accepted")).toBe(true);
    expect(d.outputs.filter((o: { stepId: string }) => o.stepId === "research").at(-1)).toMatchObject({ status: "returned", returnReason: "方向不对，重新调研竞品" });
    const briefs = f.store.db
      .prepare("SELECT version, constraints_json AS constraints FROM company_research_briefs WHERE work_item_id = ? ORDER BY version")
      .all(id) as Array<{ version: number; constraints: string }>;
    expect(briefs.length).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(briefs.at(-1)!.constraints)).toContain("上一版调研被退回，补查意见：方向不对，重新调研竞品");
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
  it("builds a short discussion handoff that tells the owner what to reply", () => {
    const style = buildStepHandoffComment({
      stepName: "UI设计稿",
      outputName: "UI设计稿",
      version: 2,
      nextStepName: "方案",
      nextStepRole: "plan",
      bodyMd: "## 当前阶段与结论\n\n**当前阶段：等选风格。** 推荐默认 A。\n\n## 风格方案\nA/B/C",
    });
    expect(style).toContain("已交出「UI设计稿」第 2 版");
    expect(style).toContain("等选风格");
    expect(style).toMatch(/选风格|选A|推荐默认 A/);
    expect(style).toMatch(/结论：/);
    expect(style).toMatch(/快捷回复|当前状态|怎么验证/);
    expect(style).toMatch(/方案/);

    const ready = buildStepHandoffComment({
      stepName: "需求",
      outputName: "需求文档",
      nextStepName: "UI设计稿",
      bodyMd: "## 当前阶段与结论\n交互原型待确认。\n\n## 范围\nx",
    });
    expect(ready).toMatch(/确认|退回|改下吧/);
    expect(ready).toMatch(/结论：.*交互原型待确认/);
    expect(ready).toMatch(/UI设计稿/);

    const pendingImages = buildStepHandoffComment({
      stepName: "UI设计稿",
      outputName: "UI设计稿",
      nextStepName: "方案",
      nextStepRole: "plan",
      bodyMd: "## 当前阶段与结论\n图片文件尚未落盘，待确认。工作区内仍无 theme-d 图片文件。",
    });
    expect(pendingImages).toMatch(/生成图片|确认通过/);
    expect(pendingImages).toMatch(/方案/);
    expect(pendingImages).toMatch(/当前状态/);

    const plan = buildStepHandoffComment({
      stepName: "方案",
      outputName: "技术方案",
      version: 1,
      bodyMd: [
        "# 小学作文批改助手 技术方案",
        "",
        "## 方案概述",
        "",
        "### 目标与边界",
        "",
        "本期技术目标是支撑教师端「AI 初批 + 人工终审」闭环，不含家长端。",
        "",
        "## 任务拆分",
        "",
        "- 登录",
      ].join("\n"),
    });
    expect(plan).toMatch(/结论：/);
    expect(plan).toMatch(/AI 初批|人工终审|家长端/);
    expect(plan).not.toMatch(/结论：# 小学作文/);
  });

  it("reads the reviewer's verdict from the first lines", () => {
    expect(reviewVerdict("结论：打回\n缺平板截图")).toBe("reject");
    expect(reviewVerdict("结论: 不通过")).toBe("reject");
    expect(reviewVerdict("结论：通过\n空状态文案后续统一")).toBe("pass");
    expect(reviewVerdict("看起来没问题")).toBe("pass");
  });

  it("accepts synced spec/plan from a build handoff, and still advances when missing", async () => {
    const f = fixture();
    const { workItemId: id } = (await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, {
      projectId: f.project.id,
      title: "开发后同步文档",
      startStepId: "spec",
      actorId: "ceo",
      ownerId: f.linchuan.id,
    })) as { workItemId: string };
    let d = await f.settle(id, (x) => x.outputs.some((o: any) => o.title === "需求文档" && o.status === "waiting"));
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq });
    d = await f.settle(id, (x) => x.stepId === "plan" && x.outputs.some((o: any) => o.title === "技术方案" && o.status === "waiting"));
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq });
    d = await f.detail(id);
    expect(d.stepId).toBe("build");

    const oldSpec = f.company.work.listArtifacts(id).find((a) => a.kind === "spec" && a.status === "accepted")?.content;
    expect(oldSpec).toBeTruthy();

    const syncedBody = [
      "## 改动",
      "补了数据分析页",
      "",
      "## 需求文档（同步稿）",
      "# 需求文档：同步后",
      "## 范围",
      "含数据分析只读入口（负责人讨论追加）",
      "",
      "## 技术方案（同步稿）",
      "# 技术方案：同步后",
      "## 任务拆分",
      "- T16 数据分析 API",
    ].join("\n");

    new LifecycleStore(f.store.db, { now: () => new Date().toISOString() }).addOutput({
      companyId: f.created.id,
      workItemId: id,
      stepId: "build",
      stepSeq: d.seq,
      status: "waiting",
      title: "代码改动与测试结果",
      bodyMd: syncedBody,
      sourceKind: "run",
      sourceRef: "run_sync_docs",
      createdBy: f.linchuan.id,
    });

    const direct = acceptSyncedDocsFromBuildHandoff(
      { store: f.store, company: f.company } as any,
      { workItemId: id, bodyMd: "## 改动\n无同步", actorId: "ceo", assigneeId: f.linchuan.id },
    );
    expect(direct).toEqual({ spec: false, plan: false, missing: ["需求文档（同步稿）", "技术方案（同步稿）"] });

    d = await f.detail(id);
    await f.call(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, { workItemId: id, action: "pass", actorId: "ceo", expectedSeq: d.seq });
    d = await f.detail(id);
    expect(d.stepId).toBe("review");

    const specs = f.company.work.listArtifacts(id).filter((a) => a.kind === "spec");
    const plans = f.company.work.listArtifacts(id).filter((a) => a.kind === "plan");
    const acceptedSpec = specs.find((a) => a.status === "accepted");
    const acceptedPlan = plans.find((a) => a.status === "accepted");
    expect(acceptedSpec?.content).toContain("含数据分析只读入口");
    expect(acceptedPlan?.content).toContain("T16 数据分析 API");
    expect(acceptedSpec?.content).not.toBe(oldSpec);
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
      talent: {
        role: "产品经理",
        skills: ["写需求", "拆验收"],
        qualityGates: ["验收可检查"],
        methodology: ["用户故事优先"],
        systemPrompt: "只写需求里有的范围。",
      },
    });
    expect(prompt).toContain("「需求文档」");
    expect(prompt).toContain("- 验收标准");
    expect(prompt).toContain("已有产出物：调研报告");
    expect(prompt).toContain("[文件] 家长访谈记录.docx");
    expect(prompt).toContain("范围太大");
    expect(prompt).toContain("编号列表");
    expect(prompt).toContain("人才包角色：产品经理");
    expect(prompt).toContain("技能包：写需求、拆验收");
    expect(prompt).toContain("质量门：验收可检查");
    expect(prompt).toContain("方法论：用户故事优先");
    expect(prompt).toContain("只写需求里有的范围。");
  });

  it("clips child retry directives to blockers instead of the full review dump", () => {
    const long = [
      "## 审查结论",
      "整体未通过。",
      "",
      "## 阻塞项",
      "1. 缺少年级鉴权",
      "2. require_assignment 未落地",
      "",
      "## 冗长附录",
      `${"x".repeat(2_000)}`,
    ].join("\n");
    const clipped = clipChildRetryDirective(long);
    expect(clipped).toContain("阻塞项");
    expect(clipped).toContain("年级鉴权");
    expect(clipped).not.toContain("xxxx");
    expect(clipped.length).toBeLessThan(700);
    expect(clipChildRetryDirective("")).toMatch(/按失败\/打回原因/);
  });

  it("ignores an accepted handoff from an earlier visit to the same step", () => {
    expect(handoffForCurrentStep({ stepSeq: 22, status: "accepted" }, 24)).toBeNull();
    expect(handoffForCurrentStep({ stepSeq: 24, status: "waiting" }, 24)).toEqual({
      stepSeq: 24,
      status: "waiting",
    });
  });

  it("rolls tasks from every flow into work-panel stages", () => {
    expect(workPanelStage({ status: "draft" })).toBe("plan");
    expect(workPanelStage({ status: "wait_you", stepRole: "decision" })).toBe("plan");
    expect(workPanelStage({ status: "running", stepRole: "research" })).toBe("doing");
    expect(workPanelStage({ status: "queued", stepRole: "build" })).toBe("todo");
    expect(workPanelStage({ status: "queued", stepRole: "custom", loop: true })).toBe("doing");
    expect(workPanelStage({ status: "running", stepRole: "build" })).toBe("doing");
    expect(workPanelStage({ status: "wait_you", stepRole: "spec" })).toBe("review");
    expect(workPanelStage({ status: "running", stepRole: "review" })).toBe("review");
    expect(workPanelStage({ status: "done" })).toBe("done");
    expect(workPanelStage({ status: "returned", stepRole: "build" })).toBe("blocked");
    expect(workPanelStage({ status: "running", stepRole: "build", draftError: "余额不足" })).toBe("blocked");
    expect(workPanelStage({ status: "dropped" })).toBe("cancelled");
  });

  it("maps employee loop cadences onto cron", () => {
    expect(employeeLoopSchedule("daily")).toEqual({ cron: "0 9 * * *", label: "循环 · 每天 09:00" });
    expect(employeeLoopSchedule("hourly")?.cron).toBe("0 * * * *");
    expect(employeeLoopSchedule("weekly")?.label).toContain("每周一");
    expect(employeeLoopSchedule("whenever")).toBeNull();
  });
});
