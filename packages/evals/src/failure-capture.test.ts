import { describe, expect, it } from "vitest";
import { captureRegressionTask, mergeRegressionTasks, redactText } from "./failure-capture.js";

describe("failure capture", () => {
  it("redacts secrets in prompts and messages", () => {
    expect(redactText("use key sk-abcdefghijklmnopqrstu now")).toBe("use key [REDACTED] now");
    expect(redactText("API_KEY=xyz123 please")).toBe("[REDACTED] please");
  });

  it("builds a replayable task named by reason and prompt", () => {
    const task = captureRegressionTask({
      sessionId: "60c07b06-31b6",
      prompt: "修复登录 bug",
      reason: "context_exceeded",
      message: "上下文超出",
      failedAt: "2026-11-27T00:00:00.000Z",
    });
    expect(task).toMatchObject({ prompt: "修复登录 bug", cwd: ".", expectNoFailure: "context_exceeded" });
    expect(task.name).toBe("regression-context_exceeded-修复登录-bug-60c07b06");
  });

  it("does not duplicate a case", () => {
    const task = captureRegressionTask({ sessionId: "s1", prompt: "p", reason: "auth", message: "", failedAt: "t" });
    const first = mergeRegressionTasks([], task);
    expect(mergeRegressionTasks(first.tasks, task)).toEqual({ tasks: first.tasks, added: false });
  });

  it("refuses an empty prompt", () => {
    expect(() => captureRegressionTask({ sessionId: "s", prompt: "  ", reason: "auth", message: "", failedAt: "t" })).toThrow("no prompt");
  });
});
