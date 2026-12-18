import { describe, expect, it } from "vitest";
import {
  applyCompanyRunTerminalEvent,
  buildCompanyRunHeadline,
  buildCompanyRunMessage,
} from "./company-run.js";

describe("company run helpers", () => {
  it("builds a short headline instead of dumping Intent/Spec", () => {
    expect(
      buildCompanyRunHeadline({
        title: "小学作文批改助手",
        assigneeName: "温砚",
        talentRole: "高保真 Figma 定稿设计师",
        capability: { skills: ["ui-restore-figma"] },
        flowStep: { name: "UI设计稿", continuedWith: { reason: "选E" } },
      }),
    ).toBe(
      "小学作文批改助手 · UI设计稿 · 风格E：可点HTML→确认交互→Figma定稿+Prototype · 温砚（高保真 Figma 定稿设计师）",
    );
    expect(
      buildCompanyRunHeadline({
        title: "小学作文批改助手",
        assigneeName: "温砚",
        flowStep: {
          name: "UI设计稿",
          continuedWith: { reason: "交互没问题，继续做 Figma" },
        },
        capability: { skills: ["ui-restore-figma"] },
      }),
    ).toContain("交互已确认 → 做 Figma 定稿 + Prototype");
    expect(
      buildCompanyRunHeadline({
        title: "积分",
        assigneeName: "苏衡",
        flowStep: { name: "开发", returnedFrom: { stepName: "审查", reason: "缺测试" } },
      }),
    ).toContain("返工：缺测试");
  });

  it("leads headline and prompt with ownerDirective for this run", () => {
    expect(
      buildCompanyRunHeadline({
        title: "小学作文批改助手 · 负责前端…",
        assigneeName: "江澄",
        talentRole: "前端开发工程师",
        flowStep: { name: "开发", role: "build" },
        ownerDirective: "侧栏学生作业占位禁用提示本期未开放",
      }),
    ).toContain("按负责人要求：侧栏学生作业占位");
    const message = buildCompanyRunMessage({
      title: "小学作文批改助手 · 负责前端…",
      assigneeName: "江澄",
      intent: "i",
      spec: "s",
      plan: "p",
      flowStep: { name: "开发", role: "build" },
      ownerDirective: "侧栏学生作业占位禁用提示本期未开放",
    });
    expect(message).toContain("## Owner directive for THIS run (do this first)");
    expect(message).toContain("侧栏学生作业占位禁用提示本期未开放");
    expect(message).toContain("Carry out the owner directive above");
  });

  it("scopes a flow run to its step and carries the rework reason", () => {
    const message = buildCompanyRunMessage({
      title: "积分",
      assigneeName: "苏衡",
      intent: "i",
      spec: "s",
      plan: "p",
      flowStep: { name: "开发", role: "build", instructions: "实现并自测", returnedFrom: { stepName: "审查", reason: "缺测试" } },
    });
    expect(message).toMatch(/^# 执行任务\n积分 · 开发 · 返工：缺测试/);
    expect(message).toContain("## Current flow step: 开发");
    expect(message).toContain("实现并自测");
    expect(message).toContain("Returned from 审查: 缺测试");
    expect(message).toContain("Carry out the current flow step");
    expect(message).not.toContain("Execute the accepted plan");
    expect(message).toContain("Product engineering standing rules");
    expect(message).toContain("NEVER ship `design-prototype/**`");
    expect(message).toContain("Visual & interaction fidelity is mandatory");
    expect(message).toMatch(/Figma Dev Mode|match the clickable HTML/);
    expect(message).toContain("工程与模块结构");
    expect(message).toContain("可运行入口");
  });

  it("expands「选A」into an HTML-interaction brief without Figma skill", () => {
    const message = buildCompanyRunMessage({
      title: "作文",
      assigneeName: "顾言",
      intent: "i",
      spec: "s",
      plan: "p",
      flowStep: { name: "UI设计稿", continuedWith: { reason: "选A" } },
    });
    expect(message).toContain("Functional gate");
    expect(message).toMatch(/Visual gate \(HTML interaction\) for style A/);
    expect(message).toMatch(/只交可点交互 HTML|clickable HTML/);
    expect(message).toMatch(/不要求高保真 PNG|No Figma required|no mandatory hi-fi PNG/);
    expect(message).toMatch(/初批审核|PRD/);
    expect(message).toMatch(/交互是否可点/);
    expect(message).not.toContain("Visual gate (Figma Prototype)");
  });

  it("switches continue brief to HTML→Figma Prototype when assignee has ui-restore-figma", () => {
    const message = buildCompanyRunMessage({
      title: "作文",
      assigneeName: "温砚",
      intent: "i",
      spec: "s",
      plan: "p",
      capability: { skills: ["ui-restore-figma"] },
      flowStep: { name: "UI设计稿", continuedWith: { reason: "选E" } },
    });
    expect(message).toContain("Skills: ui-restore-figma");
    expect(message).toMatch(/严格档|Figma/);
    expect(message).toContain("Visual gate (Figma Prototype) for style E");
    expect(message).toMatch(/Figma URL|Figma 链接/);
    expect(message).toMatch(/Prototype|Dev Mode/);
    expect(message).toMatch(/Interactive HTML gate|可点 HTML|Dual delivery/);
    expect(message).toMatch(/HTML → .*确认|人工确认|Phase A|Order gate/);
    expect(message).toMatch(/不要求另出高保真 PNG|No mandatory hi-fi PNG/);
    expect(message).toMatch(/确认前禁止做 Figma|before owner confirms|human confirm/);
    expect(message).toContain("Strict Figma restore standing rules");
    expect(message).not.toContain("Visual gate (HTML interaction)");
    expect(message).not.toMatch(/PNG → Figma \(Phase A\)/);
  });

  it("injects Cursor-native video route when video employee is on cursor", () => {
    const message = buildCompanyRunMessage({
      title: "武侠短片",
      assigneeName: "映像",
      intent: "生成动态对决视频",
      spec: "s",
      plan: "p",
      capability: {
        skills: ["video-production"],
        tools: ["media_generate", "read_file"],
        modelProfileId: "cursor:auto",
      },
    });
    expect(message).toContain("Video generation route (mounted: Cursor)");
    expect(message).toContain("native video tools");
    expect(message).toContain("minterpolate");
    expect(message).not.toContain('modelProfileId: "happywan"');
  });

  it("injects media_generate route when video employee is on HappyWan", () => {
    const message = buildCompanyRunMessage({
      title: "宣传片",
      assigneeName: "映像",
      intent: "生成宣传片",
      spec: "s",
      plan: "p",
      capability: {
        skills: ["video-production"],
        tools: ["media_generate"],
        modelProfileId: "happywan",
      },
    });
    expect(message).toContain("Video generation route (mounted: happywan)");
    expect(message).toContain("media_generate");
    expect(message).toContain('modelProfileId: "happywan"');
  });

  it("tells a flow run which sections its handed-in message must contain", () => {
    const message = buildCompanyRunMessage({
      title: "作文",
      assigneeName: "顾言",
      intent: "i",
      spec: "s",
      plan: "p",
      flowStep: { name: "UI设计稿", output: { name: "UI设计稿", sections: ["页面清单", "界面截图"] } },
    });
    expect(message).toContain("「UI设计稿」");
    expect(message.indexOf("- 页面清单")).toBeLessThan(message.indexOf("- 界面截图"));
    expect(message).toMatch(/do not prepend progress narration/);
  });

  it("puts title spec and plan into the agent message", () => {
    const message = buildCompanyRunMessage({
      title: "Ship module",
      assigneeName: "苏衡",
      talentRole: "工程师",
      intent: "RPC is missing",
      spec: "Accepted behavior",
      plan: "Implement accepted behavior",
    });
    expect(message).toContain("Title: Ship module");
    expect(message).toContain("Assignee: 苏衡 (工程师)");
    expect(message).toContain("Accepted behavior");
    expect(message).toContain("Implement accepted behavior");
    expect(message).toMatch(/auto-applied|do not wait/i);
  });

  it("puts the assignee capability kit and memories into the run message", () => {
    const message = buildCompanyRunMessage({
      title: "Fix restore",
      assigneeName: "苏衡",
      talentRole: "执行工程师",
      intent: "比例错了",
      spec: "还原后比例正确",
      plan: "先复现再改",
      capability: {
        skills: ["实现"],
        tools: ["edit"],
        qualityGates: ["有测试证据"],
        systemPrompt: "只做已接受计划。",
      },
      memories: ["驳回：还原比例仍错"],
    });
    expect(message).toContain("Skills: 实现");
    expect(message).toContain("Tools: edit");
    expect(message).toContain("只做已接受计划。");
    expect(message).toContain("驳回：还原比例仍错");
    expect(message).toContain("Lessons this employee has learned");
    expect(message).toContain("Apply every line");
  });

  it("ignores unrelated core events", () => {
    const gates = {
      onRunTerminal: () => {
        throw new Error("should not be called");
      },
    };
    applyCompanyRunTerminalEvent(gates, { type: "run.created", runId: "run_1" });
  });

  it("maps run.succeeded to onRunTerminal succeeded", () => {
    const calls: Array<{ runId: string; outcome: "succeeded" | "failed" }> =
      [];
    const gates = {
      onRunTerminal: (input: {
        runId: string;
        outcome: "succeeded" | "failed";
      }) => {
        calls.push(input);
      },
    };
    applyCompanyRunTerminalEvent(gates, {
      type: "run.succeeded",
      runId: "run_ok",
    });
    expect(calls).toEqual([{ runId: "run_ok", outcome: "succeeded" }]);
  });

  it("maps run.failed to onRunTerminal failed", () => {
    const calls: Array<{ runId: string; outcome: "succeeded" | "failed" }> =
      [];
    const gates = {
      onRunTerminal: (input: {
        runId: string;
        outcome: "succeeded" | "failed";
      }) => {
        calls.push(input);
      },
    };
    applyCompanyRunTerminalEvent(gates, {
      type: "run.failed",
      runId: "run_bad",
    });
    expect(calls).toEqual([{ runId: "run_bad", outcome: "failed" }]);
  });

  it("maps run.cancelled to onRunTerminal failed", () => {
    const calls: Array<{ runId: string; outcome: "succeeded" | "failed" }> =
      [];
    const gates = {
      onRunTerminal: (input: {
        runId: string;
        outcome: "succeeded" | "failed";
      }) => {
        calls.push(input);
      },
    };
    applyCompanyRunTerminalEvent(gates, {
      type: "run.cancelled",
      runId: "run_cancel",
    });
    expect(calls).toEqual([{ runId: "run_cancel", outcome: "failed" }]);
  });
});

it("requires explicit versioned JSON only for research runs", () => {
  const input = { title: "Research", assigneeName: "Analyst", intent: "Question", spec: "Spec", plan: "Plan" };
  expect(buildCompanyRunMessage({ ...input, workType: "research" })).toContain("forge-research-result");
  expect(buildCompanyRunMessage(input)).not.toContain("forge-research-result");
});
