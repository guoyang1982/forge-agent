/**
 * Department-lead routing inside a flow step: the lead picks exactly one
 * active member of its own department for the work item. The choice is
 * bounded by construction (roster only) and validated again by FlowService.
 */
export interface RoutingMember {
  id: string;
  name: string;
  title?: string;
  talentRole?: string;
  openWorkItems: number;
}

export interface RoutingInput {
  leadName: string;
  departmentName: string;
  stepName: string;
  stepInstructions?: string;
  title: string;
  problem: string;
  expectedOutcome: string;
  members: RoutingMember[];
}

export interface RoutingDecision {
  employeeId: string;
  reason: string;
}

/** Split routing: one assignment keeps the item whole; 2+ become parallel subtasks. */
export interface RoutingPlan {
  assignments: Array<{ employeeId: string; task: string }>;
  reason: string;
}

const MAX_SPLIT = 5;

const MAX_FIELD = 2_000;
const clip = (text: string) => (text.length > MAX_FIELD ? `${text.slice(0, MAX_FIELD)}…` : text);

export function buildRoutingPrompt(input: RoutingInput, options: { split?: boolean } = {}): string {
  const roster = input.members
    .map(
      (m) =>
        `- id=${m.id} · ${m.name}${m.title ? ` · ${m.title}` : ""}${m.talentRole ? ` · ${m.talentRole}` : ""} · 进行中 ${m.openWorkItems} 项`,
    )
    .join("\n");
  return [
    `你是「${input.departmentName}」的负责人 ${input.leadName}。一项工作进入了「${input.stepName}」步骤，请从本部门成员中选出最合适的一位负责，只输出 JSON。`,
    "",
    "## 工作",
    `标题：${clip(input.title)}`,
    `问题：${clip(input.problem)}`,
    `预期结果：${clip(input.expectedOutcome)}`,
    ...(input.stepInstructions ? ["", "## 本步骤要求", clip(input.stepInstructions)] : []),
    "",
    "## 部门成员",
    roster,
    "",
    "## 规则",
    ...(options.split
      ? [
          `- 工作确实能拆成彼此独立、可并行的部分时，拆成 2-${MAX_SPLIT} 个子任务分给不同成员；否则只给一位成员整项负责。`,
          "- 每个子任务写清这位成员只负责的那部分，不要重叠，也不要遗漏需求里的内容。",
          "- 优先按职位/人才角色匹配：界面/Web/客户端 → 前端工程师或前端人才；API/服务/数据 → 执行工程师或后端人才；架构与联调可由研发负责人承接。",
          "- 技术方案或本步骤要求里已写明 frontend/backend 拆分时，应按标签分给对应成员，不要把界面和后端都塞给同一个人（除非名单里只有一人合适）。",
          "- 只能从上面的成员中选，你也可以分给自己。",
          '输出格式：{"assignments":[{"employeeId":"<成员 id>","task":"只负责的部分"}],"reason":"一句话理由"}',
        ]
      : [
          "- 只能从上面的成员中选一位，按职责匹配优先，其次考虑进行中的工作量。",
          "- 界面/Web 工作优先前端工程师；后端/API 优先执行工程师；你也可以选自己（负责人也在名单里）。",
          '输出格式：{"employeeId":"<成员 id>","reason":"一句话理由"}',
        ]),
  ].join("\n");
}

/** Fails closed: any assignment outside the roster, or an empty/oversized plan, returns null. */
export function parseRoutingPlan(text: string, memberIds: string[]): RoutingPlan | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { assignments, reason } = raw as { assignments?: unknown; reason?: unknown };
  if (!Array.isArray(assignments) || assignments.length < 1 || assignments.length > MAX_SPLIT) return null;
  const clean: RoutingPlan["assignments"] = [];
  for (const entry of assignments) {
    const { employeeId, task } = (entry ?? {}) as { employeeId?: unknown; task?: unknown };
    if (typeof employeeId !== "string" || !memberIds.includes(employeeId)) return null;
    if (typeof task !== "string" || !task.trim()) return null;
    clean.push({ employeeId, task: task.trim().slice(0, 1_000) });
  }
  return { assignments: clean, reason: typeof reason === "string" ? reason.trim().slice(0, 300) : "" };
}

/** Fails closed: anything not naming a roster member returns null. */
export function parseRoutingDecision(text: string, memberIds: string[]): RoutingDecision | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { employeeId, reason } = raw as { employeeId?: unknown; reason?: unknown };
  if (typeof employeeId !== "string" || !memberIds.includes(employeeId)) return null;
  return {
    employeeId,
    reason: typeof reason === "string" ? reason.trim().slice(0, 300) : "",
  };
}
