import { looksSensitiveString } from "./regression-case.js";

/** A replayable task in the `eval/tasks.json` shape, captured from a failed run. */
export interface CapturedRegressionTask {
  name: string;
  prompt: string;
  cwd: string;
  /** The run failed with this classified reason; a replay must not fail the same way. */
  expectNoFailure: string;
  origin: { sessionId: string; failedAt: string; message: string };
}

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(?:bearer|token)\s+[A-Za-z0-9._-]{12,}/gi,
  /\b[A-Za-z0-9_-]*(?:api[_-]?key|secret|password)\s*[:=]\s*\S+/gi,
];

export function redactText(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[REDACTED]");
  return looksSensitiveString(out) ? "[REDACTED]" : out;
}

function slug(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9一-龥]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base || "case";
}

export function captureRegressionTask(input: {
  sessionId: string;
  prompt: string;
  reason: string;
  message: string;
  failedAt: string;
}): CapturedRegressionTask {
  const prompt = redactText(input.prompt.trim()).slice(0, 4_000);
  if (!prompt) throw new Error("the failed turn has no prompt to replay");
  return {
    name: `regression-${input.reason}-${slug(prompt)}-${input.sessionId.slice(0, 8)}`,
    prompt,
    cwd: ".",
    expectNoFailure: input.reason,
    origin: {
      sessionId: input.sessionId,
      failedAt: input.failedAt,
      message: redactText(input.message).slice(0, 500),
    },
  };
}

/** Append without duplicating a case captured from the same session and reason. */
export function mergeRegressionTasks(
  existing: CapturedRegressionTask[],
  task: CapturedRegressionTask,
): { tasks: CapturedRegressionTask[]; added: boolean } {
  if (existing.some((entry) => entry.name === task.name)) return { tasks: existing, added: false };
  return { tasks: [...existing, task], added: true };
}
