import { describe, expect, it } from "vitest";
import { applyWaveCheckpoint, buildWaveCheckpointPrompt, parseWaveCheckpoint } from "./checkpoint.js";
import type { RunPlan, RunPlanStep } from "./types.js";

const step = (id: string, wave: number, task = `task ${id}`): RunPlanStep => ({
  id,
  kind: "talent_background",
  mention: id,
  displayName: id.toUpperCase(),
  task,
  after: [],
  wave,
  status: "pending",
});

const plan: RunPlan = {
  intent: "x",
  source: "model",
  runKind: "talent_dispatch",
  steps: [step("a", 0), step("b", 1), step("c", 2)],
  coordinatorFollowup: true,
};
const remaining = [plan.steps[1], plan.steps[2]];

describe("parseWaveCheckpoint", () => {
  it("fails open to continue on garbage", () => {
    expect(parseWaveCheckpoint("not json", remaining)).toEqual({ decision: "continue", reason: "", taskUpdates: {} });
  });

  it("ignores updates for unknown steps", () => {
    const d = parseWaveCheckpoint('```json\n{"decision":"continue","taskUpdates":{"b":"新任务","zzz":"x"}}\n```', remaining);
    expect(d.taskUpdates).toEqual({ b: "新任务" });
  });

  it("requires a reason to stop", () => {
    expect(parseWaveCheckpoint('{"decision":"stop"}', remaining).decision).toBe("continue");
    expect(parseWaveCheckpoint('{"decision":"stop","reason":"已满足"}', remaining)).toMatchObject({
      decision: "stop",
      reason: "已满足",
    });
  });
});

describe("applyWaveCheckpoint", () => {
  it("drops remaining steps on stop", () => {
    const next = applyWaveCheckpoint(plan, ["b", "c"], { decision: "stop", reason: "done", taskUpdates: {} });
    expect(next.steps.map((s) => s.id)).toEqual(["a"]);
  });

  it("rewrites only remaining step tasks", () => {
    const next = applyWaveCheckpoint(plan, ["b", "c"], {
      decision: "continue",
      reason: "",
      taskUpdates: { b: "改写", a: "不应改" },
    });
    expect(next.steps.map((s) => s.task)).toEqual(["task a", "改写", "task c"]);
  });
});

it("prompt lists remaining step ids", () => {
  const prompt = buildWaveCheckpointPrompt({
    userMessage: "做个方案",
    results: [{ displayName: "A", task: "调研", result: "发现约束" }],
    remaining,
  });
  expect(prompt).toContain("id=b");
  expect(prompt).toContain("发现约束");
});
