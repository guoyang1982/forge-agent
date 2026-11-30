import type { RunPlan, RunPlanStep } from "./types.js";

/**
 * Coordinator decision taken between dispatch waves: having read what the
 * finished wave produced, keep going, revise the next tasks, or wrap up early.
 */
export interface WaveCheckpointDecision {
  decision: "continue" | "stop";
  reason: string;
  /** stepId -> replacement task text for remaining steps. */
  taskUpdates: Record<string, string>;
}

export interface WaveCheckpointResult {
  displayName: string;
  task: string;
  result: string;
}

const CONTINUE: WaveCheckpointDecision = { decision: "continue", reason: "", taskUpdates: {} };
const MAX_RESULT_CHARS = 2_000;
const MAX_TASK_CHARS = 2_000;

export function buildWaveCheckpointPrompt(input: {
  userMessage: string;
  results: WaveCheckpointResult[];
  remaining: RunPlanStep[];
}): string {
  const done = input.results
    .map((r, i) => {
      const body = r.result.length > MAX_RESULT_CHARS ? `${r.result.slice(0, MAX_RESULT_CHARS)}…` : r.result;
      return `### ${i + 1}. ${r.displayName}\n任务：${r.task}\n结果：\n${body}`;
    })
    .join("\n\n");
  const next = input.remaining
    .map((s) => `- id=${s.id} · ${s.displayName ?? s.mention ?? s.id}（第 ${s.wave + 1} 波）：${s.task}`)
    .join("\n");
  return [
    "你是团队负责人。前面的波次已完成，请根据结果决定剩余计划，只输出 JSON。",
    "",
    "## 用户需求",
    input.userMessage,
    "",
    "## 已完成的结果",
    done || "（无）",
    "",
    "## 尚未执行的步骤",
    next,
    "",
    "## 决策规则",
    '- 默认 {"decision":"continue"}：结果正常、后续步骤仍然需要时继续。',
    "- 若前面结果揭示后续任务需要调整（新发现的约束、范围变化、需要针对性检查），在 taskUpdates 里按步骤 id 给出改写后的完整任务。",
    '- 仅当用户需求已经完全满足、或前面结果表明后续步骤已无意义/会出错时，用 "stop" 提前收尾，并在 reason 说明。',
    "- 不要新增步骤，不要更换执行人。",
    "",
    '输出格式：{"decision":"continue"|"stop","reason":"一句话","taskUpdates":{"<stepId>":"新任务"}}',
  ].join("\n");
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Fails open: anything unparseable means "continue unchanged". */
export function parseWaveCheckpoint(
  text: string,
  remaining: RunPlanStep[],
): WaveCheckpointDecision {
  const raw = extractJson(text);
  if (!raw || typeof raw !== "object") return CONTINUE;
  const obj = raw as { decision?: unknown; reason?: unknown; taskUpdates?: unknown };
  const decision = obj.decision === "stop" ? "stop" : "continue";
  const reason = typeof obj.reason === "string" ? obj.reason.trim().slice(0, 300) : "";
  if (decision === "stop" && !reason) return CONTINUE;
  const allowed = new Set(remaining.map((s) => s.id));
  const taskUpdates: Record<string, string> = {};
  if (decision === "continue" && obj.taskUpdates && typeof obj.taskUpdates === "object") {
    for (const [id, task] of Object.entries(obj.taskUpdates as Record<string, unknown>)) {
      if (!allowed.has(id) || typeof task !== "string") continue;
      const trimmed = task.trim();
      if (trimmed) taskUpdates[id] = trimmed.slice(0, MAX_TASK_CHARS);
    }
  }
  return { decision, reason, taskUpdates };
}

/** Apply a checkpoint decision to the plan: drop remaining steps on stop, rewrite tasks on revise. */
export function applyWaveCheckpoint(
  plan: RunPlan,
  remainingIds: string[],
  decision: WaveCheckpointDecision,
): RunPlan {
  const remaining = new Set(remainingIds);
  if (decision.decision === "stop") {
    return { ...plan, steps: plan.steps.filter((s) => !remaining.has(s.id)) };
  }
  return {
    ...plan,
    steps: plan.steps.map((s) =>
      decision.taskUpdates[s.id] && remaining.has(s.id) ? { ...s, task: decision.taskUpdates[s.id] } : s,
    ),
  };
}
