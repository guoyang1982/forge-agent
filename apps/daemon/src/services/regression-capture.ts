import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureRegressionTask, mergeRegressionTasks, type CapturedRegressionTask } from "@forge/evals";
import type { SessionStore } from "@forge/session";
import { plainTextFromChatContent } from "@forge/protocol";

/** Project-local, next to project rules, so the case travels with the repo. */
export const REGRESSIONS_RELATIVE_PATH = join(".forge", "eval", "regressions.json");

/**
 * Turn a session's latest failed turn into a replayable eval task in the
 * session's own project. Only the fixed `.forge/eval/regressions.json` path is
 * written; prompts and messages are redacted first.
 */
export function captureSessionRegression(
  sessions: SessionStore,
  sessionId: string,
): { path: string; task: CapturedRegressionTask; added: boolean } {
  const cwd = sessions.getSessionCwd(sessionId);
  if (!cwd) throw new Error("session not found");
  const failure = sessions
    .listRecentEvents(sessionId, 2_000)
    .filter((event) => event.eventType === "error")
    .at(-1);
  if (!failure) throw new Error("session has no failed run to capture");
  const payload = failure.event as { message?: string; reason?: string };
  const users = sessions.loadMessages(sessionId, 100_000).filter((message) => message.role === "user");
  const turn = failure.turnIndex ?? users.length - 1;
  const prompt = plainTextFromChatContent(users[turn]?.content ?? users.at(-1)?.content ?? "");
  const task = captureRegressionTask({
    sessionId,
    prompt,
    reason: payload.reason || "unclassified",
    message: payload.message ?? "",
    failedAt: new Date(failure.emittedAtMs).toISOString(),
  });
  const path = join(cwd, REGRESSIONS_RELATIVE_PATH);
  let existing: CapturedRegressionTask[] = [];
  if (existsSync(path)) {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!Array.isArray(parsed)) throw new Error(`${REGRESSIONS_RELATIVE_PATH} is not a JSON array`);
    existing = parsed as CapturedRegressionTask[];
  }
  const merged = mergeRegressionTasks(existing, task);
  if (merged.added) {
    mkdirSync(join(cwd, ".forge", "eval"), { recursive: true });
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(merged.tasks, null, 2)}\n`);
    renameSync(tmp, path);
  }
  return { path, task, added: merged.added };
}
