import type Database from "better-sqlite3";
import type { Clock } from "./clock.js";
import { newCompanyId } from "./ids.js";
import { WorkGates } from "./work-gates.js";

/**
 * Who takes a work item when it enters a step.
 * - none: keep the current assignee; nobody is started.
 * - employee: that employee becomes the assignee.
 * - department: the department lead receives it and routes it to one member.
 */
export type FlowHandoff =
  | { kind: "none" }
  | { kind: "employee"; employeeId: string; autoStart?: boolean }
  | {
      kind: "department";
      departmentId: string;
      leadEmployeeId?: string;
      autoStart?: boolean;
      /** The lead may split the item into parallel subtasks for several members. */
      split?: boolean;
    };

export type FlowStep = {
  /** Stable slug within the flow, e.g. "dev", "review". */
  id: string;
  name: string;
  handoff: FlowHandoff;
  /** What the assignee must do in this step; sent with every run started here. */
  instructions?: string;
  /** Step to enter on pass; omitted means the next non-terminal-skipping step in order. */
  onPass?: string;
  /** Step to return to on reject; omitted means rejection falls back to a fix task. */
  onReject?: string;
  /** Entering a terminal step completes the work item. */
  terminal?: boolean;
  /** Which existing capability carries the step; absent means `custom`. */
  role?: FlowStepRole;
  /** Board grouping, e.g. 探索 / 设计 / 交付. */
  phase?: string;
  /** What the step hands in, and the sections it must contain. */
  output?: { name: string; sections?: string[] };
  /** The handed-in output waits for your confirmation before the item moves on. */
  confirm?: boolean;
  /** A new work item may start after this step (only a leading run of steps can be optional). */
  optional?: boolean;
};

/**
 * research: the requirement-research workflow. decision: you decide go / continue / stop.
 * spec / plan: an employee drafts the requirement / technical plan. build: implementation runs.
 * review: a reviewer's run. acceptance: you check the spec's acceptance criteria. custom: a plain run.
 */
export type FlowStepRole = "research" | "decision" | "spec" | "plan" | "build" | "review" | "acceptance" | "custom";

export const FLOW_STEP_ROLES: readonly FlowStepRole[] = [
  "research",
  "decision",
  "spec",
  "plan",
  "build",
  "review",
  "acceptance",
  "custom",
];

/** Roles where you, not an employee, act on the step. */
export const HUMAN_STEP_ROLES: readonly FlowStepRole[] = ["decision", "acceptance"];

export type CompanyFlow = {
  id: string;
  companyId: string;
  name: string;
  steps: FlowStep[];
  version: number;
};

export type FlowBinding = {
  flowId: string;
  stepId: string;
  /** Bumped on every step change; runs and decisions carry the value they started under. */
  seq: number;
};

export type FlowMoveCause = "start" | "move" | "pass" | "reject" | "route" | "split";

export type FlowSplitChild = { id: string; title: string; assigneeId: string; state: string };

/** Subtasks split out of the parent's current step instance. */
export type FlowSplitStatus = {
  parentId: string;
  seq: number;
  children: FlowSplitChild[];
  /** Every subtask is completed or cancelled. */
  settled: boolean;
};

const MAX_SPLIT = 5;
const MAX_TASK = 1_000;

export type FlowMoveResult = {
  workItemId: string;
  flowId: string;
  fromStepId: string | null;
  step: FlowStep;
  seq: number;
  assigneeId: string | null;
  state: string;
  /** Department step: the lead still has to pick a member (`routeWithinStep`). */
  needsRouting: boolean;
  /** The caller should start a run for the assignee. */
  autoStart: boolean;
};

export type FlowEvent = {
  id: string;
  workItemId: string;
  fromStepId: string | null;
  toStepId: string;
  seq: number;
  actorId: string;
  cause: FlowMoveCause;
  reason: string | null;
  assigneeId: string | null;
  createdAt: string;
};

/** Invalid flow definition or a move the current flow does not allow. */
export class FlowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlowError";
  }
}

/** The work item moved to another step after the caller read it (multica: 409 workflow_step_moved). */
export class FlowStepMovedError extends Error {
  readonly code = "workflow_step_moved";
  constructor(
    readonly currentStepId: string | null,
    readonly currentSeq: number,
  ) {
    super(`work item moved to step ${currentStepId ?? "(none)"} (seq ${currentSeq})`);
    this.name = "FlowStepMovedError";
  }
}

export type FlowTemplate = { id: string; name: string; steps: FlowStep[] };

/** PRD writing rules for the lifecycle 需求 step; stays under MAX_INSTRUCTIONS. */
export const SPEC_STEP_INSTRUCTIONS =
  "读者是 UI 设计与开发/技术方案，不是再写一份调研。根据调研报告、立项决定和资料写可落地的需求文档（PRD）。\n" +
  "背景与目标：半页内说清问题与本期方向；写本期要验证的目标与成功指标，每个指标写清基线来源、目标值、统计口径（需要系统记录哪些数据）。长证据链引用调研报告，勿复述竞品价目与法规原文。\n" +
  "目标用户：主用户/次用户/明确排除；本期没有界面的角色要写清能做什么，否则删去。\n" +
  "范围：In Scope / Out of Scope 分条且不重复；依赖（运营后台、账号开通、数据导入等）单列并写清由谁提供；发布门禁单列，已立项的结论不再写成门禁。\n" +
  "主路径与界面：核心页面或步骤（入口→主操作→结束）、关键状态（加载/失败/空/不可用/锁定）、本期是否有学生/家长端页面；数量级要和目标一致（如一个班几十篇时写清是否批量）。\n" +
  "功能需求与业务规则：按功能列，每条标 P0/P1；写清枚举值（如问题类型）、内容由谁产生（AI 起草还是用户填写）、状态从哪进入如何流转、重做/重试后已有数据如何处理。状态之间不得矛盾。\n" +
  "数据对象与权限：核心对象、关键字段、谁可见可改；AI 原始输出为何不能直达学生等规则写清。\n" +
  "非功能需求：平台与终端（PC Web/移动端/浏览器）、性能与超时阈值、上传格式/大小/页数上限、数据保留期默认值、审计要求。没有依据的给出本期假设值并在待确认事项里列出。\n" +
  "用户故事：只写本期要实现的；每条能映射到界面或系统行为。\n" +
  "验收标准：只验收本期功能与可测约束，编号列表、逐条可检查、不重复；门禁类不放这里，也不要写「待确认」。\n" +
  "待确认事项：列真正未拍板的产品问题（不是文档流程事项），每条写责任方、确认前假设、不确认的影响。\n" +
  "不要写仓库文件名、技术选型细节；那些留给技术方案。";

/** Plan writing rules; task tags drive build split / review gates. */
export const PLAN_STEP_INSTRUCTIONS =
  "根据已确认的需求文档（及已确认的 UI 设计稿，若流程中有）出可执行技术方案；「任务拆分」会直接用于开发步骤的分配。\n" +
  "方案概述：技术路线、关键模块、与需求/UI 的对应；写清本期是否含 Web/客户端界面与后端服务。\n" +
  "改动范围：仓库/目录/服务边界；前后端分界写清（API 契约、页面入口、共享类型）。\n" +
  "工程形态（有界面时必须写清）：交付「完整前后端一体工程」或「独立 frontend + backend 两个新工程」之一；" +
  "目录示例 apps/web + apps/api，或 frontend/ + backend/。design-prototype/、screens/、styles/theme-* 只是设计阶段产物，禁止写成产品前端交付目录。\n" +
  "UI 实现来源与保真：有 Figma 时写清从 Figma（Dev Mode 看样式 / Prototype 看交互）还原；无 Figma 时写清对照可点 HTML 的样式 tokens 与交互，在新工程里重写。" +
  "样式（布局/间距/字体/色板/组件态）与交互路径必须与已确认设计一致；不是给原型 HTML 接 API，也不是另起一套近似 UI。\n" +
  "任务拆分：按可并行边界拆条；每条标注 backend / frontend / fullstack / infra 之一，并写清交付物与依赖顺序。" +
  "需求或 UI 含界面时必须至少有一条 frontend 任务（新工程内可运行页面/组件 + 对接 API）；有服务/数据时必须至少有一条 backend 任务。" +
  "禁止只写「实现全部功能」一条；禁止任务拆分写成「沿用 design-prototype 接数据」。\n" +
  "测试计划：后端接口/单元；前端主路径与关键态（含与设计稿/原型对照）；联调与冒烟入口。\n" +
  "风险与回滚：技术风险、兼容、回滚方式；无依据的选型标为假设。\n" +
  "依据：对应需求条目与（如有）UI 页面清单。";

/** Build rules when department lead may split frontend/backend work. */
export const BUILD_STEP_INSTRUCTIONS =
  "按技术方案「任务拆分」完成本人负责部分并自测，准备交给审查。\n" +
  "若本步骤由部门负责人拆并行：严格只做分配给你的子任务，前后端对照任务标签执行，不要擅自改别人的范围。\n" +
  "工程红线（优先级高于方案里「沿用原型」之类表述）：有界面时必须新建产品工程（一体仓或 frontend/+backend/），" +
  "禁止把 design-prototype/**、screens/**、styles/theme-*/** 当作产品前端交付或在其上「接 API 即完工」。" +
  "这些目录只可作设计参考；实现须落在新目录（如 apps/web、frontend/），禁止把旧页面原样搬进产品工程冒充新前端。\n" +
  "保真红线：产品 UI 的样式与交互必须与已确认 Figma / 可点原型一致（布局、间距、字体、色板、组件态、主路径点击流）；" +
  "有 Figma 按 Dev Mode + Prototype 还原；无 Figma 按可点 HTML 的 CSS/交互重写。视觉或交互对不齐算未完工。\n" +
  "frontend 任务：在新工程内实现可运行 Web/客户端，并对齐上述保真要求；对接约定 API；主路径与加载/空/错误态要齐；给出 npm/pnpm/vite 等本地启动方式。\n" +
  "backend 任务：在 backend/ 或 apps/api 等服务目录实现 API/数据与权限，给出可调用入口与自测结果；不要用仅脚本演示替代已承诺的界面。\n" +
  "交付文档（最终 Markdown 必须含这些二级标题，顺序固定）：\n" +
  "1) 改动 — 本轮做了什么、对应任务拆分哪几条；\n" +
  "2) 工程与模块结构 — 新建/改动的目录树（如 frontend/、essay_grader/）、关键模块职责；\n" +
  "3) 可运行入口 — 工作区相对路径（入口文件/包目录）、本地启动命令、默认 URL/端口；\n" +
  "4) 部署与验证 — 如何安装依赖、如何冒烟主路径、环境变量/前提；\n" +
  "5) 测试结果 — 自测命令与结果，缺项标明；\n" +
  "6) 需求文档（同步稿）— 对照讨论与本轮实做，给出审查应对照的**完整**需求文档正文（范围/验收标准/权限等口径变更必须写进全文；无变更也贴当前有效全文并注明「本轮无文档口径变更」）；\n" +
  "7) 技术方案（同步稿）— 同样给出完整技术方案正文（任务拆分/测试计划等与实做不一致处必须改掉；无变更也贴当前有效全文并注明「本轮无文档口径变更」）。\n" +
  "负责人确认开发交稿进审查时，同步稿会成为新的已接受需求/方案，供审查对照。\n" +
  "禁止用文生图 PNG 冒充界面；禁止只改原型 HTML 冒充前端完工；禁止另起一套「差不多」的 UI。";

/** Review must fail closed when promised FE/BE slices are missing. */
export const REVIEW_STEP_INSTRUCTIONS =
  "对照**当前已接受**的需求文档与技术方案「任务拆分」及测试结果审查（含开发阶段讨论追加后已同步进文档的口径）；有 UI 设计稿/Figma/可点原型时一并对照保真。\n" +
  "必须检查：任务拆分是否都被覆盖；标注 frontend 的是否有**新工程**可运行入口（不是 design-prototype 静态壳）；" +
  "标注 backend 的是否有可验证 API/服务；主路径能否按文档走通；界面样式与交互是否与 Figma/原型一致；" +
  "交付文档是否含工程路径、模块结构、可运行入口与部署/启动说明；实做是否覆盖需求/方案中的讨论追加范围。\n" +
  "缺前端、缺后端、只有脚本无页面、仅在 design-prototype 上接数据、UI 与设计明显不符、缺可运行说明、与任务拆分明显不符、或文档口径与实做明显不一致 → 结论不通过，问题清单写清打回原因。\n" +
  "通过条件：拆分项齐、自测可信、无阻塞缺陷、有界面时保真达标、交付文档可据之本地跑起来、文档与实做对齐；有疑问写在问题清单但不阻断时须标明「非阻断」。";

/** Starting points; handoffs are filled in by the user for their own organisation. */
export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    id: "lifecycle",
    name: "产品全流程",
    steps: [
      {
        id: "research", name: "调研", role: "research", phase: "探索", optional: true, handoff: { kind: "none" }, onPass: "decision",
        output: { name: "调研报告", sections: ["结论", "用户", "市场", "代码数据", "风险", "建议的方向"] },
        instructions: "按用户、市场、代码数据、风险四个角度并行调研，全程只读。每条结论标明是事实、推断还是未知，并附来源；用上登记时提供的资料。",
      },
      {
        id: "decision", name: "立项", role: "decision", phase: "探索", optional: true, handoff: { kind: "none" }, onPass: "spec", onReject: "research",
        output: { name: "立项决定", sections: ["决定", "给需求的说明"] },
        instructions: "读调研报告后决定：立项（可按报告建议的方向收窄）、继续调研或不做。",
      },
      {
        id: "spec", name: "需求", role: "spec", phase: "设计", confirm: true, handoff: { kind: "none" }, onPass: "plan",
        output: {
          name: "需求文档",
          sections: [
            "背景与目标",
            "目标用户",
            "范围",
            "主路径与界面",
            "功能需求与业务规则",
            "数据对象与权限",
            "非功能需求",
            "用户故事",
            "验收标准",
            "待确认事项",
          ],
        },
        instructions: SPEC_STEP_INSTRUCTIONS,
      },
      {
        id: "plan", name: "方案", role: "plan", phase: "设计", confirm: true, handoff: { kind: "none" }, onPass: "build", onReject: "spec",
        output: { name: "技术方案", sections: ["方案概述", "改动范围", "任务拆分", "测试计划", "风险与回滚", "依据"] },
        instructions: PLAN_STEP_INSTRUCTIONS,
      },
      {
        id: "build", name: "开发", role: "build", phase: "交付", handoff: { kind: "none" }, onPass: "review", onReject: "plan",
        output: {
          name: "代码改动与测试结果",
          sections: ["改动", "工程与模块结构", "可运行入口", "部署与验证", "测试结果", "需求文档（同步稿）", "技术方案（同步稿）"],
        },
        instructions: BUILD_STEP_INSTRUCTIONS,
      },
      {
        id: "review", name: "审查", role: "review", phase: "交付", handoff: { kind: "none" }, onPass: "acceptance", onReject: "build",
        output: { name: "审查意见", sections: ["结论", "问题清单"] },
        instructions: REVIEW_STEP_INSTRUCTIONS,
      },
      {
        id: "acceptance", name: "验收", role: "acceptance", phase: "交付", handoff: { kind: "none" }, onPass: "done", onReject: "build",
        output: { name: "验收记录", sections: ["逐条对照验收标准"] },
        instructions:
          "对照需求文档的验收标准逐条检查；有界面的条目须能打开可运行入口验证，不能只看文档描述。",
      },
      { id: "done", name: "完成", phase: "完成", handoff: { kind: "none" }, terminal: true },
    ],
  },
  {
    id: "small-change",
    name: "小改动",
    steps: [
      { id: "spec", name: "需求", role: "spec", phase: "设计", confirm: true, handoff: { kind: "none" }, onPass: "build", output: { name: "需求文档", sections: ["背景", "范围", "验收标准"] } },
      {
        id: "build", name: "开发", role: "build", phase: "交付", handoff: { kind: "none" }, onPass: "review", onReject: "spec",
        output: {
          name: "代码改动与测试结果",
          sections: ["改动", "工程与模块结构", "可运行入口", "部署与验证", "测试结果", "需求文档（同步稿）", "技术方案（同步稿）"],
        },
        instructions: BUILD_STEP_INSTRUCTIONS,
      },
      { id: "review", name: "审查", role: "review", phase: "交付", handoff: { kind: "none" }, onPass: "done", onReject: "build", output: { name: "审查意见", sections: ["结论", "问题清单"] }, instructions: REVIEW_STEP_INSTRUCTIONS },
      { id: "done", name: "完成", phase: "完成", handoff: { kind: "none" }, terminal: true },
    ],
  },
  {
    id: "rd-delivery",
    name: "研发交付",
    steps: [
      {
        id: "dev", name: "开发", role: "build", phase: "交付", handoff: { kind: "none" }, instructions: BUILD_STEP_INSTRUCTIONS, onPass: "review",
        output: {
          name: "代码改动与测试结果",
          sections: ["改动", "工程与模块结构", "可运行入口", "部署与验证", "测试结果", "需求文档（同步稿）", "技术方案（同步稿）"],
        },
      },
      { id: "review", name: "审查", role: "review", phase: "交付", handoff: { kind: "none" }, instructions: REVIEW_STEP_INSTRUCTIONS, onPass: "qa", onReject: "dev", output: { name: "审查意见", sections: ["结论", "问题清单"] } },
      { id: "qa", name: "验收", role: "acceptance", phase: "交付", handoff: { kind: "none" }, instructions: "试用结果，确认是否达到预期结果；有界面的条目须打开可运行入口验证。", onPass: "done", onReject: "dev", output: { name: "验收记录" } },
      { id: "done", name: "完成", phase: "完成", handoff: { kind: "none" }, terminal: true },
    ],
  },
  {
    id: "content",
    name: "内容生产",
    steps: [
      { id: "draft", name: "撰写", role: "custom", phase: "交付", handoff: { kind: "none" }, instructions: "按需求完成初稿。", onPass: "edit", output: { name: "初稿" } },
      { id: "edit", name: "审校", role: "custom", phase: "交付", handoff: { kind: "none" }, instructions: "核对事实、语气和格式，通过后交给发布前确认。", onPass: "approve", onReject: "draft", output: { name: "审校稿", sections: ["修改说明", "定稿"] } },
      { id: "approve", name: "发布前确认", role: "acceptance", phase: "交付", handoff: { kind: "none" }, onPass: "done", onReject: "draft", output: { name: "发布决定" } },
      { id: "done", name: "完成", phase: "完成", handoff: { kind: "none" }, terminal: true },
    ],
  },
];

const STEP_ID = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_STEPS = 20;
const MAX_INSTRUCTIONS = 4_000;

type FlowRow = {
  id: string;
  company_id: string;
  name: string;
  steps_json: string;
  version: number;
};

function rowToFlow(row: FlowRow): CompanyFlow {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    steps: JSON.parse(row.steps_json) as FlowStep[],
    version: row.version,
  };
}

type OrgLookup = {
  employeeInCompany(companyId: string, employeeId: string): boolean;
  departmentInCompany(companyId: string, departmentId: string): boolean;
  departmentLead(companyId: string, departmentId: string): string | null;
  departmentMembers(companyId: string, departmentId: string): string[];
};

/** Default org lookups over the Company tables; active employments only. */
function sqlOrgLookup(db: Database.Database): OrgLookup {
  const members = (companyId: string, departmentId: string) =>
    db
      .prepare(
        `SELECT e.employee_id AS employeeId,
                (SELECT r.manager_employee_id FROM company_reporting_lines r
                 WHERE r.company_id = e.company_id AND r.employee_id = e.employee_id
                 ORDER BY r.created_at DESC LIMIT 1) AS managerId
         FROM company_employments e
         JOIN company_positions p ON p.id = e.position_id AND p.company_id = e.company_id
         WHERE e.company_id = ? AND p.department_id = ? AND e.status = 'active'
         ORDER BY e.created_at, e.employee_id`,
      )
      .all(companyId, departmentId) as Array<{ employeeId: string; managerId: string | null }>;
  return {
    employeeInCompany: (companyId, employeeId) =>
      Boolean(
        db
          .prepare(
            `SELECT 1 FROM company_employments WHERE company_id = ? AND employee_id = ? AND status = 'active'`,
          )
          .get(companyId, employeeId),
      ),
    departmentInCompany: (companyId, departmentId) =>
      Boolean(
        db.prepare(`SELECT 1 FROM company_departments WHERE company_id = ? AND id = ?`).get(companyId, departmentId),
      ),
    departmentMembers: (companyId, departmentId) => members(companyId, departmentId).map((m) => m.employeeId),
    // The lead is the member whose manager sits outside the department (top of its chain).
    departmentLead: (companyId, departmentId) => {
      const rows = members(companyId, departmentId);
      const ids = new Set(rows.map((m) => m.employeeId));
      return rows.find((m) => !m.managerId || !ids.has(m.managerId))?.employeeId ?? null;
    },
  };
}

export class FlowService {
  private readonly org: OrgLookup;

  constructor(
    private readonly db: Database.Database,
    private readonly clock: Clock,
    org?: OrgLookup,
  ) {
    this.org = org ?? sqlOrgLookup(db);
  }

  listFlows(companyId: string): CompanyFlow[] {
    return (
      this.db
        .prepare(`SELECT * FROM company_flows WHERE company_id = ? ORDER BY created_at, id`)
        .all(companyId) as FlowRow[]
    ).map(rowToFlow);
  }

  getFlow(flowId: string): CompanyFlow {
    const row = this.db.prepare(`SELECT * FROM company_flows WHERE id = ?`).get(flowId) as FlowRow | undefined;
    if (!row) throw new FlowError("flow not found");
    return rowToFlow(row);
  }

  createFlow(input: { companyId: string; name: string; steps: FlowStep[] }): CompanyFlow {
    const steps = this.validateSteps(input.companyId, input.steps);
    const name = requireName(input.name);
    const now = this.clock.now();
    const id = newCompanyId("flow");
    this.db
      .prepare(
        `INSERT INTO company_flows (id, company_id, name, steps_json, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, input.companyId, name, JSON.stringify(steps), now, now);
    return this.getFlow(id);
  }

  /**
   * Replace a flow's steps. Rejects a stale `expectedVersion`, and refuses to
   * drop a step that work items are still in — move them first.
   */
  updateFlow(input: { flowId: string; expectedVersion: number; name?: string; steps: FlowStep[] }): CompanyFlow {
    return this.db.transaction(() => {
      const flow = this.getFlow(input.flowId);
      if (flow.version !== input.expectedVersion) {
        throw new FlowError(`flow changed since it was read (version ${flow.version})`);
      }
      const steps = this.validateSteps(flow.companyId, input.steps);
      const kept = new Set(steps.map((s) => s.id));
      const stranded = this.db
        .prepare(
          `SELECT w.flow_step_id AS stepId, COUNT(*) AS n
           FROM company_work_items w LEFT JOIN company_projects p ON p.id = w.project_id
           WHERE COALESCE(w.flow_id, p.flow_id) = ? AND w.flow_step_id IS NOT NULL
             AND w.state NOT IN ('completed', 'cancelled')
           GROUP BY w.flow_step_id`,
        )
        .all(flow.id) as Array<{ stepId: string; n: number }>;
      const blocked = stranded.filter((row) => !kept.has(row.stepId));
      if (blocked.length) {
        throw new FlowError(
          `steps still in use: ${blocked.map((row) => `${row.stepId}(${row.n})`).join(", ")}; move those work items first`,
        );
      }
      this.db
        .prepare(`UPDATE company_flows SET name = ?, steps_json = ?, version = version + 1, updated_at = ? WHERE id = ?`)
        .run(input.name ? requireName(input.name) : flow.name, JSON.stringify(steps), this.clock.now(), flow.id);
      return this.getFlow(flow.id);
    })();
  }

  /** Choose the flow a project's work items follow. Existing items keep their state and step. */
  setProjectFlow(input: { companyId: string; projectId: string; flowId: string | null }): void {
    const project = this.db
      .prepare(`SELECT id FROM company_projects WHERE company_id = ? AND id = ?`)
      .get(input.companyId, input.projectId);
    if (!project) throw new FlowError("project not found");
    if (input.flowId && this.getFlow(input.flowId).companyId !== input.companyId) {
      throw new FlowError("flow not found");
    }
    this.db
      .prepare(`UPDATE company_projects SET flow_id = ?, updated_at = ? WHERE id = ?`)
      .run(input.flowId, this.clock.now(), input.projectId);
  }

  projectFlow(projectId: string): CompanyFlow | null {
    const row = this.db.prepare(`SELECT flow_id AS flowId FROM company_projects WHERE id = ?`).get(projectId) as
      | { flowId: string | null }
      | undefined;
    return row?.flowId ? this.getFlow(row.flowId) : null;
  }

  /** The flow a work item follows: its own choice, else its project's. */
  itemFlow(workItemId: string): CompanyFlow | null {
    const row = this.db
      .prepare(
        `SELECT COALESCE(w.flow_id, p.flow_id) AS flowId
         FROM company_work_items w LEFT JOIN company_projects p ON p.id = w.project_id
         WHERE w.id = ?`,
      )
      .get(workItemId) as { flowId: string | null } | undefined;
    return row?.flowId ? this.getFlow(row.flowId) : null;
  }

  /** Pin a work item to a flow before it enters one; a running item keeps its flow. */
  setItemFlow(input: { companyId: string; workItemId: string; flowId: string }): void {
    const item = this.item(input.workItemId);
    if (item.companyId !== input.companyId) throw new FlowError("work item not found");
    if (item.flowStepId) throw new FlowError("work item already entered a flow");
    if (this.getFlow(input.flowId).companyId !== input.companyId) throw new FlowError("flow not found");
    this.db.prepare(`UPDATE company_work_items SET flow_id = ? WHERE id = ?`).run(input.flowId, input.workItemId);
  }

  /** True for subtasks split out of a department step; they never enter the flow themselves. */
  isSplitChild(workItemId: string): boolean {
    return this.item(workItemId).flowSplitSeq !== null;
  }

  binding(workItemId: string): FlowBinding | null {
    const item = this.item(workItemId);
    const flow = this.itemFlow(item.id);
    if (!flow || !item.flowStepId) return null;
    return { flowId: flow.id, stepId: item.flowStepId, seq: item.flowStepSeq };
  }

  /** Enter the project's first step. */
  start(input: { workItemId: string; actorId: string }): FlowMoveResult {
    const item = this.item(input.workItemId);
    const flow = this.requireFlow(item);
    if (item.flowSplitSeq !== null) throw new FlowError("a subtask follows its parent's step");
    if (item.flowStepId) throw new FlowError("work item is already in the flow");
    return this.enter(item, flow, flow.steps[0]!, { actorId: input.actorId, cause: "start" });
  }

  /** Move to any step (manual drag). `expectedSeq` guards against a concurrent move. */
  moveTo(input: { workItemId: string; stepId: string; actorId: string; expectedSeq?: number; reason?: string }): FlowMoveResult {
    const item = this.item(input.workItemId);
    const flow = this.requireFlow(item);
    this.assertSeq(item, input.expectedSeq);
    const step = flow.steps.find((s) => s.id === input.stepId);
    if (!step) throw new FlowError(`unknown step ${input.stepId}`);
    return this.enter(item, flow, step, { actorId: input.actorId, cause: "move", reason: input.reason });
  }

  /**
   * Pass or reject the current step. `expectedSeq` is the seq the decision was
   * made under (e.g. the run being approved); a mismatch means the item moved
   * meanwhile and the decision no longer applies. Returns null for a reject
   * when the step has no `onReject`, so callers fall back to a fix task.
   */
  advance(input: {
    workItemId: string;
    outcome: "pass" | "reject";
    actorId: string;
    expectedSeq: number;
    reason?: string;
  }): FlowMoveResult | null {
    const item = this.item(input.workItemId);
    const flow = this.requireFlow(item);
    this.assertSeq(item, input.expectedSeq);
    const index = flow.steps.findIndex((s) => s.id === item.flowStepId);
    const current = flow.steps[index];
    if (!current) throw new FlowError("work item is not in a step of this flow");
    if (current.terminal) throw new FlowError("work item is already done");
    let targetId: string | undefined;
    if (input.outcome === "pass") {
      targetId = current.onPass ?? flow.steps[index + 1]?.id;
      if (!targetId) throw new FlowError(`step ${current.id} has no next step`);
    } else {
      targetId = current.onReject;
      if (!targetId) return null;
    }
    const target = flow.steps.find((s) => s.id === targetId)!;
    return this.enter(item, flow, target, { actorId: input.actorId, cause: input.outcome, reason: input.reason });
  }

  /**
   * Department step: the lead hands the item to one department member. Only
   * valid while the item is still in the same step instance (`expectedSeq`).
   */
  routeWithinStep(input: { workItemId: string; expectedSeq: number; employeeId: string; actorId: string; reason?: string }): FlowMoveResult {
    return this.db.transaction(() => {
      const item = this.item(input.workItemId);
      const flow = this.requireFlow(item);
      this.assertSeq(item, input.expectedSeq);
      const step = flow.steps.find((s) => s.id === item.flowStepId);
      if (!step || step.handoff.kind !== "department") throw new FlowError("current step is not a department step");
      if (!this.org.departmentMembers(item.companyId, step.handoff.departmentId).includes(input.employeeId)) {
        throw new FlowError("employee is not an active member of the step's department");
      }
      const now = this.clock.now();
      this.db
        .prepare(`UPDATE company_work_items SET assignee_id = ?, state = 'ready', updated_at = ? WHERE id = ?`)
        .run(input.employeeId, now, item.id);
      this.recordEvent({
        item,
        flowId: flow.id,
        fromStepId: step.id,
        toStepId: step.id,
        seq: item.flowStepSeq,
        actorId: input.actorId,
        cause: "route",
        reason: input.reason ?? null,
        assigneeId: input.employeeId,
        now,
      });
      return {
        workItemId: item.id,
        flowId: flow.id,
        fromStepId: step.id,
        step,
        seq: item.flowStepSeq,
        assigneeId: input.employeeId,
        state: "ready",
        needsRouting: false,
        autoStart: step.handoff.autoStart !== false,
      };
    })();
  }

  /**
   * Department step with `split`: hand independent parts to several members
   * as subtasks. The parent stays with the lead until they all finish.
   */
  splitWithinStep(input: {
    workItemId: string;
    expectedSeq: number;
    actorId: string;
    assignments: Array<{ employeeId: string; task: string }>;
    reason?: string;
  }): FlowSplitStatus {
    const item = this.item(input.workItemId);
    const flow = this.requireFlow(item);
    this.assertSeq(item, input.expectedSeq);
    const step = flow.steps.find((s) => s.id === item.flowStepId);
    if (!step || step.handoff.kind !== "department" || !step.handoff.split) {
      throw new FlowError("current step does not allow splitting");
    }
    if (input.assignments.length < 2 || input.assignments.length > MAX_SPLIT) {
      throw new FlowError(`a split needs 2-${MAX_SPLIT} subtasks`);
    }
    const members = this.org.departmentMembers(item.companyId, step.handoff.departmentId);
    for (const a of input.assignments) {
      if (!members.includes(a.employeeId)) throw new FlowError("employee is not an active member of the step's department");
      if (!a.task.trim() || a.task.length > MAX_TASK) throw new FlowError(`subtask must be 1-${MAX_TASK} characters`);
    }
    if (this.splitChildren(item.id, item.flowStepSeq).length) throw new FlowError("this step was already split");
    const gates = new WorkGates(this.db, this.clock);
    for (const a of input.assignments) {
      gates.createSplitChild({
        parentId: item.id,
        task: a.task.trim(),
        assigneeId: a.employeeId,
        actorId: input.actorId,
        splitSeq: item.flowStepSeq,
      });
    }
    const now = this.clock.now();
    this.db
      .prepare(`UPDATE company_work_items SET state = 'in_progress', updated_at = ? WHERE id = ?`)
      .run(now, item.id);
    this.recordEvent({
      item,
      flowId: flow.id,
      fromStepId: step.id,
      toStepId: step.id,
      seq: item.flowStepSeq,
      actorId: input.actorId,
      cause: "split",
      reason: input.reason ?? `拆成 ${input.assignments.length} 个子任务`,
      assigneeId: item.assigneeId,
      now,
    });
    return this.splitStatus(item.id)!;
  }

  /** Split subtasks of the parent's current step instance, or null when it was not split. */
  splitStatus(parentId: string): FlowSplitStatus | null {
    const parent = this.item(parentId);
    if (!parent.flowStepId) return null;
    const children = this.splitChildren(parentId, parent.flowStepSeq);
    if (!children.length) return null;
    return {
      parentId,
      seq: parent.flowStepSeq,
      children,
      settled: children.every((c) => c.state === "completed" || c.state === "cancelled"),
    };
  }

  private splitChildren(parentId: string, seq: number): FlowSplitChild[] {
    return this.db
      .prepare(
        `SELECT id, title, assignee_id AS assigneeId, state FROM company_work_items
         WHERE parent_id = ? AND flow_split_seq = ? ORDER BY created_at, rowid`,
      )
      .all(parentId, seq) as FlowSplitChild[];
  }

  history(workItemId: string): FlowEvent[] {
    return this.db
      .prepare(
        `SELECT id, work_item_id AS workItemId, from_step_id AS fromStepId, to_step_id AS toStepId,
                seq, actor_id AS actorId, cause, reason, assignee_id AS assigneeId, created_at AS createdAt
         FROM company_flow_events WHERE work_item_id = ? ORDER BY seq, created_at`,
      )
      .all(workItemId) as FlowEvent[];
  }

  departmentMembers(companyId: string, departmentId: string): string[] {
    return this.org.departmentMembers(companyId, departmentId);
  }

  private enter(
    item: ItemRow,
    flow: CompanyFlow,
    step: FlowStep,
    meta: { actorId: string; cause: FlowMoveCause; reason?: string },
  ): FlowMoveResult {
    return this.db.transaction(() => {
      // Re-read inside the transaction so two moves cannot both apply.
      const fresh = this.item(item.id);
      if (fresh.flowStepSeq !== item.flowStepSeq) {
        throw new FlowStepMovedError(fresh.flowStepId, fresh.flowStepSeq);
      }
      const handoff = step.handoff;
      let assigneeId = item.assigneeId;
      let needsRouting = false;
      if (handoff.kind === "employee") {
        if (!this.org.employeeInCompany(item.companyId, handoff.employeeId)) {
          throw new FlowError(`step ${step.id}: employee is no longer active`);
        }
        assigneeId = handoff.employeeId;
      } else if (handoff.kind === "department") {
        const lead = handoff.leadEmployeeId ?? this.org.departmentLead(item.companyId, handoff.departmentId);
        if (!lead) throw new FlowError(`step ${step.id}: department has no active members`);
        assigneeId = lead;
        needsRouting = true;
      }
      const state = step.terminal ? "completed" : "ready";
      const seq = item.flowStepSeq + 1;
      const now = this.clock.now();
      this.db
        .prepare(
          `UPDATE company_work_items
           SET flow_step_id = ?, flow_step_seq = ?, assignee_id = ?, state = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(step.id, seq, assigneeId, state, now, item.id);
      this.recordEvent({
        item,
        flowId: flow.id,
        fromStepId: item.flowStepId,
        toStepId: step.id,
        seq,
        actorId: meta.actorId,
        cause: meta.cause,
        reason: meta.reason ?? null,
        assigneeId,
        now,
      });
      const startsWork = !step.terminal && handoff.kind !== "none" && handoff.autoStart !== false;
      return {
        workItemId: item.id,
        flowId: flow.id,
        fromStepId: item.flowStepId,
        step,
        seq,
        assigneeId,
        state,
        needsRouting,
        autoStart: startsWork && !needsRouting,
      };
    })();
  }

  private recordEvent(input: {
    item: ItemRow;
    flowId: string;
    fromStepId: string | null;
    toStepId: string;
    seq: number;
    actorId: string;
    cause: FlowMoveCause;
    reason: string | null;
    assigneeId: string | null;
    now: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO company_flow_events
          (id, company_id, work_item_id, flow_id, from_step_id, to_step_id, seq, actor_id, cause, reason, assignee_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newCompanyId("flow_event"),
        input.item.companyId,
        input.item.id,
        input.flowId,
        input.fromStepId,
        input.toStepId,
        input.seq,
        input.actorId,
        input.cause,
        input.reason,
        input.assigneeId,
        input.now,
      );
  }

  private assertSeq(item: ItemRow, expectedSeq: number | undefined): void {
    if (expectedSeq !== undefined && expectedSeq !== item.flowStepSeq) {
      throw new FlowStepMovedError(item.flowStepId, item.flowStepSeq);
    }
  }

  private requireFlow(item: ItemRow): CompanyFlow {
    const flow = this.itemFlow(item.id);
    if (!flow) throw new FlowError("project has no flow");
    const project = this.db.prepare(`SELECT state FROM company_projects WHERE id = ?`).get(item.projectId) as
      | { state: string }
      | undefined;
    if (project?.state === "completed") throw new FlowError("project is completed");
    return flow;
  }

  private item(workItemId: string): ItemRow {
    const row = this.db
      .prepare(
        `SELECT id, company_id AS companyId, project_id AS projectId, assignee_id AS assigneeId,
                state, flow_step_id AS flowStepId, flow_step_seq AS flowStepSeq,
                flow_split_seq AS flowSplitSeq
         FROM company_work_items WHERE id = ?`,
      )
      .get(workItemId) as ItemRow | undefined;
    if (!row) throw new FlowError("work item not found");
    return row;
  }

  private validateSteps(companyId: string, steps: FlowStep[]): FlowStep[] {
    if (!Array.isArray(steps) || steps.length === 0) throw new FlowError("a flow needs at least one step");
    if (steps.length > MAX_STEPS) throw new FlowError(`a flow has at most ${MAX_STEPS} steps`);
    const ids = new Set<string>();
    const clean = steps.map((raw) => {
      const id = String(raw?.id ?? "");
      if (!STEP_ID.test(id)) throw new FlowError(`invalid step id: ${id || "(empty)"}`);
      if (ids.has(id)) throw new FlowError(`duplicate step id: ${id}`);
      ids.add(id);
      const name = String(raw.name ?? "").trim();
      if (!name || name.length > 40) throw new FlowError(`step ${id}: name must be 1-40 characters`);
      const instructions = raw.instructions?.trim();
      if (instructions && instructions.length > MAX_INSTRUCTIONS) {
        throw new FlowError(`step ${id}: instructions exceed ${MAX_INSTRUCTIONS} characters`);
      }
      return {
        id,
        name,
        handoff: this.validateHandoff(companyId, id, raw.handoff),
        ...(instructions ? { instructions } : {}),
        ...(raw.onPass ? { onPass: String(raw.onPass) } : {}),
        ...(raw.onReject ? { onReject: String(raw.onReject) } : {}),
        ...(raw.terminal ? { terminal: true } : {}),
        ...validateLifecycleFields(id, raw),
      } satisfies FlowStep;
    });
    let leading = true;
    for (const step of clean) {
      if (step.optional && !leading) {
        throw new FlowError(`step ${step.id}: only a leading run of steps can be optional`);
      }
      if (!step.optional) leading = false;
    }
    if (clean.every((s) => s.terminal || s.optional)) throw new FlowError("at least one step must not be optional");
    for (const step of clean) {
      for (const ref of [step.onPass, step.onReject]) {
        if (ref && !ids.has(ref)) throw new FlowError(`step ${step.id}: unknown target step ${ref}`);
      }
      if (step.onPass === step.id || step.onReject === step.id) {
        throw new FlowError(`step ${step.id}: cannot route to itself`);
      }
    }
    if (clean[0]!.terminal) throw new FlowError("the first step cannot be terminal");
    if (!clean.some((s) => s.terminal)) throw new FlowError("a flow needs a terminal step");
    return clean;
  }

  private validateHandoff(companyId: string, stepId: string, raw: FlowHandoff | undefined): FlowHandoff {
    if (!raw || raw.kind === "none") return { kind: "none" };
    const autoStart = raw.autoStart === false ? { autoStart: false } : {};
    if (raw.kind === "employee") {
      if (!this.org.employeeInCompany(companyId, raw.employeeId)) {
        throw new FlowError(`step ${stepId}: employee not found`);
      }
      return { kind: "employee", employeeId: raw.employeeId, ...autoStart };
    }
    if (raw.kind === "department") {
      if (!this.org.departmentInCompany(companyId, raw.departmentId)) {
        throw new FlowError(`step ${stepId}: department not found`);
      }
      if (raw.leadEmployeeId && !this.org.departmentMembers(companyId, raw.departmentId).includes(raw.leadEmployeeId)) {
        throw new FlowError(`step ${stepId}: lead must be an active member of the department`);
      }
      return {
        kind: "department",
        departmentId: raw.departmentId,
        ...(raw.leadEmployeeId ? { leadEmployeeId: raw.leadEmployeeId } : {}),
        ...(raw.split ? { split: true } : {}),
        ...autoStart,
      };
    }
    throw new FlowError(`step ${stepId}: unknown handoff`);
  }
}

type ItemRow = {
  id: string;
  companyId: string;
  projectId: string | null;
  assigneeId: string | null;
  state: string;
  flowStepId: string | null;
  flowStepSeq: number;
  flowSplitSeq: number | null;
};

const MAX_PHASE = 12;
const MAX_OUTPUT_NAME = 40;
const MAX_SECTIONS = 12;

function validateLifecycleFields(id: string, raw: FlowStep): Partial<FlowStep> {
  const out: Partial<FlowStep> = {};
  if (raw.role !== undefined) {
    if (!FLOW_STEP_ROLES.includes(raw.role)) throw new FlowError(`step ${id}: unknown role ${String(raw.role)}`);
    if (raw.terminal) throw new FlowError(`step ${id}: a terminal step has no role`);
    out.role = raw.role;
  }
  if (raw.phase !== undefined) {
    const phase = String(raw.phase).trim();
    if (!phase || phase.length > MAX_PHASE) throw new FlowError(`step ${id}: phase must be 1-${MAX_PHASE} characters`);
    out.phase = phase;
  }
  if (raw.output !== undefined) {
    const name = String(raw.output?.name ?? "").trim();
    if (!name || name.length > MAX_OUTPUT_NAME) throw new FlowError(`step ${id}: output name must be 1-${MAX_OUTPUT_NAME} characters`);
    const sections = Array.isArray(raw.output.sections)
      ? raw.output.sections.map((s) => String(s).trim()).filter(Boolean)
      : [];
    if (sections.length > MAX_SECTIONS || sections.some((s) => s.length > MAX_OUTPUT_NAME)) {
      throw new FlowError(`step ${id}: at most ${MAX_SECTIONS} sections of 1-${MAX_OUTPUT_NAME} characters`);
    }
    out.output = sections.length ? { name, sections } : { name };
  }
  if (raw.confirm) {
    if (raw.terminal || (raw.role && HUMAN_STEP_ROLES.includes(raw.role))) {
      throw new FlowError(`step ${id}: only an employee's step can wait for confirmation`);
    }
    out.confirm = true;
  }
  if (raw.optional) {
    if (raw.terminal) throw new FlowError(`step ${id}: the terminal step cannot be skipped`);
    out.optional = true;
  }
  return out;
}

function requireName(name: string): string {
  const trimmed = String(name ?? "").trim();
  if (!trimmed || trimmed.length > 60) throw new FlowError("flow name must be 1-60 characters");
  return trimmed;
}
