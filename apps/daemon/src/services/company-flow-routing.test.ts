import { describe, expect, it } from "vitest";
import { buildRoutingPrompt, parseRoutingDecision, parseRoutingPlan } from "./company-flow-routing.js";

const input = {
  leadName: "林川",
  departmentName: "工程部",
  stepName: "开发",
  title: "积分",
  problem: "累计积分",
  expectedOutcome: "可查询",
  members: [
    { id: "emp_a", name: "林川", openWorkItems: 2 },
    { id: "emp_b", name: "苏衡", title: "执行工程师", openWorkItems: 0 },
  ],
};

describe("department routing", () => {
  it("lists the roster with workload", () => {
    const prompt = buildRoutingPrompt(input);
    expect(prompt).toContain("id=emp_b · 苏衡 · 执行工程师 · 进行中 0 项");
    expect(prompt).toContain('"employeeId"');
    const split = buildRoutingPrompt(input, { split: true });
    expect(split).toContain('"assignments"');
    expect(split).toContain("frontend/backend");
    expect(split).toContain("前端工程师");
  });

  it("accepts only roster members", () => {
    expect(parseRoutingDecision('好的 {"employeeId":"emp_b","reason":"空闲"}', ["emp_a", "emp_b"])).toEqual({
      employeeId: "emp_b",
      reason: "空闲",
    });
    expect(parseRoutingDecision('{"employeeId":"emp_x"}', ["emp_a", "emp_b"])).toBeNull();
    expect(parseRoutingDecision("not json", ["emp_a"])).toBeNull();
  });

  it("parses split plans and fails closed on any outsider or empty task", () => {
    const ids = ["emp_a", "emp_b"];
    expect(
      parseRoutingPlan('{"assignments":[{"employeeId":"emp_a","task":"规则"},{"employeeId":"emp_b","task":"接口"}],"reason":"可并行"}', ids),
    ).toEqual({
      assignments: [
        { employeeId: "emp_a", task: "规则" },
        { employeeId: "emp_b", task: "接口" },
      ],
      reason: "可并行",
    });
    expect(parseRoutingPlan('{"assignments":[{"employeeId":"emp_a","task":"x"},{"employeeId":"emp_z","task":"y"}]}', ids)).toBeNull();
    expect(parseRoutingPlan('{"assignments":[{"employeeId":"emp_a","task":" "}]}', ids)).toBeNull();
    expect(parseRoutingPlan('{"assignments":[]}', ids)).toBeNull();
  });
});
