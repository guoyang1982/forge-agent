import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateStrictFigmaRestoreDelivery } from "./figma-restore-gate.js";

describe("validateStrictFigmaRestoreDelivery", () => {
  it("passes when skill is absent", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: "随便写",
      skills: ["ui-html-prototype"],
    });
    expect(result.ok).toBe(true);
  });

  it("allows Phase A HTML-only checkpoint awaiting interaction confirm", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: [
        "## 结论",
        "Phase A：可点 HTML 已交，待确认交互；确认前不做 Figma。",
        "可点 HTML 入口：design-prototype/theme-e/index.html",
      ].join("\n"),
      skills: ["ui-restore-figma"],
    });
    expect(result.phaseACheckpoint).toBe(true);
    expect(result.ok).toBe(true);
  });

  it("requires Figma for final dual delivery even if Phase A wording present", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: [
        "## 结论",
        "Phase A：待确认交互",
        "可点 HTML：design-prototype/theme-e/index.html",
      ].join("\n"),
      skills: ["ui-restore-figma"],
      requireFinalDualDelivery: true,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "missing_figma_link")).toBe(true);
  });

  it("requires Figma link and HTML for restore skill final handoff", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: "## 结论\n做完了",
      skills: ["ui-restore-figma"],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "missing_figma_link")).toBe(true);
    expect(result.issues.some((i) => i.code === "missing_html_prototype")).toBe(true);
  });

  it("requires clickable HTML even when Figma link exists", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: [
        "## 结论",
        "https://www.figma.com/design/abc",
        "已挂 Prototype；前端 Dev Mode 看样式 + Prototype 看交互；Prototype 面板可见蓝线",
        "Figma 已交",
      ].join("\n"),
      skills: ["ui-restore-figma"],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toEqual(["missing_html_prototype"]);
  });

  it("requires Prototype handoff note with Figma link", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: [
        "## 结论",
        "https://www.figma.com/design/abc",
        "可点 HTML 入口：design-prototype/theme-e/index.html",
      ].join("\n"),
      skills: ["ui-restore-figma"],
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === "missing_prototype_handoff")).toBe(true);
  });

  it("accepts Phase B dual delivery with Prototype note", () => {
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: [
        "## 结论",
        "https://www.figma.com/design/abc",
        "可点 HTML：design-prototype/theme-e/index.html",
        "Prototype 面板可见蓝线；前端 Dev Mode 看样式 + Prototype 看交互",
      ].join("\n"),
      skills: ["ui-restore-figma"],
      workspaceRoot: null,
    });
    expect(result.ok).toBe(true);
  });

  it("accepts on-disk HTML when body omits explicit path", () => {
    const root = mkdtempSync(join(tmpdir(), "figma-gate-html-"));
    mkdirSync(join(root, "design-prototype", "theme-e"), { recursive: true });
    writeFileSync(join(root, "design-prototype", "theme-e", "index.html"), "<html></html>");
    const result = validateStrictFigmaRestoreDelivery({
      bodyMd: [
        "design-prototype/theme-e/",
        "https://www.figma.com/design/abc",
        "Prototype 已连线，蓝线可见；Dev Mode + Prototype 给开发",
        "## 结论",
        "Figma 与本地页已交",
      ].join("\n"),
      skills: ["ui-restore-figma"],
      workspaceRoot: root,
      theme: "e",
    });
    expect(result.ok).toBe(true);
  });
});
