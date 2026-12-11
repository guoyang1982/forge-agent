import { describe, expect, it } from "vitest";
import {
  employeeRunRuntime,
  forgeDraftModelId,
  formatEmployeeRuntime,
  parseEmployeeRuntime,
} from "./employee-runtime.js";

describe("employee runtime binding", () => {
  it("keeps legacy forge model ids", () => {
    expect(parseEmployeeRuntime("deepseek")).toEqual({ provider: "forge", model: "deepseek" });
    expect(formatEmployeeRuntime({ provider: "forge", model: "deepseek" })).toBe("deepseek");
    expect(forgeDraftModelId("deepseek")).toBe("deepseek");
    expect(employeeRunRuntime("deepseek")).toEqual({ provider: "forge", model: "deepseek" });
  });

  it("encodes external runtimes with optional models", () => {
    expect(parseEmployeeRuntime("cursor")).toEqual({ provider: "cursor" });
    expect(parseEmployeeRuntime("codex:gpt-5")).toEqual({ provider: "codex", model: "gpt-5" });
    expect(formatEmployeeRuntime({ provider: "claude", model: "opus" })).toBe("claude:opus");
    expect(formatEmployeeRuntime({ provider: "cursor" })).toBe("cursor");
    expect(forgeDraftModelId("cursor")).toBeUndefined();
    expect(employeeRunRuntime("cursor")).toEqual({ provider: "cursor" });
  });
});
