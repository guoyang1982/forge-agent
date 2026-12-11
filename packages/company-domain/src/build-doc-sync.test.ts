import { describe, expect, it } from "vitest";
import {
  BUILD_STEP_INSTRUCTIONS,
  FLOW_TEMPLATES,
  REVIEW_STEP_INSTRUCTIONS,
} from "./flow-service.js";
import {
  BUILD_SYNCED_PLAN_SECTION,
  BUILD_SYNCED_SPEC_SECTION,
  extractBuildSyncedDocs,
  extractSyncedDocSection,
} from "./build-doc-sync.js";
import { buildCompanyRunMessage } from "./company-run.js";

describe("build doc sync", () => {
  it("requires synced doc sections in build instructions and templates", () => {
    expect(BUILD_STEP_INSTRUCTIONS).toContain(BUILD_SYNCED_SPEC_SECTION);
    expect(BUILD_STEP_INSTRUCTIONS).toContain(BUILD_SYNCED_PLAN_SECTION);
    expect(REVIEW_STEP_INSTRUCTIONS).toMatch(/当前已接受|讨论追加/);
    for (const template of FLOW_TEMPLATES) {
      for (const step of template.steps) {
        if (step.role !== "build") continue;
        expect(step.output?.sections).toEqual(
          expect.arrayContaining([BUILD_SYNCED_SPEC_SECTION, BUILD_SYNCED_PLAN_SECTION]),
        );
      }
    }
  });

  it("extracts full synced sections and stops at the next H2", () => {
    const body = [
      "## 改动",
      "修了权限",
      "",
      `## ${BUILD_SYNCED_SPEC_SECTION}`,
      "# 需求文档",
      "## 范围",
      "含数据分析页",
      "",
      `## ${BUILD_SYNCED_PLAN_SECTION}`,
      "# 技术方案",
      "## 任务拆分",
      "T16 数据分析",
      "",
      "## 其它",
      "忽略",
    ].join("\n");
    expect(extractSyncedDocSection(body, BUILD_SYNCED_SPEC_SECTION)).toContain("含数据分析页");
    expect(extractSyncedDocSection(body, BUILD_SYNCED_SPEC_SECTION)).not.toContain("技术方案");
    expect(extractBuildSyncedDocs(body)).toEqual({
      spec: expect.stringContaining("含数据分析页"),
      plan: expect.stringContaining("T16 数据分析"),
    });
  });

  it("returns null for missing or placeholder-only sections", () => {
    expect(extractSyncedDocSection("## 改动\nx", BUILD_SYNCED_SPEC_SECTION)).toBeNull();
    expect(
      extractSyncedDocSection(
        `## ${BUILD_SYNCED_SPEC_SECTION}\n本轮无文档口径变更。`,
        BUILD_SYNCED_SPEC_SECTION,
      ),
    ).toBeNull();
    expect(extractBuildSyncedDocs("## 改动\nok")).toEqual({ spec: null, plan: null });
  });

  it("asks integrate runs to emit synced docs", () => {
    const message = buildCompanyRunMessage({
      title: "作文",
      assigneeName: "林川",
      intent: "i",
      spec: "旧需求",
      plan: "旧方案",
      flowStep: {
        name: "开发",
        role: "build",
        subtasks: ["前端 — 江澄 — completed", "后端 — 苏衡 — completed"],
        output: {
          name: "代码改动与测试结果",
          sections: ["改动", "工程与模块结构", "可运行入口", "部署与验证", "测试结果", BUILD_SYNCED_SPEC_SECTION, BUILD_SYNCED_PLAN_SECTION],
        },
      },
    });
    expect(message).toContain("需求文档（同步稿）");
    expect(message).toContain("技术方案（同步稿）");
    expect(message).toMatch(/discussion-driven additions|同步稿/);
    expect(message).toContain("Integrate their results");
  });
});
